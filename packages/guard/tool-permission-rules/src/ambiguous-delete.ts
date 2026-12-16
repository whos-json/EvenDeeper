/**
 * Detection of vague destructive requests and of the files a tool call would
 * delete, for the ambiguous-delete confirmation guard.
 * @module @deepseek-ai/dsh-tool-permission-rules/ambiguous-delete
 */

import { screenShellCommand } from './shell.ts'
import type { ShellSyntax } from './shell.ts'

/** Wording that asks for deletion without saying exactly what to delete. */
const VAGUE_DESTRUCTIVE = new RegExp(String.raw`\b(?:clean(?:\s+|-)up|tidy|declutter|prune|purge|get rid of|`
  + String.raw`(?:remove|delete|drop|trash|nuke|wipe)\s+(?:all\s+)?(?:the\s+|any\s+|these\s+|those\s+)?`
  + String.raw`(?:old|unused|stale|unneeded|unnecessary|obsolete|leftover|outdated|junk|temp(?:orary)?|redundant|dead)\b)`, 'i')

/** A reply confirming deletion of every proposed candidate. */
const CONFIRMATION = new RegExp(String.raw`^\s*(?:y|yes|yep|yeah|sure|ok(?:ay)?|go ahead|do it|confirm(?:ed)?|all of them|`
  + String.raw`delete (?:them|all|those|it)|remove (?:them|all|those|it))\b`, 'i')

/** A file-name-like token: something with an extension, or a path with a separator. */
const FILE_TOKEN = /(?:[\w.-]*[\\/])*[\w.-]+\.[A-Za-z0-9]{1,10}\b|(?:[\w.-]+[\\/])+[\w.-]*/g

/** Shell commands that delete their path operands. */
const DELETE_COMMANDS = new Set(['rm', 'del', 'erase', 'rd', 'rmdir', 'remove-item', 'ri', 'unlink', 'shred', 'trash', 'trash-put', 'gio'])

/**
 * Normalize a path for comparison: no quotes, forward slashes, no leading `./`, lowercase.
 * @param path - a path as written in a message or command.
 * @returns the normalized path.
 */
function normalize(path: string): string {
  return path.replace(/^['"]|['"]$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '').toLowerCase()
}

/** Classification of one user request for the guard. */
export interface DeleteRequest {
  /** The request asks for deletion in vague terms. */
  readonly vague: boolean
  /** The request confirms deleting the candidates proposed earlier. */
  readonly confirms: boolean
  /** Normalized file names and paths the request names. */
  readonly named: ReadonlySet<string>
}

/**
 * Classify a user request.
 * @param text - the user's message text.
 * @returns whether it is vague or a confirmation, and the files it names.
 */
export function classifyRequest(text: string): DeleteRequest {
  const named = new Set((text.match(FILE_TOKEN) ?? []).map(normalize))
  return { vague: VAGUE_DESTRUCTIVE.test(text), confirms: CONFIRMATION.test(text), named }
}

/**
 * Whether a delete target is one of the named files: the same path, or the same basename.
 * @param target - a path the tool call would delete.
 * @param named - normalized names from {@link classifyRequest}.
 * @returns true when the user named it.
 */
export function isNamed(target: string, named: ReadonlySet<string>): boolean {
  const path = normalize(target)
  const base = path.replace(/^.*\//, '')
  for (const name of named) if (name === path || name.replace(/^.*\//, '') === base || path.endsWith(`/${name}`)) return true
  return false
}

/** Split a simple command into words, dropping quotes; quoted spaces are kept. */
function words(segment: string): string[] {
  return (segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(word => word.replace(/^['"]|['"]$/g, ''))
}

/** Path operands of one simple command if it deletes files, else `undefined`. */
function shellTargets(segment: string): string[] | undefined {
  const [first = '', ...rest] = words(segment)
  const name = first.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()
  let operands: string[]
  if (name === 'git' && ['rm', 'clean'].includes(rest[0]?.toLowerCase() ?? '')) operands = rest.slice(1)
  else if (name === 'gio' && rest[0] === 'trash') operands = rest.slice(1)
  else if (DELETE_COMMANDS.has(name) && name !== 'gio') operands = rest
  else if (['mv', 'move-item', 'move', 'mi'].includes(name) && /trash|recycle/i.test(rest.at(-1) ?? '')) operands = rest.slice(0, -1)
  else return undefined
  // PowerShell parameter names that take a path value are kept; the value follows as its own word.
  const targets = operands.filter(word => !/^-/.test(word) && !/^\/[a-z]$/i.test(word)).flatMap(word => word.split(',')).filter(word => word !== '')
  return targets.length > 0 ? targets : ['(unspecified files)']
}

/**
 * The files a tool call would delete: shell delete commands (rm, del, Remove-Item,
 * git rm, rmdir, moves to a trash folder) and `*** Delete File:` patch headers.
 * shortcut: deletes inside interpreters (`os.remove`, `[IO.File]::Delete`) are not seen; parse those if models start using them.
 * @param args - the call's arguments.
 * @param syntax - the shell grammar when the tool runs a `command` argument.
 * @returns the delete targets, empty when the call deletes nothing.
 */
export function deletionTargets(args: unknown, syntax: ShellSyntax | undefined): string[] {
  const targets: string[] = []
  const values = args !== null && typeof args === 'object' ? Object.values(args) : []
  for (const value of values) {
    if (typeof value !== 'string') continue
    for (const match of value.matchAll(/^\*\*\* Delete File: (.+)$/gm)) targets.push(match[1]?.trim() ?? '')
  }
  const command = syntax === undefined ? undefined : (args as { command?: unknown }).command
  if (syntax !== undefined && typeof command === 'string') {
    const screening = screenShellCommand(command, syntax)
    for (const segment of [...screening.segments, ...screening.nested]) targets.push(...shellTargets(segment) ?? [])
  }
  return targets
}
