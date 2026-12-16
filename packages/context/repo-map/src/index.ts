/**
 * A ranked repository map of the Session working directory as optional runtime context: files ordered by how often
 * other files reference them, each with its top-level declarations, cut to a character budget.
 * @module @deepseek-ai/dsh-repo-map
 */

import { isAbsolute, relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-fs'
import type { FsTargetKey, FsVersion } from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-working-directory'
import { buildRepoMap, type RepoMap } from './map.ts'

export { buildRepoMap, extractSymbols, rank, renderMap, resolveImports, skipped } from './map.ts'
export type { MapFile, MapOptions, RepoMap } from './map.ts'

/** Cordis plugin name. */
export const name = 'repo-map'
/** The prompt registry that carries the entry, and the owner of the directory it maps. */
export const inject = ['systemPrompt', 'workingDirectory']

/** Runtime-context entry name. */
export const CONTEXT = 'repo-map:outline'

/** Repository map policy. */
export interface Config {
  /** Add the map; defaults to false, which registers nothing. */
  enabled?: boolean
  /** Character budget of the map text; defaults to 4000. */
  maxChars?: number
  /** Most files discovered, read and ranked, shallower paths first; defaults to 2000. */
  maxFiles?: number
  /** Most declarations listed per file; defaults to 12. */
  maxSymbols?: number
  /** Rebuild the map after a file tool creates, changes or deletes a file in the directory; defaults to true. */
  refreshOnChange?: boolean
  /** Milliseconds `git ls-files` may run before the directory walk is used; defaults to 3000. */
  gitTimeoutMs?: number
}

/** Schemastery validation for {@link Config}. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(false),
  maxChars: z.natural().min(200).default(4000),
  maxFiles: z.natural().min(1).default(2000),
  maxSymbols: z.natural().default(12),
  refreshOnChange: z.boolean().default(true),
  gitTimeoutMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(3000),
})

interface Entry {
  map: Promise<RepoMap>
  current: RepoMap | undefined
  dirty: boolean
}

/**
 * With `config.enabled`, register the optional `repo-map:outline` runtime-context entry and a prompt-assembly
 * listener that builds the map of the Session's working directory before the first request and, with
 * `refreshOnChange`, again before the next request after a file tool changed a file there. Maps are cached per
 * directory and shared by Sessions in that directory. A Session with a selected execution host gets no entry.
 * @param ctx - plugin context; its disposal removes the entry and the listeners.
 * @param config - map policy.
 */
export function apply(ctx: Context, config: Config = {}): void {
  if (!(config.enabled ?? false)) return
  const options = {
    maxChars: config.maxChars ?? 4000,
    maxFiles: config.maxFiles ?? 2000,
    maxSymbols: config.maxSymbols ?? 12,
    gitTimeoutMs: config.gitTimeoutMs ?? 3000,
  }
  const maps = new Map<string, Entry>()
  const versions = new Map<FsTargetKey, FsVersion>()

  ctx.systemPrompt.context({
    name: CONTEXT,
    order: ctx.systemPrompt.getContextOrder('ENVIRONMENT') + 1,
    interpolate: false,
    text: ({ agent }) => agent === undefined ? '' : maps.get(ctx.workingDirectory.get(agent.session))?.current?.text ?? '',
  })

  const ensure = async (directory: string, signal: AbortSignal | undefined): Promise<RepoMap> => {
    let entry = maps.get(directory)
    if (entry === undefined || entry.dirty) {
      const previous = entry?.current
      const created: Entry = { map: buildRepoMap(directory, { ...options, signal }), current: previous, dirty: false }
      created.map.then((map) => { created.current = map }, (error: unknown) => {
        void error // A failed or aborted build is retried by the next assembly.
        if (maps.get(directory) === created) created.dirty = true
      })
      maps.set(directory, created)
      entry = created
    }
    return entry.map
  }

  ctx.on('system-prompt/assemble', async (_assembly, { agent, signal }, next) => {
    if (agent === undefined || ctx.workingDirectory.host(agent.session) !== undefined) return next()
    const directory = ctx.workingDirectory.get(agent.session)
    let text = ''
    try {
      text = (await ensure(directory, signal)).text
    } catch (error: unknown) {
      signal?.throwIfAborted()
      ctx.logger.warn('repository map of %s failed: %o', directory, error)
    }
    const assembly = await next()
    // Provider text was read before this listener built the map; fill in the current text.
    const entry = assembly.contexts.find(candidate => candidate.name === CONTEXT)
    if (entry !== undefined) entry.text = text
    return assembly
  })

  if (!(config.refreshOnChange ?? true)) return
  // A file tool reports each read and mutation here. A new version of a known file, a deleted known file or a
  // path the map has not discovered marks every map containing it stale; repeated reads do not.
  ctx.on('fs/observed', (target, observation) => {
    const previous = versions.get(target.targetKey)
    if (observation.kind === 'absent') versions.delete(target.targetKey)
    else versions.set(target.targetKey, observation.version)
    if (!isAbsolute(target.displayPath)) return
    for (const [directory, entry] of maps) {
      const path = relative(directory, target.displayPath)
      if (path === '' || path.startsWith('..') || isAbsolute(path)) continue
      const changed = observation.kind === 'absent'
        ? previous !== undefined
        : (previous !== undefined && previous !== observation.version) || entry.current?.files.has(path.split(sep).join('/')) === false
      if (changed) entry.dirty = true
    }
  })
}
