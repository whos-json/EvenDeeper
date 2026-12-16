/**
 * Per-agent detector for model-direct repeat calls and, when configured, edit
 * thrash. It enriches post-execute decisions with logged model context; only
 * the opt-in `escalate` mode refuses further tool calls and ends a turn.
 * Configuration and chain semantics live in the package README; rationale
 * lives in the repeat-tool-reminder Agent Note.
 * @module @deepseek-ai/dsh-repeat-tool-reminder
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'repeat-tool-reminder': { kind: 'repeat-tool-reminder' } & ContextFormed
  }
}

import type { MessageSource } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { PostToolDecision, ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { ThrashDetector } from './thrash.ts'
import type { ThrashFinding } from './thrash.ts'
import { ProgressTracker, REPEAT_FAILED_DENIAL } from './progress.ts'

export const name = 'repeat-tool-reminder'
/** Services the guard registers on: the tool registry carries the escalation guard. */
export const inject = ['tools']

/** Error code on tool calls refused after escalation. */
const TOOL_LOOP_STUCK = 'TOOL_LOOP_STUCK'

/** Error code on a refused verbatim retry of a command that just failed. */
const TOOL_REPEAT_FAILED = 'TOOL_REPEAT_FAILED'

/**
 * Plugin config, validated by the same-named schemastery schema plus the
 * load-time checks in `apply` (misconfiguration fails loud: an empty
 * `thresholds` list, a non-integer, a value below 2, or a duplicate throws at
 * plugin load, never a silent fall-back). `include`/`exclude`/`restartCountAfter` entries are
 * `*`-wildcard predicates over tool names at call time, not references to
 * registry entries — a pattern matching no currently registered tool is valid
 * (`exclude: [mcp_*]` must stay legal in a deployment that loads no MCP tools).
 */
export interface Config {
  /** Consecutive-repeat counts that trigger a reminder (default `[3, 5, 8]`). */
  thresholds?: number[]
  /** Tool-name patterns to track; empty means every tool is tracked. */
  include?: string[]
  /** Tool-name patterns transparent to the chain (neither count nor reset). */
  exclude?: string[]
  /**
   * Tool-name patterns whose successful calls end the chain without counting,
   * such as waits and job reads that observe changing state, so repeating them
   * or repeating a call between them is not reported. Matched before
   * `include`/`exclude`; a failed call is counted like any other call.
   */
  restartCountAfter?: string[]
  /**
   * Maximum characters of canonical arguments quoted in the DETAILED reminder
   * (default 500). Large payloads (a `write` body, a long command) would
   * otherwise ride into the next request unbounded — precisely in a loop
   * scenario; the cap bounds the reminder, never the detection (the chain key
   * always compares the FULL canonical string).
   */
  argumentsPreviewChars?: number
  /** Edit-thrash detection; disabled by default. */
  thrash?: ThrashConfig
  /**
   * When true, a repeat threshold or thrash finding after the agent already
   * received a reminder in the same turn escalates: tool calls are refused for
   * the rest of the turn and the model is told to report that it is stuck. A
   * tool call attempted after that instruction ends the turn before the next
   * model request. Default false.
   */
  escalate?: boolean
  /**
   * Recovery rules; disabled by default. A model-direct call whose `command`
   * argument, whitespace-normalized, repeats the latest command after it exited
   * non-zero is refused until a file changes or a different command exits 0. A
   * failed call whose output names a missing file, module, or command gets a
   * one-line hint to address that artifact first, once per distinct error line.
   */
  recovery?: RecoveryConfig
  /** Stall detection; disabled by default. */
  stall?: StallConfig
}

/** Recovery-rule settings. */
export interface RecoveryConfig {
  /** Whether failed-command retries are refused and missing-artifact hints are added (default false). */
  enabled?: boolean
}

/**
 * Stall-detection settings. A model step counts as idle unless it changed a
 * file or ran a command not seen since the last user message. When the idle
 * count reaches `steps`, one reminder per user message asks the model to
 * implement or report a blocker, only while the latest todo list has open items
 * or the agent already attempted an edit, so question-only turns get none.
 */
export interface StallConfig {
  /** Whether the stall reminder is delivered (default false). */
  enabled?: boolean
  /** Consecutive idle model steps that trigger the reminder (default 8, integer >= 1). */
  steps?: number
}

/** Edit-thrash detection settings. */
export interface ThrashConfig {
  /** Whether thrash findings produce reminders (default false). */
  enabled?: boolean
  /** Returns of one file to an earlier content state that trigger a reminder (default 2, integer >= 1). */
  revertRepeats?: number
  /**
   * Consecutive edit attempts each followed by the same failure (same command,
   * same normalized error lines) that trigger a reminder (default 3, integer >= 1).
   */
  failureRepeats?: number
}

