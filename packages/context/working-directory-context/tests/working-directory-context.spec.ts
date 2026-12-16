import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { release, tmpdir, version } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import type { ToolExecHostService } from '@deepseek-ai/dsh-tool-exec-host'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as WorkingDirectoryContext from '@deepseek-ai/dsh-working-directory-context'

const line = (directory: string): string => `Current working directory: ${JSON.stringify(directory)}.`

async function fixture(config?: WorkingDirectoryContext.Config) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-working-directory-context-')))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { includeRuntimeContext: config !== undefined } })
    await ctx.plugin(LocalFileSystem, { cwd: root })
    await ctx.plugin(WorkingDirectory, {})
    const contextFiber = ctx.plugin(WorkingDirectoryContext, config)
    await contextFiber
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(brandString<SessionId>('directory-context'), {}, { cwd: root })
    return {
      ctx, root, agent, contextFiber,
      assemble: () => ctx.systemPrompt.assemble({ agent, scope: agent }),
      async [Symbol.asyncDispose]() {
        await ctx.fiber.dispose()
        await rm(root, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
    throw error
  }
}

describe('working-directory runtime context', () => {
  it('provides required user context instead of a system-prompt directory, including recovery during assembly', async () => {
    await using f = await fixture()
    const child = join(f.root, 'temporary')
    await mkdir(child)
    await f.ctx.workingDirectory.set(f.agent, child)
    await rm(child, { recursive: true })
    const assembly = await f.assemble()
    expect(renderContextSnapshot(assembly)).toContain(line(f.root))
    expect(renderPrompt(assembly)).not.toContain(f.root)
    expect(renderContextSnapshot(await f.ctx.systemPrompt.assemble())).toBe('')
  })

  it.each(['remove', 'replace'] as const)('retains required current-directory context after an assembly transform can %s it', async (change) => {
    await using f = await fixture()
    f.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      const assembled = await next()
      return {
        ...assembled,
        contexts: change === 'remove' ? [] : [{ name: 'working-directory:current', text: 'outdated directory' }],
      }
    })
    const assembled = await f.assemble()
    expect(assembled.contexts).toEqual([{ name: 'working-directory:current', text: line(f.root), interpolate: false }])
    expect(renderPrompt(assembled)).not.toContain(f.root)
  })

  it.each([false, true])('renders variable-looking directory names literally after context removal is %s', async (removeContext) => {
    await using f = await fixture()
    const directory = join(f.root, '{{project}}-{{unknown}}-{{malformed-name}}')
    await mkdir(directory)
    f.ctx.systemPrompt.variable('project', () => 'wrong-directory')
    if (removeContext) {
      f.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => ({ ...await next(), contexts: [] }))
    }
    await f.ctx.workingDirectory.set(f.agent, directory)
    const assembly = await f.assemble()
    expect(renderContextSnapshot(assembly)).toContain(line(directory))
    expect(renderContextSnapshot(assembly)).not.toContain('wrong-directory')
  })

  it('names the committed directory to a Session restored from a log whose change notice could not be queued', async () => {
    await using f = await fixture()
    const child = join(f.root, 'child')
    await mkdir(child)
    const inject = vi.spyOn(f.agent, 'inject').mockImplementation(() => { throw new Error('inbox unavailable') })
    const warn = vi.spyOn(f.ctx.logger, 'warn').mockImplementation(() => {})
    try {
      await f.ctx.workingDirectory.set(f.agent, child)
    } finally {
      inject.mockRestore()
      warn.mockRestore()
    }
    const restored = await f.ctx.agents.create({
      sessionId: brandString<SessionId>('notice-failure-restored'),
      seed: f.agent.session.snapshotEvents(),
      meta: { cwd: f.root },
    })
    try {
      expect(renderContextSnapshot(await f.ctx.systemPrompt.assemble({ agent: restored.agent, scope: restored.agent })))
        .toContain(line(child))
    } finally {
      await restored.dispose()
    }
  })

  it('names the original project to a Session whose log holds a directory change an earlier release stored', async () => {
    await using f = await fixture()
    const stored = join(f.root, 'stored')
    await mkdir(stored)
    f.agent.session.append('working-directory/change', { cwd: stored })
    // The model's history still names the stored directory; the next request names the project.
    expect(renderContextSnapshot(await f.assemble())).toContain(line(f.root))
  })

  it.each([
    ['the selected host\'s directory while the model cannot switch hosts', false, true, '/srv/app'],
    ['the Session\'s directory while the model can switch hosts', true, true, undefined],
    ['the Session\'s directory while this machine is selected', false, false, undefined],
    ['the Session\'s directory without the tool-exec-host service', undefined, true, undefined],
  ] as const)('names %s', async (_name, allowHostSwitch, select, hostDirectory) => {
    await using f = await fixture()
    if (allowHostSwitch !== undefined) f.ctx.provide('toolExecHosts', { allowHostSwitch } satisfies Pick<ToolExecHostService, 'allowHostSwitch'>)
    if (select) f.agent.session.append('workspace-root/change', { cwd: f.root, host: { id: 'build', cwd: '/srv/app' } })
    // The entry restored after a transform that removes it names the same directory.
    f.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => ({ ...await next(), contexts: [] }))
    expect((await f.assemble()).contexts).toEqual([
      { name: 'working-directory:current', text: line(hostDirectory ?? f.root), interpolate: false },
    ])
  })

  it('removes the entry and stops validating the directory when the plugin is disposed', async () => {
    await using f = await fixture()
    expect((await f.assemble()).contexts.map(entry => entry.name)).toEqual(['working-directory:current'])
    await f.contextFiber.dispose()
    const ensure = vi.spyOn(f.ctx.workingDirectory, 'ensure')
    try {
      expect((await f.assemble()).contexts).toEqual([])
      expect(ensure).not.toHaveBeenCalled()
    } finally {
      ensure.mockRestore()
    }
  })

  it('fails an assembly during which the plugin is disposed', async () => {
    await using f = await fixture()
    f.ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      await f.contextFiber.dispose()
      return next()
    })
    await expect(f.assemble()).rejects.toMatchObject({
      name: 'WorkingDirectoryError',
      code: 'WORKING_DIRECTORY_UNAVAILABLE',
      message: 'working-directory context disposed',
    })
  })

  it('omits the environment entry unless enabled', async () => {
    await using f = await fixture()
    expect((await f.assemble()).contexts.map(context => context.name)).toEqual(['working-directory:current'])
  })

  it('adds platform, OS version and a stable Claude Code style git snapshot of the Session directory when enabled', async () => {
    await using f = await fixture({ environment: true, gitStatusLines: 2, gitCommits: 2 })
    const outside = renderContextSnapshot(await f.assemble())
    expect(outside).toContain(`Platform: ${process.platform}. OS version: ${version()} ${release()}.`)
    expect(outside).toContain('Is a git repository: no (or git is unavailable).')

    const repo = join(f.root, 'repo')
    await mkdir(repo)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' })
    git('init', '-q', '-b', 'trunk')
    for (const message of ['First', 'Second "quoted"', 'Third']) {
      git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', message)
    }
    git('branch', 'main')
    for (const file of ['a.txt', 'b.txt', 'c.txt']) await writeFile(join(repo, file), file)
    await f.ctx.workingDirectory.set(f.agent, repo)
    const snapshot = renderContextSnapshot(await f.assemble())
    expect(snapshot).toContain('Is a git repository: yes.\nGit snapshot at session start (not updated as you work):\nCurrent branch: trunk\nMain branch: main\nStatus:\n?? a.txt\n?? b.txt\n... and 1 more\nRecent commits:\n')
    expect(snapshot).toMatch(/Recent commits:\n[0-9a-f]+ Third\n[0-9a-f]+ Second "quoted"/)
    expect(snapshot).not.toContain(' First')
    // The snapshot is taken once per directory, so later edits do not change the runtime context.
    await writeFile(join(repo, 'd.txt'), 'd')
    expect(renderContextSnapshot(await f.assemble())).toBe(snapshot)
  })

  it('lets an agent-scoped instance turn the entry on over a deployment instance that has it off', async () => {
    await using f = await fixture({})
    await f.agent.ctx.plugin(WorkingDirectoryContext, { environment: true })
    // Remount the deployment instance so its assembly listener runs outside the agent-scoped one.
    await f.contextFiber.dispose()
    await f.ctx.plugin(WorkingDirectoryContext, {})
    const snapshot = renderContextSnapshot(await f.assemble())
    expect(snapshot).toContain(`Platform: ${process.platform}.`)
    expect(snapshot).toContain('Is a git repository: no (or git is unavailable).')
    expect(snapshot.split(line(f.root))).toHaveLength(2)
  })

  it('reports a clean tree without a main branch or commits', async () => {
    await using f = await fixture({ environment: true })
    const repo = join(f.root, 'empty')
    await mkdir(repo)
    execFileSync('git', ['init', '-q', '-b', 'work'], { cwd: repo, stdio: 'ignore' })
    await f.ctx.workingDirectory.set(f.agent, repo)
    const snapshot = renderContextSnapshot(await f.assemble())
    expect(snapshot).toContain('Current branch: work\nStatus: clean\nRecent commits: none')
    expect(snapshot).not.toContain('Main branch:')
  })
})
