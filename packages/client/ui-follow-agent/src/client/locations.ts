/**
 * Where a file tool call points, read from its arguments while they stream.
 *
 * Every reader takes the call's lazy argument view, so a path is used only once its closing quote arrived and a
 * streaming string contributes the decoded prefix the view has so far (a cut escape is held back by the view).
 */
import type { FollowCall } from './definition.ts'

/** One `apply_patch` hunk reduced to the text it replaces and the text it writes. */
export interface PatchHunk {
  /** Text after `@@ `, which the patch tool uses to seek before matching; empty for a bare `@@`. */
  readonly seek: string
  /** Context and removed lines, joined by `\n`. */
  readonly oldText: string
  /** Context and added lines, joined by `\n`. */
  readonly newText: string
}

/** What the follow pane shows for one call. */
export type FollowLocation =
  | {
    /** The call reads a line range. */
    readonly kind: 'read'
    readonly path: string
    /** 1-based first line. */
    readonly startLine: number
    /** 1-based last line, when known. */
    readonly endLine: number | undefined
  }
  | {
    /** The call replaces text: `edit`, or the latest hunk of an `apply_patch` update. */
    readonly kind: 'replace'
    readonly path: string
    /** Text to replace, so far. */
    readonly oldText: string
    readonly oldDone: boolean
    /** Replacement text, so far. */
    readonly newText: string
    readonly newDone: boolean
    /** Search start text from the hunk header; empty for `edit`. */
    readonly seek: string
    /** Complete earlier hunks of the same file, applied in order before this one. */
    readonly applied: readonly PatchHunk[]
  }
  | {
    /** The call writes the whole file: `write`, or an `apply_patch` add. */
    readonly kind: 'write'
    readonly path: string
    /** Content so far. */
    readonly content: string
  }
  | {
    /** Only the file is known, as for an `apply_patch` delete or an update with no hunk yet. */
    readonly kind: 'path'
    readonly path: string
  }

/** Tool names the follow pane understands. */
export const FOLLOW_TOOLS: ReadonlySet<string> = new Set(['read', 'edit', 'write', 'apply_patch'])

/**
 * Read where a file tool call points.
 * @param call - the call with its lazy arguments, phase, and result metadata.
 * @returns the location, or undefined while the path is incomplete or the tool is not a file tool.
 */
export function followLocation(call: FollowCall): FollowLocation | undefined {
  const args = call.args
  if (call.name === 'apply_patch') return patchLocation(args.text('input') ?? '', args.complete('input'))
  if (!FOLLOW_TOOLS.has(call.name) || !args.complete('file_path')) return undefined
  const path = args.text('file_path')
  if (path === undefined || path === '') return undefined
  if (call.name === 'read') return readLocation(path, args.value('offset'), args.value('limit'), call.meta)
  if (call.name === 'write') return { kind: 'write', path, content: args.text('content') ?? '' }
  return {
    kind: 'replace', path, seek: '', applied: [],
    oldText: args.text('old_string') ?? '', oldDone: args.complete('old_string'),
    newText: args.text('new_string') ?? '', newDone: args.complete('new_string'),
  }
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

/** The result's line window wins over the requested one; result metadata is persisted JSON, so it is narrowed here. */
function readLocation(path: string, offset: unknown, limit: unknown, meta: unknown): FollowLocation {
  const startLine = positiveInteger(offset) ?? 1
  const lines = typeof meta === 'object' && meta !== null && 'lines' in meta && Array.isArray(meta.lines) ? meta.lines : []
  const last: unknown = lines.at(-1)
  const lastNumber = typeof last === 'object' && last !== null && 'number' in last ? positiveInteger(last.number) : undefined
  if (lastNumber !== undefined && lastNumber >= startLine) return { kind: 'read', path, startLine, endLine: lastNumber }
  const count = positiveInteger(limit)
  return { kind: 'read', path, startLine, endLine: count === undefined ? undefined : startLine + count - 1 }
}

interface PatchSection {
  op: 'add' | 'update' | 'delete'
  path: string
  addLines: string[]
  hunks: { seek: string; oldLines: string[]; newLines: string[]; done: boolean }[]
}

const FILE_HEADERS = [['*** Add File: ', 'add'], ['*** Update File: ', 'update'], ['*** Delete File: ', 'delete']] as const

/**
 * Parse the patch text so far and point at its latest file section.
 * @param input - the patch text so far.
 * @param inputDone - whether the patch text is complete.
 * @returns the latest file section's location, or undefined before the first complete file header.
 */
export function patchLocation(input: string, inputDone: boolean): FollowLocation | undefined {
  const lines = input.split('\n')
  const sections: PatchSection[] = []
  for (const [index, raw] of lines.entries()) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    // The last line of a streaming patch may still grow: a header there is not complete yet.
    const partial = !inputDone && index === lines.length - 1
    const header = FILE_HEADERS.find(([prefix]) => line.startsWith(prefix))
    if (header !== undefined) {
      if (!partial) sections.push({ op: header[1], path: line.slice(header[0].length).trim(), addLines: [], hunks: [] })
      continue
    }
    const section = sections.at(-1)
    if (section === undefined) continue
    // A partial line that may become a header, or has no marker yet, carries no content.
    if (partial && (line === '' || line.startsWith('*') || line.startsWith('@'))) continue
    if (line.startsWith('***')) {
      closeHunk(section)
      continue
    }
    if (section.op === 'add') {
      if (line.startsWith('+')) section.addLines.push(line.slice(1))
      continue
    }
    if (section.op !== 'update') continue
    if (line.startsWith('@@')) {
      closeHunk(section)
      section.hunks.push({ seek: line.slice(2).trim(), oldLines: [], newLines: [], done: false })
      continue
    }
    let hunk = section.hunks.at(-1)
    if (hunk === undefined || hunk.done) {
      // Context lines may start a hunk without an `@@` header.
      hunk = { seek: '', oldLines: [], newLines: [], done: false }
      section.hunks.push(hunk)
    }
    const marker = line[0]
    const text = line.slice(1)
    if (marker === '+') hunk.newLines.push(text)
    else if (marker === '-') hunk.oldLines.push(text)
    else {
      // A bare empty line is an empty context line.
      hunk.oldLines.push(marker === ' ' ? text : line)
      hunk.newLines.push(marker === ' ' ? text : line)
    }
  }
  const section = sections.at(-1)
  if (section === undefined || section.path === '') return undefined
  if (section.op === 'add') return { kind: 'write', path: section.path, content: section.addLines.join('\n') }
  const live = section.op === 'update' ? section.hunks.at(-1) : undefined
  if (live === undefined) return { kind: 'path', path: section.path }
  const done = live.done || inputDone
  return {
    kind: 'replace', path: section.path, seek: live.seek,
    oldText: live.oldLines.join('\n'), oldDone: done,
    newText: live.newLines.join('\n'), newDone: done,
    applied: section.hunks.slice(0, -1).map(hunk => ({
      seek: hunk.seek, oldText: hunk.oldLines.join('\n'), newText: hunk.newLines.join('\n'),
    })),
  }
}

function closeHunk(section: PatchSection): void {
  const hunk = section.hunks.at(-1)
  if (hunk !== undefined) hunk.done = true
}
