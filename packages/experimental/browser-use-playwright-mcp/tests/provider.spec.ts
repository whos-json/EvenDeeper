import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { mountSessionMcp } from '@deepseek-ai/dsh-experimental-browser-use-runtime/mcp'
import * as Provider from '../src/index.ts'

vi.mock('@deepseek-ai/dsh-experimental-browser-use-runtime/mcp', async importOriginal => ({
  ...await importOriginal<typeof import('@deepseek-ai/dsh-experimental-browser-use-runtime/mcp')>(),
  mountSessionMcp: vi.fn(),
}))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

it('uses the pinned Playwright executable with isolated Chromium launch settings', () => {
  vi.stubEnv('PLAYWRIGHT_MCP_CDP_ENDPOINT', 'http://invalid.example:1')
  Provider.apply(new Context(), Provider.Config({ mode: 'launch', executablePath: '/custom/chromium', toolCallTimeoutMs: 123 }))
  const options = vi.mocked(mountSessionMcp).mock.calls[0]![1]
  expect(options.args[0]!.endsWith('tool-filter.mjs')).toBe(true)
  expect(existsSync(options.args[0]!)).toBe(true)
  expect(options.args[1]).toBe(Provider.DEFAULT_DENIED_TOOLS.join(','))
  expect(existsSync(options.args[2]!)).toBe(true)
  expect(options).toMatchObject({ name: 'playwright-mcp', exclusive: false, command: process.execPath, toolCallTimeoutMs: 123 })
  expect(options.env?.PLAYWRIGHT_MCP_CDP_ENDPOINT).toBe('')
  expect(options.args.slice(3)).toEqual([
    '--browser', 'chromium', '--isolated', '--headless', '--executable-path', '/custom/chromium', '--block-service-workers', '--image-responses', 'omit',
  ])
  expect('default' in Provider).toBe(false)
})

it('supports headed launch and attaches without launching a browser or creating a profile', () => {
  Provider.apply(new Context(), Provider.Config({ mode: 'launch', headless: false, blockServiceWorkers: false, imageResponses: 'allow', deniedTools: [] }))
  expect(vi.mocked(mountSessionMcp).mock.calls[0]![1].args.slice(1)).toEqual(['', expect.stringMatching(/cli\.js$/u), '--browser', 'chromium', '--isolated', '--image-responses', 'allow'])
  Provider.apply(new Context(), Provider.Config({ mode: 'attach', endpoint: 'http://127.0.0.1:9222', allowedOrigins: ['https://example.com', 'http://localhost:5173'], blockedOrigins: ['https://ads.example'] }))
  const options = vi.mocked(mountSessionMcp).mock.calls[1]![1]
  expect(options.exclusive).toBe(true)
  expect(options.args.slice(3)).toEqual([
    '--browser', 'chromium', '--cdp-endpoint', 'http://127.0.0.1:9222', '--image-responses', 'omit',
    '--allowed-origins', 'https://example.com;http://localhost:5173', '--blocked-origins', 'https://ads.example',
  ])
})

it('rejects malformed endpoints before mounting any browser resources', () => {
  expect(() => { Provider.apply(new Context(), Provider.Config({ mode: 'attach', endpoint: 'http://localhost:bad/path' })) }).toThrow('browser endpoint')
  expect(mountSessionMcp).not.toHaveBeenCalled()
})

it('rejects origin entries that would split the upstream origin list', () => {
  expect(() => Provider.Config({ mode: 'launch', allowedOrigins: ['https://a.example;https://b.example'] })).toThrow()
})

it('withholds denied tools from tools/list and refuses calls to them without forwarding', async () => {
  const filter = fileURLToPath(new URL('../tool-filter.mjs', import.meta.url))
  const server = fileURLToPath(new URL('./fake-mcp.mjs', import.meta.url))
  const child = spawn(process.execPath, [filter, 'browser_evaluate', server], { stdio: ['pipe', 'pipe', 'inherit'] })
  const replies = new Map<number, unknown>()
  const lines = createInterface({ input: child.stdout })
  const waitFor = (id: number) => new Promise<unknown>((resolve) => {
    const check = (): void => { if (replies.has(id)) resolve(replies.get(id)) }
    lines.on('line', (line) => { const message = JSON.parse(line) as { id: number }; replies.set(message.id, message); check() })
    check()
  })
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`)
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_evaluate', arguments: {} } })}\n`)
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browser_navigate', arguments: {} } })}\n`)
  expect(await waitFor(1)).toMatchObject({ result: { tools: [{ name: 'browser_navigate' }] } })
  expect(await waitFor(2)).toMatchObject({ error: { code: -32601, message: expect.stringContaining('browser_evaluate is disabled') } })
  expect(await waitFor(3)).toMatchObject({ result: { content: [{ text: 'called browser_navigate' }] } })
  child.stdin.end()
  await new Promise(resolve => child.on('exit', resolve))
})
