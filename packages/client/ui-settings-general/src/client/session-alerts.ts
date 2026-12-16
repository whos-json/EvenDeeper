/** Desktop notifications and keep-awake requests that follow the Session status table and device preferences. */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { Behavior } from './behavior.ts'

/** Inputs for {@link followSessionAlerts}. */
export interface SessionAlertsOptions {
  /** Renderer whose focus suppresses notifications and whose title heads them. */
  view: Window
  /** Running state and pending interaction of every known Session. */
  status: ObservableSnapshot<SessionStatusSnapshot>
  /** Device preferences; `notify` and `awake` gate the two effects. */
  behavior: ObservableSnapshot<Behavior>
  /** Localized notification body for a finished Session or one awaiting input. */
  message(kind: 'finished' | 'input'): string
  /** Desktop power request; absent outside the Desktop carrier. */
  keepAwake?: (active: boolean) => void
}

/**
 * Notify on Session transitions while the window lacks focus, and hold a keep-awake request while any Session runs.
 * A Session first seen already running or waiting does not notify.
 * @param options - Status source, preferences, copy and the optional Desktop power request.
 * @returns Stops following and releases a held keep-awake request.
 */
export function followSessionAlerts(options: SessionAlertsOptions): () => void {
  const { view, status, behavior, message, keepAwake } = options
  let previous = status.getSnapshot()
  let awake = false
  const syncAwake = (): void => {
    const next = behavior.getSnapshot().awake && [...status.getSnapshot().values()].some(entry => entry.running === true)
    if (next === awake) return
    awake = next
    keepAwake?.(next)
  }
  const notify = (kind: 'finished' | 'input'): void => {
    if (!behavior.getSnapshot().notify || view.document.hasFocus()) return
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const notice = new Notification(view.document.title, { body: message(kind) })
    notice.onclick = () => { view.focus(); notice.close() }
  }
  const onStatus = (): void => {
    const next = status.getSnapshot()
    for (const [id, entry] of next) {
      const before = previous.get(id)
      if (before === undefined) continue
      if (before.running === true && entry.running === false) notify('finished')
      else if (before.pendingInteraction === undefined && entry.pendingInteraction !== undefined) notify('input')
    }
    previous = next
    syncAwake()
  }
  const stopStatus = status.subscribe(onStatus)
  const stopBehavior = behavior.subscribe(syncAwake)
  syncAwake()
  return () => {
    stopStatus()
    stopBehavior()
    if (awake) keepAwake?.(false)
  }
}
