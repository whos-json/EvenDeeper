import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { provideWorkingDirectoryFixture, mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { LocalBashExecutor } from '@deepseek-ai/dsh-bash-local'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { brandString } from '@deepseek-ai/dsh-brand'
import * as HooksClaude from '@deepseek-ai/dsh-hooks-claude-code'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'

/**
 * Claude Code parity behaviors of the bridge: payload fields, Stop continuation
 * cap, non-blocking hook errors, `continue: false`, plain-stdout context, the
 * added events, and the Claude Code user settings layer. Hooks are Node scripts
 * invoked by forward-slash path so the same commands run under any bash.
 */

const dirs: string[] = []
const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function dir(): string { const d = mkdtempSync(join(tmpdir(), 'dsh-hc-parity-')); dirs.push(d); return d }
const slash = (path: string): string => path.replaceAll('\\', '/')
/** Write a Node hook script and return the command that runs it. */
function nodeHook(d: string, name: string, source: string): string {
  const path = join(d, name)
  writeFileSync(path, source)
  return `node "${slash(path)}"`
}
/** A hook that appends its stdin payload, one JSON line per run, to `log`. */
function captureHook(d: string, log: string, tail = ''): string {
  return nodeHook(d, `capture-${Math.random().toString(36).slice(2)}.js`, `let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{require('fs').appendFileSync(${JSON.stringify(log)},s.trim()+'\\n');${tail}})\n`)
}
function readLog(log: string): Record<string, unknown>[] {
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>) : []
}
function hooks(d: string, h: unknown): string {
  writeFileSync(join(d, 'hooks.json'), JSON.stringify({ hooks: h })); return join(d, 'hooks.json')
}

