/**
 * Conservative lexical screening of one shell command string for rule matching.
 * It splits a command into the simple commands a rule must match one by one and
 * names every construct whose effect a prefix rule cannot bound. It is not a
 * shell parser: any construct it does not model is reported as unsafe.
 * @module @deepseek-ai/dsh-tool-permission-rules/shell
 */

/** Shell grammar the screener applies: POSIX-family `bash` or PowerShell `pwsh`. */
export type ShellSyntax = 'bash' | 'pwsh'

/** Result of screening one command string. */
export interface ShellScreening {
  /** Top-level simple commands, trimmed and whitespace-collapsed, in source order. */
  readonly segments: readonly string[]
  /**
   * Simple commands found inside command substitutions, subexpressions, and
   * script blocks. Deny and ask rules check them; allow rules never admit them.
   */
  readonly nested: readonly string[]
  /** Human-readable names of constructs that keep an allow rule from admitting the command; empty when none. */
  readonly unsafe: readonly string[]
}

/** Commands that execute their standard input, so piping into them runs downloaded or generated code. */
const INTERPRETERS = new Set([
  'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'python', 'python2', 'python3', 'perl', 'ruby', 'node', 'deno', 'bun', 'php', 'lua',
  'pwsh', 'powershell', 'cmd', 'iex', 'invoke-expression', 'invoke-command', 'icm', 'sudo', 'xargs', 'eval', 'source',
])

/** Lowercased command name of a simple command: its first word, with any directory and `.exe` suffix removed. */
function commandName(segment: string): string {
  const first = segment.split(' ', 1)[0] ?? ''
  return first.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()
}

/**
 * Screen one command string.
 * @param command - the full command text the tool would run.
 * @param syntax - which shell grammar applies.
 * @returns the top-level and nested simple commands plus the unsafe constructs found.
 */
export function screenShellCommand(command: string, syntax: ShellSyntax): ShellScreening {
  const unsafe = new Set<string>()
  const nested: string[] = []
  const segments = split(command, syntax, unsafe, nested)
  return { segments, nested, unsafe: [...unsafe] }
}

/** Separator between simple commands, recorded so pipes into interpreters can be flagged. */
type Separator = 'pipe' | 'other'

/**
 * Split `text` into top-level simple commands, recording unsafe constructs and
 * the simple commands nested inside substitutions.
 */
