import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import WebRuntime from '@deepseek-ai/dsh-web'
import * as OpenSearch from '@deepseek-ai/dsh-web-search-open'

type Handler = (req: IncomingMessage, body: string, res: ServerResponse) => void
let server: Server
let base: string
let handler: Handler
let seen: { url: string; method: string; headers: IncomingMessage['headers']; body: string }[]

beforeEach(async () => {
  seen = []
  handler = (_req, _body, res) => { res.writeHead(500); res.end() }
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => { body += chunk.toString() })
    req.on('end', () => {
      seen.push({ url: req.url ?? '', method: req.method ?? '', headers: req.headers, body })
      handler(req, body, res)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await new Promise<void>(resolve => server.close(() => { resolve() }))
})

/** Mount the seam and this plugin, pinning the search provider when given. */
async function mount(config: OpenSearch.Config, searchProvider?: string): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(WebRuntime, searchProvider === undefined ? {} : { searchProvider })
  await ctx.plugin(OpenSearch, config)
  return ctx
}

function json(res: ServerResponse, value: unknown): void {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(value))
}

describe('SearXNG', () => {
  it('maps JSON results to sources and sends the configured query parameters', async () => {
    handler = (_req, _body, res) => json(res, { results: [
      { url: 'https://a.example/x', title: 'A', content: 'snippet a', publishedDate: '2026-01-02T00:00:00' },
      { url: 'javascript:alert(1)', title: 'bad' },
      { url: 'https://b.example/', title: '' },
    ] })
    const ctx = await mount({ searxng: { baseUrl: `${base}/sx/` } })
    const result = await ctx.web.search({ query: 'evendeeper', maxResults: 5, llmProvider: 'local' })
    expect(result.sources).toEqual([
      { url: 'https://a.example/x', title: 'A', snippet: 'snippet a', publishedAt: '2026-01-02T00:00:00' },
      { url: 'https://b.example/' },
    ])
    const url = new URL(seen[0]!.url, base)
    expect(url.pathname).toBe('/sx/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'evendeeper', format: 'json', pageno: '1', safesearch: '1', language: 'all' })
    expect(seen[0]!.headers['user-agent']).toMatch(/^EvenDeeper\//u)
  })

  it('is unusable until baseUrl is set, so the seam reports no provider', async () => {
    const ctx = await mount({})
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(expect.objectContaining({ code: 'WEB_PROVIDER_UNAVAILABLE' }))
  })

  it('rejects a redirect without contacting its target', async () => {
    handler = (req, _body, res) => {
      if (req.url?.startsWith('/search') === true) { res.writeHead(302, { location: `${base}/elsewhere` }); res.end(); return }
      json(res, { results: [] })
    }
    const ctx = await mount({ searxng: { baseUrl: base } })
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(expect.objectContaining({ code: 'WEB_PROVIDER_ERROR' }))
    expect(seen.map(entry => new URL(entry.url, base).pathname)).toEqual(['/search'])
  })

  it.each([[403, 'WEB_PROVIDER_AUTH'], [429, 'WEB_RATE_LIMITED'], [500, 'WEB_PROVIDER_ERROR']])('maps HTTP %i to %s', async (status, code) => {
    handler = (_req, _body, res) => { res.writeHead(status); res.end() }
    const ctx = await mount({ searxng: { baseUrl: base } })
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(expect.objectContaining({ code }))
  })

  it('times out with WEB_SEARCH_TIMEOUT', async () => {
    handler = () => { /* never answers */ }
    const ctx = await mount({ searxng: { baseUrl: base }, timeoutMs: 50 })
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(expect.objectContaining({ code: 'WEB_SEARCH_TIMEOUT' }))
  })

  it('rejects a payload without a results array', async () => {
    handler = (_req, _body, res) => json(res, { nope: true })
    const ctx = await mount({ searxng: { baseUrl: base } })
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(expect.objectContaining({ code: 'WEB_PROVIDER_ERROR' }))
  })
})

describe('keyed APIs', () => {
  it('sends the Brave key from the named variable and maps web results', async () => {
    vi.stubEnv('TEST_BRAVE_KEY', 'brave-secret')
    handler = (_req, _body, res) => json(res, { web: { results: [{ url: 'https://c.example/', title: 'C', description: 'about c', page_age: '2026-02-03' }] } })
    const ctx = await mount({ brave: { baseUrl: base, apiKeyEnv: 'TEST_BRAVE_KEY' } })
    const result = await ctx.web.search({ query: 'q', maxResults: 3 })
    expect(result.sources).toEqual([{ url: 'https://c.example/', title: 'C', snippet: 'about c', publishedAt: '2026-02-03' }])
    expect(seen[0]!.headers['x-subscription-token']).toBe('brave-secret')
    expect(new URL(seen[0]!.url, base).searchParams.get('count')).toBe('3')
  })

  it('posts to Tavily with a bearer key and keeps its answer', async () => {
    vi.stubEnv('TEST_TAVILY_KEY', 'tavily-secret')
    handler = (_req, _body, res) => json(res, { answer: 'short answer', results: [{ url: 'https://d.example/', title: 'D', content: 'about d' }] })
    const ctx = await mount({ tavily: { baseUrl: base, apiKeyEnv: 'TEST_TAVILY_KEY' } })
    const result = await ctx.web.search({ query: 'q' })
    expect(result).toMatchObject({ content: 'short answer', sources: [{ url: 'https://d.example/', title: 'D', snippet: 'about d' }] })
    expect(seen[0]!.headers.authorization).toBe('Bearer tavily-secret')
    expect(JSON.parse(seen[0]!.body)).toEqual({ query: 'q', max_results: 10, search_depth: 'basic' })
  })

  it('names the missing key variable when the provider is pinned without a key', async () => {
    const ctx = await mount({ tavily: { baseUrl: base, apiKeyEnv: 'TEST_UNSET_KEY' } }, 'tavily')
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(expect.objectContaining({ code: 'WEB_PROVIDER_CONFIGURED_UNAVAILABLE' }))
  })
})

describe('config validation', () => {
  it.each([
    [{ searxng: { baseUrl: 'ftp://x' } }, 'searxng.baseUrl'],
    [{ searxng: { safesearch: 3 } }, 'searxng.safesearch'],
    [{ brave: { apiKeyEnv: 'not a name' } }, 'brave.apiKeyEnv'],
    [{ count: 0 }, 'count'],
  ])('rejects %o', async (config, field) => {
    await expect(mount(config as OpenSearch.Config)).rejects.toThrow(field)
  })
})
