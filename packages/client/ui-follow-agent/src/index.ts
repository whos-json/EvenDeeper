/** Host Loader entry declaring the follow-the-agent live-view caps; following itself belongs to the Client. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { FOLLOW_LIMIT_DEFAULTS } from './defaults.ts'
import type { FollowAgentConfig, FollowAgentLimits } from './types.ts'

/** Live-view caps synced to the browser. */
export type Config = FollowAgentConfig

/** Deployment caps synced to the browser, which applies them to each file it opens. */
export const Config: z<{ limits?: Partial<FollowAgentLimits> }, Config> = z.object({
  limits: z.object({
    maxBytes: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(FOLLOW_LIMIT_DEFAULTS.maxBytes),
    maxLines: z.natural().min(1).max(Number.MAX_SAFE_INTEGER).default(FOLLOW_LIMIT_DEFAULTS.maxLines),
  }).default({}).volatile(),
})

/**
 * Register the browser plugin without Host behavior; the Loader validates the entry's Config, and the browser face
 * receives its volatile fields.
 * @param _ctx - Host context; unused.
 * @param _config - validated Config; unused on the Host.
 */
export function apply(_ctx: Context, _config: Config): void {}
