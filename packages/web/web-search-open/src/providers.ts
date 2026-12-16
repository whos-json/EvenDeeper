/**
 * Search providers for self-hosted SearXNG and the Brave Search and Tavily APIs. Each maps one
 * backend's JSON response to `WebSearchSource[]`, rejects redirects (requests may carry an API key),
 * and reports HTTP and payload failures as `WebError`.
 * @module @deepseek-ai/dsh-web-search-open/providers
 */

import { WebError } from '@deepseek-ai/dsh-web'
import type { WebSearchProvider, WebSearchRequest, WebSearchResult, WebSearchSource } from '@deepseek-ai/dsh-web'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'

/** Registry id of the SearXNG provider. */
export const SEARXNG_PROVIDER_ID = 'searxng'
/** Registry id of the Brave Search provider. */
export const BRAVE_PROVIDER_ID = 'brave-search'
/** Registry id of the Tavily provider. */
export const TAVILY_PROVIDER_ID = 'tavily'

/** Resolved settings shared by every provider. */
export interface OpenSearchSettings {
  /** Request timeout in milliseconds. */
  readonly timeoutMs: number
  /** Results requested when the search names no bound. */
  readonly count: number
  /** `User-Agent` sent to every backend. */
  readonly userAgent: string
}

/** Resolved SearXNG settings. */
export interface SearxngSettings {
  /** Instance origin and path prefix, such as `http://127.0.0.1:8888`; empty disables the provider. */
  readonly baseUrl: string
  /** SearXNG `safesearch`: 0 off, 1 moderate, 2 strict. */
  readonly safesearch: number
  /** SearXNG `language`, such as `all` or `en`. */
  readonly language: string
}

/** Resolved settings of a keyed API provider. */
export interface KeyedApiSettings {
  /** API origin. */
  readonly baseUrl: string
  /** Name of the environment variable holding the API key; never the key itself. */
  readonly apiKeyEnv: string
}

/** One HTTP request a provider sends. */
interface ProviderRequest {
  readonly url: URL
  readonly method: 'GET' | 'POST'
  readonly headers: Record<string, string>
  readonly body?: string
}

/**
 * Send one request and parse its JSON body. Redirects fail before the target is contacted; a
 * 401/403 is `WEB_PROVIDER_AUTH`, a 429 `WEB_RATE_LIMITED`, any other non-2xx `WEB_PROVIDER_ERROR`.
 * @param providerId - provider id for messages.
 * @param request - the request.
 * @param settings - timeout and user agent.
 * @param signal - caller cancellation.
 * @returns the parsed JSON value.
 */
async function requestJson(providerId: string, request: ProviderRequest, settings: OpenSearchSettings, signal: AbortSignal | undefined): Promise<unknown> {
  using d = deadline(signal, settings.timeoutMs, 'WEB_SEARCH_TIMEOUT')
  let response: Awaited<ReturnType<typeof import('undici').fetch>>
  try {
    const { fetch } = await import('undici')
    response = await fetch(request.url, {
      method: request.method,
      headers: { 'user-agent': settings.userAgent, accept: 'application/json', ...request.headers },
      ...request.body === undefined ? {} : { body: request.body },
      redirect: 'error',
      signal: d.signal,
    })
  } catch (error: unknown) {
    const timeout = timeoutOf(d.signal, 'WEB_SEARCH_TIMEOUT')
    if (timeout !== undefined) throw new WebError(`${providerId} search timed out`, 'WEB_SEARCH_TIMEOUT', { cause: timeout })
    if (d.signal.aborted) throw new WebError(`${providerId} search aborted`, 'WEB_ABORTED', { cause: error })
    throw new WebError(`${providerId} search request failed: ${error instanceof Error ? error.message : String(error)}`, 'WEB_PROVIDER_ERROR', { cause: error })
  }
  if (!response.ok) {
    await response.body?.cancel()
    const code = response.status === 401 || response.status === 403 ? 'WEB_PROVIDER_AUTH'
      : response.status === 429 ? 'WEB_RATE_LIMITED' : 'WEB_PROVIDER_ERROR'
    throw new WebError(`${providerId} search answered HTTP ${response.status}`, code)
  }
  try {
    return await response.json()
  } catch (error: unknown) {
    throw new WebError(`${providerId} search returned a body that is not JSON`, 'WEB_PROVIDER_ERROR', { cause: error })
  }
}