export const Config: z<Config> = z.object({
  thresholds: z.array(z.number()).default([3, 5, 8]),
  include: z.array(z.string()).default([]),
  exclude: z.array(z.string()).default([]),
  restartCountAfter: z.array(z.string()).default([]),
  argumentsPreviewChars: z.number().default(500),
  thrash: z.object({
    enabled: z.boolean().default(false),
    revertRepeats: z.number().default(2),
    failureRepeats: z.number().default(3),
  }).default({}),
  escalate: z.boolean().default(false),
  recovery: z.object({
    enabled: z.boolean().default(false),
  }).default({}),
  stall: z.object({
    enabled: z.boolean().default(false),
    steps: z.number().default(8),
  }).default({}),
})

/**
 * The `{kind:'repeat-tool-reminder'}` producer source stamped on every reminder
 * this guard injects — the label is load-bearing (an unlabeled context would
 * render as a user prompt in derived history).
 */
const REMINDER_SOURCE: MessageSource = { kind: 'repeat-tool-reminder' }

/**
 * The gentle first-threshold reminder. Keyed to `thresholds[0]`, not a literal
 * count, so a custom first threshold keeps the gentle-then-detailed escalation.
 */
const GENTLE_REMINDER =
  'You are repeating the exact same tool call with identical arguments. '
  + 'Carefully analyze the previous result before calling again: if the task is '
  + 'not complete, try a different approach or different arguments instead of '
  + 'repeating the call.'

/** The detailed later-threshold reminder naming the tool, the run length, and the canonical arguments. */
function detailedReminder(toolName: string, count: number, canonicalArguments: string): string {
  return 'Repeated tool call detected:\n'
    + `- tool: ${toolName}\n`
    + `- consecutive_calls: ${count}\n`
    + `- arguments: ${canonicalArguments}\n`
    + 'The repeated calls are not making progress. Do not call this tool with '
    + 'these exact arguments again. Inspect the latest result and choose a '
    + 'different action, different arguments, or finish the task if enough '
    + 'evidence has been gathered.'
}

/** Text shared by every thrash reminder after its finding-specific first line. */
const THRASH_GUIDANCE =
  'Stop editing. State your root-cause hypothesis, then do a read-only diagnostic pass: '
  + 'read the complete error output and inspect the code involved before you edit again. '
  + 'Repeating the same change will not produce a different result.'

/** The reminder for one thrash finding. */
function thrashReminder(finding: ThrashFinding): string {
  switch (finding.kind) {
    case 'revert':
      return `Edit loop detected: ${finding.path} has returned to an earlier content state ${finding.count} times. ${THRASH_GUIDANCE}`
    case 'failure':
      return `Fix loop detected: ${finding.count} consecutive edit attempts ended with the same failure from ${finding.toolName}:\n`
        + `${finding.signature}\n${THRASH_GUIDANCE}`
  }
}

/** The instruction injected on escalation. */
const STUCK_INSTRUCTION =
  'You are still looping after a loop reminder, so further tool calls in this turn are refused. '
  + 'Do not call any tool. Reply to the user now with an honest status: say that you are stuck, '
  + 'what you tried, the error or behavior that persists, your root-cause hypothesis, and what '
  + 'information or decision you need to continue.'

/** The refusal reason for tool calls after escalation. */
const STUCK_DENIAL =
  'Tool calls are stopped for this turn because the agent is stuck in a loop. '
  + 'Reply to the user with a status message instead of calling tools.'

/**
 * Deep key-sort of a parsed-JSON value so two argument objects that differ
 * only in property order canonicalize identically. Arguments reach the guard
 * as the loop's `JSON.parse` output (or its raw-string fallback for malformed
 * argument JSON), so JSON's value domain is the whole input domain — no
 * bigint, cycle, or `undefined` handling exists because no input path can
 * produce them.
 */
function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue)
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortJsonValue(record[key])
    }
    return sorted
  }
  return value
}

/** Canonical string form of a call's arguments: deep key-sort, then stringify. */
function canonicalize(argumentsValue: unknown): string {
  return JSON.stringify(sortJsonValue(argumentsValue))
}

/** Compile one `*`-wildcard pattern to an anchored RegExp (every other regex metacharacter is matched literally). */
function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[|\\{}()[\]^$+?.]/g, String.raw`\$&`)
  return new RegExp(`^${escaped.replaceAll('*', '.*')}$`)
}

/**
 * Head-truncate the canonical arguments for quoting in the detailed reminder,
 * marking how much was omitted. Bounds only the model-visible text — the
 * chain key always uses the full canonical string.
 */
function previewArguments(canonical: string, cap: number): string {
  if (canonical.length <= cap) return canonical
  return `${canonical.slice(0, cap)}… (+${canonical.length - cap} more chars)`
}

