import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as ToolTodo from '@deepseek-ai/dsh-tool-todo'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

/**
 * Full-loop integration: a scripted mock model drives the REAL todo_write tool
 * through the agent loop, exercising the same execution paths a live model would — the
 * tool/call + tool/result session events AND the todo/write event the tool
 * appends. Only the model is mocked; the tool and the session log are real.
 */
async function harness(adapter: MockAdapter, continueUntilDone = false): Promise<Context> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, {})
  await ctx.plugin(ToolTodo, { allowParallelInProgress: true, continueUntilDone })
  ctx.llm.registerAdapter(['mock'], adapter)
  return ctx
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolve()
      }
    })
  })
}

function findEvent<T extends SessionEvent['type']>(
  log: readonly SessionEvent[],
  type: T,
  position: 'first' | 'last' = 'first',
): Extract<SessionEvent, { type: T }> {
  const found = position === 'first'
    ? log.find(event => event.type === type)
    : log.findLast(event => event.type === type)
  if (!found) throw new Error(`no ${type} event in the session log`)
  return found as Extract<SessionEvent, { type: T }>
}

describe('todo_write tool through the agent loop', () => {
  it('model calls todo_write: a tool/call, a non-error tool/result, and a todo/write snapshot land', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('call-1', 'todo_write', {
        todos: [
          { content: 'read the code', status: 'in_progress' },
          { content: 'write the fix', status: 'pending' },
        ],
      }, 'Planning the work.'),
      textResponse('Plan recorded.'),
    ])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('it-todo'), { provider: 'mock', model: 'mock' })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'plan a two-step task' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    const log = agent.session.snapshotEvents()
    expect(findEvent(log, 'tool/call').data.name).toBe('todo_write')
    expect(findEvent(log, 'tool/result').data.message.isError).toBe(false)

    const todoEvent = findEvent(log, 'todo/write')
    expect(todoEvent.data.todos).toEqual([
      { content: 'read the code', status: 'in_progress' },
      { content: 'write the fix', status: 'pending' },
    ])
  })

  it('a second todo_write replaces the list (last-write-wins on the log)', async () => {
    const adapter = new MockAdapter([
      toolCallResponse('call-1', 'todo_write', { todos: [{ content: 'step one', status: 'in_progress' }] }),
      toolCallResponse('call-2', 'todo_write', {
        todos: [
          { content: 'step one', status: 'completed' },
          { content: 'step two', status: 'in_progress' },
        ],
      }),
      textResponse('Done planning.'),
    ])
    const ctx = await harness(adapter)
    const agent = await ctx.agentLoop.create(brandString<SessionId>('it-todo-2'), { provider: 'mock', model: 'mock' })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'plan then update' }], source: { kind: 'user' } }))
    await waitForIdle(ctx, agent)

    const todoEvents = agent.session.snapshotEvents().filter(e => e.type === 'todo/write')
    expect(todoEvents).toHaveLength(2)
    expect(findEvent(agent.session.snapshotEvents(), 'todo/write', 'last').data.todos).toEqual([
      { content: 'step one', status: 'completed' },
      { content: 'step two', status: 'in_progress' },
    ])
  })
})

it('continues after a premature answer and stops once all tasks close', async () => {
  const adapter = new MockAdapter([
    toolCallResponse('c1', 'todo_write', { todos: [{ content: 'verify save', status: 'pending' }] }),
    textResponse('Done too early'),
    toolCallResponse('c2', 'todo_write', { todos: [{ content: 'verify save', status: 'completed' }] }),
    textResponse('Verified'),
  ])
  const ctx = await harness(adapter, true)
  const agent = await ctx.agentLoop.create(brandString<SessionId>('resume'), { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'fix save' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  expect(adapter.requests).toHaveLength(4)
  expect(JSON.stringify(adapter.requests[2]?.messages)).toContain('Open tasks')
  expect(findEvent(agent.session.snapshotEvents(), 'turn/end').data.reason.kind).toBe('completed')
})

it('blocks rather than claiming success when the model repeatedly stops without progress', async () => {
  const adapter = new MockAdapter([
    toolCallResponse('c1', 'todo_write', { todos: [{ content: 'verify save', status: 'pending' }] }),
    ...Array.from({ length: 5 }, () => textResponse('Cannot proceed')),
  ])
  const ctx = await harness(adapter, true)
  const agent = await ctx.agentLoop.create(brandString<SessionId>('blocked'), { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'fix save' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  expect(findEvent(agent.session.snapshotEvents(), 'turn/end').data.reason.kind).toBe('blocked')
})

it('keeps an unfinished list across turns without steering an unrelated next request back to it', async () => {
  const adapter = new MockAdapter([
    toolCallResponse('c1', 'todo_write', { todos: [{ content: 'verify save', status: 'pending' }] }),
    ...Array.from({ length: 5 }, () => textResponse('Cannot proceed')),
    textResponse('The config lives in cordis.yml'),
  ])
  const ctx = await harness(adapter, true)
  const agent = await ctx.agentLoop.create(brandString<SessionId>('carry-over'), { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'fix save' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  const firstTurnRequests = adapter.requests.length
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'where is the config?' }], source: { kind: 'user' } }))
  await waitForIdle(ctx, agent)
  expect(adapter.requests).toHaveLength(firstTurnRequests + 1)
  expect(findEvent(agent.session.snapshotEvents(), 'turn/end', 'last').data.reason.kind).toBe('completed')
  expect(ctx.sessionProjections.getProjections(agent.session)?.values.todos)
    .toEqual([{ content: 'verify save', status: 'pending' }])
})
