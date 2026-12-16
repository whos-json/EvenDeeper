/**
 * The follow pane's render model: the file split into the lines before the change, the replaced lines, the lines
 * written so far, and the lines after, with the caret where the agent is typing.
 *
 * Every segment is whole lines joined by `\n`, so the pane numbers lines and colors rows without measuring text.
 * Matching runs on LF text, as the file tools diff on LF text.
 */
import type { FollowPhase } from './definition.ts'
import type { FollowLocation, PatchHunk } from './locations.ts'

/** What the controller holds for the followed file. */
export type FollowFile =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly text: string }
  | { readonly status: 'missing' }
  | { readonly status: 'too-large' }
  | { readonly status: 'unreadable' }

/** How the written lines are colored: typed live, landed on disk, or the range a read returns. */
export type FollowInsertKind = 'live' | 'settled' | 'read'

/** The pane's complete render input. */
export interface FollowView {
  readonly status: 'idle' | 'loading' | 'ready' | 'too-large' | 'unreadable'
  /** The path as the model wrote it. */
  readonly path: string | undefined
  readonly tool: string | undefined
  readonly phase: FollowPhase | undefined
  readonly callId: string | undefined
  /** Unchanged lines above the change, or null when the change starts at line 1. */
  readonly before: string | null
  /** Lines the change replaces, shown struck through; null when nothing is replaced. */
  readonly removed: string | null
  /** Lines written so far, or the read range; null when there are none. */
  readonly inserted: string | null
  /** Unchanged lines below the change; null when the change reaches the end. */
  readonly after: string | null
  readonly insertKind: FollowInsertKind
  /** Character offset of the typing caret inside `inserted`; null when nothing is being typed. */
  readonly caret: number | null
  /** Where the pane scrolls while following. */
  readonly anchor: 'caret' | 'inserted' | 'none'
  /** The text to replace is not found in the file (yet). */
  readonly noMatch: boolean
}

/** View before the agent touched a file. */
export const IDLE_VIEW: FollowView = Object.freeze({
  status: 'idle', path: undefined, tool: undefined, phase: undefined, callId: undefined,
  before: null, removed: null, inserted: null, after: null, insertKind: 'live', caret: null, anchor: 'none', noMatch: false,
})

/** The call facts a view is built for. */
export interface FollowTarget {
  readonly callId: string
  readonly tool: string
  readonly phase: FollowPhase
  readonly location: FollowLocation
}

/**
 * Build the pane's render model.
 * @param target - the followed call and where it points.
 * @param file - the file as loaded, LF-normalized.
 * @param maxBytes - largest streamed write content drawn live, in UTF-16 units.
 * @returns the view.
 */
export function buildFollowView(target: FollowTarget, file: FollowFile, maxBytes: number): FollowView {
  const base = { ...IDLE_VIEW, path: target.location.path, tool: target.tool, phase: target.phase, callId: target.callId }
  const { location, phase } = target
  if (file.status === 'loading') return { ...base, status: 'loading' }
  if (file.status === 'too-large') return { ...base, status: 'too-large' }
  if (file.status === 'unreadable') return { ...base, status: 'unreadable' }
  const text = file.status === 'ready' ? file.text : undefined
  if (location.kind === 'write' && phase !== 'done' && phase !== 'failed') {
    if (location.content.length > maxBytes) return { ...base, status: 'too-large' }
    const old = text === undefined || text === '' ? null : withoutFinalNewline(text)
    return { ...base, status: 'ready', removed: old, inserted: location.content, caret: location.content.length, anchor: 'caret' }
  }
  if (text === undefined) return { ...base, status: 'unreadable' }
  const whole = { ...base, status: 'ready' as const, before: withoutFinalNewline(text) }
  if (phase === 'failed' || location.kind === 'path' || location.kind === 'write') return whole
  if (location.kind === 'read') return readView(base, text, location.startLine, location.endLine)
  if (phase === 'done') return settledView(base, text, location) ?? whole
  return liveView(base, text, location) ?? { ...whole, noMatch: location.oldDone }
}

type BaseView = Pick<FollowView, 'path' | 'tool' | 'phase' | 'callId'> & typeof IDLE_VIEW

/** The empty last line after a final newline is not drawn, as editors number it. */
function withoutFinalNewline(text: string): string {
  return text.endsWith('\n') ? text.slice(0, -1) : text
}

/**
 * Find replaced text the way a patch hunk is placed: after its seek text when present, then from `from`.
 * @param text - the file text.
 * @param needle - the text to find.
 * @param seek - text that must precede the match, or empty.
 * @param from - first index the match may start at.
 * @returns the match index, or -1.
 */
export function findText(text: string, needle: string, seek: string, from = 0): number {
  if (needle === '') return -1
  const seekAt = seek === '' ? -1 : text.indexOf(seek, from)
  const start = seekAt < 0 ? from : seekAt
  return text.indexOf(needle, start)
}

/** Apply complete earlier patch hunks in order, each searched after the previous one. */
function applyHunks(text: string, hunks: readonly PatchHunk[]): { text: string; cursor: number } {
  let result = text
  let cursor = 0
  for (const hunk of hunks) {
    const at = findText(result, hunk.oldText, hunk.seek, cursor)
    if (at < 0) continue
    result = result.slice(0, at) + hunk.newText + result.slice(at + hunk.oldText.length)
    cursor = at + hunk.newText.length
  }
  return { text: result, cursor }
}

