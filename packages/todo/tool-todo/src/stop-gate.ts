/**
 * Pre-stop verification gate. When a model-direct turn tries to end, the gate
 * checks the turn's own tool results: an edit request with no successful file
 * change, an edited file that fails a cheap parse, a reported write whose file
 * is empty on disk, or a failed project check command with no later command.
 * Any finding steers one continuation reminder naming every failure; after
 * `maxRetries` reminders in one turn the stop is allowed. Activated by
 * `dsh-tool-todo` when `config.stopGate.enabled` is true.
 */

import { statSync } from 'node:fs'
import { dirname, extname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed, UserMessage } from '@deepseek-ai/dsh-llm'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'stop-gate': { kind: 'stop-gate' } & ContextFormed
  }
}

/** Resolved stop-gate settings. */
export interface ResolvedStopGateConfig {
  /** Parse edited `.json`, `.js`/`.mjs`/`.cjs`, and `.py` files before a stop. */
  parse: boolean
  /** Hold a stop whose latest project check command failed with no later command. */
  checks: boolean
  /** Flag a reported write whose file holds no content on disk before the stop. */
  checkArtifacts: boolean
  /** Ask once for a requirements re-check on the first stop of a substantial change turn. */
  review: boolean
  /** Gate reminders per turn before the stop is allowed. */
  maxRetries: number
  /** Milliseconds one `node --check` or `py_compile` child may run before it is skipped. */
  parseTimeoutMs: number
}

/** Request wording that asks for a file change. */
const EDIT_INTENT = new RegExp(String.raw`\b(?:${[
  'fix', 'implement', 'add', 'change', 'update', 'refactor', 'write', 'create', 'make', 'remove', 'delete',
  'rename', 'modify', 'edit', 'build', 'replace', 'convert', 'move', 'patch', 'support', 'repair',
].join('|')})\b`, 'i')
/** Leading wording of a question or explanation request. */
const QUESTION = /^\s*(?:what|why|how|where|when|which|who|is|are|does|do|can|could|should|explain|describe|show|list|tell)\b/i
/** Shell commands that run a project test, build, or type check. */
const CHECK_COMMAND = new RegExp(String.raw`(?:^|[\s;&|(])(?:${[
  String.raw`(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:run\s+)?(?:test|build|typecheck|check)`,
  String.raw`npx\s+(?:tsc|vitest|jest)`,
  String.raw`python[\d.]*\s+-m\s+(?:pytest|unittest)`,
  String.raw`node\s+--test`,
  String.raw`cargo\s+(?:test|build|check)`,
  String.raw`go\s+(?:test|build|vet)`,
  String.raw`make\s+(?:test|check|build)`,
  'pytest', 'tsc', 'vitest', 'jest',
].join('|')})\b`)
/** Output that marks a real syntax failure, so a missing interpreter stub is not reported as one. */
const SYNTAX_ERROR = /SyntaxError|IndentationError|TabError/
/** Grace period for a parse child after termination starts; a fixed lifecycle constant. */
const TERMINATE_GRACE_MS = 1_000
/** Retained bytes of a parse child's output. */
const PARSE_OUTPUT_BYTES = 16 * 1024
/** Request length from which a one-file change still counts as substantial for the review check. */
export const REVIEW_MIN_REQUEST_CHARS = 300
/** The review finding: re-check every requirement, the edge cases models skip most, against the code. */
const REVIEW_FINDING = 'requirements re-check: re-read the original request and any spec or README it names. '
  + 'List every requirement, including edge cases (empty, missing and invalid input, error messages and exit codes, '
  + 'aliases and special values, limits and performance targets). Check each one against the code by running it, '
  + 'not by reading your own tests, and fix any gap. If all hold, say which ones you checked'
/** Characters of one failure line quoted in the reminder. */
const DETAIL_CHARS = 300

