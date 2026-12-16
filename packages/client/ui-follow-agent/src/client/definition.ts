/**
 * The `follow-agent` Conversation target: one fold per root file tool call and a builder that keeps the call the
 * agent touched most recently.
 *
 * The fold reads the same events as the Chat tool row (streamed argument deltas, `tool/call`, `tool/result`) and
 * keeps its own lazy argument view, because target-owned Definitions keep independent state machines
 * ([Conversation](../../../../../docs/subsystems/conversation.md)). Subagent calls arrive on their own Session's
 * stream and never reach this target of the parent Session.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {
  ConversationMatch, ConversationNodeContext, ConversationNodeDefinition, ConversationViewBuilder,
  ConversationViewDefinition, ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { FOLLOW_TOOLS } from './locations.ts'

/** Conversation target id this package registers. */
export const FOLLOW_TARGET = 'follow-agent'

/** Lifecycle of a followed call: arguments streaming, executing, finished, or failed or interrupted. */
export type FollowPhase = 'streaming' | 'running' | 'done' | 'failed'

/** One root file tool call as the follow pane reads it. */
export interface FollowCall {
  readonly callId: string
  /** Tool name: `read`, `edit`, `write`, or `apply_patch`. */
  readonly name: string
  /** Lazy argument view; while `phase` is `streaming` it keeps growing between publications. */
  readonly args: PartialArguments
  readonly phase: FollowPhase
  /** Persisted result metadata once the result landed; untrusted JSON. */
  readonly meta: unknown
  /** Session sequence of the latest event folded into this call. */
  readonly seq: number
  /** Changes whenever a folded event changes the call, including an argument delta. */
  readonly revision: number
}

/** The target's snapshot: the call the follow pane tracks, if any. */
export interface FollowSnapshot {
  readonly current: FollowCall | undefined
}

/** Target node carrying one call. */
export interface FollowViewNode extends ConversationViewNode {
  readonly target: typeof FOLLOW_TARGET
  readonly data: FollowCall
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ConversationViewSnapshotMap {
    /** The file tool call the follow pane tracks. */
    'follow-agent': FollowSnapshot
  }
}

/** Snapshot before any file tool call. */
export const EMPTY_FOLLOW_SNAPSHOT: FollowSnapshot = Object.freeze({ current: undefined })

interface FollowState {
  callId: string
  /** Absent until a named delta or `tool/call` names the call. */
  name: string | undefined
  args: PartialArguments
  phase: FollowPhase
  meta: unknown
  seq: number
  revision: number
}

function seqOf(match: ConversationMatch): number {
  return match.event.seq
}

function fold(state: FollowState, match: ConversationMatch): FollowState {
  const event = match.event
  if (event.type === 'assistant/live-chunk') {
    const chunk = event.data.chunk
    if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
      if (state.phase !== 'streaming') return state
      return { ...state, name: chunk.block.name, args: state.args.settle(chunk.block.arguments), seq: seqOf(match), revision: state.revision + 1 }
    }
    if (chunk.type !== 'tool-call-delta' || state.phase !== 'streaming' || state.args.isSealed) return state
    state.name ??= chunk.name
    state.args.append(chunk.argumentsDelta)
    state.seq = seqOf(match)
    state.revision++
    return state
  }
  if (event.type === 'tool/call') {
    // Settling keeps the streamed view when it already holds the same text.
    return {
      ...state, name: event.data.name, phase: 'running', seq: seqOf(match), revision: state.revision + 1,
      args: state.args.settle(event.data.arguments),
    }
  }
  if (event.type === 'tool/result') {
    const failed = event.data.message.isError === true || event.data.error !== undefined
    return { ...state, phase: failed ? 'failed' : 'done', meta: event.data.meta, seq: seqOf(match), revision: state.revision + 1 }
  }
  return state
}

function startState(context: ConversationNodeContext<FollowState>, match: ConversationMatch): FollowState {
  // The Context id is the call id every matched event carries.
  const state: FollowState = {
    callId: context.id, name: undefined, args: new PartialArguments(), phase: 'streaming', meta: undefined, seq: seqOf(match), revision: 0,
  }
  return fold(state, match)
}

