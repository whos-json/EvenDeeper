/**
 * Permission rule parsing and matching in Claude Code syntax: `Tool` matches
 * every call of a tool, `Tool(specifier)` matches a call whose command or path
 * argument fits the specifier. Tool names compare case-insensitively, so
 * `Bash(git push:*)` matches the `bash` tool.
 * @module @deepseek-ai/dsh-tool-permission-rules/rules
 */

import picomatch from 'picomatch'
import { isAbsolute, posix, relative } from 'node:path'
import { ToolPermissionRulesError } from './error.ts'
import { screenShellCommand } from './shell.ts'
import type { ShellScreening, ShellSyntax } from './shell.ts'

/** One parsed rule. */
export interface PermissionRule {
  /** The rule as configured, quoted in decisions. */
  readonly source: string
  /** Lowercased tool name. */
  readonly tool: string
  /** The parenthesized specifier, or `undefined` for a whole-tool rule. */
  readonly specifier?: string
}

/** How the matcher reads one tool's arguments. */
export type ToolArgumentKind =
  | { readonly kind: 'shell'; readonly syntax: ShellSyntax; readonly argument: string }
  | { readonly kind: 'path'; readonly argument: string }

/** One call reduced to what rules match against. */
export interface RuleSubject {
  /** Lowercased tool name. */
  readonly tool: string
  /** Shell screening and grammar when the tool is a configured shell tool with a string command argument. */
  readonly shell?: ShellScreening & { readonly syntax: ShellSyntax }
  /** Candidate path strings (as given, and relative to the session directory) when the tool is a configured path tool. */
  readonly paths?: readonly string[]
}

/**
 * Parse one rule string.
 * @param source - `Tool` or `Tool(specifier)`.
 * @returns the parsed rule.
 * @throws {@link ToolPermissionRulesError} `INVALID_PERMISSION_RULE` for malformed text.
 */
export function parseRule(source: string): PermissionRule {
  const match = /^\s*([A-Za-z0-9_.:-]+)\s*(?:\((.*)\))?\s*$/s.exec(source)
  if (!match) {
    throw new ToolPermissionRulesError(`permission rule "${source}" is malformed; write "Tool" or "Tool(specifier)", e.g. "Bash(git push:*)"`, 'INVALID_PERMISSION_RULE')
  }
  const [, tool = '', rawSpecifier] = match
  const specifier = rawSpecifier?.trim()
  if (specifier === '') {
    throw new ToolPermissionRulesError(`permission rule "${source}" has an empty specifier; drop the parentheses to match every call of the tool`, 'INVALID_PERMISSION_RULE')
  }
  return { source, tool: tool.toLowerCase(), ...specifier === undefined ? {} : { specifier } }
}

/**
 * Reduce one call to its rule subject.
 * @param toolName - the called tool's name.
 * @param args - the parsed call arguments.
 * @param kind - how this tool's arguments are read, or `undefined` for whole-tool matching only.
 * @param cwd - the session directory relative path patterns resolve against, when known.
 * @returns the subject rules match against.
 */
export function ruleSubject(toolName: string, args: unknown, kind: ToolArgumentKind | undefined, cwd: string | undefined): RuleSubject {
  const tool = toolName.toLowerCase()
  const value = kind !== undefined && typeof args === 'object' && args !== null
    ? (args as Record<string, unknown>)[kind.argument]
    : undefined
  if (kind === undefined || typeof value !== 'string') return { tool }
  if (kind.kind === 'shell') return { tool, shell: { ...screenShellCommand(value, kind.syntax), syntax: kind.syntax } }
  // Normalizing removes `..` hops so `src/../secrets/x` is matched as `secrets/x`.
  const paths = [posix.normalize(value.replaceAll('\\', '/'))]
  if (cwd !== undefined && isAbsolute(value)) {
    const rel = relative(cwd, value).replaceAll('\\', '/')
    if (rel !== '' && !rel.startsWith('../') && rel !== '..' && !isAbsolute(rel)) paths.push(rel)
  }
  return { tool, paths }
}

/** Whether a shell simple command fits a command specifier (`prefix:*`, `*` wildcards, or exact text). */
function commandMatches(specifier: string, segment: string, syntax: ShellSyntax): boolean {
  const fold = (s: string): string => syntax === 'pwsh' ? s.toLowerCase() : s
  const spec = fold(specifier.replace(/\s+/g, ' ').trim())
  const subject = fold(segment)
  if (spec.endsWith(':*')) {
    const prefix = spec.slice(0, -2).trimEnd()
    return subject === prefix || subject.startsWith(`${prefix} `)
  }
  if (spec.includes('*')) {
    const escaped = spec.replace(/[|\\{}()[\]^$+?.]/g, String.raw`\$&`)
    return new RegExp(`^${escaped.replaceAll('*', '.*')}$`, 's').test(subject)
  }
  return subject === spec
}

/** Compiled path globs, keyed by specifier. */
const globs = new Map<string, (path: string) => boolean>()

