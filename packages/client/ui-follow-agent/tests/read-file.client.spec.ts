/** File reads for the pane: stat before bytes, byte and line caps, missing files, non-text bytes, and CRLF text. */
import { describe, expect, it, vi } from 'vitest'
import { readFollowFile, type FollowFilesRemote } from '../src/client/read-file.ts'

function remote(bytes: Uint8Array | 'missing'): FollowFilesRemote & { readBytes: ReturnType<typeof vi.fn> } {
  const readBytes = vi.fn(async () => ({ ok: true, value: { data: bytes === 'missing' ? new Uint8Array() : bytes } }))
  return {
    readBytes,
    workspaceFiles: {
      stat: vi.fn(async () => bytes === 'missing'
        ? { ok: false, error: { code: 'workspace-file/not-found' } }
        : { ok: true, value: { absolutePath: '/w/a', version: 'v', bytes: bytes.byteLength } }),
      readBytes,
    },
  } as never
}

const limits = { maxBytes: 64, maxLines: 3 }
const read = (r: FollowFilesRemote) => readFollowFile(r, 's' as never, '/w/a', limits, new AbortController().signal)
const utf8 = (text: string) => new TextEncoder().encode(text)

describe('readFollowFile', () => {
  it('reads UTF-8 text as LF', async () => {
    expect(await read(remote(utf8('a\r\nb\r\n')))).toEqual({ status: 'ready', text: 'a\nb\n' })
  })

  it('reports a missing file without reading bytes', async () => {
    const r = remote('missing')
    expect(await read(r)).toEqual({ status: 'missing' })
    expect(r.readBytes).not.toHaveBeenCalled()
  })

  it('checks the byte cap before reading', async () => {
    const r = remote(utf8('x'.repeat(65)))
    expect(await read(r)).toEqual({ status: 'too-large' })
    expect(r.readBytes).not.toHaveBeenCalled()
  })

  it('caps lines, counting a final newline as no extra line', async () => {
    expect(await read(remote(utf8('1\n2\n3\n')))).toMatchObject({ status: 'ready' })
    expect(await read(remote(utf8('1\n2\n3\n4')))).toEqual({ status: 'too-large' })
  })

  it('treats invalid UTF-8 and NUL bytes as unreadable', async () => {
    expect(await read(remote(new Uint8Array([0xff, 0xfe])))).toEqual({ status: 'unreadable' })
    expect(await read(remote(utf8('a\0b')))).toEqual({ status: 'unreadable' })
  })
})
