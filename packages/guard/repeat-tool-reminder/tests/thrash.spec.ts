import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult, ToolExecutionSuccess } from '@deepseek-ai/dsh-tools'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as RepeatToolGuard from '@deepseek-ai/dsh-repeat-tool-reminder'
import type { Config } from '@deepseek-ai/dsh-repeat-tool-reminder'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { ThrashDetector, failureSignature } from '../src/thrash.ts'

/** Successful result carrying a canonical value. */
function ok(value: ToolExecutionSuccess['value'], text = 'ok'): ToolExecutionResult {
  return { isError: false, value, content: [{ type: 'text', text }] }
}

/** A failed result with the given output text. */
function failed(text: string): ToolExecutionResult {
  return { isError: true, error: { message: text }, content: [{ type: 'text', text }] }
}

const edit = (path: string, before: string, after: string) => ok({ path, before, after })
const bashExit = (exitCode: number, text: string) => ok({ kind: 'foreground', exitCode }, text)

describe('ThrashDetector on synthetic step histories', () => {
  const thresholds = { revertRepeats: 2, failureRepeats: 3 }

  it('reports a file returning to an earlier content state at revertRepeats', () => {
    const detector = new ThrashDetector(thresholds)
    expect(detector.observe('edit', '{}', edit('/a.ts', 'v0', 'v1'))).toBeUndefined()
    // One return to the original (add then remove a debug line) is not reported.
    expect(detector.observe('edit', '{}', edit('/a.ts', 'v1', 'v0'))).toBeUndefined()
    expect(detector.observe('edit', '{}', edit('/a.ts', 'v0', 'v2'))).toBeUndefined()
    expect(detector.observe('edit', '{}', edit('/a.ts', 'v2', 'v1'))).toEqual({ kind: 'revert', path: '/a.ts', count: 2 })
    expect(detector.observe('edit', '{}', edit('/a.ts', 'v1', 'v0'))).toBeUndefined()
  })

  it('tracks files independently', () => {
    const detector = new ThrashDetector({ revertRepeats: 1, failureRepeats: 3 })
    expect(detector.observe('edit', '{}', edit('/a.ts', 'x', 'y'))).toBeUndefined()
    expect(detector.observe('edit', '{}', edit('/b.ts', 'y', 'x'))).toBeUndefined()
    expect(detector.observe('write', '{}', ok({ path: '/a.ts', before: null, after: 'x' }))).toEqual({ kind: 'revert', path: '/a.ts', count: 1 })
  })

  it('reports the same failure after failureRepeats consecutive edit attempts', () => {
    const detector = new ThrashDetector(thresholds)
    const test = '{"command":"pnpm test"}'
    const failure = (ms: number) => bashExit(1, `FAIL src/a.spec.ts\nAssertionError: expected 1 to be 2\nDuration ${ms}ms`)
    expect(detector.observe('bash', test, failure(10))).toBeUndefined()
    for (const [index, after] of ['v1', 'v2'].entries()) {
      expect(detector.observe('edit', '{}', edit('/a.ts', `v${index}`, after))).toBeUndefined()
      expect(detector.observe('bash', test, failure(20 + index))).toBeUndefined()
    }
    expect(detector.observe('edit', '{}', edit('/a.ts', 'v2', 'v3'))).toBeUndefined()
    const finding = detector.observe('bash', test, failure(99))
    expect(finding).toMatchObject({ kind: 'failure', toolName: 'bash', count: 3 })
    expect(finding?.kind === 'failure' && finding.signature).toContain('AssertionError: expected # to be #')
  })

  it('does not count reruns without an edit, and resets on a different failure or a passing run', () => {
    const detector = new ThrashDetector({ revertRepeats: 2, failureRepeats: 2 })
    const test = '{"command":"tsc"}'
    const errorA = bashExit(2, 'src/a.ts(3,1): error TS2322: Type string is not assignable')
    const errorB = bashExit(2, 'src/a.ts(9,1): error TS2554: Expected 1 arguments')
    detector.observe('bash', test, errorA)
    detector.observe('bash', test, errorA)
    detector.observe('edit', '{}', edit('/a.ts', 'a', 'b'))
    expect(detector.observe('bash', test, errorA)).toBeUndefined()
    detector.observe('edit', '{}', edit('/a.ts', 'b', 'c'))
    expect(detector.observe('bash', test, errorB)).toBeUndefined()
    detector.observe('edit', '{}', edit('/a.ts', 'c', 'd'))
    expect(detector.observe('bash', test, errorB)).toBeUndefined()
    detector.observe('bash', test, bashExit(0, 'clean'))
    detector.observe('edit', '{}', edit('/a.ts', 'd', 'e'))
    expect(detector.observe('bash', test, errorB)).toBeUndefined()
  })

  it('treats failed tool results as failures', () => {
    const detector = new ThrashDetector({ revertRepeats: 2, failureRepeats: 1 })
    detector.observe('run_tests', '{}', failed('Error: boom'))
    detector.observe('edit', '{}', edit('/a.ts', 'a', 'b'))
    expect(detector.observe('run_tests', '{}', failed('Error: boom'))).toMatchObject({ kind: 'failure', count: 1 })
  })

  it('normalizes digits and falls back to the last lines without failure words', () => {
    expect(failureSignature('took 12ms\nerror at line 40')).toBe('error at line #')
    expect(failureSignature('a\nb\nc\nd\ne\nf 7')).toBe('b\nc\nd\ne\nf #')
  })
})

