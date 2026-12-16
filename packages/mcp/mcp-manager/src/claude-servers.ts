/**
 * MCP servers from Claude Code configuration files, registered with the manager as one plugin row. The row reads, once
 * at load:
 *
 * - user servers: the top-level `mcpServers` of Claude Code's global file (`~/.claude.json`, from `claudeHome`), then
 *   the `mcpServers` key of `settingsPath` (`$DSH_HOME/settings.json` in the shipped bundles);
 * - project servers: the `mcpServers` key of `<projectRoot>/.mcp.json`, `<projectRoot>/.claude/settings.json`, and
 *   `<projectRoot>/.claude/settings.local.json`;
 * - local servers: `projects[<projectRoot>].mcpServers` of the global file, which `claude mcp add` writes for one
 *   project and which stays private to the user.
 *
 * Later sources win per name, in the order listed. Entries map one to one: `{ command, args, env }` (optional
 * `type: 'stdio'`) to a stdio entry and `{ type: 'http', url, headers }` to a streamable-http entry. `${VAR}` and
 * `${VAR:-default}` in `command`, `args`, `env`, `url`, and `headers` expand from the process environment at load; an
 * unset variable without a default stays literal with a warning, as in Claude Code. A server that uses `type: 'sse'`
 * (the MCP client has no SSE transport), is malformed, or whose name a `servers` entry of the manager already holds is
 * skipped with a warning; the other servers still register.
 *
 * User and local servers register at load. A project server runs a command or contacts a URL that the repository chose, so it
 * registers only after approval: when `settingsPath` sets `enableAllProjectMcpServers: true` or lists it in
 * `enabledMcpjsonServers` (Claude Code's setting names; `disabledMcpjsonServers` refuses it), or when the user
 * allows it through the approval service. The row asks once per pending server at the next proposed agent step;
 * `allowed-once` registers the server for the row's lifetime; `rejected` (which an approval policy of `never` returns)
 * and `unavailable` (no answerer, as in headless runs) leave it unregistered for the row's lifetime with a warning;
 * `cancelled` asks again at a later step. Without an approval service the row never asks. The step's tool list is
 * fixed before the question, so an approved server serves tools from the following step. Agent creation and the step
 * after a registration wait until newly registered servers finish their first connection attempt. Approval
 * keys are read only from `settingsPath`, never from project files, so a repository cannot approve its own servers.
 * A project server may not use `${credential:…}` templates.
 *
 * With `sessionProjectRoots: true` the row ignores `projectRoot` and reads project servers per Agent from the project
 * root of its Session's working directory (`ctx.workingDirectory`): the nearest ancestor holding `.git`, else the
 * directory itself. A project's approved servers register when the first Agent working in that root is created or
 * steps, run with that root as their stdio working directory, and unregister when the last such Agent is disposed or
 * moves to another root; a working-directory change moves the Agent at once. Each Agent's tool list hides the tools of
 * servers that other roots registered. A server name is held by one root at a time: while another root's server or a
 * user server holds it, the project server is skipped with a warning and registers once the name is free. Approval
 * answers apply to one root and name for the row's lifetime.
 *
 * Function plugin (named exports, no default export).
 *
 * @module @deepseek-ai/dsh-mcp-manager/claude-servers
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { claudeGlobalConfigPath } from '@deepseek-ai/dsh-home-paths'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolRegistryUnavailableError } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-working-directory'
import { ServerEntrySchema } from './entry.ts'
import type { McpServerRegistration } from './entry.ts'
// Side-effect type import: declares `ctx.mcpManager`.
import type {} from './index.ts'

export const name = 'mcp-manager-claude-servers'

export const inject = ['mcpManager', 'tools']

/** Where the row looks for Claude Code configuration. */
export interface Config {
  /** Directory holding `.mcp.json` and `.claude/`; `''` reads no project servers. */
  projectRoot: string
  /** User settings file with `mcpServers` and the approval keys; `''` reads no user servers or approvals. */
  settingsPath: string
  /** Read project servers per Session project root instead of `projectRoot`; requires `ctx.workingDirectory`. */
  sessionProjectRoots: boolean
  /**
   * Claude Code user root whose global file (`~/.claude.json` for the default root) supplies user and local servers;
   * omitted reads none. The bundled configuration passes `claudeUserHome()`.
   */
  claudeHome?: string
}

