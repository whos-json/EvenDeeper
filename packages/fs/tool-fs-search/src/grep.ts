/**
 * The model-facing `grep` tool: search file contents with a ripgrep regular
 * expression. Execution spawns the packaged ripgrep binary
 * (`@vscode/ripgrep`) directly through the subprocess seam with a plain argv
 * vector using a fixed line-oriented `rg --json` command so file path, line
 * number, and line text parse without colon-splitting ambiguity — this module
 * owns the model-facing schema, argument validation, argv construction,
 * `--json` record parsing, per-line preview retention, match retention,
 * grouping, and formatting; process concerns stay behind `ctx.subprocess`.
 *
 * @module @deepseek-ai/dsh-tool-fs-search/grep
 */

import type { Context } from '@deepseek-ai/cordis'
import { ToolArgsError, defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView, SearchResultView, ToolResult } from '@deepseek-ai/dsh-tools'
import type { RetainedItems } from '@deepseek-ai/dsh-output-retention'
import type { SpillRef } from '@deepseek-ai/dsh-spill'
import type { GrepMatch } from './search-core.ts'
import { SearchError, classifySearchRun, previewLine, retainGlobPaths, retainGrepMatches, runRipgrep, toWorkdirRelative, trySaveFormattedResult, withPartialDiagnostics } from './search-core.ts'
import { globSearchMeta, grepSearchMeta, searchViewFromMeta } from './presentation.ts'
import type { SearchMeta } from './presentation.ts'
import { acceptedDirectCallValue } from './direct-call.ts'
import { createExecHostSearch } from './exec-host.ts'

/**
 * Default cap on flat matches retained inline by one `grep` call (the
 * `grepMaxMatches` config), matching Claude Code's default `GrepTool`
 * `head_limit`.
 */
export const GREP_MAX_MATCHES = 250

/**
 * Default cap in bytes on one matched-line preview (the `grepMaxLineBytes`
 * config); the cut preserves UTF-8 boundaries.
 */
export const GREP_MAX_LINE_BYTES = 2000

/**
 * Default flat content-listing size, in bytes, over which the `groupErrors`
 * post-processing replaces the per-line listing with signature groups (the
 * `groupErrorsMinBytes` config).
 */
export const GREP_GROUP_ERRORS_MIN_BYTES = 2000

/** Resolved grep-tool caps — plugin config after defaulting (see `Config` in index.ts). */
export interface GrepToolCaps {
  /** Max flat matches retained inline; later matches go to the formatted spill file. */
  maxMatches: number
  /** Max bytes retained per matched-line preview. */
  maxLineBytes: number
  /** Max bytes of serialized `presentationMeta`; trailing file groups drop past it. */
  maxMetaBytes: number
  /** Cap on the complete raw `rg` stdout the tool will parse. */
  rawOutputMaxBytes: number
  /** Terminate-escalation grace period (ms) for the search process. */
  graceMs: number
  /** Cap on the retained stderr diagnostic tail. */
  stderrMaxBytes: number
  /** Cooperative tool-call budget (ms) attached as `ToolDefinition.timeoutMs`. */
  timeoutMs: number
  /** When true, an over-threshold content listing is grouped by error signature. */
  groupErrors: boolean
  /** Flat content listing size (bytes) over which `groupErrors` grouping replaces the per-line listing. */
  groupErrorsMinBytes: number
}

/** What one `grep` call returns: matching file paths, matching lines, or per-file match counts. */
export type GrepOutputMode = 'files_with_matches' | 'content' | 'count'

/** The `grep` output modes, `files_with_matches` (the default) first. */
export const GREP_OUTPUT_MODES: readonly GrepOutputMode[] = ['files_with_matches', 'content', 'count']

/** Raw model-facing `grep` arguments after schema validation. */
export interface GrepArgs {
  pattern: string
  path?: string
  include?: string
  /** Claude Code's name for `include`; both may be given and their globs combine. */
  glob?: string
  type?: string
  output_mode?: GrepOutputMode
  '-i'?: boolean
  /** Show line numbers in `content` output; default true. */
  '-n'?: boolean
  /** Print only the matched parts of each line, one per row; `content` output only. */
  '-o'?: boolean
  '-A'?: number
  '-B'?: number
  '-C'?: number
  /** Claude Code's name for `-C`; `-C` wins when both are given. */
  context?: number
  multiline?: boolean
  head_limit?: number
  offset?: number
}

