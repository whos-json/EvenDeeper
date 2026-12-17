/**
 * Loss-aware checkpoint manifest: optionally the session's first user request,
 * its negative-requirement sentences as exclusions, the active goal, and the
 * open todos; then the file paths the condensed span's tool calls touched, with
 * their latest line range, and the tail of the latest failing tool output. The
 * request, files, and failure are derived from the shadowed messages; the goal
 * and todos are the session state passed in at compaction time. The manifest is
 * logged as part of the checkpoint message.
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
  /** Leading characters of the session's first user request kept. */
  readonly requestChars: number
  /** Whether the first user request's negative-requirement sentences render in `<exclusions>`. */
  readonly exclusions: boolean
}

/** Session task state carried into a checkpoint; absent parts are omitted. */
export interface ManifestTask {
  /** Active goal objective and phase. */
  readonly goal?: { readonly objective: string; readonly phase: string }
  /** Pending and in-progress todo items, in list order. */
  readonly openTodos?: readonly { readonly content: string; readonly status: string }[]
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
const REQUEST_CLOSE = '</original-request>'
const REQUEST_PATTERN = /<original-request>\n([\s\S]*?)\n<\/original-request>/
const REQUEST_HEADER = 'The first user request of this session, verbatim (truncated when long). Later user messages take precedence.'
const FAILURE_PATTERN = /<latest-failure tool="([^"]*)">\n([\s\S]*)\n<\/latest-failure>/
const EXCLUSIONS_CLOSE = '</exclusions>'
const EXCLUSIONS_HEADER = 'Exclusions and negative requirements from the first user request. They still apply after this checkpoint.'
/** A sentence stating a negative requirement: an exclusion the checkpoint must pin. */
const EXCLUSION_PATTERN = /\b(do(?:es)? ?n[o\u2019']t|did ?n[o\u2019']t|must ?n[o\u2019']t|never|avoid|exclud(?:e[sd]?|ing)?|leav(?:e|es)? out|omit(?:s|ted|ting)?|out of scope)\b/i
const ENTRY_PATTERN = /^- ("(?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*") via (\S+)(?: lines (\d+-\d*))?$/
/** Terminal marker rendered by the shell tools; a nonzero code is a failed command. */
const EXIT_PATTERN = /\[exit code: ([1-9]\d*)\]\s*$/

/**
 * Build the manifest text for one condensed span. A checkpoint inside the
 * span contributes its own manifest first, so the original request and file
 * entries survive repeated compaction; a newer call on the same path replaces
 * its range, and a newer result of the failing tool clears a carried failure.
 * @param messages - the span's derived messages in surface order.
 * @param limits - resolved entry and excerpt caps.
 * @param task - session goal and open todos to carry; omitted parts are not rendered.
 * @returns one text block to append to the checkpoint, or none when nothing qualifies.
 */
export function buildManifest(messages: readonly Message[], limits: ManifestLimits, task: ManifestTask = {}): ContentBlock[] {
  const files = new Map<string, FileEntry>()
  const toolNames = new Map<ToolCallId, string>()
  let failure: Failure | undefined
  let request: string | undefined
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
      request ??= REQUEST_PATTERN.exec(text)?.[1]?.split('\n').slice(1).join('\n')
    } else if (message.role === 'user' && message.source.kind === 'user') {
      request ??= extractTextContent(message.content, { separator: '\n' })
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
  if (limits.requestChars > 0 && request !== undefined && request.trim().length > 0) {
    const excerpt = request.length > limits.requestChars ? `${request.slice(0, limits.requestChars)}…` : request
    parts.push(['<original-request>', REQUEST_HEADER, excerpt.replaceAll(REQUEST_CLOSE, '<\\/original-request>'), REQUEST_CLOSE].join('\n'))
  }
  if (limits.exclusions && request !== undefined) {
    const exclusions = extractExclusions(request)
    if (exclusions.length > 0) {
      parts.push([
        '<exclusions>',
        EXCLUSIONS_HEADER,
        ...exclusions.map(line => `- ${line.replaceAll(EXCLUSIONS_CLOSE, '<\\/exclusions>')}`),
        EXCLUSIONS_CLOSE,
      ].join('\n'))
    }
  }
  if (task.goal !== undefined) {
    parts.push(`<goal phase="${task.goal.phase.replaceAll('"', '')}">\n${task.goal.objective.replaceAll('</goal>', '<\\/goal>')}\n</goal>`)
  }
  if (task.openTodos !== undefined && task.openTodos.length > 0) {
    const lines = task.openTodos.map(todo => `- [${todo.status}] ${JSON.stringify(todo.content)}`)
    parts.push(['<open-todos>', 'Unfinished items of the current todo list.', ...lines, '</open-todos>'].join('\n'))
  }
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

/** The request's negative-requirement sentences, in order and deduplicated. */
function extractExclusions(request: string): string[] {
  const found = new Set<string>()
  for (const sentence of request.split(/(?<=[.!?])\s+|\n+/)) {
    const trimmed = sentence.trim()
    if (trimmed.length > 0 && EXCLUSION_PATTERN.test(trimmed)) found.add(trimmed)
  }
  return [...found]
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
