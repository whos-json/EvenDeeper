/**
 * Bridge for unmodified Claude Code command hooks on harness interception
 * extension points. It supports SessionStart, prompt/tool pre/post, Stop, and subagent
 * start/stop. It owns Claude payloads, environment, substitution, and decision
 * mapping; shared execution and parsing live in `dsh-hook-protocol`.
 * `updatedInput` is logged and warned but not honored. Bespoke behavior should
 * use typed native plugins on the same extension points.
 * @module @deepseek-ai/dsh-hooks-claude-code
 */

import type {} from '@deepseek-ai/dsh-working-directory'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'hooks-claude-code': { kind: 'hooks-claude-code' } & ContextFormed
  }
}

import type { ContentBlock, MessageSource } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { PostToolDecision, PreToolDecision, ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import {
  appendHookInvoked,
  appendHookResult,
  createDetachedRuns,
  DEFAULT_HOOK_TIMEOUT_MS,
  DEFAULT_STDERR_SUMMARY_MAX_CHARS,
  HOOK_BLOCKED,
  HOOK_DENIED,
  HOOK_ERROR_NAME,
  mergeHookOutputs,
  runHook,
  matchesMatcher,
  type HookOutput,
  type MergedHookOutcome,
} from '@deepseek-ai/dsh-hook-protocol'
// Pulls in the declaration-merged subagent events and the identity pairing their
// start/end edges.
import { delegationDepthOf, type SubagentRunId } from '@deepseek-ai/dsh-subagent'
import { claudeToolAliases, parseClaudeCodeConfig, type ClaudeCodeHookConfig, type SubstitutionVars } from './config.ts'

export const name = 'hooks-claude-code'
// `shell` runs hooks and `agents` supplies turn numbers; the rest
// are read opportunistically via ctx.get so a deployment can omit them.
export const inject = ['shell', 'agents', 'workingDirectory']

/**
 * Project settings files read after `configPath`, relative to the project root: the shared files a
 * repository commits, then the local files it ignores.
 */
export const DEFAULT_PROJECT_SETTINGS_FILES: readonly string[] = [
  '.claude/settings.json', '.evendeeper/settings.json', '.claude/settings.local.json', '.evendeeper/settings.local.json',
]

/** Plugin config: where the CC hook config lives + substitution roots. */
export interface Config {
  /**
   * Path to a user-level `hooks.json` or a settings file whose `hooks` key holds the config.
   * Read at load and re-read when it changes; a relative path resolves against the process
   * launch cwd. Its top-level `trustedProjects` lists the project roots whose project hooks run. A missing file adds no hooks and logs only at debug level; any other read or
   * parse failure warns and adds no hooks from that file.
   */
  configPath: string
  /**
   * Project settings files, relative to the calling agent's project root (the nearest ancestor
   * of its directory holding `.git`, else the directory itself), whose `hooks` run after the
   * `configPath` hooks: hooks concatenate across files. Each file is read on first use and
   * re-read when it changes; an unusable file warns and adds nothing. These commands come from
   * the repository the agent works in, so they run only when the project root is listed in the
   * `configPath` file's top-level `trustedProjects`; otherwise the bridge warns once per root. A
   * `trustedProjects` list in a project file is ignored. `[]` turns project hooks off.
   */
  projectSettingsFiles?: string[]
  /**
   * Replaces `${CLAUDE_PLUGIN_ROOT}` in command strings (the plugin's root dir).
   */
  pluginRoot?: string
  /**
   * Replaces `${CLAUDE_PROJECT_DIR}` in command strings AND is exported as the
   * `CLAUDE_PROJECT_DIR` env var for hook processes. When omitted, the env var
   * defaults per-run to the agent's current directory (the
   * same dir the hook runs in) — Claude Code always exports this var, and common
   * unmodified hooks reference `$CLAUDE_PROJECT_DIR` for project-relative paths.
   */
  projectDir?: string
  /** Default per-hook timeout in ms when a hook sets none (CC default: 600000). */
  defaultTimeoutMs?: number
  /** Character cap for the `hook/result` event's persisted stderr summary. */
  stderrSummaryMaxChars?: number
}

export const Config: z<Config> = z.object({
  configPath: z.string().required(),
  projectSettingsFiles: z.array(z.string()).default([...DEFAULT_PROJECT_SETTINGS_FILES]),
  pluginRoot: z.string(),
  projectDir: z.string(),
  defaultTimeoutMs: z.number().default(DEFAULT_HOOK_TIMEOUT_MS),
  stderrSummaryMaxChars: z.number().default(DEFAULT_STDERR_SUMMARY_MAX_CHARS),
})

/** The nearest ancestor of `cwd` (itself included) holding a `.git` entry, else `cwd`. */
function projectRoot(cwd: string): string {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return resolve(cwd)
  }
}

