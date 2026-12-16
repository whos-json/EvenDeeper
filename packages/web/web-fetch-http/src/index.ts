/**
 * Anonymous HTTP(S) `WebFetchProvider` plugin. It contributes to the
 * `ctx.web` registry without owning the service.
 *
 * @module @deepseek-ai/dsh-web-fetch-http
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-web'
import { WebError } from '@deepseek-ai/dsh-web'
import { HttpFetchProvider } from './provider.ts'
import type { HttpFetchLimits } from './provider.ts'

const MAX_NODE_TIMER_DELAY_MS = 2_147_483_647

export {
  LOCAL_FETCH_PROVIDER_ID,
  HttpFetchProvider,
} from './provider.ts'
export type { HttpFetchDependencies, HttpFetchLimits } from './provider.ts'
export { isPublicAddress } from './netguard.ts'

/**
 * Default `User-Agent`: an explicit product agent, never a browser disguise. Its first product
 * token selects the robots.txt group; the version matches this package's release.
 */
export const DEFAULT_USER_AGENT = 'EvenDeeper/0.3.0-rc.2 (+https://github.com/whos-json/EvenDeeper)'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-http'

/** The web seam this provider registers into. */
export const inject = ['web']

/** Plugin config: the provider's transport and size limits plus its `User-Agent` (all defaulted). */
export interface Config {
  /** Maximum response body size in bytes. */
  maxResponseBytes?: number
  /** Maximum decoded body length in characters. */
  maxBodyChars?: number
  /** Default fetch timeout in milliseconds, within Node's timer range. */
  timeoutMs?: number
  /** Maximum number of same-origin redirect hops to follow. */
  maxRedirects?: number
  /** `User-Agent` header sent on every request. */
  userAgent?: string
  /** Allow loopback, private, link-local and other non-public destinations. Defaults to false. */
  allowPrivateNetwork?: boolean
  /** Hosts (`name` or `name:port`) reachable even when non-public, such as `localhost:5173`. */
  allowedHosts?: string[]
  /** Refuse URLs the destination's robots.txt disallows for this user agent. Defaults to true. */
  respectRobotsTxt?: boolean
  /** Lifetime of a cached robots.txt policy per origin in milliseconds. */
  robotsCacheTtlMs?: number
  /** Sustained requests per second to one host. */
  rateLimitPerSecond?: number
  /** Requests one host may receive back to back. */
  rateLimitBurst?: number
  /** Longest `Retry-After` waited out once before failing, in milliseconds. */
  maxRetryWaitMs?: number
  /** Lifetime of a cached successful response in milliseconds; 0 disables the cache. */
  cacheTtlMs?: number
  /** Responses kept in the cache. */
  cacheMaxEntries?: number
}

export const Config: z<Config> = z.object({
  maxResponseBytes: z.number().default(5_000_000),
  maxBodyChars: z.number().default(1_000_000),
  timeoutMs: z.number().default(30_000),
  maxRedirects: z.number().default(5),
  userAgent: z.string().default(DEFAULT_USER_AGENT),
  allowPrivateNetwork: z.boolean().default(false),
  allowedHosts: z.array(String).default([]),
  respectRobotsTxt: z.boolean().default(true),
  robotsCacheTtlMs: z.number().default(3_600_000),
  rateLimitPerSecond: z.number().default(1),
  rateLimitBurst: z.number().default(3),
  maxRetryWaitMs: z.number().default(10_000),
  cacheTtlMs: z.number().default(300_000),
  cacheMaxEntries: z.number().default(32),
})

/** Complete config after schemastery applies every field default. */
type ResolvedConfig = Required<Config>

/** A resource limit (byte/char/length/timeout cap) must be a positive finite number. */
function assertPositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`web-fetch-http: ${name} must be a positive finite number`)
  }
}

/** Node coerces larger timer delays to 1 ms, so reject them at configuration time. */
function assertTimeoutMs(value: number): void {
  assertPositiveFinite('timeoutMs', value)
  if (value > MAX_NODE_TIMER_DELAY_MS) {
    throw new Error(`web-fetch-http: timeoutMs must be no greater than ${MAX_NODE_TIMER_DELAY_MS}`)
  }
}

/** The redirect hop cap must be a non-negative integer (0 follows no redirects). */
function assertNonNegativeInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`web-fetch-http: ${name} must be a non-negative integer`)
  }
}

/**
 * Validate the destination, pacing and cache settings: positive rates, non-negative integer
 * durations and counts, and non-blank host entries.
 * @param config - the defaulted config.
 * @throws WebError `WEB_INVALID_CONFIG` naming the first invalid field.
 */
function assertPolicyLimits(config: ResolvedConfig): void {
  const invalid = (field: string, rule: string): WebError => new WebError(`web-fetch-http: ${field} must be ${rule}`, 'WEB_INVALID_CONFIG')
  if (!Number.isFinite(config.rateLimitPerSecond) || config.rateLimitPerSecond <= 0) throw invalid('rateLimitPerSecond', 'a positive finite number')
  if (!Number.isInteger(config.rateLimitBurst) || config.rateLimitBurst < 1) throw invalid('rateLimitBurst', 'a positive integer')
  for (const field of ['robotsCacheTtlMs', 'maxRetryWaitMs', 'cacheTtlMs', 'cacheMaxEntries'] as const) {
    if (!Number.isInteger(config[field]) || config[field] < 0) throw invalid(field, 'a non-negative integer')
  }
  if (config.allowedHosts.some(entry => entry.trim() === '')) throw invalid('allowedHosts', 'a list of non-blank host entries')
}

/** Register the local HTTP(S) fetch provider with `ctx.web`. */
export function apply(ctx: Context, config: Config): void {
  // schemastery (Config) has already filled every defaulted field.
  const resolved = config as ResolvedConfig
  assertPositiveFinite('maxResponseBytes', resolved.maxResponseBytes)
  assertPositiveFinite('maxBodyChars', resolved.maxBodyChars)
  assertTimeoutMs(resolved.timeoutMs)
  assertNonNegativeInteger('maxRedirects', resolved.maxRedirects)
  assertPolicyLimits(resolved)
  const limits: HttpFetchLimits = {
    maxResponseBytes: resolved.maxResponseBytes,
    maxBodyChars: resolved.maxBodyChars,
    timeoutMs: resolved.timeoutMs,
    maxRedirects: resolved.maxRedirects,
    userAgent: resolved.userAgent,
    allowPrivateNetwork: resolved.allowPrivateNetwork,
    allowedHosts: resolved.allowedHosts,
    respectRobotsTxt: resolved.respectRobotsTxt,
    robotsCacheTtlMs: resolved.robotsCacheTtlMs,
    rateLimitPerSecond: resolved.rateLimitPerSecond,
    rateLimitBurst: resolved.rateLimitBurst,
    maxRetryWaitMs: resolved.maxRetryWaitMs,
    cacheTtlMs: resolved.cacheTtlMs,
    cacheMaxEntries: resolved.cacheMaxEntries,
  }
  ctx.web.registerFetchProvider(new HttpFetchProvider(limits))
}
