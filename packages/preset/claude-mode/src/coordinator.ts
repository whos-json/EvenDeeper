/**
 * Coordinator ledger for one parent Session: which ledger items were delegated,
 * how their reports settled, and the guardrails that keep a small model from
 * losing track (parallel worker cap, bounded re-delegation, completion only
 * with evidence, and the optional no-progress, round-budget, verifier and
 * scope-control checks).
 * State is in memory and starts empty after a restart.
 * @module @deepseek-ai/dsh-claude-mode/coordinator
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import { normalizeTask, type ParsedReport, type ReportVerdict } from './report.ts'

/**
 * Machine-routable Claude mode failures:
 * - `UNKNOWN_AGENT_TYPE`: `subagent_type` names no built-in or custom agent.
 * - `PARALLEL_LIMIT`: the configured number of workers is already running.
 * - `REDELEGATION_LIMIT`: the item already used its re-delegations; escalate to the user.
 * - `NO_PROGRESS`: the same task returned the same evidence twice; finalize or escalate.
 * - `ROUND_BUDGET`: the coordinator spent its delegation budget.
 * - `COMPLETION_WITHOUT_EVIDENCE`: a delegated item was marked completed without a verified report.
 * - `READ_ONLY_AGENT`: a read-only agent type called a tool that can change files or state.
 * - `TOOL_NOT_ALLOWED`: a custom agent called a tool outside its `tools` list.
 * - `LEDGER_TOO_LARGE`: a ledger file write exceeds its size cap.
 * - `COORDINATED_EDIT`: the root agent called a file-editing tool on an enforced coordinate route.
 * - `EXPLORE_BUDGET`: the root agent spent its exploration budget on a coordinate route without delegating.
 * - `THIN_BRIEF`: a worker brief is shorter than the configured minimum.
 * - `SCOPE_UNBOUND`: a new todo item carries no `requirement:` line naming the requirement it serves.
 */
export type ClaudeModeErrorCode =
  | 'UNKNOWN_AGENT_TYPE'
  | 'PARALLEL_LIMIT'
  | 'REDELEGATION_LIMIT'
  | 'NO_PROGRESS'
  | 'ROUND_BUDGET'
  | 'COMPLETION_WITHOUT_EVIDENCE'
  | 'READ_ONLY_AGENT'
  | 'TOOL_NOT_ALLOWED'
  | 'LEDGER_TOO_LARGE'
  | 'COORDINATED_EDIT'
  | 'EXPLORE_BUDGET'
  | 'THIN_BRIEF'
  | 'SCOPE_UNBOUND'

/** Name recorded in the structured error identity of Claude mode refusals. */
export const CLAUDE_MODE_ERROR_NAME = 'ClaudeModeError'

/** Typed Claude mode failure; `code` is one {@link ClaudeModeErrorCode}. */
export class ClaudeModeError extends HarnessError {
  override readonly code: ClaudeModeErrorCode

  /**
   * @param message - reason and next step for the model.
   * @param code - failure class.
   */
  constructor(message: string, code: ClaudeModeErrorCode) {
    super(message, code)
    this.name = CLAUDE_MODE_ERROR_NAME
    this.code = code
  }
}

/** Guardrail limits; each optional check is off unless enabled. */
export interface CoordinatorLimits {
  /** Workers one parent may run at once. */
  readonly maxParallelWorkers: number
  /** Extra delegations allowed for one item after a partial report. */
  readonly maxRedelegations: number
  /** Refuse a task whose last two reports carried the same evidence. */
  readonly noProgressGuard: boolean
  /** Delegations per parent Session; 0 means unlimited. */
  readonly roundBudget: number
  /** After the round budget, allow one finalizer delegation. */
  readonly finalizer: boolean
  /** Require a passing coordinator check after a delegated report before completion. */
  readonly verifier: boolean
}

/** One delegated ledger item. */
interface Item {
  readonly label: string
  attempts: number
  running: number
  verdict: ReportVerdict | 'running'
  evidence: string[]
  settledAt: number
}

/** A settled delegation the coordinator has not been told about yet. */
export interface Settlement {
  readonly label: string
  readonly verdict: ReportVerdict
  readonly attempts: number
  readonly report: ParsedReport
}

/** Ledger state of one parent Session. */
export class CoordinatorLedger {
  private readonly items = new Map<string, Item>()
  private readonly pending: Settlement[] = []
  private runningWorkers = 0
  private rounds = 0
  private finalizerUsed = false
  private clock = 0
  private lastCheck: { at: number; ok: boolean; summary: string } | undefined

  /** @param limits - guardrail configuration. */
  constructor(private readonly limits: CoordinatorLimits) {}

