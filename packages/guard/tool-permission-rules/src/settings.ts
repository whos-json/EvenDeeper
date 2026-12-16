/**
 * Reads permission rules from Claude Code style settings files (`permissions.allow`, `.deny`, `.ask`),
 * renames Claude Code tool names to the matching EvenDeeper tools, and locates the project settings
 * files of a Session directory.
 * @module
 */

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseRule } from './rules.ts'
import type { PermissionRule } from './rules.ts'

/** Rule lists and the trusted project list read from a settings file. */
export interface SettingsRules {
  readonly allow: string[]
  readonly deny: string[]
  readonly ask: string[]
  /** Top-level `trustedProjects` entries; honored only from the user settings file. */
  readonly trustedProjects: string[]
}

/**
 * Claude Code tool name (lower case) → the EvenDeeper tools that do its job. Shared by permission rules and
 * claude-mode's custom-agent `tools:` lists; the hooks bridge keeps the reverse table and must agree with it.
 */
export const CLAUDE_TOOL_NAMES: Readonly<Record<string, readonly string[]>> = {
  bash: ['bash', 'pwsh'],
  powershell: ['pwsh'],
  read: ['read', 'read_image'],
  edit: ['edit', 'apply_patch', 'str_replace_editor'],
  multiedit: ['edit', 'apply_patch'],
  write: ['write'],
  notebookedit: ['edit'],
  grep: ['grep'],
  glob: ['glob'],
  ls: ['glob'],
  webfetch: ['web_fetch'],
  websearch: ['web_search', 'web_research'],
  todowrite: ['todo_write'],
  skill: ['skill'],
  agent: ['agent', 'subagent', 'subagent_fork'],
  task: ['agent', 'subagent', 'subagent_fork'],
  askuserquestion: ['ask_user_question'],
  exitplanmode: ['exit_plan_mode'],
  taskstop: ['job_kill'],
  killshell: ['job_kill'],
  taskoutput: ['job_output'],
  bashoutput: ['job_output'],
  sendmessage: ['send_message'],
  listagents: ['list_agents'],
  listmcpresourcestool: ['list_mcp_resources'],
  readmcpresourcetool: ['read_mcp_resource'],
}

/** Every EvenDeeper tool that can create or change file contents. */
const FILE_WRITERS = ['edit', 'write', 'apply_patch', 'str_replace_editor']

/**
 * Permission-rule overrides of {@link CLAUDE_TOOL_NAMES}: Claude Code applies `Edit(...)` rules to every
 * built-in tool that edits files, and a `Write(...)` path rule also governs the tools that can create a file.
 */
const RULE_TOOLS: Readonly<Record<string, readonly string[]>> = {
  ...CLAUDE_TOOL_NAMES,
  edit: FILE_WRITERS,
  multiedit: FILE_WRITERS,
  write: FILE_WRITERS,
}

/**
 * Rewrite one Claude Code rule into the EvenDeeper rules it stands for. Rules naming other tools pass through.
 * @param rule - a rule such as `Bash(git push:*)` or `Edit(src/**)`.
 * @returns the equivalent rules, one per EvenDeeper tool.
 */
export function fromClaudeRule(rule: string): string[] {
  const match = /^([A-Za-z_][\w-]*)(\(.*\))?$/s.exec(rule.trim())
  if (!match) return [rule]
  const [, name = '', spec = ''] = match
  const key = name.toLowerCase()
  const tools = Object.hasOwn(RULE_TOOLS, key) ? RULE_TOOLS[key] : undefined
  return tools ? tools.map(tool => `${tool}${spec}`) : [rule]
}

/** Keep the string entries of an optional array field. */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/**
 * Load rules from a settings file. A missing file yields no rules; an unreadable or malformed file
 * is reported through `warn` and yields no rules, as Claude Code skips an invalid settings file.
 * @param path - settings file path.
 * @param warn - receives a message when the file exists but cannot be used.
 * @returns the rewritten rule lists.
 */
export function readSettingsRules(path: string, warn: (message: string) => void): SettingsRules {
  const empty = { allow: [], deny: [], ask: [], trustedProjects: [] }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warn(`cannot read ${path}: ${(error as Error).message}`)
    return empty
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    warn(`ignoring ${path}: ${(error as Error).message}`)
    return empty
  }
  const root = parsed as { permissions?: Record<string, unknown>; trustedProjects?: unknown } | null
  const permissions = root?.permissions ?? {}
  return {
    trustedProjects: strings(root?.trustedProjects),
    allow: strings(permissions.allow).flatMap(fromClaudeRule),
    deny: strings(permissions.deny).flatMap(fromClaudeRule),
    ask: strings(permissions.ask).flatMap(fromClaudeRule),
  }
}

/**
 * Project settings files read after the user settings file, relative to the project root: the shared
 * files a repository commits, then the local files it ignores.
 */
export const DEFAULT_PROJECT_SETTINGS_FILES: readonly string[] = [
  '.claude/settings.json', '.evendeeper/settings.json', '.claude/settings.local.json', '.evendeeper/settings.local.json',
]

/**
 * Find the project root of a directory: its nearest ancestor (itself included) holding a `.git`
 * entry, or the directory itself outside a repository.
 * @param cwd - absolute Session directory.
 * @returns the absolute project root.
 */
export function projectRoot(cwd: string): string {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return resolve(cwd)
  }
}

/**
 * Comparison key of a project directory: its real path, case-folded on Windows.
 * @param path - absolute directory path.
 * @returns the key trusted-project entries and project roots compare by.
 */
export function projectKey(path: string): string {
  let real = resolve(path)
  try {
    real = realpathSync.native(real)
  } catch (error) {
    // `error` needs no handling: a missing or unreadable directory keeps its resolved spelling as its key.
  }
  return process.platform === 'win32' ? real.toLowerCase() : real
}

/** Parsed rule lists of one settings file. */
export interface SettingsRuleSet {
  readonly allow: readonly PermissionRule[]
  readonly deny: readonly PermissionRule[]
  readonly ask: readonly PermissionRule[]
  /** {@link projectKey} of each `trustedProjects` entry. */
  readonly trustedProjects: ReadonlySet<string>
}

/** Reads settings files on demand and re-reads one only when its modification time or size changes. */
export class SettingsRuleCache {
  private readonly entries = new Map<string, { readonly stamp: string; readonly rules: SettingsRuleSet }>()

  /** @param warn - receives a message for an unusable file or a malformed rule, once per file version. */
  constructor(private readonly warn: (message: string) => void) {}

  /**
   * Current rules of one settings file. A missing file yields no rules; a malformed rule is reported and
   * dropped while the file's other rules still apply.
   * @param path - absolute settings file path.
   * @returns the file's parsed rules.
   */
  read(path: string): SettingsRuleSet {
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat === undefined) {
      this.entries.delete(path)
      return { allow: [], deny: [], ask: [], trustedProjects: new Set() }
    }
    const stamp = `${stat.mtimeMs}:${stat.size}`
    const cached = this.entries.get(path)
    if (cached?.stamp === stamp) return cached.rules
    const raw = readSettingsRules(path, this.warn)
    const parse = (rules: readonly string[]): PermissionRule[] => rules.flatMap((rule) => {
      try {
        return [parseRule(rule)]
      } catch (error) {
        this.warn(`ignoring a rule in ${path}: ${(error as Error).message}`)
        return []
      }
    })
    const rules = { allow: parse(raw.allow), deny: parse(raw.deny), ask: parse(raw.ask), trustedProjects: new Set(raw.trustedProjects.map(projectKey)) }
    this.entries.set(path, { stamp, rules })
    return rules
  }
}
