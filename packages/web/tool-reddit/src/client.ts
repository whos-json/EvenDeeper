/**
 * Read-only Reddit client: OAuth app-only (`client_credentials`) against `oauth.reddit.com` when a
 * client id and secret are configured, otherwise Reddit's public `.json` endpoints. It paces itself
 * by Reddit's `X-Ratelimit-*` headers, caches responses briefly, never follows redirects, and turns
 * listings, posts and comment trees into compact text.
 * @module @deepseek-ai/dsh-tool-reddit/client
 */

import { HarnessError } from '@deepseek-ai/dsh-error'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'

/** Typed failure of a Reddit read; `code` routes it. */
export class RedditError extends HarnessError {}

/** Resolved client settings. */
export interface RedditClientSettings {
  /** Public JSON origin, normally `https://www.reddit.com`. */
  readonly publicBaseUrl: string
  /** OAuth API origin, normally `https://oauth.reddit.com`. */
  readonly oauthBaseUrl: string
  /** Token endpoint, normally `https://www.reddit.com/api/v1/access_token`. */
  readonly tokenUrl: string
  /** OAuth client id, or `undefined` for public access. */
  readonly clientId: string | undefined
  /** OAuth client secret, or `undefined` for public access. */
  readonly clientSecret: string | undefined
  /** `User-Agent` in Reddit's `<platform>:<app id>:<version> (by /u/<user>)` form. */
  readonly userAgent: string
  /** Request timeout in milliseconds. */
  readonly timeoutMs: number
  /** Lifetime of a cached response in milliseconds; zero disables caching. */
  readonly cacheTtlMs: number
  /** Characters kept of each post or comment body. */
  readonly bodyChars: number
}

/** How the OAuth setup is explained when public access fails. */
const OAUTH_SETUP = 'Reddit refuses or limits anonymous API access. To use OAuth, create a "script" app at https://www.reddit.com/prefs/apps, '
  + 'then set its client id and secret in the environment variables named by tool-reddit clientIdEnv and clientSecretEnv '
  + '(REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET by default) and set tool-reddit username so the User-Agent names the app owner.'

/** Reddit "thing" envelope. */
interface Thing {
  readonly kind: string
  readonly data: Record<string, unknown>
}

/** A compact rendering request for a comment tree. */
export interface CommentOptions {
  /** Deepest reply level rendered (0 = top-level comments only). */
  readonly depth: number
  /** Comments rendered in total. */
  readonly limit: number
}

/** Cached entry. */
interface CacheEntry {
  readonly value: unknown
  readonly expiresAt: number
}

/** Responses kept in the cache. */
const CACHE_ENTRIES = 64

/** The Reddit client behind the `reddit` tool. */
export class RedditClient {
  private token: { value: string; expiresAt: number } | undefined
  private blockedUntil = 0
  private readonly cache = new Map<string, CacheEntry>()

  /**
   * @param settings - resolved settings.
   * @param now - clock in epoch ms.
   */
  constructor(private readonly settings: RedditClientSettings, private readonly now: () => number = Date.now) {}

  /** Whether OAuth credentials are configured. */
  get authenticated(): boolean {
    return this.settings.clientId !== undefined && this.settings.clientSecret !== undefined
  }

  /**
   * GET one API path (with query) as JSON, through OAuth when configured.
   * @param path - path beginning with `/`, without the `.json` suffix.
   * @param query - query parameters.
   * @param signal - cancellation.
   * @returns the parsed JSON body.
   */
  async get(path: string, query: Record<string, string>, signal: AbortSignal): Promise<unknown> {
    const oauth = this.authenticated
    const url = new URL(oauth ? `${this.settings.oauthBaseUrl}${path}` : `${this.settings.publicBaseUrl}${path}.json`)
    url.search = new URLSearchParams({ ...query, raw_json: '1' }).toString()
    const cached = this.cache.get(url.href)
    if (cached !== undefined && cached.expiresAt > this.now()) return cached.value
    if (this.blockedUntil > this.now()) {
      throw new RedditError(`Reddit rate limit reached; retry after ${Math.ceil((this.blockedUntil - this.now()) / 1000)} s`, 'REDDIT_RATE_LIMITED')
    }
    const headers: Record<string, string> = { 'user-agent': this.settings.userAgent, accept: 'application/json' }
    if (oauth) headers.authorization = `Bearer ${await this.accessToken(signal)}`
    const response = await this.send(url, { method: 'GET', headers }, signal)
    this.observeRateLimit(response.headers)
    const value = await this.readJson(response, oauth)
    if (this.settings.cacheTtlMs > 0) {
      this.cache.set(url.href, { value, expiresAt: this.now() + this.settings.cacheTtlMs })
      while (this.cache.size > CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!)
    }
    return value
  }