function split(text: string, syntax: ShellSyntax, unsafe: Set<string>, nested: string[]): string[] {
  const pwsh = syntax === 'pwsh'
  const escape = pwsh ? '`' : '\\'
  const out: { text: string; after: Separator | undefined }[] = []
  let current = ''
  const flush = (after: Separator | undefined): void => {
    out.push({ text: current, after })
    current = ''
  }
  const nest = (inner: string): void => {
    for (const segment of split(inner, syntax, unsafe, nested)) nested.push(segment)
  }
  let i = 0
  while (i < text.length) {
    const ch = text.charAt(i)
    const next = text[i + 1]
    if (ch === escape) {
      // An escaped newline continues the line; any other escaped character is literal.
      if (next === '\n') { current += ' '; i += 2; continue }
      current += ch + (next ?? '')
      i += 2
      continue
    }
    if (ch === '\'') {
      const end = pwsh ? findPwshSingleQuoteEnd(text, i + 1) : text.indexOf('\'', i + 1)
      if (end < 0) { unsafe.add('unterminated quote'); current += text.slice(i); break }
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (ch === '"') {
      const end = scanDoubleQuote(text, i + 1, syntax, unsafe, nest)
      if (end < 0) { unsafe.add('unterminated quote'); current += text.slice(i); break }
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (ch === '$' && next === '(') {
      const end = matchClose(text, i + 1, '(', ')', syntax)
      unsafe.add(pwsh ? 'subexpression $(...)' : 'command substitution $(...)')
      if (end < 0) { unsafe.add('unbalanced parenthesis'); nest(text.slice(i + 2)); current += text.slice(i); break }
      nest(text.slice(i + 2, end))
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (!pwsh && ch === '`') {
      const end = text.indexOf('`', i + 1)
      unsafe.add('backtick command substitution')
      if (end < 0) { unsafe.add('unterminated backtick'); nest(text.slice(i + 1)); current += text.slice(i); break }
      nest(text.slice(i + 1, end))
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (!pwsh && (ch === '<' || ch === '>') && next === '(') {
      const end = matchClose(text, i + 1, '(', ')', syntax)
      unsafe.add('process substitution')
      if (end < 0) { unsafe.add('unbalanced parenthesis'); nest(text.slice(i + 2)); current += text.slice(i); break }
      nest(text.slice(i + 2, end))
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (pwsh && ch === '@' && next === '(') {
      const end = matchClose(text, i + 1, '(', ')', syntax)
      unsafe.add('array subexpression @(...)')
      if (end < 0) { unsafe.add('unbalanced parenthesis'); nest(text.slice(i + 2)); current += text.slice(i); break }
      nest(text.slice(i + 2, end))
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (ch === '(' || (pwsh && ch === '{')) {
      const close = ch === '(' ? ')' : '}'
      const end = matchClose(text, i, ch, close, syntax)
      const group = pwsh ? 'grouping expression (...)' : 'subshell (...)'
      unsafe.add(ch === '(' ? group : 'script block {...}')
      if (end < 0) { unsafe.add('unbalanced parenthesis'); nest(text.slice(i + 1)); current += text.slice(i); break }
      nest(text.slice(i + 1, end))
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (!pwsh && ch === '{' && current.trim() === '' && (next === ' ' || next === '\n' || next === '\t')) {
      const end = matchClose(text, i, '{', '}', syntax)
      unsafe.add('command group {...}')
      if (end < 0) { unsafe.add('unbalanced brace'); nest(text.slice(i + 1)); current += text.slice(i); break }
      nest(text.slice(i + 1, end))
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (ch === '\n' || ch === '\r' || ch === ';') { flush('other'); i += 1; continue }
    if (ch === '&' && next === '&') { flush('other'); i += 2; continue }
    if (ch === '|' && next === '|') { flush('other'); i += 2; continue }
    if (ch === '|') {
      flush('pipe')
      i += next === '&' ? 2 : 1
      continue
    }
    if (ch === '&') {
      // `>&2`, `2>&1`, and `&>` are redirections, not background separators.
      const previous = text[i - 1]
      if (!pwsh && (previous === '>' || previous === '<' || next === '>')) { current += ch; i += 1; continue }
      if (pwsh && current.trim() === '') { unsafe.add('call operator &'); current += ch; i += 1; continue }
      flush('other')
      i += 1
      continue
    }
    if (ch === '>') {
      const redirect = readRedirectTarget(text, i)
      if (!isHarmlessRedirect(redirect.target, pwsh)) unsafe.add('output redirection')
      current += text.slice(i, redirect.end)
      i = redirect.end
      continue
    }
    current += ch
    i += 1
  }
  flush(undefined)

  const segments: string[] = []
  let previousPipe = false
  for (const { text: raw, after } of out) {
    const segment = raw.replace(/\s+/g, ' ').trim()
    if (segment !== '') {
      if (previousPipe && INTERPRETERS.has(commandName(segment))) unsafe.add('pipe into an interpreter')
      if (!pwsh && /^[A-Za-z_][A-Za-z0-9_]*=/.test(segment)) unsafe.add('environment assignment prefix')
      if (/^\$/.test(segment) || (!pwsh && /^\S*\$/.test(segment))) unsafe.add('variable expansion in command position')
      if (pwsh && /^\.\s/.test(segment)) unsafe.add('dot-sourcing')
      segments.push(segment)
    }
    previousPipe = after === 'pipe'
  }
  return segments
}

/** Index of the `'` closing a PowerShell single-quoted string, where `''` is an escaped quote; -1 when unterminated. */
function findPwshSingleQuoteEnd(text: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] !== '\'') continue
    if (text[i + 1] === '\'') { i += 1; continue }
    return i
  }
  return -1
}

/**
 * Index of the `"` closing a double-quoted string starting at `from`, flagging
 * the substitutions that still expand inside it; -1 when unterminated.
 */
function scanDoubleQuote(text: string, from: number, syntax: ShellSyntax, unsafe: Set<string>, nest: (inner: string) => void): number {
  const pwsh = syntax === 'pwsh'
  const escape = pwsh ? '`' : '\\'
  let i = from
  while (i < text.length) {
    const ch = text[i]
    if (ch === escape) { i += 2; continue }
    if (ch === '"') {
      if (pwsh && text[i + 1] === '"') { i += 2; continue }
      return i
    }
    if (ch === '$' && text[i + 1] === '(') {
      const end = matchClose(text, i + 1, '(', ')', syntax)
      unsafe.add(pwsh ? 'subexpression $(...)' : 'command substitution $(...)')
      if (end < 0) return -1
      nest(text.slice(i + 2, end))
      i = end + 1
      continue
    }
    if (!pwsh && ch === '`') {
      const end = text.indexOf('`', i + 1)
      unsafe.add('backtick command substitution')
      if (end < 0) return -1
      nest(text.slice(i + 1, end))
      i = end + 1
      continue
    }
    i += 1
  }
  return -1
}

/**
 * Index of the delimiter closing the one at `open`, honoring quotes and escapes;
 * -1 when unbalanced.
 */
function matchClose(text: string, open: number, openChar: string, closeChar: string, syntax: ShellSyntax): number {
  const escape = syntax === 'pwsh' ? '`' : '\\'
  let depth = 0
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === escape) { i += 1; continue }
    if (ch === '\'') {
      const end = syntax === 'pwsh' ? findPwshSingleQuoteEnd(text, i + 1) : text.indexOf('\'', i + 1)
      if (end < 0) return -1
      i = end
      continue
    }
    if (ch === '"') {
      const end = scanDoubleQuote(text, i + 1, syntax, new Set(), () => {})
      if (end < 0) return -1
      i = end
      continue
    }
    if (ch === openChar) depth += 1
    else if (ch === closeChar) {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** The redirection target word after the `>` run starting at `at`, and the index after it. */
function readRedirectTarget(text: string, at: number): { target: string; end: number } {
  let i = at
  while (text[i] === '>' || text[i] === '&' || text[i] === '|') i += 1
  while (text[i] === ' ' || text[i] === '\t') i += 1
  const start = i
  while (i < text.length && !/[\s;&|<>()]/.test(text.charAt(i))) i += 1
  // `>&2` style duplications consumed the `&`; their target is a descriptor number.
  return { target: text.slice(at, i).includes('&') && start === i ? '&' : text.slice(start, i), end: i }
}

/** Whether a redirection writes nowhere persistent: a descriptor duplication or the null device. */
function isHarmlessRedirect(target: string, pwsh: boolean): boolean {
  if (target === '&' || /^\d$/.test(target)) return true
  return pwsh ? target.toLowerCase() === '$null' : target === '/dev/null'
}