async function harness(config: HooksClaude.Config, adapter: MockAdapter, sessionRoot?: string, compression: 'none' | 'zstd' = 'none'): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  provideWorkingDirectoryFixture(ctx)
  await mountAgentLoopTestDependencies(ctx)
  if (sessionRoot !== undefined) await ctx.plugin(JsonlSessionPersistence, { root: sessionRoot, compression })
  await ctx.plugin(AgentLoop, {})
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(LocalBashExecutor, { timeoutMs: 20_000 })
  await ctx.plugin(HooksClaude, config)
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}
async function prompt(ctx: Context, id: string, text = 'go'): Promise<Agent> {
  const agent = await ctx.agentLoop.create(brandString<SessionId>(id), { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
  return agent
}
function events(agent: Agent): readonly SessionEvent[] { return agent.session.snapshotEvents() }
function echoTool(ctx: Context, onRun: () => void = () => {}): void {
  ctx.tools.register(defineContentToolFixture({ name: 'echo', description: 'e', parameters: {}, async execute() { onRun(); return [{ type: 'text', text: 'ok' }] } }))
}
async function waitFor(predicate: () => boolean, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor: condition not met before deadline')
    await new Promise(r => setTimeout(r, 20))
  }
}

describe('hooks-claude-code — Claude Code parity', () => {
  it('fills transcript_path with the JSONL log and permission_mode with the mode in force', async () => {
    const d = dir()
    const log = join(d, 'log.jsonl')
    const configPath = hooks(d, { PostToolUse: [{ hooks: [{ type: 'command', command: captureHook(d, log) }] }] })
    const ctx = await harness({ configPath }, new MockAdapter([toolCallResponse('c1', 'echo', {}), toolCallResponse('c2', 'echo', {}), textResponse('done')]), dir())
    echoTool(ctx)
    await prompt(ctx, 'transcript')
    const payloads = readLog(log)
    expect(payloads).toHaveLength(2)
    expect(payloads.every(p => p.permission_mode === 'default')).toBe(true)
    // The log exists once the Session's first events are durable; every payload names it when present.
    const paths = payloads.map(p => p.transcript_path).filter(p => p !== '')
    expect(paths.length).toBeGreaterThan(0)
    for (const path of paths) expect(String(path)).toMatch(/session(\.v\d+)?\.jsonl$/)
  }, 30_000)

  it('leaves transcript_path empty for a compressed log hook scripts cannot read', async () => {
    const d = dir()
    const log = join(d, 'log.jsonl')
    const configPath = hooks(d, { PostToolUse: [{ hooks: [{ type: 'command', command: captureHook(d, log) }] }] })
    const ctx = await harness({ configPath }, new MockAdapter([toolCallResponse('c1', 'echo', {}), toolCallResponse('c2', 'echo', {}), textResponse('done')]), dir(), 'zstd')
    echoTool(ctx)
    await prompt(ctx, 'transcript-zstd')
    expect(readLog(log).map(p => p.transcript_path)).toEqual(['', ''])
  }, 30_000)

  it('sets stop_hook_active after a forced continuation and caps consecutive continuations', async () => {
    const d = dir()
    const log = join(d, 'stop.jsonl')
    const configPath = hooks(d, { Stop: [{ hooks: [{ type: 'command', command: captureHook(d, log, "process.stderr.write('again');process.exitCode=2") }] }] })
    const adapter = new MockAdapter([textResponse('one'), textResponse('two'), textResponse('three'), textResponse('four')])
    const ctx = await harness({ configPath, maxStopContinuations: 2 }, adapter)
    const warn = vi.fn(); ctx.logger.warn = warn as never
    await prompt(ctx, 'stop-cap')
    // Two forced continuations, then the cap lets the third stop end the turn.
    expect(adapter.requests).toHaveLength(3)
    expect(readLog(log).map(p => p.stop_hook_active)).toEqual([false, true, true])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('maxStopContinuations'))
  }, 30_000)

  it('reports a failing or timed-out hook as a non-blocking error and runs the tool', async () => {
    const d = dir()
    const fail = nodeHook(d, 'fail.js', "process.stderr.write('boom');process.exit(1)\n")
    const slow = nodeHook(d, 'slow.js', 'setTimeout(()=>{},60000)\n')
    const configPath = hooks(d, { PreToolUse: [{ hooks: [{ type: 'command', command: fail }, { type: 'command', command: slow, timeout: 1 }] }] })
    const ctx = await harness({ configPath }, new MockAdapter([toolCallResponse('c1', 'echo', {}), textResponse('done')]))
    const warn = vi.fn(); ctx.logger.warn = warn as never
    let ran = false
    echoTool(ctx, () => { ran = true })
    await prompt(ctx, 'errors')
    expect(ran).toBe(true)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/PreToolUse hook .*fail\.js"+ exited with code 1 \(non-blocking error; continuing\): boom/))
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/PreToolUse hook .*slow\.js"+ timed out after 1s/))
  }, 30_000)

  it('honors continue:false on PreToolUse by denying the call and ending the turn', async () => {
    const d = dir()
    const stop = nodeHook(d, 'stop.js', 'console.log(JSON.stringify({continue:false,stopReason:"halt"}))\n')
    const configPath = hooks(d, { PreToolUse: [{ hooks: [{ type: 'command', command: stop }] }] })
    const adapter = new MockAdapter([toolCallResponse('c1', 'echo', {}), textResponse('done')])
    const ctx = await harness({ configPath }, adapter)
    let ran = false
    echoTool(ctx, () => { ran = true })
    const agent = await prompt(ctx, 'halt')
    expect(ran).toBe(false)
    expect(adapter.requests).toHaveLength(1)
    const turnEnd = events(agent).findLast(e => e.type === 'turn/end')
    expect(turnEnd?.type === 'turn/end' && turnEnd.data.reason).toEqual({ kind: 'aborted', reason: { kind: 'hook', reason: 'halt' } })
  }, 30_000)

  it('rejects the prompt when UserPromptSubmit returns continue:false', async () => {
    const d = dir()
    const stop = nodeHook(d, 'stop.js', 'console.log(JSON.stringify({continue:false,stopReason:"no"}))\n')
    const adapter = new MockAdapter([textResponse('never')])
    const ctx = await harness({ configPath: hooks(d, { UserPromptSubmit: [{ hooks: [{ type: 'command', command: stop }] }] }) }, adapter)
    await prompt(ctx, 'reject')
    expect(adapter.requests).toHaveLength(0)
  }, 30_000)

  it('uses plain stdout as context for UserPromptSubmit and surfaces systemMessage', async () => {
    const d = dir()
    const plain = nodeHook(d, 'plain.js', "console.log('the build is green')\n")
    const sys = nodeHook(d, 'sys.js', 'console.log(JSON.stringify({systemMessage:"heads up"}))\n')
    const adapter = new MockAdapter([textResponse('ok')])
    const ctx = await harness({ configPath: hooks(d, { UserPromptSubmit: [{ hooks: [{ type: 'command', command: plain }, { type: 'command', command: sys }] }] }) }, adapter)
    const warn = vi.fn(); ctx.logger.warn = warn as never
    await prompt(ctx, 'plain')
    expect(JSON.stringify(adapter.requests[0]!.messages)).toContain('the build is green')
    expect(JSON.stringify(adapter.requests[0]!.messages)).not.toContain('heads up')
    expect(warn).toHaveBeenCalledWith('hooks-claude-code: UserPromptSubmit hook: heads up')
  }, 30_000)

  it('runs an identical hook command once when several groups list it', async () => {
    const d = dir()
    const log = join(d, 'once.jsonl')
    const command = captureHook(d, log)
    const group = { hooks: [{ type: 'command', command }] }
    const ctx = await harness({ configPath: hooks(d, { UserPromptSubmit: [group, group] }) }, new MockAdapter([textResponse('ok')]))
    await prompt(ctx, 'once')
    expect(readLog(log).map(p => p.hook_event_name)).toEqual(['UserPromptSubmit'])
  }, 30_000)

  it('runs PostToolUseFailure instead of PostToolUse for an error result', async () => {
    const d = dir()
    const log = join(d, 'post.jsonl')
    const configPath = hooks(d, {
      PostToolUse: [{ hooks: [{ type: 'command', command: captureHook(d, log) }] }],
      PostToolUseFailure: [{ matcher: 'echo', hooks: [{ type: 'command', command: captureHook(d, log) }] }],
    })
    const ctx = await harness({ configPath }, new MockAdapter([toolCallResponse('c1', 'echo', {}), textResponse('done')]))
    ctx.tools.register(defineContentToolFixture({ name: 'echo', description: 'e', parameters: {}, async execute() { throw new Error('tool broke') } }))
    await prompt(ctx, 'failure')
    const payloads = readLog(log)
    expect(payloads).toHaveLength(1)
    expect(payloads[0]).toMatchObject({ hook_event_name: 'PostToolUseFailure', tool_name: 'echo', tool_use_id: 'c1' })
    expect(String(payloads[0]!.error)).toContain('tool broke')
  }, 30_000)

  it('runs SessionEnd when a top-level agent is disposed and Notification on an approval ask', async () => {
    const d = dir()
    const log = join(d, 'end.jsonl')
    const configPath = hooks(d, {
      SessionEnd: [{ hooks: [{ type: 'command', command: captureHook(d, log) }] }],
      Notification: [{ matcher: 'permission_prompt', hooks: [{ type: 'command', command: captureHook(d, log) }] }],
    })
    const ctx = await harness({ configPath }, new MockAdapter([textResponse('ok')]))
    const agent = await prompt(ctx, 'end')
    ctx.emit('session/event', agent.session, { type: 'approval/asked', seq: 0, time: 0, data: { id: 'a', toolName: 'bash' } } as unknown as SessionEvent)
    ctx.emit('agent/disposed', { agent })
    await waitFor(() => readLog(log).length === 2)
    const byEvent = Object.fromEntries(readLog(log).map(p => [p.hook_event_name, p]))
    expect(byEvent.SessionEnd).toMatchObject({ session_id: 'end', reason: 'other' })
    expect(byEvent.Notification).toMatchObject({ notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' })
  }, 30_000)

  it('runs hooks from the Claude Code user settings without a trustedProjects entry and warns on unsupported events', async () => {
    const d = dir()
    const claudeHome = join(d, 'claude-home')
    mkdirSync(claudeHome)
    const log = join(d, 'user.jsonl')
    writeFileSync(join(claudeHome, 'settings.json'), JSON.stringify({ hooks: {
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: captureHook(d, log) }] }],
      TeammateIdle: [{ hooks: [{ type: 'command', command: 'true' }] }],
    } }))
    const ctx = new Context()
    const warn = vi.fn(); ctx.logger.warn = warn as never
    contexts.push(ctx)
    provideWorkingDirectoryFixture(ctx)
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, {})
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(LocalBashExecutor, { timeoutMs: 20_000 })
    await ctx.plugin(HooksClaude, { configPath: join(d, 'missing.json'), claudeHome })
    ctx.llm.registerAdapter(['mock'], new MockAdapter([textResponse('ok')]))
    await prompt(ctx, 'user-layer')
    expect(readLog(log).map(p => p.hook_event_name)).toEqual(['UserPromptSubmit'])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('skipping hooks on unsupported event TeammateIdle'))
  }, 30_000)
})
