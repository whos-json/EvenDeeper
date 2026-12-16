/**
 * Bounded HTTP(S) retrieval for `ctx.web`: validates URLs, refuses non-public destinations unless
 * configured otherwise, follows only same-origin redirects, honours robots.txt, paces requests per
 * host, caches successful reads briefly, enforces time and size limits, classifies and decodes text,
 * and leaves presentation to `@deepseek-ai/dsh-tool-web`. Requests carry no browser cookies or
 * ambient credentials.
 * @module @deepseek-ai/dsh-web-fetch-http/provider
 */

import { WebError } from '@deepseek-ai/dsh-web'
import type { WebFetchBody, WebFetchProvider, WebFetchRequest, WebFetchResult } from '@deepseek-ai/dsh-web'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'
import { proxyRouteFor } from '@deepseek-ai/dsh-http-proxy'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Dispatcher, Response } from 'undici'
import { classifyTransportFailure } from './transport-failure.ts'
import { classifyContentType, decoderForCharset, isSameOrigin, parseCharset, validateFetchUrl } from './policy.ts'
import { assertVisiblyPublic, guardedLookup, isAllowedHost } from './netguard.ts'
import type { DnsLookup } from './netguard.ts'
import { HostRateLimiter, parseRetryAfter, TtlCache } from './host-limits.ts'
import { ALLOW_ALL, DISALLOW_ALL, parseRobots } from './robots.ts'
import type { RobotsPolicy } from './robots.ts'

/** Resolved provider limits (the plugin's schemastery Config supplies defaults). */
export interface HttpFetchLimits {
  /** Maximum response body size in bytes (read is aborted past this). */
  maxResponseBytes: number
  /** Maximum decoded body length in characters (truncated past this). */
  maxBodyChars: number
  /** Default fetch timeout in milliseconds. */
  timeoutMs: number
  /** Maximum number of (same-origin) redirect hops to follow. */
  maxRedirects: number
  /** `User-Agent` header sent on every request; its first product token also selects the robots.txt group. */
  userAgent: string
  /** Allow loopback, private, link-local and other non-public destinations. */
  allowPrivateNetwork: boolean
  /** Hosts (`name` or `name:port`) reachable even when non-public. */
  allowedHosts: readonly string[]
  /** Refuse URLs that the destination's robots.txt disallows for this user agent. */
  respectRobotsTxt: boolean
  /** Lifetime of a cached robots.txt policy per origin, in milliseconds. */
  robotsCacheTtlMs: number
  /** Sustained requests per second to one host. */
  rateLimitPerSecond: number
  /** Requests one host may receive back to back before pacing applies. */
  rateLimitBurst: number
  /** Longest `Retry-After` the provider waits out once before failing with `WEB_RATE_LIMITED`. */
  maxRetryWaitMs: number
  /** Lifetime of a cached successful response, in milliseconds; zero disables the cache. */
  cacheTtlMs: number
  /** Responses kept in the cache. */
  cacheMaxEntries: number
}

/** Injected collaborators; tests replace DNS and the clock. */
export interface HttpFetchDependencies {
  /** Resolver behind the connect-time destination check; defaults to `dns.lookup`. */
  readonly lookup?: DnsLookup
  /** Clock in epoch ms; defaults to `Date.now`. */
  readonly now?: () => number
}

/** The decoded result and whether the response allows caching. */
interface ReadOutcome {
  readonly result: WebFetchResult
  readonly cacheable: boolean
}

/** Stable id this provider registers under. */
export const LOCAL_FETCH_PROVIDER_ID = 'http'

