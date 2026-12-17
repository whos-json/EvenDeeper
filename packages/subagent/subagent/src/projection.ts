/**
 * Pure session projections for subagent identity (mode/label) and active-turn
 * duration.
 *
 * @module @deepseek-ai/dsh-subagent/projection
 */

import { z } from 'zod'
import { SessionSeq } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { foldSubagentDescriptor } from './descriptor.ts'
import type { SubagentDescriptorData } from './descriptor.ts'
import type { SubagentActivityProjection, SubagentIdentityProjection, SubagentTimingProjection } from './projection-types.ts'

/** Fold state for a subagent's latest timing snapshot. */
export interface TimingState {
  /** Milliseconds accumulated across completed post-descriptor turns. */
  settledMs: number
  /** Current open interval kept paired inside the fold. */
  active?: { since: number; through: number } | undefined
  /** Latest pre-descriptor turn start, promoted when the child's own descriptor arrives. */
  pendingTurnStart?: number | undefined
  /** Whether the fold has crossed a descriptor in this logical log. */
  descriptorSeen: boolean
  /** Whether the latest closed post-descriptor turn completed normally; absent while a turn is open or before one closes. */
  lastTurnCompleted?: boolean | undefined
  /** Epoch ms when the latest closed post-descriptor turn ended; absent while a turn is open or before one closes. */
  lastTurnEndedAt?: number | undefined
}

const activeIntervalSchema = z.object({
  since: z.number().int().nonnegative(),
  through: z.number().int().nonnegative(),
}).strict()

const projectionSchema: z.ZodType<SubagentTimingProjection> = z.object({
  settledMs: z.number().int().nonnegative(),
  active: activeIntervalSchema.optional(),
  lastTurnCompleted: z.boolean().optional(),
  lastTurnEndedAt: z.number().int().nonnegative().optional(),
}).strict().transform(({ settledMs, active, lastTurnCompleted, lastTurnEndedAt }) => ({
  settledMs,
  ...active === undefined ? {} : { active },
  ...lastTurnCompleted === undefined ? {} : { lastTurnCompleted },
  ...lastTurnEndedAt === undefined ? {} : { lastTurnEndedAt },
}))

const timingStateSchema: z.ZodType<TimingState> = z.object({
  settledMs: z.number().int().nonnegative(),
  active: activeIntervalSchema.optional(),
  pendingTurnStart: z.number().int().nonnegative().optional(),
  descriptorSeen: z.boolean(),
  lastTurnCompleted: z.boolean().optional(),
  lastTurnEndedAt: z.number().int().nonnegative().optional(),
}).strict()

/**
 * Fold turn boundaries around the child's own durable descriptor.
 *
 * A fork seed may contain an ancestor descriptor and parent turns. Every
 * descriptor therefore resets the accumulated state; the healthy catalog
 * admits only a child with exactly one descriptor in its own suffix, making
 * the final reset the child's authoritative timing origin.
 */
export const subagentTimingProjectionDefinition = {
  key: 'subagentTiming',
  stateSchema: timingStateSchema,
  init: () => ({ descriptorSeen: false, settledMs: 0 }),
  apply: (state, event) => {
    if (event.type === 'turn/start') {
      const { lastTurnCompleted: _closed, lastTurnEndedAt: _endedAt, ...openState } = state
      return state.descriptorSeen
        ? { ...openState, active: { since: event.time, through: event.time } }
        : { ...openState, pendingTurnStart: event.time }
    }
    if (event.type === 'subagent/descriptor') {
      const activeSince = state.active?.since ?? state.pendingTurnStart
      return {
        descriptorSeen: true,
        settledMs: 0,
        ...(activeSince === undefined
          ? {}
          : { active: { since: activeSince, through: event.time } }),
      }
    }
    if (event.type === 'turn/end') {
      if (!state.descriptorSeen) {
        if (state.pendingTurnStart === undefined) return state
        const { pendingTurnStart: _closed, ...next } = state
        return next
      }
      if (state.active === undefined) return state
      const { active, ...rest } = state
      return {
        ...rest,
        settledMs: state.settledMs + Math.max(0, event.time - active.since),
        lastTurnCompleted: event.data.reason.kind === 'completed',
        lastTurnEndedAt: event.time,
      }
    }
    if (state.active === undefined) return state
    return { ...state, active: { ...state.active, through: event.time } }
  },
  wire: {
    viewSchema: projectionSchema,
    view: state => ({
      settledMs: state.settledMs,
      ...(state.active === undefined ? {} : { active: state.active }),
      ...(state.lastTurnCompleted === undefined ? {} : { lastTurnCompleted: state.lastTurnCompleted }),
      ...(state.lastTurnEndedAt === undefined ? {} : { lastTurnEndedAt: state.lastTurnEndedAt }),
    }),
  },
  // Keep stateVersion 3: `lastTurnEndedAt` is optional so pre-existing v3 cold
  // caches keep serving `settledMs` and `lastTurnCompleted` without replay.
  stateVersion: 3,
} satisfies ProjectionDefinition<'subagentTiming', TimingState>

/** Descriptor identity retained by the subagent projection. */
export interface IdentityState {
  /** Identity from the last valid descriptor; absent before one, and after an invalid one. */
  identity?: SubagentIdentityProjection | undefined
}

