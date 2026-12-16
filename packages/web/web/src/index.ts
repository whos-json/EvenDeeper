/**
 * Service Definition for the web access capability seam (`ctx.web`): registries and provider-selecting execution for search and
 * fetch. Duplicate ids are rejected. At execution time, a configured provider must exist and
 * be usable; without one, exactly one usable provider is required, except that a search prefers the
 * usable DeepSeek provider assigned to the route of the model request it serves, so selection never
 * depends on registration order.
 * @module @deepseek-ai/dsh-web
 */

import { Context, type Volatile } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import type {
  WebFetchProvider,
  WebFetchRequest,
  WebFetchResult,
  WebProviderInfo,
  WebProviderList,
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
} from './types.ts'
import { WebError } from './types.ts'

export {
  WebError,
} from './types.ts'
export type {
  WebFetchBody,
  WebFetchProvider,
  WebFetchRequest,
  WebFetchResult,
  WebProviderInfo,
  WebProviderList,
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
  WebSearchSource,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    web: WebRuntime
  }
}

/** Selection inputs for execution-time provider resolution. */
interface Selection<P> {
  /** The configured provider id for this capability, if any. */
  readonly configuredId?: string
  /** Providers registered for this capability kind. */
  readonly providers: ReadonlyMap<string, P>
  /** The provider that wins among the usable ones while none is configured, if it is usable. */
  readonly preferredId?: string
}

/** Provider routes of the DeepSeek API-key and account models. */
const DEEPSEEK_MODEL_ROUTES: ReadonlySet<string> = new Set(['deepseek-official', 'deepseek-account'])

/**
 * Search provider preferred for a model request on a DeepSeek model route while none is configured: DeepSeek
 * Messages search, which DeepSeek serves without a per-search charge.
 */
const DEEPSEEK_ROUTE_SEARCH_PROVIDER = 'deepseek-official'

/**
 * Search provider preferred on every other route and outside a model request while none is configured, unless
 * exactly one usable non-DeepSeek provider is registered.
 */
const OTHER_ROUTE_SEARCH_PROVIDER = 'deepseek-search-api'

/** The DeepSeek search providers; any other search provider is usable only once an operator configured it. */
const DEEPSEEK_SEARCH_PROVIDERS: ReadonlySet<string> = new Set([DEEPSEEK_ROUTE_SEARCH_PROVIDER, OTHER_ROUTE_SEARCH_PROVIDER])

/**
 * Config for the web seam. `searchProvider` / `fetchProvider` pin which provider
 * wins for each capability; both are optional (a single registered usable
 * provider auto-selects). Each operation reads the current value, so a settings
 * change applies to the next search or fetch without remounting the service.
 * Operational overrides such as environment variables must feed these same
 * fields rather than introduce a hidden priority chain.
 */
export interface WebRuntimeConfig {
  /**
   * Explicit search provider id. Omitted = the usable DeepSeek provider assigned to the route of the model
   * request, and otherwise auto-select when exactly one usable.
   */
  readonly searchProvider: Volatile<string | undefined>
  /** Explicit fetch provider id. Omitted = auto-select when exactly one usable. */
  readonly fetchProvider: Volatile<string | undefined>
}

/**
 * The web access service. Registered as `ctx.web` (one instance per context)
 * and exposed to Clients as the `web` Remote namespace (`listProviders`).
 *
 * Selection semantics (resolved at execution time, never order-dependent):
 * - A configured id that is registered and `available()` → that provider.
 * - A configured id not registered → `WEB_PROVIDER_CONFIGURED_MISSING`.
 * - A configured id registered but unavailable →
 *   `WEB_PROVIDER_CONFIGURED_UNAVAILABLE`.
 * - No search id configured, and the provider assigned to the route of the model request
 *   the search serves is usable → that provider: `deepseek-official` (Messages search) on the
 *   `deepseek-official` and `deepseek-account` routes; on every other route and outside a model
 *   request, the single usable non-DeepSeek provider (such as `searxng`) when exactly one is
 *   registered, otherwise `deepseek-search-api`.
 * - No id configured, exactly one registered usable provider → that provider.
 * - No id configured, multiple usable providers → `WEB_PROVIDER_AMBIGUOUS`.
 * - No id configured, no usable provider → `WEB_PROVIDER_UNAVAILABLE`.
 */
