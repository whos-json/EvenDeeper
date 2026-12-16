import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult, ToolExecutionSuccess } from '@deepseek-ai/dsh-tools'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as RepeatToolGuard from '@deepseek-ai/dsh-repeat-tool-reminder'
import type { Config } from '@deepseek-ai/dsh-repeat-tool-reminder'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { MISSING_ARTIFACT_HINT, ProgressTracker } from '../src/progress.ts'

function ok(value: ToolExecutionSuccess['value'], text = 'ok'): ToolExecutionResult {
  return { isError: false, value, content: [{ type: 'text', text }] }
}
const shell = (exitCode: number, text = '') => ok({ exitCode }, text)
const edit = ok({ path: '/a.ts', before: 'a', after: 'b' })

describe('ProgressTracker', () => {
  it('refuses a verbatim retry of a failed command until a file changes', () => {
    const tracker = new ProgressTracker({ recovery: true, stallSteps: 0 })
    tracker.observe('bash', { command: 'npm  test' }, shell(1))
    expect(tracker.refuses('bash', { command: 'npm test ' })).toBe(true)
    expect(tracker.refuses('bash', { command: 'npm test -- a' })).toBe(false)
    expect(tracker.refuses('pwsh', { command: 'npm test' })).toBe(false)
    tracker.observe('edit', { file_path: '/a.ts', old_string: 'a', new_string: 'b' }, edit)
    expect(tracker.refuses('bash', { command: 'npm test' })).toBe(false)
  })

  it('allows the retry after a different command succeeds, and never refuses when recovery is off', () => {
    const tracker = new ProgressTracker({ recovery: true, stallSteps: 0 })
    tracker.observe('bash', { command: 'npm test' }, shell(1))
    tracker.observe('bash', { command: 'npm install' }, shell(0))
    expect(tracker.refuses('bash', { command: 'npm test' })).toBe(false)
    const off = new ProgressTracker({ recovery: false, stallSteps: 0 })
    off.observe('bash', { command: 'npm test' }, shell(1))
    expect(off.refuses('bash', { command: 'npm test' })).toBe(false)
  })

  it('hints once per distinct missing artifact and never on success', () => {
    const tracker = new ProgressTracker({ recovery: true, stallSteps: 0 })
    expect(tracker.observe('bash', { command: 'node a.js' }, shell(1, "Error: Cannot find module 'lodash'"))).toBe(MISSING_ARTIFACT_HINT)
    expect(tracker.observe('bash', { command: 'node b.js' }, shell(1, "Error: Cannot find module 'lodash'"))).toBeUndefined()
    expect(tracker.observe('bash', { command: 'foo' }, shell(127, 'bash: foo: command not found'))).toBe(MISSING_ARTIFACT_HINT)
    expect(tracker.observe('bash', { command: 'cat x' }, shell(0, 'ENOENT in a log line'))).toBeUndefined()
    expect(tracker.observe('bash', { command: 'npm test' }, shell(1, 'AssertionError: 1 !== 2'))).toBeUndefined()
  })

  it('reminds once after idle steps when an edit was attempted, and resets on an edit', () => {
    const tracker = new ProgressTracker({ recovery: false, stallSteps: 3 })
    tracker.observe('edit', { file_path: '/a.ts', old_string: 'x', new_string: 'y' }, { isError: true, error: { message: 'no match' }, content: [] })
    expect(tracker.step()).toBeUndefined()
    expect(tracker.step()).toBeUndefined()
    tracker.observe('edit', { file_path: '/a.ts', old_string: 'a', new_string: 'b' }, edit)
    expect(tracker.step()).toBeUndefined()
    expect(tracker.step()).toBeUndefined()
    expect(tracker.step()).toBeUndefined()
    expect(tracker.step()).toContain('explored for 3 steps')
    expect(tracker.step()).toBeUndefined()
  })

  it('counts a never-seen command as progress but not a repeated one', () => {
    const tracker = new ProgressTracker({ recovery: false, stallSteps: 2 })
    tracker.observe('todo_write', {}, ok({ counts: { pending: 1, inProgress: 0, completed: 0 } }))
    tracker.observe('bash', { command: 'ls' }, shell(0))
    expect(tracker.step()).toBeUndefined()
    tracker.observe('bash', { command: 'ls' }, shell(0))
    expect(tracker.step()).toBeUndefined()
    expect(tracker.step()).toContain('explored for 2 steps')
  })

  it('stays silent on question turns without open todos or edit attempts', () => {
    const tracker = new ProgressTracker({ recovery: false, stallSteps: 1 })
    tracker.observe('todo_write', {}, ok({ counts: { pending: 0, inProgress: 0, completed: 2 } }))
    for (let i = 0; i < 5; i++) expect(tracker.step()).toBeUndefined()
  })
})

