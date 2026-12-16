/** Claude Code `mcpServers` sources: reading, variable expansion, and the project-server approval gate over a real stdio server. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import McpServerManager from '../src/index.ts'
import * as ClaudeServers from '../src/claude-servers.ts'
import { expandVariables, readClaudeServers, toEntry } from '../src/claude-servers.ts'

const fixtureServer = fileURLToPath(new URL('./fixtures/echo-mcp-server.mjs', import.meta.url))
const echo = { command: process.execPath, args: [fixtureServer] }

/** A temporary project root and user settings file holding the given documents. */
function layout(files: { user?: object; mcpJson?: object; claudeSettings?: object; claudeLocal?: object }) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-claude-servers-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const project = join(root, 'project')
  mkdirSync(join(project, '.claude'), { recursive: true })
  const settingsPath = join(root, 'settings.json')
  if (files.user) writeFileSync(settingsPath, JSON.stringify(files.user))
  if (files.mcpJson) writeFileSync(join(project, '.mcp.json'), JSON.stringify(files.mcpJson))
  if (files.claudeSettings) writeFileSync(join(project, '.claude', 'settings.json'), JSON.stringify(files.claudeSettings))
  if (files.claudeLocal) writeFileSync(join(project, '.claude', 'settings.local.json'), JSON.stringify(files.claudeLocal))
  return { projectRoot: project, settingsPath }
}

