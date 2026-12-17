/**
 * Loader for Claude Code style custom agent files: Markdown with YAML
 * frontmatter (`name`, `description`, optional `tools` and `model`) whose body
 * is the agent's instructions. An unusable file is reported and skipped.
 * @module @deepseek-ai/dsh-claude-mode/agents
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { CLAUDE_TOOL_NAMES } from '@deepseek-ai/dsh-tool-permission-rules'

/** One custom agent definition read from a file. */
export interface CustomAgent {
  /** Lower-case agent type name selectable as `subagent_type`. */
  readonly name: string
  /** When to use the agent; shown in the delegation tool's catalog. */
  readonly description: string
  /** Instructions given to the child before its task. */
  readonly prompt: string
  /** EvenDeeper tool names the child may call; undefined allows every tool. */
  readonly tools?: readonly string[]
  /** Child route as `provider/model`; undefined inherits the parent's route. */
  readonly model?: { readonly provider: string; readonly model: string }
  /** Absolute path of the defining file. */
  readonly path: string
}

const NAME = /^[a-z][a-z0-9-]{0,31}$/
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/

/**
 * Map a Claude Code `tools` list to EvenDeeper tool names. Names without a
 * mapping pass through unchanged; a `Tool(spec)` suffix is ignored.
 * @param tools - comma-separated string or list, such as `Read, Grep, Bash`.
 * @returns de-duplicated EvenDeeper tool names.
 */
export function mapClaudeTools(tools: string | readonly string[]): string[] {
  const names = (typeof tools === 'string' ? tools.split(',') : tools)
    .map(tool => tool.trim().replace(/\(.*\)$/s, '').trim())
    .filter(tool => tool.length > 0)
  return [...new Set(names.flatMap((tool) => {
    const key = tool.toLowerCase()
    return Object.hasOwn(CLAUDE_TOOL_NAMES, key) ? CLAUDE_TOOL_NAMES[key]! : [tool]
  }))]
}

/**
 * Parse one agent file.
 * @param path - absolute file path, recorded on the result.
 * @param text - file contents.
 * @returns the agent, or a problem description when the file is unusable.
 */
export function parseAgentFile(path: string, text: string): CustomAgent | { readonly problem: string } {
  const match = FRONTMATTER.exec(text.replace(/^﻿/, ''))
  if (!match) return { problem: 'missing YAML frontmatter' }
  let meta: unknown
  try {
    meta = parseYaml(match[1] ?? '')
  } catch (error) {
    return { problem: `invalid YAML frontmatter: ${(error as Error).message}` }
  }
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return { problem: 'frontmatter is not a map' }
  const { name, description, tools, model } = meta as Record<string, unknown>
  if (typeof name !== 'string' || !NAME.test(name)) {
    return { problem: 'frontmatter `name` must be lower-case letters, digits and hyphens, starting with a letter, at most 32 characters' }
  }
  if (typeof description !== 'string' || description.trim() === '') return { problem: 'frontmatter requires a `description`' }
  if (tools !== undefined && typeof tools !== 'string' && !(Array.isArray(tools) && tools.every(tool => typeof tool === 'string'))) {
    return { problem: '`tools` must be a comma-separated string or a list of strings' }
  }
  if (model !== undefined && typeof model !== 'string') return { problem: '`model` must be a string' }
  let route: CustomAgent['model']
  if (typeof model === 'string' && model !== 'inherit') {
    const slash = model.indexOf('/')
    // Claude aliases such as `sonnet` name no EvenDeeper route, so they inherit.
    if (slash > 0 && slash < model.length - 1) route = { provider: model.slice(0, slash), model: model.slice(slash + 1) }
  }
  const mapped = tools === undefined ? undefined : mapClaudeTools(tools)
  return {
    name,
    description: description.trim(),
    prompt: (match[2] ?? '').trim(),
    ...mapped === undefined ? {} : { tools: mapped },
    ...route === undefined ? {} : { model: route },
    path,
  }
}

/**
 * Read every `*.md` agent file in the given directories. Later directories
 * override earlier ones by name; missing directories add nothing.
 * @param dirs - directories in increasing precedence (user first, then project).
 * @param reserved - names that files may not define, such as the built-in types.
 * @param warn - receives one message per skipped file.
 * @returns agents by name.
 */
export function loadAgents(
  dirs: readonly string[],
  reserved: ReadonlySet<string>,
  warn: (message: string) => void,
): Map<string, CustomAgent> {
  const agents = new Map<string, CustomAgent>()
  for (const dir of dirs) {
    let entries: string[]
    try {
      entries = readdirSync(dir).filter(entry => entry.endsWith('.md')).sort()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') {
        warn(`cannot read agent directory ${dir}: ${(error as Error).message}`)
      }
      continue
    }
    for (const entry of entries) {
      const path = resolve(dir, entry)
      let text: string
      try {
        text = readFileSync(path, 'utf8')
      } catch (error) {
        warn(`agent file ${path} ignored: ${(error as Error).message}`)
        continue
      }
      const parsed = parseAgentFile(path, text)
      if ('problem' in parsed) {
        warn(`agent file ${path} ignored: ${parsed.problem}`)
        continue
      }
      if (reserved.has(parsed.name)) {
        warn(`agent file ${path} ignored: \`${parsed.name}\` is a built-in agent type`)
        continue
      }
      agents.set(parsed.name, parsed)
    }
  }
  return agents
}

/**
 * Cache of {@link loadAgents} results keyed by directory list, refreshed when a
 * definition is added, removed or edited.
 */
export class AgentCatalog {
  private readonly cache = new Map<string, { stamp: string; agents: Map<string, CustomAgent> }>()

  /**
   * @param reserved - built-in type names files may not define.
   * @param warn - receives one message per skipped file, once per directory change.
   */
  constructor(private readonly reserved: ReadonlySet<string>, private readonly warn: (message: string) => void) {}

  /**
   * Read the agents for one project directory and the user directory.
   * @param userDir - user agent directory, or undefined for none.
   * @param projectRoot - project root, or undefined for none.
   * @param projectDirs - project agent directories relative to the root.
   * @param claudeHome - optional user configuration root, read before EvenDeeper user definitions.
   * @returns agents by name; project files override user files.
   */
  read(userDir: string | undefined, projectRoot: string | undefined, projectDirs: readonly string[], claudeHome?: string): Map<string, CustomAgent> {
    const dirs = [
      ...claudeHome === undefined ? [] : [join(claudeHome, 'agents')],
      ...userDir === undefined ? [] : [userDir],
      ...projectRoot === undefined ? [] : projectDirs.map(dir => join(projectRoot, dir)),
    ]
    const key = dirs.join('\0')
    const stamp = dirs.map((dir) => {
      try {
        return JSON.stringify(readdirSync(dir).filter(name => name.endsWith('.md')).sort().map(name => {
          const file = statSync(join(dir, name), { bigint: true, throwIfNoEntry: false })
          return [name, file?.mtimeNs.toString(), file?.size.toString()]
        }))
      } catch (error) {
        // A missing directory has no agents; its absence is part of the stamp.
        return (error as NodeJS.ErrnoException).code ?? 'error'
      }
    }).join('\0')
    const cached = this.cache.get(key)
    if (cached?.stamp === stamp) return cached.agents
    const agents = loadAgents(dirs, this.reserved, this.warn)
    this.cache.set(key, { stamp, agents })
    return agents
  }
}