/** Comparison key of a project directory: its real path, case-folded on Windows. */
function projectKey(path: string): string {
  let real = resolve(path)
  try {
    real = realpathSync.native(real)
  } catch (error) {
    // `error` needs no handling: a missing or unreadable directory keeps its resolved spelling as its key.
  }
  return process.platform === 'win32' ? real.toLowerCase() : real
}

/** One parsed config file: its hooks and, honored only for the user file, its trusted project keys. */
interface LoadedFile {
  readonly hooks: ClaudeCodeHookConfig
  readonly trusted: ReadonlySet<string>
}

/** A stable per-handler id so an invoked/result pair correlates in the log. */
let handlerCounter = 0
function nextHandlerId(point: string): string {
  return `claude-code:${point}:${++handlerCounter}`
}

/** The `{kind:'hooks-claude-code'}` producer source stamped on every context this bridge injects. */
const CONTEXT_SOURCE: MessageSource = { kind: 'hooks-claude-code' }

/** The summary cap bounds a persisted event field — a positive integer or the slice misbehaves silently. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`hooks-claude-code: ${name} must be a positive integer`)
  }
}

export function apply(ctx: Context, config: Config): void {
  // Validate before config parsing so a bad value fails the load.
  const stderrSummaryMaxChars = config.stderrSummaryMaxChars ?? DEFAULT_STDERR_SUMMARY_MAX_CHARS
  assertPositiveInteger('stderrSummaryMaxChars', stderrSummaryMaxChars)
  const defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS
  const vars: SubstitutionVars = {
    ...config.pluginRoot !== undefined ? { pluginRoot: config.pluginRoot } : {},
    ...config.projectDir !== undefined ? { projectDir: config.projectDir } : {},
  }
  const files = new Map<string, LoadedFile & { readonly stamp: string }>()
  const none: LoadedFile = { hooks: {}, trusted: new Set() }
  /**
   * Current hooks of one config file, re-parsed only when its modification time or size changes.
   * A missing file yields none; an unusable one warns once per version and yields none.
   */
  const load = (path: string): LoadedFile => {
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat === undefined) {
      files.delete(path)
      return none
    }
    const stamp = `${stat.mtimeMs}:${stat.size}`
    const cached = files.get(path)
    if (cached?.stamp === stamp) return cached
    let loaded = none
    try {
      const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
      const result = parseClaudeCodeConfig(raw, vars)
      const list = (raw as { trustedProjects?: unknown } | null)?.trustedProjects
      const trusted = Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string').map(projectKey) : []
      loaded = { hooks: result.config, trusted: new Set(trusted) }
      for (const s of result.skipped) {
        ctx.logger.warn(`hooks-claude-code: skipping unsupported "${s.type}" hook on ${s.event} in "${path}" (only command hooks run)`)
      }
    } catch (error: unknown) {
      ctx.logger.warn(`hooks-claude-code: could not load hook config "${path}": ${String(error)} — no hooks registered from it`)
    }
    files.set(path, { ...loaded, stamp })
    return loaded
  }
  // Load the user file now so its problems are reported at startup.
  if (!existsSync(config.configPath)) ctx.logger.debug(`hooks-claude-code: no hook config at "${config.configPath}" — no hooks registered from it`)
  load(config.configPath)
  const projectFiles = config.projectSettingsFiles ?? DEFAULT_PROJECT_SETTINGS_FILES
  // shortcut: a directory's project root is resolved once, so a repository created mid-session is not seen; key on the root's mtime if that matters.
  const roots = new Map<string, { readonly path: string; readonly key: string }>()
  const warnedUntrusted = new Set<string>()
  /**
   * Hook configs in force for a directory: the user file, then the project files of its root when the
   * user file's `trustedProjects` lists that root. An untrusted root with project hooks warns once.
   */
  const layersFor = (cwd: string | undefined): ClaudeCodeHookConfig[] => {
    const user = load(config.configPath)
    if (cwd === undefined || projectFiles.length === 0) return [user.hooks]
    let root = roots.get(cwd)
    if (root === undefined) {
      const path = projectRoot(cwd)
      roots.set(cwd, root = { path, key: projectKey(path) })
    }
    const { path: rootPath, key } = root
    const userFile = resolve(config.configPath)
    // A project file that is also the user file runs its hooks once, as the user file.
    const project = projectFiles.map(file => resolve(rootPath, file)).filter(file => file !== userFile)
      .map(file => ({ file, hooks: load(file).hooks })).filter(layer => Object.keys(layer.hooks).length > 0)
    if (project.length === 0) return [user.hooks]
    if (user.trusted.has(key)) return [user.hooks, ...project.map(layer => layer.hooks)]
    if (!warnedUntrusted.has(key)) {
      warnedUntrusted.add(key)
      ctx.logger.warn(`hooks-claude-code: not running hooks from untrusted project "${rootPath}" (${project.map(layer => layer.file).join(', ')}); `
        + `add ${JSON.stringify(rootPath)} to "trustedProjects" in "${config.configPath}" to run them`)
    }
    return [user.hooks]
  }

  // Emit-shaped points run detached, so track their chains; disposal aborts
  // active hooks and drains continuations before resolving.
  const detached = createDetachedRuns()
  // Only the start edge guarantees registry access. Retain each local child
  // through its paired end so stop hooks keep the session workspace after the
  // handle unregisters the agent. Every retained entry relies on that paired
  // end; a producer that can omit it must provide another release edge.
  const subagentChildren = new Map<SubagentRunId, Agent>()
  ctx.effect(() => () => detached.drain(), 'hooks-claude-code: drain detached hook runs')

  /**
   * Run every command hook configured for `point` whose matcher selects
   * `matchQuery`, with the per-event `payload` on stdin, and fold the results.
   * Writes a `hook/invoked`/`hook/result` pair per hook when `opts.turn` names
   * an open turn. Detached lifecycle points omit the pair. Returns the merged outcome (a neutral,
   * already-most-restrictive view) for the caller to map onto its extension point
   * decision. `matchQuery` is the event's matcher subject (tool name, session
   * source, …), or several subjects of which any may match (a tool name and its
   * Claude Code aliases); `''` for events that ignore matchers.
   */
  async function runPoint(
    point: string,
    matchQuery: string | readonly string[],
    payload: Record<string, unknown>,
    opts: { agent?: Agent; turn?: number; directory?: 'committed'; readonly signal: AbortSignal },
  ): Promise<MergedHookOutcome> {
    const queries = typeof matchQuery === 'string' ? [matchQuery] : matchQuery
    const cwd = opts.agent === undefined ? undefined : ctx.workingDirectory.get(opts.agent.session)
    const groups = layersFor(cwd).flatMap(layer => layer[point] ?? []).filter(group => group.hooks.length > 0
      && queries.some(query => matchesMatcher(group.matcher, query, 'claude-code')))
    if (groups.length === 0) return mergeHookOutputs([])
    const outputs: HookOutput[] = []
    const workdir = opts.agent === undefined ? undefined
      : opts.directory === 'committed' ? ctx.workingDirectory.get(opts.agent.session)
        : await ctx.workingDirectory.ensure(opts.agent, opts.signal)
    // CLAUDE_PROJECT_DIR: an explicit config value wins; otherwise default it to the session
    // workspace (the same dir the hook runs in).
    const projectDir = config.projectDir ?? workdir
    const hookEnv = projectDir !== undefined ? { CLAUDE_PROJECT_DIR: projectDir } : undefined
    for (const group of groups) {
      for (const hook of group.hooks) {
        const handlerId = nextHandlerId(point)
        const session = opts.agent?.session
        if (session && opts.turn !== undefined) {
          appendHookInvoked(session, {
            turn: opts.turn, point, dialect: 'claude-code', handlerId,
            matcher: group.matcher,
          })
        }
        const { output, durationMs } = await runHook(ctx.shell, hook, {
          payload: { ...payload, cwd: workdir ?? process.cwd() },
          defaultTimeoutMs,
          ...hookEnv ? { env: hookEnv } : {},
          ...workdir !== undefined ? { cwd: workdir } : {},
          signal: opts.signal,
          trailingNewline: true,
          // Discard a `hookSpecificOutput` block whose `hookEventName` names a
          // different event than the one firing (the schemas key it by event).
          expectedEventName: point,
        }, () => performance.now())
        outputs.push(output)
        if (output.updatedInput !== undefined) {
          ctx.logger.warn(`hooks-claude-code: ${point} hook requested updatedInput, which is not yet honored (ignored)`)
        }
        if (output.systemMessage !== undefined) {
          ctx.logger.warn(`hooks-claude-code: ${point} hook emitted a systemMessage, which is not yet surfaced (ignored)`)
        }
        if (session && opts.turn !== undefined) {
          appendHookResult(session, { turn: opts.turn, point, handlerId, output, stderrSummaryMaxChars, durationMs })
        }
      }
    }
    return mergeHookOutputs(outputs)
  }

  // TODO(hook-continue-false): `merged.stop` is logged but needs a run-level halt mechanism.

  /** Build additional model context from hook output, or return undefined when empty. */
  function contextFrom(merged: MergedHookOutcome): UserMessage | undefined {
    if (merged.additionalContext.length === 0) return undefined
    const content: ContentBlock[] = merged.additionalContext.map(text => ({ type: 'text', text }))
    return createUserMessage({ content, source: CONTEXT_SOURCE })
  }

  /** Prepend one context without flattening source fields or other downstream metadata. */
  function prependContext(ours: UserMessage, theirs: UserMessage[] | undefined): UserMessage[] {
    return [ours, ...theirs ?? []]
  }

  // SessionStart, UserPromptSubmit, and Stop fire for top-level agents only, as in Claude Code;
  // delegated children are covered by SubagentStart / SubagentStop.
  ctx.on('agent/created', async ({ agent, source, signal }) => {
    if (delegationDepthOf(agent) > 0) return
    const ownerSignal = signal === undefined ? detached.signal : AbortSignal.any([signal, detached.signal])
    const run = runPoint('SessionStart', source, sessionStartPayload(agent, source), { agent, signal: ownerSignal })
      .then((merged) => {
        const context = contextFrom(merged)
        if (context) agent.inject(context)
      })
      .catch((error: unknown) => {
        ctx.logger.warn(`hooks-claude-code: SessionStart hook failed: ${String(error)}`)
      })
    detached.track(run)
    await run
  })

  // --- UserPromptSubmit → PreStepDecision. The prompt text is the payload; no
  // matcher subject (CC ignores matchers for this event). ---
  ctx.on('agent/pre-step', async ({ agent, messages, turn, signal }, next): Promise<PreStepDecision> => {
    if (messages.length === 0 || delegationDepthOf(agent) > 0) return next()
    const content = messages.flatMap(message => message.content)
    const merged = await runPoint('UserPromptSubmit', '', promptPayload(agent, content), { agent, turn, signal })
    if (merged.decision === 'deny') {
      return { kind: 'reject' }
    }
    // Delegate so later listeners may still rewrite or reject, then prepend our
    // context only to a downstream enter decision.
    const downstream = await next()
    const ours = contextFrom(merged)
    if (!ours || downstream.kind !== 'enter') return downstream
    return {
      ...downstream,
      messages: [...downstream.messages, ours],
    }
  })

  // --- PreToolUse → PreToolDecision. Matcher subject is the tool name. ---
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const turn = lastTurn(ctx, exec.agent)
    const merged = await runPoint('PreToolUse', toolSubjects(exec.name), preToolPayload(exec), { ...exec.agent ? { agent: exec.agent } : {}, turn, signal: exec.signal })
    if (merged.decision === 'deny') return { kind: 'deny', reason: merged.reason ?? 'blocked by PreToolUse hook', info: { name: HOOK_ERROR_NAME, code: HOOK_DENIED } }
    if (merged.decision === 'ask') return { kind: 'ask', ...merged.reason !== undefined ? { reason: merged.reason } : {} }
    return next()
  })

  // --- PostToolUse → PostToolDecision. Matcher subject is the tool name. ---
  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const turn = lastTurn(ctx, exec.agent)
    const merged = await runPoint('PostToolUse', toolSubjects(exec.name), postToolPayload(exec, result), { ...exec.agent ? { agent: exec.agent } : {}, turn, signal: exec.signal })
    const context = contextFrom(merged)
    if (merged.decision === 'deny') {
      return {
        kind: 'block',
        feedback: [{ type: 'text', text: merged.reason ?? 'blocked by PostToolUse hook' }],
        info: { name: HOOK_ERROR_NAME, code: HOOK_BLOCKED },
        ...context ? { additionalContexts: [context] } : {},
      }
    }
    // Our hooks did not block. DELEGATE so a later listener can still block/replace,
    // then fold our context onto its decision (a downstream block carries it too).
    const downstream = await next()
    if (!context) return downstream
    if (downstream.kind === 'block') {
      return { ...downstream, additionalContexts: prependContext(context, downstream.additionalContexts) }
    }
    return {
      ...downstream,
      additionalContexts: prependContext(context, downstream.additionalContexts),
    }
  })

  // A blocking Stop hook steers at the stopping boundary, which makes the
  // machine observe pending input and run another step.
  // TODO(stop-loop-guard): cap consecutive forced continuations; hooks must self-limit meanwhile.
  ctx.on('agent/turn-stopping', async ({ agent, turn, signal }): Promise<void> => {
    if (delegationDepthOf(agent) > 0) return
    const merged = await runPoint('Stop', '', stopPayload(agent), { agent, turn, signal })
    if (merged.decision === 'deny') {
      // A blocking Stop hook forces continuation.
      const text = merged.reason ?? 'continue: blocked by Stop hook'
      agent.steer(createUserMessage({ content: [{ type: 'text', text }], source: CONTEXT_SOURCE }))
    }
  })

  // SubagentStart may inject child context; SubagentStop only observes. Both
  // use the child's directory and the generic agent-type matcher subject.
  ctx.on('subagent/start', (info) => {
    const child = ctx.get('agents')?.get(info.id)
    if (child !== undefined) subagentChildren.set(info.runId, child)
    detached.track(runPoint('SubagentStart', SUBAGENT_TYPE, subagentPayload('SubagentStart', info, child), { ...child ? { agent: child } : {}, signal: detached.signal })
      .then((merged) => {
        const context = contextFrom(merged)
        if (context && child) child.inject(context)
      })
      .catch((error: unknown) => { ctx.logger.warn(`hooks-claude-code: SubagentStart hook failed: ${String(error)}`) }))
  })
  ctx.on('subagent/end', (info) => {
    const child = subagentChildren.get(info.runId) ?? ctx.get('agents')?.get(info.id)
    subagentChildren.delete(info.runId)
    // The end edge follows child disposal; committed Session state remains readable.
    detached.track(runPoint('SubagentStop', SUBAGENT_TYPE, subagentPayload('SubagentStop', info, child), { ...child ? { agent: child, directory: 'committed' } : {}, signal: detached.signal })
      .catch((error: unknown) => { ctx.logger.warn(`hooks-claude-code: SubagentStop hook failed: ${String(error)}`) }))
  })
}