/** Validated `grep` arguments that shape the ripgrep command. */
export interface GrepInput {
  pattern: string
  path?: string
  /** Ripgrep `--glob` filters from `include` and `glob`; a `!` prefix excludes. */
  globs?: string[]
  /** Ripgrep file type filter (`rg --type`), e.g. `ts` or `py`. */
  type?: string
  /** Case-insensitive matching. */
  ignoreCase?: boolean
  /** Lines of context after / before each match; sent only for `content` output. */
  after?: number
  before?: number
  context?: number
  /** Let `.` and the pattern span line breaks. */
  multiline?: boolean
  /** Report each matched part as its own entry (`-o`); sent only for `content` output. */
  onlyMatching?: boolean
}

/** The canonical `grep` value a direct call produced, read back for over-cap staging. */
interface GrepValue {
  matches: GrepMatch[]
  /** Diagnostics of a partial search; absent when every path was searched. */
  incomplete?: string
}

/**
 * Split a file filter into ripgrep globs as Claude Code's Grep does: on whitespace, then on commas outside a brace
 * group, so `*.ts *.tsx`, `*.ts,*.tsx` and `*.{ts,tsx}` all filter to TypeScript files.
 * @param filter - the `include` or `glob` argument.
 * @returns the globs, in order; empty for a blank filter.
 */
export function splitGlobs(filter: string): string[] {
  const globs: string[] = []
  for (const word of filter.split(/\s+/)) {
    let depth = 0
    let current = ''
    for (const char of word) {
      if (char === '{') depth++
      else if (char === '}') depth = Math.max(0, depth - 1)
      if (char === ',' && depth === 0) {
        globs.push(current)
        current = ''
      } else current += char
    }
    globs.push(current)
  }
  return globs.filter(glob => glob !== '')
}

/**
 * Validate value constraints the schema DSL can't express: a non-EMPTY
 * `pattern` (whitespace is a legitimate regex), a non-blank `path` when given,
 * and `include` / `glob` filters split by {@link splitGlobs} ({@link GrepInput}).
 * An exact empty filter is treated as omitted; a whitespace-only one remains
 * invalid. `context` stands for `-C`, which wins when both are given.
 * Throws `ToolArgsError` (`INVALID_ARGS`) otherwise.
 *
 * @param args - the schema-validated `grep` arguments.
 * @returns the accepted input with empty filters omitted.
 */
export function parseGrepArgs(args: GrepArgs): GrepInput {
  if (args.pattern.length === 0) throw new ToolArgsError(['pattern must be a non-empty string'])
  if (args.path !== undefined && args.path.trim().length === 0) throw new ToolArgsError(['path must be a non-empty string when given'])
  const globs: string[] = []
  for (const key of ['include', 'glob'] as const) {
    const filter = args[key]
    if (filter === undefined || filter === '') continue
    const split = splitGlobs(filter)
    if (split.length === 0) throw new ToolArgsError([`${key} must be a non-empty glob when given`])
    globs.push(...split)
  }
  if (args.type !== undefined && !/^[\w-]+$/.test(args.type)) throw new ToolArgsError(['type must be one ripgrep file type name such as "ts" or "py"'])
  for (const key of ['-A', '-B', '-C', 'context', 'head_limit', 'offset'] as const) {
    const value = args[key]
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) throw new ToolArgsError([`${key} must be a non-negative integer`])
  }
  const content = (args.output_mode ?? 'files_with_matches') === 'content'
  const context = args['-C'] ?? args.context
  return {
    pattern: args.pattern,
    ...args.path !== undefined ? { path: args.path } : {},
    ...globs.length > 0 ? { globs } : {},
    ...args.type !== undefined ? { type: args.type } : {},
    ...args['-i'] === true ? { ignoreCase: true } : {},
    ...content && args['-A'] !== undefined ? { after: args['-A'] } : {},
    ...content && args['-B'] !== undefined ? { before: args['-B'] } : {},
    ...content && context !== undefined ? { context } : {},
    ...args.multiline === true ? { multiline: true } : {},
    ...content && args['-o'] === true ? { onlyMatching: true } : {},
  }
}

