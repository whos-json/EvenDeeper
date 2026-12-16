/**
 * The follow-agent target: the latest changed call wins, a streaming call keeps the pane against another call that
 * only finished, and the snapshot keeps its identity while nothing changed.
 */
import { describe, expect, it } from 'vitest'
import { chooseCall, followViewDefinition, type FollowCall, type FollowViewNode } from '../src/client/definition.ts'
import { call, streamed } from './support.client.ts'

const timeline = { turnOrder: [], turns: new Map() }

const node = (data: FollowCall): FollowViewNode => ({ key: data.callId, kind: 'follow-agent-call', id: data.callId, target: 'follow-agent', data })
const edit = (callId: string, phase: FollowCall['phase'], seq = 1) => call({ callId, name: 'edit', args: streamed({ file_path: `${callId}.ts` }), phase, seq })

describe('chooseCall', () => {
  it('switches to the call that changed, except away from one still streaming', () => {
    const a = edit('a', 'streaming')
    expect(chooseCall(undefined, a)).toBe(a)
    expect(chooseCall(a, edit('a', 'running'))).toMatchObject({ callId: 'a', phase: 'running' })
    expect(chooseCall(a, edit('b', 'done'))).toBe(a)
    expect(chooseCall(a, edit('b', 'streaming'))).toMatchObject({ callId: 'b' })
    expect(chooseCall(edit('a', 'done'), edit('b', 'done'))).toMatchObject({ callId: 'b' })
  })
})

describe('follow-agent builder', () => {
  it('replays to the latest call and follows the agent from file to file', () => {
    const builder = followViewDefinition.create()
    expect(builder.replace({ nodes: [node(edit('a', 'done', 1)), node(edit('b', 'done', 5)), node(edit('c', 'done', 3))], timeline }).current?.callId).toBe('b')
    const first = builder.apply({ upserts: [node(edit('d', 'streaming', 6))], timeline })
    expect(first.current?.callId).toBe('d')
    expect(builder.apply({ upserts: [], timeline })).toBe(first)
    expect(builder.apply({ upserts: [node(edit('e', 'streaming', 7))], timeline }).current?.callId).toBe('e')
  })

  it('starts empty', () => {
    const builder = followViewDefinition.create()
    expect(builder.replace({ nodes: [], timeline })).toBe(builder.empty)
  })
})