export class WebRuntime extends TypertRemoteService {
  /**
   * Provider selection config. Operational env overrides feed the SAME fields:
   * `$DSH_WEB_SEARCH_PROVIDER` / `$DSH_WEB_FETCH_PROVIDER` are equivalent to
   * `searchProvider` / `fetchProvider` and are NOT a hidden priority chain.
   */
  static Config = z.object({
    searchProvider: z.string().volatile(),
    fetchProvider: z.string().volatile(),
  })

  private searchProviders = new Map<string, WebSearchProvider>()
  private fetchProviders = new Map<string, WebFetchProvider>()
  private readonly searchProviderEnv: string | undefined
  private readonly fetchProviderEnv: string | undefined

  constructor(ctx: Context, private readonly config: WebRuntimeConfig) {
    super(ctx, 'web')
    this.searchProviderEnv = process.env.DSH_WEB_SEARCH_PROVIDER
    this.fetchProviderEnv = process.env.DSH_WEB_FETCH_PROVIDER
  }

  /**
   * Register a search provider. `listProviders()` lists it until the
   * registration is disposed, which happens with the calling fiber or through
   * the returned disposer; registration and disposal each emit
   * `web/providers-changed`. Throws {@link WebError} `WEB_DUPLICATE_PROVIDER`
   * if its id is already registered for search.
   * @param provider - the provider; its `id` is the registry key.
   * @returns the disposer that unregisters the provider.
   */
  registerSearchProvider(provider: WebSearchProvider): () => void {
    return this.registerProvider(this.searchProviders, provider)
  }

  /**
   * Register a fetch provider, with the listing, disposal, and event behavior
   * of {@link WebRuntime.registerSearchProvider}. Throws {@link WebError}
   * `WEB_DUPLICATE_PROVIDER` if its id is already registered for fetch.
   * @param provider - the provider; its `id` is the registry key.
   * @returns the disposer that unregisters the provider.
   */
  registerFetchProvider(provider: WebFetchProvider): () => void {
    return this.registerProvider(this.fetchProviders, provider)
  }

  private registerProvider<P extends { readonly id: string }>(store: Map<string, P>, provider: P): () => void {
    if (store.has(provider.id)) {
      throw new WebError(`a web provider with id "${provider.id}" is already registered`, 'WEB_DUPLICATE_PROVIDER')
    }
    const emitChanged = (): void => { this.emitProvidersChanged() }
    const dispose = this.ctx.effect(function* () {
      store.set(provider.id, provider)
      emitChanged()
      yield () => {
        store.delete(provider.id)
        emitChanged()
      }
    }, 'web.registerProvider()')
    // ctx.effect's disposer returns Promise<void>; our disposer API is
    // synchronous fire-and-forget — discard the (always-resolved) promise.
    return () => void dispose()
  }

  /**
   * List every registered search and fetch provider for provider pickers.
   * Availability does not filter the lists.
   * @returns detached `{ id, title, description }` entries per capability, in registration order.
   */
  @Remote
  listProviders(): WebProviderList {
    return {
      search: [...this.searchProviders.values()].map(providerInfo),
      fetch: [...this.fetchProviders.values()].map(providerInfo),
    }
  }

  /** Emit `web/providers-changed`, containing each listener's failure so none vetoes the mutation. */
  private emitProvidersChanged(): void {
    for (const listener of this.ctx.events.dispatch('emit', ['web/providers-changed'])) {
      try {
        const returned: unknown = listener()
        void Promise.resolve(returned).catch((error: unknown) => { this.warnListenerFailure(error) })
      } catch (error: unknown) {
        this.warnListenerFailure(error)
      }
    }
  }

  private warnListenerFailure(error: unknown): void {
    this.ctx.logger.warn('web: a web/providers-changed listener failed')
    this.ctx.logger.warn(error)
  }