/**
 * Map a backend's result array to sources, skipping entries without an HTTP(S) URL.
 * @param providerId - provider id for messages.
 * @param results - the backend's result array.
 * @param fields - the backend's field names for snippet and publication time.
 * @returns the sources.
 */
function toSources(providerId: string, results: unknown, fields: { snippet: string; publishedAt?: string }): WebSearchSource[] {
  if (!Array.isArray(results)) throw new WebError(`${providerId} search response has no results array`, 'WEB_PROVIDER_ERROR')
  const sources: WebSearchSource[] = []
  for (const entry of results) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    if (typeof record.url !== 'string' || !/^https?:\/\//iu.test(record.url)) continue
    const title = typeof record.title === 'string' && record.title !== '' ? record.title : undefined
    const snippet = record[fields.snippet]
    const published = fields.publishedAt === undefined ? undefined : record[fields.publishedAt]
    sources.push({
      url: record.url,
      ...title === undefined ? {} : { title },
      ...typeof snippet === 'string' && snippet !== '' ? { snippet } : {},
      ...typeof published === 'string' && published !== '' ? { publishedAt: published } : {},
    })
  }
  return sources
}

/** The key named by `apiKeyEnv`, or `undefined` when unset or blank. */
function apiKeyOf(settings: KeyedApiSettings): string | undefined {
  const value = process.env[settings.apiKeyEnv]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/** The key, or `WEB_PROVIDER_AUTH` naming the variable to set. */
function requireKey(providerId: string, settings: KeyedApiSettings): string {
  const key = apiKeyOf(settings)
  if (key === undefined) throw new WebError(`${providerId} needs an API key in the ${settings.apiKeyEnv} environment variable`, 'WEB_PROVIDER_AUTH')
  return key
}

/**
 * SearXNG through its JSON API (`/search?format=json`). Usable once `baseUrl` is set; the instance
 * must enable the `json` output format.
 * @param settings - instance settings.
 * @param shared - timeout, default count and user agent.
 * @returns the provider.
 */
export function createSearxngProvider(settings: SearxngSettings, shared: OpenSearchSettings): WebSearchProvider {
  return {
    id: SEARXNG_PROVIDER_ID,
    title: 'SearXNG',
    description: {
      en: 'Free and keyless with your own SearXNG instance. Result quality depends on the engines it queries.',
      zh: '使用自己的 SearXNG 实例，免费且无需 API Key。结果质量取决于实例查询的搜索引擎。',
      ja: '自前の SearXNG インスタンスを使えば無料で API キーも不要です。結果の品質は照会するエンジンに左右されます。',
      es: 'Gratis y sin clave con su propia instancia de SearXNG. La calidad depende de los motores que consulta.',
      fr: 'Gratuit et sans clé avec votre propre instance SearXNG. La qualité dépend des moteurs interrogés.',
      de: 'Kostenlos und ohne Schlüssel mit Ihrer eigenen SearXNG-Instanz. Die Qualität hängt von den abgefragten Suchmaschinen ab.',
      ru: 'Бесплатно и без ключа с вашим собственным экземпляром SearXNG. Качество зависит от опрашиваемых поисковиков.',
      pt: 'Gratuito e sem chave com sua própria instância SearXNG. A qualidade depende dos mecanismos consultados.',
    },
    available: () => settings.baseUrl !== '',
    async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
      const url = new URL(`${settings.baseUrl.replace(/\/+$/u, '')}/search`)
      url.search = new URLSearchParams({
        q: request.query, format: 'json', pageno: '1', safesearch: String(settings.safesearch), language: settings.language,
      }).toString()
      const body = await requestJson(SEARXNG_PROVIDER_ID, { url, method: 'GET', headers: {} }, shared, signal)
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
      const sources = toSources(SEARXNG_PROVIDER_ID, record.results, { snippet: 'content', publishedAt: 'publishedDate' })
      return { sources: sources.slice(0, request.maxResults ?? shared.count), truncated: false }
    },
  }
}

