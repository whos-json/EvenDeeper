// @vitest-environment jsdom
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import { afterEach, expect, it, vi } from 'vitest'
import { defaults, type Behavior } from '../src/client/behavior.ts'
import { followSessionAlerts } from '../src/client/session-alerts.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type SessionId = SessionStatusSnapshot extends ReadonlyMap<infer K, SessionStatus> ? K : never
const id = 's1' as SessionId
const entry = (patch: Partial<SessionStatus>): SessionStatus => ({
  running: false, pendingInteraction: undefined, completionUnread: false, completionFailed: false, ...patch,
})
const table = (patch: Partial<SessionStatus>): SessionStatusSnapshot => new Map([[id, entry(patch)]])

function setup(preferences: Partial<Behavior>) {
  const shown: { title: string; body: string | undefined }[] = []
  vi.stubGlobal('Notification', class {
    static permission = 'granted'
    onclick: (() => void) | null = null
    constructor(title: string, options?: NotificationOptions) { shown.push({ title, body: options?.body }) }
    close() {}
  })
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const status = createSnapshotStore<SessionStatusSnapshot>(table({ running: true }))
  const behavior = createSnapshotStore<Behavior>({ ...defaults, ...preferences })
  const keepAwake = vi.fn()
  const stop = followSessionAlerts({ view: window, status, behavior, message: kind => kind, keepAwake })
  return { shown, status, behavior, keepAwake, stop }
}

it('notifies on finish and on a new pending interaction only while enabled and unfocused', () => {
  const { shown, status, behavior, stop } = setup({ notify: true })
  status.set(table({ running: false }))
  status.set(table({ running: false, pendingInteraction: { key: 'k', kind: 'approval', sessionId: id } as never }))
  expect(shown.map(item => item.body)).toEqual(['finished', 'input'])
  behavior.set({ ...defaults, notify: false })
  status.set(table({ running: true }))
  status.set(table({ running: false }))
  expect(shown).toHaveLength(2)
  stop()
})

it('holds keep-awake while a Session runs and releases it on stop', () => {
  const { status, behavior, keepAwake, stop } = setup({ awake: true })
  expect(keepAwake.mock.calls).toEqual([[true]])
  status.set(table({ running: false }))
  status.set(table({ running: true }))
  behavior.set({ ...defaults, awake: false })
  behavior.set({ ...defaults, awake: true })
  stop()
  expect(keepAwake.mock.calls).toEqual([[true], [false], [true], [false], [true], [false]])
})
