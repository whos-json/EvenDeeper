import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LocalBashExecutor, candidateGitBashPaths, findGitBash, resolveBashPath } from '@deepseek-ai/dsh-bash-local'
import type { ShellProgram } from '@deepseek-ai/dsh-shell'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'

describe('LocalBashExecutor.program', () => {
  it('identifies the resolved bash dialect', async () => {
    const ctx = new Context()
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(LocalBashExecutor)
    try {
      expect(ctx.shell.program).toEqual({ dialect: 'bash', executable: resolveBashPath() })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it.skipIf(process.platform === 'win32')('drives the spawned executable from the declared program', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-program-shell-'))
    const executable = join(dir, 'custom-shell')
    writeFileSync(executable, '#!/bin/sh\nprintf program-driven\n', { mode: 0o755 })
    class ProgrammedExecutor extends LocalBashExecutor {
      override get program(): ShellProgram { return { dialect: 'bash', executable } }
    }
    const ctx = new Context()
    try {
      await ctx.plugin(LocalSubprocessRuntime)
      await ctx.plugin(ProgrammedExecutor)
      const result = await (await ctx.shell.execute(ctx.shell.resolve({ command: 'ignored' }))).result()
      expect(result.stdout.text).toBe('program-driven')
      expect(result.exitCode).toBe(0)
    } finally {
      await ctx.fiber.dispose()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('resolveBashPath', () => {
  const env = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', PATH: 'C:\\Windows\\System32;D:\\tools\\Git\\cmd' }

  it('lists Git for Windows installs and Git PATH folders, never the WSL launcher', () => {
    expect(candidateGitBashPaths(env)).toEqual([
      'C:\\Program Files\\Git\\bin\\bash.exe',
      'C:\\Users\\u\\AppData\\Local\\Programs\\Git\\bin\\bash.exe',
      'D:\\tools\\Git\\bin\\bash.exe',
    ])
  })

  it('finds the first existing candidate, or none', () => {
    expect(findGitBash(env, path => path.startsWith('D:'))).toBe('D:\\tools\\Git\\bin\\bash.exe')
    expect(findGitBash(env, () => false)).toBeUndefined()
  })

  it('trusts a configured path and uses PATH bash off Windows', () => {
    expect(resolveBashPath('/opt/bash', env, 'win32')).toBe('/opt/bash')
    expect(resolveBashPath(undefined, env, 'linux')).toBe('bash')
  })
})
