/**
 * Model-facing `web_search`, `web_fetch` and `web_research` tools over `ctx.web`. This package owns schemas,
 * validation, prompt guidance, limits, and presentation, never concrete providers. Enablement
 * controls tool registration; an enabled tool remains visible when its provider is unavailable
 * and fails with a structured error at execution time. An Agent sees `web_search` or `web_fetch`
 * only while `ctx.web.searchReady()` or `ctx.web.fetchReady()` reports that the selected provider
 * can authenticate for the Agent's chat route; the plugin checks again when the route, a
 * credential, or the registered Web providers change.
 * @module @deepseek-ai/dsh-tool-web
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-web'
import { applyWebSearchTool, WEB_SEARCH_MAX_QUERIES, WEB_SEARCH_MAX_RESULTS, WEB_SEARCH_SUMMARY_MAX_CHARS } from './search.ts'
import { applyWebFetchTool } from './fetch.ts'
import { applyWebResearchTool, WEB_RESEARCH_DEFAULTS } from './research.ts'

export { WEB_SEARCH_MAX_QUERIES, WEB_SEARCH_MAX_RESULTS, applyWebSearchTool, formatSearchOutput, presentSearchCall, presentSearchResult, searchMetaFromValue, searchMetaFromResult } from './search.ts'
export type { WebSearchMeta } from './search.ts'
export { applyWebFetchTool, formatFetchOutput, pageFetchResult, parseFetchArgs, presentFetchCall, presentFetchResult, fetchMetaFromValue, fetchMetaFromResult } from './fetch.ts'
export type { ParsedFetchArgs, WebFetchArgs, WebFetchFormat, WebFetchMeta, WebFetchOutput, WebFetchPage, WebFetchPaging } from './fetch.ts'
export { WEB_RESEARCH_DEFAULTS, applyWebResearchTool, bm25Scores, formatResearchOutput, normalizeUrl, parseResearchArgs, presentResearchCall, presentResearchResult, rankCandidates, researchMetaFromValue, runResearch, selectPassages, siteOf, splitPassages, tokenize } from './research.ts'
export type { ResearchCandidate, ResearchHit, ResearchIO, ResearchLimits, WebResearchArgs, WebResearchOutput, WebResearchSource } from './research.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-web'

/** Services required by the web tool suite. */
export const inject = ['tools', 'web', 'systemPrompt', 'agents']

/** Default cooperative tool-call timeout budget (ms) for the web tools. */
export const DEFAULT_WEB_TOOL_TIMEOUT_MS = 30_000

/** Default cooperative tool-call timeout budget (ms) for `web_research`, which searches and then reads pages. */
export const DEFAULT_WEB_RESEARCH_TIMEOUT_MS = 60_000

/** Default cap on one complete `web_fetch` output, including header and footer. */
export const DEFAULT_FETCH_MAX_OUTPUT_CHARS = 200_000

/** Default `max_length` of one `web_fetch` page. */
export const DEFAULT_FETCH_DEFAULT_MAX_LENGTH = 20_000

/** Default largest `max_length` a `web_fetch` call may request. */
export const DEFAULT_FETCH_MAX_LENGTH = 50_000

/**
 * Default cap on source characters rendered synchronously before paging; it matches the local
 * provider's default decoded-body cap so long pages are converted whole.
 */
export const DEFAULT_FETCH_MAX_SOURCE_CHARS = 1_000_000

