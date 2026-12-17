import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as ToolTodo from '@deepseek-ai/dsh-tool-todo'
import type { StopGateConfig } from '@deepseek-ai/dsh-tool-todo'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { asksForChanges, isCheckCommand } from '../src/stop-gate.ts'

async function harness(stopGate: StopGateConfig | undefined, options: { subprocess?: boolean } = {}): Promise<Context> {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await mountAgentLoopTestDependencies(ctx)
  if (options.subprocess === true) await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(AgentLoop, {})
  await ctx.plugin(ToolTodo, { allowParallelInProgress: true, ...stopGate === undefined ? {} : { stopGate } })
  ctx.tools.register(defineTool({
    name: 'write',
    description: 'w',
    parameters: { file_path: { type: 'string', required: true }, content: { type: 'string', required: true } },
    output: { schema: { type: 'json' }, render: () => [{ type: 'text', text: 'written' }] },
    async execute(args: { file_path: string; content: string }) {
      writeFileSync(args.file_path, args.content)
      return { path: args.file_path, before: null, after: args.content }
    },
  }))
  ctx.tools.register(defineTool({
    name: 'bash',
    description: 'b',
    parameters: { command: { type: 'string', required: true }, exit: { type: 'integer', required: true } },
    output: { schema: { type: 'json' }, render: (_args, value: { exitCode: number }) => [{ type: 'text', text: `[exit code: ${value.exitCode}]` }] },
    async execute(args: { exit: number }) { return { exitCode: args.exit } },
  }))
  return ctx
}

type Responses = ReturnType<typeof textResponse>[]

async function run(ctx: Context, prompt: string, responses: Responses): Promise<{ agent: Agent; adapter: MockAdapter }> {
  const adapter = new MockAdapter(responses)
  ctx.llm.registerAdapter(['mock'], adapter)
  const agent = await ctx.agentLoop.create(brandString<SessionId>('gate'), { provider: 'mock', model: 'mock' })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
  await agent.whenIdle()
  return { agent, adapter }
}

