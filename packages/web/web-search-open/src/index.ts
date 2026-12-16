/**
 * Search providers that work without a DeepSeek account: a self-hosted SearXNG instance (keyless)
 * and the Brave Search and Tavily APIs (key read from an environment variable named in config).
 * Each provider is usable only once configured, so mounting the plugin alone changes nothing.
 * @module @deepseek-ai/dsh-web-search-open
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { WebError } from '@deepseek-ai/dsh-web'
import { createBraveProvider, createSearxngProvider, createTavilyProvider } from './providers.ts'

export { BRAVE_PROVIDER_ID, SEARXNG_PROVIDER_ID, TAVILY_PROVIDER_ID } from './providers.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-open'

/** The web seam these providers register into. */
export const inject = ['web']

/** SearXNG settings. */
export interface SearxngConfig {
  /** Instance URL, such as `http://127.0.0.1:8888`; empty leaves the provider unusable. The instance must enable JSON output. */
  baseUrl?: string
  /** SearXNG `safesearch`: 0 off, 1 moderate, 2 strict. */
  safesearch?: number
  /** SearXNG `language`, such as `all` or `en`. */
  language?: string
}

/** Settings of a keyed search API. */
export interface KeyedApiConfig {
  /** API origin. */
  baseUrl?: string
  /** Name of the environment variable that holds the API key; the key itself never appears in config. */
  apiKeyEnv?: string
}

/** Plugin config. */
export interface Config {
  /** Request timeout in milliseconds. */
  timeoutMs?: number
  /** Results requested when a search names no bound. */
  count?: number
  /** `User-Agent` sent to every backend. */
  userAgent?: string
  /** Self-hosted SearXNG instance. */
  searxng?: SearxngConfig
  /** Brave Search API. */
  brave?: KeyedApiConfig
  /** Tavily API. */
  tavily?: KeyedApiConfig
}

export const Config: z<Config> = z.object({
  timeoutMs: z.number().default(30_000),
  count: z.number().default(10),
  userAgent: z.string().default('EvenDeeper/0.3.0-rc.2 (+https://github.com/whos-json/EvenDeeper)'),
  searxng: z.object({
    baseUrl: z.string().default(''),
    safesearch: z.number().default(1),
    language: z.string().default('all'),
  }).default({}),
  brave: z.object({
    baseUrl: z.string().default('https://api.search.brave.com'),
    apiKeyEnv: z.string().default('BRAVE_API_KEY'),
  }).default({}),
  tavily: z.object({
    baseUrl: z.string().default('https://api.tavily.com'),
    apiKeyEnv: z.string().default('TAVILY_API_KEY'),
  }).default({}),
})

/** Config after schemastery applied every default. */
interface ResolvedConfig {
  timeoutMs: number
  count: number
  userAgent: string
  searxng: Required<SearxngConfig>
  brave: Required<KeyedApiConfig>
  tavily: Required<KeyedApiConfig>
}

/**
 * Validate settings that the schema cannot express.
 * @param config - defaulted config.
 * @throws WebError `WEB_INVALID_CONFIG` naming the first invalid field.
 */
function validate(config: ResolvedConfig): void {
  const invalid = (field: string, rule: string): WebError => new WebError(`web-search-open: ${field} must be ${rule}`, 'WEB_INVALID_CONFIG')
  if (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 2_147_483_647) throw invalid('timeoutMs', 'a positive integer within the Node timer range')
  if (!Number.isInteger(config.count) || config.count < 1) throw invalid('count', 'a positive integer')
  if (![0, 1, 2].includes(config.searxng.safesearch)) throw invalid('searxng.safesearch', '0, 1 or 2')
  const urls: [string, string][] = [['brave.baseUrl', config.brave.baseUrl], ['tavily.baseUrl', config.tavily.baseUrl]]
  if (config.searxng.baseUrl !== '') urls.push(['searxng.baseUrl', config.searxng.baseUrl])
  for (const [field, value] of urls) {
    if (!URL.canParse(value) || !/^https?:$/u.test(new URL(value).protocol)) throw invalid(field, 'an http or https URL')
  }
  for (const [field, value] of [['brave.apiKeyEnv', config.brave.apiKeyEnv], ['tavily.apiKeyEnv', config.tavily.apiKeyEnv]] as const) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) throw invalid(field, 'an environment variable name')
  }
}

/**
 * Register the SearXNG, Brave Search and Tavily providers with `ctx.web`.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery (Config) has already filled every defaulted field.
  const resolved = config as ResolvedConfig
  validate(resolved)
  const shared = { timeoutMs: resolved.timeoutMs, count: resolved.count, userAgent: resolved.userAgent }
  ctx.web.registerSearchProvider(createSearxngProvider(resolved.searxng, shared))
  ctx.web.registerSearchProvider(createBraveProvider(resolved.brave, shared))
  ctx.web.registerSearchProvider(createTavilyProvider(resolved.tavily, shared))
}
