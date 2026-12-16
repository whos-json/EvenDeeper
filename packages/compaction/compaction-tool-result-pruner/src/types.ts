import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionSeq } from '@deepseek-ai/dsh-session/types'

/** Character-budget policy for deterministic tool-result pruning. */
export interface ToolResultPruneConfig {
  /** Prune when total text exceeds this many Unicode code points. Defaults to `8192`. */
  thresholdChars?: number
  /** Maximum leading Unicode code points retained. Defaults to `4096`. */
  headChars?: number
  /** Maximum trailing Unicode code points retained. Defaults to `1024`. */
  tailChars?: number
  /**
   * `trim` replaces only the middle of over-threshold results. `stub` first rewrites results outside the
   * `protectRecent` newest ones: a text result identical to a later one becomes a one-line back-reference, and one of
   * at least `stubMinChars` code points becomes a one-line stub naming the tool, its arguments, its size, and the
   * spill locator its original text was saved to; then trims what remains. A result whose spill save fails, or any
   * result when no `spillStore` service is mounted, is not stubbed. Defaults to `trim`.
   */
  mode?: 'trim' | 'stub'
  /** Minimum Unicode code points of a result stubbed in `stub` mode. Defaults to `2000`. */
  stubMinChars?: number
  /**
   * Newest tool results left whole: never trimmed (outside context-overflow recovery), and in `stub` mode never
   * stubbed or deduplicated. Defaults to `8`.
   */
  protectRecent?: number
}

/** Validated, detached, deeply immutable pruning configuration. */
export interface ResolvedConfig {
  readonly thresholdChars: number
  readonly headChars: number
  readonly tailChars: number
  readonly mode: 'trim' | 'stub'
  readonly stubMinChars: number
  readonly protectRecent: number
}

/** Cited source event and size accounting for one landed surface replacement. */
export interface PrunedEntry {
  /** Full-fidelity tool-result event shadowed by the replacement. */
  readonly originalSeq: SessionSeq
  /** Newly appended pruned tool-result event. */
  readonly replacementSeq: SessionSeq
  /** Tool call shared by the original and replacement. */
  readonly callId: ToolCallId
  /** Original text size in Unicode code points. */
  readonly charsBefore: number
  /** Replacement text size in Unicode code points. */
  readonly charsAfter: number
}

/** Aggregate outcome of one stable-surface pruning pass. */
export interface PruneResult {
  /** Replacements in the snapshotted surface order. */
  readonly pruned: readonly PrunedEntry[]
  /** Total Unicode code points removed across replacements. */
  readonly charsRemoved: number
}
