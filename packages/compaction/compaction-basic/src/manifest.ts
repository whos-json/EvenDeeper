/**
 * Loss-aware checkpoint manifest: the file paths the condensed span's tool
 * calls touched, with their latest line range, and the tail of the latest
 * failing tool output. The manifest is derived from the shadowed messages, so
 * it is deterministic and is logged as part of the checkpoint message.
 *
 * @module @deepseek-ai/dsh-compaction-basic/manifest
 */

import { isCompactCheckpointSource } from '@deepseek-ai/dsh-compaction'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { ContentBlock, Message, ToolCallId } from '@deepseek-ai/dsh-llm'

/** Resolved manifest limits; `0` disables the corresponding part. */
export interface ManifestLimits {
  /** Most recent distinct file paths listed. */
  readonly files: number
  /** Trailing characters of the latest failing tool output kept. */
  readonly outputChars: number
}

interface FileEntry {
  readonly tools: Set<string>
  range: string | undefined
}

interface Failure {
  readonly tool: string
  readonly text: string
}

const FILES_OPEN = '<recent-files>'
const FILES_CLOSE = '</recent-files>'
const FILES_HEADER = 'Files touched before this checkpoint, oldest first. Re-read a file only when you need its current content.'
const FAILURE_CLOSE = '</latest-failure>'
const FAILURE_PATTERN = /<latest-failure tool="([^"]*)">\n([\s\S]*)\n<\/latest-failure>/
const ENTRY_PATTERN = /^- ("(?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*") via (\S+)(?: lines (\d+-\d*))?$/
/** Terminal marker rendered by the shell tools; a nonzero code is a failed command. */
const EXIT_PATTERN = /\[exit code: ([1-9]\d*)\]\s*$/

/**
 * Build the manifest text for one condensed span. A checkpoint inside the
 * span contributes its own manifest first, so file entries survive repeated
 * compaction; a newer call on the same path replaces its range, and a newer
 * result of the failing tool clears a carried failure.
 * @param messages - the span's derived messages in surface order.
 * @param limits - resolved entry and excerpt caps.
 * @returns one text block to append to the checkpoint, or none when nothing qualifies.
 */
export function buildManifest(messages: readonly Message[], limits: ManifestLimits): ContentBlock[] {
  const files = new Map<string, FileEntry>()
  const toolNames = new Map<ToolCallId, string>()
  let failure: Failure | undefined
  const touch = (path: string, tool: string, range: string | undefined): void => {
    const entry = files.get(path) ?? { tools: new Set<string>(), range: undefined }
    files.delete(path)
    entry.tools.add(tool)
    entry.range = range
    files.set(path, entry)
  }
  for (const message of messages) {
    if (message.role === 'user' && isCompactCheckpointSource(message.source)) {
      const text = extractTextContent(message.content, { separator: '\n' })
      for (const line of section(text, FILES_OPEN, FILES_CLOSE)) {
        const [matched, quoted = '""', tools = '', range] = ENTRY_PATTERN.exec(line) ?? []
        if (matched === undefined) continue
        for (const tool of tools.split(',')) touch(JSON.parse(quoted) as string, tool, range)
      }
      const [carried, tool = 'tool', output = ''] = FAILURE_PATTERN.exec(text) ?? []
      if (carried !== undefined) failure = { tool, text: output }
    } else if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type !== 'tool-call') continue
        toolNames.set(block.id, block.name)
        const target = fileTarget(block.arguments)
        if (target !== undefined) touch(target.path, block.name, target.range)
      }
    } else if (message.role === 'tool') {
      const tool = toolNames.get(message.toolCallId) ?? 'tool'
      const text = extractTextContent(message.content)
      if (message.isError === true || EXIT_PATTERN.test(text)) failure = { tool, text }
      else if (failure?.tool === tool) failure = undefined
    }
  }
  const parts: string[] = []
  if (limits.files > 0 && files.size > 0) {
    const lines = [...files].slice(-limits.files).map(([path, entry]) =>
      `- ${JSON.stringify(path)} via ${[...entry.tools].join(',')}${entry.range === undefined ? '' : ` lines ${entry.range}`}`)
    parts.push([FILES_OPEN, FILES_HEADER, ...lines, FILES_CLOSE].join('\n'))
  }
  if (limits.outputChars > 0 && failure !== undefined) {
    const excerpt = failure.text.slice(-limits.outputChars).replaceAll(FAILURE_CLOSE, '<\\/latest-failure>')
    parts.push(`<latest-failure tool="${failure.tool.replaceAll('"', '')}">\n${excerpt}\n${FAILURE_CLOSE}`)
  }
  return parts.length === 0 ? [] : [{ type: 'text', text: parts.join('\n\n') }]
}

/** Lines strictly between the first `open` line and the following `close` line. */
function section(text: string, open: string, close: string): string[] {
  const lines = text.split('\n')
  const start = lines.indexOf(open)
  if (start === -1) return []
  const end = lines.indexOf(close, start + 1)
  return lines.slice(start + 1, end === -1 ? undefined : end)
}

/**
 * Read a file path and optional line range from tool-call JSON arguments:
 * `file_path` or `path`, with `offset`/`limit` or a two-number `view_range`.
 */
function fileTarget(raw: string): { path: string; range?: string } | undefined {
  let args: unknown
  try { args = JSON.parse(raw) } catch (_invalidToolArguments) {
    return undefined
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return undefined
  const record = args as Record<string, unknown>
  const path = typeof record['file_path'] === 'string' ? record['file_path'] : record['path']
  if (typeof path !== 'string' || path.length === 0) return undefined
  const offset = record['offset']
  const limit = record['limit']
  const view = record['view_range']
  if (typeof offset === 'number' || typeof limit === 'number') {
    const first = typeof offset === 'number' ? offset : 1
    return { path, range: `${first}-${typeof limit === 'number' ? first + limit - 1 : ''}` }
  }
  if (Array.isArray(view) && typeof view[0] === 'number' && typeof view[1] === 'number') {
    return { path, range: `${view[0]}-${view[1] < 0 ? '' : view[1]}` }
  }
  return { path }
}
