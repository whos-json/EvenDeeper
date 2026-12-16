/** The instructionFiles Remote over real temporary directories. */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, describe, expect, it } from 'vitest'
import { InstructionFiles } from '../src/index.ts'
import type { InstructionFileKind } from '../src/types.ts'

const SESSION = 'session-1' as SessionId
const signal = new AbortController().signal
const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

/** A home, a repository with a nested workspace, and the service over them. */
async function bench(maxBytes = 1024) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-instructions-'))
  const ctx = new Context()
  cleanups.push(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const repo = join(root, 'repo')
  const workspace = join(repo, 'packages', 'app')
  await mkdir(join(repo, '.git'), { recursive: true })
  await mkdir(workspace, { recursive: true })
  const userFile = join(root, 'home', 'AGENTS.md')
  ctx.provide('workspaceFiles', {
    scopeOf: (id: SessionId) => Promise.resolve(id === SESSION ? { sessionId: id, workspaceRoot: workspace } : undefined),
  } as never)
  const service = new InstructionFiles(ctx, { userFile, maxBytes })
  return { root, repo, workspace, userFile, service }
}

describe('instructionFiles Remote', () => {
  it('publishes read and write', async () => {
    const { service } = await bench()
    expect(service.typertRemote.namespace).toBe('instructionFiles')
    expect(remoteMethods(service).map(method => method.method)).toEqual(['read', 'write'])
  })

  it('reads the user file alone without a Session, and missing files as empty', async () => {
    const { service, userFile } = await bench()
    expect(await service.read(undefined, signal)).toEqual({
      files: [{ kind: 'user', absolutePath: userFile, exists: false, text: '', version: '' }],
    })
    expect((await service.read('unknown' as SessionId, signal)).files.map(file => file.kind)).toEqual(['user'])
  })

  it('places the project files at the nearest ancestor holding .git', async () => {
    const { service, repo } = await bench()
    await writeFile(join(repo, 'EVENDEEPER.md'), '# Shared\n')
    const { files } = await service.read(SESSION, signal)
    expect(files.map(file => [file.kind, file.absolutePath, file.exists, file.text])).toEqual([
      ['user', expect.any(String), false, ''],
      ['project', join(repo, 'EVENDEEPER.md'), true, '# Shared\n'],
      ['local', join(repo, 'EVENDEEPER.local.md'), false, ''],
    ])
    expect(files[1]!.version).not.toBe('')
  })

  it('falls back to the workspace root when no ancestor holds .git', async () => {
    const { service, repo, workspace } = await bench()
    await rm(join(repo, '.git'), { recursive: true })
    const { files } = await service.read(SESSION, signal)
    expect(files[2]!.absolutePath).toBe(join(workspace, 'EVENDEEPER.local.md'))
  })

  it('creates the user file and its directory, then writes under the read version', async () => {
    const { service, userFile } = await bench()
    const created = await service.write(undefined, 'user', 'Be brief.\n', '', signal)
    expect(created).toMatchObject({ ok: true, file: { exists: true, text: 'Be brief.\n' } })
    expect(await readFile(userFile, 'utf8')).toBe('Be brief.\n')
    const version = (await service.read(undefined, signal)).files[0]!.version
    expect(created.file.version).toBe(version)
    const updated = await service.write(undefined, 'user', 'Be thorough.\n', version, signal)
    expect(updated.ok).toBe(true)
    expect(await readFile(userFile, 'utf8')).toBe('Be thorough.\n')
  })

  it('refuses a write when the file changed since it was read, leaving it untouched', async () => {
    const { service, repo } = await bench()
    const { files } = await service.read(SESSION, signal)
    await writeFile(join(repo, 'EVENDEEPER.local.md'), 'edited elsewhere')
    const result = await service.write(SESSION, 'local', 'mine', files[2]!.version, signal)
    expect(result).toMatchObject({ ok: false, reason: 'conflict', file: { exists: true, text: 'edited elsewhere' } })
    expect(await readFile(join(repo, 'EVENDEEPER.local.md'), 'utf8')).toBe('edited elsewhere')
  })

  it('refuses an unknown kind, an oversized text, and a project file without a Session', async () => {
    const { service, userFile } = await bench(8)
    await expect(service.write(undefined, 'secrets' as InstructionFileKind, 'x', '', signal))
      .rejects.toMatchObject({ code: 'gateway/bad-request' })
    await expect(service.write(undefined, 'user', '123456789', '', signal))
      .rejects.toMatchObject({ code: 'instruction-file/too-large', details: { limit: 8 } })
    await expect(service.write(undefined, 'project', 'x', '', signal))
      .rejects.toMatchObject({ code: 'instruction-file/no-project' })
    await expect(service.write('unknown' as SessionId, 'local', 'x', '', signal))
      .rejects.toMatchObject({ code: 'instruction-file/no-project' })
    await expect(readFile(userFile)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('refuses to read a file over the cap or one that is not UTF-8', async () => {
    const { service, userFile } = await bench(8)
    await mkdir(join(userFile, '..'), { recursive: true })
    await writeFile(userFile, '123456789')
    await expect(service.read(undefined, signal)).rejects.toMatchObject({ code: 'instruction-file/too-large' })
    await writeFile(userFile, Buffer.from([0xff, 0xfe, 0x00]))
    await expect(service.read(undefined, signal)).rejects.toMatchObject({ code: 'instruction-file/not-text' })
  })
})
