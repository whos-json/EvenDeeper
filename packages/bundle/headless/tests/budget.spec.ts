/** Root-agent run budgets: a budget stop ends the run with a partial report and a budget `final.reason`. */

import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { apply, type Config } from '../src/index.ts'
import { internals } from '../src/runner-internals.ts'

const originalInternals = { ...internals }
let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  Object.assign(internals, originalInternals)
})

const REPORT = 'Done: probed. Remaining: steps 3-5. Findings: none.'

/** Run the real runner over a real agent loop with a scripted model. */
async function run(script: ConstructorParameters<typeof MockAdapter>[0], config: Config) {
  const context = new Context()
  ctx = context
  await mountAgentLoopTestDependencies(context)
  await context.plugin(AgentLoop, {})
  await context.plugin(AgentDefaultModelConfig, { provider: 'mock', model: 'mock' })
  const adapter = new MockAdapter(script)
  context.llm.registerAdapter(['mock'], adapter)
  let out = ''
  let err = ''
  internals.stdout = { write: (chunk: string) => { out += chunk; return true } }
  internals.stderr = { write: (chunk: string) => { err += chunk; return true } }
  const exited = Promise.withResolvers<number>()
  context.provide('appExit', exited.resolve)
  apply(context, Object.assign({ task: 'do five steps', json: true }, config))
  const code = await exited.promise
  const events = out.trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
  const requestText = adapter.requests.map(request => JSON.stringify(request.messages))
  return { code, err, final: events.at(-1), requestText }
}

describe('headless run budgets', () => {
  it('stops at --max-steps with a partial report and a max_steps reason', async () => {
    const { code, err, final, requestText } = await run([
      toolCallResponse('a', 'probe', {}),
      toolCallResponse('b', 'probe', {}),
      textResponse(REPORT),
    ], { maxSteps: 2 })
    expect(requestText[0]).not.toContain('Step budget reached')
    expect(requestText[1]).toContain('Step budget reached: this is step 2 of 2')
    expect(final).toMatchObject({
      type: 'final', text: REPORT, reason: { kind: 'max_steps', limit: 2, turnReason: { kind: 'completed' } },
    })
    expect(code).toBe(1)
    expect(err).toBe('dsh: max_steps: run budget reached; the answer is a partial report\n')
  })

  it('stops after --max-tokens-total is exceeded', async () => {
    // Each tool-call step reports 15 tokens, so the budget of 20 is exceeded after step 2.
    const { code, final, requestText } = await run([
      toolCallResponse('a', 'probe', {}),
      toolCallResponse('b', 'probe', {}),
      textResponse(REPORT),
    ], { maxTokensTotal: 20 })
    expect(requestText[1]).not.toContain('Token budget reached')
    expect(requestText[2]).toContain('Token budget reached: this task has used 30 of 20')
    expect(final).toMatchObject({ text: REPORT, reason: { kind: 'max_tokens_total', limit: 20, used: 30 } })
    expect(code).toBe(1)
  })

  it('stops after the --timeout wall clock elapses', async () => {
    const { code, final, requestText } = await run([
      () => {
        // The first model step outlasts the 10 ms budget.
        const until = Date.now() + 30
        while (Date.now() < until) { /* wait out the wall clock */ }
        return toolCallResponse('a', 'probe', {})
      },
      textResponse(REPORT),
    ], { timeoutMs: 10 })
    expect(requestText[1]).toContain('Time budget reached')
    expect(final).toMatchObject({ text: REPORT, reason: { kind: 'timeout', limitMs: 10 } })
    expect(code).toBe(1)
  })

  it('keeps the durable reason and exit 0 when no budget is reached', async () => {
    const { code, err, final } = await run([textResponse('all done')], { maxSteps: 5, maxTokensTotal: 1000, timeoutMs: 60_000 })
    expect(final).toMatchObject({ text: 'all done', reason: { kind: 'completed' } })
    expect(code).toBe(0)
    expect(err).toBe('')
  })
})