/** Schema for {@link Config}. */
export const Config: z<Partial<Config>, Config> = z.object({
  projectRoot: z.string().default(''),
  settingsPath: z.string().default(''),
  sessionProjectRoots: z.boolean().default(false),
  claudeHome: z.string(),
})

/** One server read from a Claude Code file. */
export interface ClaudeServer {
  /** Manager entry fields. */
  entry: McpServerRegistration
  /** `project` servers wait for approval; `user` and `local` servers register at load. */
  scope: 'user' | 'project' | 'local'
  /** The file that defined the server, for messages. */
  source: string
}

/** Approval keys of the user settings file. */
export interface ClaudeApprovals {
  enableAll: boolean
  enabled: ReadonlySet<string>
  disabled: ReadonlySet<string>
}

/** Read servers and approvals; see the module documentation. */
export interface ClaudeServers {
  servers: Map<string, ClaudeServer>
  approvals: ClaudeApprovals
}

const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g

/**
 * Expand `${VAR}` and `${VAR:-default}` the way Claude Code does.
 * @param value - one configured string.
 * @param env - variables to read.
 * @param missing - receives each unset variable without a default, which then stays literal; omitted throws instead.
 * @returns the expanded string.
 * @throws when a variable is unset, has no default, and no `missing` callback is given.
 */
export function expandVariables(value: string, env: NodeJS.ProcessEnv, missing?: (key: string) => void): string {
  return value.replace(VARIABLE, (match, key: string, fallback: string | undefined) => {
    const found = env[key]
    if (found !== undefined) return found
    if (fallback !== undefined) return fallback
    if (missing === undefined) throw new Error(`environment variable ${key} is not set`)
    missing(key)
    return match
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read one JSON object file; a missing file is empty, an unusable one is warned about and empty. */
function readJson(path: string, warn: (message: string) => void): Record<string, unknown> {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') warn(`cannot read ${path}: ${(error as Error).message}`)
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(text)
    if (isRecord(parsed)) return parsed
    warn(`ignoring ${path}: expected a JSON object`)
  } catch (error) {
    warn(`ignoring ${path}: ${(error as Error).message}`)
  }
  return {}
}

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/**
 * Map one Claude Code server to manager entry fields.
 * @param raw - the `mcpServers` value.
 * @param env - variables for expansion.
 * @param missing - receives each unset variable without a default, which then stays literal; omitted throws instead.
 * @returns entry fields.
 * @throws when the server is malformed, uses SSE, or names an unset variable without a `missing` callback.
 */
export function toEntry(raw: unknown, env: NodeJS.ProcessEnv, missing?: (key: string) => void): McpServerRegistration {
  if (!isRecord(raw)) throw new Error('expected an object')
  const expand = (value: string): string => expandVariables(value, env, missing)
  const dict = (value: unknown): Record<string, string> => isRecord(value)
    ? Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === 'string').map(([key, item]) => [key, expand(item as string)]))
    : {}
  const type = raw.type ?? 'stdio'
  switch (type) {
    case 'stdio':
      if (typeof raw.command !== 'string' || raw.command === '') throw new Error('a stdio server requires "command"')
      return ServerEntrySchema({ transport: 'stdio', command: expand(raw.command), args: strings(raw.args).map(expand), env: dict(raw.env) })
    case 'http':
      if (typeof raw.url !== 'string' || raw.url === '') throw new Error('an http server requires "url"')
      return ServerEntrySchema({ transport: 'streamable-http', url: expand(raw.url), headers: dict(raw.headers) })
    case 'sse':
      throw new Error('"type": "sse" is not supported; use the server\'s streamable HTTP endpoint with "type": "http"')
    default:
      throw new Error(`unknown "type": ${JSON.stringify(type)}`)
  }
}

