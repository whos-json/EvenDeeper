/**
 * Parsing and checking of subagent reports. Every Claude mode agent type
 * answers under the headings Result, Files changed, Evidence and Open issues;
 * a child stopped by its step budget answers under Done, Remaining and Findings.
 * @module @deepseek-ai/dsh-claude-mode/report
 */

/** Report headings every Claude mode agent type uses, in order. */
export const REPORT_HEADINGS = ['Result', 'Files changed', 'Evidence', 'Open issues'] as const

/** Model-facing instruction naming the required report headings. */
export const REPORT_FORMAT = 'End with a report under exactly these headings: "Result" (what you did or found), '
  + '"Files changed" (paths, or "none"), "Evidence" (each command you ran and its outcome, such as '
  + '`pnpm test foo` -> 12 passed; "none" if you ran nothing), and "Open issues" (what is unverified or left, or "none"). '
  + 'Give the report as your final reply, not through send_message.'

/**
 * How a report settles its ledger item:
 * - `verified`: complete, and Evidence names a check that ran.
 * - `unverified`: complete, but Evidence is missing or names no check.
 * - `partial`: the child reported remaining work or did not finish normally.
 */
export type ReportVerdict = 'verified' | 'unverified' | 'partial'

/** One parsed report. */
export interface ParsedReport {
  readonly verdict: ReportVerdict
  /** Section bodies keyed by lower-case heading. */
  readonly sections: Readonly<Record<string, string>>
  /** Normalized Evidence text, used to detect repeated runs that changed nothing. */
  readonly evidence: string
}

const HEADING_NAMES = 'result|files changed|evidence|open issues|done|remaining|findings'
const HEADING = new RegExp(`^\\s*(?:#{1,6}\\s*|\\*\\*|__)?(${HEADING_NAMES})(?:\\*\\*|__)?\\s*:?(?:\\*\\*|__)?\\s*(.*)$`, 'i')
const EMPTY = /^(?:none|n\/a|na|nothing|-|—|not run|no checks?(?: run)?|did not run.*|none run)\.?$/i
const CHECK = /`[^`\n]+`|\b(?:ran|run|exit(?:ed)?(?: code)?|pass(?:ed|es)?|fail(?:ed|s|ures?)?|ok|succeeded|green|\d+\s+tests?)\b/i

/**
 * Split report text into its headed sections.
 * @param text - the child's final answer.
 * @returns section bodies keyed by lower-case heading; text before the first heading is dropped.
 */
export function reportSections(text: string): Record<string, string> {
  const sections: Record<string, string> = {}
  let current: string | undefined
  for (const line of text.split(/\r?\n/)) {
    const match = HEADING.exec(line)
    if (match) {
      current = (match[1] ?? '').toLowerCase()
      sections[current] = (match[2] ?? '').trim()
      continue
    }
    if (current !== undefined) sections[current] = `${sections[current] ?? ''}\n${line}`.trim()
  }
  return sections
}

function filled(body: string | undefined): boolean {
  if (body === undefined) return false
  const text = body.replace(/^[\s*-]+/gm, '').trim()
  return text.length > 0 && !EMPTY.test(text)
}

/**
 * Parse a child's final answer and decide its verdict.
 * @param text - the child's final answer.
 * @param completed - whether the child's run ended with stop reason `completed`.
 * @returns the verdict, sections and normalized evidence.
 */
export function parseReport(text: string, completed = true): ParsedReport {
  const sections = reportSections(text)
  const evidenceBody = sections['evidence'] ?? ''
  const evidence = evidenceBody.toLowerCase().replace(/\s+/g, ' ').trim()
  const partial = !completed || filled(sections['remaining'])
  const verdict: ReportVerdict = partial
    ? 'partial'
    : filled(evidenceBody) && CHECK.test(evidenceBody) ? 'verified' : 'unverified'
  return { verdict, sections, evidence }
}

/**
 * Shorten report text to about `max` characters, keeping every headed section:
 * the text is split at report headings and the budget is shared so short
 * sections stay whole and long ones are cut, each cut marked with `[…]`.
 * @param text - the report, possibly with a preamble before its first heading.
 * @param max - character budget.
 * @returns the text unchanged when it fits, else the shortened text.
 */
export function digestReport(text: string, max: number): string {
  if (text.length <= max) return text
  const blocks: string[][] = []
  for (const line of text.split(/\r?\n/)) {
    const last = blocks.at(-1)
    if (last === undefined || HEADING.test(line)) blocks.push([line])
    else last.push(line)
  }
  const allowed = new Map<number, number>()
  // Joining newlines count against the budget.
  let remaining = max - (blocks.length - 1)
  const joined = blocks.map(lines => lines.join('\n'))
  const order = joined.map((block, index) => ({ index, length: block.length })).sort((a, b) => a.length - b.length)
  for (const [position, { index, length }] of order.entries()) {
    const share = Math.min(length, Math.floor(remaining / (order.length - position)))
    allowed.set(index, share)
    remaining -= share
  }
  return joined.map((block, index) => {
    const share = allowed.get(index) ?? 0
    return block.length <= share ? block : `${block.slice(0, Math.max(0, share - 4)).trimEnd()} […]`
  }).join('\n')
}

/**
 * Normalize delegated task text so repeats compare equal despite whitespace or case.
 * @param text - task text.
 * @returns lower-case text with collapsed whitespace and no trailing punctuation.
 */
export function normalizeTask(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[.!\s]+$/, '').trim()
}
