/**
 * Masking of secret-looking `KEY=VALUE` lines in model-facing tool output, and
 * detection of the placeholder the mask leaves behind.
 * @module @deepseek-ai/dsh-tool-permission-rules/secrets
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Key names whose values are masked. */
const SECRET_KEY = /TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|AUTH/i

/**
 * One `KEY=VALUE` line at line start, after an optional `N: ` (read output) or
 * `path:N:` / `path-N-` (grep output) prefix and an optional `export `, `set `
 * or `$env:`. Indented lines are left alone so source code such as
 * `  token = getToken()` is not masked.
 */
const ASSIGNMENT = /^((?:.*?[:-])?\d+[:-] ?|)((?:export |set |\$env:)?)([A-Za-z_][\w.]*)( ?= ?)(.*?)(\r?)$/gm

/** The placeholder a masked value is replaced with; matches {@link MASKED_PLACEHOLDER}. */
const placeholder = (length: number): string => `<redacted: ${length} chars>`

/** Matches a masked-value placeholder inside tool arguments. */
export const MASKED_PLACEHOLDER = /<redacted: \d+ chars>/

/** The note appended once to output in which values were masked. */
export const SECRET_MASK_NOTE = '[Values of secret-looking KEY=VALUE lines were masked by the harness as <redacted: N chars>; the files are unchanged. Do not quote a placeholder in an edit or command; edit such a line by its key, for example with a regex on `^KEY=`.]'

/**
 * Whether a path names a dotenv file: a basename starting with `.env` or ending in `.env`.
 * @param path - the path argument of a file read.
 * @returns true for `.env`, `.env.local`, `prod.env` and the like.
 */
export function isEnvFile(path: string): boolean {
  const base = path.replace(/^.*[\\/]/, '').toLowerCase()
  return base.startsWith('.env') || base.endsWith('.env')
}

/** Shortest value masked wherever it appears, so short values such as `debug` are not hunted down in unrelated output. */
const MIN_KNOWN_LENGTH = 8

/**
 * A pattern for one known value, also matching it with whitespace or `od`-style
 * offsets between its characters, as byte dumps print it.
 */
function knownPattern(value: string): RegExp {
  return new RegExp(value.split('').map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(String.raw`(?:\s|\b0[0-7]{6}\b)*`), 'g')
}

/**
 * Replace the values of secret-looking `KEY=VALUE` lines with a length placeholder,
 * then every other occurrence of a known secret value.
 * @param text - tool output text.
 * @param reveal - lowercased key names to leave unmasked.
 * @param known - secret values seen earlier, masked wherever they appear.
 * @param lines - whether `KEY=VALUE` lines are masked; false masks known values only.
 * @returns the masked text, the count of values masked, and the unquoted values found in `KEY=VALUE` lines.
 */
export function maskSecrets(
  text: string, reveal: ReadonlySet<string>, known: Iterable<string> = [], lines = true,
): { text: string; masked: number; values: string[] } {
  let masked = 0
  const values: string[] = []
  const mask = (line: string, prefix: string, lead: string, key: string, eq: string, value: string, cr: string): string => {
    if (value === '' || !SECRET_KEY.test(key) || reveal.has(key.toLowerCase()) || MASKED_PLACEHOLDER.test(value)) return line
    masked++
    values.push(value.replace(/^(['"])(.*)\1$/, '$2'))
    return `${prefix}${lead}${key}${eq}${placeholder(value.length)}${cr}`
  }
  let out = lines ? text.replace(ASSIGNMENT, mask) : text
  for (const value of known) {
    if (value.length < MIN_KNOWN_LENGTH) continue
    out = out.replace(knownPattern(value), () => { masked++; return placeholder(value.length) })
  }
  return { text: out, masked, values }
}

/**
 * Secret values of the dotenv files directly inside a directory.
 * @param dir - the Session's working directory.
 * @param reveal - lowercased key names to leave out.
 * @returns the unquoted values of secret-looking keys; unreadable files contribute nothing.
 */
export function dotenvSecrets(dir: string, reveal: ReadonlySet<string>): string[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch (_unreadableDirectory) {
    return []
  }
  return names.filter(isEnvFile).flatMap((name) => {
    try {
      return maskSecrets(readFileSync(join(dir, name), 'utf8'), reveal).values
    } catch (_unreadableFile) {
      // A directory named like a dotenv file, or one being written, has no values to collect.
      return []
    }
  })
}