/** The anonymous HTTP(S) fetch provider. */
export class HttpFetchProvider implements WebFetchProvider {
  readonly id = LOCAL_FETCH_PROVIDER_ID
  /** Picker description: what this provider suits and what it costs or cannot do. */
  readonly description: NonNullable<WebFetchProvider['description']> = {
    en: 'Free. Reaches public addresses only unless an operator allows private hosts. Does not support pages that need JavaScript or sign-in, or PDFs.',
    zh: '免费。默认只访问公网地址，除非管理员允许私有主机。不支持需要 JavaScript 或登录的页面，也不支持 PDF。',
    ja: '無料です。管理者がプライベートホストを許可しない限り、公開アドレスのみにアクセスします。JavaScript やログインが必要なページ、PDF には対応しません。',
    es: 'Gratis. Solo accede a direcciones públicas salvo que un operador permita hosts privados. No admite páginas que requieran JavaScript o inicio de sesión, ni PDF.',
    fr: 'Gratuit. N’accède qu’aux adresses publiques, sauf si un opérateur autorise des hôtes privés. Ne prend pas en charge les pages nécessitant JavaScript ou une connexion, ni les PDF.',
    de: 'Kostenlos. Erreicht nur öffentliche Adressen, sofern ein Betreiber keine privaten Hosts erlaubt. Keine Seiten, die JavaScript oder eine Anmeldung erfordern, und keine PDFs.',
    ru: 'Бесплатно. Доступны только публичные адреса, если оператор не разрешил частные хосты. Не поддерживает страницы, требующие JavaScript или входа, а также PDF.',
    pt: 'Gratuito. Acessa apenas endereços públicos, a menos que um operador permita hosts privados. Não oferece suporte a páginas que exigem JavaScript ou login, nem a PDFs.',
  }

  private readonly now: () => number
  private readonly lookup: DnsLookup | undefined
  private readonly limiter: HostRateLimiter
  private readonly cache: TtlCache<WebFetchResult>
  private readonly robots: TtlCache<RobotsPolicy>
  /** Connector-pinned agent for direct requests to checked destinations, created on first use. */
  private guardedAgent: Promise<Dispatcher> | undefined

  /**
   * @param limits - resolved transport, destination, pacing and response limits.
   * @param dependencies - optional resolver and clock replacements.
   */
  constructor(private readonly limits: HttpFetchLimits, dependencies: HttpFetchDependencies = {}) {
    this.now = dependencies.now ?? Date.now
    this.lookup = dependencies.lookup
    this.limiter = new HostRateLimiter(limits.rateLimitPerSecond, limits.rateLimitBurst, this.now)
    this.cache = new TtlCache(limits.cacheMaxEntries, limits.cacheTtlMs, this.now)
    this.robots = new TtlCache(ROBOTS_CACHE_ENTRIES, limits.robotsCacheTtlMs, this.now)
  }

  /** No credentials to check — an anonymous fetcher is always usable. */
  available(): boolean {
    return true
  }

  async fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult> {
    if (signal?.aborted) throw new WebError('web fetch aborted', 'WEB_ABORTED')
    const url = validateFetchUrl(request.url)
    // Paging re-fetches one URL; the cache keeps every page of a read on the same snapshot.
    const cached = this.cache.get(url.href)
    if (cached !== undefined) return cached

    // One signal stops both the request and body read. The deadline's TimeoutReason later
    // distinguishes this provider's timeout from caller or outer-deadline cancellation.
    using d = deadline(signal, this.limits.timeoutMs, 'WEB_FETCH_TIMEOUT')
    const { result, cacheable } = await this.followAndRead(url, d.signal)
    if (cacheable) this.cache.set(url.href, result)
    return result
  }

  /** Follow same-origin redirects up to the hop cap, then read the final response. */
  private async followAndRead(initialUrl: URL, signal: AbortSignal): Promise<ReadOutcome> {
    let currentUrl = initialUrl
    let redirectsFollowed = 0

    for (;;) {
      if (this.limits.respectRobotsTxt) await this.assertRobotsAllow(currentUrl, signal)
      const response = await this.requestPaced(currentUrl, signal)
      if (isRedirectStatus(response.status)) {
        // Enforce the redirect budget before validating the next hop.
        if (redirectsFollowed >= this.limits.maxRedirects) {
          await response.body?.cancel()
          throw new WebError(`exceeded the maximum of ${this.limits.maxRedirects} redirects`, 'WEB_REDIRECT_BLOCKED')
        }
        const location = response.headers.get('location')
        if (location === null) {
          // A redirect status with no Location is not a usable resource. Cancel
          // the (possibly streaming) body before throwing so no socket leaks.
          await response.body?.cancel()
          throw new WebError(`redirect response (HTTP ${response.status}) without a Location header`, 'WEB_PROVIDER_ERROR')
        }
        const target = resolveRedirect(location, currentUrl)
        // Re-validate the target against the same transport hygiene a direct request gets: a
        // redirect must not be a back door to a credentialed, non-http(s), or over-long URL
        // that validateFetchUrl would reject.
        let validatedTarget: URL
        try {
          validatedTarget = validateFetchUrl(target.toString())
          if (!isSameOrigin(validatedTarget, currentUrl)) {
            throw new WebError(
              `cross-origin redirect to ${validatedTarget.origin} is not followed automatically; retry against that URL directly`,
              'WEB_REDIRECT_BLOCKED',
            )
          }
        } catch (error: unknown) {
          await response.body?.cancel()
          throw error
        }
        await response.body?.cancel()
        currentUrl = validatedTarget
        redirectsFollowed++
        continue
      }

      return await this.readBody(response, currentUrl, signal)
    }
  }

