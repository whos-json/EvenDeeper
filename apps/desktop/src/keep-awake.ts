/** One application-suspension blocker held on behalf of the product window. */
import type { PowerSaveBlocker } from 'electron'

/**
 * Create the holder the keep-awake IPC drives.
 * @param blocker - Electron power save blocker.
 * @returns Sets whether the blocker is held; repeating the current value changes nothing.
 */
export function createKeepAwake(blocker: Pick<PowerSaveBlocker, 'start' | 'stop'>): (active: boolean) => void {
  let id: number | undefined
  return (active) => {
    if (active && id === undefined) id = blocker.start('prevent-app-suspension')
    else if (!active && id !== undefined) {
      blocker.stop(id)
      id = undefined
    }
  }
}
