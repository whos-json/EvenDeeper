import { expect, it, vi } from 'vitest'
import { createKeepAwake } from '../src/keep-awake.ts'

it('holds one app-suspension blocker until released', () => {
  const blocker = { start: vi.fn(() => 7), stop: vi.fn() }
  const set = createKeepAwake(blocker)
  set(false)
  set(true)
  set(true)
  expect(blocker.start.mock.calls).toEqual([['prevent-app-suspension']])
  set(false)
  set(false)
  expect(blocker.stop.mock.calls).toEqual([[7]])
})
