/**
 * Per-turn model-step budget for in-process subagents. When a child turn reaches
 * its budget, the child is told to stop working and report what it has, its
 * further tool calls are denied, and the report becomes the activation's
 * ordinary final answer, so the parent receives a partial result instead of an error.
 * {@link attachReportBudget} exposes the same stop-and-report mechanism for any
 * exhaustion condition, such as a root agent's token or wall-clock budget.
 *
 * @module @deepseek-ai/dsh-subagent/step-budget
 */

import type { Context } from '@deepseek-ai/cordis'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { STRUCTURED_OUTPUT_TOOL } from './structured.ts'

/** Durable attribution of the budget notice a capped agent receives. */
export interface SubagentStepBudgetMessageSource {
  readonly kind: 'subagent-step-budget'
  /** A runtime account shown without expanding the row (`notice` context form). */
  readonly form: 'notice'
  /** One-line account naming the exhausted budget. */
  readonly summary: string
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'subagent-step-budget': SubagentStepBudgetMessageSource
  }
}

/**
 * Model-facing notice that tells an agent to stop and write a partial report.
 * @param reached - opening sentence naming the exhausted budget.
 * @param resumer - closing sentence naming who continues the remaining work.
 * @returns the notice text.
 */
export function budgetNotice(reached: string, resumer: string): string {
  return `${reached} Stop working and do not call any `
    + `more tools (except \`${STRUCTURED_OUTPUT_TOOL}\` when your task requires it). Reply now with a partial report `
    + 'under these headings: "Done" (what you completed), "Remaining" (what is left), and "Findings" (your latest '
    + `results, with file locations). ${resumer}`
}

/**
 * Model-facing notice entering the last budgeted step of a child turn.
 * @param maxSteps - the exhausted per-turn step budget.
 * @returns the notice text.
 */
export function stepBudgetNotice(maxSteps: number): string {
  return budgetNotice(
    `Step budget reached: this is step ${maxSteps} of ${maxSteps} for this task.`,
    'The delegating agent will resume or reassign the remaining work.',
  )
}

/** One exhausted budget, as reported by an {@link attachReportBudget} check. */
export interface BudgetExhaustion {
  /** Lower-case budget name and limit, such as `step budget of 15`. */
  readonly label: string
  /** Model-facing notice for the report step, usually built with {@link budgetNotice}. */
  readonly notice: string
}

/**
 * Attach a stop-and-report budget to an agent during its creation window. Each
 * entered step asks `exhausted(step)`; the first step of a turn for which it
 * returns a value receives that notice, and from that step on tool calls other
 * than structured output are denied, which leaves one more step for the report.
 * An agent still calling tools after that report step has its next step
 * rejected, which ends the turn with stop reason `refusal`. The notice state
 * resets when a turn starts, so a check that stays exhausted notifies each
 * later turn at its first step. Agent disposal removes every registration.
 * @param agentCtx - the agent's scope context (`setup`'s argument).
 * @param exhausted - returns the exhausted budget for the given step number, or undefined while budget remains.
 */
export function attachReportBudget(
  agentCtx: Context,
  exhausted: (step: number) => BudgetExhaustion | undefined,
): void {
  let noticeStep: number | undefined
  let label = ''
  agentCtx.on('agent/pre-step', async (payload, next): Promise<PreStepDecision> => {
    if (payload.step === 1) noticeStep = undefined
    if (noticeStep !== undefined && payload.step > noticeStep + 1) return { kind: 'reject' }
    const decision = await next()
    if (decision.kind !== 'enter' || noticeStep !== undefined) return decision
    const reached = exhausted(payload.step)
    if (reached === undefined) return decision
    noticeStep = payload.step
    label = reached.label
    const notice = createUserMessage({
      content: [{ type: 'text', text: reached.notice }],
      source: { kind: 'subagent-step-budget', form: 'notice', summary: `${label[0]?.toUpperCase() ?? ''}${label.slice(1)} reached` },
    })
    return { ...decision, messages: [...decision.messages, notice] }
  })
  agentCtx.tools.guard(exec => noticeStep === undefined || exec.name === STRUCTURED_OUTPUT_TOOL
    ? undefined
    : `${label} exhausted: \`${exec.name}\` is not executed; reply with your partial report instead`)
}

/**
 * Attach the step budget to a child during its creation window. The step that
 * reaches `maxSteps` receives {@link stepBudgetNotice}; from that step on, tool
 * calls other than structured output are denied, which leaves one more step for
 * the report. A child still calling tools after that report step has its next
 * step rejected, which ends the turn with stop reason `refusal`.
 * Steps restart at 1 on every turn, so each follow-up message gets a fresh budget.
 * Child disposal removes every registration.
 * @param childCtx - the child agent's scope context (`setup`'s argument).
 * @param maxSteps - positive per-turn model-step budget.
 */
export function attachStepBudget(childCtx: Context, maxSteps: number): void {
  attachReportBudget(childCtx, step => step >= maxSteps
    ? { label: `step budget of ${maxSteps}`, notice: stepBudgetNotice(maxSteps) }
    : undefined)
}
