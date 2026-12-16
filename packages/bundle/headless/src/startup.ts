/**
 * The one-shot app's command-line provider: it parses the task positional,
 * Session identity, permission options, run budgets, output mode, and help, then publishes
 * {@link HEADLESS_STARTUP_SERVICE}. The runner is an ordinary consumer whose
 * lazy config waits for that service.
 * @module @deepseek-ai/dsh-headless/startup
 */

import { Command, CommanderError, Option } from 'commander'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'
import { APPROVAL_POLICIES, type ApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import { boundJsonLine } from './json-stream.ts'
import { internals } from './startup-internals.ts'

/** Stable Cordis plugin name. */
export const name = 'headless-startup'

/** Services required before the task can be resolved. */
export const inject = ['cmdlineArgs']

/** Service provided by this plugin and injected by the one-shot runner. */
export const HEADLESS_STARTUP_SERVICE = 'headlessStartup'

/** What the runner row reads from {@link HEADLESS_STARTUP_SERVICE}. */
export interface HeadlessStartupValues {
  /** The task text this invocation asked for; absent when the runner reads stdin. */
  task: string | undefined
  /** Exact Session identity to adopt; absent for a fresh random identity. */
  sessionId: string | undefined
  /** Whether stdout carries the machine-readable event stream instead of final text. */
  json: boolean
  /** Permission preset to apply before the task; absent preserves session policy. */
  permissionMode?: string
  /** Approval behavior applied after the permission preset; absent keeps the current policy. */
  approvalPolicy?: ApprovalPolicy
  /** Explicit absolute write grants for this invocation; absent adds no directories. */
  additionalWritableRoots?: string[]
  /** Root-agent model-step budget across the run (`--max-steps`); absent is unbounded. */
  maxSteps?: number
  /** Cumulative input plus output token budget across the run (`--max-tokens-total`); absent is unbounded. */
  maxTokensTotal?: number
  /** Wall-clock budget in milliseconds from task submission (`--timeout`); absent is unbounded. */
  timeoutMs?: number
  /** Print one Claude Code style JSON result object instead of the final text (`--output-format json`). */
  resultJson?: boolean
  /** Resume the most recently updated top-level Session recorded in the working directory (`--continue`). */
  continueLatest?: boolean
  /** Model for this run (`--model`): `provider/model`, or a model of the default provider. */
  model?: string
  /** Text appended to the system prompt of this run's Agent (`--append-system-prompt`). */
  appendSystemPrompt?: string
  /** Tool names removed from this run's Agent (`--disallowedTools`); Claude Code names match case- and `_`-insensitively. */
  disallowedTools?: string[]
}

/** `--output-format` values, as Claude Code spells them. */
const OUTPUT_FORMATS = ['text', 'json', 'stream-json'] as const

/** Split repeatable or comma- and space-separated tool lists the way Claude Code accepts them. */
const collectTools = (value: string, previous?: string[]): string[] =>
  [...previous ?? [], ...value.split(/[\s,]+/u).filter(item => item !== '')]

/**
 * Parse a `--timeout` duration: a positive integer with an optional `ms`, `s`,
 * `m`, or `h` unit; a bare number is seconds.
 * @param text - the option value.
 * @returns the duration in milliseconds, or undefined when the text is not a positive duration.
 */
function parseDurationMs(text: string): number | undefined {
  const match = /^(\d+)(ms|s|m|h)?$/u.exec(text.trim())
  if (match === null) return undefined
  const value = Number(match[1]) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[match[2] as 'ms' | 's' | 'm' | 'h' | undefined ?? 's']
  return value > 0 && Number.isSafeInteger(value) ? value : undefined
}

/**
 * Parse a positive integer option value.
 * @param text - the option value.
 * @returns the integer, or undefined when the text is not a positive safe integer.
 */
function parsePositiveInteger(text: string): number | undefined {
  if (!/^\d+$/u.test(text.trim())) return undefined
  const value = Number(text.trim())
  return value > 0 && Number.isSafeInteger(value) ? value : undefined
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Parsed arguments of this headless invocation. */
    headlessStartup: HeadlessStartupValues
  }
}

/**
 * This app's command: the task positional, its options, and its help text.
 * @returns a fresh program, so one process can parse more than once (tests).
 */
