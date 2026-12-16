/** Per-turn step budget: a capped child reports partial results instead of failing. */

import { mountWorkingDirectoryFixture } from './working-directory-fixture.ts'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import SubagentRuntime, { stepBudgetNotice } from '@deepseek-ai/dsh-subagent'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountLocalActivations, startTestActivation } from './local-activation.ts'

type Script = ConstructorParameters<typeof MockAdapter>[0]

async function setup(script: Script, config: { maxSteps?: number } = {}) {
  const ctx = new Context()
  const adapter = new MockAdapter(script)
  await mountAgentLoopTestDependencies(ctx, { tools: { mode: 'native' } })
  await mountLocalActivations(ctx)
  await ctx.plugin(AgentLoop, {})
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(SubagentRuntime, config)
  ctx.subagents.registerProvider({
    name: 'spawn',
    capabilities: { agentOptions: true, agentPreset: false, outputSchema: true, depthLimit: true },
    inheritsParentContext: false,
    continuable: true,
  })
  ctx.llm.registerAdapter(['mock'], adapter)
  let probeRuns = 0
  ctx.tools.register(defineContentToolFixture({
    name: 'probe',
    description: 'probe',
    parameters: {},
    execute(): Promise<ContentBlock[]> {
      probeRuns += 1
      return Promise.resolve([{ type: 'text', text: 'probed' }])
    },
  }))
  const parent = await ctx.agentLoop.create(brandString<SessionId>('parent'), { provider: 'mock', model: 'mock' })
  return { ctx, parent, adapter, probeRuns: () => probeRuns }
}

function start(ctx: Context, parent: Awaited<ReturnType<typeof setup>>['parent']) {
  return startTestActivation(ctx, 'spawn', { label: 'work', prompt: [{ type: 'text', text: 'work' }], parent })
}

describe('subagent step budget', () => {
  it('tells the capped child to report, denies its further tools, and delivers the report as a completed result', async () => {
    const { ctx, parent, adapter, probeRuns } = await setup([
      toolCallResponse('a', 'probe', {}),
      toolCallResponse('b', 'probe', {}),
      textResponse('Done: probed once. Remaining: probe again. Findings: probed.'),
    ], { maxSteps: 2 })
    const run = await start(ctx, parent)
    try {
      await expect(run.result).resolves.toMatchObject({
        stopReason: 'completed',
        output: [{ type: 'text', text: 'Done: probed once. Remaining: probe again. Findings: probed.' }],
      })
      expect(probeRuns()).toBe(1)
      expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain('Step budget reached')
      expect(JSON.stringify(adapter.requests[1]?.messages)).toContain(JSON.stringify(stepBudgetNotice(2)).slice(1, -1))
      const events = run.localAgent.session.snapshotEvents()
      const denied = events.find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'b')
      expect(denied?.type === 'tool/result' && denied.data.message.isError).toBe(true)
    } finally {
      await run.dispose()
    }
  })

  it('ends a child that keeps calling tools after its report step', async () => {
    const { ctx, parent, adapter } = await setup([
      toolCallResponse('a', 'probe', {}),
      toolCallResponse('b', 'probe', {}),
      toolCallResponse('c', 'probe', {}),
    ], { maxSteps: 1 })
    const run = await start(ctx, parent)
    try {
      await expect(run.result).resolves.toMatchObject({ stopReason: 'refusal' })
      expect(adapter.requests).toHaveLength(2)
    } finally {
      await run.dispose()
    }
  })

  it('leaves children unbounded when the budget is 0', async () => {
    const { ctx, parent, probeRuns } = await setup([
      toolCallResponse('a', 'probe', {}),
      toolCallResponse('b', 'probe', {}),
      textResponse('finished'),
    ], { maxSteps: 0 })
    const run = await start(ctx, parent)
    try {
      await expect(run.result).resolves.toMatchObject({ stopReason: 'completed', output: [{ type: 'text', text: 'finished' }] })
      expect(probeRuns()).toBe(2)
    } finally {
      await run.dispose()
    }
  })

  it('rejects an invalid budget at load', async () => {
    const ctx = new Context()
    try {
      await mountWorkingDirectoryFixture(ctx)
      await ctx.plugin(PersistedSessionDataService)
      if (ctx.get('sessionProjections') === undefined) await ctx.plugin(SessionProjectionRegistry)
      await expect(ctx.plugin(SubagentRuntime, { maxSteps: -1 })).rejects.toThrow()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
