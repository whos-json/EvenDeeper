/**
 * Instructions settings page, Host half: the `instructionFiles` Remote that
 * reads and writes exactly three instruction files — the user file
 * `$DSH_HOME/AGENTS.md`, and `EVENDEEPER.md` and `EVENDEEPER.local.md` at the
 * project root of a Session's workspace. The client never names a path; the
 * Host derives each path from the file kind and the Session.
 *
 * The project root is the nearest ancestor of the Session's workspace root
 * that contains `.git`, else the workspace root itself, matching the
 * agent-instructions loader's default project-root marker. Writes are
 * optimistic: a write names the content digest it read and is refused as a
 * conflict when the file changed since. The digest check and the replacing
 * rename are two steps, so a write landing between them is overwritten.
 * @module @deepseek-ai/dsh-client-ui-settings-instructions
 */

import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {
  InstructionFileKind, InstructionFileView, InstructionFilesView, InstructionFileWriteResult,
} from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Host owner of the `instructionFiles` Remote namespace. */
    instructionFiles: InstructionFiles
  }
}

/** File name of each project-scoped kind, at the project root. */
const PROJECT_FILES = { project: 'EVENDEEPER.md', local: 'EVENDEEPER.local.md' } as const

/** Deployment settings of the instruction-file service. */
export interface Config {
  /** Absolute path of the user file; the shipped profile sets `$DSH_HOME/AGENTS.md`. */
  readonly userFile: string
  /** Inclusive byte cap on one file's UTF-8 content, for reads and writes alike. */
  readonly maxBytes: number
}

/** Content digest a write must name; empty for a missing file. */
function versionOf(bytes: Buffer | undefined): string {
  return bytes === undefined ? '' : createHash('sha256').update(bytes).digest('hex')
}

/** Whether `path` exists, with any stat failure other than absence rethrown. */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * Nearest ancestor of `workspaceRoot`, itself included, that contains `.git`.
 * @param workspaceRoot - the Session's workspace root.
 * @returns that ancestor, or `workspaceRoot` when none has the marker.
 */
async function projectRootOf(workspaceRoot: string): Promise<string> {
  for (let dir = workspaceRoot; ; dir = dirname(dir)) {
    if (await exists(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return workspaceRoot
  }
}

/** Host Remote reading and writing the fixed instruction files. */
export class InstructionFiles extends TypertRemoteService {
  static Config: z<Config> = z.object({
    userFile: z.string().required(),
    maxBytes: z.number().step(1).min(1).default(256 * 1024),
  })

  /**
   * @param ctx - Host context; the optional `workspaceFiles` service resolves Session workspaces.
   * @param config - the user file path and the byte cap.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'instructionFiles')
  }

  /**
   * Read every instruction file available to the scope.
   * @param sessionId - Session whose project files to include; `undefined` reads the user file alone.
   * @param signal - caller cancellation.
   * @returns the user file, then the project and local files when the Session's workspace resolves.
   * @throws RemoteError when a file exceeds the byte cap or is not UTF-8 text.
   */
  @Remote
  async read(sessionId: SessionId | undefined, signal: AbortSignal): Promise<InstructionFilesView> {
    const projectRoot = sessionId === undefined ? undefined : await this.projectRoot(sessionId, signal)
    const files = [await this.view('user', this.config.userFile, signal)]
    if (projectRoot === undefined) return { files }
    for (const kind of ['project', 'local'] as const) files.push(await this.view(kind, join(projectRoot, PROJECT_FILES[kind]), signal))
    return { files }
  }

  /**
   * Replace one instruction file's content, creating the file and, for the user file, its directory.
   * @param sessionId - Session whose project root locates the project files; unused for the user file.
   * @param kind - which fixed file to write.
   * @param text - complete UTF-8 replacement content.
   * @param expectedVersion - version the caller read; empty when it read the file as missing.
   * @param signal - caller cancellation.
   * @returns the written file, or a conflict carrying the current file when it changed since the read.
   * @throws RemoteError for an unknown kind, an oversized text, or a project file without a resolvable Session.
   */
  @Remote
  async write(
    sessionId: SessionId | undefined,
    kind: InstructionFileKind,
    text: string,
    expectedVersion: string,
    signal: AbortSignal,
  ): Promise<InstructionFileWriteResult> {
    // The wire codec admits only the three kinds; this also refuses a Host caller's unchecked value.
    if (kind !== 'user' && !Object.hasOwn(PROJECT_FILES, kind)) {
      throw new RemoteError('gateway/bad-request', `unknown instruction file kind ${JSON.stringify(kind)}`, {})
    }
    const bytes = Buffer.from(text, 'utf8')
    if (bytes.byteLength > this.config.maxBytes) {
      throw new RemoteError('instruction-file/too-large', `text exceeds the ${this.config.maxBytes} byte cap`, { limit: this.config.maxBytes })
    }
    let path = this.config.userFile
    if (kind !== 'user') {
      const projectRoot = sessionId === undefined ? undefined : await this.projectRoot(sessionId, signal)
      if (projectRoot === undefined) {
        throw new RemoteError('instruction-file/no-project', 'project instruction files need a Session with a workspace', {})
      }
      path = join(projectRoot, PROJECT_FILES[kind])
    }
    const current = await this.view(kind, path, signal)
    if (current.version !== expectedVersion) return { ok: false, reason: 'conflict', file: current }
    await writeFileAtomic(path, bytes, { mode: 0o644 })
    return { ok: true, file: { kind, absolutePath: path, exists: true, text, version: versionOf(bytes) } }
  }

  private async projectRoot(sessionId: SessionId, signal: AbortSignal): Promise<string | undefined> {
    const scope = await this.ctx.get('workspaceFiles')?.scopeOf(sessionId, signal)
    return scope === undefined ? undefined : projectRootOf(scope.workspaceRoot)
  }

  private async view(kind: InstructionFileKind, path: string, signal: AbortSignal): Promise<InstructionFileView> {
    let bytes: Buffer | undefined
    try {
      const info = await stat(path)
      if (info.size > this.config.maxBytes) {
        throw new RemoteError('instruction-file/too-large', `${path} exceeds the ${this.config.maxBytes} byte cap`, { limit: this.config.maxBytes })
      }
      bytes = await readFile(path, { signal })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    let text = ''
    try {
      text = bytes === undefined ? '' : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch (cause) {
      throw new RemoteError('instruction-file/not-text', `${path} is not UTF-8 text`, {}, { cause })
    }
    return { kind, absolutePath: path, exists: bytes !== undefined, text, version: versionOf(bytes) }
  }
}

export default InstructionFiles
