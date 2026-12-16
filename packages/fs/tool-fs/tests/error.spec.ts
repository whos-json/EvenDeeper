/**
 * Unit tests for model-facing guarded-mutation diagnostics: normalized unread
 * failures, the stale-version remedy, code preservation, and passthrough.
 */

import { describe, expect, it } from 'vitest'
import { FsError } from '@deepseek-ai/dsh-fs'
import { homedir } from 'node:os'
import { remediateFsError } from '../src/error.ts'
import { homePathHint } from '../src/home-hint.ts'

describe('remediateFsError', () => {
  it('appends the re-read remedy to FS_STALE_VERSION, preserving the code and chaining the cause', () => {
    const original = new FsError('cannot edit "x": file changed since it was read', 'FS_STALE_VERSION')
    const remedied = remediateFsError(original, 'x')
    expect(remedied).toBeInstanceOf(FsError)
    expect(remedied.message).toBe('cannot edit "x": file changed since it was read — re-read the file, then retry')
    expect(remedied.code).toBe('FS_STALE_VERSION')
    expect(remedied.cause).toBe(original)
  })

  it('normalizes policy and provider FS_NOT_OBSERVED failures to one diagnostic', () => {
    const sources = [
      new FsError('edit requires reading "x" first', 'FS_NOT_OBSERVED'),
      new FsError('cannot overwrite existing "x" without reading it first', 'FS_NOT_OBSERVED'),
    ]
    const remedied = sources.map(error => remediateFsError(error, 'x'))
    expect(remedied.map(error => error.message)).toEqual([
      'cannot modify "x": file has not been read — read the file, then retry',
      'cannot modify "x": file has not been read — read the file, then retry',
    ])
    expect(remedied.map(error => error.code)).toEqual(['FS_NOT_OBSERVED', 'FS_NOT_OBSERVED'])
    expect(remedied.map(error => error.cause)).toEqual(sources)
  })

  it('leaves other FsError codes untouched', () => {
    const original = new FsError('no match anywhere', 'FS_EDIT_NOT_FOUND')
    expect(remediateFsError(original, 'x')).toBe(original)
  })

  it('names the real home folder for a missing path under another user home, locally only', () => {
    const original = new FsError('cannot edit "C:\\Users\\sawyer\\a.txt": not found', 'FS_NOT_FOUND')
    const remedied = remediateFsError(original, 'C:\\Users\\sawyer\\a.txt', {})
    expect(remedied.code).toBe('FS_NOT_FOUND')
    expect(remedied.message).toContain(`the user's home folder is ${homedir()}`)
    expect(remediateFsError(original, 'C:\\Users\\sawyer\\a.txt', { host: 'remote' as never })).toBe(original)
  })

  it('leaves non-FsError values untouched', () => {
    const original = new Error('boom')
    expect(remediateFsError(original, 'x')).toBe(original)
  })
})

describe('homePathHint', () => {
  it('suggests the real home for another user folder and stays silent otherwise', () => {
    expect(homePathHint('C:\\Users\\sawyer\\proj\\a.py', {}, 'C:\\Users\\jus'))
      .toBe(" (the user's home folder is C:\\Users\\jus; did you mean C:\\Users\\jus\\proj\\a.py?)")
    expect(homePathHint('/home/bob/x', {}, '/home/amy')).toBe(" (the user's home folder is /home/amy; did you mean /home/amy/x?)")
    expect(homePathHint('C:\\Users\\JUS\\a', {}, 'C:\\Users\\jus')).toBe('')
    expect(homePathHint('C:\\Users\\Public\\a', {}, 'C:\\Users\\jus')).toBe('')
    expect(homePathHint('D:\\work\\a', {}, 'C:\\Users\\jus')).toBe('')
  })
})