  /**
   * Admit one delegation or throw why it is refused.
   * @param task - the ledger item text, or the brief when no item is named.
   * @param worker - whether the delegation counts against the parallel worker cap.
   * @returns `finalizer` when this delegation is the one allowed after the round budget.
   * @throws {ClaudeModeError} `PARALLEL_LIMIT`, `REDELEGATION_LIMIT`, `NO_PROGRESS` or `ROUND_BUDGET`.
   */
  admit(task: string, worker: boolean): 'normal' | 'finalizer' {
    const key = normalizeTask(task)
    const item = this.items.get(key)
    if (worker && this.runningWorkers >= this.limits.maxParallelWorkers) {
      throw new ClaudeModeError(`${this.limits.maxParallelWorkers} workers are already running. Wait for a report before starting another worker.`, 'PARALLEL_LIMIT')
    }
    if (item !== undefined && item.running > 0) {
      throw new ClaudeModeError(`"${item.label}" is already delegated and running. Wait for its report.`, 'PARALLEL_LIMIT')
    }
    if (item !== undefined && item.attempts > this.limits.maxRedelegations && item.verdict === 'partial') {
      throw new ClaudeModeError(`"${item.label}" returned partial ${item.attempts} times. Stop delegating it: tell the user what is done, what remains and what blocks it.`, 'REDELEGATION_LIMIT')
    }
    if (this.limits.noProgressGuard && item !== undefined && item.evidence.length >= 2 && item.evidence.at(-1) === item.evidence.at(-2)) {
      throw new ClaudeModeError(`"${item.label}" was delegated again without any change in evidence. Do not loop: finalize with what you have or escalate to the user.`, 'NO_PROGRESS')
    }
    let mode: 'normal' | 'finalizer' = 'normal'
    if (this.limits.roundBudget > 0 && this.rounds >= this.limits.roundBudget) {
      if (!this.limits.finalizer || this.finalizerUsed) {
        throw new ClaudeModeError(`The delegation budget of ${this.limits.roundBudget} rounds is spent. Stop delegating and give the user an honest final report of what is done and what is not.`, 'ROUND_BUDGET')
      }
      this.finalizerUsed = true
      mode = 'finalizer'
    }
    this.rounds++
    const entry = item ?? { label: task.trim(), attempts: 0, running: 0, verdict: 'running' as const, evidence: [], settledAt: 0 }
    entry.attempts++
    entry.running++
    entry.verdict = 'running'
    this.items.set(key, entry)
    if (worker) this.runningWorkers++
    return mode
  }

  /**
   * Record a delegation's report.
   * @param task - the same text passed to {@link admit}.
   * @param worker - the same flag passed to {@link admit}.
   * @param report - the parsed final answer.
   */
  settle(task: string, worker: boolean, report: ParsedReport): void {
    const item = this.items.get(normalizeTask(task))
    if (worker) this.runningWorkers = Math.max(0, this.runningWorkers - 1)
    if (item === undefined) return
    item.running = Math.max(0, item.running - 1)
    item.verdict = report.verdict
    item.evidence.push(report.evidence)
    item.settledAt = ++this.clock
    this.pending.push({ label: item.label, verdict: report.verdict, attempts: item.attempts, report })
  }

  /**
   * Record a coordinator shell check.
   * @param ok - whether the command succeeded.
   * @param summary - first line of a failure, for the next task.
   */
  recordCheck(ok: boolean, summary: string): void {
    this.lastCheck = { at: ++this.clock, ok, summary }
  }

  /**
   * Take the settlements recorded since the previous call.
   * @returns settlements, oldest first.
   */
  drain(): Settlement[] {
    return this.pending.splice(0)
  }

  /**
   * Refusal for marking an item completed, or undefined when allowed.
   * Items that were never delegated are the coordinator's own work and pass.
   * @param content - todo item text.
   * @returns the model-facing reason.
   */
  completionProblem(content: string): string | undefined {
    const item = this.items.get(normalizeTask(content))
    if (item === undefined) return undefined
    if (item.verdict === 'running') return `"${item.label}" is still running; wait for its report before marking it completed.`
    const check = this.lastCheck !== undefined && this.lastCheck.at > item.settledAt ? this.lastCheck : undefined
    if (this.limits.verifier) {
      if (check?.ok === true) return undefined
      if (check !== undefined) {
        return `Your check after "${item.label}" failed: ${check.summary}. Delegate that failure as the next task instead of marking it completed.`
      }
      return `Rerun the check named in the report for "${item.label}" yourself before marking it completed.`
    }
    if (item.verdict === 'verified' || check?.ok === true) return undefined
    return item.verdict === 'partial'
      ? `"${item.label}" came back partial. Re-delegate its Remaining part, or run the check yourself, before marking it completed.`
      : `The report for "${item.label}" has no Evidence that a check ran. Run the check yourself or re-delegate with the check named, before marking it completed.`
  }
}

/** A todo item content line binding the item to the requirement it serves. */
const REQUIREMENT_LINE = /^[ \t]*requirement:[ \t]*\S/im

/**
 * Refusal for a `todo_write` list whose new items name no requirement, or undefined when every new item is
 * bound. Scope control: a task that names no requirement that would fail without it is an optional suggestion,
 * so its content must carry a `requirement:` line. An item whose normalized content already appears in
 * `known` is not new.
 * @param known - contents of the todo items the Session has already written.
 * @param contents - contents of the items in the written list.
 * @returns the model-facing refusal naming each unbound item.
 */
export function scopeGuardProblem(known: readonly string[], contents: readonly string[]): string | undefined {
  const seen = new Set(known.map(normalizeTask))
  const unbound = contents.filter(content => !seen.has(normalizeTask(content)) && !REQUIREMENT_LINE.test(content))
  if (unbound.length === 0) return undefined
  const listed = unbound.map(content => `"${(content.split('\n')[0] ?? '').slice(0, 80)}"`).join(', ')
  return `New todo item${unbound.length === 1 ? '' : 's'} ${listed} ${unbound.length === 1 ? 'names' : 'name'} no requirement. Every task must name the requirement that would fail without it: add a line \`requirement: <the requirement>\` to the item's content, or drop the item as an optional suggestion.`
}