/** Plugin config: which web tools to register, search and research bounds, per-tool budgets, and the fetch output cap. */
export interface Config {
  /** Register `web_search`. Defaults to true. */
  search?: boolean
  /** Register `web_fetch`. Defaults to true. */
  fetch?: boolean
  /** Upper bound on sources returned by one `web_search` call. Defaults to 10. */
  searchMaxResults?: number
  /** Upper bound on queries accepted by one `web_search` call. Defaults to 10. */
  searchMaxQueries?: number
  /** Cap on each source summary in `web_search` output, in characters. Defaults to 800. */
  searchSummaryMaxChars?: number
  /** Cooperative timeout budget (ms) for `web_fetch`. Defaults to 30000. */
  fetchTimeoutMs?: number
  /** Cooperative timeout budget (ms) for `web_search`. Defaults to 30000. */
  searchTimeoutMs?: number
  /** Cap on complete `web_fetch` output characters (and on source characters for values recorded before paging). Defaults to 200000. */
  fetchMaxOutputChars?: number
  /** `max_length` of a `web_fetch` page when the call omits it. Defaults to 20000. */
  fetchDefaultMaxLength?: number
  /** Largest `max_length` a `web_fetch` call may request. Defaults to 50000. */
  fetchMaxLength?: number
  /** Cap on source characters rendered synchronously before paging. Defaults to 1000000. */
  fetchMaxSourceChars?: number
  /** Register `web_research`. Defaults to true. */
  research?: boolean
  /** Upper bound on queries accepted by one `web_research` call. Defaults to 8. */
  researchMaxQueries?: number
  /** Sources requested from each search provider for each `web_research` query. Defaults to 8. */
  researchResultsPerQuery?: number
  /** Pages one `web_research` call reads. Defaults to 12. */
  researchReadPages?: number
  /** Pages one `web_research` call reads at once. Defaults to 6. */
  researchConcurrency?: number
  /** Budget (ms) for reading one page in `web_research`; a slower page counts as failed. Defaults to 10000. */
  researchPageTimeoutMs?: number
  /** Ranked results kept from one site in `web_research`. Defaults to 2. */
  researchPerDomain?: number
  /** Total passage characters one `web_research` call returns. Defaults to 8000. */
  researchPassageBudgetChars?: number
  /** Passages one `web_research` call returns from one source. Defaults to 3. */
  researchPassagesPerSource?: number
  /** Cooperative timeout budget (ms) for `web_research`. Defaults to 60000. */
  researchTimeoutMs?: number
  /** Rank `web_research` candidates by reciprocal rank fusion (sum of `1 / (60 + rank)` over the result lists that returned each URL) instead of query/provider agreement. Defaults to false. */
  researchRrf?: boolean
}

export const Config: z<Config> = z.object({
  search: z.boolean().default(true),
  fetch: z.boolean().default(true),
  searchMaxResults: z.number().default(WEB_SEARCH_MAX_RESULTS),
  searchMaxQueries: z.number().default(WEB_SEARCH_MAX_QUERIES),
  searchSummaryMaxChars: z.number().default(WEB_SEARCH_SUMMARY_MAX_CHARS),
  fetchTimeoutMs: z.number().default(DEFAULT_WEB_TOOL_TIMEOUT_MS),
  searchTimeoutMs: z.number().default(DEFAULT_WEB_TOOL_TIMEOUT_MS),
  fetchMaxOutputChars: z.number().default(DEFAULT_FETCH_MAX_OUTPUT_CHARS),
  fetchDefaultMaxLength: z.number().default(DEFAULT_FETCH_DEFAULT_MAX_LENGTH),
  fetchMaxLength: z.number().default(DEFAULT_FETCH_MAX_LENGTH),
  fetchMaxSourceChars: z.number().default(DEFAULT_FETCH_MAX_SOURCE_CHARS),
  research: z.boolean().default(true),
  researchMaxQueries: z.number().default(WEB_RESEARCH_DEFAULTS.maxQueries),
  researchResultsPerQuery: z.number().default(WEB_RESEARCH_DEFAULTS.resultsPerQuery),
  researchReadPages: z.number().default(WEB_RESEARCH_DEFAULTS.readPages),
  researchConcurrency: z.number().default(WEB_RESEARCH_DEFAULTS.concurrency),
  researchPageTimeoutMs: z.number().default(WEB_RESEARCH_DEFAULTS.pageTimeoutMs),
  researchPerDomain: z.number().default(WEB_RESEARCH_DEFAULTS.perDomain),
  researchPassageBudgetChars: z.number().default(WEB_RESEARCH_DEFAULTS.passageBudgetChars),
  researchPassagesPerSource: z.number().default(WEB_RESEARCH_DEFAULTS.passagesPerSource),
  researchTimeoutMs: z.number().default(DEFAULT_WEB_RESEARCH_TIMEOUT_MS),
  researchRrf: z.boolean().default(WEB_RESEARCH_DEFAULTS.rrf),
})

