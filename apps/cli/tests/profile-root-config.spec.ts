import { mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PROFILE_ROOT_FILENAME, writeProfileRootConfig } from '../src/profile-boot.ts'

describe('writeProfileRootConfig', () => {
  it('leaves an unchanged root config untouched so a concurrent launch never reads a truncated file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-root-'))
    writeProfileRootConfig(dir)
    const target = join(dir, PROFILE_ROOT_FILENAME)
    const past = new Date(2000, 0, 1)
    utimesSync(target, past, past)
    writeProfileRootConfig(dir)
    expect(statSync(target).mtime.getTime()).toBe(past.getTime())
  })

  it('replaces a stale root config and leaves no temporary file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-root-'))
    writeFileSync(join(dir, PROFILE_ROOT_FILENAME), '{}\n')
    writeProfileRootConfig(dir)
    expect(readFileSync(join(dir, PROFILE_ROOT_FILENAME), 'utf8')).toMatch(/^# dsh profile root/)
    expect(readdirSync(dir)).toEqual([PROFILE_ROOT_FILENAME])
  })
})