/**
 * Build the fixed line-oriented `rg --json` argv for one `grep` call. Every
 * model-controlled value ({@link GrepInput.pattern}, {@link GrepInput.path},
 * {@link GrepInput.globs}) is a plain argv element — no shell layer exists,
 * so no quoting applies; the pattern and globs ride in `--flag=value` form
 * and the target behind `--`, so a leading-dash value can never be parsed as
 * a flag.
 *
 * @param input - the validated arguments.
 * @returns the complete ripgrep argument vector (excluding the binary itself).
 */
export function buildGrepCommand(input: GrepInput): string[] {
  const parts = ['--json', `--regexp=${input.pattern}`]
  if (input.ignoreCase === true) parts.push('--ignore-case')
  if (input.multiline === true) parts.push('--multiline', '--multiline-dotall')
  if (input.after !== undefined) parts.push(`--after-context=${input.after}`)
  if (input.before !== undefined) parts.push(`--before-context=${input.before}`)
  if (input.context !== undefined) parts.push(`--context=${input.context}`)
  if (input.type !== undefined) parts.push(`--type=${input.type}`)
  // Ripgrep honors the last matching glob. Exclusions apply across both aliases.
  const globs = input.globs ?? []
  for (const glob of globs) if (!glob.startsWith('!')) parts.push(`--glob=${glob}`)
  for (const glob of globs) if (glob.startsWith('!')) parts.push(`--glob=${glob}`)
  if (input.path !== undefined) parts.push('--', input.path)
  return parts
}

/**
 * The uniform malformed-output failure: raw `rg --json` is an internal
 * transport, so missing or invalid response fields cause a search failure, not a partial result.
 */
function malformedRecord(detail: string, cause?: unknown): SearchError {
  return new SearchError(`grep received malformed ripgrep --json output (${detail})`, 'SEARCH_FAILED', cause !== undefined ? { cause } : undefined)
}

/**
 * Parse one `rg --json` NDJSON line into a match (a `context` record becomes a
 * match flagged `context`), `undefined` for the other record types
 * (`begin`/`end`/`summary`). A line that is
 * not JSON, or a `match` record missing its path / line number / line content,
 * throws {@link SearchError} `SEARCH_FAILED`. A match whose line is not valid
 * UTF-8 (ripgrep sends base64 `bytes` instead of `text`) yields a placeholder
 * preview rather than failing the whole search. With `onlyMatching`, a match
 * record yields one entry per non-empty submatch instead of its whole line,
 * because `rg --json` ignores `--only-matching`.
 */
function parseRecord(line: string, onlyMatching: boolean): GrepMatch[] | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch (error: unknown) {
    throw malformedRecord('a line is not JSON', error)
  }
  if (typeof parsed !== 'object' || parsed === null) throw malformedRecord('a record is not an object')
  const record = parsed as { type?: unknown; data?: unknown }
  // Non-match record types (begin/end/context/summary — and any future type)
  // are transport framing, not results: skipped, not malformed.
  if (record.type !== 'match' && record.type !== 'context') return undefined
  const flag = record.type === 'context' ? { context: true } : {}
  if (typeof record.data !== 'object' || record.data === null) throw malformedRecord('a match record has no data')
  const data = record.data as { path?: unknown; line_number?: unknown; lines?: unknown; submatches?: unknown }
  const pathText = typeof data.path === 'object' && data.path !== null ? (data.path as { text?: unknown }).text : undefined
  if (typeof pathText !== 'string') throw malformedRecord('a match record has no path text')
  if (typeof data.line_number !== 'number') throw malformedRecord('a match record has no line number')
  if (typeof data.lines !== 'object' || data.lines === null) throw malformedRecord('a match record has no line content')
  const lines = data.lines as { text?: unknown; bytes?: unknown }
  if (typeof lines.text === 'string') {
    const base = { path: pathText, lineNumber: data.line_number }
    if (onlyMatching && record.type === 'match' && Array.isArray(data.submatches)) {
      return data.submatches.flatMap((submatch: unknown) => {
        const text = typeof submatch === 'object' && submatch !== null ? (submatch as { match?: { text?: unknown } }).match?.text : undefined
        return typeof text === 'string' && text !== '' ? [{ ...base, line: text.replace(/\r?\n$/, '') }] : []
      })
    }
    return [{ ...base, line: lines.text.replace(/\r?\n$/, ''), ...flag }]
  }
  if (typeof lines.bytes === 'string') {
    return [{ path: pathText, lineNumber: data.line_number, line: '(line is not valid UTF-8)', ...flag }]
  }
  throw malformedRecord('a match record has neither line text nor bytes')
}