/** Whether a path fits a glob specifier; `//abs` names an absolute path. */
function pathMatches(specifier: string, paths: readonly string[]): boolean {
  let test = globs.get(specifier)
  if (test === undefined) {
    const pattern = specifier.startsWith('//') ? specifier.slice(1) : specifier.replace(/^\.\//, '')
    test = picomatch(pattern, { dot: true, windows: false })
    globs.set(specifier, test)
  }
  const glob = test
  return paths.some(path => glob(path.replace(/^\.\//, '')))
}

/** `git` global options that take a separate value, and their `--opt=value` spellings. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])
/** PowerShell commands that delete items, so a recursion flag makes them recursive deletes. */
const PWSH_REMOVE = new Set(['rm', 'ri', 'del', 'erase', 'remove-item', 'rd', 'rmdir'])

/**
 * Restricting-only spellings of one simple command: `git` with its global options removed
 * (`git -C dir push` → `git push`), and a recursive delete with its flags in any order or split
 * (`rm -f -r x`, `Remove-Item x -r`) → `rm -r x`. Deny and ask rules match these as well as the
 * command as written, so they never widen what an allow rule admits.
 */
function restrictingVariants(segment: string, syntax: ShellSyntax): string[] {
  const words = segment.split(' ')
  const [command = '', ...rest] = words
  const name = syntax === 'pwsh' ? command.toLowerCase() : command
  if (name === 'git') {
    let index = 0
    while (index < rest.length) {
      const word = rest[index]!
      if (GIT_VALUE_OPTIONS.has(word)) index += 2
      else if (/^--(git-dir|work-tree|namespace)=/.test(word) || word === '--no-pager' || word === '--bare') index += 1
      else break
    }
    return index === 0 ? [] : [['git', ...rest.slice(index)].join(' ')]
  }
  const remove = syntax === 'pwsh' ? PWSH_REMOVE.has(name) : name === 'rm'
  if (!remove) return []
  const recursive = (word: string): boolean => syntax === 'pwsh'
    ? word.length >= 2 && '-recurse'.startsWith(word.toLowerCase())
    : word === '--recursive' || /^-[^-]*[rR]/.test(word)
  if (!rest.some(recursive)) return []
  const operands = rest.filter(word => !word.startsWith('-'))
  return [['rm', '-r', ...operands].join(' ')]
}

/**
 * Which simple commands of a shell subject a rule matches, for deny and ask
 * checks: any top-level or nested simple command counts, also in its
 * normalized `git` and recursive-delete spellings.
 * @param rule - the rule to test.
 * @param subject - the call's subject.
 * @returns whether the rule matches the call.
 */
export function ruleMatchesAny(rule: PermissionRule, subject: RuleSubject): boolean {
  if (rule.tool !== subject.tool) return false
  const { specifier } = rule
  if (specifier === undefined) return true
  const { shell, paths } = subject
  if (shell !== undefined) {
    return [...shell.segments, ...shell.nested]
      .flatMap(segment => [segment, ...restrictingVariants(segment, shell.syntax)])
      .some(segment => commandMatches(specifier, segment, shell.syntax))
  }
  return paths !== undefined && pathMatches(specifier, paths)
}

/** Outcome of checking a subject against allow rules. */
export type AllowMatch =
  | { readonly kind: 'allowed' }
  /** Every simple command matched, but the command contains constructs no allow rule can bound. */
  | { readonly kind: 'unsafe'; readonly constructs: readonly string[] }
  /** Some simple commands matched an allow rule but these did not. */
  | { readonly kind: 'partial'; readonly unmatched: readonly string[] }
  | { readonly kind: 'none' }

/**
 * Check a subject against allow rules. A shell call is allowed only when it
 * has no unsafe construct and every top-level simple command matches some
 * allow rule on its own; a path call when a rule's glob fits its path.
 * @param rules - the allow rules.
 * @param subject - the call's subject.
 * @returns whether the call is allowed, and why not when some rule matched.
 */
export function matchAllow(rules: readonly PermissionRule[], subject: RuleSubject): AllowMatch {
  const own = rules.filter(rule => rule.tool === subject.tool)
  if (own.length === 0) return { kind: 'none' }
  const specifiers = own.flatMap(rule => rule.specifier ?? [])
  if (specifiers.length < own.length) return { kind: 'allowed' }
  const { shell, paths } = subject
  if (shell !== undefined) {
    const { segments, unsafe, syntax } = shell
    const unmatched = segments.filter(segment => !specifiers.some(specifier => commandMatches(specifier, segment, syntax)))
    if (unmatched.length === segments.length) return { kind: 'none' }
    if (unmatched.length > 0) return { kind: 'partial', unmatched }
    if (unsafe.length > 0) return { kind: 'unsafe', constructs: unsafe }
    return { kind: 'allowed' }
  }
  if (paths !== undefined && specifiers.some(specifier => pathMatches(specifier, paths))) return { kind: 'allowed' }
  return { kind: 'none' }
}