  /**
   * Run one search through the selected provider. Resolves the provider at call
   * time with the selection rules above; throws {@link WebError} when the
   * capability cannot run. The seam enforces `request.maxResults` on the result:
   * if the provider over-returns, `sources[]` is truncated and `truncated` set.
   * @param request - the query, the optional result limit, and the route of the model request the search serves.
   * @param signal - optional cancellation signal forwarded to the provider.
   * @returns the provider's results, capped to `request.maxResults`.
   */
  async search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult> {
    const result = await this.selectSearchProvider(request.llmProvider).search(request, signal)
    return capSources(result, request.maxResults)
  }

  /**
   * Run one search through several providers at once for a wider result pool. A configured
   * `searchProvider` pins the search to that provider alone, as `search()` does. Otherwise the
   * search runs through the provider `search()` selects plus every other usable non-DeepSeek
   * provider whose `ready()` answers true, so it reaches only providers an operator configured and
   * never adds a billed DeepSeek search the route would not select. Providers run concurrently and
   * each result is capped to `request.maxResults`; a failed provider is dropped while another succeeds.
   * @param request - the query, the optional per-provider result limit, and the route of the model request.
   * @param signal - optional cancellation signal forwarded to every provider.
   * @returns each successful provider id with its result, in registration order.
   * @throws WebError the selection failure when no provider qualifies, or the first provider failure when all fail.
   */
  async searchAll(request: WebSearchRequest, signal?: AbortSignal): Promise<Array<{ provider: string; result: WebSearchResult }>> {
    const configuredId = this.config.searchProvider.get() ?? this.searchProviderEnv
    if (configuredId !== undefined) return [{ provider: configuredId, result: await this.search(request, signal) }]
    const chosen = new Set<WebSearchProvider>()
    let selectionError: unknown
    try {
      chosen.add(this.selectSearchProvider(request.llmProvider))
    } catch (error) {
      // Several usable independent providers make search() ambiguous; the fan-out takes them all below.
      selectionError = error
    }
    for (const provider of this.searchProviders.values()) {
      if (chosen.has(provider) || DEEPSEEK_SEARCH_PROVIDERS.has(provider.id) || !provider.available()) continue
      const ready = await (provider.ready?.(request.llmProvider) ?? Promise.resolve(true)).catch((_readyFailed: unknown) => false)
      if (ready) chosen.add(provider)
    }
    if (chosen.size === 0) throw selectionError
    const ordered = [...this.searchProviders.values()].filter(provider => chosen.has(provider))
    const settled = await Promise.allSettled(ordered.map(provider => provider.search(request, signal)))
    const results = ordered.flatMap((provider, index) => {
      const outcome = settled[index]
      return outcome?.status === 'fulfilled' ? [{ provider: provider.id, result: capSources(outcome.value, request.maxResults) }] : []
    })
    if (results.length === 0) throw (settled[0] as PromiseRejectedResult).reason
    return results
  }

  /**
   * Whether the provider `search()` would select can authenticate a search made for a
   * model request on the `llmProvider` chat route. Asks only that provider's `ready()`;
   * one without `ready()` counts as ready. Makes no network calls. A selection failure
   * answers true, because `search()` reports that failure as a structured `WebError`.
   * @param llmProvider - the provider route id of the model request, when known.
   * @returns false only when the selected provider reports that it cannot authenticate.
   */
  async searchReady(llmProvider?: string): Promise<boolean> {
    return await selectedProviderReady(() => this.selectSearchProvider(llmProvider), llmProvider)
  }

  /**
   * Select the search provider with the rules above, throwing the matching {@link WebError}.
   * @param llmProvider - provider route id of the model request the search serves, when known.
   * @returns the provider the search runs through.
   */
  private selectSearchProvider(llmProvider: string | undefined): WebSearchProvider {
    const configuredId = this.config.searchProvider.get() ?? this.searchProviderEnv
    const independent = [...this.searchProviders.values()]
      .filter(provider => !DEEPSEEK_SEARCH_PROVIDERS.has(provider.id) && provider.available())
    const preferredId = llmProvider !== undefined && DEEPSEEK_MODEL_ROUTES.has(llmProvider)
      ? DEEPSEEK_ROUTE_SEARCH_PROVIDER
      : independent.length === 1 ? independent[0]!.id : OTHER_ROUTE_SEARCH_PROVIDER
    return resolveProvider({
      providers: this.searchProviders,
      preferredId,
      ...configuredId !== undefined ? { configuredId } : {},
    })
  }

