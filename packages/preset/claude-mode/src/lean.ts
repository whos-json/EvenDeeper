/**
 * Lean-coordinator checks for one root request: the root exploration budget on
 * the coordinate route, the worker brief checklist, and the one-time notice
 * that a direct request grew large enough to coordinate. Every check is off
 * when its limit is 0.
 * @module @deepseek-ai/dsh-claude-mode/lean
 */

import type { TurnRoute } from './classify.ts'

/** Limits of the lean-coordinator checks; 0 turns a check off. */
export interface LeanLimits {
  /** Root read, grep and glob calls allowed on a coordinate request between delegations. */
  readonly exploreBudget: number
  /** Direct-route steps after which the escalation notice is shown. */
  readonly escalateSteps: number
  /** Files a direct request may edit before the escalation notice is shown. */
  readonly escalateFiles: number
}

/**
 * Model-facing refusal for root exploration past the budget.
 * @param calls - exploration calls already made since the last delegation.
 * @param toolName - the delegation tool name.
 * @returns the refusal text.
 */
export function exploreRefusal(calls: number, toolName: string): string {
  return `You made ${calls} read, grep or glob calls on this coordinate request without delegating, so further exploration here is refused to keep this conversation lean. `
    + `Delegate \`${toolName}\` with subagent_type explore and one precise question: what to find, where to look and what to report. `
    + 'Its findings come back as a report, never as raw tool output. Delegating resets this budget.'
}

/**
 * Model-facing one-time notice that a direct request grew large.
 * @param steps - steps the request has taken.
 * @param files - files it has edited.
 * @param toolName - the delegation tool name.
 * @returns the notice text.
 */
export function escalationNotice(steps: number, files: number, toolName: string): string {
  return [
    '<system-reminder>',
    `This request was routed direct, but it has taken ${steps} steps and edited ${files} files, so it is larger than a small change. `
    + `Consider switching to coordinate: call todo_write with the remaining steps, then give each step to \`${toolName}\` with subagent_type worker and a full brief. `
    + 'This notice is shown once per request.',
    '</system-reminder>',
  ].join('\n')
}

/**
 * Refusal for a worker brief shorter than the minimum, or undefined when it is long enough.
 * @param prompt - the brief.
 * @param minChars - minimum brief length; 0 turns the check off.
 * @param ledgerAttached - whether the ledger plan and notes are attached to the brief.
 * @returns the model-facing checklist.
 */
export function briefProblem(prompt: string, minChars: number, ledgerAttached: boolean): string | undefined {
  const length = prompt.trim().length
  if (minChars === 0 || length >= minChars) return undefined
  return [
    `This worker brief is ${length} characters. A worker sees nothing of this conversation, so rewrite the prompt (at least ${minChars} characters) to cover:`,
    '1. Goal: the outcome, in one or two sentences.',
    '2. Files or area: the paths or modules to change and to read first.',
    '3. Constraints: what must not change, such as tests, public APIs or style.',
    '4. Done criteria: the observable result that means finished.',
    '5. Verify: the exact command to run and what passing looks like.',
    ...ledgerAttached ? ['The ledger plan and notes are attached automatically; do not repeat them.'] : [],
  ].join('\n')
}

/** Lean-check state of one root request, reset by each new user request. */
export class TurnBudget {
  /** Route of the current request. */
  route: TurnRoute | undefined
  private explored = 0
  private steps = 0
  private readonly files = new Set<string>()
  private escalated = false

  /** @param limits - check limits. */
  constructor(private readonly limits: LeanLimits) {}

  /**
   * Start a new request.
   * @param route - its route.
   */
  start(route: TurnRoute): void {
    this.route = route
    this.explored = 0
    this.steps = 0
    this.files.clear()
    this.escalated = false
  }

  /**
   * Count one root exploration call, or refuse it past the budget.
   * @param toolName - the delegation tool name, for the refusal.
   * @returns the refusal text, or undefined when the call is allowed.
   */
  explore(toolName: string): string | undefined {
    if (this.limits.exploreBudget === 0 || this.route !== 'coordinate') return undefined
    if (this.explored >= this.limits.exploreBudget) return exploreRefusal(this.explored, toolName)
    this.explored++
    return undefined
  }

  /** Record a delegation; it resets the exploration budget. */
  delegated(): void {
    this.explored = 0
  }

  /**
   * Record a root file edit.
   * @param path - absolute path of the edited file.
   */
  edited(path: string): void {
    if (this.route === 'direct') this.files.add(path)
  }

  /**
   * Count one step and return the escalation notice when a direct request first passes a limit.
   * @param toolName - the delegation tool name, for the notice.
   * @returns the notice text, or undefined.
   */
  step(toolName: string): string | undefined {
    if (this.route !== 'direct' || this.escalated) return undefined
    this.steps++
    const { escalateSteps, escalateFiles } = this.limits
    const due = (escalateSteps > 0 && this.steps > escalateSteps) || (escalateFiles > 0 && this.files.size >= escalateFiles)
    if (!due) return undefined
    this.escalated = true
    return escalationNotice(this.steps - 1, this.files.size, toolName)
  }
}