  /** Fetch or reuse an app-only access token. */
  private async accessToken(signal: AbortSignal): Promise<string> {
    if (this.token !== undefined && this.token.expiresAt > this.now()) return this.token.value
    const basic = Buffer.from(`${this.settings.clientId ?? ''}:${this.settings.clientSecret ?? ''}`).toString('base64')
    const response = await this.send(new URL(this.settings.tokenUrl), {
      method: 'POST',
      headers: {
        'user-agent': this.settings.userAgent,
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    }, signal)
    if (!response.ok) {
      await response.body?.cancel()
      throw new RedditError(`Reddit refused the OAuth client credentials (HTTP ${response.status}); check the configured client id and secret`, 'REDDIT_AUTH_FAILED')
    }
    const body = await response.json().catch((error: unknown) => {
      throw new RedditError('Reddit token response is not JSON', 'REDDIT_BAD_RESPONSE', { cause: error })
    }) as Record<string, unknown>
    if (typeof body.access_token !== 'string' || typeof body.expires_in !== 'number') {
      throw new RedditError('Reddit token response has no access_token', 'REDDIT_BAD_RESPONSE')
    }
    this.token = { value: body.access_token, expiresAt: this.now() + Math.max(0, body.expires_in - 60) * 1000 }
    return body.access_token
  }

  /** Send one request without following redirects, translating transport failures. */
  private async send(url: URL, init: { method: string; headers: Record<string, string>; body?: string }, signal: AbortSignal): Promise<Awaited<ReturnType<typeof import('undici').fetch>>> {
    using d = deadline(signal, this.settings.timeoutMs, 'REDDIT_TIMEOUT')
    try {
      // Keep the Node-only transport out of browser-worker startup.
      const { fetch } = await import('undici')
      const response = await fetch(url, { ...init, redirect: 'manual', signal: d.signal })
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel()
        throw new RedditError(
          `Reddit redirected the request (HTTP ${response.status}); the subreddit, post or user may be private, quarantined or missing, or anonymous access is blocked. ${this.authenticated ? '' : OAUTH_SETUP}`.trim(),
          'REDDIT_BLOCKED',
        )
      }
      return response
    } catch (error: unknown) {
      if (error instanceof RedditError) throw error
      const timeout = timeoutOf(d.signal, 'REDDIT_TIMEOUT')
      if (timeout !== undefined) throw new RedditError('Reddit request timed out', 'REDDIT_TIMEOUT', { cause: timeout })
      if (d.signal.aborted) throw new RedditError('Reddit request aborted', 'REDDIT_ABORTED', { cause: error })
      throw new RedditError(`Reddit request failed: ${error instanceof Error ? error.message : String(error)}`, 'REDDIT_NETWORK_ERROR', { cause: error })
    }
  }

  /** Block further requests once Reddit reports the window exhausted. */
  private observeRateLimit(headers: Headers | { get(name: string): string | null }): void {
    const remaining = Number(headers.get('x-ratelimit-remaining'))
    const reset = Number(headers.get('x-ratelimit-reset'))
    if (headers.get('x-ratelimit-remaining') !== null && Number.isFinite(remaining) && remaining < 1 && Number.isFinite(reset)) {
      this.blockedUntil = this.now() + reset * 1000
    }
  }

  /** Read a JSON response or explain why Reddit refused it. */
  private async readJson(response: Awaited<ReturnType<typeof import('undici').fetch>>, oauth: boolean): Promise<unknown> {
    const contentType = response.headers.get('content-type') ?? ''
    const blockedAnonymously = !oauth && (response.status === 403 || response.status === 429 || !contentType.includes('json'))
    if (response.status === 429) {
      const reset = Number(response.headers.get('x-ratelimit-reset'))
      if (Number.isFinite(reset) && reset > 0) this.blockedUntil = this.now() + reset * 1000
    }
    if (blockedAnonymously) {
      await response.body?.cancel()
      throw new RedditError(`Reddit refused the anonymous request (HTTP ${response.status}); the resource may be private, or anonymous access is blocked. ${OAUTH_SETUP}`, 'REDDIT_BLOCKED')
    }
    if (response.status === 404) {
      await response.body?.cancel()
      throw new RedditError('Reddit found no such subreddit, post or user (HTTP 404)', 'REDDIT_NOT_FOUND')
    }
    if (!response.ok) {
      await response.body?.cancel()
      const code = response.status === 429 ? 'REDDIT_RATE_LIMITED' : response.status === 401 || response.status === 403 ? 'REDDIT_FORBIDDEN' : 'REDDIT_HTTP_ERROR'
      throw new RedditError(`Reddit answered HTTP ${response.status}`, code)
    }
    try {
      return await response.json()
    } catch (error: unknown) {
      throw new RedditError('Reddit returned a body that is not JSON', 'REDDIT_BAD_RESPONSE', { cause: error })
    }
  }
}

