/**
 * Replay-safe, model-free tool-result pruning service.
 *
 * @module @deepseek-ai/dsh-compaction-tool-result-pruner
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEvent, SessionSeq, ToolResultMessage } from '@deepseek-ai/dsh-session'
// Type-only: the `compaction/*` SessionEventMap merges (the shadow-price event).
import type {} from '@deepseek-ai/dsh-compaction'
// Type-only: the `ctx.tokenMeter` Context merge for the declared injection.
import type {} from '@deepseek-ai/dsh-token-meter'
// Type-only: the optional `ctx.spillStore` Context merge read by `stub` mode.
import type {} from '@deepseek-ai/dsh-spill'
import { summarizeArguments } from './stub.ts'
import { codePointLength, DEFAULTS, PRUNE_MARKER, resolveConfig } from './config.ts'
import type {
  PrunedEntry,
  PruneResult,
  ResolvedConfig,
  ToolResultPruneConfig,
} from './types.ts'

export { codePointLength, DEFAULTS, PRUNE_MARKER, resolveConfig } from './config.ts'
export type {
  PrunedEntry,
  PruneResult,
  ResolvedConfig,
  ToolResultPruneConfig,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    toolResultPruner: ToolResultPruner
  }
}

interface SnapshotCandidate {
  readonly seq: SessionSeq
  readonly event: SessionEvent<'tool/result'>
}

/** Deterministic head/middle/tail pruning for current tool-result surface nodes. */
export class ToolResultPruner extends Service {
  // The token meter prices each shadowed node for its logged shadow-price
  // event, so pruning genuinely requires the pricing capability.
  static inject = ['tokenMeter']

  static Config: z<ToolResultPruneConfig> = z.object({
    thresholdChars: z.number().step(1).min(1).default(DEFAULTS.thresholdChars),
    headChars: z.number().step(1).min(0).default(DEFAULTS.headChars),
    tailChars: z.number().step(1).min(0).default(DEFAULTS.tailChars),
    mode: z.union(['trim', 'stub'] as const).default(DEFAULTS.mode),
    stubMinChars: z.number().step(1).min(1).default(DEFAULTS.stubMinChars),
    protectRecent: z.number().step(1).min(0).default(DEFAULTS.protectRecent),
  })

  /** Resolved and immutable character budgets. */
  readonly config: ResolvedConfig

  private warnedNoSpill = false

  constructor(ctx: Context, config: ToolResultPruneConfig = {}) {
    super(ctx, 'toolResultPruner')
    this.config = resolveConfig(config)
  }

  /**
   * Measure text content in Unicode code points; non-text blocks cost zero.
   * @param blocks - tool-result content to measure.
   * @returns total Unicode code points across text blocks.
   */
  measureContent(blocks: readonly ContentBlock[]): number {
    let chars = 0
    for (const block of blocks) {
      if (block.type === 'text') chars += codePointLength(block.text)
    }
    return chars
  }

  /**
   * Replace an over-budget text middle while retaining rich-block order.
   * Text slicing is by Unicode code point, not UTF-16 code unit, so a retained
   * boundary cannot split a surrogate pair. Grapheme clusters may still split.
   * @param blocks - original tool-result content.
   * @returns pruned content, or `null` when the text is within budget.
   */
  pruneContent(blocks: readonly ContentBlock[]): ContentBlock[] | null {
    const totalChars = this.measureContent(blocks)
    if (totalChars <= this.config.thresholdChars) return null

    const removedStart = this.config.headChars
    const removedEnd = totalChars - this.config.tailChars
    const pruned: ContentBlock[] = []
    let consumed = 0
    let markerInserted = false

    for (const block of blocks) {
      if (block.type !== 'text') {
        pruned.push(block)
        continue
      }

      const points = Array.from(block.text)
      const blockStart = consumed
      const blockEnd = blockStart + points.length
      const headEnd = Math.min(points.length, Math.max(0, removedStart - blockStart))
      const tailStart = Math.min(points.length, Math.max(0, removedEnd - blockStart))
      const intersectsRemoved = blockStart < removedEnd && blockEnd > removedStart
      const marker = intersectsRemoved && !markerInserted ? PRUNE_MARKER : ''
      if (marker.length > 0) markerInserted = true
      const text = points.slice(0, headEnd).join('')
        + marker
        + points.slice(tailStart).join('')
      if (text.length > 0) pruned.push({ ...block, text })
      consumed = blockEnd
    }

    /* v8 ignore next -- totalChars > threshold and valid budgets guarantee a removed text span. */
    if (!markerInserted) throw new Error('tool-result prune: failed to locate the removed text span')
    const charsAfter = this.measureContent(pruned)
    /* v8 ignore next -- config validation fixes the emitted head + marker + tail budget. */
    if (charsAfter > this.config.thresholdChars || charsAfter >= totalChars) {
      throw new Error('tool-result prune: replacement must be smaller and within threshold')
    }
    return pruned
  }