function headlessCommand(): Command {
  return new Command()
    .name('dsh --profile headless')
    .description('Answer one task and exit; the answer goes to stdout and diagnostics to stderr.')
    .helpOption('-h, --help', 'show this help')
    .option('--json', 'write newline-delimited run events to stdout instead of the final message')
    .option('--session-id <id>', 'adopt the persisted Session with this id; an unknown id is an error')
    .option('--permission-mode <preset>', 'select a configured permission preset for this task, including on resume')
    .addOption(new Option('--approval-policy <policy>', 'set approval behavior after selecting the permission preset')
      .choices([...APPROVAL_POLICIES]))
    .option('--add-dir <path>', 'allow an additional physical absolute directory under workspace-write (repeatable)',
      (value: string, previous?: string[]) => [...previous ?? [], value])
    .option('--max-steps <n>', 'stop after n model steps and return a partial report (like claude -p --max-turns)')
    .option('--max-tokens-total <n>', 'stop once the run has used n input plus output tokens and return a partial report')
    .option('--timeout <duration>', 'stop after this wall-clock time (90s, 10m, 1h; a bare number is seconds) and return a partial report')
    .option('-p, --print', 'accepted for Claude Code compatibility; this app always prints one answer and exits')
    .addOption(new Option('--output-format <format>', 'text (default), json (one result object), or stream-json (same as --json)')
      .choices([...OUTPUT_FORMATS]))
    .option('-r, --resume <id>', 'same as --session-id')
    .option('-c, --continue', 'resume the most recent Session recorded in this directory')
    .option('--max-turns <n>', 'same as --max-steps')
    .option('--model <model>', 'model for this run: provider/model, or a model of the default provider')
    .option('--append-system-prompt <text>', 'append text to the system prompt for this run')
    .option('--disallowedTools <tools>', 'remove these tools from the agent (comma or space separated, repeatable); Claude Code names are accepted',
      collectTools)
    .option('--allowedTools <tools>', 'accepted for Claude Code compatibility but not applied: use --permission-mode', collectTools)
    .argument('[task...]', 'the task text; multiple words are joined by spaces, and `-` reads stdin')
    .addHelpText('after', `
Examples:
  dsh --profile headless "run the tests"          answer one task and exit
  echo "run the tests" | dsh --profile headless   read the task from stdin
  dsh --profile headless --json "run the tests"   emit machine-readable run events
  dsh --profile headless --session-id session-… "continue"   resume an existing Session
  dsh --profile headless --permission-mode workspace-write --add-dir /repo/.git "commit the fix"
                                                        grant shared Git metadata for this task
  dsh --profile headless --max-steps 20 --timeout 10m --json "fix the lint errors"
                                                        bound an unattended run
  dsh -p --output-format json --continue "and now the docs"   Claude Code style flags
`)
}

/**
 * Whether the raw invocation asks for the machine-readable stream. The scan
 * stops at `--` and skips option operands, so a literal `--json` used as
 * an option value or a positional never installs the JSON error override.
 * @param argv - the invocation's raw arguments.
 * @returns whether `--json` is a real flag of this invocation.
 */
function jsonRequested(argv: readonly string[]): boolean {
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--') return false
    if (argument === '--json') return true
    if (argument === '--output-format') return argv[index + 1] === 'stream-json'
    if (argument === '--session-id' || argument === '--permission-mode' || argument === '--approval-policy' || argument === '--add-dir'
      || argument === '--max-steps' || argument === '--max-tokens-total' || argument === '--timeout' || argument === '--resume'
      || argument === '-r' || argument === '--max-turns' || argument === '--model' || argument === '--append-system-prompt'
      || argument === '--disallowedTools' || argument === '--allowedTools') index += 1
  }
  return false
}

/**
 * Parse and provide the one-shot task as an ordinary Cordis service. The
 * command's action publishes the task; a missing task on an interactive stdin
 * is a usage error, so on rejection (and on `--help`) nothing is provided.
 * @param ctx - plugin context carrying the command line.
 */
