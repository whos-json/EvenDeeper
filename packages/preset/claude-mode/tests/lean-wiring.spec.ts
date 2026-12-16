import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition, ToolGuardDenial } from '@deepseek-ai/dsh-tools'
import { apply, Config } from '@deepseek-ai/dsh-claude-mode'

type Guard = (exec: { name: string; arguments: Record<string, unknown>; agent: object }) => ToolGuardDenial | undefined
type PreStep = (payload: { agent: object; signal: AbortSignal }, next: () => Promise<{ kind: 'enter'; messages: UserMessage[] }>) => Promise<{ kind: string; messages?: UserMessage[] }>

/** Apply the plugin on a stub Context and return its guard, pre-step listener and delegation tool. */
async function mount(overrides: Partial<Config>) {
  const cwd = mkdtempSync(join(tmpdir(), 'claude-mode-'))
  let guard: Guard | undefined
  let preStep: PreStep | undefined
  let tool: ToolDefinition | undefined
  const ctx = {
    logger: { warn: () => {} },
    sessionProjections: { register: async () => ({ stateOf: () => null }) },
    tools: { guard: (fn: Guard) => { guard = fn }, get: () => ({}), register: (def: ToolDefinition) => { tool = def } },
    on: (name: string, fn: PreStep) => { if (name === 'agent/pre-step') preStep = fn },
    get: (name: string) => name === 'workingDirectory' ? { get: () => cwd } : undefined,
    systemPrompt: { context: () => {}, getContextOrder: () => 0 },
    effect: (fn: () => unknown) => fn(),
    subagents: { resolveMaxDepth: () => undefined, startActivation: async () => ({ name: 'w1', result: new Promise(() => {}) }) },
  }
  await apply(ctx as never, Config(overrides))
  const agent = { options: {}, session: { id: 's1', header: {} } }
  const enter = (messages: UserMessage[]) => preStep!({ agent, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages }))
  const user = (text: string) => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } } as never)
  const call = (name: string, args: Record<string, unknown>) => guard!({ name, arguments: args, agent })
  const delegate = (args: Record<string, unknown>) => tool!.execute(args, { agent, signal: new AbortController().signal } as never)
  return { cwd, enter, user, call, delegate }
}

describe('lean-coordinator wiring', () => {
  it('refuses root reads past the budget on a coordinate request and resets on delegation', async () => {
    const { enter, user, call, delegate } = await mount({ exploreBudget: 2 })
    await enter([user('Implement FEATURE.md across several files and add tests for every module.')])
    expect(call('read', { file_path: 'a.js' })).toBeUndefined()
    expect(call('grep', { pattern: 'x' })).toBeUndefined()
    expect(call('glob', { pattern: '*' })?.info).toEqual({ name: 'ClaudeModeError', code: 'EXPLORE_BUDGET' })
    expect(call('read', { file_path: '.evendeeper/run/s1/plan.md' })).toBeUndefined()
    await delegate({ description: 'look', subagent_type: 'explore', prompt: 'Where is total() defined?' })
    expect(call('read', { file_path: 'a.js' })).toBeUndefined()
  })

  it('leaves root reads alone when the budget is off', async () => {
    const { enter, user, call } = await mount({})
    await enter([user('Implement FEATURE.md across several files and add tests for every module.')])
    for (let i = 0; i < 20; i++) expect(call('read', { file_path: 'a.js' })).toBeUndefined()
  })

  it('refuses a short worker brief but not an explore question', async () => {
    const { delegate } = await mount({ briefMinChars: 200 })
    await expect(delegate({ description: 'fix', subagent_type: 'worker', prompt: 'Fix the cart.' })).rejects.toMatchObject({ code: 'THIN_BRIEF' })
    await expect(delegate({ description: 'look', subagent_type: 'explore', prompt: 'Where is total()?' })).resolves.toMatchObject({ kind: 'activation' })
  })

  it('adds one escalation notice when a direct request edits too many files', async () => {
    const { enter, user, call } = await mount({ escalateFiles: 2 })
    await enter([user('npm test is red, fix it')])
    call('edit', { file_path: 'a.js' })
    call('edit', { file_path: 'b.js' })
    const step = await enter([])
    expect(step.messages?.map(message => message.source.kind)).toEqual(['claude-mode'])
    expect((await enter([])).messages).toEqual([])
  })

  it('shortens a long subagent report and saves the whole text', async () => {
    const { cwd, enter } = await mount({ reportMaxChars: 300 })
    const long = `Result: done\nFiles changed: ${'src/a.js '.repeat(100)}\nEvidence: \`npm test\` -> 4 passed\nOpen issues: none`
    const settled = createUserMessage({
      content: [{ type: 'text', text: long }],
      source: { kind: 'subagent-settled', form: 'notice', summary: 'done', senderSessionId: 'child1' },
    } as never)
    const [message] = (await enter([settled])).messages ?? []
    const text = message?.content.map(block => block.type === 'text' ? block.text : '').join('') ?? ''
    expect(text).toContain('Evidence: `npm test` -> 4 passed')
    expect(text).toContain('the full text is in .evendeeper/run/s1/reports/child1.md')
    expect(readFileSync(join(cwd, '.evendeeper/run/s1/reports/child1.md'), 'utf8')).toBe(long)
  })
})
