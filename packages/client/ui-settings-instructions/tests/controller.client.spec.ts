/** The page's drafts follow Host reads and writes, including a refused write. */

import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { InstructionsController, type InstructionFilesRemote } from '../src/client/instructions-controller.ts'
import type { InstructionFileView } from '../src/types.ts'

const SESSION = 'session-1' as SessionId

function file(kind: InstructionFileView['kind'], text: string, version = `v-${text}`): InstructionFileView {
  return { kind, absolutePath: `/p/${kind}.md`, exists: text !== '', text, version: text === '' ? '' : version }
}

function bench(currentSession: () => SessionId | undefined = () => SESSION) {
  const read = vi.fn<InstructionFilesRemote['read']>(async () => ({
    ok: true, value: { files: [file('user', 'u'), file('project', ''), file('local', 'l')] },
  }))
  const write = vi.fn<InstructionFilesRemote['write']>(async (_session, kind, text) => ({
    ok: true, value: { ok: true, file: file(kind, text) },
  }))
  const controller = new InstructionsController({ read, write }, currentSession)
  return { controller, read, write, state: () => controller.store.getSnapshot() }
}

describe('InstructionsController', () => {
  it('reads the files of the Session shown in the main view', async () => {
    const { controller, read, state } = bench()
    expect(state().status).toBe('loading')
    await controller.load()
    expect(read).toHaveBeenCalledWith(SESSION)
    expect(state().status).toBe('ready')
    expect(state().files.map(entry => [entry.file.kind, entry.draft])).toEqual([['user', 'u'], ['project', ''], ['local', 'l']])
  })

  it('saves one draft under the version it read and adopts the written file', async () => {
    const { controller, write, state } = bench()
    await controller.load()
    controller.edit('project', '# New')
    await controller.save('project')
    expect(write).toHaveBeenCalledWith(SESSION, 'project', '# New', '')
    const project = state().files[1]!
    expect(project).toMatchObject({ draft: '# New', saving: false, conflict: false, file: { text: '# New', version: 'v-# New' } })
  })

  it('keeps the draft and reports a conflict until a reload replaces it', async () => {
    const { controller, write, read, state } = bench()
    await controller.load()
    controller.edit('local', 'mine')
    write.mockResolvedValueOnce({ ok: true, value: { ok: false, reason: 'conflict', file: file('local', 'theirs') } })
    await controller.save('local')
    expect(state().files[2]).toMatchObject({ draft: 'mine', conflict: true, file: { text: 'l' } })
    read.mockResolvedValueOnce({ ok: true, value: { files: [file('user', 'u'), file('project', ''), file('local', 'theirs')] } })
    await controller.load()
    expect(state().files[2]).toMatchObject({ draft: 'theirs', conflict: false })
  })

  it.each(['refused', 'rejected'] as const)('keeps the draft after a %s write', async (failure) => {
    const { controller, write, state } = bench()
    await controller.load()
    controller.edit('user', 'draft')
    if (failure === 'refused') write.mockResolvedValueOnce({ ok: false, error: { code: 'instruction-file/too-large', message: 'big', details: { limit: 1 } } as never })
    else write.mockRejectedValueOnce(new Error('Disconnected'))
    await controller.save('user')
    expect(state().files[0]).toMatchObject({ draft: 'draft', failed: true, saving: false, file: { text: 'u' } })
    controller.edit('user', 'draft 2')
    expect(state().files[0]!.failed).toBe(false)
  })

  it('discards drafts and reports a failed read', async () => {
    const { controller, read, state } = bench(() => undefined)
    await controller.load()
    expect(read).toHaveBeenCalledWith(undefined)
    controller.edit('user', 'changed')
    controller.discard()
    expect(state().files[0]!.draft).toBe('u')
    read.mockResolvedValueOnce({ ok: false, error: { code: 'gateway/internal', message: 'down', details: {} } as never })
    await controller.load()
    expect(state().status).toBe('failed')
  })
})
