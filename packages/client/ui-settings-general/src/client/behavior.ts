import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

/** Initial per-device preferences. */
export const defaults = { duration: true, wrap: true, motion: false, chime: false, notify: false, awake: false, thinking: true, changes: true, ctrlSend: false }
/** Stored preferences, validated on read. */
export type Behavior = typeof defaults
const key = 'evendeeper.behavior.v1'

/** Device behavior preferences: the observable store, a persisting setter and listener cleanup. */
export interface BehaviorControl {
  store: ReturnType<typeof createSnapshotStore<Behavior>>
  set(field: keyof Behavior, enabled: boolean): void
  dispose(): void
}

/**
 * Mirror device preferences to document presentation and completion feedback.
 * @param view - Renderer owning the settings and event listeners.
 * @returns Observable values, storage-backed mutations and listener cleanup.
 */
export function installBehavior(view: Window): BehaviorControl {
  const read = (): Behavior => {
    const result = { ...defaults }
    let saved: Partial<Record<keyof Behavior, unknown>> | null = null
    try {
      saved = JSON.parse(view.localStorage.getItem(key) ?? '{}') as Partial<Record<keyof Behavior, unknown>> | null
    } catch (_storageError) { /* Unavailable or malformed storage uses the built-in defaults. */ }
    for (const field of Object.keys(defaults) as (keyof Behavior)[]) {
      const value = saved?.[field]
      if (typeof value === 'boolean') result[field] = value
    }
    return result
  }
  const store = createSnapshotStore(read())
  const root = view.document.documentElement
  const present = (value: Behavior) => {
    root.toggleAttribute('data-even-hide-duration', !value.duration)
    root.toggleAttribute('data-even-nowrap', !value.wrap)
    root.toggleAttribute('data-even-reduce-motion', value.motion)
    root.toggleAttribute('data-even-hide-thinking', !value.thinking)
    root.toggleAttribute('data-even-hide-changes', !value.changes)
    root.toggleAttribute('data-even-ctrl-enter-send', value.ctrlSend)
  }
  present(store.getSnapshot())
  let audio: AudioContext | undefined
  function play(context: AudioContext) {
    if (context.state === 'suspended') void context.resume().catch(() => {})
    const note = context.createOscillator()
    const gain = context.createGain()
    const t = context.currentTime
    note.frequency.setValueAtTime(660, t)
    note.frequency.setValueAtTime(880, t + 0.1)
    gain.gain.setValueAtTime(0.001, t)
    gain.gain.exponentialRampToValueAtTime(0.035, t + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32)
    note.connect(gain).connect(context.destination)
    note.start(t)
    note.stop(t + 0.33)
  }
  function sound() {
    if (typeof AudioContext === 'undefined') return
    try {
      play(audio ??= new AudioContext())
    } catch (_audioError) { /* Audio output is optional on headless clients. */ }
  }
  const done = () => {
    if (store.getSnapshot().chime && !view.document.hasFocus()) sound()
  }
  const refresh = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return
    const value = read()
    store.set(value)
    present(value)
  }
  view.addEventListener('storage', refresh)
  view.addEventListener('evendeeper:completed', done)
  return {
    store,
    set(field: keyof Behavior, enabled: boolean) {
      const next = { ...store.getSnapshot(), [field]: enabled }
      view.localStorage.setItem(key, JSON.stringify(next))
      store.set(next)
      present(next)
      if (field === 'chime' && enabled) sound()
      if (field === 'notify' && enabled && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void Notification.requestPermission().catch(() => {})
      }
    },
    dispose() {
      view.removeEventListener('storage', refresh)
      view.removeEventListener('evendeeper:completed', done)
      if (audio) void audio.close().catch(() => {})
      present(defaults)
    },
  }
}
