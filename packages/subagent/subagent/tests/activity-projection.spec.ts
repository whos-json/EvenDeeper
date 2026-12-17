import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { activityDetail, subagentActivityProjectionDefinition as def, type ActivityState } from '../src/projection.ts'

function ev(type: string, data: unknown = {}): SessionEvent {
  return { type, seq: 0, time: 0, data } as SessionEvent
}

function fold(events: SessionEvent[]) {
  let state: ActivityState = def.init()
  for (const item of events) state = def.apply(state, item)
  return def.wire.view(state)
}

const call = (name: string, args: unknown) => ev('tool/call', { turn: 1, step: 1, callId: 'c', name, arguments: JSON.stringify(args) })

describe('subagent activity projection', () => {
  it('publishes nothing for a Session without a descriptor', () => {
    expect(fold([ev('turn/start'), call('read', { path: 'a.ts' })])).toBeNull()
  })

  it('tracks the latest call of the open turn and clears at turn end', () => {
    const open = [ev('subagent/descriptor'), ev('turn/start'), call('read', { path: 'a.ts' }), call('bash', { command: 'pnpm test\nmore' })]
    expect(fold(open)).toEqual({ tool: 'bash', detail: 'pnpm test' })
    expect(fold([...open, ev('turn/end', { turn: 1, reason: { kind: 'completed' } })])).toBeNull()
  })

  it('keeps the wire view valid against its schema', () => {
    const view = fold([ev('subagent/descriptor'), call('grep', { pattern: 'x' })])
    expect(def.wire.viewSchema.parse(view)).toEqual({ tool: 'grep', detail: 'x' })
  })

  it('picks the most telling argument, caps it, and tolerates malformed JSON', () => {
    expect(activityDetail('{"path":"p","description":"Find hero files"}')).toBe('Find hero files')
    expect(activityDetail('{"path":"   "}')).toBeUndefined()
    expect(activityDetail('{not json')).toBeUndefined()
    expect(activityDetail('null')).toBeUndefined()
    expect(activityDetail(JSON.stringify({ query: 'q'.repeat(200) }))?.length).toBe(80)
  })
})
