import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition, ToolGuardDenial } from '@deepseek-ai/dsh-tools'
import { apply, Config, outputLimitCut, outputLimitNotice } from '@deepseek-ai/dsh-claude-mode'

type Guard = (exec: { name: string; arguments: Record<string, unknown>; agent: object }) => ToolGuardDenial | undefined
type TurnStopping = (payload: { agent: object; turn: number; signal: AbortSignal }) => void
type Projection = { apply: (state: unknown, event: unknown) => unknown; state: unknown }
type PreStep = (payload: { agent: object; signal: AbortSignal }, next: () => Promise<{ kind: 'enter'; messages: UserMessage[] }>) => Promise<{ kind: string; messages?: UserMessage[] }>

/** Apply the plugin on a stub Context and return its guard, pre-step listener and delegation tool. */
async function mount(overrides: Partial<Config>, prepare?: (cwd: string) => void) {
  const cwd = mkdtempSync(join(tmpdir(), 'claude-mode-'))
  prepare?.(cwd)
  let guard: Guard | undefined
  let preStep: PreStep | undefined
  let turnStopping: TurnStopping | undefined
  const projections: Projection[] = []
  const steered: UserMessage[] = []
  let tool: ToolDefinition | undefined
  const starts: Record<string, unknown>[] = []
  const ctx = {
    logger: { warn: () => {} },
    sessionProjections: {
      register: async (def: { init: () => unknown; apply: Projection['apply'] }) => {
        const projection = { apply: def.apply, state: def.init() }
        projections.push(projection)
        return { stateOf: () => projection.state }
      },
    },
    tools: {
      guard: (fn: Guard) => { guard = fn },
      get: () => ({}),
      getAll: () => ['read', 'grep', 'bash', 'write', 'edit', 'agent'].map(name => ({ name })),
      register: (def: ToolDefinition) => { tool = def },
    },
    on: (name: string, fn: never) => {
      if (name === 'agent/pre-step') preStep = fn
      if (name === 'agent/turn-stopping') turnStopping = fn
    },
    get: (name: string) => name === 'workingDirectory' ? { get: () => cwd } : undefined,
    systemPrompt: { context: () => {}, getContextOrder: () => 0 },
    effect: (fn: () => unknown) => fn(),
    subagents: {
      resolveMaxDepth: () => undefined,
      startActivation: async (spec: Record<string, unknown>) => { starts.push(spec); return { name: 'w1', result: new Promise(() => {}) } },
    },
  }
  await apply(ctx as never, Config(overrides as Config))
  const agent = { options: {}, session: { id: 's1', header: {} }, steer: (message: UserMessage) => { steered.push(message) } }
  const feed = (event: unknown) => { for (const projection of projections) projection.state = projection.apply(projection.state, event) }
  const stop = (turn: number, signal = new AbortController().signal) => turnStopping?.({ agent, turn, signal })
  const enter = (messages: UserMessage[]) => preStep!({ agent, signal: new AbortController().signal }, async () => ({ kind: 'enter', messages }))
  const user = (text: string) => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } } as never)
  const call = (name: string, args: Record<string, unknown>) => guard!({ name, arguments: args, agent })
  const delegate = (args: Record<string, unknown>) => tool!.execute(args, { agent, signal: new AbortController().signal } as never)
  return { cwd, enter, user, call, delegate, starts, feed, stop, steered, hasTurnStopping: () => turnStopping !== undefined }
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

describe('child composition', () => {
  const taskText = (spec: Record<string, unknown> | undefined) => (spec?.['prompt'] as { text: string }[])[0]?.text ?? ''

  it('starts a read-only type with its own persona and without the tools it may not call', async () => {
    const { delegate, starts } = await mount({})
    await delegate({ description: 'look', subagent_type: 'explore', prompt: 'Where is total() defined?' })
    expect(starts[0]?.['persona']).toContain('You are an explore agent.')
    expect(starts[0]?.['toolFilter']).toEqual({ deny: ['write', 'edit', 'agent'] })
    expect(taskText(starts[0])).not.toContain('You are an explore agent.')
    expect(taskText(starts[0])).toContain('Where is total() defined?')
  })

  it('gives a worker its persona and every tool', async () => {
    const { delegate, starts } = await mount({})
    await delegate({ description: 'fix', subagent_type: 'worker', prompt: 'Fix the cart total in src/cart.js and run npm test.' })
    expect(starts[0]?.['persona']).toContain('You are a worker agent.')
    expect(starts[0]).not.toHaveProperty('toolFilter')
  })

  it('uses a custom agent body as its persona and hides tools outside its list', async () => {
    const { delegate, starts } = await mount({}, (cwd) => {
      mkdirSync(join(cwd, '.git'))
      mkdirSync(join(cwd, '.claude/agents'), { recursive: true })
      writeFileSync(join(cwd, '.claude/agents/reviewer.md'), '---\nname: reviewer\ndescription: reviews\ntools: Read, Grep\n---\nReview the diff and list defects.\n')
    })
    await delegate({ description: 'review', subagent_type: 'reviewer', prompt: 'Review the cart change.' })
    expect(starts[0]?.['persona']).toBe('Review the diff and list defects.')
    expect(starts[0]?.['toolFilter']).toEqual({ deny: ['bash', 'write', 'edit', 'agent'] })
    expect(taskText(starts[0])).not.toContain('Review the diff and list defects.')
  })

  it('keeps the selected preset persona for a preset type', async () => {
    const { delegate, starts } = await mount({ presetTypes: { ptc: 'ptc' } })
    await delegate({ description: 'batch', subagent_type: 'ptc', prompt: 'Rename every helper in src and run the tests afterwards.' })
    expect(starts[0]).not.toHaveProperty('persona')
    expect(starts[0]).not.toHaveProperty('toolFilter')
    expect(starts[0]?.['agentPreset']).toBe('ptc')
  })
})

