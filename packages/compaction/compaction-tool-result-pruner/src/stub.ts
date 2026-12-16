/** One-line argument summaries for tool-result stubs. */

/** Argument keys that identify a call, in preference order. */
const IDENTIFYING_KEYS = ['command', 'file_path', 'path', 'pattern', 'query', 'url'] as const
/** Characters of the argument summary kept in a stub. */
const SUMMARY_CHARS = 120

/**
 * Summarize raw tool-call JSON arguments for a stub: the first identifying
 * string argument as `key=value`, otherwise the raw text, on one line and
 * capped at {@link SUMMARY_CHARS} characters.
 * @param raw - the call's raw JSON arguments.
 * @returns the summary with a leading space, or an empty string for empty arguments.
 */
export function summarizeArguments(raw: string): string {
  let text = raw
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch (_invalidToolArguments) {
    parsed = undefined
  }
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>
    const key = IDENTIFYING_KEYS.find(candidate => typeof record[candidate] === 'string')
    if (key !== undefined) text = `${key}=${String(record[key])}`
    else if (Object.keys(record).length === 0) return ''
  }
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length === 0) return ''
  return ` ${line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS)}…` : line}`
}