  /**
   * Prune every over-budget tool result from one stable current-surface snapshot,
   * except the `protectRecent` newest tool results, which stay whole.
   * Each replacement preserves the complete event data except for `content`,
   * cites the shadowed node so replay can recover the replacement input, and is
   * immediately preceded by a `compaction/prune` shadow-price event pricing the
   * shadowed node through the injected token meter, so pure consumers can
   * subtract it without per-node state.
   * @param session - session whose current surface is rewritten.
   * @param protectRecent - newest tool results left untouched; `0` trims every result.
   * @returns landed replacements and aggregate Unicode-code-point savings.
   * @throws when the session rejects a replacement; replacements committed
   * earlier in the pass remain durable.
   */
  pruneSession(session: Session, protectRecent: number = 0): PruneResult {
    const pruned: PrunedEntry[] = []
    const results = toolResults(session)
    for (const { seq, event } of results.slice(0, Math.max(0, results.length - protectRecent))) {
      const original = session.deriveEventMessage(event) as ToolResultMessage
      const content = this.pruneContent(original.content)
      if (content !== null) pruned.push(this.replace(session, seq, event, original, content))
    }
    return { pruned, charsRemoved: pruned.reduce((total, entry) => total + entry.charsBefore - entry.charsAfter, 0) }
  }

  /**
   * Run the configured pass: {@link pruneSession} in `trim` mode; in `stub`
   * mode, first replace deduplicated and stubbed results outside the
   * `protectRecent` newest tool results, then trim what remains. In both modes
   * the trim pass leaves the `protectRecent` newest results whole, because the
   * model is usually about to act on them; only `context-overflow` recovery,
   * whose request the provider already refused, trims those too. Originals of
   * stubbed results are saved through `ctx.spillStore` before any replacement
   * lands; a result whose save fails, or every result when no spill store is
   * mounted, keeps its text. Replacements use the same cited surface
   * replacement and shadow-price protocol as {@link pruneSession}, so each
   * keeps its tool-call id and the call/result pairing is unchanged.
   * @param session - session whose current surface is rewritten.
   * @param trigger - `pressure` for the normal threshold pass, `context-overflow` for recovery from a refused request.
   * @returns landed replacements, stubs first, and aggregate Unicode-code-point savings.
   * @throws when the session rejects a replacement; replacements committed earlier remain durable.
   */
  async prune(session: Session, trigger: 'pressure' | 'context-overflow' = 'pressure'): Promise<PruneResult> {
    const protectRecent = trigger === 'context-overflow' ? 0 : this.config.protectRecent
    if (this.config.mode === 'trim') return this.pruneSession(session, protectRecent)
    const stubbed = await this.stub(session)
    const trimmed = this.pruneSession(session, protectRecent)
    return { pruned: [...stubbed.pruned, ...trimmed.pruned], charsRemoved: stubbed.charsRemoved + trimmed.charsRemoved }
  }

