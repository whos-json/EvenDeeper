import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MemorySessionDataService, createUnpublishedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createMessage, createToolResultMessage } from '@deepseek-ai/dsh-llm'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session-store'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { SpillLocator, SpillStore } from '@deepseek-ai/dsh-spill'
import type { SaveTextSpill, SpillRef } from '@deepseek-ai/dsh-spill'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import ToolResultPruner from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import type { ToolResultPruneConfig } from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import { summarizeArguments } from '../src/stub.ts'

class FakeSpill extends SpillStore {
  readonly saved = new Map<string, string>()
  constructor(ctx: Context, private readonly fail = false) { super(ctx) }
  override saveText(input: SaveTextSpill): Promise<SpillRef> {
    if (this.fail) return Promise.reject(new Error('disk full'))
    const locator = `/spill/${this.saved.size}-${input.suggestedName}`
    this.saved.set(locator, input.content)
    return Promise.resolve({ locator: SpillLocator(locator), bytes: input.content.length, retrievalHint: 'read it' })
  }
}

function context(spill: 'ok' | 'fail' | 'none'): { ctx: Context; store: FakeSpill | undefined } {
  const ctx = new Context()
  new MemorySessionDataService(ctx)
  new SessionProjectionRegistry(ctx)
  void new TokenMeter(ctx)
  const store = spill === 'none' ? undefined : new FakeSpill(ctx, spill === 'fail')
  return { ctx, store }
}

const STUB: ToolResultPruneConfig = { mode: 'stub', stubMinChars: 100, protectRecent: 2 }

/** Append one closed turn whose single call returns `text`. */
function step(session: Session, turn: number, name: string, args: object, text: string): void {
  const callId = brandString<ToolCallId>(`call-${turn}`)
  session.append('turn/start', { turn })
  session.append('step/start', { turn, step: 1 })
  session.append('assistant/message', {
    stream: [], turn, step: 1,
    message: createMessage({
      role: 'assistant',
      content: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }],
      source: { kind: 'model', provider: 'm', model: 'm' },
    }),
  }, { surfaceOp: 'append' })
  session.append('tool/call', { turn, step: 1, callId, name, arguments: JSON.stringify(args) })
  session.append('tool/result', {
    turn, step: 1, message: createToolResultMessage({ callId, content: [{ type: 'text', text }], isError: false }),
  }, { surfaceOp: 'append' })
  session.append('step/end', { turn, step: 1 })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

/** Tool-result texts in surface order, keyed by call id. */
function results(session: Session): Map<string, string> {
  const map = new Map<string, string>()
  for (const message of session.deriveMessages()) {
    if (message.role === 'tool') map.set(message.toolCallId, message.content.map(block => block.type === 'text' ? block.text : '').join(''))
  }
  return map
}

async function fixture(spill: 'ok' | 'fail' | 'none', config: ToolResultPruneConfig = STUB) {
  const { ctx, store } = context(spill)
  const pruner = new ToolResultPruner(ctx, config)
  const session = await createUnpublishedSession(ctx, { id: brandString<SessionId>('stub') })
  step(session, 1, 'read', { file_path: 'src/a.ts' }, 'A'.repeat(500))
  step(session, 2, 'bash', { command: 'npm test' }, 'same output '.repeat(20))
  step(session, 3, 'grep', { pattern: 'x' }, 'small')
  step(session, 4, 'bash', { command: 'npm  test' }, 'same output '.repeat(20))
  step(session, 5, 'read', { file_path: 'src/b.ts' }, 'B'.repeat(500))
  step(session, 6, 'read', { file_path: 'src/c.ts' }, 'C'.repeat(500))
  return { ctx, store, pruner, session }
}

describe('stub mode', () => {
  it('stubs old large results with a spill locator, dedupes identical ones, and keeps the recent tail', async () => {
    const { store, pruner, session } = await fixture('ok')
    const result = await pruner.prune(session)
    const texts = results(session)
    expect(texts.get('call-1')).toBe('[tool result for read file_path=src/a.ts: 500 chars, saved to /spill/0-read-result.txt — read it again if needed]')
    expect(store!.saved.get('/spill/0-read-result.txt')).toBe('A'.repeat(500))
    expect(texts.get('call-2')).toBe('[tool result for bash command=npm test: 240 chars, identical to a later result of bash command=npm test]')
    expect(texts.get('call-3')).toBe('small')
    expect(texts.get('call-4')).toMatch(/^\[tool result for bash command=npm test: 240 chars, saved to \/spill\/1-bash-result\.txt/)
    expect(texts.get('call-5')).toBe('B'.repeat(500))
    expect(texts.get('call-6')).toBe('C'.repeat(500))
    expect(result.pruned.map(entry => entry.callId)).toEqual(['call-1', 'call-2', 'call-4'])
  })

  it('preserves tool-call and tool-result pairing', async () => {
    const { pruner, session } = await fixture('ok')
    await pruner.prune(session)
    const messages = session.deriveMessages()
    for (const [index, message] of messages.entries()) {
      if (message.role !== 'tool') continue
      const call = messages[index - 1]
      expect(call?.role).toBe('assistant')
      expect(call?.content.some(block => block.type === 'tool-call' && block.id === message.toolCallId)).toBe(true)
    }
    expect(messages.filter(message => message.role === 'tool')).toHaveLength(6)
  })

  it('is idempotent on already stubbed results', async () => {
    const { pruner, session } = await fixture('ok')
    await pruner.prune(session)
    expect((await pruner.prune(session)).pruned).toEqual([])
  })

  it('keeps results whole when the spill save fails or no spill store is mounted', async () => {
    for (const spill of ['fail', 'none'] as const) {
      const { pruner, session } = await fixture(spill)
      await pruner.prune(session)
      const texts = results(session)
      expect(texts.get('call-1')).toBe('A'.repeat(500))
      // Deduplication needs no spill.
      expect(texts.get('call-2')).toMatch(/identical to a later result/)
    }
  })

  it('leaves trim mode as the default, touching only over-threshold middles', async () => {
    const { pruner, session } = await fixture('ok', {})
    expect(pruner.config.mode).toBe('trim')
    expect((await pruner.prune(session)).pruned).toEqual([])
    expect(results(session).get('call-1')).toBe('A'.repeat(500))
  })
})

describe('stub argument summary', () => {
  it('prefers an identifying argument and caps the line', () => {
    expect(summarizeArguments('{"command":"npm\\n test","timeout":5}')).toBe(' command=npm test')
    expect(summarizeArguments('{}')).toBe('')
    expect(summarizeArguments('{"a":1}')).toBe(' {"a":1}')
    expect(summarizeArguments('not json')).toBe(' not json')
    expect(summarizeArguments(JSON.stringify({ path: 'x'.repeat(200) }))).toHaveLength(122)
  })
})