/** Complete config after schemastery applies every field default. */
type ResolvedConfig = Required<Config>

/** Configured count, timeout, and character caps must be positive integers. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`tool-web: ${name} must be a positive integer`)
  }
}

/**
 * Register the enabled web tools. `search`/`fetch` default to true; a product
 * that wants only one disables the other in config. Each tool's cooperative
 * timeout budget (`fetchTimeoutMs`/`searchTimeoutMs`, default 30000) is resolved
 * here and attached to the tool as `ToolDefinition.timeoutMs` for
 * `@deepseek-ai/dsh-tool-call-timeout-policy` to enforce. The tools' disposers are
 * fiber-scoped (the effect-based registries clean up on dispose), so no manual
 * teardown is needed.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery (Config) has already filled every defaulted field.
  const resolved = config as ResolvedConfig
  assertPositiveInteger('searchMaxResults', resolved.searchMaxResults)
  assertPositiveInteger('searchMaxQueries', resolved.searchMaxQueries)
  assertPositiveInteger('searchSummaryMaxChars', resolved.searchSummaryMaxChars)
  assertPositiveInteger('fetchTimeoutMs', resolved.fetchTimeoutMs)
  assertPositiveInteger('searchTimeoutMs', resolved.searchTimeoutMs)
  assertPositiveInteger('fetchMaxOutputChars', resolved.fetchMaxOutputChars)
  assertPositiveInteger('fetchDefaultMaxLength', resolved.fetchDefaultMaxLength)
  assertPositiveInteger('fetchMaxLength', resolved.fetchMaxLength)
  assertPositiveInteger('fetchMaxSourceChars', resolved.fetchMaxSourceChars)
  if (resolved.fetchDefaultMaxLength > resolved.fetchMaxLength) throw /* plain-error: invalid plugin config at load, like assertPositiveInteger. */ new Error('tool-web: fetchDefaultMaxLength must not exceed fetchMaxLength')
  for (const field of ['researchMaxQueries', 'researchResultsPerQuery', 'researchReadPages', 'researchConcurrency', 'researchPageTimeoutMs',
    'researchPerDomain', 'researchPassageBudgetChars', 'researchPassagesPerSource', 'researchTimeoutMs'] as const) {
    assertPositiveInteger(field, resolved[field])
  }
  // Research registers first so the declared tool order stays research, search, then fetch.
  if (resolved.research) {
    applyWebResearchTool(ctx, {
      maxQueries: resolved.researchMaxQueries,
      resultsPerQuery: resolved.researchResultsPerQuery,
      readPages: resolved.researchReadPages,
      concurrency: resolved.researchConcurrency,
      pageTimeoutMs: resolved.researchPageTimeoutMs,
      perDomain: resolved.researchPerDomain,
      passageBudgetChars: resolved.researchPassageBudgetChars,
      passagesPerSource: resolved.researchPassagesPerSource,
      maxSourceChars: resolved.fetchMaxSourceChars,
      rrf: resolved.researchRrf,
    }, resolved.researchTimeoutMs)
  }
  let fetchTools: AgentToolRegistry | undefined
  if (resolved.search) {
    applyWebSearchTool(
      ctx, resolved.searchMaxResults, resolved.searchMaxQueries, resolved.searchSummaryMaxChars, resolved.searchTimeoutMs,
      scope => fetchTools?.get('web_fetch', scope) !== undefined,
    )
  }
  if (resolved.fetch) {
    fetchTools = applyWebFetchTool(
      ctx, resolved.fetchTimeoutMs, resolved.fetchMaxOutputChars,
      { defaultMaxLength: resolved.fetchDefaultMaxLength, maxLength: resolved.fetchMaxLength }, resolved.fetchMaxSourceChars,
    )
  }
}