/** Line-aligned bounds of the range [start, end) in `text`. */
function lineBounds(text: string, start: number, end: number): { lineStart: number; lineEnd: number; boundary: boolean } {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1
  // A range ending right after a newline leaves the following line untouched.
  const boundary = end > start && text[end - 1] === '\n'
  const next = text.indexOf('\n', end)
  const lineEnd = boundary ? end - 1 : next < 0 ? text.length : next
  return { lineStart, lineEnd, boundary }
}

function segmentBefore(text: string, lineStart: number): string | null {
  return lineStart > 0 ? text.slice(0, lineStart - 1) : null
}

function segmentAfter(text: string, lineEnd: number): string | null {
  return lineEnd < text.length ? withoutFinalNewline(text.slice(lineEnd + 1)) || null : null
}

function liveView(base: BaseView, file: string, location: Extract<FollowLocation, { kind: 'replace' }>): FollowView | undefined {
  const { text, cursor } = applyHunks(file, location.applied)
  const at = findText(text, location.oldText, location.seek, cursor)
  if (at < 0) return undefined
  const end = at + location.oldText.length
  const { lineStart, lineEnd, boundary } = lineBounds(text, at, end)
  const written = boundary && location.newText.endsWith('\n') ? location.newText.slice(0, -1) : location.newText
  const removed = text.slice(lineStart, lineEnd).split('\n')
  const inserted = (text.slice(lineStart, at) + written + (boundary ? '' : text.slice(end, lineEnd))).split('\n')
  let caret = at - lineStart + written.length
  let before = segmentBefore(text, lineStart)
  let after = segmentAfter(text, lineEnd)
  // Context lines both sides share move out of the change: leading ones always, trailing ones once the text is
  // complete. While the text grows, neither may take the line the caret is on.
  const done = location.newDone
  const caretLine = done ? inserted.length - 1 : lineOf(inserted, caret)
  let lead = 0
  while (lead < removed.length - 1 && lead < caretLine && removed[lead] === inserted[lead]) lead++
  if (lead > 0) {
    const moved = inserted.slice(0, lead)
    before = before === null ? moved.join('\n') : `${before}\n${moved.join('\n')}`
    caret -= moved.join('\n').length + 1
  }
  let trail = 0
  if (done) {
    while (trail < removed.length - lead - 1 && trail < inserted.length - lead - 1
      && removed[removed.length - 1 - trail] === inserted[inserted.length - 1 - trail]) trail++
  }
  if (trail > 0) {
    const moved = inserted.slice(inserted.length - trail).join('\n')
    after = after === null ? moved : `${moved}\n${after}`
  }
  const removedLines = removed.slice(lead, removed.length - trail)
  const insertedLines = inserted.slice(lead, inserted.length - trail)
  return {
    ...base, status: 'ready', before, after,
    removed: removedLines.join('\n'), inserted: insertedLines.join('\n'),
    // Complete text has no typing point: the pane anchors on the change itself.
    caret: done ? null : caret, anchor: done ? 'inserted' : 'caret',
  }
}

/** Index of the line holding character offset `offset` of the joined lines. */
function lineOf(lines: readonly string[], offset: number): number {
  let consumed = 0
  for (const [index, line] of lines.entries()) {
    if (offset <= consumed + line.length) return index
    consumed += line.length + 1
  }
  return lines.length - 1
}

/** After the tool wrote the file: the replacement found in the real file, without the context lines both sides share. */
function settledView(base: BaseView, text: string, location: Extract<FollowLocation, { kind: 'replace' }>): FollowView | undefined {
  const oldLines = location.oldText.split('\n')
  const newLines = location.newText.split('\n')
  let lead = 0
  while (lead < oldLines.length - 1 && lead < newLines.length - 1 && oldLines[lead] === newLines[lead]) lead++
  let trail = 0
  while (trail < oldLines.length - lead - 1 && trail < newLines.length - lead - 1
    && oldLines[oldLines.length - 1 - trail] === newLines[newLines.length - 1 - trail]) trail++
  const changed = newLines.slice(lead, newLines.length - trail).join('\n')
  const prefix = newLines.slice(0, lead).join('\n')
  const at = findText(text, location.newText, location.seek)
  if (at < 0 || changed === '') return undefined
  const start = at + (lead > 0 ? prefix.length + 1 : 0)
  const { lineStart, lineEnd } = lineBounds(text, start, start + changed.length)
  return {
    ...base, status: 'ready', insertKind: 'settled', anchor: 'inserted',
    before: segmentBefore(text, lineStart), inserted: text.slice(lineStart, lineEnd), after: segmentAfter(text, lineEnd),
  }
}

/** A read: the returned line range highlighted in the whole file. */
function readView(base: BaseView, text: string, startLine: number, endLine: number | undefined): FollowView {
  const start = lineOffset(text, startLine)
  if (start === undefined) return { ...base, status: 'ready', before: withoutFinalNewline(text) }
  const last = Math.max(startLine, endLine ?? startLine)
  const next = lineOffset(text, last + 1)
  const lineEnd = next === undefined ? withoutFinalNewline(text).length : next - 1
  return {
    ...base, status: 'ready', insertKind: 'read', anchor: 'inserted',
    before: segmentBefore(text, start), inserted: text.slice(start, lineEnd), after: segmentAfter(text, lineEnd),
  }
}

/** Offset of the first character of 1-based line `line`, or undefined past the drawn lines. */
function lineOffset(text: string, line: number): number | undefined {
  let offset = 0
  for (let current = 1; current < line; current++) {
    const next = text.indexOf('\n', offset)
    if (next < 0) return undefined
    offset = next + 1
  }
  return offset < text.length || line === 1 ? offset : undefined
}