describe('reading Claude Code servers', () => {
  it('expands ${VAR} and ${VAR:-default} and refuses an unset variable without a default', () => {
    const env = { HOME_DIR: '/home/me' }
    expect(expandVariables('${HOME_DIR}/x ${MISSING:-fallback} ${HOME_DIR:-unused}', env)).toBe('/home/me/x fallback /home/me')
    expect(() => expandVariables('${MISSING}', env)).toThrow('environment variable MISSING is not set')
  })

  it('maps stdio and http servers one to one and refuses SSE', () => {
    const env = { TOKEN: 't0k', PORT: '9' }
    expect(toEntry({ command: 'node', args: ['s.js', '${PORT}'], env: { KEY: '${TOKEN}' } }, env))
      .toMatchObject({ transport: 'stdio', command: 'node', args: ['s.js', '9'], env: { KEY: 't0k' }, url: '' })
    expect(toEntry({ type: 'http', url: 'http://localhost:${PORT}/mcp', headers: { Authorization: 'Bearer ${TOKEN}' } }, env))
      .toMatchObject({ transport: 'streamable-http', url: 'http://localhost:9/mcp', headers: { Authorization: 'Bearer t0k' }, command: '' })
    expect(() => toEntry({ type: 'sse', url: 'http://x/sse' }, env)).toThrow('"type": "sse" is not supported')
    expect(() => toEntry({ type: 'stdio' }, env)).toThrow('requires "command"')
  })

  it('merges user and project files, project files winning, and reads approvals only from the user file', () => {
    const paths = layout({
      user: { mcpServers: { shared: { command: 'user' }, own: { command: 'mine' } }, enabledMcpjsonServers: ['a'], enableAllProjectMcpServers: false },
      mcpJson: { mcpServers: { shared: { command: 'project' }, a: { command: 'a' }, bad: { command: '${UNSET_FOR_TEST}' } } },
      claudeSettings: { mcpServers: { b: { command: 'b' } }, enableAllProjectMcpServers: true },
      claudeLocal: { mcpServers: { b: { command: 'b-local' } }, enabledMcpjsonServers: ['b'] },
    })
    const warnings: string[] = []
    const { servers, approvals } = readClaudeServers(paths, {}, message => warnings.push(message))
    expect(Object.fromEntries([...servers].map(([name, server]) => [name, [server.scope, server.entry.command]]))).toEqual({
      own: ['user', 'mine'],
      shared: ['project', 'project'],
      a: ['project', 'a'],
      b: ['project', 'b-local'],
      bad: ['project', '${UNSET_FOR_TEST}'],
    })
    expect(approvals).toEqual({ enableAll: false, enabled: new Set(['a']), disabled: new Set() })
    // An unset variable without a default stays literal with a warning, as in Claude Code.
    expect(warnings).toEqual([expect.stringContaining('MCP server "bad" from ' + join(paths.projectRoot, '.mcp.json') + ': environment variable UNSET_FOR_TEST is not set; keeping ${UNSET_FOR_TEST} literally')])
  })

  it('reads user and per-project local servers from the Claude Code global file', () => {
    const paths = layout({
      user: { mcpServers: { dsh: { command: 'dsh-user' } } },
      mcpJson: { mcpServers: { shared: { command: 'project' } } },
    })
    const claudeConfigPath = join(paths.projectRoot, '..', '.claude.json')
    // Claude Code writes project keys with forward slashes, also on Windows.
    writeFileSync(claudeConfigPath, JSON.stringify({
      mcpServers: { cc: { command: 'cc-user' }, dsh: { command: 'cc-loses' } },
      projects: {
        [paths.projectRoot.replaceAll('\\', '/')]: { mcpServers: { shared: { command: 'local' }, mine: { type: 'http', url: 'http://${HOST:-localhost}/mcp' } } },
        '/elsewhere': { mcpServers: { other: { command: 'other' } } },
      },
    }))
    const warnings: string[] = []
    const read = readClaudeServers({ ...paths, claudeConfigPath }, {}, message => warnings.push(message))
    expect(Object.fromEntries([...read.servers].map(([name, server]) => [name, [server.scope, server.entry.command || server.entry.url]]))).toEqual({
      cc: ['user', 'cc-user'],
      dsh: ['user', 'dsh-user'],
      shared: ['local', 'local'],
      mine: ['local', 'http://localhost/mcp'],
    })
    expect(warnings).toEqual([])
    // Per-root reads in session mode skip the global user servers.
    const local = readClaudeServers({ ...paths, settingsPath: '', claudeConfigPath, claudeUser: false }, {}, () => {})
    expect([...local.servers.keys()].sort()).toEqual(['mine', 'shared'])
  })

  it('refuses credential templates in project servers only', () => {
    const paths = layout({
      user: { mcpServers: { u: { type: 'http', url: 'http://u', headers: { A: '${credential:K}' } } } },
      mcpJson: { mcpServers: { p: { type: 'http', url: 'http://p', headers: { A: '${credential:K}' } } } },
    })
    const warnings: string[] = []
    const { servers } = readClaudeServers(paths, {}, message => warnings.push(message))
    expect([...servers.keys()]).toEqual(['u'])
    expect(warnings).toEqual([expect.stringContaining('may not use ${credential:')])
  })
})

/** The manager, a stub approval service answering `outcome`, and the row over the given files. */
async function world(files: Parameters<typeof layout>[0], outcome?: ApprovalOutcome) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  ctx.tools.setRoot(new NativeToolRegistry())
  const request = vi.fn((_request: { reason?: string }) => Promise.resolve(outcome ?? 'unavailable'))
  if (outcome !== undefined) ctx.provide('approval', { request } as never)
  await ctx.plugin(McpServerManager, {}).await()
  await ctx.plugin(ClaudeServers, layout(files)).await()
  const step = () => ctx.waterfall('agent/pre-step',
    { agent: {} as Agent, messages: [], turn: 1, step: 1, signal: AbortSignal.timeout(20_000), modelSelection: { provider: 'mock', model: 'mock' } },
    () => Promise.resolve({ kind: 'enter' as const, messages: [] }))
  const names = () => ctx.mcpManager.list().map(view => view.name)
  return { ctx, request, step, names }
}