  /**
   * Retrieve one URL through the selected provider. Resolves the provider at
   * call time with the selection rules above; throws {@link WebError} when the
   * capability cannot run. A non-2xx response is a result, not a throw.
   * @param request - the URL plus retrieval options.
   * @param signal - optional cancellation signal forwarded to the provider.
   * @returns the retrieval outcome; non-2xx responses resolve descriptively.
   */
  async fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult> {
    return await this.selectFetchProvider().fetch(request, signal)
  }

  /**
   * Whether the provider `fetch()` would select can authenticate a fetch made for a
   * model request on the `llmProvider` chat route. Asks only that provider's `ready()`;
   * one without `ready()` counts as ready. Makes no network calls. A selection failure
   * answers true, because `fetch()` reports that failure as a structured `WebError`.
   * @param llmProvider - the provider route id of the model request, when known.
   * @returns false only when the selected provider reports that it cannot authenticate.
   */
  async fetchReady(llmProvider?: string): Promise<boolean> {
    return await selectedProviderReady(() => this.selectFetchProvider(), llmProvider)
  }

  /** Select the fetch provider with the rules above, throwing the matching {@link WebError}. */
  private selectFetchProvider(): WebFetchProvider {
    const configuredId = this.config.fetchProvider.get() ?? this.fetchProviderEnv
    return resolveProvider({
      providers: this.fetchProviders,
      ...configuredId !== undefined ? { configuredId } : {},
    })
  }
}

/** Project one provider to its picker entry, omitting an absent title or description. */
function providerInfo(provider: WebSearchProvider | WebFetchProvider): WebProviderInfo {
  return {
    id: provider.id,
    ...provider.title === undefined ? {} : { title: provider.title },
    ...provider.description === undefined ? {} : { description: provider.description },
  }
}

interface ResolvableProvider {
  readonly id: string
  available(): boolean
  ready?(llmProvider: string | undefined): Promise<boolean>
}

/**
 * Ask the provider an operation selects whether it can authenticate for one chat route.
 * @param select - the operation's selection; throws its {@link WebError} when no provider qualifies.
 * @param llmProvider - the provider route id of the model request, when known.
 * @returns the provider's answer; true when it has no `ready()` or selection fails, because the
 *   operation reports that failure itself.
 */
async function selectedProviderReady(select: () => ResolvableProvider, llmProvider: string | undefined): Promise<boolean> {
  let provider: ResolvableProvider
  try { provider = select() }
  catch (_selectionFailure) { return true /* The operation surfaces the same failure when called. */ }
  return await provider.ready?.(llmProvider) ?? true
}

/** Resolve the selected provider or throw the matching {@link WebError}. */
function resolveProvider<P extends ResolvableProvider>(selection: Selection<P>): P {
  const { configuredId, providers } = selection
  if (configuredId !== undefined) {
    const provider = providers.get(configuredId)
    if (!provider) {
      throw new WebError(`configured web provider "${configuredId}" is not registered`, 'WEB_PROVIDER_CONFIGURED_MISSING')
    }
    if (!provider.available()) {
      throw new WebError(`configured web provider "${configuredId}" is registered but unavailable`, 'WEB_PROVIDER_CONFIGURED_UNAVAILABLE')
    }
    return provider
  }
  const usable = [...providers.values()].filter(provider => provider.available())
  const preferred = usable.find(provider => provider.id === selection.preferredId)
  if (preferred !== undefined) return preferred
  const [single] = usable
  if (single === undefined) {
    throw new WebError('no usable web provider is registered', 'WEB_PROVIDER_UNAVAILABLE')
  }
  if (usable.length > 1) {
    const ids = usable.map(provider => provider.id).join(', ')
    throw new WebError(`multiple usable web providers are registered (${ids}); configure one explicitly`, 'WEB_PROVIDER_AMBIGUOUS')
  }
  return single
}

/** Enforce `maxResults` on a search result: truncate `sources[]` and flag it. */
function capSources(result: WebSearchResult, maxResults: number | undefined): WebSearchResult {
  if (maxResults === undefined || result.sources.length <= maxResults) return result
  return { ...result, sources: result.sources.slice(0, maxResults), truncated: true }
}

export default WebRuntime