/**
 * Brave Search web results (`/res/v1/web/search`). Usable once the variable named by `apiKeyEnv` holds a key.
 * @param settings - API origin and key variable.
 * @param shared - timeout, default count and user agent.
 * @returns the provider.
 */
export function createBraveProvider(settings: KeyedApiSettings, shared: OpenSearchSettings): WebSearchProvider {
  return {
    id: BRAVE_PROVIDER_ID,
    title: 'Brave Search',
    description: {
      en: 'Needs a Brave Search API key; usage is billed by Brave.',
      zh: '需要 Brave Search API Key，费用由 Brave 收取。',
      ja: 'Brave Search の API キーが必要です。利用料は Brave が請求します。',
      es: 'Requiere una clave de API de Brave Search; Brave factura el uso.',
      fr: 'Nécessite une clé d’API Brave Search ; l’usage est facturé par Brave.',
      de: 'Erfordert einen Brave-Search-API-Schlüssel; die Nutzung rechnet Brave ab.',
      ru: 'Нужен ключ API Brave Search; использование оплачивается в Brave.',
      pt: 'Requer uma chave de API do Brave Search; o uso é cobrado pela Brave.',
    },
    available: () => apiKeyOf(settings) !== undefined,
    async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
      const key = requireKey(BRAVE_PROVIDER_ID, settings)
      const url = new URL(`${settings.baseUrl.replace(/\/+$/u, '')}/res/v1/web/search`)
      url.search = new URLSearchParams({ q: request.query, count: String(Math.min(20, request.maxResults ?? shared.count)) }).toString()
      const body = await requestJson(BRAVE_PROVIDER_ID, { url, method: 'GET', headers: { 'x-subscription-token': key } }, shared, signal)
      const web = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).web : undefined
      const results = typeof web === 'object' && web !== null ? (web as Record<string, unknown>).results : []
      return { sources: toSources(BRAVE_PROVIDER_ID, results ?? [], { snippet: 'description', publishedAt: 'page_age' }), truncated: false }
    },
  }
}

/**
 * Tavily search (`POST /search`), returning Tavily's generated answer as `content` when present.
 * Usable once the variable named by `apiKeyEnv` holds a key.
 * @param settings - API origin and key variable.
 * @param shared - timeout, default count and user agent.
 * @returns the provider.
 */
export function createTavilyProvider(settings: KeyedApiSettings, shared: OpenSearchSettings): WebSearchProvider {
  return {
    id: TAVILY_PROVIDER_ID,
    title: 'Tavily',
    description: {
      en: 'Needs a Tavily API key; usage is billed by Tavily.',
      zh: '需要 Tavily API Key，费用由 Tavily 收取。',
      ja: 'Tavily の API キーが必要です。利用料は Tavily が請求します。',
      es: 'Requiere una clave de API de Tavily; Tavily factura el uso.',
      fr: 'Nécessite une clé d’API Tavily ; l’usage est facturé par Tavily.',
      de: 'Erfordert einen Tavily-API-Schlüssel; die Nutzung rechnet Tavily ab.',
      ru: 'Нужен ключ API Tavily; использование оплачивается в Tavily.',
      pt: 'Requer uma chave de API do Tavily; o uso é cobrado pelo Tavily.',
    },
    available: () => apiKeyOf(settings) !== undefined,
    async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
      const key = requireKey(TAVILY_PROVIDER_ID, settings)
      const url = new URL(`${settings.baseUrl.replace(/\/+$/u, '')}/search`)
      const body = await requestJson(TAVILY_PROVIDER_ID, {
        url,
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ query: request.query, max_results: Math.min(20, request.maxResults ?? shared.count), search_depth: 'basic' }),
      }, shared, signal)
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
      const sources = toSources(TAVILY_PROVIDER_ID, record.results, { snippet: 'content', publishedAt: 'published_date' })
      return { ...typeof record.answer === 'string' && record.answer !== '' ? { content: record.answer } : {}, sources, truncated: false }
    },
  }
}
