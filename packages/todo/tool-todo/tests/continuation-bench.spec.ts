/** Paired controller benchmark. A fixture records the effects independently of the model's task list. */
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as ToolTodo from '@deepseek-ai/dsh-tool-todo'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

const scripts = {
  uninterrupted: ['plan', 'save', 'verify', 'close', 'done'],
  early: ['plan', 'done', 'save', 'verify', 'close', 'done'],
  partial: ['plan', 'done', 'save', 'progress', 'done', 'verify', 'close', 'done'],
  omitted: ['save', 'omit', 'done', 'verify', 'close', 'done'],
  unplanned: ['done', 'save', 'verify', 'done'],
  falseClosure: ['plan', 'close', 'done', 'save', 'verify', 'done'],
  stalled: ['plan', 'stuck', 'stuck', 'stuck', 'stuck', 'stuck'],
} as const

type Trace = keyof typeof scripts
type Action = typeof scripts[Trace][number]

function response(action: Action, index: number) {
  const id = 'call-' + index
  if (action === 'done') return textResponse('Done.')
  if (action === 'stuck') return textResponse('Cannot proceed.')
  if (action === 'save' || action === 'verify') return toolCallResponse(id, action, {})
  const todos = [{ content: 'Save Ada', status: action === 'plan' ? 'in_progress' : 'completed' }]
  if (action !== 'omit') todos.push({ content: 'Read Ada back', status: action === 'close' ? 'completed' : 'pending' })
  return toolCallResponse(id, 'todo_write', { todos })
}

async function run(trace: Trace, continueUntilDone: boolean) {
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, {})
    await ctx.plugin(ToolTodo, { allowParallelInProgress: true, continueUntilDone })
    let value = ''
    const effects: string[] = []
    for (const name of ['save', 'verify']) {
      ctx.tools.register(defineContentToolFixture({
        name, description: name === 'save' ? 'Store Ada' : 'Read the stored value', parameters: {},
        execute: async () => {
          if (name === 'save') value = 'Ada'
          effects.push(name + '=' + value)
          return [{ type: 'text', text: value }]
        },
      }))
    }
    const adapter = new MockAdapter(scripts[trace].map(response))
    ctx.llm.registerAdapter(['mock'], adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('bench-' + trace), { provider: 'mock', model: 'mock' })
    const turns = []
    for (let prompt = 0; prompt <= 2; prompt++) {
      const text = prompt === 0 ? 'Save Ada and read it back.' : 'Continue the unfinished work.'
      agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
      await agent.whenIdle()
      const session = agent.session.snapshotEvents()
      const reason = session.findLast(event => event.type === 'turn/end')?.data.reason.kind
      expect(session.filter(event => event.type === 'turn/end')).toHaveLength(prompt + 1)
      const success = effects.join(',') === 'save=Ada,verify=Ada'
      const calls = adapter.requests.length
      turns.push({ prompt, calls, reason, effects: [...effects], success, falseCompletion: reason === 'completed' && !success })
      if (success || reason !== 'completed' || trace === 'stalled') break
    }
    return { trace, continueUntilDone, turns }
  } finally {
    await ctx.fiber.dispose()
  }
}

it('measures the actual completion and prompt cost of paired scripted runs', async () => {
  const runs = []
  for (const trace of Object.keys(scripts) as Trace[]) {
    for (const enabled of [false, true]) runs.push(await run(trace, enabled))
  }
  const file = new URL('../../../../research/evidence/continuation.json', import.meta.url)
  const data = { scripts, runs }
  if (process.env.EVENDEEPER_RECORD_CONTINUATION === '1') writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  expect(data).toEqual(JSON.parse(readFileSync(file, 'utf8')))
}, 30_000)
