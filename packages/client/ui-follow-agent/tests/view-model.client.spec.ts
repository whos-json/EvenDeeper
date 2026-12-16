/**
 * The pane's render model: a streaming write over the old file, a live edit diff with the caret at the typing point,
 * the settled change found in the reloaded file, read ranges, apply_patch hunks, and the live-view caps.
 */
import { describe, expect, it } from 'vitest'
import type { FollowLocation } from '../src/client/locations.ts'
import { buildFollowView, findText, type FollowView } from '../src/client/view-model.ts'

const FILE = 'one\ntwo\nthree\nfour\nfive\n'
const ready = (text: string) => ({ status: 'ready', text }) as const

function view(location: FollowLocation, text: string | undefined, phase: 'streaming' | 'done' | 'failed' = 'streaming', maxBytes = 1000): FollowView {
  const file = text === undefined ? { status: 'missing' } as const : ready(text)
  return buildFollowView({ callId: 'c', tool: 'edit', phase, location }, file, maxBytes)
}

function replace(oldText: string, newText: string, fields: Partial<Extract<FollowLocation, { kind: 'replace' }>> = {}): FollowLocation {
  return { kind: 'replace', path: 'a', oldText, oldDone: true, newText, newDone: false, seek: '', applied: [], ...fields }
}

/** The drawn lines in order, with removed lines marked. */
function drawn(result: FollowView): string[] {
  const lines = (segment: string | null, mark = '') => segment === null ? [] : segment.split('\n').map(line => mark + line)
  return [...lines(result.before), ...lines(result.removed, '-'), ...lines(result.inserted, '+'), ...lines(result.after)]
}

describe('buildFollowView', () => {
  it('draws a streaming write over the old file with the caret at its end', () => {
    const result = view({ kind: 'write', path: 'a', content: 'new\nte' }, 'old\n')
    expect(result).toMatchObject({ status: 'ready', removed: 'old', inserted: 'new\nte', caret: 6, anchor: 'caret' })
    expect(view({ kind: 'write', path: 'a', content: 'x' }, undefined)).toMatchObject({ removed: null, inserted: 'x' })
  })

  it('shows a write that landed as the whole file', () => {
    expect(view({ kind: 'write', path: 'a', content: 'x' }, 'x\n', 'done')).toMatchObject({ before: 'x', inserted: null })
  })

  it('caps a streaming write at the live limit', () => {
    expect(view({ kind: 'write', path: 'a', content: 'x'.repeat(11) }, undefined, 'streaming', 10).status).toBe('too-large')
  })

  it('types a live edit in place of the replaced line, the caret after the typed text', () => {
    const result = view(replace('three', 'THR'), FILE)
    expect(drawn(result)).toEqual(['one', 'two', '-three', '+THR', 'four', 'five'])
    expect(result.caret).toBe(3)
  })

  it('keeps unchanged text of a partly replaced line around the typed text', () => {
    const result = view(replace('hre', 'HR'), FILE)
    expect(drawn(result)).toEqual(['one', 'two', '-three', '+tHRe', 'four', 'five'])
    expect(result.caret).toBe(3)
  })

  it('moves shared leading context out of the change and trailing context once the text is complete', () => {
    const live = view(replace('two\nthree\nfour', 'two\nTH'), FILE)
    expect(drawn(live)).toEqual(['one', 'two', '-three', '-four', '+TH', 'five'])
    const complete = view(replace('two\nthree\nfour', 'two\nTHREE\nfour', { newDone: true }), FILE)
    expect(drawn(complete)).toEqual(['one', 'two', '-three', '+THREE', 'four', 'five'])
    expect(complete).toMatchObject({ caret: null, anchor: 'inserted' })
  })

  it('handles a replacement that ends at a line boundary', () => {
    const result = view(replace('two\n', 'TWO\n2\n'), FILE)
    expect(drawn(result)).toEqual(['one', '-two', '+TWO', '+2', 'three', 'four', 'five'])
  })

  it('flags a complete old text that is not in the file and shows the file', () => {
    expect(view(replace('nope', 'x'), FILE)).toMatchObject({ noMatch: true, before: 'one\ntwo\nthree\nfour\nfive', inserted: null })
    expect(view(replace('nope', 'x', { oldDone: false }), FILE).noMatch).toBe(false)
  })

  it('finds the settled change in the reloaded file without its shared context', () => {
    const after = 'one\ntwo\nTHREE\nfour\nfive\n'
    const result = view(replace('two\nthree\nfour', 'two\nTHREE\nfour', { newDone: true }), after, 'done')
    expect(result).toMatchObject({ insertKind: 'settled', anchor: 'inserted', inserted: 'THREE', before: 'one\ntwo', after: 'four\nfive' })
  })

  it('shows the whole file after a failed edit', () => {
    expect(view(replace('three', 'x'), FILE, 'failed')).toMatchObject({ before: 'one\ntwo\nthree\nfour\nfive', inserted: null, anchor: 'none' })
  })

  it('applies complete patch hunks before placing the live one after them', () => {
    const text = 'a\nx\nb\nx\n'
    const location = replace('x', 'Y', { seek: 'b', applied: [{ seek: '', oldText: 'a', newText: 'A' }] })
    expect(drawn(view(location, text))).toEqual(['A', 'x', 'b', '-x', '+Y'])
  })

  it('highlights the read range', () => {
    const result = buildFollowView({ callId: 'c', tool: 'read', phase: 'done', location: { kind: 'read', path: 'a', startLine: 2, endLine: 3 } }, ready(FILE), 1000)
    expect(result).toMatchObject({ insertKind: 'read', before: 'one', inserted: 'two\nthree', after: 'four\nfive', anchor: 'inserted' })
    const past = buildFollowView({ callId: 'c', tool: 'read', phase: 'done', location: { kind: 'read', path: 'a', startLine: 99, endLine: undefined } }, ready(FILE), 1000)
    expect(past).toMatchObject({ inserted: null, before: 'one\ntwo\nthree\nfour\nfive' })
  })

  it('passes file states through as summary rows', () => {
    for (const status of ['loading', 'too-large', 'unreadable'] as const) {
      expect(buildFollowView({ callId: 'c', tool: 'edit', phase: 'streaming', location: replace('a', 'b') }, { status }, 1000).status).toBe(status)
    }
    expect(view(replace('a', 'b'), undefined).status).toBe('unreadable')
  })
})

describe('findText', () => {
  it('searches after the seek text when present', () => {
    expect(findText('x a x', 'x', 'a')).toBe(4)
    expect(findText('x a x', 'x', 'missing')).toBe(0)
    expect(findText('x', '', '')).toBe(-1)
  })
})