/** A call still streaming or running when its Step or Turn closed was interrupted. */
function interrupted(context: ConversationNodeContext<FollowState>): boolean {
  const location = context.start?.location
  if (location?.kind === 'step' && location.step.status === 'closed') return true
  return (location?.kind === 'step' || location?.kind === 'turn') && location.turn.status === 'closed'
}

/** Root file tool lifecycle on the `follow-agent` target. */
export const followDefinition: ConversationNodeDefinition<FollowState> = {
  kind: 'follow-agent-call',
  target: FOLLOW_TARGET,
  match: (event) => {
    if (event.type === 'assistant/live-chunk') {
      const chunk = event.data.chunk
      if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') return { id: String(chunk.block.id), role: 'start' }
      return chunk.type === 'tool-call-delta' ? { id: String(chunk.id), role: 'start' } : null
    }
    if (event.type === 'tool/call') return { id: String(event.data.callId), role: 'start' }
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) {
      return { id: String(event.data.message.source.callId), role: 'update' }
    }
    return null
  },
  start: (context, match) => startState(context, match),
  update: (context, match) => fold(context.state, match),
  publication: match => match.event.type === 'assistant/live-chunk' ? 'animation-frame' : 'immediate',
  buildViewNode: (context) => {
    const state = context.state
    // A call is never withdrawn once materialized: the name, once known, does not change.
    if (state === undefined || state.name === undefined || !FOLLOW_TOOLS.has(state.name)) return null
    const phase = (state.phase === 'streaming' || state.phase === 'running') && interrupted(context) ? 'failed' : state.phase
    const current = context.current.get(FOLLOW_TARGET) as FollowViewNode | null | undefined
    if (current?.data.revision === state.revision && current.data.phase === phase) return current
    return {
      key: context.key, kind: context.kind, id: context.id, target: FOLLOW_TARGET,
      data: { callId: state.callId, name: state.name, args: state.args, phase, meta: state.meta, seq: state.seq, revision: state.revision },
    } satisfies FollowViewNode
  },
}

/**
 * Pick the call the pane tracks after one call changed. The most recently changed call wins, except that a call
 * still streaming its arguments keeps the pane against a different call that only finished meanwhile.
 * @param current - the tracked call.
 * @param next - the call that changed.
 * @returns the call to track.
 */
export function chooseCall(current: FollowCall | undefined, next: FollowCall): FollowCall {
  if (current === undefined || current.callId === next.callId) return next
  if (current.phase === 'streaming' && next.phase !== 'streaming') return current
  return next
}

class FollowBuilder implements ConversationViewBuilder<FollowViewNode, FollowSnapshot> {
  readonly empty = EMPTY_FOLLOW_SNAPSHOT
  private snapshot = EMPTY_FOLLOW_SNAPSHOT

  replace(input: { readonly nodes: readonly FollowViewNode[] }): FollowSnapshot {
    let latest: FollowCall | undefined
    for (const node of input.nodes) if (latest === undefined || node.data.seq >= latest.seq) latest = node.data
    return this.track(latest)
  }

  apply(input: { readonly upserts: readonly FollowViewNode[] }): FollowSnapshot {
    let current = this.snapshot.current
    for (const node of input.upserts) current = chooseCall(current, node.data)
    return this.track(current)
  }

  private track(current: FollowCall | undefined): FollowSnapshot {
    if (current !== this.snapshot.current) this.snapshot = current === undefined ? EMPTY_FOLLOW_SNAPSHOT : { current }
    return this.snapshot
  }
}

/** Target registration creating one builder per Session. */
export const followViewDefinition: ConversationViewDefinition<FollowViewNode, FollowSnapshot> = {
  target: FOLLOW_TARGET,
  create: () => new FollowBuilder(),
}

/**
 * Register the target and its Definition.
 * @param ctx - plugin context owning both registrations.
 */
export function registerFollowTarget(ctx: Context): void {
  ctx.effect(() => ctx.uiConversation.views.register(followViewDefinition), 'ui-follow-agent: view target')
  const match = followDefinition.match.bind(followDefinition)
  ctx.effect(() => ctx.uiConversation.events.register({
    ...followDefinition,
    match: { 'assistant/live-chunk': match, 'tool/call': match, 'tool/result': match },
  }), 'ui-follow-agent: definition')
}