  /**
   * Refuse a URL the origin's robots.txt disallows for this user agent. The policy is cached per
   * origin; 401, 403 and 5xx answers refuse everything, other 4xx answers allow everything.
   */
  private async assertRobotsAllow(url: URL, signal: AbortSignal): Promise<void> {
    let policy = this.robots.get(url.origin)
    if (policy === undefined) {
      policy = await this.loadRobots(url, signal)
      this.robots.set(url.origin, policy)
    }
    if (!policy.isAllowed(`${url.pathname}${url.search}`)) {
      throw new WebError(
        `${url.origin}/robots.txt disallows fetching ${url.pathname} for this user agent; do not retry this URL`,
        'WEB_ROBOTS_DISALLOWED',
      )
    }
  }

  /** Fetch and evaluate one origin's robots.txt through the same destination checks and pacing. */
  private async loadRobots(url: URL, signal: AbortSignal): Promise<RobotsPolicy> {
    const response = await this.requestPaced(new URL('/robots.txt', url), signal)
    const status = response.status
    if (status === 401 || status === 403 || status >= 500) {
      await response.body?.cancel()
      return DISALLOW_ALL
    }
    if (status < 200 || status >= 300) {
      // shortcut: a redirected robots.txt is treated as absent; follow it if hosts commonly redirect it to the same origin.
      await response.body?.cancel()
      return ALLOW_ALL
    }
    const { bytes } = await this.readCapped(response, signal)
    return parseRobots(new TextDecoder().decode(bytes), productToken(this.limits.userAgent))
  }

