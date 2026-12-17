/**
 * Configuration vocabulary for the replay-aware basic compaction backend.
 *
 * @module @deepseek-ai/dsh-compaction-basic/types
 */

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'compaction': true
  }
}

import type { LlmCallConfig } from '@deepseek-ai/dsh-llm'

/** Policy fields shared by the default policy and exact model overrides. */
export interface CompactionPolicyConfig {
  /** Window fraction for pressure; capped at context window minus reserved output and `headroomTokens`. Defaults to `0.8`. */
  thresholdRatio?: number
  /** Additional pressure headroom beyond the routed output reservation. Non-negative integer; defaults to `65536`. */
  headroomTokens?: number
  /** Recent context retained as a fraction of context window minus reserved output tokens. Defaults to `0.16`. */
  retainRatio?: number
  /** Absolute recent-context budget; mutually exclusive with `retainRatio`. */
  retainTokens?: number
  /** Summary provider; set together with `summarizationModel`, or inherit the conversation target. */
  summarizationProvider?: string
  /** Summary model; set together with `summarizationProvider`, or inherit the conversation target. */
  summarizationModel?: string
  /** Provider generation cap for summarization. Defaults to the resolved `headroomTokens`; an explicit cap must be positive. */
  maxTokens?: number
  /** Extra attempts after the first compaction when pressure remains above threshold. Defaults to `1`. */
  compactionRetries?: number
  /** Maximum retries after canonical context overflow; `0` disables recovery. Defaults to `1`. */
  maxOverflowRetries?: number
}

/** Exact provider/model override merged over the default compaction policy. */
export interface ModelCompactPolicyConfig extends CompactionPolicyConfig {
  /** Registered provider route to match. */
  provider: string
  /** Exact routed model id to match within `provider`. */
  model: string
}

/** Basic compaction configuration with an optional exact-target policy table. */
export interface BasicCompactionConfig extends CompactionPolicyConfig {
  /** Exact provider/model overrides; duplicate targets fail plugin load. */
  modelPolicies?: ModelCompactPolicyConfig[]
  /** Enable automatic step-boundary pressure and overflow-recovery listeners. Defaults to `true`. */
  auto?: boolean
  /** Most recent file paths, with line ranges, in each checkpoint's `<recent-files>` manifest; `0` disables it. Defaults to `20`. */
  manifestFiles?: number
  /** Tail length of the latest failing tool output in each checkpoint's `<latest-failure>` block; `0` disables it. Defaults to `2000`. */
  manifestOutputChars?: number
  /**
   * Leading characters of the session's first user request in each checkpoint's `<original-request>` block, carried
   * forward across repeated compaction; `0` disables it. Defaults to `0`.
   */
  manifestRequestChars?: number
  /** Whether each checkpoint lists the pending and in-progress items of the `todos` projection in `<open-todos>`. Defaults to `false`. */
  manifestTodos?: boolean
  /** Whether each checkpoint carries the `goal` projection's objective and phase in `<goal>`. Defaults to `false`. */
  manifestGoal?: boolean
  /** Whether each checkpoint pins the negative-requirement sentences of the first user request in `<exclusions>`. Defaults to `false`. */
  manifestExclusions?: boolean
  /**
   * Summary instruction: `freeform`, the four-point handoff list, or `structured`, fixed headings (Goal, Constraints,
   * Completed Actions, Active State, Blocked, Key Decisions, Errors & Fixes, Relevant Files, Critical Context) that
   * update an earlier checkpoint's summary with the newer turns. Defaults to `freeform`.
   */
  summaryTemplate?: 'freeform' | 'structured'
}

/** Exactly one validated retention form. */
export type ResolvedRetention =
  | { readonly retainRatio: number; readonly retainTokens?: never }
  | { readonly retainRatio?: never; readonly retainTokens: number }

/** Validated policy fields shared before and after exact-target matching. */
interface ResolvedPolicyFields {
  readonly thresholdRatio: number
  readonly headroomTokens: number
  readonly summarizationProvider: string
  readonly summarizationModel: string
  readonly maxTokens: number
  readonly compactionRetries: number
  readonly maxOverflowRetries: number
}

/** Validated immutable config whose target-specific defaults remain unresolved. */
export type ResolvedConfig = ResolvedPolicyFields & ResolvedRetention & {
  readonly modelPolicies: readonly Readonly<ModelCompactPolicyConfig>[]
  readonly auto: boolean
  readonly manifestFiles: number
  readonly manifestOutputChars: number
  readonly manifestRequestChars: number
  readonly manifestTodos: boolean
  readonly manifestGoal: boolean
  readonly manifestExclusions: boolean
  readonly summaryTemplate: 'freeform' | 'structured'
}

/** Fully merged policy for one routed conversation target, before capacity scaling. */
export type ResolvedTargetPolicy = ResolvedPolicyFields & ResolvedRetention & {
  readonly target: Pick<LlmCallConfig, 'provider' | 'model'>
}

/** One routed model's concrete pressure and retention budget. */
export type ResolvedCompactSpec = Omit<ResolvedTargetPolicy, 'retainRatio' | 'retainTokens' | 'headroomTokens'> & {
  /** Adapter-declared full window; token budgets below exclude reserved output tokens. */
  readonly contextWindow: number
  readonly thresholdTokens: number
  readonly retainTokens: number
}