  /** The `stub` pass of {@link prune}. */
  private async stub(session: Session): Promise<PruneResult> {
    const calls = toolCalls(session)
    const results = toolResults(session).map(({ seq, event }) => {
      const message = session.deriveEventMessage(event) as ToolResultMessage
      const texts = message.content.flatMap(block => block.type === 'text' ? [block.text] : [])
      const text = texts.length === message.content.length ? texts.join('') : undefined
      const call = calls.get(message.toolCallId)
      const name = call?.name ?? 'tool'
      const label = `${name}${call === undefined ? '' : summarizeArguments(call.arguments)}`
      return { seq, event, message, text, name, label }
    })
    const cutoff = Math.max(0, results.length - this.config.protectRecent)
    const planned: { index: number; result: (typeof results)[number]; content: string }[] = []
    const spills: Promise<void>[] = []
    const spillStore = this.ctx.get('spillStore')
    if (spillStore === undefined && !this.warnedNoSpill) {
      this.warnedNoSpill = true
      this.ctx.logger.warn('tool-result stub: no spillStore service is mounted, so results are deduplicated and trimmed but not stubbed')
    }
    for (const [index, result] of results.slice(0, cutoff).entries()) {
      const { text, name, label, message } = result
      if (text === undefined || text.startsWith(STUB_PREFIX)) continue
      const chars = codePointLength(text)
      const later = results.slice(index + 1).find(candidate => candidate.text === text)
      if (later !== undefined) {
        const content = `${STUB_PREFIX}${label}: ${chars} chars, identical to a later result of ${later.label}]`
        if (codePointLength(content) < chars) planned.push({ index, result, content })
        continue
      }
      if (chars < this.config.stubMinChars || spillStore === undefined) continue
      spills.push(spillStore.saveText({
        owner: { sessionId: session.id },
        source: { kind: 'tool', toolName: name, callId: message.toolCallId, label: 'result' },
        suggestedName: `${name}-result.txt`,
        content: text,
      }).then((ref) => {
        planned.push({ index, result, content: `${STUB_PREFIX}${label}: ${chars} chars, saved to ${ref.locator} — read it again if needed]` })
      }, (error: unknown) => {
        this.ctx.logger.warn('tool-result stub: keeping the result whole; spill save failed: %s', error)
      }))
    }
    await Promise.all(spills)
    const pruned: PrunedEntry[] = []
    for (const { result: { seq, event, message }, content } of planned.sort((a, b) => a.index - b.index)) {
      // The spill saves awaited above may race a surface change; skip a result no longer on the surface.
      if (!session.surface.nodes.includes(seq)) continue
      pruned.push(this.replace(session, seq, event, message, [{ type: 'text', text: content }]))
    }
    return { pruned, charsRemoved: pruned.reduce((total, entry) => total + entry.charsBefore - entry.charsAfter, 0) }
  }

  /** Land one cited replacement preceded by its shadow-price event. */
  private replace(
    session: Session,
    seq: SessionSeq,
    event: SessionEvent<'tool/result'>,
    original: ToolResultMessage,
    content: ContentBlock[],
  ): PrunedEntry {
    const message = freezeMessage<ToolResultMessage>({ ...original, content })
    // Shadow-price protocol: the metering event and its replacement are
    // appended synchronously adjacent, so pure consumers subtract the
    // shadowed node's heuristic price without retaining per-node state.
    session.append('compaction/prune', {
      shadowedRange: { start: seq, end: seq },
      shadowedSeqs: [seq],
      shadowedTokenCount: this.ctx.tokenMeter.estimateMessage(original),
    })
    const replacement = session.append('tool/result', {
      ...event.data,
      message,
    }, {
      surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
      sourceEventSeqs: [seq],
    })
    return {
      originalSeq: seq,
      replacementSeq: replacement.seq,
      callId: event.data.message.source.callId,
      charsBefore: this.measureContent(original.content),
      charsAfter: this.measureContent(content),
    }
  }
}

/** Leading text of every stub and back-reference `stub` mode writes; a result starting with it is not stubbed again. */
const STUB_PREFIX = '[tool result for '

/** Current-surface events in surface order, each with its sequence number. */
function* surfaceEvents(session: Session): Generator<[SessionSeq, SessionEvent | undefined]> {
  for (const seq of [...session.surface.nodes]) {
    // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
    yield [seq, session.eventAt(seq)]
  }
}

/** Current-surface tool results in surface order. */
function toolResults(session: Session): SnapshotCandidate[] {
  const candidates: SnapshotCandidate[] = []
  for (const [seq, event] of surfaceEvents(session)) {
    /* v8 ignore next -- surface seqs are validated contiguous log references. */
    if (event?.type === 'tool/result') candidates.push({ seq, event })
  }
  return candidates
}

/** Tool name and raw arguments per call id, from the current surface's assistant messages. */
function toolCalls(session: Session): Map<ToolCallId, { name: string; arguments: string }> {
  const calls = new Map<ToolCallId, { name: string; arguments: string }>()
  for (const [, event] of surfaceEvents(session)) {
    if (event?.type !== 'assistant/message') continue
    for (const block of event.data.message.content) {
      if (block.type === 'tool-call') calls.set(block.id, { name: block.name, arguments: block.arguments })
    }
  }
  return calls
}

export default ToolResultPruner