/** Comparable form of a project path: Claude Code writes `~/.claude.json` keys with forward slashes on Windows. */
function projectPathKey(path: string): string {
  const normalized = resolve(path).replaceAll('\\', '/')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/**
 * Read Claude Code servers and approvals.
 * @param config - row config; `claudeConfigPath` is Claude Code's global file, and `claudeUser: false` reads only its
 *   per-project section.
 * @param env - variables for expansion.
 * @param warn - receives one message per unusable file or server, and per unset variable left literal.
 * @returns servers by name and the approval keys.
 */
export function readClaudeServers(
  config: Pick<Config, 'projectRoot' | 'settingsPath'> & { readonly claudeConfigPath?: string; readonly claudeUser?: boolean },
  env: NodeJS.ProcessEnv,
  warn: (message: string) => void,
): ClaudeServers {
  const servers = new Map<string, ClaudeServer>()
  const collect = (path: string, scope: ClaudeServer['scope'], document: Record<string, unknown> = readJson(path, warn)): Record<string, unknown> => {
    if (document.mcpServers !== undefined && !isRecord(document.mcpServers)) warn(`ignoring "mcpServers" in ${path}: expected an object`)
    else {
      for (const [serverName, raw] of Object.entries(document.mcpServers ?? {})) {
        try {
          const entry = toEntry(raw, env, key => { warn(`MCP server "${serverName}" from ${path}: environment variable ${key} is not set; keeping \${${key}} literally`) })
          if (scope === 'project' && JSON.stringify(entry).includes('${credential:')) throw new Error('a project server may not use ${credential:…} templates')
          servers.set(serverName, { entry, scope, source: path })
        } catch (error) {
          warn(`skipping MCP server "${serverName}" from ${path}: ${(error as Error).message}`)
        }
      }
    }
    return document
  }
  const global = config.claudeConfigPath === undefined ? {} : readJson(config.claudeConfigPath, warn)
  if (config.claudeConfigPath !== undefined && config.claudeUser !== false) collect(config.claudeConfigPath, 'user', global)
  const user = config.settingsPath === '' ? {} : collect(config.settingsPath, 'user')
  if (config.projectRoot !== '') {
    for (const file of ['.mcp.json', join('.claude', 'settings.json'), join('.claude', 'settings.local.json')]) {
      collect(join(config.projectRoot, file), 'project')
    }
    if (config.claudeConfigPath !== undefined && isRecord(global.projects)) {
      const key = projectPathKey(config.projectRoot)
      const local = Object.entries(global.projects).find(([path]) => projectPathKey(path) === key)?.[1]
      if (isRecord(local)) collect(config.claudeConfigPath, 'local', local)
    }
  }
  return {
    servers,
    approvals: {
      enableAll: user.enableAllProjectMcpServers === true,
      enabled: new Set(strings(user.enabledMcpjsonServers)),
      disabled: new Set(strings(user.disabledMcpjsonServers)),
    },
  }
}

/** One-line description of what a server runs or contacts, for the approval question. */
function describeEntry(entry: McpServerRegistration): string {
  return entry.transport === 'stdio' ? [entry.command, ...entry.args ?? []].join(' ') : entry.url ?? ''
}

/** Nearest ancestor of `cwd` holding `.git`, else `cwd` itself; the same rule as `dsh-claude-mode`. */
function projectRootOf(cwd: string): string {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return resolve(cwd)
  }
}

/** Project servers of one root while Agents work in it. */
interface ProjectRoot {
  readonly servers: Map<string, ClaudeServer>
  readonly agents: Set<Agent>
  /** Disposers of the root's registered servers by name. */
  readonly live: Map<string, () => void>
}

/**
 * Register user servers and approved project servers, and ask about the rest at the next agent step.
 * @param ctx - the row's plugin context; its disposal removes every registered server.
 * @param config - the row's resolved config.
 * @throws when `sessionProjectRoots` is set and no working-directory service is available.
 */