/**
 * The `agent_type` value the bridge reports for SubagentStart/Stop. The harness
 * subagent seam carries no per-kind label, so the bridge uses Claude Code's own
 * Task-tool default — a hooks.json with a default/`*`/empty `agent_type` matcher
 * fires; a config matching a specific kind (e.g. `code-reviewer`) does not.
 */
const SUBAGENT_TYPE = 'general-purpose'

// --- Per-event stdin payloads (the CC DIALECT shape). Field names match CC's
// hook input schema; this is the part a bridge owns. ---

/** The last open turn number in the agent's log, or 0 without an agent. */
function lastTurn(ctx: Context, agent: Agent | undefined): number {
  if (!agent) return 0
  return ctx.agents.turnBoundaryOf(agent.session).lastTurn
}

function base(agent: Agent | undefined, event: string): Record<string, unknown> {
  return {
    session_id: agent?.session.header.id ?? '',
    // The persistence seam exposes no artifact path; the field stays empty
    // (a durable consumer gap recorded in this package's README).
    transcript_path: '',
    hook_event_name: event,
  }
}

function sessionStartPayload(agent: Agent, source: string): Record<string, unknown> {
  return { ...base(agent, 'SessionStart'), source }
}
function promptPayload(agent: Agent, content: ContentBlock[]): Record<string, unknown> {
  return { ...base(agent, 'UserPromptSubmit'), prompt: extractTextContent(content) }
}
/** Matcher subjects for a tool: its EvenDeeper name, then its Claude Code aliases. */
function toolSubjects(toolName: string): readonly string[] {
  return [toolName, ...claudeToolAliases(toolName)]
}
/**
 * Tool identity fields: `tool_name` is the preferred Claude Code alias when one exists (what
 * unmodified Claude Code hooks compare against), else the EvenDeeper name; `dsh_tool_name` is
 * always the EvenDeeper name. `tool_input` keeps the EvenDeeper argument fields.
 */
