/**
 * Unified skill root discovery for both the local host and non-local execution hosts.
 *
 * {@link scanSkillRoots} is self-contained so it runs directly on the local host (over
 * `ctx.fs` or a local `fileOperations` adapter) and inside an execution host daemon
 * through `ctx.execHosts.define()`, collapsing `.git` root discovery, scanning
 * `.dsh/skills`, `.agents/skills`, `.claude/skills` and `.claude/commands`, and bounded skill file reading into one RPC.
 *
 * @module @deepseek-ai/dsh-skill-filesystem/discover
 */

import type * as nodePath from 'node:path'
import type { FileSystem } from '@deepseek-ai/dsh-fs'
import { z } from 'zod'

/** Skill sources produced by filesystem root discovery. */
export type FileSystemSkillSource =
  | 'project-dsh' | 'project-agents' | 'project-claude' | 'project-claude-commands' | 'custom'
  | 'user-dsh' | 'user-agents' | 'user-claude' | 'user-claude-commands' | 'bundled'

/**
 * How a root holds its files: `skills` holds `<name>/SKILL.md` bundles and flat `<name>.md` skills; `commands` holds
 * Claude Code custom commands, every `.md` file at any depth, named by its path with `:` between directories.
 */
export type SkillRootLayout = 'skills' | 'commands'

/** Filesystem operations required by {@link scanSkillRoots}; satisfied by `ctx.fs` and `ExecHostContext.files`. */
export type SkillDiscoveryFiles = Pick<FileSystem, 'resolve' | 'processPath' | 'stat' | 'listDir' | 'readText'>

/** One explicit skill root to scan. */
export interface SkillDiscoveryRootSpec {
  /** Skill source label for candidates discovered in this root. */
  readonly source: FileSystemSkillSource
  /** Directory path to scan. */
  readonly path: string
  /** Whether to skip the `.system` child entry (used by `user-dsh`). */
  readonly skipSystem?: boolean | undefined
  /** File layout of the root; absent means `skills`. */
  readonly layout?: SkillRootLayout | undefined
}

/** Request passed to {@link scanSkillRoots}. */
export interface SkillDiscoveryRequest {
  /** Working directory from which to locate `.git` and scan its project skill and command roots. */
  readonly projectCwd?: string | undefined
  /** Explicit roots to scan (appended after project roots when `projectCwd` is also set). */
  readonly roots?: readonly SkillDiscoveryRootSpec[] | undefined
  /** When true, only resolve root paths without listing or reading files. */
  readonly resolveOnly?: boolean | undefined
}

/** Minimal execution host required by {@link scanSkillRoots}; satisfied directly by `ExecHostContext`. */
export interface SkillDiscoveryHost {
  /** `FileSystem`-aligned file operations on the target host. */
  readonly files: SkillDiscoveryFiles
  /** Path utilities for the target platform. */
  readonly path: typeof nodePath
  /** Base working directory for resolving relative `projectCwd`. */
  readonly cwd: string
  /** Optional abort signal cancelling discovery. */
  readonly signal?: AbortSignal | undefined
  /** Optional message-size limit; when present, bounds total returned UTF-16 units. */
  readonly limits?: { readonly maxMessageBytes: number } | undefined
}

/** One discovered skill file or per-file read warning from a scanned skill root. */
export type SkillDiscoveryEntry =
  | {
    readonly kind: 'file'
    readonly locatorPath: string
    readonly directory: string
    readonly resolvedPath: string
    readonly content: string
    /** Command name derived from the file's path in a `commands` root; absent in a `skills` root. */
    readonly commandName?: string | undefined
  }
  | {
    readonly kind: 'warning'
    readonly locatorPath: string
    readonly message: string
  }

/** Outcome of scanning one skill root. */
export interface SkillDiscoveryRootResult {
  /** Skill source for this root. */
  readonly source: FileSystemSkillSource
  /** Directory path of this root. */
  readonly path: string
  /** Error message when scanning this root failed; absent on success. */
  readonly error?: string | undefined
  /** Discovered skill files and per-file warnings from this root. */
  readonly entries: readonly SkillDiscoveryEntry[]
}

/** Result returned by {@link scanSkillRoots}. */
export interface SkillDiscoveryResult {
  /** Outcomes for each scanned root in request order. */
  readonly roots: readonly SkillDiscoveryRootResult[]
}

const skillDiscoveryEntrySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('file'),
    locatorPath: z.string(),
    directory: z.string(),
    resolvedPath: z.string(),
    content: z.string(),
    commandName: z.string().optional(),
  }),
  z.object({
    kind: z.literal('warning'),
    locatorPath: z.string(),
    message: z.string(),
  }),
])