/**
 * Validate `thresholds` per the fail-loud contract and return them sorted
 * ascending (the escalation rule reads `thresholds[0]` as the gentle tier, so
 * order is normalized here, once).
 */
function validateThresholds(values: number[]): number[] {
  if (values.length === 0) {
    throw new Error('repeat-tool-reminder: `thresholds` must not be empty')
  }
  for (const value of values) {
    if (!Number.isInteger(value) || value < 2) {
      throw new Error(`repeat-tool-reminder: invalid threshold ${value} — every threshold must be an integer >= 2`)
    }
  }
  if (new Set(values).size !== values.length) {
    throw new Error('repeat-tool-reminder: `thresholds` must not contain duplicates')
  }
  return [...values].sort((a, b) => a - b)
}

/** A guard notice carrying {@link REMINDER_SOURCE} and a one-line summary. */
function notice(text: string, summary: string): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { ...REMINDER_SOURCE, form: 'notice', summary },
  })
}

/** One agent's consecutive-repeat chain: the last tracked call's identity key and its run length. */
interface Chain {
  key: string
  count: number
}

/**
 * One agent's escalation state for its current turn. `pending` marks the step
 * that delivered the stuck instruction; it becomes `armed` at the next
 * pre-step, after which an attempted tool call sets `stopNext`.
 */
interface TurnState {
  turn: number
  reminded: boolean
  escalation: 'pending' | 'armed' | undefined
  stopNext: boolean
}

/** Validate one integer threshold `>= 1` fail-loud. */
function validateCount(field: string, value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw /* plain-error: plugin load-time config validation fails loud without a machine code. */ new Error(`repeat-tool-reminder: invalid ${field} ${value} — must be an integer >= 1`)
  }
  return value
}