export function apply(ctx: Context, config: Config): void {
  const warn = (message: string): void => { ctx.logger.warn(`mcp-manager-claude-servers: ${message}`) }
  const directories = ctx.get('workingDirectory')
  if (config.sessionProjectRoots && directories === undefined) {
    throw new Error('mcp-manager-claude-servers: "sessionProjectRoots" requires the working-directory service; add workingDirectory to the row\'s inject')
  }
  const claudeConfigPath = config.claudeHome === undefined ? undefined : claudeGlobalConfigPath(config.claudeHome)
  const { servers, approvals } = readClaudeServers({
    projectRoot: config.sessionProjectRoots ? '' : config.projectRoot,
    settingsPath: config.settingsPath,
    ...claudeConfigPath === undefined ? {} : { claudeConfigPath },
  }, process.env, warn)
  const pending = new Map<string, ClaudeServer>()
  /** Set by a registration: the next step waits for its first connection attempt. */
  let unsettled = false
  let asking = false

  const register = (serverName: string, server: ClaudeServer, cwd?: string): (() => void) | undefined => {
    try {
      const dispose = ctx.mcpManager.register(serverName, cwd !== undefined && server.entry.transport === 'stdio' ? { ...server.entry, cwd } : server.entry)
      unsettled = true
      return dispose
    } catch (error) {
      warn(`skipping MCP server "${serverName}" from ${server.source}: ${(error as Error).message}`)
      return undefined
    }
  }
  // Manager `servers` entries override Claude Code files.
  const configured = (serverName: string): boolean => Object.hasOwn(ctx.mcpManager.config.servers.get(), serverName)

  for (const [serverName, server] of servers) {
    if (configured(serverName)) continue
    if (server.scope !== 'project') register(serverName, server)
    else if (approvals.disabled.has(serverName)) continue
    else if (approvals.enableAll || approvals.enabled.has(serverName)) register(serverName, server)
    else pending.set(serverName, server)
  }

  /**
   * Ask about each server in order; `decide` receives each answered server. Stops without an approval service or at
   * a cancelled question.
   */
  const askEach = async (
    agent: Agent,
    signal: AbortSignal,
    asked: Iterable<[string, ClaudeServer]>,
    decide: (serverName: string, server: ClaudeServer, allowed: boolean) => void,
  ): Promise<void> => {
    for (const [serverName, server] of asked) {
      const approval = ctx.get('approval')
      if (approval === undefined) return
      const outcome = await approval.request({
        agent,
        toolName: 'mcp',
        reason: `Start the MCP server "${serverName}" that ${server.source} defines: ${describeEntry(server.entry)}`,
        signal,
      })
      if (outcome === 'cancelled') return
      decide(serverName, server, outcome === 'allowed-once')
      if (outcome !== 'allowed-once') warn(`project MCP server "${serverName}" was not approved (${outcome}); list it in "enabledMcpjsonServers" of ${config.settingsPath || 'the user settings file'} to start it without asking`)
    }
  }

  /** Wait for the first connection attempt of servers registered since the last wait; the manager bounds each attempt. */
  const settle = async (signal: AbortSignal | undefined): Promise<void> => {
    if (!unsettled) return
    unsettled = false
    await ctx.mcpManager.whenSettled(signal ?? new AbortController().signal)
  }

  /** Global mode asks about `pending`; session mode asks about the Agent's root. */
  let askFor = async (agent: Agent, signal: AbortSignal): Promise<void> => {
    if (pending.size === 0) return
    try {
      await askEach(agent, signal, pending, (serverName, server, allowed) => {
        pending.delete(serverName)
        if (allowed) register(serverName, server)
      })
    } catch (error) {
      // A failed question must not fail the step; the servers stay stopped.
      warn(`asking to approve project MCP servers failed: ${(error as Error).message}`)
      pending.clear()
    }
  }
  /** Session mode: move the Agent to its current project root. */
  let track = (_agent: Agent): void => {}

  if (directories !== undefined && config.sessionProjectRoots) {
    const projects = new Map<string, ProjectRoot>()
    const rootOf = new Map<Agent, string>()
    /** Approval answers by `root\0name`, kept for the row's lifetime. */
    const decisions = new Map<string, boolean>()
    /** The tool restriction hiding other roots' servers, per Agent. */
    const masks = new Map<Agent, { readonly deny: readonly string[]; readonly dispose: () => void }>()
    const key = (root: string, serverName: string): string => `${root}\0${serverName}`
    const eligible = (serverName: string): boolean => !configured(serverName) && !approvals.disabled.has(serverName)
    const approved = (root: string, serverName: string): boolean =>
      projects.get(root)?.servers.get(serverName)?.scope === 'local'
      || approvals.enableAll || approvals.enabled.has(serverName) || decisions.get(key(root, serverName)) === true

    const start = (root: string, project: ProjectRoot): void => {
      for (const [serverName, server] of project.servers) {
        if (project.live.has(serverName) || !eligible(serverName) || !approved(root, serverName)) continue
        const dispose = register(serverName, server, root)
        if (dispose !== undefined) project.live.set(serverName, dispose)
      }
    }

    let refreshing = false
    const refreshMasks = (): void => {
      // A restriction change emits `tools/change`, which calls back here.
      if (refreshing) return
      refreshing = true
      try {
        for (const [agent, root] of rootOf) {
          // shortcut: a prefix also matches a server named `<name>__…` of the Agent's own root; match by instance if such names appear.
          const foreign = [...projects].flatMap(([other, project]) => other === root ? [] : [...project.live.keys()].map(name => `mcp__${name}__`))
          let visible: readonly { name: string }[]
          try {
            visible = ctx.tools.getAll(agent)
          } catch (error) {
            // An Agent whose scope has no root registry yet lists no tools to hide.
            if (error instanceof ToolRegistryUnavailableError) continue
            throw error
          }
          const current = masks.get(agent)
          // The current mask hides its names from `visible`; keeping them lets an unchanged set leave the mask alone.
          const deny = [...new Set([...current?.deny ?? [], ...visible.map(tool => tool.name)])]
            .filter(name => foreign.some(prefix => name.startsWith(prefix)))
            .sort()
          if (current !== undefined && current.deny.join('\0') === deny.join('\0')) continue
          current?.dispose()
          masks.delete(agent)
          if (deny.length > 0) masks.set(agent, { deny, dispose: agent.ctx.tools.restrict({ deny }) })
        }
      } finally {
        refreshing = false
      }
    }

    const release = (agent: Agent): void => {
      const root = rootOf.get(agent)
      if (root === undefined) return
      rootOf.delete(agent)
      const project = projects.get(root)
      if (project === undefined) return
      project.agents.delete(agent)
      if (project.agents.size > 0) return
      projects.delete(root)
      for (const dispose of project.live.values()) dispose()
      // A name this root held may now be free for another root.
      for (const [other, rest] of projects) start(other, rest)
    }

    track = (agent) => {
      const root = projectRootOf(directories.get(agent.session))
      if (rootOf.get(agent) === root) return
      release(agent)
      let project = projects.get(root)
      if (project === undefined) {
        project = {
          servers: readClaudeServers({ projectRoot: root, settingsPath: '', ...claudeConfigPath === undefined ? {} : { claudeConfigPath, claudeUser: false } }, process.env, warn).servers,
          agents: new Set(),
          live: new Map(),
        }
        projects.set(root, project)
      }
      project.agents.add(agent)
      rootOf.set(agent, root)
      start(root, project)
      refreshMasks()
    }

    askFor = async (agent, signal) => {
      const root = rootOf.get(agent)
      const project = root === undefined ? undefined : projects.get(root)
      if (root === undefined || project === undefined) return
      const asked = [...project.servers]
        .filter(([serverName]) => eligible(serverName) && !approved(root, serverName) && !decisions.has(key(root, serverName)))
      try {
        await askEach(agent, signal, asked, (serverName, _server, allowed) => {
          decisions.set(key(root, serverName), allowed)
          const current = projects.get(root)
          if (allowed && current !== undefined) start(root, current)
        })
      } catch (error) {
        // A failed question must not fail the step; the servers stay stopped.
        warn(`asking to approve project MCP servers failed: ${(error as Error).message}`)
        for (const [serverName] of asked) if (!decisions.has(key(root, serverName))) decisions.set(key(root, serverName), false)
      }
    }

    ctx.on('agent/disposed', ({ agent }) => {
      masks.get(agent)?.dispose()
      masks.delete(agent)
      release(agent)
      refreshMasks()
    })
    ctx.on('tools/change', refreshMasks)
    // A Host directory move updates the Agent's servers before its next step.
    ctx.on('working-directory/access', async (request, next) => {
      const directory = await next()
      if (rootOf.has(request.agent)) track(request.agent)
      return directory
    })
    ctx.effect(() => () => {
      for (const mask of masks.values()) mask.dispose()
      masks.clear()
    }, 'mcp-manager-claude-servers: tool masks')
  }

  // The first step's tool list is captured before `agent/pre-step`, so registered servers connect before an agent starts.
  ctx.on('agent/created', async ({ agent, signal }) => {
    track(agent)
    await settle(signal)
    return undefined
  })

  // Approval needs an open turn; a server approved here serves tools from the next step.
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    track(agent)
    if (!asking) {
      asking = true
      try {
        await askFor(agent, signal)
      } finally {
        asking = false
      }
    }
    await settle(signal)
    return next()
  })
}