function toolIdentity(exec: ToolExecution): Record<string, unknown> {
  return { tool_name: claudeToolAliases(exec.name)[0] ?? exec.name, dsh_tool_name: exec.name }
}
function preToolPayload(exec: ToolExecution): Record<string, unknown> {
  return { ...base(exec.agent, 'PreToolUse'), ...toolIdentity(exec), tool_input: exec.arguments, tool_use_id: exec.callId }
}
function postToolPayload(exec: ToolExecution, result: ToolExecutionResult): Record<string, unknown> {
  return { ...base(exec.agent, 'PostToolUse'), ...toolIdentity(exec), tool_input: exec.arguments, tool_use_id: exec.callId, tool_response: extractTextContent(result.content) }
}
function stopPayload(agent: Agent): Record<string, unknown> {
  return { ...base(agent, 'Stop'), stop_hook_active: false }
}
/**
 * Build a SubagentStart/SubagentStop payload from the CC base (the child's
 * `session_id`/`cwd` when the child agent is available) plus the subagent-hook
 * fields. `agent_type` is the CC-default {@link SUBAGENT_TYPE}; `stop_hook_active`
 * is present on SubagentStop only (the loop-guard flag, always false).
 */
function subagentPayload(event: 'SubagentStart' | 'SubagentStop', info: { id: string }, child: Agent | undefined): Record<string, unknown> {
  return {
    ...base(child, event),
    agent_id: info.id,
    agent_type: SUBAGENT_TYPE,
    ...event === 'SubagentStop' ? { stop_hook_active: false } : {},
  }
}