  /**
   * Send one GET after the host's pacing allows it. A 429, or a 503 with `Retry-After`, blocks the
   * host; a delay within `maxRetryWaitMs` is waited out once, otherwise the call fails with
   * `WEB_RATE_LIMITED` naming the delay.
   */
  private async requestPaced(url: URL, signal: AbortSignal): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      await this.waitForToken(url.host, signal)
      const response = await this.requestOnce(url, signal)
      const retryAfter = parseRetryAfter(response.headers.get('retry-after'), this.now())
      if (response.status !== 429 && !(response.status === 503 && retryAfter !== undefined)) return response
      await response.body?.cancel()
      if (retryAfter !== undefined) this.limiter.block(url.host, this.now() + retryAfter)
      if (attempt === 0 && retryAfter !== undefined && retryAfter <= this.limits.maxRetryWaitMs) continue
      const hint = retryAfter === undefined ? '' : `; the server asked to retry after ${Math.ceil(retryAfter / 1000)} s`
      throw new WebError(`${url.host} answered HTTP ${response.status} (rate limited)${hint}`, 'WEB_RATE_LIMITED')
    }
  }

  /** Wait until the host's token bucket and any `Retry-After` block allow one request. */
  private async waitForToken(host: string, signal: AbortSignal): Promise<void> {
    for (let wait = this.limiter.take(host); wait > 0; wait = this.limiter.take(host)) {
      try {
        await sleep(wait, signal)
      } catch (error: unknown) {
        throw translateAbortOrNetwork(error, signal)
      }
    }
  }

  /**
   * Send one GET. A proxied destination goes through the proxy policy's dispatcher; the proxy
   * resolves names, so only address literals and `localhost` are refused locally. A direct
   * destination goes through an agent whose connect-time lookup refuses non-public addresses.
   */
  private async requestOnce(url: URL, signal: AbortSignal): Promise<Response> {
    const headers = {
      'user-agent': this.limits.userAgent,
      'accept': 'text/html,application/xhtml+xml,text/*;q=0.9,application/json;q=0.8',
    }
    const guarded = !this.limits.allowPrivateNetwork && !isAllowedHost(url, this.limits.allowedHosts)
    if (guarded) assertVisiblyPublic(url)
    try {
      // Keep the Node-only transport out of browser-worker startup; a real request loads it here.
      const { fetch } = await import('undici')
      const route = proxyRouteFor(url)
      const dispatcher = route.proxied ? route.dispatcher : guarded ? await this.agent() : undefined
      // proxy-exempt: the dispatcher is the proxy route's own, or (direct route only) the guarded pinned agent.
      return await fetch(url, { method: 'GET', redirect: 'manual', headers, signal, ...dispatcher === undefined ? {} : { dispatcher } })
    } catch (error: unknown) {
      throw translateAbortOrNetwork(error, signal)
    }
  }

  /** The agent that pins each direct connection to the address its guarded lookup checked. */
  private async agent(): Promise<Dispatcher> {
    this.guardedAgent ??= (async () => {
      const [{ Agent }, dns] = await Promise.all([import('undici'), import('node:dns')])
      const lookup = guardedLookup(this.lookup ?? ((hostname, options, callback) => { dns.lookup(hostname, options, callback) }))
      // proxy-exempt: only direct routes use this agent; it carries the connect-time destination check the global dispatcher lacks.
      return new Agent({ connect: { lookup } })
    })()
    return await this.guardedAgent
  }

  /** Read, byte-cap, classify, and decode the final response body. */
  private async readBody(response: Response, finalUrl: URL, signal: AbortSignal): Promise<ReadOutcome> {
    const contentType = response.headers.get('content-type')
    const kind = classifyContentType(contentType)
    if (kind === undefined) {
      await response.body?.cancel()
      throw new WebError(`unsupported content type "${contentType ?? 'unknown'}"`, 'WEB_UNSUPPORTED_CONTENT_TYPE')
    }

    // Reject unsupported declarations before reading, releasing the response stream.
    let decoder: TextDecoder
    try {
      decoder = decoderForCharset(parseCharset(contentType))
    } catch (error: unknown) {
      await response.body?.cancel()
      throw error
    }
    const { bytes, truncatedByBytes } = await this.readCapped(response, signal)
    let decoded: string
    try {
      // Only a real byte-cap truncation permits an incomplete UTF-8 suffix.
      decoded = decoder.decode(bytes, { stream: decoder.fatal && truncatedByBytes })
    } catch (error: unknown) {
      throw new WebError(
        'response body is not valid UTF-8 for the malformed charset declaration',
        'WEB_UNSUPPORTED_CONTENT_TYPE',
        { cause: error },
      )
    }
    const truncatedByChars = decoded.length > this.limits.maxBodyChars
    const content = truncatedByChars ? decoded.slice(0, this.limits.maxBodyChars) : decoded
    const body: WebFetchBody = kind === 'html' ? { kind: 'html', content } : { kind: 'text', content }

    const result: WebFetchResult = {
      url: finalUrl.toString(),
      statusCode: response.status,
      body,
      truncated: truncatedByBytes || truncatedByChars,
    }
    const cacheable = response.status === 200 && !/no-store/iu.test(response.headers.get('cache-control') ?? '')
    return { result, cacheable }
  }

  /**
   * Read the response stream up to `maxResponseBytes`. A `Content-Length` over
   * the cap rejects immediately with `WEB_FETCH_TOO_LARGE`; a stream that grows
   * past the cap is cut short (`truncatedByBytes`) rather than rejected, so a
   * server that under-reports still yields a bounded usable body.
   */
  private async readCapped(response: Response, signal: AbortSignal): Promise<{ bytes: Uint8Array; truncatedByBytes: boolean }> {
    const declared = response.headers.get('content-length')
    if (declared !== null) {
      const length = Number(declared)
      if (Number.isFinite(length) && length > this.limits.maxResponseBytes) {
        await response.body?.cancel()
        throw new WebError(`response exceeds the maximum of ${this.limits.maxResponseBytes} bytes`, 'WEB_FETCH_TOO_LARGE')
      }
    }

    /* v8 ignore next -- a 2xx Response from fetch always exposes a body stream; the null guard is defensive. */
    if (response.body === null) return { bytes: new Uint8Array(0), truncatedByBytes: false }

    const chunks: Uint8Array[] = []
    let total = 0
    let truncatedByBytes = false
    // Undici exposes response chunks as `any`; Fetch guarantees body chunks are Uint8Array.
    const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const remaining = this.limits.maxResponseBytes - total
        // Only DROPPED bytes count as truncation: a chunk that exactly fills the
        // remaining capacity keeps all its bytes and we read on to observe EOF,
        // so an exactly-at-cap body is not falsely flagged truncated.
        if (value.byteLength > remaining) {
          chunks.push(value.subarray(0, remaining))
          total += remaining
          truncatedByBytes = true
          break
        }
        chunks.push(value)
        total += value.byteLength
      }
    } catch (error: unknown) {
      /* v8 ignore next -- mid-stream read fault needs a network drop after headers; translate path covered by request-phase tests. */
      throw translateAbortOrNetwork(error, signal)
    } finally {
      /* v8 ignore next 4 -- cancel() after a completed/broken read settles without rejecting; unobserved best-effort cleanup. */
      await reader.cancel().catch(() => {
        // Cancel after a successful read (or after we broke past the cap) is
        // best-effort cleanup; the bytes we need are already collected.
      })
    }

    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { bytes, truncatedByBytes }
  }
}

