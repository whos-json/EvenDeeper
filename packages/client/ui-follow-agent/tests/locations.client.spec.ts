/**
 * Where a file tool call points while its arguments stream: a path only once its closing quote arrived, growing
 * edit and write text, read windows from the result, and apply_patch parsed incrementally to its latest hunk.
 */
import { describe, expect, it } from 'vitest'
import { followLocation, patchLocation } from '../src/client/locations.ts'
import { call, cuts, streamed } from './support.client.ts'

describe('followLocation', () => {
  it('waits for the complete path, then grows the edit text with every delta', () => {
    const value = { file_path: 'src/a.ts', old_string: 'const a = 1', new_string: 'const a = 2' }
    const pathEnd = JSON.stringify(value).indexOf('src/a.ts') + 'src/a.ts'.length
    let previous = ''
    for (const cut of cuts(value)) {
      const location = followLocation(call({ callId: 'c', name: 'edit', args: streamed(value, cut) }))
      if (cut <= pathEnd) {
        expect(location).toBeUndefined()
        continue
      }
      expect(location).toMatchObject({ kind: 'replace', path: 'src/a.ts', seek: '', applied: [] })
      if (location?.kind !== 'replace') throw new Error('replace expected')
      expect(value.new_string.startsWith(location.newText)).toBe(true)
      expect(location.newText.length).toBeGreaterThanOrEqual(previous.length)
      previous = location.newText
    }
    expect(followLocation(call({ callId: 'c', name: 'edit', args: streamed(value) }))).toMatchObject({
      oldText: value.old_string, oldDone: true, newText: value.new_string, newDone: true,
    })
  })

  it('holds back a cut escape in streamed write content', () => {
    const value = { file_path: 'a.txt', content: 'one\ntwo' }
    const text = JSON.stringify(value)
    const cut = text.indexOf('\\n') + 1
    expect(followLocation(call({ callId: 'c', name: 'write', args: streamed(value, cut) }))).toEqual({ kind: 'write', path: 'a.txt', content: 'one' })
    expect(followLocation(call({ callId: 'c', name: 'write', args: streamed(value, cut + 1) }))).toEqual({ kind: 'write', path: 'a.txt', content: 'one\n' })
  })

  it('reads the window from result lines first, then offset and limit', () => {
    const args = streamed({ file_path: '/w/a.ts', offset: 10, limit: 5 })
    expect(followLocation(call({ callId: 'c', name: 'read', args }))).toEqual({ kind: 'read', path: '/w/a.ts', startLine: 10, endLine: 14 })
    const meta = { lines: [{ number: 10 }, { number: 11 }] }
    expect(followLocation(call({ callId: 'c', name: 'read', args, meta }))).toEqual({ kind: 'read', path: '/w/a.ts', startLine: 10, endLine: 11 })
    expect(followLocation(call({ callId: 'c', name: 'read', args: streamed({ file_path: 'b' }) }))).toEqual({ kind: 'read', path: 'b', startLine: 1, endLine: undefined })
  })

  it('ignores tools that do not touch one file', () => {
    expect(followLocation(call({ callId: 'c', name: 'bash', args: streamed({ file_path: 'a', command: 'ls' }) }))).toBeUndefined()
  })
})

describe('patchLocation', () => {
  const patch = [
    '*** Begin Patch',
    '*** Update File: src/a.ts',
    '@@ function a',
    ' keep',
    '-old one',
    '+new one',
    '@@ function b',
    '-old two',
    '+new two',
    '*** Add File: src/b.ts',
    '+hello',
    '+world',
    '*** End Patch',
  ].join('\n')

  it('never reports a partial header and moves to each file section as it completes', () => {
    const seen = new Set<string>()
    for (let cut = 0; cut <= patch.length; cut++) {
      const location = patchLocation(patch.slice(0, cut), cut === patch.length)
      if (location === undefined) continue
      expect(['src/a.ts', 'src/b.ts']).toContain(location.path)
      seen.add(`${location.kind}:${location.path}`)
    }
    expect([...seen]).toEqual(['path:src/a.ts', 'replace:src/a.ts', 'write:src/b.ts'])
  })

  it('types the latest hunk live and applies the complete hunks before it', () => {
    const cut = patch.indexOf('+new two') + '+new t'.length
    expect(patchLocation(patch.slice(0, cut), false)).toEqual({
      kind: 'replace', path: 'src/a.ts', seek: 'function b',
      oldText: 'old two', oldDone: false, newText: 'new t', newDone: false,
      applied: [{ seek: 'function a', oldText: 'keep\nold one', newText: 'keep\nnew one' }],
    })
  })

  it('keeps a partial marker line out of the hunk', () => {
    const cut = patch.indexOf('@@ function b') + 1
    const location = patchLocation(patch.slice(0, cut), false)
    expect(location).toMatchObject({ kind: 'replace', seek: 'function a', oldText: 'keep\nold one', newText: 'keep\nnew one' })
  })

  it('reads CRLF patches and the last section of a delete', () => {
    expect(patchLocation('*** Begin Patch\r\n*** Delete File: gone.ts\r\n*** End Patch', true)).toEqual({ kind: 'path', path: 'gone.ts' })
    expect(patchLocation('*** Begin Patch\r\n*** Update File: a\r\n-x\r\n+y\r\n*** End Patch', true)).toMatchObject({ oldText: 'x', newText: 'y', oldDone: true })
  })
})
