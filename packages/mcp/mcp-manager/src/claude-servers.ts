/**
 * MCP servers from Claude Code configuration files, registered with the manager as one plugin row. The row reads, once
 * at load:
 *
 * - user servers: the `mcpServers` key of `settingsPath` (`$DSH_HOME/settings.json` in the shipped bundles);
 * - project servers: the `mcpServers` key of `<projectRoot>/.mcp.json`, `<projectRoot>/.claude/settings.json`, and
 *   `<projectRoot>/.claude/settings.local.json`, later files winning per name and project servers winning over user
 *   servers of the same name.
 *
 * Entries map one to one: `{ command, args, env }` (optional `type: 'stdio'`) to a stdio entry and
 * `{ type: 'http', url, headers }` to a streamable-http entry. `${VAR}` and `${VAR:-default}` in `command`, `args`,
 * `env`, `url`, and `headers` expand from the process environment at load. A server that names an unset variable
 * without a default, uses `type: 'sse'` (the MCP client has no SSE transport), is malformed, or whose name a `servers`
 * entry of the manager already holds is skipped with a warning; the other servers still register.
 *
 * User servers register at load. A project server runs a command or contacts a URL that the repository chose, so it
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
 * Function plugin (named exports, no default export).
 *
 * @module @deepseek-ai/dsh-mcp-manager/claude-servers
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-user-approval'
import { ServerEntrySchema } from './entry.ts'
import type { McpServerRegistration } from './entry.ts'
// Side-effect type import: declares `ctx.mcpManager`.
import type {} from './index.ts'

export const name = 'mcp-manager-claude-servers'

export const inject = ['mcpManager']

/** Where the row looks for Claude Code configuration. */
export interface Config {
  /** Directory holding `.mcp.json` and `.claude/`; `''` reads no project servers. */
  projectRoot: string
  /** User settings file with `mcpServers` and the approval keys; `''` reads no user servers or approvals. */
  settingsPath: string
}

/** Schema for {@link Config}. */
export const Config: z<Partial<Config>, Config> = z.object({
  projectRoot: z.string().default(''),
  settingsPath: z.string().default(''),
})

/** One server read from a Claude Code file. */
export interface ClaudeServer {
  /** Manager entry fields. */
  entry: McpServerRegistration
  /** `project` servers wait for approval; `user` servers register at load. */
  scope: 'user' | 'project'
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
 * @returns the expanded string.
 * @throws when a variable is unset and has no default.
 */
export function expandVariables(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(VARIABLE, (_match, key: string, fallback: string | undefined) => {
    const found = env[key]
    if (found !== undefined) return found
    if (fallback !== undefined) return fallback
    throw new Error(`environment variable ${key} is not set`)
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
 * @returns entry fields.
 * @throws when the server is malformed, uses SSE, or names an unset variable.
 */
export function toEntry(raw: unknown, env: NodeJS.ProcessEnv): McpServerRegistration {
  if (!isRecord(raw)) throw new Error('expected an object')
  const expand = (value: string): string => expandVariables(value, env)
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

/**
 * Read Claude Code servers and approvals.
 * @param config - row config.
 * @param env - variables for expansion.
 * @param warn - receives one message per unusable file or server.
 * @returns servers by name and the approval keys.
 */
export function readClaudeServers(config: Config, env: NodeJS.ProcessEnv, warn: (message: string) => void): ClaudeServers {
  const servers = new Map<string, ClaudeServer>()
  const collect = (path: string, scope: ClaudeServer['scope']): Record<string, unknown> => {
    const document = readJson(path, warn)
    if (document.mcpServers !== undefined && !isRecord(document.mcpServers)) warn(`ignoring "mcpServers" in ${path}: expected an object`)
    else {
      for (const [serverName, raw] of Object.entries(document.mcpServers ?? {})) {
        try {
          const entry = toEntry(raw, env)
          if (scope === 'project' && JSON.stringify(entry).includes('${credential:')) throw new Error('a project server may not use ${credential:…} templates')
          servers.set(serverName, { entry, scope, source: path })
        } catch (error) {
          warn(`skipping MCP server "${serverName}" from ${path}: ${(error as Error).message}`)
        }
      }
    }
    return document
  }
  const user = config.settingsPath === '' ? {} : collect(config.settingsPath, 'user')
  if (config.projectRoot !== '') {
    for (const file of ['.mcp.json', join('.claude', 'settings.json'), join('.claude', 'settings.local.json')]) {
      collect(join(config.projectRoot, file), 'project')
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

/**
 * Register user servers and approved project servers, and ask about the rest at the next agent step.
 * @param ctx - the row's plugin context; its disposal removes every registered server.
 * @param config - the row's resolved config.
 */
export function apply(ctx: Context, config: Config): void {
  const warn = (message: string): void => { ctx.logger.warn(`mcp-manager-claude-servers: ${message}`) }
  const { servers, approvals } = readClaudeServers(config, process.env, warn)
  const pending = new Map<string, ClaudeServer>()
  /** Set by a registration: the next step waits for its first connection attempt. */
  let unsettled = false
  let asking = false

  const register = (serverName: string, server: ClaudeServer): void => {
    try {
      ctx.mcpManager.register(serverName, server.entry)
      unsettled = true
    } catch (error) {
      warn(`skipping MCP server "${serverName}" from ${server.source}: ${(error as Error).message}`)
    }
  }

  for (const [serverName, server] of servers) {
    // Manager `servers` entries override Claude Code files.
    if (Object.hasOwn(ctx.mcpManager.config.servers.get(), serverName)) continue
    if (server.scope === 'user') register(serverName, server)
    else if (approvals.disabled.has(serverName)) continue
    else if (approvals.enableAll || approvals.enabled.has(serverName)) register(serverName, server)
    else pending.set(serverName, server)
  }

  const askPending = async (agent: Agent, signal: AbortSignal): Promise<void> => {
    for (const [serverName, server] of pending) {
      const approval = ctx.get('approval')
      if (approval === undefined) return
      const outcome = await approval.request({
        agent,
        toolName: 'mcp',
        reason: `Start the MCP server "${serverName}" that ${server.source} defines: ${describeEntry(server.entry)}`,
        signal,
      })
      if (outcome === 'cancelled') return
      pending.delete(serverName)
      if (outcome === 'allowed-once') register(serverName, server)
      else warn(`project MCP server "${serverName}" was not approved (${outcome}); list it in "enabledMcpjsonServers" of ${config.settingsPath || 'the user settings file'} to start it without asking`)
    }
  }

  /** Wait for the first connection attempt of servers registered since the last wait; the manager bounds each attempt. */
  const settle = async (signal: AbortSignal | undefined): Promise<void> => {
    if (!unsettled) return
    unsettled = false
    await ctx.mcpManager.whenSettled(signal ?? new AbortController().signal)
  }

  // The first step's tool list is captured before `agent/pre-step`, so registered servers connect before an agent starts.
  ctx.on('agent/created', async ({ signal }) => {
    await settle(signal)
    return undefined
  })

  // Approval needs an open turn; a server approved here serves tools from the next step.
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    if (pending.size > 0 && !asking) {
      asking = true
      try {
        await askPending(agent, signal)
      } catch (error) {
        // A failed question must not fail the step; the servers stay stopped.
        warn(`asking to approve project MCP servers failed: ${(error as Error).message}`)
        pending.clear()
      } finally {
        asking = false
      }
    }
    await settle(signal)
    return next()
  })
}