async function harness(config: Config): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, {})
  await ctx.plugin(RepeatToolGuard, config)
  ctx.tools.register(defineContentToolFixture({ name: 'probe', description: 'p', parameters: {}, async execute() { return [{ type: 'text', text: 'ok' }] } }))
  ctx.tools.register(defineTool({
    name: 'edit',
    description: 'e',
    parameters: { after: { type: 'string', required: true } },
    output: { schema: { type: 'json' }, render: () => [{ type: 'text', text: 'edited' }] },
    async execute(args: { after: string }) { return { path: '/a.ts', before: 'v0', after: args.after } },
  }))
  return ctx
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => { const d = ctx.on('agent/status', ({ agent: s, status: st }) => { if (s === agent && st === 'idle') { d(); resolve() } }) })
}

async function run(ctx: Context, adapter: MockAdapter): Promise<Agent> {
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(brandString<SessionId>('a1'), { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  return agent
}

function reminders(agent: Agent): { text: string; summary: unknown }[] {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'repeat-tool-reminder')
    .map(e => ({
      text: e.data.content.map(block => block.type === 'text' ? block.text : '').join('|'),
      summary: (e.data.source as { summary?: unknown }).summary,
    }))
}

function toolResults(agent: Agent): SessionEvent<'tool/result'>[] {
  return agent.session.snapshotEvents().filter((e): e is SessionEvent<'tool/result'> => e.type === 'tool/result')
}

describe('thrash reminders and escalation through the agent loop', () => {
  it('leaves thrash detection off by default', async () => {
    const ctx = await harness({})
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const agent = await run(ctx, new MockAdapter([
      toolCallResponse('c1', 'edit', { after: 'v1' }),
      toolCallResponse('c2', 'edit', { after: 'v0' }),
      toolCallResponse('c3', 'edit', { after: 'v1' }),
      textResponse('done'),
    ]))
    expect(reminders(agent)).toEqual([])
  })

  it('reminds the model to diagnose before editing when a file keeps reverting', async () => {
    const ctx = await harness({ thrash: { enabled: true } })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const agent = await run(ctx, new MockAdapter([
      toolCallResponse('c1', 'edit', { after: 'v1' }),
      toolCallResponse('c2', 'edit', { after: 'v0' }),
      toolCallResponse('c3', 'edit', { after: 'v1' }),
      textResponse('done'),
    ]))
    const found = reminders(agent)
    expect(found).toHaveLength(1)
    expect(found[0]!.summary).toBe('revert loop × 2')
    expect(found[0]!.text).toContain('/a.ts has returned to an earlier content state 2 times')
    expect(found[0]!.text).toContain('read-only diagnostic pass')
  })

  it('escalates a loop that continues after a reminder and accepts the model\'s stuck report', async () => {
    const ctx = await harness({ thresholds: [2, 3], escalate: true })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const adapter = new MockAdapter([
      ...Array.from({ length: 3 }, (_, i) => toolCallResponse(`c${i}`, 'probe', {})),
      textResponse('I am stuck: probe keeps returning the same result.'),
    ])
    const agent = await run(ctx, adapter)
    const found = reminders(agent)
    expect(found.map(r => r.summary)).toEqual(['probe × 2', 'stuck'])
    expect(found[1]!.text).toContain('Do not call any tool')
    expect(adapter.requests).toHaveLength(4)
  })

  it('refuses tool calls after escalation and ends the turn when the model keeps calling', async () => {
    const ctx = await harness({ thresholds: [2, 3], escalate: true })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const adapter = new MockAdapter([
      ...Array.from({ length: 4 }, (_, i) => toolCallResponse(`c${i}`, 'probe', {})),
      textResponse('never requested'),
    ])
    const agent = await run(ctx, adapter)
    expect(adapter.requests).toHaveLength(4)
    const last = toolResults(agent).at(-1)!
    expect(last.data.message.isError).toBe(true)
    expect(last.data.error).toEqual({ name: 'ToolLoopStuckError', code: RepeatToolGuard.TOOL_LOOP_STUCK })
  })

  it('starts the next turn with tools available again', async () => {
    const ctx = await harness({ thresholds: [2, 3], escalate: true })
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const adapter = new MockAdapter([
      ...Array.from({ length: 4 }, (_, i) => toolCallResponse(`c${i}`, 'probe', {})),
      toolCallResponse('n1', 'probe', {}),
      textResponse('done'),
    ])
    const agent = await run(ctx, adapter)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'again' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)
    expect(toolResults(agent).at(-1)!.data.message.isError).toBe(false)
  })

  it('rejects invalid thrash thresholds at load', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, {})
    await expect(ctx.plugin(RepeatToolGuard, { thrash: { failureRepeats: 0 } })).rejects.toThrow(/thrash.failureRepeats/)
  })
})
