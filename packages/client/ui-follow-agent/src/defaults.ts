/** Default live-view caps, shared by the Host schema and the browser's fallback for an absent synced value. */
import type { FollowAgentLimits } from './types.ts'

/** Caps a Config without `limits` keys resolves to: 2 MiB and 20,000 lines. */
export const FOLLOW_LIMIT_DEFAULTS: Readonly<FollowAgentLimits> = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxLines: 20_000,
})
