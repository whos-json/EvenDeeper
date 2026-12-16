import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import * as Reddit from '@deepseek-ai/dsh-tool-reddit'
import { RedditClient, redditUserAgent, runRedditAction } from '@deepseek-ai/dsh-tool-reddit'
import type { RedditClientSettings } from '@deepseek-ai/dsh-tool-reddit'

type Handler = (req: IncomingMessage, res: ServerResponse) => void
let server: Server
let base: string
let handler: Handler
let seen: IncomingMessage[]
const signal = new AbortController().signal

beforeEach(async () => {
  seen = []
  handler = (_req, res) => { res.writeHead(500); res.end() }
  server = createServer((req, res) => { seen.push(req); handler(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => { resolve() }))
})

function settings(overrides: Partial<RedditClientSettings> = {}): RedditClientSettings {
  return {
    publicBaseUrl: base, oauthBaseUrl: `${base}/oauth`, tokenUrl: `${base}/token`, clientId: undefined, clientSecret: undefined,
    userAgent: 'desktop:evendeeper:test', timeoutMs: 2000, cacheTtlMs: 60_000, bodyChars: 40, ...overrides,
  }
}

function json(res: ServerResponse, value: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(200, { 'content-type': 'application/json; charset=UTF-8', ...headers })
  res.end(JSON.stringify(value))
}

const post = (id: string, extra: Record<string, unknown> = {}) => ({
  kind: 't3',
  data: { id, title: `Title ${id}`, score: 42, num_comments: 3, author: 'alice', subreddit: 'node', created_utc: 1_765_000_000, permalink: `/r/node/comments/${id}/slug/`, is_self: true, selftext: 'A long self text body that will be trimmed by the client', ...extra },
})
const comment = (id: string, body: string, replies: unknown = '') => ({
  kind: 't1', data: { id, author: `u_${id}`, score: 5, created_utc: 1_765_000_100, body, replies },
})
const listing = (children: unknown[], after: string | null = null) => ({ kind: 'Listing', data: { children, after } })

describe('public access', () => {
  it('renders a subreddit listing with the paging cursor and sends the Reddit user agent', async () => {
    handler = (_req, res) => json(res, listing([post('abc'), post('def', { is_self: false, url: 'https://example.com/x', over_18: true })], 't3_def'))
    const text = await runRedditAction(new RedditClient(settings()), settings(), { action: 'listing', subreddit: 'node', sort: 'top', t: 'week', limit: 2 }, signal)
    const url = new URL(seen[0]!.url!, base)
    expect(url.pathname).toBe('/r/node/top.json')
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '2', t: 'week', raw_json: '1' })
    expect(seen[0]!.headers['user-agent']).toBe('desktop:evendeeper:test')
    expect(text).toContain('1. Title abc [score 42, 3 comments]')
    expect(text).toContain('u/alice in r/node, 2025-12-06T05:46:40Z, id abc')
    expect(text).toContain(`${base}/r/node/comments/abc/slug/`)
    expect(text).toContain('A long self text body that will be trimm…')
    expect(text).toContain('[score 42, 3 comments, NSFW]')
    expect(text).toContain('link: https://example.com/x')
    expect(text).toContain('More results: call again with after=t3_def')
  })

  it('renders a comment tree with depth markers, depth and count limits, and more stubs', async () => {
    const tree = [
      listing([post('abc')]),
      listing([
        comment('c1', 'top level', listing([comment('c2', 'reply', listing([comment('c3', 'too deep')]))])),
        comment('c4', 'second'),
        { kind: 'more', data: { children: ['m1', 'm2'] } },
      ]),
    ]
    handler = (_req, res) => json(res, tree)
    const text = await runRedditAction(new RedditClient(settings()), settings(), { action: 'post', post: 'https://www.reddit.com/r/node/comments/abc/slug/', depth: 1 }, signal)
    expect(new URL(seen[0]!.url!, base).pathname).toBe('/comments/abc.json')
    expect(text).toContain('[d0] u/u_c1 (score 5, 2025-12-06T05:48:20Z, id c1): top level')
    expect(text).toContain('  [d1] u/u_c2')
    expect(text).toContain('    [d2] … 1 reply below the depth limit')
    expect(text).not.toContain('too deep')
    expect(text).toContain('[d0] … 2 more replies (expanding them needs Reddit OAuth credentials)')
    const limited = await runRedditAction(new RedditClient(settings({ cacheTtlMs: 0 })), settings(), { action: 'post', post: 'abc', comment_limit: 1 }, signal)
    expect(limited).toContain('… comment limit reached')
  })

  it.each([
    [403, 'application/json'], [429, 'application/json'], [200, 'text/html'],
  ])('explains the OAuth setup when Reddit refuses anonymous access (HTTP %i, %s)', async (status, type) => {
    handler = (_req, res) => { res.writeHead(status, { 'content-type': type }); res.end('<html>blocked</html>') }
    await expect(runRedditAction(new RedditClient(settings()), settings(), { action: 'listing', subreddit: 'node' }, signal))
      .rejects.toThrow(expect.objectContaining({ code: 'REDDIT_BLOCKED', message: expect.stringContaining('REDDIT_CLIENT_ID') }))
  })

  it('refuses a redirect without following it', async () => {
    handler = (req, res) => {
      if (req.url?.startsWith('/r/') === true) { res.writeHead(302, { location: `${base}/login` }); res.end(); return }
      json(res, listing([]))
    }
    await expect(runRedditAction(new RedditClient(settings()), settings(), { action: 'listing', subreddit: 'node' }, signal))
      .rejects.toThrow(expect.objectContaining({ code: 'REDDIT_BLOCKED' }))
    expect(seen).toHaveLength(1)
  })

  it('serves a repeated read from the cache and stops when the rate window is exhausted', async () => {
    let now = 0
    handler = (_req, res) => json(res, listing([post('abc')]), { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '30' })
    const client = new RedditClient(settings(), () => now)
    await runRedditAction(client, settings(), { action: 'listing', subreddit: 'node' }, signal)
    await runRedditAction(client, settings(), { action: 'listing', subreddit: 'node' }, signal)
    expect(seen).toHaveLength(1)
    await expect(runRedditAction(client, settings(), { action: 'listing', subreddit: 'other' }, signal))
      .rejects.toThrow(expect.objectContaining({ code: 'REDDIT_RATE_LIMITED', message: expect.stringContaining('30 s') }))
    now = 31_000
    await runRedditAction(client, settings(), { action: 'listing', subreddit: 'other' }, signal)
    expect(seen).toHaveLength(2)
  })

  it('validates arguments before any request', async () => {
    const client = new RedditClient(settings())
    for (const args of [
      { action: 'listing' as const, subreddit: '../etc' },
      { action: 'listing' as const, subreddit: 'node', sort: 'best' },
      { action: 'listing' as const, subreddit: 'node', limit: 101 },
      { action: 'listing' as const, subreddit: 'node', after: 'x' },
      { action: 'post' as const, post: 'not an id!' },
      { action: 'search' as const, query: ' ' },
      { action: 'user' as const, username: 'a' },
    ]) {
      await expect(runRedditAction(client, settings(), args, signal)).rejects.toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }))
    }
    await expect(runRedditAction(client, settings(), { action: 'more_comments', post: 'abc', children: 'x1' }, signal))
      .rejects.toThrow(expect.objectContaining({ code: 'REDDIT_AUTH_REQUIRED' }))
    expect(seen).toHaveLength(0)
  })

  it('searches globally or within one subreddit and lists a user\'s posts', async () => {
    handler = (_req, res) => json(res, listing([post('abc')]))
    const client = new RedditClient(settings({ cacheTtlMs: 0 }))
    await runRedditAction(client, settings(), { action: 'search', query: 'event loop' }, signal)
    await runRedditAction(client, settings(), { action: 'search', query: 'event loop', subreddit: 'node', sort: 'top' }, signal)
    await runRedditAction(client, settings(), { action: 'user', username: 'u/alice' }, signal)
    const urls = seen.map(req => new URL(req.url!, base))
    expect(urls.map(url => url.pathname)).toEqual(['/search.json', '/r/node/search.json', '/user/alice/submitted.json'])
    expect(urls[0]!.searchParams.get('q')).toBe('event loop')
    expect(urls[1]!.searchParams.get('restrict_sr')).toBe('1')
  })
})

