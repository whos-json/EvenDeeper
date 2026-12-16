/** Per-Session project servers over production Agents, the working-directory service, and real stdio servers. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import McpServerManager from '../src/index.ts'
import * as ClaudeServers from '../src/claude-servers.ts'

const fixtureServer = fileURLToPath(new URL('./fixtures/echo-mcp-server.mjs', import.meta.url))
const echo = { command: process.execPath, args: [fixtureServer] }

/** Two project folders, each a git root with its own `.mcp.json`, and a user settings file. */
function folders(mcp: { a: object; b: object }, user: object = {}) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-claude-sessions-')))
  onTestFinished(() => { rmSync(scratch, { recursive: true, force: true }) })
  const roots = { a: join(scratch, 'a'), b: join(scratch, 'b') }
  for (const [name, root] of Object.entries(roots)) {
    mkdirSync(join(root, '.git'), { recursive: true })
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, '.mcp.json'), JSON.stringify(mcp[name as 'a' | 'b']))
  }
  const settingsPath = join(scratch, 'settings.json')
  writeFileSync(settingsPath, JSON.stringify(user))
  return { roots, settingsPath }
}

async function world(paths: { settingsPath: string }, outcome?: ApprovalOutcome) {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true, systemPrompt: { includeRuntimeContext: false } })
  const request = vi.fn((_request: { reason?: string }) => Promise.resolve(outcome ?? 'unavailable'))
  if (outcome !== undefined) ctx.provide('approval', { request } as never)
  await ctx.plugin(McpServerManager, {}).await()
  await ctx.plugin(ClaudeServers, { settingsPath: paths.settingsPath, sessionProjectRoots: true }).await()
  await mountAgentLoopTestHarness(ctx)
  let sessions = 0
  const handles = new Map<Agent, () => Promise<void>>()
  const open = async (cwd: string): Promise<Agent> => {
    const handle = await ctx.agents.create({ sessionId: brandString<SessionId>(`session-${sessions++}`), meta: { cwd } })
    handles.set(handle.agent, () => handle.dispose())
    return handle.agent
  }
  const close = (agent: Agent): Promise<void> => handles.get(agent)!()
  const step = (agent: Agent) => ctx.waterfall('agent/pre-step',
    { agent, messages: [], turn: 1, step: 1, signal: AbortSignal.timeout(20_000), modelSelection: { provider: 'mock', model: 'mock' } },
    () => Promise.resolve({ kind: 'enter' as const, messages: [] }))
  const servers = () => ctx.mcpManager.list().map(view => [view.name, view.status.state])
  const tools = (agent: Agent) => ctx.tools.getAll(agent).map(tool => tool.name).filter(name => name.startsWith('mcp__')).sort()
  /** Wait until the Agent lists exactly `expected` MCP tools. */
  const toolsBecome = (agent: Agent, expected: string[]) =>
    vi.waitFor(() => { expect(tools(agent)).toEqual(expected) }, { timeout: 20_000 })
  return { ctx, request, open, close, step, servers, tools, toolsBecome }
}

describe('project servers per Session project root', () => {
  it('starts each folder\'s servers for its own Session only, and stops them with the last Session', async () => {
    const paths = folders({ a: { mcpServers: { alpha: echo } }, b: { mcpServers: { beta: echo } } }, { enableAllProjectMcpServers: true })
    const w = await world(paths)
    expect(w.servers()).toEqual([])

    const first = await w.open(paths.roots.a)
    expect(w.servers()).toEqual([['alpha', 'connected']])
    // A Session in a subfolder of the same git root shares the running server.
    const nested = await w.open(join(paths.roots.a, 'src'))
    const second = await w.open(paths.roots.b)
    expect(w.servers()).toEqual([['alpha', 'connected'], ['beta', 'connected']])
    await w.toolsBecome(first, ['mcp__alpha__echo'])
    await w.toolsBecome(nested, ['mcp__alpha__echo'])
    await w.toolsBecome(second, ['mcp__beta__echo'])

    await w.close(first)
    expect(w.servers().map(([name]) => name)).toEqual(['alpha', 'beta'])
    await w.close(nested)
    await vi.waitFor(() => { expect(w.servers()).toEqual([['beta', 'connected']]) })
  }, 60_000)

  it('moves a Session\'s servers when its folder changes', async () => {
    const paths = folders({ a: { mcpServers: { alpha: echo } }, b: { mcpServers: { beta: echo } } }, { enabledMcpjsonServers: ['alpha', 'beta'] })
    const w = await world(paths)
    const agent = await w.open(paths.roots.a)
    await w.toolsBecome(agent, ['mcp__alpha__echo'])

    await w.ctx.workingDirectory.set(agent, paths.roots.b)
    await w.step(agent)
    await vi.waitFor(() => { expect(w.servers()).toEqual([['beta', 'connected']]) })
    await w.toolsBecome(agent, ['mcp__beta__echo'])
  }, 60_000)

  it('reads approval keys only from user settings and asks once per folder', async () => {
    const paths = folders({
      a: { mcpServers: { alpha: echo }, enableAllProjectMcpServers: true, enabledMcpjsonServers: ['alpha'] },
      b: { mcpServers: { beta: echo } },
    }, { disabledMcpjsonServers: ['beta'] })
    const w = await world(paths, 'rejected')
    const first = await w.open(paths.roots.a)
    const second = await w.open(paths.roots.b)
    await w.step(first)
    await w.step(first)
    await w.step(second)
    expect(w.servers()).toEqual([])
    expect(w.request).toHaveBeenCalledTimes(1)
    expect(w.request.mock.calls[0]![0].reason).toContain('Start the MCP server "alpha"')
  }, 60_000)

  it('starts a server the user allows for that folder from the next step', async () => {
    const paths = folders({ a: { mcpServers: { alpha: echo } }, b: { mcpServers: { beta: echo } } })
    const w = await world(paths, 'allowed-once')
    const first = await w.open(paths.roots.a)
    const second = await w.open(paths.roots.b)
    await w.step(first)
    expect(w.servers()).toEqual([['alpha', 'connected']])
    await w.toolsBecome(first, ['mcp__alpha__echo'])
    expect(w.tools(second)).toEqual([])
  }, 60_000)

  it('gives a server name to one folder at a time', async () => {
    const paths = folders({ a: { mcpServers: { shared: echo } }, b: { mcpServers: { shared: { ...echo, env: { ECHO_PREFIX: 'b:' } } } } }, { enableAllProjectMcpServers: true })
    const w = await world(paths)
    const first = await w.open(paths.roots.a)
    const second = await w.open(paths.roots.b)
    await w.toolsBecome(first, ['mcp__shared__echo'])
    // The name belongs to folder a, so folder b's Session sees neither server.
    expect(w.tools(second)).toEqual([])

    await w.close(first)
    await w.step(second)
    await w.toolsBecome(second, ['mcp__shared__echo'])
    expect(w.servers()).toEqual([['shared', 'connected']])
    // The running server is folder b's, started in folder b.
    const result = await executeToolFixture(w.ctx, { callId: ToolCallId('echo'), name: 'mcp__shared__echo', arguments: { text: 'hi' }, signal: AbortSignal.timeout(20_000) })
    expect(result).toMatchObject({ isError: false, content: [{ type: 'text', text: 'b:hi' }] })
  }, 60_000)
})
