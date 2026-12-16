/**
 * Root-agent budgets for unattended one-shot runs (`--max-steps`,
 * `--max-tokens-total`, `--timeout`). They reuse the subagent stop-and-report
 * budget: when a limit is reached, the next model step tells the agent to stop
 * and reply with a Done/Remaining/Findings partial report, further tool calls
 * are denied, and the run ends with that report as its answer. Limits apply at
 * step boundaries, so a running model step or tool call finishes first and the
 * report step itself spends tokens and time beyond the limit.
 * @module @deepseek-ai/dsh-headless/budget
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { BudgetExhaustion, attachReportBudget, budgetNotice } from '@deepseek-ai/dsh-subagent'
import { streamUsage } from './json-stream.ts'

/** Limits for one run; an absent field leaves that dimension unbounded. */
export interface RunBudgetLimits {
  /** Model steps across every turn of the run; step `maxSteps` carries the notice and at most one more step follows for the report. */
  maxSteps?: number | undefined
  /** Cumulative provider-reported input plus output tokens across the run's steps, retried attempts included. */
  maxTokensTotal?: number | undefined
  /** Wall-clock milliseconds from task submission. */
  timeoutMs?: number | undefined
}

/** The budget that stopped a run; `final.reason` carries it in `--json` mode. */
export type BudgetStop =
  | { kind: 'max_steps'; limit: number }
  | { kind: 'max_tokens_total'; limit: number; used: number }
  | { kind: 'timeout'; limitMs: number }

/** The stop-and-report primitives the budget borrows from `dsh-subagent`. */
export interface ReportBudgetPrimitives {
  attachReportBudget: typeof attachReportBudget
  budgetNotice: typeof budgetNotice
}

/** The live budget of one run. */
export interface RunBudget {
  /** Attach the budget to the run's Agent inside its creation `setup`. */
  setup(agentCtx: Context, agent: Agent): void
  /** Start the wall clock; call when the task is submitted. */
  start(): void
  /** The first budget that was reached, if any. */
  readonly stop: BudgetStop | undefined
}

/** Closing sentence of the root agent's partial-report notice. */
const ROOT_RESUMER = 'The caller can continue the remaining work in a later run of this Session.'

/**
 * Whether any limit is set.
 * @param limits - the run's limits.
 * @returns true when at least one dimension is bounded.
 */
export function hasRunBudget(limits: RunBudgetLimits): boolean {
  return limits.maxSteps !== undefined || limits.maxTokensTotal !== undefined || limits.timeoutMs !== undefined
}

/**
 * Create the budget for one run. Steps and tokens are counted from the root
 * Agent's own Session events; subagent sessions are not included.
 * @param limits - the run's limits.
 * @param primitives - stop-and-report primitives from `dsh-subagent`.
 * @param now - wall clock in milliseconds.
 * @returns the run budget.
 */
export function createRunBudget(
  limits: RunBudgetLimits,
  primitives: ReportBudgetPrimitives,
  now: () => number = Date.now,
): RunBudget {
  let stop: BudgetStop | undefined
  let startedAt: number | undefined
  let steps = 0
  let tokens = 0
  const reached = (found: BudgetStop, exhaustion: BudgetExhaustion): BudgetExhaustion => {
    stop ??= found
    return exhaustion
  }
  const exhausted = (): BudgetExhaustion | undefined => {
    const { maxSteps, maxTokensTotal, timeoutMs } = limits
    // `step/start` is appended after pre-step, so the entering step is `steps + 1`.
    if (maxSteps !== undefined && steps + 1 >= maxSteps) {
      return reached({ kind: 'max_steps', limit: maxSteps }, {
        label: `step budget of ${maxSteps}`,
        notice: primitives.budgetNotice(`Step budget reached: this is step ${maxSteps} of ${maxSteps} for this task.`, ROOT_RESUMER),
      })
    }
    if (maxTokensTotal !== undefined && tokens > maxTokensTotal) {
      return reached({ kind: 'max_tokens_total', limit: maxTokensTotal, used: tokens }, {
        label: `token budget of ${maxTokensTotal}`,
        notice: primitives.budgetNotice(
          `Token budget reached: this task has used ${tokens} of ${maxTokensTotal} input and output tokens.`, ROOT_RESUMER),
      })
    }
    if (timeoutMs !== undefined && startedAt !== undefined && now() - startedAt >= timeoutMs) {
      return reached({ kind: 'timeout', limitMs: timeoutMs }, {
        label: `time budget of ${timeoutMs} ms`,
        notice: primitives.budgetNotice(`Time budget reached: this task has used its ${timeoutMs} ms wall-clock limit.`, ROOT_RESUMER),
      })
    }
    return undefined
  }
  return {
    setup(agentCtx: Context, agent: Agent): void {
      agentCtx.on('session/event', (session, event) => {
        if (session !== agent.session) return
        if (event.type === 'step/start') steps += 1
        let usage
        if (event.type === 'assistant/attempt') usage = streamUsage(event.data.stream)
        else if (event.type === 'assistant/message') usage = event.data.usage ?? streamUsage(event.data.stream)
        if (usage !== undefined) tokens += usage.inputTokens + usage.outputTokens
      })
      primitives.attachReportBudget(agentCtx, exhausted)
    },
    start(): void {
      startedAt = now()
    },
    get stop(): BudgetStop | undefined {
      return stop
    },
  }
}