describe('OAuth app-only access', () => {
  it('obtains a client_credentials token, reuses it, and expands more comments', async () => {
    handler = (req, res) => {
      if (req.url === '/token') {
        let body = ''
        req.on('data', (chunk: Buffer) => { body += chunk.toString() })
        req.on('end', () => {
          expect(body).toBe('grant_type=client_credentials')
          json(res, { access_token: 'tok', expires_in: 3600 })
        })
        return
      }
      if (req.url?.startsWith('/oauth/api/morechildren') === true) {
        json(res, { json: { data: { things: [{ kind: 't1', data: { id: 'm1', author: 'bob', score: 1, created_utc: 1_765_000_000, depth: 1, parent_id: 't1_c1', body: 'expanded' } }] } } })
        return
      }
      json(res, [listing([post('abc')]), listing([{ kind: 'more', data: { children: ['m1'] } }])])
    }
    const authed = settings({ clientId: 'id', clientSecret: 'secret' })
    const client = new RedditClient(authed)
    const text = await runRedditAction(client, authed, { action: 'post', post: 't3_abc' }, signal)
    expect(text).toContain('call reddit with action=more_comments, post=abc, children=m1')
    const more = await runRedditAction(client, authed, { action: 'more_comments', post: 'abc', children: 't1_m1' }, signal)
    expect(more).toBe('  [d1] u/bob (score 1, 2025-12-06T05:46:40Z, id m1, parent t1_c1): expanded')
    const tokenRequests = seen.filter(req => req.url === '/token')
    expect(tokenRequests).toHaveLength(1)
    expect(tokenRequests[0]!.headers.authorization).toBe(`Basic ${Buffer.from('id:secret').toString('base64')}`)
    const api = seen.filter(req => req.url !== '/token')
    expect(api.every(req => req.headers.authorization === 'Bearer tok')).toBe(true)
    expect(new URL(api[0]!.url!, base).pathname).toBe('/oauth/comments/abc')
    expect(Object.fromEntries(new URL(api[1]!.url!, base).searchParams)).toMatchObject({ link_id: 't3_abc', children: 'm1', api_type: 'json' })
  })

  it('reports rejected client credentials', async () => {
    handler = (_req, res) => { res.writeHead(401); res.end() }
    const authed = settings({ clientId: 'id', clientSecret: 'bad' })
    await expect(runRedditAction(new RedditClient(authed), authed, { action: 'listing', subreddit: 'node' }, signal))
      .rejects.toThrow(expect.objectContaining({ code: 'REDDIT_AUTH_FAILED' }))
  })
})

describe('config', () => {
  it('builds Reddit\'s user agent format and rejects invalid fields', () => {
    expect(redditUserAgent({ platform: 'desktop', appId: 'evendeeper', appVersion: '1.0', username: '' })).toBe('desktop:evendeeper:1.0')
    expect(redditUserAgent({ platform: 'desktop', appId: 'evendeeper', appVersion: '1.0', username: 'owner' })).toBe('desktop:evendeeper:1.0 (by /u/owner)')
    expect(Reddit.Config({})).toMatchObject({ clientIdEnv: 'REDDIT_CLIENT_ID', clientSecretEnv: 'REDDIT_CLIENT_SECRET', username: '' })
  })
})