/** One agent's gate state for its current turn. */
interface TurnState {
  turn: number
  editIntent: boolean
  /** Total characters of user request text seen this turn. */
  requestChars: number
  reviewed: boolean
  /** Latest content per changed file path; null for a deleted file. */
  files: Map<string, string | null>
  lastCheck: { command: string; exitCode: number } | undefined
  ranAfterCheck: boolean
  retries: number
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Paths and contents a successful result changed: an edit/write value or a patch value's operation changes. */
function changedFiles(result: Readonly<ToolExecutionResult>): [string, string | null][] {
  if (result.isError) return []
  const value = record(result.value)
  if (value === undefined) return []
  if (typeof value['path'] === 'string' && typeof value['after'] === 'string') return [[value['path'], value['after']]]
  const operations = value['operations']
  if (!Array.isArray(operations)) return []
  return operations.flatMap((operation) => {
    const changes = record(operation)?.['changes']
    if (!Array.isArray(changes)) return []
    return changes.flatMap((change): [string, string | null][] => {
      const entry = record(change)
      const after = entry?.['after']
      return typeof entry?.['path'] === 'string' && (typeof after === 'string' || after === null) ? [[entry['path'], after]] : []
    })
  })
}

function userText(message: UserMessage): string {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** Disk size of a changed file; undefined when the file cannot be stat'd (missing or inaccessible). */
function diskSize(path: string): number | undefined {
  try {
    return statSync(path).size
  } catch (_unreadable) {
    // A write target that cannot be stat'd did not survive the write that reported it.
  }
}

/**
 * Findings for the turn's changed files: a successful write that reported content
 * but left an empty or missing file on disk, so the claimed success is misleading.
 * @param files - the turn's latest content per changed file path.
 * @returns one finding per reported write whose file holds no content on disk.
 */
function emptyArtifactFindings(files: Map<string, string | null>): string[] {
  const findings: string[] = []
  for (const [path, content] of files) {
    if (content === null || content.length === 0) continue
    const size = diskSize(path)
    if (size === 0) {
      findings.push(`${path} was reported written with ${content.length} characters but is 0 bytes on disk; re-check the artifact and rewrite it if the content is missing`)
    } else if (size === undefined) {
      findings.push(`${path} was reported written with ${content.length} characters but does not exist on disk; rewrite it if the file was lost`)
    }
  }
  return findings
}

/**
 * Whether user text asks for a file change: an edit verb, not phrased as a question.
 * @param text - the turn's user request text.
 * @returns true when the request expects the workspace to change.
 */
export function asksForChanges(text: string): boolean {
  return EDIT_INTENT.test(text) && !QUESTION.test(text)
}

/**
 * Whether a shell command runs a project test, build, or type check.
 * @param command - the command text.
 * @returns true for a recognized check command.
 */
export function isCheckCommand(command: string): boolean {
  return CHECK_COMMAND.test(command)
}

/**
 * Install the gate's listeners.
 * @param ctx - plugin context carrying the tool pipeline and agent events; `subprocess` is used when mounted.
 * @param config - resolved gate settings.
 */
export function installStopGate(ctx: Context, config: ResolvedStopGateConfig): void {
  const turns = new WeakMap<Agent, TurnState>()

  /** Run one parse child; returns its first syntax-error line, or undefined for a pass, a skip, or a timeout. */
  async function parseChild(subprocess: SubprocessRuntime, argv: string[], cwd: string, signal: AbortSignal): Promise<string | undefined> {
    const timeout = AbortSignal.timeout(config.parseTimeoutMs)
    const handle = subprocess.spawn({
      argv, cwd,
      stdio: { stdin: 'ignore', stdout: { maxBytes: PARSE_OUTPUT_BYTES }, stderr: { maxBytes: PARSE_OUTPUT_BYTES } },
      graceMs: TERMINATE_GRACE_MS,
      signal: AbortSignal.any([signal, timeout]),
    })
    let outcome
    try {
      outcome = await handle.done
    } catch (error: unknown) {
      ctx.logger.debug('stop gate: parse check %s could not run: %s', argv[0], error)
      return undefined
    }
    if (timeout.aborted || signal.aborted || outcome.exitCode === 0) return undefined
    /* v8 ignore next 2 -- collect-mode stdio always yields both readers. */
    const output = `${handle.collected.stderr?.readFrom(0).text ?? ''}\n${handle.collected.stdout?.readFrom(0).text ?? ''}`
    const line = output.split('\n').find(candidate => SYNTAX_ERROR.test(candidate))
    return line === undefined ? undefined : line.trim().slice(0, DETAIL_CHARS)
  }

  /** Resolve the first executable name that exists, or undefined. */
  async function resolveFirst(subprocess: SubprocessRuntime, names: string[], signal: AbortSignal): Promise<string | undefined> {
    for (const name of names) {
      try {
        return await subprocess.resolveExecutable(name, undefined, signal)
      } catch (_notOnPath) {
        // The interpreter is optional; try the next name, then skip this language.
      }
    }
    return undefined
  }

  /** Parse failures among the turn's live changed files. */
  async function parseFailures(files: Map<string, string | null>, signal: AbortSignal): Promise<string[]> {
    const failures: string[] = []
    const subprocess = ctx.get('subprocess')
    const executables = new Map<string, string | undefined>()
    const executable = async (language: 'node' | 'python'): Promise<string | undefined> => {
      if (subprocess === undefined) return undefined
      if (!executables.has(language)) {
        executables.set(language, await resolveFirst(subprocess, language === 'node' ? ['node'] : ['python3', 'python'], signal))
      }
      return executables.get(language)
    }
    for (const [path, content] of files) {
      if (content === null) continue
      const extension = extname(path).toLowerCase()
      if (extension === '.json') {
        try {
          JSON.parse(content)
        } catch (error: unknown) {
          failures.push(`${path} is not valid JSON: ${(error as Error).message.slice(0, DETAIL_CHARS)}`)
        }
        continue
      }
      const language = ['.js', '.mjs', '.cjs'].includes(extension) ? 'node' : extension === '.py' ? 'python' : undefined
      if (language === undefined || subprocess === undefined) continue
      const program = await executable(language)
      if (program === undefined) continue
      const argv = language === 'node' ? [program, '--check', path] : [program, '-m', 'py_compile', path]
      const error = await parseChild(subprocess, argv, dirname(path), signal)
      if (error !== undefined) failures.push(`${path} does not parse: ${error}`)
    }
    return failures
  }

  ctx.on('agent/pre-step', ({ agent, turn, messages }, next) => {
    let state = turns.get(agent)
    if (state?.turn !== turn) {
      state = { turn, editIntent: false, requestChars: 0, reviewed: false, files: new Map(), lastCheck: undefined, ranAfterCheck: false, retries: 0 }
      turns.set(agent, state)
    }
    for (const message of messages) {
      if (message.source.kind !== 'user') continue
      const text = userText(message)
      state.requestChars += text.length
      if (asksForChanges(text)) state.editIntent = true
    }
    return next()
  })

  ctx.on('tools/post-execute', (exec, result, next) => {
    const state = exec.agent === undefined || exec.parent !== undefined ? undefined : turns.get(exec.agent)
    if (state !== undefined) {
      for (const [path, content] of changedFiles(result)) state.files.set(path, content)
      const value = record(result.value)
      const command = record(exec.arguments)?.['command']
      if (typeof command === 'string' && typeof value?.['exitCode'] === 'number') {
        if (isCheckCommand(command)) state.lastCheck = { command: command.trim(), exitCode: value['exitCode'] }
        state.ranAfterCheck = !isCheckCommand(command) && state.lastCheck !== undefined
      }
    }
    return next()
  })

  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
    const state = turns.get(agent)
    if (signal.aborted || state?.turn !== turn || state.retries >= config.maxRetries) return
    const failures: string[] = []
    if (state.editIntent && state.files.size === 0) {
      failures.push('the request asked for changes, but no file was changed in this turn')
    }
    if (config.parse) failures.push(...await parseFailures(state.files, signal))
    if (config.checkArtifacts) failures.push(...emptyArtifactFindings(state.files))
    if (config.checks && state.lastCheck !== undefined && state.lastCheck.exitCode !== 0 && !state.ranAfterCheck) {
      failures.push(`the last project check \`${state.lastCheck.command.slice(0, DETAIL_CHARS)}\` exited ${state.lastCheck.exitCode} and was not rerun`)
    }
    const substantial = state.files.size >= 2
      || (state.files.size >= 1 && state.requestChars >= REVIEW_MIN_REQUEST_CHARS)
    if (config.review && !state.reviewed && state.editIntent && substantial) {
      state.reviewed = true
      failures.push(REVIEW_FINDING)
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- the signal can abort while the parse checks are awaited.
    if (failures.length === 0 || signal.aborted) return
    state.retries += 1
    const text = 'Before stopping, verification found:\n'
      + failures.map(failure => `- ${failure}`).join('\n')
      + '\nFix this and verify, or, if it is intended or no file change was needed, say so plainly in your final reply.'
    agent.steer(createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'stop-gate', form: 'notice', summary: `stop gate: ${failures.length} finding(s)` },
    }))
  })
}