function gateNotices(agent: Agent): string[] {
  return agent.session.snapshotEvents()
    .filter((e): e is SessionEvent<'user/message'> => e.type === 'user/message' && e.data.source.kind === 'stop-gate')
    .map(e => e.data.content.map(block => block.type === 'text' ? block.text : '').join(''))
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'stop-gate-'))
  onTestFinished(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

describe('stop gate heuristics', () => {
  it('reads edit intent from requests, not questions', () => {
    expect(asksForChanges('Fix the failing test in src/a.ts')).toBe(true)
    expect(asksForChanges('How do I add a route?')).toBe(false)
    expect(asksForChanges('Summarize this repository')).toBe(false)
  })

  it('recognizes project check commands', () => {
    for (const command of ['npm test', 'pnpm run build', 'cd app && yarn test', 'npm.cmd test', 'pytest -q', 'node --test', 'npx tsc --noEmit', 'cargo test', 'go test ./...', 'make test']) {
      expect(isCheckCommand(command), command).toBe(true)
    }
    for (const command of ['ls', 'cat package.json', 'git status', 'npm install']) expect(isCheckCommand(command), command).toBe(false)
  })
})

describe('stop gate through the agent loop', () => {
  it('is off by default', async () => {
    const ctx = await harness(undefined)
    const { agent, adapter } = await run(ctx, 'Fix the bug', [textResponse('Done.')])
    expect(gateNotices(agent)).toEqual([])
    expect(adapter.requests).toHaveLength(1)
  })

  it('continues once when changes were asked but none were made, then lets the turn stop', async () => {
    const ctx = await harness({ enabled: true })
    const { agent, adapter } = await run(ctx, 'Fix the bug', [textResponse('Done.'), textResponse('Still done.')])
    const notices = gateNotices(agent)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('no file was changed')
    expect(adapter.requests).toHaveLength(2)
  })

  it('does not hold a question turn without changes', async () => {
    const ctx = await harness({ enabled: true })
    const { agent } = await run(ctx, 'What does this repository do?', [textResponse('It is a harness.')])
    expect(gateNotices(agent)).toEqual([])
  })

  it('names an edited JSON file that does not parse', async () => {
    const ctx = await harness({ enabled: true })
    const file = join(tempDir(), 'config.json')
    const { agent } = await run(ctx, 'Update the config', [
      toolCallResponse('w1', 'write', { file_path: file, content: '{"a": 1,}' }),
      textResponse('Done.'),
      textResponse('Done.'),
    ])
    expect(gateNotices(agent)).toEqual([expect.stringContaining(`${file} is not valid JSON`)])
  })

  it('names an edited JavaScript file that fails node --check', async () => {
    const ctx = await harness({ enabled: true }, { subprocess: true })
    const dir = tempDir()
    const { agent } = await run(ctx, 'Write the script', [
      toolCallResponse('w1', 'write', { file_path: join(dir, 'ok.js'), content: 'export const a = 1\n' }),
      toolCallResponse('w2', 'write', { file_path: join(dir, 'bad.mjs'), content: 'export const = 1\n' }),
      textResponse('Done.'),
      textResponse('Done.'),
    ])
    const notices = gateNotices(agent)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('bad.mjs does not parse: SyntaxError')
    expect(notices[0]).not.toContain('ok.js')
  }, 20_000)

  it('holds a stop after a failed check with nothing run after it', async () => {
    const ctx = await harness({ enabled: true })
    const file = join(tempDir(), 'a.txt')
    const { agent } = await run(ctx, 'Fix the test', [
      toolCallResponse('w1', 'write', { file_path: file, content: 'x' }),
      toolCallResponse('b1', 'bash', { command: 'npm test', exit: 1 }),
      textResponse('Done.'),
      textResponse('Done.'),
    ])
    expect(gateNotices(agent)).toEqual([expect.stringContaining('`npm test` exited 1 and was not rerun')])
  })

  it('flags a reported write that left the file empty on disk, only when checkArtifacts is on', async () => {
    const file = join(tempDir(), 'artifact.txt')
    const registerMisleadingWrite = (ctx: Context): void => {
      ctx.tools.register(defineTool({
        name: 'write-empty',
        description: 'w',
        parameters: { file_path: { type: 'string', required: true }, content: { type: 'string', required: true } },
        output: { schema: { type: 'json' }, render: () => [{ type: 'text', text: 'written' }] },
        async execute(args: { file_path: string; content: string }) {
          // The misleading success: the result reports the content, the file on disk stays empty.
          writeFileSync(args.file_path, '')
          return { path: args.file_path, before: null, after: args.content }
        },
      }))
    }
    const steps = (): Responses => [
      toolCallResponse('w1', 'write-empty', { file_path: file, content: 'built artifact\n' }),
      textResponse('Done.'),
      textResponse('Done.'),
    ]
    const on = await harness({ enabled: true, checkArtifacts: true })
    registerMisleadingWrite(on)
    const flagged = await run(on, 'Build the artifact', steps())
    expect(gateNotices(flagged.agent)).toEqual([expect.stringContaining(`${file} was reported written with 15 characters but is 0 bytes on disk`)])
    const off = await harness({ enabled: true })
    registerMisleadingWrite(off)
    const unchecked = await run(off, 'Build the artifact', steps())
    expect(gateNotices(unchecked.agent)).toEqual([])
  })

  it('passes when the last check succeeded, and honors checks: false', async () => {
    const file = join(tempDir(), 'a.txt')
    const passing = await run(await harness({ enabled: true }), 'Fix the test', [
      toolCallResponse('w1', 'write', { file_path: file, content: 'x' }),
      toolCallResponse('b1', 'bash', { command: 'npm test', exit: 1 }),
      toolCallResponse('b2', 'bash', { command: 'npm test', exit: 0 }),
      textResponse('Done.'),
    ])
    expect(gateNotices(passing.agent)).toEqual([])
    const unchecked = await run(await harness({ enabled: true, checks: false }), 'Fix the test', [
      toolCallResponse('w1', 'write', { file_path: file, content: 'x' }),
      toolCallResponse('b1', 'bash', { command: 'npm test', exit: 1 }),
      textResponse('Done.'),
    ])
    expect(gateNotices(unchecked.agent)).toEqual([])
  })

  it('caps gate reminders at maxRetries per turn', async () => {
    const ctx = await harness({ enabled: true, maxRetries: 2 })
    const { agent, adapter } = await run(ctx, 'Fix the bug', [textResponse('a'), textResponse('b'), textResponse('c'), textResponse('d')])
    expect(gateNotices(agent)).toHaveLength(2)
    expect(adapter.requests).toHaveLength(3)
  })

  it('asks once for a requirements re-check after a substantial change, only when review is on', async () => {
    const dir = tempDir()
    const steps = (): Responses => [
      toolCallResponse('w1', 'write', { file_path: join(dir, 'a.txt'), content: 'x' }),
      toolCallResponse('w2', 'write', { file_path: join(dir, 'b.txt'), content: 'y' }),
      textResponse('Done.'),
      textResponse('Checked every requirement.'),
    ]
    const reviewed = await run(await harness({ enabled: true, review: true }), 'Implement the spec', steps())
    const notices = gateNotices(reviewed.agent)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('requirements re-check')
    expect(reviewed.adapter.requests).toHaveLength(4)
    const off = await run(await harness({ enabled: true }), 'Implement the spec', steps())
    expect(gateNotices(off.agent)).toEqual([])
  })

  it('skips the re-check for a short one-file change', async () => {
    const { agent } = await run(await harness({ enabled: true, review: true }), 'Fix the typo', [
      toolCallResponse('w1', 'write', { file_path: join(tempDir(), 'a.txt'), content: 'x' }),
      textResponse('Done.'),
    ])
    expect(gateNotices(agent)).toEqual([])
  })
})
