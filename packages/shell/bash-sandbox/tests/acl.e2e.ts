/**
 * Real-backend end-to-end on Windows: LocalSandboxProvider (win32 chain → the
 * windows-acl runner), SandboxPolicyService, and SandboxBashExecutor with the
 * Git for Windows `bash.exe`. Git Bash cannot start under the restricted token,
 * so confined modes fail closed and only danger-full-access spawns it.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { findGitBash } from '@deepseek-ai/dsh-bash-local'
import { LocalSandboxProvider } from '@deepseek-ai/dsh-sandbox-local'
import { SandboxPolicyService } from '@deepseek-ai/dsh-sandbox-policy'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import type { ShellRunResult } from '@deepseek-ai/dsh-shell'
import { SandboxBashExecutor } from '../src/index.ts'

describe.skipIf(process.platform !== 'win32' || findGitBash() === undefined)('bash-sandbox Git Bash under the windows-acl runner', () => {
  let scratchRoot!: string
  let writableDir!: string
  let executor!: SandboxBashExecutor

  /** Run one command under `policy`; paths go to bash in `C:/...` form. */
  async function run(command: string, policy: SandboxExecutionPolicy): Promise<ShellRunResult> {
    return (await executor.execute(executor.resolve({ command, sandboxPolicy: policy }))).result()
  }
  const posix = (path: string): string => path.replaceAll('\\', '/')

  beforeAll(async () => {
    scratchRoot = mkdtempSync(join(homedir(), 'dsh-bash-sandbox-e2e-'))
    writableDir = join(scratchRoot, 'writable')
    mkdirSync(writableDir)

    const ctx = new Context()
    await ctx.plugin(LocalSandboxProvider, {})
    await ctx.plugin(PersistedSessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SandboxPolicyService, { mode: 'workspace-write', workspaceRoot: writableDir })
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(SandboxBashExecutor, {})
    executor = ctx.shell as SandboxBashExecutor
  })

  afterAll(() => {
    rmSync(scratchRoot, { recursive: true, force: true })
  })

  it('danger-full-access runs Git Bash unconfined with POSIX quoting intact', async () => {
    const result = await run(`echo "it's a 'test'" | tee '${posix(writableDir)}/full.txt' | wc -c`, { mode: 'danger-full-access', workspaceRoot: writableDir })
    expect(result.exitCode, `stderr: ${result.stderr.text}`).toBe(0)
    expect(result.stdout.text.trim()).toBe('14')
    expect(result.sandbox).toEqual({ mode: 'danger-full-access', denied: false })
  }, 60_000)

  it.each(['workspace-write', 'read-only'] as const)('%s fails closed with SANDBOX_UNAVAILABLE before spawning', async (mode) => {
    await expect(run(`echo x > '${posix(writableDir)}/${mode}.txt'`, { mode, workspaceRoot: writableDir }))
      .rejects.toMatchObject({ code: 'SANDBOX_UNAVAILABLE', message: expect.stringContaining('Git Bash cannot start') })
    expect(existsSync(join(writableDir, `${mode}.txt`))).toBe(false)
  }, 60_000)
})
