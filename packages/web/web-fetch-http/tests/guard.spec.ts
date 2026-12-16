import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { Context } from '@deepseek-ai/cordis'
import WebRuntime from '@deepseek-ai/dsh-web'
import * as fetchPlugin from '@deepseek-ai/dsh-web-fetch-http'
import { DEFAULT_USER_AGENT, HttpFetchProvider } from '@deepseek-ai/dsh-web-fetch-http'
import type { HttpFetchLimits } from '@deepseek-ai/dsh-web-fetch-http'
import { assertVisiblyPublic, guardedLookup, isAllowedHost, isPublicAddress } from '../src/netguard.ts'
import type { DnsLookup } from '../src/netguard.ts'
import { HostRateLimiter, parseRetryAfter, TtlCache } from '../src/host-limits.ts'
import { parseRobots } from '../src/robots.ts'

const limits: HttpFetchLimits = {
  maxResponseBytes: 5_000_000,
  maxBodyChars: 100_000,
  timeoutMs: 5_000,
  maxRedirects: 5,
  userAgent: 'EvenDeeper/test (+https://example.invalid)',
  allowPrivateNetwork: false,
  allowedHosts: [],
  respectRobotsTxt: false,
  robotsCacheTtlMs: 60_000,
  rateLimitPerSecond: 1000,
  rateLimitBurst: 1000,
  maxRetryWaitMs: 0,
  cacheTtlMs: 0,
  cacheMaxEntries: 0,
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void
let server: Server
let port: number
let handler: Handler
let requests: string[]

beforeEach(async () => {
  requests = []
  handler = (_req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok') }
  server = createServer((req, res) => { requests.push(req.url ?? ''); handler(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterEach(async () => {
  await new Promise<void>(resolve => server.close(() => { resolve() }))
})

/** A provider whose loopback test server is admitted through `allowedHosts`. */
function allowedProvider(overrides: Partial<HttpFetchLimits> = {}, now?: () => number): HttpFetchProvider {
  return new HttpFetchProvider({ ...limits, allowedHosts: [`127.0.0.1:${port}`], ...overrides }, now === undefined ? {} : { now })
}

/** A resolver stub answering each lookup with the next address list. */
function stubResolver(...answers: string[][]): DnsLookup & { calls: number } {
  const stub = Object.assign((_host: string, _options: { all: true }, callback: Parameters<DnsLookup>[2]) => {
    const answer = answers[Math.min(stub.calls, answers.length - 1)]!
    stub.calls++
    callback(null, answer.map(address => ({ address, family: address.includes(':') ? 6 : 4 })))
  }, { calls: 0 })
  return stub
}

describe('address classification', () => {
  it.each([
    ['127.0.0.1', false], ['10.1.2.3', false], ['172.16.0.1', false], ['192.168.1.1', false],
    ['100.64.0.1', false], ['169.254.169.254', false], ['0.0.0.0', false], ['224.0.0.1', false],
    ['255.255.255.255', false], ['198.18.0.1', false], ['192.0.2.1', false],
    ['::1', false], ['::', false], ['fd00::1', false], ['fd00:ec2::254', false], ['fe80::1', false],
    ['ff02::1', false], ['::ffff:127.0.0.1', false], ['::ffff:7f00:1', false], ['64:ff9b::7f00:1', false],
    ['2002:7f00:1::', false], ['2001:db8::1', false], ['not-an-ip', false],
    ['93.184.216.34', true], ['8.8.8.8', true], ['2606:4700:4700::1111', true], ['64:ff9b::808:808', true],
    ['::ffff:8.8.8.8', true],
  ])('classifies %s as public=%s', (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected)
  })

  it.each([
    'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://127.1/', 'http://[::ffff:127.0.0.1]/',
    'http://localhost/', 'http://api.localhost/', 'http://localhost./', 'http://[fd00::1]/', 'http://169.254.169.254/latest/meta-data/',
  ])('refuses the visibly non-public URL %s before connecting', (url) => {
    expect(() => { assertVisiblyPublic(new URL(url)) }).toThrow(expect.objectContaining({ code: 'WEB_BLOCKED_URL' }))
  })

  it('matches allowedHosts by host or host and effective port', () => {
    expect(isAllowedHost(new URL('http://localhost:5173/'), ['localhost:5173'])).toBe(true)
    expect(isAllowedHost(new URL('http://localhost:5174/'), ['localhost:5173'])).toBe(false)
    expect(isAllowedHost(new URL('http://LOCALHOST/'), ['localhost'])).toBe(true)
    expect(isAllowedHost(new URL('https://intranet/'), ['intranet:443'])).toBe(true)
    expect(isAllowedHost(new URL('http://intranet/'), ['intranet:443'])).toBe(false)
  })
})

describe('connect-time lookup', () => {
  it('refuses a name when any resolved address is non-public', async () => {
    const lookup = guardedLookup(stubResolver(['93.184.216.34', '10.0.0.1']))
    const error = await new Promise(resolve => { lookup('mixed.test', { all: true }, err => { resolve(err) }) })
    expect(error).toMatchObject({ code: 'WEB_BLOCKED_URL' })
  })

  it('checks every resolution, so a rebinding answer is refused at its own connect', async () => {
    const resolver = stubResolver(['93.184.216.34'], ['127.0.0.1'])
    const lookup = guardedLookup(resolver)
    const first = await new Promise(resolve => { lookup('rebind.test', {}, (err, address) => { resolve(err ?? address) }) })
    const second = await new Promise(resolve => { lookup('rebind.test', {}, (err, address) => { resolve(err ?? address) }) })
    expect(first).toBe('93.184.216.34')
    expect(second).toMatchObject({ code: 'WEB_BLOCKED_URL' })
  })

  it('refuses a name resolving to loopback without contacting the server', async () => {
    const resolver = stubResolver(['127.0.0.1'])
    const provider = new HttpFetchProvider(limits, { lookup: resolver })
    await expect(provider.fetch({ url: `http://rebind.test:${port}/` }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_BLOCKED_URL' }))
    expect(resolver.calls).toBeGreaterThan(0)
    expect(requests).toEqual([])
  })

  it('refuses a redirect to a private host even when the first hop is allowed', async () => {
    handler = (_req, res) => { res.writeHead(302, { location: `http://localhost:${port}/admin` }); res.end() }
    await expect(allowedProvider().fetch({ url: `http://127.0.0.1:${port}/start` }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_REDIRECT_BLOCKED' }))
    expect(requests).toEqual(['/start'])
  })

  it('caps same-origin redirects', async () => {
    handler = (req, res) => { res.writeHead(302, { location: `${req.url ?? ''}x` }); res.end() }
    await expect(allowedProvider({ maxRedirects: 2 }).fetch({ url: `http://127.0.0.1:${port}/r` }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_REDIRECT_BLOCKED' }))
    expect(requests).toEqual(['/r', '/rx', '/rxx'])
  })
})

describe('robots.txt', () => {
  it('evaluates groups, wildcards, anchors and the longest match', () => {
    const robots = parseRobots([
      'User-agent: *', 'Disallow: /private', 'Allow: /private/open$', '',
      'User-agent: EvenDeeper', 'Disallow: /*.pdf$', 'Allow: /docs/', 'Disallow: /docs/secret',
    ].join('\n'), 'EvenDeeper')
    expect(robots.isAllowed('/private/x')).toBe(true)
    expect(robots.isAllowed('/file.pdf')).toBe(false)
    expect(robots.isAllowed('/file.pdf?x')).toBe(true)
    expect(robots.isAllowed('/docs/secret/a')).toBe(false)
    expect(robots.isAllowed('/docs/a')).toBe(true)
    const generic = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/open$', 'Other')
    expect(generic.isAllowed('/private/open')).toBe(true)
    expect(generic.isAllowed('/private/open/x')).toBe(false)
  })

  it('refuses a disallowed path and caches the policy per origin', async () => {
    handler = (req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('User-agent: *\nDisallow: /no') }
      else { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('page') }
    }
    const provider = allowedProvider({ respectRobotsTxt: true })
    await expect(provider.fetch({ url: `http://127.0.0.1:${port}/no/thing` }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_ROBOTS_DISALLOWED' }))
    expect((await provider.fetch({ url: `http://127.0.0.1:${port}/yes` })).body.content).toBe('page')
    expect(requests).toEqual(['/robots.txt', '/yes'])
  })

  it.each([[403, false], [503, false], [404, true]])('treats a robots.txt HTTP %i as allow=%s', async (status, allowed) => {
    handler = (req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(status); res.end() }
      else { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('page') }
    }
    const result = allowedProvider({ respectRobotsTxt: true }).fetch({ url: `http://127.0.0.1:${port}/a` })
    if (allowed) expect((await result).body.content).toBe('page')
    else await expect(result).rejects.toThrow(expect.objectContaining({ code: 'WEB_ROBOTS_DISALLOWED' }))
  })
})

describe('pacing and cache', () => {
  it('delays a request past the burst until a token refills', () => {
    let now = 0
    const limiter = new HostRateLimiter(1, 3, () => now)
    expect([limiter.take('a'), limiter.take('a'), limiter.take('a')]).toEqual([0, 0, 0])
    expect(limiter.take('a')).toBe(1000)
    expect(limiter.take('b')).toBe(0)
    now = 1000
    expect(limiter.take('a')).toBe(0)
    limiter.block('a', 5000)
    expect(limiter.take('a')).toBe(4000)
  })

  it('parses Retry-After seconds and dates', () => {
    expect(parseRetryAfter('7', 0)).toBe(7000)
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4000)).toBe(6000)
    expect(parseRetryAfter('soon', 0)).toBeUndefined()
    expect(parseRetryAfter(null, 0)).toBeUndefined()
  })

  it('expires and evicts cache entries', () => {
    let now = 0
    const cache = new TtlCache<number>(2, 100, () => now)
    cache.set('a', 1)
    cache.set('b', 2)
    expect(cache.get('a')).toBe(1)
    cache.set('c', 3)
    expect(cache.get('b')).toBeUndefined()
    now = 100
    expect(cache.get('a')).toBeUndefined()
  })

  it('surfaces a 429 Retry-After beyond the wait budget and blocks the host', async () => {
    handler = (_req, res) => { res.writeHead(429, { 'retry-after': '120' }); res.end() }
    const provider = allowedProvider({ maxRetryWaitMs: 1000 })
    await expect(provider.fetch({ url: `http://127.0.0.1:${port}/a` }))
      .rejects.toThrow(expect.objectContaining({ code: 'WEB_RATE_LIMITED', message: expect.stringContaining('retry after 120 s') }))
    expect(requests).toEqual(['/a'])
  })

  it('waits out a short Retry-After once and retries', async () => {
    let first = true
    handler = (_req, res) => {
      if (first) { first = false; res.writeHead(503, { 'retry-after': '0' }); res.end(); return }
      res.writeHead(200, { 'content-type': 'text/plain' }); res.end('recovered')
    }
    const result = await allowedProvider({ maxRetryWaitMs: 1000 }).fetch({ url: `http://127.0.0.1:${port}/a` })
    expect(result.body.content).toBe('recovered')
    expect(requests).toEqual(['/a', '/a'])
  })

  it('serves repeated reads of one URL from the cache but never a no-store response', async () => {
    handler = (req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain', ...req.url === '/nostore' ? { 'cache-control': 'no-store' } : {} })
      res.end(`n${requests.length}`)
    }
    const provider = allowedProvider({ cacheTtlMs: 60_000, cacheMaxEntries: 4 })
    const url = `http://127.0.0.1:${port}/page`
    expect((await provider.fetch({ url })).body.content).toBe('n1')
    expect((await provider.fetch({ url })).body.content).toBe('n1')
    await provider.fetch({ url: `http://127.0.0.1:${port}/nostore` })
    await provider.fetch({ url: `http://127.0.0.1:${port}/nostore` })
    expect(requests).toEqual(['/page', '/nostore', '/nostore'])
  })
})

describe('plugin config', () => {
  it('defaults to a guarded, robots-aware, paced provider with an EvenDeeper agent', () => {
    const config = fetchPlugin.Config({})
    expect(config).toMatchObject({
      allowPrivateNetwork: false, allowedHosts: [], respectRobotsTxt: true, rateLimitPerSecond: 1, rateLimitBurst: 3,
      cacheTtlMs: 300_000, maxBodyChars: 1_000_000, userAgent: DEFAULT_USER_AGENT,
    })
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    expect(DEFAULT_USER_AGENT.startsWith(`EvenDeeper/${version} `)).toBe(true)
  })

  it.each([
    [{ rateLimitPerSecond: 0 }, 'rateLimitPerSecond'],
    [{ rateLimitBurst: 0.5 }, 'rateLimitBurst'],
    [{ cacheTtlMs: -1 }, 'cacheTtlMs'],
    [{ allowedHosts: [' '] }, 'allowedHosts'],
  ])('rejects invalid policy config %o', async (overrides, field) => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { fetchProvider: 'http' })
    await expect(ctx.plugin(fetchPlugin, overrides)).rejects.toThrow(field)
  })
})
