/**
 * One Session's follow state outside React: whether the pane follows, which call it shows, the loaded file, and the
 * render model it publishes.
 *
 * While following, every change of the target's tracked call rebuilds the view. While not following, the pane keeps
 * the call it showed and still takes that call's own updates, but never switches to another call. A file loads once
 * per path; a call that finished loads it again, so the view shows what is on disk after the tool ran.
 */
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { FollowCall, FollowSnapshot } from './definition.ts'
import { followLocation } from './locations.ts'
import { buildFollowView, IDLE_VIEW, type FollowFile, type FollowView } from './view-model.ts'

/** Read one file for the pane. */
export type FollowReadFile = (path: string, signal: AbortSignal) => Promise<FollowFile>

/** What one controller depends on. */
export interface FollowControllerOptions {
  /** The Session's `follow-agent` target. */
  readonly target: ObservableSnapshot<FollowSnapshot | undefined>
  /** Reads a file by the path the model wrote; the caller resolves it against the Session directory. */
  readonly readFile: FollowReadFile
  /** Largest streamed write content drawn live. */
  readonly maxBytes: () => number
}

interface LoadedFile {
  readonly path: string
  /** `base` for a load while a call streams or runs; `done:<callId>` for the load after that call finished. */
  readonly tag: string
  state: FollowFile
  readonly controller: AbortController
}

/** Per-Session follow state and render model. */
export class FollowController {
  /** Whether the pane tracks the agent. */
  readonly following: SnapshotStore<boolean> = createSnapshotStore(false)
  /** The pane's render model. */
  readonly view: SnapshotStore<FollowView> = createSnapshotStore(IDLE_VIEW)
  private shown: FollowCall | undefined
  private file: LoadedFile | undefined
  private disposed = false
  private readonly unsubscribe: () => void

  /** @param options - the Session's target, file reader, and live-write cap. */
  constructor(private readonly options: FollowControllerOptions) {
    this.unsubscribe = options.target.subscribe(() => { this.update() })
  }

  /**
   * Start or stop following. Starting jumps to the call the agent touched most recently.
   * @param following - the new state.
   */
  setFollowing(following: boolean): void {
    if (this.following.getSnapshot() === following) return
    this.following.set(following)
    if (following) this.update()
  }

  /** Stop following, release the target subscription, and cancel a pending read. */
  dispose(): void {
    this.disposed = true
    this.unsubscribe()
    this.file?.controller.abort()
  }

  private update(): void {
    if (this.disposed) return
    const latest = this.options.target.getSnapshot()?.current
    if (this.following.getSnapshot()) this.shown = latest ?? this.shown
    else if (latest !== undefined && latest.callId === this.shown?.callId) this.shown = latest
    this.render()
  }

  private render(): void {
    const call = this.shown
    const location = call === undefined ? undefined : followLocation(call)
    // Until the path is complete the pane keeps what it shows.
    if (call === undefined || location === undefined) return
    const tag = call.phase === 'done' ? `done:${call.callId}` : undefined
    const file = this.ensureFile(location.path, tag)
    const current = this.view.getSnapshot()
    // A reload of the shown file keeps the previous view instead of flashing a loading state.
    if (file.status === 'loading' && current.status === 'ready' && current.path === location.path) return
    const view = buildFollowView({ callId: call.callId, tool: call.name, phase: call.phase, location }, file, this.options.maxBytes())
    this.view.set(view)
  }

  private ensureFile(path: string, tag: string | undefined): FollowFile {
    const held = this.file
    if (held !== undefined && held.path === path && (tag === undefined || held.tag === tag)) return held.state
    held?.controller.abort()
    const loaded: LoadedFile = { path, tag: tag ?? 'base', state: { status: 'loading' }, controller: new AbortController() }
    this.file = loaded
    void this.options.readFile(path, loaded.controller.signal).then((state) => {
      if (this.file !== loaded || loaded.controller.signal.aborted) return
      loaded.state = state
      this.render()
    }, (_error: unknown) => {
      // A rejected read is an aborted call or a transport fault; neither leaves a file to show.
      if (this.file !== loaded || loaded.controller.signal.aborted) return
      loaded.state = { status: 'unreadable' }
      this.render()
    })
    return loaded.state
  }
}