/**
 * Install the guard's listeners.
 * @param ctx - plugin context; listeners are scoped to it and disposed with it.
 * @param config - validated {@link Config}; `thresholds` is re-checked fail-loud here.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery's .default() guarantees the fields are set after validation.
  const thresholds = validateThresholds(config.thresholds as number[])
  const thresholdSet = new Set(thresholds)
  const includePatterns = (config.include as string[]).map(wildcardToRegExp)
  const excludePatterns = (config.exclude as string[]).map(wildcardToRegExp)
  const restartPatterns = (config.restartCountAfter as string[]).map(wildcardToRegExp)
  const argumentsPreviewChars = config.argumentsPreviewChars as number
  if (!Number.isInteger(argumentsPreviewChars) || argumentsPreviewChars < 1) {
    throw new Error(`repeat-tool-reminder: invalid argumentsPreviewChars ${argumentsPreviewChars} — must be an integer >= 1`)
  }

  const thrashConfig = config.thrash as Required<ThrashConfig>
  const thrashThresholds = {
    revertRepeats: validateCount('thrash.revertRepeats', thrashConfig.revertRepeats),
    failureRepeats: validateCount('thrash.failureRepeats', thrashConfig.failureRepeats),
  }
  const escalate = config.escalate as boolean
  const recovery = (config.recovery as Required<RecoveryConfig>).enabled
  const stallConfig = config.stall as Required<StallConfig>
  const stallSteps = validateCount('stall.steps', stallConfig.steps)
  const progressRules = { recovery, stallSteps: stallConfig.enabled ? stallSteps : 0 }
  const progressEnabled = recovery || stallConfig.enabled

  const chains = new WeakMap<Agent, Chain>()
  const detectors = new WeakMap<Agent, ThrashDetector>()
  const turns = new WeakMap<Agent, TurnState>()
  const trackers = new WeakMap<Agent, ProgressTracker>()

  /** The calling agent's progress tracker, created on first use. */
  function trackerFor(agent: Agent): ProgressTracker {
    let tracker = trackers.get(agent)
    if (tracker === undefined) {
      tracker = new ProgressTracker(progressRules)
      trackers.set(agent, tracker)
    }
    return tracker
  }

  /** Whether a tool participates in the chain (untracked calls are transparent: they neither count nor reset). */
  function tracked(toolName: string): boolean {
    if (includePatterns.length > 0 && !includePatterns.some(pattern => pattern.test(toolName))) return false
    return !excludePatterns.some(pattern => pattern.test(toolName))
  }

  /**
   * Advance the calling agent's chain for one model-direct attempt and return
   * the reminder at a configured threshold. Nested executions neither count nor reset.
   * Counting happens here — in post-execute — because denied calls also flow
   * through this waterfall (`ToolRuntime.execute` routes a deny through the
   * same pipeline), and a model hammering a denied call is exactly the loop
   * worth breaking.
   */
  function observe(exec: ToolExecution, result: Readonly<ToolExecutionResult>): UserMessage | undefined {
    if (!exec.agent || exec.parent !== undefined) return undefined
    if (!result.isError && restartPatterns.some(pattern => pattern.test(exec.name))) {
      chains.delete(exec.agent)
      return undefined
    }
    if (!tracked(exec.name)) return undefined
    const canonical = canonicalize(exec.arguments)
    const key = JSON.stringify([exec.name, canonical])
    const chain = chains.get(exec.agent)
    const count = chain !== undefined && chain.key === key ? chain.count + 1 : 1
    chains.set(exec.agent, { key, count })
    let detected: { text: string; summary: string } | undefined
    if (thrashConfig.enabled) {
      let detector = detectors.get(exec.agent)
      if (detector === undefined) {
        detector = new ThrashDetector(thrashThresholds)
        detectors.set(exec.agent, detector)
      }
      const finding = detector.observe(exec.name, canonical, result)
      if (finding !== undefined) detected = { text: thrashReminder(finding), summary: `${finding.kind} loop × ${finding.count}` }
    }
    if (detected === undefined && thresholdSet.has(count)) {
      detected = {
        text: count === thresholds[0]
          ? GENTLE_REMINDER
          : detailedReminder(exec.name, count, previewArguments(canonical, argumentsPreviewChars)),
        summary: `${exec.name} × ${count}`,
      }
    }
    if (detected === undefined) return undefined
    const state = turns.get(exec.agent)
    if (escalate && state !== undefined) {
      if (state.reminded && state.escalation === undefined) {
        state.escalation = 'pending'
        detected = { text: STUCK_INSTRUCTION, summary: 'stuck' }
      }
      state.reminded = true
    }
    return notice(detected.text, detected.summary)
  }

  if (recovery) {
    ctx.tools.guard((exec) => {
      if (exec.agent === undefined || exec.parent !== undefined) return undefined
      return trackers.get(exec.agent)?.refuses(exec.name, exec.arguments) === true
        ? { reason: REPEAT_FAILED_DENIAL, info: { name: 'ToolRepeatFailedError', code: TOOL_REPEAT_FAILED } }
        : undefined
    })
  }

  if (escalate) {
    ctx.tools.guard((exec) => {
      if (exec.agent === undefined || exec.parent !== undefined) return undefined
      return turns.get(exec.agent)?.escalation === undefined
        ? undefined
        : { reason: STUCK_DENIAL, info: { name: 'ToolLoopStuckError', code: TOOL_LOOP_STUCK } }
    })
  }

  // Observe-and-enrich, never veto here (escalation refuses calls through the
  // guard above): count first (state advances regardless of
  // the downstream outcome), DELEGATE so a later listener can still block or
  // replace, then fold the reminder onto whatever came back — additionalContexts
  // rides both decision variants, so a blocked call still gets the nudge.
  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const state = exec.agent === undefined || exec.parent !== undefined ? undefined : turns.get(exec.agent)
    if (state?.escalation === 'armed') state.stopNext = true
    const reminder = observe(exec, result)
    const hint = progressEnabled && exec.agent !== undefined && exec.parent === undefined
      ? trackerFor(exec.agent).observe(exec.name, exec.arguments, result)
      : undefined
    const downstream = await next()
    const contexts = [
      ...reminder === undefined ? [] : [reminder],
      ...hint === undefined ? [] : [notice(hint, 'missing artifact')],
    ]
    if (contexts.length === 0) return downstream
    return { ...downstream, additionalContexts: [...contexts, ...downstream.additionalContexts ?? []] }
  })

  // A user interjection changes the context; repetition across it is not a
  // loop. Delegates without attaching anything; only an escalated turn whose
  // model still called a tool is rejected.
  ctx.on('agent/pre-step', async ({ agent, messages, turn }, next): Promise<PreStepDecision> => {
    let stalled: string | undefined
    if (messages.some(message => message.source.kind === 'user')) {
      chains.delete(agent)
      detectors.delete(agent)
      trackers.delete(agent)
    } else if (progressEnabled) {
      stalled = trackerFor(agent).step()
    }
    if (escalate) {
      const state = turns.get(agent)
      if (state === undefined || state.turn !== turn) {
        turns.set(agent, { turn, reminded: false, escalation: undefined, stopNext: false })
      } else if (state.stopNext) {
        // The model called a tool after the stuck instruction: end the turn without another request.
        return { kind: 'reject' }
      } else if (state.escalation === 'pending') {
        state.escalation = 'armed'
      }
    }
    const decision = await next()
    if (stalled === undefined || decision.kind === 'reject') return decision
    return { ...decision, messages: [...decision.messages, notice(stalled, 'stall')] }
  })
}