/** A JSON value as a Reddit thing, or `undefined`. */
function asThing(value: unknown): Thing | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.kind !== 'string' || typeof record.data !== 'object' || record.data === null) return undefined
  return { kind: record.kind, data: record.data as Record<string, unknown> }
}

/** The children of a `Listing` thing. */
function listingChildren(value: unknown): Thing[] {
  const listing = asThing(value)
  const children = listing?.data.children
  if (!Array.isArray(children)) throw new RedditError('Reddit response is not a listing', 'REDDIT_BAD_RESPONSE')
  return children.map(asThing).filter((thing): thing is Thing => thing !== undefined)
}

/** A string field, or a fallback. */
function text(data: Record<string, unknown>, field: string, fallback = ''): string {
  const value = data[field]
  return typeof value === 'string' ? value : fallback
}

/** A number field, or zero. */
function num(data: Record<string, unknown>, field: string): number {
  const value = data[field]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Epoch seconds as ISO-8601, or `unknown`. */
function iso(data: Record<string, unknown>): string {
  const created = num(data, 'created_utc')
  return created > 0 ? new Date(created * 1000).toISOString().replace('.000Z', 'Z') : 'unknown'
}

/** Collapse whitespace and cut to `max` characters with an ellipsis. */
function trim(value: string, max: number): string {
  const collapsed = value.replace(/\s+/gu, ' ').trim()
  return collapsed.length > max ? `${collapsed.slice(0, max)}…` : collapsed
}

/**
 * Render a post listing (subreddit, search or user submissions).
 * @param value - the listing JSON.
 * @param publicBaseUrl - origin for permalinks.
 * @param bodyChars - characters kept of each self-text.
 * @returns compact text, ending with the `after` cursor when more pages exist.
 */
export function formatListing(value: unknown, publicBaseUrl: string, bodyChars: number): string {
  const children = listingChildren(value)
  const lines: string[] = []
  children.forEach((thing, index) => {
    const data = thing.data
    if (thing.kind === 't1') {
      lines.push(`${index + 1}. [comment, score ${num(data, 'score')}] u/${text(data, 'author', '[deleted]')} in r/${text(data, 'subreddit')}, ${iso(data)}`)
      lines.push(`   ${publicBaseUrl}${text(data, 'permalink')}`)
      lines.push(`   ${trim(text(data, 'body'), bodyChars)}`)
      return
    }
    if (thing.kind !== 't3') return
    const flags = [data.over_18 === true ? 'NSFW' : '', data.stickied === true ? 'pinned' : ''].filter(Boolean).join(', ')
    lines.push(`${index + 1}. ${text(data, 'title')} [score ${num(data, 'score')}, ${num(data, 'num_comments')} comments${flags === '' ? '' : `, ${flags}`}]`)
    lines.push(`   u/${text(data, 'author', '[deleted]')} in r/${text(data, 'subreddit')}, ${iso(data)}, id ${text(data, 'id')}`)
    lines.push(`   ${publicBaseUrl}${text(data, 'permalink')}`)
    const link = text(data, 'url')
    if (data.is_self !== true && link !== '') lines.push(`   link: ${link}`)
    const body = trim(text(data, 'selftext'), bodyChars)
    if (body !== '') lines.push(`   ${body}`)
  })
  const after = asThing(value)?.data.after
  if (lines.length === 0) lines.push('(no results)')
  if (typeof after === 'string' && after !== '') lines.push('', `More results: call again with after=${after}`)
  return lines.join('\n')
}

/**
 * Render a post and its comment tree from the two-listing comments response.
 * @param value - the comments JSON (`[postListing, commentListing]`).
 * @param publicBaseUrl - origin for permalinks.
 * @param bodyChars - characters kept of each comment body; the post body keeps four times as many.
 * @param options - depth and count limits.
 * @param canExpand - whether `more` stubs can be expanded (OAuth configured).
 * @returns compact text with an indented comment tree and depth markers.
 */
export function formatPost(value: unknown, publicBaseUrl: string, bodyChars: number, options: CommentOptions, canExpand: boolean): string {
  if (!Array.isArray(value) || value.length < 2) throw new RedditError('Reddit comments response is not a post and comment listing pair', 'REDDIT_BAD_RESPONSE')
  const [post] = listingChildren(value[0])
  if (post === undefined) throw new RedditError('Reddit returned no post', 'REDDIT_NOT_FOUND')
  const data = post.data
  const id = text(data, 'id')
  const lines = [
    `${text(data, 'title')}`,
    `score ${num(data, 'score')}, ${num(data, 'num_comments')} comments, u/${text(data, 'author', '[deleted]')} in r/${text(data, 'subreddit')}, ${iso(data)}, id ${id}`,
    `${publicBaseUrl}${text(data, 'permalink')}`,
  ]
  const link = text(data, 'url')
  if (data.is_self !== true && link !== '') lines.push(`link: ${link}`)
  const body = trim(text(data, 'selftext'), bodyChars * 4)
  if (body !== '') lines.push('', body)
  lines.push('', 'Comments ([dN] = reply depth):')
  const state = { rendered: 0 }
  renderComments(listingChildren(value[1]), 0, lines, state, { ...options, bodyChars, canExpand, postId: id })
  if (state.rendered === 0) lines.push('(no comments)')
  return lines.join('\n')
}

/** Rendering state shared across the tree. */
interface TreeOptions extends CommentOptions {
  readonly bodyChars: number
  readonly canExpand: boolean
  readonly postId: string
}

/** Append comments depth-first, honouring depth and total limits. */
function renderComments(things: Thing[], depth: number, lines: string[], state: { rendered: number }, options: TreeOptions): void {
  const indent = '  '.repeat(depth)
  for (const thing of things) {
    if (thing.kind === 'more') {
      const ids = Array.isArray(thing.data.children) ? thing.data.children.filter((child): child is string => typeof child === 'string') : []
      if (ids.length === 0) continue
      const hint = options.canExpand
        ? `call reddit with action=more_comments, post=${options.postId}, children=${ids.slice(0, 100).join(',')}`
        : 'expanding them needs Reddit OAuth credentials'
      lines.push(`${indent}[d${depth}] … ${ids.length} more repl${ids.length === 1 ? 'y' : 'ies'} (${hint})`)
      continue
    }
    if (thing.kind !== 't1') continue
    if (state.rendered >= options.limit) {
      lines.push(`${indent}[d${depth}] … comment limit reached`)
      return
    }
    state.rendered++
    const data = thing.data
    lines.push(`${indent}[d${depth}] u/${text(data, 'author', '[deleted]')} (score ${num(data, 'score')}, ${iso(data)}, id ${text(data, 'id')}): ${trim(text(data, 'body'), options.bodyChars)}`)
    const replies = data.replies
    if (asThing(replies) === undefined) continue
    const children = listingChildren(replies)
    if (depth >= options.depth) {
      const count = children.filter(child => child.kind === 't1').length
      if (count > 0) lines.push(`${indent}  [d${depth + 1}] … ${count} repl${count === 1 ? 'y' : 'ies'} below the depth limit`)
      continue
    }
    renderComments(children, depth + 1, lines, state, options)
  }
}

/**
 * Render `/api/morechildren` output: a flat list of comments carrying their own depth.
 * @param value - the morechildren JSON.
 * @param bodyChars - characters kept of each body.
 * @returns compact text.
 */
export function formatMoreChildren(value: unknown, bodyChars: number): string {
  const json = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).json : undefined
  const data = typeof json === 'object' && json !== null ? (json as Record<string, unknown>).data : undefined
  const things = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).things : undefined
  if (!Array.isArray(things)) throw new RedditError('Reddit morechildren response has no things', 'REDDIT_BAD_RESPONSE')
  const lines = things.map(asThing).filter((thing): thing is Thing => thing?.kind === 't1').map((thing) => {
    const depth = num(thing.data, 'depth')
    return `${'  '.repeat(depth)}[d${depth}] u/${text(thing.data, 'author', '[deleted]')} (score ${num(thing.data, 'score')}, ${iso(thing.data)}, id ${text(thing.data, 'id')}, parent ${text(thing.data, 'parent_id')}): ${trim(text(thing.data, 'body'), bodyChars)}`
  })
  return lines.length === 0 ? '(no further comments)' : lines.join('\n')
}
