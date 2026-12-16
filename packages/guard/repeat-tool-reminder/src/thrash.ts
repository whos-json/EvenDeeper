/**
 * Per-agent thrash detection over model-direct tool results: a file whose
 * content returns to an earlier state, and the same failure signature from the
 * same command after consecutive edit attempts. Pure state; the plugin entry
 * owns delivery and reset.
 */

import { createHash } from 'node:crypto'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'

/** Validated thrash thresholds. */
export interface ThrashThresholds {
  /** Returns of one file to an earlier content state that produce a finding. */
  readonly revertRepeats: number
  /** Consecutive edit attempts ending in the same failure that produce a finding. */
  readonly failureRepeats: number
}

/** One detected thrash pattern; produced once, when its count reaches the configured threshold. */
export type ThrashFinding =
  | { readonly kind: 'revert'; readonly path: string; readonly count: number }
  | { readonly kind: 'failure'; readonly toolName: string; readonly signature: string; readonly count: number }

/** Lines that name a failure in test, compiler, and runtime output. */
const FAILURE_LINE = /error|fail|assert|exception|panic|traceback|cannot|undefined|expected/i
/** Lines kept from the output to form a signature. */
const SIGNATURE_LINES = 5
/** Characters of the signature kept after normalization. */
const SIGNATURE_CHARS = 400

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * Read a file-mutation value: a successful result whose value carries a string
 * `path` and string `after` (the `edit` and `write` tools), with optional prior content.
 */
function fileMutation(result: Readonly<ToolExecutionResult>): { path: string; before: string | undefined; after: string } | undefined {
  if (result.isError) return undefined
  const value = result.value
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { path, before, after } = value
  if (typeof path !== 'string' || typeof after !== 'string') return undefined
  return { path, before: typeof before === 'string' ? before : undefined, after }
}

/** The failure output of a failed call or of a command that exited non-zero; undefined for a success. */
function failureText(result: Readonly<ToolExecutionResult>): string | undefined {
  const failed = result.isError || (
    result.value !== null && typeof result.value === 'object' && !Array.isArray(result.value)
    && typeof result.value.exitCode === 'number' && result.value.exitCode !== 0
  )
  if (!failed) return undefined
  return result.content.map(block => block.type === 'text' ? block.text : '').join('\n')
}

/**
 * Normalize failure output to a signature stable across reruns: failure-naming
 * lines (or the last lines when none match), digits collapsed so timings, pids,
 * and counters do not distinguish two runs of the same failure.
 * @param text - the failure output.
 * @returns the normalized signature, at most {@link SIGNATURE_CHARS} characters.
 */
export function failureSignature(text: string): string {
  const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0)
  const failing = lines.filter(line => FAILURE_LINE.test(line))
  const chosen = failing.length > 0 ? failing.slice(0, SIGNATURE_LINES) : lines.slice(-SIGNATURE_LINES)
  return chosen.map(line => line.replace(/\d+/g, '#').replace(/\s+/g, ' ')).join('\n').slice(0, SIGNATURE_CHARS)
}

/** One agent's thrash state between user messages. */
export class ThrashDetector {
  /** Content hashes seen per file path, and how often a mutation returned to one of them. */
  private readonly files = new Map<string, { seen: Set<string>; revisits: number }>()
  /** File mutations since the last failure observation. */
  private editsSinceFailure = 0
  /** The current same-failure streak: command identity, signature, and edit attempts that ended in it. */
  private streak: { command: string; signature: string; count: number } | undefined

  /**
   * @param thresholds - validated counts at which findings are produced.
   */
  constructor(private readonly thresholds: ThrashThresholds) {}

  /**
   * Advance the state with one model-direct call result.
   * @param toolName - the called tool.
   * @param canonicalArguments - the call's canonical arguments, identifying the command.
   * @param result - the call's settled result.
   * @returns a finding when a count reaches its threshold, otherwise undefined.
   */
  observe(toolName: string, canonicalArguments: string, result: Readonly<ToolExecutionResult>): ThrashFinding | undefined {
    const mutation = fileMutation(result)
    if (mutation !== undefined) {
      this.editsSinceFailure += 1
      let file = this.files.get(mutation.path)
      if (file === undefined) {
        file = { seen: new Set(), revisits: 0 }
        this.files.set(mutation.path, file)
      }
      if (mutation.before !== undefined) file.seen.add(sha256(mutation.before))
      const after = sha256(mutation.after)
      const revisit = file.seen.has(after)
      file.seen.add(after)
      if (!revisit) return undefined
      file.revisits += 1
      return file.revisits === this.thresholds.revertRepeats
        ? { kind: 'revert', path: mutation.path, count: file.revisits }
        : undefined
    }
    const command = JSON.stringify([toolName, canonicalArguments])
    const text = failureText(result)
    if (text === undefined) {
      if (this.streak?.command === command) this.streak = undefined
      return undefined
    }
    const signature = failureSignature(text)
    const edits = this.editsSinceFailure
    this.editsSinceFailure = 0
    if (this.streak?.command !== command || this.streak.signature !== signature) {
      this.streak = { command, signature, count: 0 }
      return undefined
    }
    if (edits === 0) return undefined
    this.streak.count += 1
    return this.streak.count === this.thresholds.failureRepeats
      ? { kind: 'failure', toolName, signature, count: this.streak.count }
      : undefined
  }
}