/**
 * Parse complete `rg --json` stdout into flat matches, in output order (ripgrep
 * emits one file's matches contiguously). Only `match` and `context` records are consumed.
 *
 * @param stdout - the complete raw `rg --json` stdout.
 * @param onlyMatching - report each matched part of a line as its own entry (`-o`).
 * @returns the flat matches; empty for output with no match records.
 */
export function parseGrepMatches(stdout: string, onlyMatching = false): GrepMatch[] {
  const matches: GrepMatch[] = []
  for (const line of stdout.split('\n')) {
    if (line.length === 0) continue
    const parsed = parseRecord(line, onlyMatching)
    if (parsed !== undefined) matches.push(...parsed)
  }
  return matches
}

/** `match` / `matches` for a count. */
function matchNoun(count: number): string {
  return count === 1 ? 'match' : 'matches'
}

/**
 * Group flat matches by file (first-seen order) into the model-facing body:
 * each file's display path, then one `Line N: <text>` row per match
 * (`Line N- <text>` for a context line, as ripgrep separates them), or the bare
 * text when line numbers are off.
 *
 * @param matches - the flat matches to render.
 * @param lineNumbers - prefix each row with its line number (`-n`, default true).
 * @returns the grouped body text.
 */
export function formatGrepMatches(matches: GrepMatch[], lineNumbers = true): string {
  const byFile = new Map<string, GrepMatch[]>()
  for (const match of matches) {
    const group = byFile.get(match.path)
    if (group !== undefined) group.push(match)
    else byFile.set(match.path, [match])
  }
  const sections: string[] = []
  for (const [path, group] of byFile) {
    sections.push(`${path}\n${group.map(m => lineNumbers ? `Line ${m.lineNumber}${m.context === true ? '-' : ':'} ${m.line}` : m.line).join('\n')}`)
  }
  return sections.join('\n\n')
}

/**
 * Normalize one matched line into its error signature: every maximal
 * alphanumeric run becomes `<N>` (digits only) or `<ID>` (a mixed digits-and-
 * letters run of at least three characters — timestamps' letter-bearing
 * segments, ids, hashes); letters-only words and shorter mixed runs stay.
 * Whitespace then collapses. Lines differing only in timestamps, counters, or
 * ids share one signature.
 *
 * @param line - one matched or context line's text.
 * @returns the normalized signature.
 */
export function normalizeErrorSignature(line: string): string {
  return line
    .replace(/[0-9A-Za-z]+/g, run => {
      const hasDigit = /[0-9]/.test(run)
      const hasLetter = /[A-Za-z]/.test(run)
      if (hasDigit && hasLetter) return run.length >= 3 ? '<ID>' : run
      return hasDigit ? '<N>' : run
    })
    .replace(/\s+/g, ' ')
    .trim()
}

/** One group of retained lines sharing a normalized error signature. */
export interface GrepSignatureGroup {
  /** The normalized signature shared by the group's lines. */
  signature: string
  /** How many retained lines carry the signature. */
  count: number
  /** `path:lineNumber` locator of each raw line, in retained order; a context line's locator ends with `-`, as `Line N-` marks it. */
  offsets: string[]
}