export function apply(ctx: Context): void {
  const program = headlessCommand()
  // The raw snapshot decides the JSON contract: Commander rejects a grammar
  // error (an unknown option, a missing option value) before the action runs,
  // and such a rejection still owes a --json caller the error event.
  if (jsonRequested(ctx.get('cmdlineArgs')?.get() ?? [])) {
    program.error = (message: string, errorOptions?: Parameters<Command['error']>[1]): never => {
      // The event message matches the runner's runtime errors, which carry no
      // commander `error: ` prefix.
      const payload = boundJsonLine({ type: 'error', message: message.replace(/^error: /, '') })
      internals.stdout.write(`${payload}\n`)
      // The JSON contract keeps stderr to `dsh:` diagnostics, so commander's
      // own print of this message must not run; throwing the same control-flow
      // error still leaves through the launcher's exit path.
      throw new CommanderError(1, errorOptions?.code ?? 'commander.error', message)
    }
  }
  program.action(() => {
    if (program.args.length > 1 && program.args.includes('-')) {
      program.error('error: `-` must be the only task argument')
    }
    const joined = program.args.join(' ')
    if (program.args.length > 0 && joined.trim() === '') {
      program.error('error: a task is required, for example: dsh --profile headless "run the tests"')
    }
    const task = program.args.length === 0 ? undefined : joined
    if (task === undefined && internals.stdinIsTty()) {
      program.error('error: a task is required, for example: dsh --profile headless "run the tests"')
    }
    const options = program.opts<{
      json?: boolean
      sessionId?: string
      permissionMode?: string
      approvalPolicy?: ApprovalPolicy
      addDir?: string[]
      maxSteps?: string
      maxTokensTotal?: string
      timeout?: string
      outputFormat?: typeof OUTPUT_FORMATS[number]
      resume?: string
      continue?: boolean
      maxTurns?: string
      model?: string
      appendSystemPrompt?: string
      disallowedTools?: string[]
      allowedTools?: string[]
    }>()
    if (options.resume !== undefined && options.sessionId !== undefined) program.error('error: use either --resume or --session-id, not both')
    if (options.continue === true && (options.resume ?? options.sessionId) !== undefined) {
      program.error('error: --continue resumes the latest Session; it cannot be combined with --resume or --session-id')
    }
    if (options.maxTurns !== undefined && options.maxSteps !== undefined) program.error('error: use either --max-turns or --max-steps, not both')
    if (options.outputFormat !== undefined && options.json === true && options.outputFormat !== 'stream-json') {
      program.error(`error: --json conflicts with --output-format ${options.outputFormat}`)
    }
    if (options.model?.trim() === '') program.error('error: --model requires a model name')
    if (options.allowedTools !== undefined) {
      internals.stderr.write('dsh: --allowedTools is not applied; tool grants come from --permission-mode and the permission rules\n')
    }
    // A SessionId is opaque, so whitespace is part of the identity: validate
    // emptiness on the trimmed value but hand the runner the exact string.
    const sessionId = options.resume ?? options.sessionId
    if (sessionId !== undefined && sessionId.trim() === '') {
      program.error(`error: ${options.resume === undefined ? '--session-id' : '--resume'} requires a non-empty session id`)
    }
    if (options.permissionMode !== undefined && options.permissionMode.trim() === '') {
      program.error('error: --permission-mode requires a non-empty preset name')
    }
    if (options.addDir?.some(path => !isAbsolute(path) || path.includes('\0')) === true) {
      program.error('error: --add-dir requires an absolute directory path in the execution environment')
    }
    const stepsText = options.maxSteps ?? options.maxTurns
    const maxSteps = stepsText === undefined ? undefined : parsePositiveInteger(stepsText)
    if (stepsText !== undefined && maxSteps === undefined) {
      program.error(`error: ${options.maxSteps === undefined ? '--max-turns' : '--max-steps'} requires a positive integer`)
    }
    const maxTokensTotal = options.maxTokensTotal === undefined ? undefined : parsePositiveInteger(options.maxTokensTotal)
    if (options.maxTokensTotal !== undefined && maxTokensTotal === undefined) {
      program.error('error: --max-tokens-total requires a positive integer')
    }
    const timeoutMs = options.timeout === undefined ? undefined : parseDurationMs(options.timeout)
    if (options.timeout !== undefined && timeoutMs === undefined) {
      program.error('error: --timeout requires a positive duration such as 90s, 10m, or 1h')
    }
    ctx.provide(HEADLESS_STARTUP_SERVICE, {
      task,
      sessionId,
      json: options.json === true || options.outputFormat === 'stream-json',
      ...options.permissionMode === undefined ? {} : { permissionMode: options.permissionMode.trim() },
      ...options.approvalPolicy === undefined ? {} : { approvalPolicy: options.approvalPolicy },
      ...options.addDir === undefined ? {} : { additionalWritableRoots: [...new Set(options.addDir)] },
      ...maxSteps === undefined ? {} : { maxSteps },
      ...maxTokensTotal === undefined ? {} : { maxTokensTotal },
      ...timeoutMs === undefined ? {} : { timeoutMs },
      ...options.outputFormat === 'json' ? { resultJson: true } : {},
      ...options.continue === true ? { continueLatest: true } : {},
      ...options.model === undefined ? {} : { model: options.model.trim() },
      ...options.appendSystemPrompt === undefined || options.appendSystemPrompt.trim() === '' ? {} : { appendSystemPrompt: options.appendSystemPrompt },
      ...options.disallowedTools === undefined ? {} : { disallowedTools: [...new Set(options.disallowedTools)] },
    } satisfies HeadlessStartupValues)
  })
  parseCmdline(ctx, program)
}