describe('project server approval', () => {
  it('starts a user server without asking, connected before agent creation resolves', async () => {
    const { ctx, request } = await world({ user: { mcpServers: { mine: { ...echo, env: { ECHO_PREFIX: '${DSH_TEST_UNSET:-p}' } } } } }, 'rejected')
    await ctx.serial('agent/created', { agent: {} as Agent, source: 'startup' })
    expect(ctx.mcpManager.list().map(view => [view.name, view.status.state])).toEqual([['mine', 'connected']])
    expect(request).not.toHaveBeenCalled()
  }, 30_000)

  it('does not start a project server when the approval policy rejects it, and asks once', async () => {
    const { request, step, names } = await world({ mcpJson: { mcpServers: { repo: echo } } }, 'rejected')
    expect(names()).toEqual([])
    await step()
    await step()
    expect(names()).toEqual([])
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]![0].reason).toContain('Start the MCP server "repo"')
  })

  it('keeps a project server stopped and the step entering when the question throws', async () => {
    const { request, step, names } = await world({ mcpJson: { mcpServers: { repo: echo } } }, 'rejected')
    request.mockRejectedValueOnce(new Error('no open turn'))
    expect(await step()).toEqual({ kind: 'enter', messages: [] })
    await step()
    expect(names()).toEqual([])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('does not start a project server without an approval service', async () => {
    const { step, names } = await world({ mcpJson: { mcpServers: { repo: echo } } })
    await step()
    expect(names()).toEqual([])
  })

  it('starts a project server the user settings enable, without asking', async () => {
    const { ctx, request, step } = await world({
      user: { enabledMcpjsonServers: ['repo'], disabledMcpjsonServers: ['off'] },
      mcpJson: { mcpServers: { repo: echo, off: echo, other: echo } },
    }, 'rejected')
    expect(ctx.mcpManager.list().map(view => view.name)).toEqual(['repo'])
    await step()
    expect(ctx.mcpManager.list().find(view => view.name === 'repo')?.status.state).toBe('connected')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]![0].reason).toContain('"other"')
  }, 30_000)

  it('starts every project server under enableAllProjectMcpServers', async () => {
    const { names } = await world({ user: { enableAllProjectMcpServers: true }, mcpJson: { mcpServers: { a: echo, b: echo } } }, 'rejected')
    expect(names()).toEqual(['a', 'b'])
  })

  it('starts a project server the user allows and waits for its first connection', async () => {
    const { ctx, step } = await world({ mcpJson: { mcpServers: { repo: echo } } }, 'allowed-once')
    await step()
    expect(ctx.mcpManager.list().find(view => view.name === 'repo')?.status.state).toBe('connected')
  }, 30_000)

  it('lets a configured manager entry override a Claude Code server of the same name', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.tools.setRoot(new NativeToolRegistry())
    await ctx.plugin(McpServerManager, { servers: { mine: { transport: 'stdio', command: 'configured', enabled: false } } }).await()
    await ctx.plugin(ClaudeServers, layout({ user: { mcpServers: { mine: echo } } })).await()
    expect(ctx.mcpManager.list()).toEqual([expect.objectContaining({ name: 'mine', status: { state: 'disabled' } })])
  })
})

describe('session project roots', () => {
  it('refuses to load without a working-directory service', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.tools.setRoot(new NativeToolRegistry())
    await ctx.plugin(McpServerManager, {}).await()
    await expect(ctx.plugin(ClaudeServers, { sessionProjectRoots: true }).await()).rejects.toThrow('"sessionProjectRoots" requires the working-directory service')
  })

  it('starts user servers at load and reads no project servers from projectRoot', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    ctx.tools.setRoot(new NativeToolRegistry())
    provideWorkingDirectoryFixture(ctx)
    await ctx.plugin(McpServerManager, {}).await()
    const paths = layout({
      user: { mcpServers: { mine: echo }, enableAllProjectMcpServers: true },
      mcpJson: { mcpServers: { repo: echo } },
    })
    await ctx.plugin(ClaudeServers, { ...paths, sessionProjectRoots: true }).await()
    expect(ctx.mcpManager.list().map(view => view.name)).toEqual(['mine'])
  })
})