/** Origins whose robots.txt policy is kept. */
const ROBOTS_CACHE_ENTRIES = 256

/** The first product token of a `User-Agent`, such as `EvenDeeper` in `EvenDeeper/1.0 (+url)`. */
function productToken(userAgent: string): string {
  return /^[^\s/]+/u.exec(userAgent)?.[0] ?? userAgent
}

/** HTTP redirect status codes that carry a `Location`. */
function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

/** Resolve a (possibly relative) `Location` against the current URL. */
function resolveRedirect(location: string, base: URL): URL {
  try {
    return new URL(location, base)
  } catch (error: unknown) {
    /* v8 ignore next 2 -- URL resolution against a valid absolute base effectively never throws; defensive guard. */
    throw new WebError(`invalid redirect Location "${location}"`, 'WEB_PROVIDER_ERROR', { cause: error })
  }
}

/**
 * The `WebError` a guarded lookup raised, found in a transport rejection's cause chain.
 * @param error - the rejection.
 * @returns the destination refusal, or `undefined`.
 */
function webErrorCause(error: unknown): WebError | undefined {
  let current = error
  for (let hop = 0; hop < 6 && current instanceof Error; hop++) {
    if (current instanceof WebError) return current
    current = current.cause
  }
  return undefined
}

/**
 * Translate a thrown fetch/stream error into a `WebError`, classified by the
 * deadline signal rather than the thrown value (which differs by phase: the
 * request-phase `fetch` rejects with the abort reason, while the read-phase
 * reader surfaces a bare `AbortError`). `timeoutOf(signal, 'WEB_FETCH_TIMEOUT')`
 * recovering OUR reason means our timeout fired (`WEB_FETCH_TIMEOUT`); any other
 * abort — an upstream cancel, or a foreign/outer deadline's timeout under
 * nesting — is `WEB_ABORTED`; a throw with the signal NOT aborted is a
 * transport failure, classified by {@link classifyTransportFailure}.
 */
function translateAbortOrNetwork(error: unknown, signal: AbortSignal): WebError {
  if (error instanceof WebError) return error
  const blocked = webErrorCause(error)
  if (blocked !== undefined) return blocked
  const timeout = timeoutOf(signal, 'WEB_FETCH_TIMEOUT')
  if (timeout !== undefined) return new WebError('web fetch timed out', 'WEB_FETCH_TIMEOUT', { cause: timeout })
  if (signal.aborted) return new WebError('web fetch aborted', 'WEB_ABORTED', { cause: error })
  const failure = classifyTransportFailure(error)
  return new WebError(`web fetch failed: ${failure.message}`, failure.code, { cause: error })
}