const skillDiscoveryRootResultSchema = z.object({
  source: z.enum([
    'project-dsh', 'project-agents', 'project-claude', 'project-claude-commands', 'custom',
    'user-dsh', 'user-agents', 'user-claude', 'user-claude-commands', 'bundled',
  ]),
  path: z.string(),
  error: z.string().optional(),
  entries: z.array(skillDiscoveryEntrySchema),
})

/** Validation schema for {@link SkillDiscoveryResult}. */
export const skillDiscoveryResultSchema: z.ZodType<SkillDiscoveryResult> = z.object({
  roots: z.array(skillDiscoveryRootResultSchema),
})

/**
 * Resolve optional project roots from `.git` and scan skill roots in one pass.
 *
 * Sent as source text via `ctx.execHosts.define()`, so this function references only its parameters and
 * JavaScript globals.
 *
 * @param request - project working directory and/or explicit skill roots to scan.
 * @param host - execution host providing `files`, `path`, `cwd`, optional `signal`, and optional `limits`.
 * @returns per-root file contents, warnings, or errors.
 */
export async function scanSkillRoots(
  request: SkillDiscoveryRequest,
  host: SkillDiscoveryHost,
): Promise<SkillDiscoveryResult> {
  const ENTRY_OVERHEAD_UNITS = 128
  const maxUnits = host.limits === undefined ? undefined : Math.max(0, Math.floor((host.limits.maxMessageBytes - 4096) / 2))
  const resolveOptions = host.signal === undefined ? undefined : { signal: host.signal }
  let usedUnits = 0

  const codeOf = (error: unknown): unknown =>
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined

  const isAbsent = (error: unknown): boolean => {
    const code = codeOf(error)
    return code === 'ENOENT' || code === 'ENOTDIR' || code === 'FS_NOT_FOUND' || code === 'FS_NOT_DIRECTORY'
  }

  const messageOf = (error: unknown): string => {
    if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
      return error.message
    }
    return String(error)
  }

  const hasGitMarker = async (dir: string): Promise<boolean> => {
    const marker = host.path.join(dir, '.git')
    let target
    try {
      target = await host.files.resolve(marker, resolveOptions)
    } catch (_unresolvable) {
      // A backend may reject or hide this candidate; continue walking upward.
      return false
    }
    try {
      return await host.files.stat(target, host.signal) !== undefined
    } catch (_unstatable) {
      // Missing or inaccessible .git candidate; continue walking upward.
      return false
    }
  }

  const specs: SkillDiscoveryRootSpec[] = []
  if (request.projectCwd !== undefined) {
    const start = host.path.resolve(host.cwd, request.projectCwd)
    let projectRoot = start
    let current = start
    while (true) {
      host.signal?.throwIfAborted()
      if (await hasGitMarker(current)) {
        projectRoot = current
        break
      }
      const parent = host.path.dirname(current)
      if (parent === current) break
      current = parent
    }
    host.signal?.throwIfAborted()
    specs.push(
      { source: 'project-dsh', path: host.path.join(projectRoot, '.dsh', 'skills') },
      { source: 'project-agents', path: host.path.join(projectRoot, '.agents', 'skills') },
      { source: 'project-claude', path: host.path.join(projectRoot, '.claude', 'skills') },
      { source: 'project-claude-commands', path: host.path.join(projectRoot, '.claude', 'commands'), layout: 'commands' },
    )
  }
  if (request.roots !== undefined) {
    specs.push(...request.roots)
  }

  if (request.resolveOnly === true) {
    return { roots: specs.map(spec => ({ source: spec.source, path: spec.path, entries: [] })) }
  }

  // Bounds a `commands` walk so a symlink cycle or a deep tree cannot run unbounded.
  const MAX_COMMAND_DEPTH = 8
  /** Every `.md` file under a `commands` root, depth-first in name order, with its `dir:name` command name. */
  const listCommandFiles = async (root: string): Promise<{ path: string; directory: string; commandName: string }[]> => {
    const found: { path: string; directory: string; commandName: string }[] = []
    const walk = async (dir: string, prefix: readonly string[]): Promise<void> => {
      host.signal?.throwIfAborted()
      const listed = await host.files.listDir(await host.files.resolve(dir, resolveOptions), host.signal)
      for (const entry of [...listed].sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith('.')) continue
        if (entry.type === 'directory') {
          if (prefix.length + 1 < MAX_COMMAND_DEPTH) await walk(entry.target.displayPath, [...prefix, entry.name])
        } else if (entry.type === 'file' && entry.name.endsWith('.md')) {
          found.push({ path: entry.target.displayPath, directory: dir, commandName: [...prefix, entry.name.slice(0, -3)].join(':') })
        }
      }
    }
    await walk(root, [])
    return found
  }

  const roots: SkillDiscoveryRootResult[] = []

  for (const spec of specs) {
    host.signal?.throwIfAborted()
    const entries: SkillDiscoveryEntry[] = []
    const rootStartUnits = usedUnits
    let rootError: string | undefined
    const admitEntry = (entry: SkillDiscoveryEntry, entryUnits: number): boolean => {
      if (maxUnits !== undefined) {
        if (usedUnits + entryUnits > maxUnits) {
          rootError = `cannot read "${entry.locatorPath}": skill discovery response exceeds the ${maxUnits}-unit limit`
          return false
        }
        usedUnits += entryUnits
      }
      entries.push(entry)
      return true
    }

    try {
      let locators: { path: string; directory: string; commandName?: string }[] = []
      try {
        if (spec.layout === 'commands') {
          locators = await listCommandFiles(spec.path)
        } else {
          const rootTarget = await host.files.resolve(spec.path, resolveOptions)
          const listed = await host.files.listDir(rootTarget, host.signal)
          for (const entry of [...listed].sort((a, b) => a.name.localeCompare(b.name))) {
            if (spec.skipSystem === true && entry.name === '.system') continue
            if (entry.type === 'directory') {
              locators.push({ path: host.path.join(entry.target.displayPath, 'SKILL.md'), directory: entry.target.displayPath })
            } else if (entry.type === 'file' && entry.name.endsWith('.md')) {
              locators.push({ path: entry.target.displayPath, directory: spec.path })
            }
          }
        }
      } catch (error) {
        if (isAbsent(error)) {
          roots.push({ source: spec.source, path: spec.path, entries })
          continue
        }
        throw error
      }

      for (const locator of locators) {
        host.signal?.throwIfAborted()
        const { path: locatorPath, directory, commandName } = locator

        let target
        try {
          target = await host.files.resolve(locatorPath, resolveOptions)
        } catch (error) {
          host.signal?.throwIfAborted()
          if (isAbsent(error)) continue
          throw error
        }
        host.signal?.throwIfAborted()

        let info
        try {
          info = await host.files.stat(target, host.signal)
        } catch (error) {
          host.signal?.throwIfAborted()
          if (isAbsent(error)) continue
          throw error
        }
        if (info === undefined || info.type !== 'file') continue

        if (maxUnits !== undefined && info.size !== undefined) {
          const remainingUnits = Math.max(0, maxUnits - usedUnits)
          if (info.size > remainingUnits) {
            rootError = `cannot read "${locatorPath}": ${info.size} bytes exceeds the ${remainingUnits}-byte limit`
            break
          }
        }

        const resolvedPath = host.files.processPath(target)
        let content: string
        try {
          content = await host.files.readText(target, host.signal)
        } catch (error) {
          host.signal?.throwIfAborted()
          if (isAbsent(error)) continue
          if (codeOf(error) === 'FS_NOT_TEXT') {
            const warningMessage = `failed to read text file at ${target.displayPath}: ${messageOf(error)}`
            const warningUnits = locatorPath.length + warningMessage.length + ENTRY_OVERHEAD_UNITS
            if (!admitEntry({ kind: 'warning', locatorPath, message: warningMessage }, warningUnits)) break
            continue
          }
          throw error
        }
        host.signal?.throwIfAborted()

        const fileUnits = locatorPath.length + directory.length + resolvedPath.length + content.length
          + (commandName?.length ?? 0) + ENTRY_OVERHEAD_UNITS
        const file = { kind: 'file' as const, locatorPath, directory, resolvedPath, content }
        if (!admitEntry(commandName === undefined ? file : { ...file, commandName }, fileUnits)) break
      }

      if (rootError !== undefined) {
        usedUnits = rootStartUnits
        roots.push({ source: spec.source, path: spec.path, error: rootError, entries: [] })
      } else {
        roots.push({ source: spec.source, path: spec.path, entries })
      }
    } catch (error) {
      host.signal?.throwIfAborted()
      usedUnits = rootStartUnits
      roots.push({ source: spec.source, path: spec.path, error: messageOf(error), entries: [] })
    }
  }

  return { roots }
}
