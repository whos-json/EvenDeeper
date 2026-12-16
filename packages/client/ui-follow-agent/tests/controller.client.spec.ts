/**
 * One Session's follow state: off by default, jumping to the latest call when turned on, frozen on the shown call
 * while off, reloading a file after a call finished, and dropping stale reads.
 */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { FollowController, type FollowReadFile } from '../src/client/controller.ts'
import type { FollowCall, FollowSnapshot } from '../src/client/definition.ts'
import type { FollowFile } from '../src/client/view-model.ts'
import { call, streamed } from './support.client.ts'

function setup(files: Record<string, FollowFile> = {}) {
  const target = createSnapshotStore<FollowSnapshot | undefined>({ current: undefined })
  const readFile = vi.fn<FollowReadFile>(async path => files[path] ?? { status: 'missing' })
  const controller = new FollowController({ target, readFile, maxBytes: () => 1000 })
  const publish = (current: FollowCall) => { target.set({ current }) }
  return { target, readFile, controller, publish, flush: () => new Promise(resolve => setTimeout(resolve, 0)) }
}

const write = (callId: string, path: string, content: string, phase: FollowCall['phase'] = 'streaming') =>
  call({ callId, name: 'write', args: streamed({ file_path: path, content }), phase })

describe('FollowController', () => {
  it('is off by default and shows nothing until following starts, then jumps to the latest call', async () => {
    const { controller, publish, flush } = setup()
    expect(controller.following.getSnapshot()).toBe(false)
    publish(write('w1', 'a.txt', 'hi'))
    expect(controller.view.getSnapshot().status).toBe('idle')
    controller.setFollowing(true)
    await flush()
    expect(controller.view.getSnapshot()).toMatchObject({ status: 'ready', path: 'a.txt', inserted: 'hi', callId: 'w1' })
  })

  it('switches files as the agent moves on, and stays on the shown call while not following', async () => {
    const { controller, publish, flush } = setup({ 'b.txt': { status: 'ready', text: 'old\n' } })
    controller.setFollowing(true)
    publish(write('w1', 'a.txt', 'hi'))
    await flush()
    publish(write('w2', 'b.txt', 'new'))
    await flush()
    expect(controller.view.getSnapshot()).toMatchObject({ path: 'b.txt', removed: 'old', inserted: 'new' })
    controller.setFollowing(false)
    publish(write('w2', 'b.txt', 'newer'))
    expect(controller.view.getSnapshot().inserted).toBe('newer')
    publish(write('w3', 'c.txt', 'other'))
    await flush()
    expect(controller.view.getSnapshot()).toMatchObject({ path: 'b.txt', callId: 'w2' })
    controller.setFollowing(true)
    await flush()
    expect(controller.view.getSnapshot()).toMatchObject({ path: 'c.txt', callId: 'w3' })
  })

  it('reloads the file once a call finished and keeps the previous view meanwhile', async () => {
    const files: Record<string, FollowFile> = {}
    const { controller, publish, readFile, flush } = setup(files)
    controller.setFollowing(true)
    publish(write('w1', 'a.txt', 'hello'))
    await flush()
    files['a.txt'] = { status: 'ready', text: 'hello\n' }
    publish(write('w1', 'a.txt', 'hello', 'done'))
    expect(controller.view.getSnapshot()).toMatchObject({ status: 'ready', phase: 'streaming' })
    await flush()
    expect(controller.view.getSnapshot()).toMatchObject({ status: 'ready', phase: 'done', before: 'hello', inserted: null })
    expect(readFile).toHaveBeenCalledTimes(2)
    publish(write('w1', 'a.txt', 'hello', 'done'))
    expect(readFile).toHaveBeenCalledTimes(2)
  })

  it('drops a read the next file superseded and reports a rejected read as unreadable', async () => {
    const { controller, publish, readFile, flush } = setup()
    let first: AbortSignal | undefined
    readFile.mockImplementationOnce(async (_path, signal) => {
      first = signal
      await new Promise(resolve => setTimeout(resolve, 5))
      return { status: 'ready', text: 'stale' }
    })
    readFile.mockImplementationOnce(async () => { throw new Error('transport') })
    controller.setFollowing(true)
    publish(write('w1', 'a.txt', 'x'))
    publish(call({ callId: 'e1', name: 'edit', args: streamed({ file_path: 'b.txt', old_string: 'a', new_string: 'b' }) }))
    await new Promise(resolve => setTimeout(resolve, 10))
    await flush()
    expect(controller.view.getSnapshot()).toMatchObject({ path: 'b.txt', status: 'unreadable' })
    expect(first?.aborted).toBe(true)
  })

  it('stops reacting once disposed', () => {
    const { controller, publish, readFile } = setup()
    controller.setFollowing(true)
    controller.dispose()
    publish(write('w1', 'a.txt', 'x'))
    expect(readFile).not.toHaveBeenCalled()
  })
})
