/**
 * Claude Code `@path` imports in instruction files: each `@path` token outside code is replaced by the file it names,
 * recursively up to {@link MAX_IMPORT_DEPTH} levels.
 *
 * @module @deepseek-ai/dsh-agent-instructions/imports
 */

import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/** Import nesting limit: a file imported through this many files is still read; deeper imports stay literal. */
export const MAX_IMPORT_DEPTH = 5

/** Reads one imported file by absolute path; undefined when it is missing, unreadable, or over the size cap. */
export type ImportReader = (absolutePath: string) => Promise<string | undefined>

/** A token at line start or after whitespace: `@` then a path that does not start with another `@`. */
const IMPORT_TOKEN = /`[^`]*`|(^|\s)@([^\s`@][^\s`]*)/g

/** Whether a line opens or closes a fenced code block. */
function isFence(line: string): boolean {
  return /^\s*(```|~~~)/.test(line)
}

/**
 * Resolve an import path: `~/` against the home directory, an absolute path as written, anything else against the
 * importing file's directory.
 * @param path - the path after `@`, trailing sentence punctuation removed.
 * @param importer - absolute path of the file holding the token.
 * @returns the absolute path to read.
 */
export function resolveImportPath(path: string, importer: string): string {
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return isAbsolute(path) ? resolve(path) : resolve(dirname(importer), path)
}

/**
 * Expand the `@path` imports of one instruction file. Tokens inside fenced code blocks or inline code spans stay as
 * written. A token naming a missing or unreadable file, a file already on the current import chain (a cycle), or a file
 * deeper than {@link MAX_IMPORT_DEPTH} stays as written. Imported content is expanded the same way relative to its own
 * file.
 * @param content - the file's text.
 * @param absolutePath - the file's absolute path, the base for relative imports.
 * @param read - reads one imported file.
 * @param signal - cancels the expansion between reads.
 * @returns the text with every resolvable import replaced by the imported file's expanded text.
 */
export async function expandImports(content: string, absolutePath: string, read: ImportReader, signal?: AbortSignal): Promise<string> {
  return expand(content, absolutePath, read, [resolve(absolutePath)], signal)
}

async function expand(content: string, file: string, read: ImportReader, chain: readonly string[], signal?: AbortSignal): Promise<string> {
  if (!content.includes('@')) return content
  const out: string[] = []
  let fenced = false
  for (const line of content.split('\n')) {
    const fence = isFence(line)
    if (fence) fenced = !fenced
    if (fence || fenced || !line.includes('@')) {
      out.push(line)
      continue
    }
    let expanded = ''
    let last = 0
    for (const match of line.matchAll(IMPORT_TOKEN)) {
      const [, lead, token] = match
      if (token === undefined) continue
      const path = token.replace(/[.,;:!?)\]]+$/, '')
      const target = resolveImportPath(path, file)
      if (chain.includes(target) || chain.length > MAX_IMPORT_DEPTH) continue
      signal?.throwIfAborted()
      const imported = await read(target)
      if (imported === undefined) continue
      const start = match.index + (lead ?? '').length
      expanded += line.slice(last, start) + (await expand(imported, target, read, [...chain, target], signal)).trimEnd()
      last = start + 1 + path.length
    }
    out.push(expanded + line.slice(last))
  }
  return out.join('\n')
}
