/** Reading one file for the follow pane, under the live-view caps. */
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import type { WorkspaceByteReadOptions, WorkspaceFileBytes, WorkspaceFileStat } from '@deepseek-ai/dsh-api-workspace-files/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FollowAgentLimits } from '../types.ts'
import type { FollowFile } from './view-model.ts'

/** The slice of the Client Remote the pane reads files through. */
export interface FollowFilesRemote {
  readonly workspaceFiles: {
    stat(sessionId: SessionId, path: string, signal?: AbortSignal): Promise<RemoteResult<WorkspaceFileStat>>
    readBytes(sessionId: SessionId, path: string, options: WorkspaceByteReadOptions, signal?: AbortSignal): Promise<RemoteResult<WorkspaceFileBytes>>
  }
}

/**
 * Read a file as LF text when it fits the caps. The size is checked before the bytes are read.
 * @param remote - the Client Remote.
 * @param sessionId - the Session whose workspace the read runs under.
 * @param path - absolute path.
 * @param limits - live-view caps.
 * @param signal - cancels the reads.
 * @returns the text, or why there is none.
 */
export async function readFollowFile(
  remote: FollowFilesRemote, sessionId: SessionId, path: string, limits: FollowAgentLimits, signal: AbortSignal,
): Promise<FollowFile> {
  const stat = await remote.workspaceFiles.stat(sessionId, path, signal)
  if (!stat.ok) return { status: stat.error.code === 'workspace-file/not-found' ? 'missing' : 'unreadable' }
  if ((stat.value.bytes ?? 0) > limits.maxBytes) return { status: 'too-large' }
  const read = await remote.workspaceFiles.readBytes(sessionId, path, {}, signal)
  if (!read.ok) return { status: read.error.code === 'workspace-file/too-large' ? 'too-large' : 'unreadable' }
  if (read.value.data.byteLength > limits.maxBytes) return { status: 'too-large' }
  let decoded: string
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(read.value.data)
  } catch (_notText) {
    // Bytes that are not UTF-8 have no text to follow.
    return { status: 'unreadable' }
  }
  if (decoded.includes('\0')) return { status: 'unreadable' }
  const text = decoded.replaceAll('\r\n', '\n')
  let lines = 1
  for (let at = text.indexOf('\n'); at >= 0 && at < text.length - 1; at = text.indexOf('\n', at + 1)) {
    if (++lines > limits.maxLines) return { status: 'too-large' }
  }
  return { status: 'ready', text }
}
