/** Staged drafts of the instruction files over the `instructionFiles` Remote. */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  InstructionFileKind, InstructionFileView, InstructionFilesView, InstructionFileWriteResult,
} from '../types.ts'

/** The two Remote calls the page makes, as `ctx.remote.instructionFiles` exposes them. */
export interface InstructionFilesRemote {
  /** Read every file available to the Session, or the user file alone. */
  read(sessionId: SessionId | undefined): Promise<RemoteResult<InstructionFilesView>>
  /** Replace one file when it still has the version the page read. */
  write(
    sessionId: SessionId | undefined, kind: InstructionFileKind, text: string, expectedVersion: string,
  ): Promise<RemoteResult<InstructionFileWriteResult>>
}

/** One file as the page renders it. */
export interface InstructionFileDraft {
  /** The file as last read or written. */
  file: InstructionFileView
  /** The text in the editor. */
  draft: string
  /** Whether a save is crossing the wire. */
  saving: boolean
  /** Whether the last save was refused because the file changed on disk. */
  conflict: boolean
  /** Whether the last save failed for another reason. */
  failed: boolean
}

/** What the Instructions page renders. */
export interface InstructionsState {
  /** `loading` until the first read settles; `failed` when that read failed. */
  status: 'loading' | 'ready' | 'failed'
  /** The files in Host order: user, then project and local when a Session is open. */
  files: InstructionFileDraft[]
}

/** The registration-side face the page's slot entry injects. */
export interface InstructionsFace {
  hooks: {
    /** Page snapshot bound by the renderer as useInstructions. */
    instructions: SnapshotStore<InstructionsState>
  }
  /** Read every file again, replacing all drafts. */
  load: () => Promise<void>
  /** Stage editor text for one file. */
  edit: (kind: InstructionFileKind, text: string) => void
  /** Write one file's draft. */
  save: (kind: InstructionFileKind) => Promise<void>
  /** Drop every unsaved draft. */
  discard: () => void
}

/** Owns the page's drafts and the reads and writes behind them. */
export class InstructionsController {
  /** The page snapshot; components read it through the injected hook. */
  readonly store = createSnapshotStore<InstructionsState>({ status: 'loading', files: [] })
  private sessionId: SessionId | undefined
  private generation = 0

  /**
   * @param remote - the `instructionFiles` Remote namespace.
   * @param currentSession - the Session shown in the main view, whose project files the page edits.
   */
  constructor(private readonly remote: InstructionFilesRemote, private readonly currentSession: () => SessionId | undefined) {}

  /**
   * Build the face the page's slot registration injects.
   * @returns the page snapshot and its actions.
   */
  inject(): InstructionsFace {
    return {
      hooks: { instructions: this.store },
      load: () => this.load(),
      edit: (kind, text) => { this.edit(kind, text) },
      save: kind => this.save(kind),
      discard: () => { this.discard() },
    }
  }

  /** Read every file for the current Session, replacing all drafts; a later load supersedes an earlier one. */
  async load(): Promise<void> {
    const generation = ++this.generation
    this.sessionId = this.currentSession()
    const result = await this.remote.read(this.sessionId)
    if (generation !== this.generation) return
    this.store.update((state) => {
      if (!result.ok) {
        state.status = 'failed'
        return
      }
      state.status = 'ready'
      state.files = result.value.files.map(file => ({ file, draft: file.text, saving: false, conflict: false, failed: false }))
    })
  }

  /**
   * Stage editor text for one file.
   * @param kind - the file being edited.
   * @param text - the editor's full text.
   */
  edit(kind: InstructionFileKind, text: string): void {
    this.store.update((state) => {
      const entry = state.files.find(candidate => candidate.file.kind === kind)
      if (entry === undefined) return
      entry.draft = text
      entry.failed = false
    })
  }

  /**
   * Write one file's draft under the version it was read at.
   * @param kind - the file to save.
   */
  async save(kind: InstructionFileKind): Promise<void> {
    const entry = this.store.getSnapshot().files.find(candidate => candidate.file.kind === kind)
    if (entry === undefined || entry.saving) return
    const { draft, file } = entry
    this.patch(kind, (target) => { target.saving = true; target.failed = false; target.conflict = false })
    let result: RemoteResult<InstructionFileWriteResult> | undefined
    try {
      result = await this.remote.write(this.sessionId, kind, draft, file.version)
    } catch (_error) {
      // A transport failure leaves the draft in place and reports the save as failed.
    }
    this.patch(kind, (target) => {
      target.saving = false
      if (result === undefined || !result.ok) {
        target.failed = true
        return
      }
      if (!result.value.ok) {
        target.conflict = true
        return
      }
      target.file = result.value.file
    })
  }

  /** Drop every unsaved draft back to the content last read or written. */
  discard(): void {
    this.store.update((state) => {
      for (const entry of state.files) {
        entry.draft = entry.file.text
        entry.failed = false
        entry.conflict = false
      }
    })
  }

  private patch(kind: InstructionFileKind, change: (entry: InstructionFileDraft) => void): void {
    this.store.update((state) => {
      const entry = state.files.find(candidate => candidate.file.kind === kind)
      if (entry !== undefined) change(entry)
    })
  }
}