// The cast bridges only the optional-label arm: Zod's optional output
// includes explicit `undefined`, which exactOptionalPropertyTypes excludes
// from the public interface. The no-value state itself is the serializable
// `null` arm — never `undefined` — so every registry read and push frame
// survives JSON.stringify losslessly.
const identityValueSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('one-shot'),
    label: z.string().optional(),
    seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).transform(SessionSeq),
  }).strict(),
  z.object({
    mode: z.literal('continuable'),
    label: z.string(),
    seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).transform(SessionSeq),
  }).strict(),
]) as unknown as z.ZodType<SubagentIdentityProjection>

const identitySchema = identityValueSchema.nullable()

const identityStateSchema: z.ZodType<IdentityState> = z.object({
  identity: identityValueSchema.optional(),
}).strict()

/** Interpret one `subagent/descriptor` event's identity; no value when the payload cannot be trusted. */
function descriptorIdentity(event: SessionEvent): SubagentIdentityProjection | undefined {
  let descriptor: SubagentDescriptorData | undefined
  try {
    descriptor = foldSubagentDescriptor([event])
  } catch {
    // Only a malformed current-version payload throws in descriptor parsing;
    // a projection fold must never throw, so damage folds to no value.
    descriptor = undefined
  }
  if (descriptor === undefined) return undefined
  return descriptor.mode === 'one-shot'
    ? {
      mode: 'one-shot',
      ...descriptor.label !== undefined ? { label: descriptor.label } : {},
      seq: event.seq,
    }
    : { mode: 'continuable', label: descriptor.label, seq: event.seq }
}

/**
 * Fold the durable mode/label identity from `subagent/descriptor` events,
 * last-wins: a fork seed may replay an ancestor's descriptor, and the child's
 * own descriptor must override it — the same reset discipline as
 * {@link subagentTimingProjectionDefinition}. A malformed or unknown-version
 * payload resets to the `null` sentinel instead of throwing, so a fork of a
 * healthy ancestor never inherits an identity its own descriptor failed to
 * establish — and the reset survives every JSON push frame, so a consumer
 * holding the earlier identity replaces it instead of keeping it stale;
 * `null` ⟺ no valid descriptor, with the causes deliberately undistinguished.
 */
export const subagentIdentityProjectionDefinition = {
  key: 'subagent',
  stateSchema: identityStateSchema,
  init: () => ({}),
  apply: (state, event) => {
    if (event.type !== 'subagent/descriptor') return state
    const identity = descriptorIdentity(event)
    return identity === undefined ? {} : { identity }
  },
  wire: { viewSchema: identitySchema, view: state => state.identity ?? null },
  // Bumped when the identity gained its `seq` field: an older checkpoint row
  // would replay into a value the schema rejects, so it must refold instead.
  stateVersion: 2,
} satisfies ProjectionDefinition<'subagent', IdentityState>

/** Fold state for the subagent activity line. */
export interface ActivityState {
  /** Whether the fold has crossed a descriptor, i.e. this is a subagent session. */
  descriptorSeen: boolean
  /** Latest tool call of the open turn. */
  activity?: SubagentActivityProjection | undefined
}

const activityValueSchema = z.object({
  tool: z.string(),
  detail: z.string().optional(),
}).strict().transform(({ tool, detail }): SubagentActivityProjection => ({
  tool, ...detail === undefined ? {} : { detail },
}))

const activityStateSchema: z.ZodType<ActivityState> = z.object({
  descriptorSeen: z.boolean(),
  activity: activityValueSchema.optional(),
}).strict()

/** Argument keys whose value best says what a call is doing, most telling first. */
const DETAIL_KEYS = ['description', 'command', 'path', 'file_path', 'pattern', 'query', 'url', 'prompt'] as const
const DETAIL_MAX = 80

/**
 * Pick a call's one-line detail from its raw arguments.
 * @param raw - the call's JSON arguments, possibly malformed.
 * @returns the first line of the first non-blank telling argument, capped; undefined when none.
 */
export function activityDetail(raw: string): string | undefined {
  let args: unknown
  try {
    args = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof args !== 'object' || args === null) return undefined
  for (const key of DETAIL_KEYS) {
    const value = (args as Record<string, unknown>)[key]
    if (typeof value !== 'string') continue
    const line = value.trim().split(/\r?\n/u, 1)[0]?.trim() ?? ''
    if (line !== '') return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line
  }
  return undefined
}

/**
 * Fold the latest tool call of a subagent's open turn, for the live status
 * line under its parent's delegation card. Only sessions with a descriptor
 * fold calls, so ordinary Sessions publish nothing; a descriptor resets the
 * state like {@link subagentTimingProjectionDefinition}, and `turn/end` clears it.
 */
export const subagentActivityProjectionDefinition = {
  key: 'subagentActivity',
  stateSchema: activityStateSchema,
  init: () => ({ descriptorSeen: false }),
  apply: (state, event) => {
    if (event.type === 'subagent/descriptor') return { descriptorSeen: true }
    if (!state.descriptorSeen) return state
    if (event.type === 'turn/end' || event.type === 'turn/start') {
      return state.activity === undefined ? state : { descriptorSeen: true }
    }
    if (event.type !== 'tool/call') return state
    const detail = activityDetail(event.data.arguments)
    return { descriptorSeen: true, activity: { tool: event.data.name, ...detail === undefined ? {} : { detail } } }
  },
  wire: { viewSchema: activityValueSchema.nullable(), view: state => state.activity ?? null },
  stateVersion: 1,
} satisfies ProjectionDefinition<'subagentActivity', ActivityState>