/**
 * Group retained content lines by normalized error signature, most-repeated
 * first (ties keep first-seen order): the data step of the `groupErrors`
 * post-processing. Each group keeps its raw lines' `path:line` offsets, so
 * every raw line stays retrievable.
 *
 * @param matches - the retained matches and context lines to group.
 * @returns the signature groups, ordered by count then first appearance.
 */
export function groupGrepMatchesBySignature(matches: GrepMatch[]): GrepSignatureGroup[] {
  const groups = new Map<string, GrepSignatureGroup>()
  for (const match of matches) {
    const signature = normalizeErrorSignature(match.line)
    const offset = `${match.path}:${match.lineNumber}${match.context === true ? '-' : ''}`
    const group = groups.get(signature)
    if (group !== undefined) {
      group.count += 1
      group.offsets.push(offset)
    } else {
      groups.set(signature, { signature, count: 1, offsets: [offset] })
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}

/**
 * The grouped content body: a note on the grouping, then one block per
 * signature — the repeat count, the normalized signature, and the indented
 * `path:line` offsets of its raw lines — most-repeated first.
 *
 * @param matches - the retained matches and context lines to group.
 * @returns the grouped body text.
 */
function formatGroupedGrepMatches(matches: GrepMatch[]): string {
  const groups = groupGrepMatchesBySignature(matches)
  const note = `Grouped the matches into ${groups.length} ${groups.length === 1 ? 'error-signature group' : 'error-signature groups'} (most-repeated first); each group lists its count and the file:line offsets of its raw lines, so the raw output stays retrievable. Read a file at those offsets for the ungrouped text.`
  return `${note}\n\n${groups.map(group => `×${group.count}  ${group.signature}\n  ${group.offsets.join(', ')}`).join('\n\n')}`
}

/**
 * The content body for retained rows: the flat per-line listing, or — with
 * `groupErrors` on and the flat listing over `groupErrorsMinBytes` bytes —
 * the signature-grouped listing.
 *
 * @param matches - the retained matches and context lines to render.
 * @param lineNumbers - prefix each flat row with its line number (`-n`).
 * @param caps - the deployment's grep caps carrying the grouping switch.
 * @returns the body text.
 */
function formatGrepContentBody(matches: GrepMatch[], lineNumbers: boolean, caps: GrepToolCaps): string {
  const flat = formatGrepMatches(matches, lineNumbers)
  if (!caps.groupErrors || Buffer.byteLength(flat, 'utf8') <= caps.groupErrorsMinBytes) return flat
  return formatGroupedGrepMatches(matches)
}

/**
 * Format the model-facing `grep` result: a found-count header, the retained
 * matches grouped by file — or, with `caps` and `groupErrors` on over the size
 * threshold, by error signature — then, when the result was capped, a footer
 * carrying either the formatted-spill recovery locator or the could-not-save
 * explanation. The omitted count is a budget fact: the search itself completed.
 *
 * @param retained - the retention outcome over every parsed match.
 * @param spillRef - the saved complete-result reference, or `undefined` when unsaved.
 * @param lineNumbers - prefix each row with its line number (`-n`, default true).
 * @param caps - the deployment's grep caps; when given, an over-threshold listing is signature-grouped.
 * @returns the model-facing text.
 */
export function formatGrepOutput(retained: RetainedItems<GrepMatch>, spillRef: SpillRef | undefined, lineNumbers = true, caps?: GrepToolCaps): string {
  const header = retained.truncated
    ? `Found ${retained.kept} of ${retained.seen} matches`
    : `Found ${retained.seen} ${matchNoun(retained.seen)}`
  const body = caps === undefined ? formatGrepMatches(retained.items, lineNumbers) : formatGrepContentBody(retained.items, lineNumbers, caps)
  if (!retained.truncated) return `${header}\n\n${body}`
  const recovery = spillRef !== undefined
    ? `Full grep result stored at: ${spillRef.locator}. ${spillRef.retrievalHint}`
    : 'The complete result could not be saved; narrow pattern, path, or include to see more.'
  return `${header}\n\n${body}\n\n(${recovery})`
}

/** `file` / `files` for a count. */
function fileNoun(count: number): string {
  return count === 1 ? 'file' : 'files'
}

/** The entry cap one call applies: its `head_limit` (0 = no cap), else the `grepMaxMatches` config. */
function grepLimit(args: GrepArgs, caps: GrepToolCaps): number {
  return args.head_limit === 0 ? Number.MAX_SAFE_INTEGER : args.head_limit ?? caps.maxMatches
}

/**
 * Whether a capped result is recovered through the formatted spill file: only default `content` paging
 * (no `head_limit`, no `offset`). Every other capped result tells the model which `offset` shows more.
 * @param args - the call's validated arguments.
 * @returns true when the over-cap content is saved to a spill file.
 */
export function grepSpillsOverCap(args: GrepArgs): boolean {
  return args.output_mode === 'content' && args.head_limit === undefined && (args.offset ?? 0) === 0
}

/** Per-file match counts (context lines excluded), in first-seen file order. */
function fileCounts(matches: GrepMatch[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const match of matches) {
    if (match.context !== true) counts.set(match.path, (counts.get(match.path) ?? 0) + 1)
  }
  return counts
}

/** The empty-page text: no matches at all, or none left past `offset`. */
function emptyGrep(total: number, offset: number): string {
  return total === 0 ? 'No matches found' : `No results at offset ${offset} (${total} in total)`
}

/** The paging footer of a capped page that starts at `offset`. */
function pageFooter(offset: number, kept: number, seen: number): string {
  return `(Showing ${offset + 1}-${offset + kept} of ${offset + seen}. Pass offset=${offset + kept} to see more.)`
}

/**
 * Format the model-facing `grep` text for the call's `output_mode`, `offset`, and `head_limit`:
 * `files_with_matches` lists matching paths, `count` lists `path:N` rows, `content` lists matching
 * (and context) lines grouped by file — or, with `caps.groupErrors` on and the flat listing over
 * `caps.groupErrorsMinBytes` bytes, grouped by error signature with counts and raw-line offsets.
 * @param args - the call's validated arguments.
 * @param matches - every parsed match and context line.
 * @param caps - the deployment's grep caps.
 * @param spillRef - the saved complete content result, when the default content cap spilled.
 * @returns the model-facing text.
 */
export function formatGrepResult(args: GrepArgs, matches: GrepMatch[], caps: GrepToolCaps, spillRef?: SpillRef): string {
  const offset = args.offset ?? 0
  const limit = grepLimit(args, caps)
  if (args.output_mode === 'content') {
    const lineNumbers = args['-n'] !== false
    const retained = retainGrepMatches(matches.slice(offset), limit, caps.maxLineBytes)
    if (retained.seen === 0) return emptyGrep(matches.length, offset)
    if (!retained.truncated || grepSpillsOverCap(args)) return formatGrepOutput(retained, spillRef, lineNumbers, caps)
    return `Found ${offset + retained.seen} lines\n\n${formatGrepContentBody(retained.items, lineNumbers, caps)}\n\n${pageFooter(offset, retained.kept, retained.seen)}`
  }
  const counts = fileCounts(matches)
  const entries = args.output_mode === 'count' ? [...counts].map(([path, count]) => `${path}:${count}`) : [...counts.keys()]
  const retained = retainGlobPaths(entries.slice(offset), limit)
  if (retained.seen === 0) return emptyGrep(entries.length, offset)
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0)
  const header = args.output_mode === 'count'
    ? `Found ${total} ${matchNoun(total)} in ${counts.size} ${fileNoun(counts.size)}`
    : `Found ${counts.size} ${fileNoun(counts.size)}`
  const footer = retained.truncated ? `\n\n${pageFooter(offset, retained.kept, retained.seen)}` : ''
  return `${header}\n\n${retained.items.join('\n')}${footer}`
}

/** Project the search-card metadata for the same page {@link formatGrepResult} shows. */
function grepMeta(args: GrepArgs, matches: GrepMatch[], caps: GrepToolCaps): SearchMeta {
  const offset = args.offset ?? 0
  const limit = grepLimit(args, caps)
  if (args.output_mode === 'content') {
    return grepSearchMeta(retainGrepMatches(matches.slice(offset), limit, caps.maxLineBytes), caps.maxMetaBytes)
  }
  return globSearchMeta(retainGlobPaths([...fileCounts(matches).keys()].slice(offset), limit), caps.maxMetaBytes)
}

/**
 * Pending-call presentation: a search card titled by the pattern (and target /
 * include or glob filter). An exact empty filter contributes no suffix.
 *
 * @param args - the raw tool arguments; `pattern`, `path`, `include` and `glob` feed the title.
 * @returns the generic card view (`kind: 'search'`) shown while the call runs.
 */
export function presentGrepCall(args: GrepArgs): GenericCallView {
  const where = args.path !== undefined ? ` in ${args.path}` : ''
  const filters = [args.include, args.glob].filter(filter => filter !== undefined && filter !== '')
  const filter = filters.length > 0 ? ` (${filters.join(' ')})` : ''
  return { card: 'generic', title: `Grep ${args.pattern}${where}${filter}`, kind: 'search', rawInput: args.pattern }
}

/**
 * Completed-call presentation: the search card projected from the result's
 * `presentationMeta` (matches grouped by file, with the truncation signal). A UI
 * without a search card falls back to the raw `tool/result` content, so the view
 * carries no result text of its own: `matches` for content output, `paths` for the
 * file and count modes. Malformed or absent metadata (an obsolete or
 * hand-edited replayed log) falls back to the generic card.
 *
 * @param _args - the raw tool arguments; unused, the view derives from the result.
 * @param result - the final model-facing tool result carrying the projected metadata.
 * @returns the search card view, or `undefined` for the generic fallback.
 */
export function presentGrepResult(
  _args: GrepArgs,
  result: ToolResult,
): SearchResultView | undefined {
  if (result.isError) return undefined
  const view = searchViewFromMeta(result.meta)
  return view
}

/**
 * Register the `grep` tool and its system-prompt guidance with the same lifetime.
 *
 * @param ctx - the plugin context; registrations are effects scoped to it, and
 *   execution uses its `subprocess` service.
 * @param caps - the deployment's resolved grep caps (plugin config after defaulting).
 */
export function applyGrepTool(ctx: Context, caps: GrepToolCaps): void {
  const searchExecHost = createExecHostSearch(ctx)
  const tool = defineTool({
    name: 'grep',
    guidance: {
      order: 'TOOL_GREP',
      text: 'Use the grep tool — not shell grep or rg — to search file contents. Use read on a matched file when you need surrounding context.',
      retirement: 'The grep tool is no longer available. Its guidance no longer applies.',
    },
    description: 'Search file contents with a ripgrep regular expression. By default returns the paths of matching files; '
      + 'output_mode "content" returns matching lines with line numbers grouped by file, "count" returns match counts per file. '
      + `Returns up to ${caps.maxMatches} entries unless head_limit says otherwise; page with offset.`,
    parameters: {
      pattern: { type: 'string', required: true, description: 'Regular expression to search for (ripgrep syntax).' },
      path: { type: 'string', description: 'File or directory to search. Defaults to the session workspace; a relative path resolves against it.' },
      include: { type: 'string', description: 'Glob filter for which files to search (e.g. "*.ts", "*.{js,jsx}"); several globs may be separated by spaces or commas, and a leading "!" excludes. Same as glob.' },
      glob: { type: 'string', description: 'Same as include (rg --glob), e.g. "*.js" or "*.{ts,tsx}".' },
      type: { type: 'string', description: 'Ripgrep file type to search (rg --type), e.g. "ts", "py", "rust".' },
      output_mode: {
        type: 'string', enum: [...GREP_OUTPUT_MODES],
        description: '"files_with_matches" (default) lists matching file paths; "content" lists matching lines; "count" lists match counts per file.',
      },
      '-i': { type: 'boolean', description: 'Case-insensitive search.' },
      '-n': { type: 'boolean', description: 'Show line numbers. Content mode only; defaults to true.' },
      '-o': { type: 'boolean', description: 'Show only the matched part of each line, one match per row. Content mode only.' },
      '-A': { type: 'integer', description: 'Lines to show after each match. Content mode only.' },
      '-B': { type: 'integer', description: 'Lines to show before each match. Content mode only.' },
      '-C': { type: 'integer', description: 'Lines to show before and after each match. Content mode only.' },
      context: { type: 'integer', description: 'Same as -C.' },
      multiline: { type: 'boolean', description: 'Let patterns span lines; `.` also matches newlines.' },
      head_limit: {
        type: 'integer',
        description: `Show at most this many entries (lines, files, or count rows). Defaults to ${caps.maxMatches}; 0 means no limit.`,
      },
      offset: { type: 'integer', description: 'Skip this many entries before applying head_limit. Defaults to 0.' },
    },
    timeoutMs: caps.timeoutMs,
    host: 'bound',
    // Matches record no file observation; over-cap spilling runs in model-ordered post-execute.
    isConcurrencySafe: () => true,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          matches: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                path: { type: 'string', required: true },
                lineNumber: { type: 'integer', required: true },
                line: { type: 'string', required: true },
                context: { type: 'boolean', description: 'A context line requested with -A/-B/-C, not a match.' },
              },
            },
          },
          incomplete: {
            type: 'string',
            description: "Ripgrep's diagnostics for what it could not search, present only when part of the search "
              + 'failed; the matches are everything ripgrep found in the paths it could search. Empty when ripgrep '
              + 'printed no diagnostics.',
          },
        },
      },
      render: (args, value) => [{
        type: 'text',
        text: withPartialDiagnostics(formatGrepResult(args, value.matches, caps), value.incomplete),
      }],
      presentationMeta: (args, value) => grepMeta(args, value.matches, caps),
    },
    async execute(args, exec) {
      const input = parseGrepArgs(args)
      const argv = buildGrepCommand(input)
      const run = exec.host === undefined
        ? await runRipgrep(ctx, exec, 'grep', argv, caps.rawOutputMaxBytes, caps.graceMs, caps.stderrMaxBytes)
        : await searchExecHost(exec, exec.host, 'grep', argv, caps.rawOutputMaxBytes)

      const all: GrepMatch[] = []
      for (const raw of parseGrepMatches(run.stdout, input.onlyMatching === true)) {
        const match: GrepMatch = {
          path: toWorkdirRelative(raw.path, run.workdir),
          lineNumber: raw.lineNumber,
          line: raw.line,
          ...raw.context === true ? { context: true } : {},
        }
        all.push(match)
      }
      const outcome = classifySearchRun('grep', run, all.length)
      if (outcome.error !== undefined) throw outcome.error
      return { matches: all, ...outcome.incomplete !== undefined ? { incomplete: outcome.incomplete } : {} }
    },
    presentCall: presentGrepCall,
    presentResult: presentGrepResult,
  })
  ctx.tools.register(tool)

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const value = acceptedDirectCallValue(tool, exec, result, decision) as GrepValue | undefined
    if (value === undefined) return decision
    const args = exec.arguments as GrepArgs
    const matches = value.matches
    if (!grepSpillsOverCap(args) || matches.length <= caps.maxMatches) return decision
    // The spill artifact holds the COMPLETE result: preview each line, but keep
    // every match (no inline cap), so the recovery file is the full search.
    const previewedAll = matches.map(match => ({ ...match, line: previewLine(match.line, caps.maxLineBytes) }))
    const spillRef = await trySaveFormattedResult(
      ctx,
      exec,
      'grep-results.txt',
      `Found ${matches.length} ${matchNoun(matches.length)}\n\n${formatGrepMatches(previewedAll, args['-n'] !== false)}`,
    )
    return {
      kind: 'accept',
      content: [{
        type: 'text',
        text: withPartialDiagnostics(
          formatGrepResult(args, matches, caps, spillRef),
          value.incomplete,
        ),
      }],
      ...decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {},
    }
  })
}
