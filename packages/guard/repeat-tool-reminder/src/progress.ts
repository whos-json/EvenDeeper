/**
 * Per-agent progress state for the recovery rules and the stall detector:
 * the last failed command, missing-artifact hints already given, commands seen
 * since the last user message, and model steps without an edit or a new
 * command. Pure state; the plugin entry owns delivery and reset.
 */

import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'

/** Error output naming a missing file, module, package, or command. */
const MISSING_ARTIFACT = new RegExp([
  'ENOENT', 'no such file or directory', 'cannot find (?:module|package)', 'module not found', 'ModuleNotFoundError',
  'no module named', 'command not found', 'is not recognized as (?:an internal or external command|the name of a cmdlet)',
  'not installed',
].join('|'), 'i')

/** Characters of the matched error line kept to tell two missing artifacts apart. */
const ARTIFACT_KEY_CHARS = 200

/** One-line hint appended after a tool error that names a missing artifact. */
export const MISSING_ARTIFACT_HINT =
  'Hint: this error names a missing file, module, or command. Address that artifact first '
  + '(create it, fix the path, or install the dependency), or check that the dependency exists before retrying.'

/** Refusal reason for a verbatim retry of a command that just failed. */
export const REPEAT_FAILED_DENIAL =
  'This exact command just failed and nothing changed; change something first '
  + '(edit the code, fix the environment, or run a different command) before running it again.'

/** The command text of a call whose arguments carry a string `command`, whitespace-normalized. */
function commandText(args: unknown): string | undefined {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return undefined
  const command = (args as Record<string, unknown>)['command']
  return typeof command === 'string' ? command.trim().replace(/\s+/g, ' ') : undefined
}

/** The record view of a result value, or undefined for a non-object value. */
function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/**
 * Whether a settled result changed a file: an `edit`/`write` value with string
 * `path` and `after`, or a patch value with a completed operation.
 * @param result - the call's settled result.
 * @returns true for a successful file mutation.
 */
export function isFileMutation(result: Readonly<ToolExecutionResult>): boolean {
  if (result.isError) return false
  const value = record(result.value)
  if (value === undefined) return false
  if (typeof value['path'] === 'string' && typeof value['after'] === 'string') return true
  const operations = value['operations']
  return Array.isArray(operations) && operations.some(operation => record(operation)?.['status'] === 'completed')
}

/** Whether call arguments describe a file mutation: file content or replacement strings, or a patch body. */
function isEditAttempt(args: unknown): boolean {
  const value = record(args)
  if (value === undefined) return false
  if (typeof value['input'] === 'string' && value['input'].includes('*** Begin Patch')) return true
  const target = typeof value['file_path'] === 'string' || typeof value['path'] === 'string'
  return target && ['content', 'old_string', 'new_string', 'file_text'].some(key => typeof value[key] === 'string')
}

/** The exit code of a command result, or undefined when the value carries none. */
function exitCode(result: Readonly<ToolExecutionResult>): number | undefined {
  const code = record(result.value)?.['exitCode']
  return typeof code === 'number' ? code : undefined
}

/** Whether a todo_write result reports pending or in-progress items, or undefined for another value. */
function openTodoCount(result: Readonly<ToolExecutionResult>): number | undefined {
  const counts = record(record(result.value)?.['counts'])
  if (counts === undefined || typeof counts['pending'] !== 'number' || typeof counts['inProgress'] !== 'number') return undefined
  return counts['pending'] + counts['inProgress']
}

/** The first error line naming a missing artifact, normalized; undefined when none matches or the call succeeded. */
function missingArtifact(result: Readonly<ToolExecutionResult>): string | undefined {
  const code = exitCode(result)
  if (!result.isError && (code === undefined || code === 0)) return undefined
  const text = result.content.map(block => block.type === 'text' ? block.text : '').join('\n')
  const line = text.split('\n').find(candidate => MISSING_ARTIFACT.test(candidate))
  return line?.trim().replace(/\d+/g, '#').slice(0, ARTIFACT_KEY_CHARS)
}

/** Which progress rules are active. */
export interface ProgressRules {
  /** Refuse verbatim failed-command retries and hint after missing-artifact errors. */
  readonly recovery: boolean
  /** Model steps without progress before the stall reminder; 0 disables it. */
  readonly stallSteps: number
}

/** One agent's progress state between user messages. */
export class ProgressTracker {
  /** Identity of the latest command when it exited non-zero and nothing changed since. */
  private failedCommand: string | undefined
  private readonly hinted = new Set<string>()
  private readonly seenCommands = new Set<string>()
  private progressed = false
  private idleSteps = 0
  private openTodos = false
  private editAttempted = false
  private stallReminded = false

  /**
   * @param rules - the active rules and the stall step count.
   */
  constructor(private readonly rules: ProgressRules) {}

  /**
   * Whether a call is a verbatim retry of the command that just failed with nothing changed since.
   * @param toolName - the called tool.
   * @param args - the call's parsed arguments.
   * @returns true when the call should be refused.
   */
  refuses(toolName: string, args: unknown): boolean {
    if (!this.rules.recovery || this.failedCommand === undefined) return false
    const command = commandText(args)
    return command !== undefined && JSON.stringify([toolName, command]) === this.failedCommand
  }

  /**
   * Advance the state with one model-direct call result.
   * @param toolName - the called tool.
   * @param args - the call's parsed arguments.
   * @param result - the call's settled result.
   * @returns the missing-artifact hint when it applies to this result, otherwise undefined.
   */
  observe(toolName: string, args: unknown, result: Readonly<ToolExecutionResult>): string | undefined {
    const todos = openTodoCount(result)
    if (todos !== undefined) this.openTodos = todos > 0
    if (isEditAttempt(args)) this.editAttempted = true
    if (isFileMutation(result)) {
      this.failedCommand = undefined
      this.progressed = true
      return undefined
    }
    const command = commandText(args)
    const code = exitCode(result)
    if (command !== undefined && code !== undefined) {
      const key = JSON.stringify([toolName, command])
      if (!this.seenCommands.has(key)) {
        this.seenCommands.add(key)
        this.progressed = true
      }
      if (code !== 0) this.failedCommand = key
      else if (this.failedCommand !== key) this.failedCommand = undefined
    }
    if (!this.rules.recovery) return undefined
    const artifact = missingArtifact(result)
    if (artifact === undefined || this.hinted.has(artifact)) return undefined
    this.hinted.add(artifact)
    return MISSING_ARTIFACT_HINT
  }

  /**
   * Close one model step: count it as idle unless it edited a file or ran a new command.
   * @returns the stall reminder when the idle count reaches the threshold for the first time
   *   while open todos or an edit attempt show the turn is implementation work, otherwise undefined.
   */
  step(): string | undefined {
    this.idleSteps = this.progressed ? 0 : this.idleSteps + 1
    this.progressed = false
    if (this.rules.stallSteps === 0 || this.stallReminded || this.idleSteps < this.rules.stallSteps) return undefined
    if (!this.openTodos && !this.editAttempted) return undefined
    this.stallReminded = true
    return `You've explored for ${this.idleSteps} steps without changing anything; `
      + 'switch to implementing and testing, or report a concrete blocker.'
  }
}