async function harness(config: Config): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, {})
  await ctx.plugin(RepeatToolGuard, config)
  ctx.tools.register(defineTool({
    name: 'bash',
    description: 'b',
    parameters: { command: { type: 'string', required: true } },
    output: { schema: { type: 'json' }, render: () => [{ type: 'text', text: 'FAIL\n[exit code: 1]' }] },
    async execute() { return { exitCode: 1 } },
  }))
  ctx.tools.register(defineTool({
    name: 'read',
    description: 'r',
    parameters: { file_path: { type: 'string', required: true } },
    output: { schema: { type: 'json' }, render: () => [{ type: 'text', text: 'content' }] },
    async execute() { return { text: 'content' } },
  }))
  ctx.tools.register(defineTool({
    name: 'todo_write',
    description: 't',
    parameters: {},
    output: { schema: { type: 'json' }, render: () => [{ type: 'text', text: 'todos' }] },
    async execute() { return { counts: { pending: 2, inProgress: 0, completed: 0 } } },
  }))
  return ctx
}

async function run(ctx: Context, adapter: MockAdapter): Promise<Agent> {
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(brandString<SessionId>('p1'), { provider: 'mock', model: 'mock' })
  const idle = new Promise<void>((resolve) => {
    const d = ctx.on('agent/status', ({ agent: s, status }) => { if (s === agent && status === 'idle') { d(); resolve() } })
  })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'fix it' }], source: { kind: 'user' } }))
  await idle
  return agent
}

function guardNotices(agent: Agent): string[] {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'repeat-tool-reminder')
    .map(e => e.data.content.map(block => block.type === 'text' ? block.text : '').join(''))
}

function toolResults(agent: Agent): SessionEvent<'tool/result'>[] {
  return agent.session.snapshotEvents().filter((e): e is SessionEvent<'tool/result'> => e.type === 'tool/result')
}

describe('recovery and stall through the agent loop', () => {
  it('refuses the exact failed command when recovery is enabled', async () => {
    const ctx = await harness({ thresholds: [5], recovery: { enabled: true } })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const agent = await run(ctx, new MockAdapter([
      toolCallResponse('c1', 'bash', { command: 'npm test' }),
      toolCallResponse('c2', 'bash', { command: 'npm test' }),
      textResponse('done'),
    ]))
    const [first, second] = toolResults(agent)
    expect(first!.data.message.isError).toBeFalsy()
    expect(second!.data.message.isError).toBe(true)
    expect(second!.data.error).toMatchObject({ code: RepeatToolGuard.TOOL_REPEAT_FAILED })
  })

  it('leaves recovery and stall off by default', async () => {
    const ctx = await harness({ thresholds: [5] })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const agent = await run(ctx, new MockAdapter([
      toolCallResponse('t', 'todo_write', {}),
      toolCallResponse('c1', 'bash', { command: 'npm test' }),
      toolCallResponse('c2', 'bash', { command: 'npm test' }),
      ...Array.from({ length: 4 }, (_, i) => toolCallResponse(`r${i}`, 'read', { file_path: `/f${i}` })),
      textResponse('done'),
    ]))
    expect(toolResults(agent).every(result => result.data.message.isError !== true)).toBe(true)
    expect(guardNotices(agent)).toEqual([])
  })

  it('injects one stall reminder after idle steps with open todos', async () => {
    const ctx = await harness({ thresholds: [5], stall: { enabled: true, steps: 3 } })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const agent = await run(ctx, new MockAdapter([
      toolCallResponse('t', 'todo_write', {}),
      ...Array.from({ length: 7 }, (_, i) => toolCallResponse(`r${i}`, 'read', { file_path: `/f${i}` })),
      textResponse('done'),
    ]))
    const notices = guardNotices(agent)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain("You've explored for 3 steps without changing anything")
  })

  it('rejects an invalid stall step count at load', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, {})
    await expect(ctx.plugin(RepeatToolGuard, { stall: { steps: 0 } })).rejects.toThrow(/stall.steps/)
  })
})