describe('output-limit continuation', () => {
  const finish = (kind: string) => ({ type: 'chunk', time: 1, chunk: { type: 'finish', reason: { kind } } })
  const cutCall = { type: 'tool-call-chunks', time0: 1, index: 1, dt: [], id: 'c1', name: 'write', args: ['{"file_path":"a.js","content":"'] }
  const message = (turn: number, stream: unknown[]) => ({ type: 'assistant/message', data: { turn, step: 1, stream, message: {} } })
  const textOf = (msg: UserMessage | undefined) => msg?.content.map(block => block.type === 'text' ? block.text : '').join('') ?? ''

  it('reads the cut tool calls of a response that stopped at the output limit', () => {
    expect(outputLimitCut([finish('stop')] as never)).toBeUndefined()
    expect(outputLimitCut([finish('max-tokens')] as never)).toEqual([])
    expect(outputLimitCut([cutCall, finish('max-tokens')] as never)).toEqual(['write'])
    expect(outputLimitCut([{ ...cutCall, name: undefined }, finish('max-tokens')] as never)).toEqual(['tool'])
  })

  it('tells the model to continue, and to resend a cut tool call smaller', () => {
    expect(outputLimitNotice([])).toContain('Continue directly from where it stopped')
    expect(outputLimitNotice([])).not.toContain('was not run')
    expect(outputLimitNotice(['write'])).toContain('Your call to `write` was cut off before its arguments were complete, so it was not run. Send it again, smaller')
  })

  it('continues a cut-off turn up to maxTokensContinuations times, then lets it end', async () => {
    const { feed, stop, steered } = await mount({ maxTokensContinuations: 2 })
    feed(message(1, [cutCall, finish('max-tokens')]))
    stop(1)
    expect(steered).toHaveLength(1)
    expect(textOf(steered[0])).toContain('Your call to `write` was cut off')
    feed(message(1, [finish('max-tokens')]))
    stop(1)
    stop(1)
    expect(steered).toHaveLength(2)
    expect(textOf(steered[1])).not.toContain('was not run')
    feed(message(2, [finish('max-tokens')]))
    stop(2)
    expect(steered).toHaveLength(3)
  })

  it('does not continue a completed response, a stale cut, a cancelled turn, or when turned off', async () => {
    const { feed, stop, steered } = await mount({})
    feed(message(1, [finish('max-tokens')]))
    feed(message(1, [finish('stop')]))
    stop(1)
    feed(message(2, [finish('max-tokens')]))
    stop(3)
    const aborted = new AbortController()
    aborted.abort()
    stop(2, aborted.signal)
    expect(steered).toEqual([])
    expect((await mount({ maxTokensContinuations: 0 })).hasTurnStopping()).toBe(false)
  })
})

describe('scope-control guard', () => {
  it('refuses a new todo item with no requirement line and allows a bound one, off by default', async () => {
    const on = await mount({ scopeGuard: true })
    const list = (content: string) => [{ content, status: 'pending' }]
    const bound = 'Add caching\nrequirement: dashboards load in time'
    expect(on.call('todo_write', { todos: list('Add caching') })?.info).toEqual({ name: 'ClaudeModeError', code: 'SCOPE_UNBOUND' })
    expect(on.call('todo_write', { todos: list(bound) })).toBeUndefined()
    on.feed({ type: 'todo/write', data: { todos: [{ content: bound, status: 'pending' }] } })
    expect(on.call('todo_write', { todos: list('Add tests') })?.info).toEqual({ name: 'ClaudeModeError', code: 'SCOPE_UNBOUND' })
    expect(on.call('todo_write', { todos: list(bound) })).toBeUndefined()
    const off = await mount({})
    expect(off.call('todo_write', { todos: list('Add caching') })).toBeUndefined()
  })
})
