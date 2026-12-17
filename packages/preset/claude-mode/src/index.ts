/**
 * Claude mode orchestration: per-turn routing of the root agent (answer,
 * direct change, or coordination), typed delegation through one `agent` tool
 * with built-in and custom agent types, child-side enforcement of each type's
 * tool access, and coordinator guardrails over delegated ledger items.
 * Subagent output reaches the parent only as the child's final report.
 * @module @deepseek-ai/dsh-claude-mode
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage, freezeMessage } from '@deepseek-ai/dsh-llm'
import type { AssistantStreamRecord, ContentBlock, ContextFormed, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { ToolExecution, ToolGuardDenial, ToolRestriction } from '@deepseek-ai/dsh-tools'
import { delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import { DEFAULT_READ_ONLY_ALLOW, matchAllow, parseRule, ruleSubject } from '@deepseek-ai/dsh-tool-permission-rules'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-agent-instructions'
import { AgentCatalog, type CustomAgent } from './agents.ts'
import { classifyTurn, type RouteDecision, type UncertaintySignal } from './classify.ts'
import { CLAUDE_MODE_ERROR_NAME, ClaudeModeError, CoordinatorLedger, scopeGuardProblem, type ClaudeModeErrorCode, type Settlement } from './coordinator.ts'
import { briefProblem, TurnBudget } from './lean.ts'
import { digestReport, parseReport } from './report.ts'
import { BUILT_IN_AGENT_TYPES, builtInPersona, composeChildPrompt, parseTypeHeader, type AgentAccess, type AgentTypeHeader, type BuiltInAgentType } from './types.ts'

export { classifyTurn, uncertaintyCauses, type RouteDecision, type TurnRoute, type UncertaintyCause, type UncertaintySignal } from './classify.ts'
export { loadAgents, mapClaudeTools, parseAgentFile, AgentCatalog, type CustomAgent } from './agents.ts'
export { ClaudeModeError, CLAUDE_MODE_ERROR_NAME, CoordinatorLedger, scopeGuardProblem, type ClaudeModeErrorCode, type CoordinatorLimits, type Settlement } from './coordinator.ts'
export { briefProblem, escalationNotice, exploreRefusal, TurnBudget, type LeanLimits } from './lean.ts'
export { digestReport, parseReport, reportSections, normalizeTask, REPORT_FORMAT, REPORT_HEADINGS, type ParsedReport, type ReportVerdict } from './report.ts'
export { BUILT_IN_AGENT_TYPES, builtInPersona, composeChildPrompt, parseTypeHeader, renderTypeHeader, SUBAGENT_PERSONA, type AgentAccess, type AgentTypeHeader, type BuiltInAgentSpec, type BuiltInAgentType } from './types.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Per-turn route and report-check notices for a Claude mode coordinator. */
    'claude-mode': { kind: 'claude-mode'; summary: string } & ContextFormed
  }
}

export const name = 'claude-mode'
export const inject = ['tools', 'subagents', 'systemPrompt', 'sessionProjections']

/** Optional coordinator ledger files under the project root. */
export interface LedgerConfig {
  /** Give workers the plan and notes files as curated context, and cap writes to them. */
  enabled: boolean
  /** Directory, relative to the project root, holding `<session id>/plan.md` and `notes.md`. */
  dir: string
  /** Largest plan file a write may produce, in characters. */
  planMaxChars: number
  /** Largest notes file a write may produce, in characters. */
  notesMaxChars: number
}

/** Plugin configuration. Every optional coordinator check is off by default. */
export interface Config {
  /** `ctx.subagents` provider children start on. */
  provider: string
  /** Model-facing delegation tool name. */
  toolName: string
  /** Inject the per-turn route notice into root agents. */
  routeReminder: boolean
  /** On a coordinate route, refuse the root agent's file-editing tools so changes go to workers. */
  enforceCoordination: boolean
  /** Request length at or above which a change request routes to coordination. */
  largeTextChars: number
  /** Workers (agent types that can change files) one parent may run at once. */
  maxParallelWorkers: number
  /** Extra delegations one ledger item may receive after a partial report before escalation. */
  maxRedelegations: number
  /** Extra `subagent_type` values that start a child under the named agent preset, such as `{ ptc: ptc }`. */
  presetTypes: Record<string, string>
  /** User agent directory (Claude Code `~/.claude/agents` equivalent); omitted reads none. */
  userAgentsDir?: string
  /** Optional Claude Code user root for lower-priority agent definitions. */
  claudeHome?: string
  /** Project agent directories relative to the project root. */
  projectAgentsDirs: string[]
  /** Coordinator ledger files. */
  ledger: LedgerConfig
  /** Refuse a task whose last two reports carried identical evidence. */
  noProgressGuard: boolean
  /** Delegations per root Session; 0 is unlimited. */
  roundBudget: number
  /** Append partial (cut-off) reports to the ledger notes file. */
  cutoffNotes: boolean
  /** Require the coordinator to rerun a delegated item's check, and pass, before marking it completed. */
  verifier: boolean
  /** Refuse a `todo_write` that adds an item whose content carries no `requirement:` line naming the requirement that would fail without it. */
  scopeGuard: boolean
  /** Route a request by its uncertainty cause: retrieve a missing fact, run a discriminating check on conflicting claims, branch on competing approaches, fresh context on repeated contradiction. */
  routeByUncertainty: boolean
  /** After the round budget, allow one final worker that produces the best complete state and an honest report. */
  finalizer: boolean
  /** Ask the coordinator to delegate one read-only brainstorm before the first worker of a large task. */
  brainstorm: boolean
  /** Root read, grep and glob calls allowed on a coordinate request between delegations; 0 is unlimited. */
  exploreBudget: number
  /** Minimum brief length for agent types that can change files; 0 turns the check off. */
  briefMinChars: number
  /** Direct-route steps after which one notice suggests switching to coordinate; 0 turns it off. */
  escalateSteps: number
  /** Files a direct request may edit before one notice suggests switching to coordinate; 0 turns it off. */
  escalateFiles: number
  /** Largest subagent report entering the root's context, in characters; longer ones are shortened and saved whole; 0 is off. */
  reportMaxChars: number
  /** Automatic continuations per turn after a response stops at the output-token limit; 0 turns them off. */
  maxTokensContinuations: number
}

export const Config: z<Config> = z.object({
  provider: z.string().default('spawn'),
  toolName: z.string().default('agent'),
  routeReminder: z.boolean().default(true),
  enforceCoordination: z.boolean().default(true),
  largeTextChars: z.natural().min(1).default(600),
  maxParallelWorkers: z.natural().min(1).default(3),
  maxRedelegations: z.natural().default(1),
  presetTypes: z.dict(z.string().min(1)).default({}),
  userAgentsDir: z.string(),
  claudeHome: z.string().min(1),
  projectAgentsDirs: z.array(z.string()).default(['.claude/agents', '.evendeeper/agents']),
  ledger: z.object({
    enabled: z.boolean().default(false),
    dir: z.string().default('.evendeeper/run'),
    planMaxChars: z.natural().min(1).default(4000),
    notesMaxChars: z.natural().min(1).default(8000),
  }).default({ enabled: false, dir: '.evendeeper/run', planMaxChars: 4000, notesMaxChars: 8000 }),
  noProgressGuard: z.boolean().default(false),
  roundBudget: z.natural().default(0),
  cutoffNotes: z.boolean().default(false),
  verifier: z.boolean().default(false),
  scopeGuard: z.boolean().default(false),
  routeByUncertainty: z.boolean().default(false),
  finalizer: z.boolean().default(false),
  brainstorm: z.boolean().default(false),
  exploreBudget: z.natural().default(0),
  briefMinChars: z.natural().default(0),
  escalateSteps: z.natural().default(0),
  escalateFiles: z.natural().default(0),
  reportMaxChars: z.natural().default(0),
  maxTokensContinuations: z.natural().default(3),
})

const SHELL_TOOLS = new Set(['bash', 'pwsh'])
/** Root tools refused on an enforced coordinate route. */
const EDIT_TOOLS = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor'])
/** Runtime tools every agent type keeps: structured output and agent messaging. */
const RUNTIME_TOOLS = new Set(['structured_output', 'send_message'])
/** Root tools counted against the exploration budget. */
const EXPLORE_TOOLS = new Set(['read', 'grep', 'glob'])
const READ_ONLY_RULES = DEFAULT_READ_ONLY_ALLOW.map(parseRule)
/**
 * Tools a read-only type may see: tools a whole-tool read-only rule admits, and the shells, whose calls the
 * guard checks command by command. Tools admitted only for some argument values, such as `agent(explore)`, are
 * refused to children by {@link accessDenial} and hidden too.
 */
const READ_ONLY_TOOLS = new Set(READ_ONLY_RULES
  .filter(rule => rule.specifier === undefined || SHELL_TOOLS.has(rule.tool))
  .map(rule => rule.tool))
/** Reserved PTC program entry, which `tools.restrict()` refuses to name. */
const RUN_CODE_TOOL = 'run_code'
const FAILED_RUN = /\[(?:exit code: (?!0\])\d+|timed out after|killed by signal)/

function denial(reason: string, code: ClaudeModeErrorCode): ToolGuardDenial {
  return { reason, info: { name: CLAUDE_MODE_ERROR_NAME, code } }
}

function textOf(content: readonly ContentBlock[]): string {
  return content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

/** Nearest ancestor holding `.git`, else the directory itself. */
function projectRoot(cwd: string): string {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return resolve(cwd)
  }
}

/** Keep the last `max` characters of text, marking the cut. */
function tail(text: string, max: number): string {
  return text.length <= max ? text : `[earlier text omitted]\n${text.slice(text.length - max)}`
}

/**
 * Model-facing route guidance for one turn.
 * @param decision - the classifier's route.
 * @param config - plugin configuration.
 * @param ledgerDir - this Session's ledger directory relative to the project, when ledger files are on.
 * @returns the notice text.
 */
export function routeNotice(decision: RouteDecision, config: Pick<Config, 'toolName' | 'maxParallelWorkers' | 'brainstorm' | 'ledger' | 'enforceCoordination' | 'routeByUncertainty'>, ledgerDir?: string): string {
  const tool = `\`${config.toolName}\``
  const lines = ['<system-reminder>', `Claude mode route for this request: ${decision.route}.`]
  switch (decision.route) {
    case 'answer':
      lines.push('It asks a question. Answer directly from what you read, using read-only tools. Do not edit files or start workers. '
        + `If answering needs a broad search, delegate it to ${tool} with subagent_type explore.`)
      break
    case 'direct':
      lines.push('It is a small change. Do it yourself: read the files, edit them, run the relevant check, report. No subagents; use todo_write only if it has three or more steps.')
      break
    case 'coordinate':
      lines.push(
        'It is a large task. Keep this conversation lean and act as coordinator:',
        '1. Call todo_write with one outcome-based item per step.',
        `2. For each item call ${tool} with subagent_type worker, todo set to the exact item text, and a tight brief: goal, files, constraints and the check to run. Use explore for searches and plan for design questions instead of reading many files yourself.`,
        '3. Read each report. Mark an item completed only when its Evidence shows the check ran. Re-delegate the Remaining part of a partial report once; if it is partial again, tell the user.',
        `4. Run at most ${config.maxParallelWorkers} workers at once. Do only spot checks and check reruns yourself.`,
      )
      if (config.enforceCoordination) lines.push('Your file-editing tools are refused for this request: every change goes through a worker.')
      if (config.brainstorm) lines.push(`Before the first worker, delegate one ${tool} with subagent_type explore to list approaches and pitfalls without writing code.`)
      if (ledgerDir !== undefined) {
        lines.push(`Keep the plan in ${ledgerDir}/plan.md (under ${config.ledger.planMaxChars} characters) and running notes in ${ledgerDir}/notes.md (under ${config.ledger.notesMaxChars} characters). Workers receive both files with their task.`)
      }
      break
    default: {
      const unreachable: never = decision.route
      throw new Error(`unknown route ${String(unreachable)}`)
    }
  }
  if (config.routeByUncertainty && decision.uncertainty !== undefined) lines.push(...uncertaintyLines(decision.uncertainty))
  lines.push('</system-reminder>')
  return lines.join('\n')
}

/**
 * Model-facing routing guidance for the uncertainty causes one request carries.
 * @param uncertainty - the detected causes, in routing-policy order.
 * @returns the notice lines.
 */
function uncertaintyLines(uncertainty: readonly UncertaintySignal[]): string[] {
  const lines = ['Route by the uncertainty cause, not by habit:']
  for (const { cause } of uncertainty) {
    switch (cause) {
      case 'missing-fact':
        lines.push('- A fact is missing: retrieve it first (read, search or run the check) before choosing an approach; do not guess it.')
        break
      case 'conflicting-evidence':
        lines.push('- Claims conflict: run one discriminating check that separates them, and act on the result; do not average or pick arbitrarily.')
        break
      case 'competing-approaches':
        lines.push('- Approaches compete: branch — delegate one read-only explore per approach and choose on evidence, not preference.')
        break
      default: {
        const unreachable: never = cause
        throw new Error(`unknown uncertainty cause ${String(unreachable)}`)
      }
    }
  }
  lines.push('- If the same contradiction returns after a fix, stop patching and restart the step from a fresh context.')
  return lines
}

/**
 * Model-facing account of settled delegations.
 * @param settlements - reports settled since the previous step.
 * @param maxRedelegations - re-delegations allowed after a partial report.
 * @returns the notice text.
 */
export function settlementNotice(settlements: readonly Settlement[], maxRedelegations: number): string {
  const lines = settlements.map(({ label, verdict, attempts }) => {
    switch (verdict) {
      case 'verified': return `- "${label}": report verified (Evidence shows a check ran). You may mark it completed.`
      case 'unverified': return `- "${label}": report has no Evidence that a check ran. Do not mark it completed: run the check yourself or re-delegate with the check named.`
      case 'partial': return attempts > maxRedelegations
        ? `- "${label}": partial again after ${attempts} attempts. Stop delegating it; tell the user what is done, what remains and the blocker.`
        : `- "${label}": partial report. Re-delegate only its Remaining part, with the same todo text.`
      default: {
        const unreachable: never = verdict
        throw new Error(`unknown verdict ${String(unreachable)}`)
      }
    }
  })
  return ['<system-reminder>', 'Subagent report check:', ...lines, '</system-reminder>'].join('\n')
}

/**
 * Child-side tool access check for one call.
 * @param header - the calling child's type header.
 * @param exec - the tool call.
 * @param cwd - the child's working directory, for path rules.
 * @returns a denial, or undefined when the call is within the type's access.
 */
export function accessDenial(header: AgentTypeHeader, exec: Pick<ToolExecution, 'name' | 'arguments'>, cwd: string | undefined): ToolGuardDenial | undefined {
  const tool = exec.name.toLowerCase()
  if (RUNTIME_TOOLS.has(tool)) return undefined
  switch (header.access.kind) {
    case 'all': return undefined
    case 'read-only': {
      const kind = SHELL_TOOLS.has(tool) ? { kind: 'shell' as const, syntax: tool as 'bash' | 'pwsh', argument: 'command' } : undefined
      if (matchAllow(READ_ONLY_RULES, ruleSubject(tool, exec.arguments, kind, cwd)).kind === 'allowed') return undefined
      return denial(`The ${header.type} agent is read-only: \`${exec.name}\` was refused because it can change files or state. Use read, search and read-only inspection commands, and report what should change.`, 'READ_ONLY_AGENT')
    }
    case 'tools':
      return header.access.tools.includes(tool)
        ? undefined
        : denial(`The ${header.type} agent may only call: ${header.access.tools.join(', ') || '(no tools)'}. \`${exec.name}\` was refused.`, 'TOOL_NOT_ALLOWED')
    default: {
      const unreachable: never = header.access
      throw new Error(`unknown access ${JSON.stringify(unreachable)}`)
    }
  }
}

/**
 * The tool mask that keeps a child from seeing tools its type may not call.
 * The guard in {@link accessDenial} still checks every call; the mask only
 * removes refused tools from the child's tool list.
 * @param access - the child's type access.
 * @param visible - tool names the delegating agent sees, which the child inherits.
 * @returns a deny list over the inherited tools, or undefined when nothing is hidden.
 */
export function childToolFilter(access: AgentAccess, visible: readonly string[]): ToolRestriction | undefined {
  const keeps = (tool: string): boolean => {
    if (RUNTIME_TOOLS.has(tool)) return true
    switch (access.kind) {
      case 'all': return true
      case 'read-only': return READ_ONLY_TOOLS.has(tool)
      case 'tools': return access.tools.includes(tool)
      default: {
        const unreachable: never = access
        throw new Error(`unknown access ${JSON.stringify(unreachable)}`)
      }
    }
  }
  const deny = visible.filter(name => name !== RUN_CODE_TOOL && !keeps(name.toLowerCase()))
  return deny.length === 0 ? undefined : { deny }
}

/**
 * Read an assistant stream that stopped at the output-token limit.
 * @param stream - the logged stream of one `assistant/message`.
 * @returns names of the tool calls the limit cut off (`tool` when the name never arrived), or
 *   undefined when the response did not stop at the limit.
 */
export function outputLimitCut(stream: readonly AssistantStreamRecord[]): readonly string[] | undefined {
  const hitLimit = stream.some(record => record.type === 'chunk' && record.chunk.type === 'finish' && record.chunk.reason.kind === 'max-tokens')
  if (!hitLimit) return undefined
  const names = new Map<string, string>()
  for (const record of stream) {
    if (record.type === 'tool-call-chunks') names.set(record.id, record.name ?? names.get(record.id) ?? 'tool')
    else if (record.type === 'chunk' && record.chunk.type === 'block-end' && record.chunk.block.type === 'tool-call') {
      names.set(record.chunk.block.id, record.chunk.block.name)
    }
  }
  return [...names.values()]
}

/**
 * Model-facing continuation after a response stopped at the output-token limit.
 * @param cutTools - tool calls the limit cut off; they were not executed.
 * @returns the notice text.
 */
export function outputLimitNotice(cutTools: readonly string[]): string {
  const lines = [
    '<system-reminder>',
    'Your last response hit the output token limit and was cut off. Continue directly from where it stopped: no apology, no recap of what you already wrote. Split the remaining work into smaller pieces.',
  ]
  if (cutTools.length > 0) {
    lines.push(`Your call to ${cutTools.map(tool => `\`${tool}\``).join(', ')} was cut off before its arguments were complete, so it was not run. Send it again, smaller: split a large write or edit into several calls.`)
  }
  lines.push('</system-reminder>')
  return lines.join('\n')
}

/** One resolved `subagent_type`. */
interface ResolvedType {
  readonly header: AgentTypeHeader
  /** System-prompt persona replacing the delegating agent's; undefined keeps the composed preset's persona. */
  readonly persona?: string
  readonly agentPreset?: string
  readonly agentOptions?: { provider: string; model: string }
}

/**
 * Install Claude mode in the plugin's scope.
 * @param ctx - plugin context; in an agent preset the registrations apply to that preset's agents.
 * @param config - validated configuration.
 * @returns when the agent-type projection is registered.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const builtInNames = new Set(Object.keys(BUILT_IN_AGENT_TYPES))
  for (const type of Object.keys(config.presetTypes)) {
    if (builtInNames.has(type)) throw new Error(`claude-mode: presetTypes cannot redefine built-in agent type "${type}"`)
  }
  const reserved = new Set([...builtInNames, ...Object.keys(config.presetTypes)])
  const catalog = new AgentCatalog(reserved, (message) => { ctx.logger.warn(`claude-mode: ${message}`) })
  const ledgers = new WeakMap<Session, CoordinatorLedger>()
  const turns = new WeakMap<Session, TurnBudget>()
  const leanLimits = { exploreBudget: config.exploreBudget, escalateSteps: config.escalateSteps, escalateFiles: config.escalateFiles }
  const limits = {
    maxParallelWorkers: config.maxParallelWorkers,
    maxRedelegations: config.maxRedelegations,
    noProgressGuard: config.noProgressGuard,
    roundBudget: config.roundBudget,
    finalizer: config.finalizer,
    verifier: config.verifier,
  }
  const ledgerOf = (session: Session): CoordinatorLedger => {
    let ledger = ledgers.get(session)
    if (ledger === undefined) ledgers.set(session, ledger = new CoordinatorLedger(limits))
    return ledger
  }
  const cwdOf = (session: Session): string | undefined => ctx.get('workingDirectory')?.get(session)
  const customAgents = (session: Session | undefined): Map<string, CustomAgent> => {
    const cwd = session === undefined ? process.cwd() : cwdOf(session) ?? process.cwd()
    return catalog.read(config.userAgentsDir, projectRoot(cwd), config.projectAgentsDirs, config.claudeHome)
  }
  /** Ledger directory of a Session, relative to its project root. */
  const ledgerDir = (session: Session): string => `${config.ledger.dir}/${session.id}`
  const ledgerPath = (session: Session, file: string): string | undefined => {
    const cwd = cwdOf(session)
    return cwd === undefined ? undefined : join(projectRoot(cwd), config.ledger.dir, session.id, file)
  }
  /** Whether a path lies in the Session's ledger directory (plan, notes and saved reports). */
  const inLedgerDir = (session: Session, path: unknown): boolean => {
    const dir = ledgerPath(session, '')
    if (dir === undefined || typeof path !== 'string') return false
    return resolve(cwdOf(session) ?? process.cwd(), path).startsWith(resolve(dir) + sep)
  }
  const readLedgerFile = (path: string | undefined, max: number): string => {
    if (path === undefined) return ''
    try {
      return tail(readFileSync(path, 'utf8').trim(), max)
    } catch (error) {
      // A coordinator that has not written the file yet has no plan or notes to share.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw error
    }
  }
  const isRoot = (agent: Agent): boolean => delegationDepthOf(agent) === 0

  // ── child type: the durable header of the first message from the delegating agent ──
  const typeHandle = await ctx.sessionProjections.register({
    key: 'claudeModeAgentType',
    stateVersion: 1,
    stateSchema: zod.string().nullable(),
    init: () => null,
    apply: (state, event) => {
      if (state !== null || event.type !== 'user/message' || event.data.source.kind !== 'agent-message') return state
      // The first message from another agent decides the type; '' records that it carried none.
      return renderedHeader(textOf(event.data.content))
    },
  })
  const headerOf = (agent: Agent, claimed: readonly UserMessage[] = []): AgentTypeHeader | undefined => {
    const recorded = typeHandle.stateOf(agent.session)
    if (recorded !== null) return recorded === '' ? undefined : parseTypeHeader(recorded)
    const first = claimed.find(message => message.source.kind === 'agent-message')
    return first === undefined ? undefined : parseTypeHeader(textOf(first.content))
  }

  // Scope control: the todo contents this Session has already written, so a re-listed item is not new.
  const scopeSeenOf = config.scopeGuard ? (await ctx.sessionProjections.register({
    key: 'claudeModeScopeSeen',
    stateVersion: 1,
    stateSchema: zod.array(zod.string()),
    init: () => [] as string[],
    apply: (state, event) => {
      if (event.type !== 'todo/write') return state
      return [...new Set([...state, ...event.data.todos.map(todo => todo.content)])]
    },
  })).stateOf : undefined

  ctx.tools.guard((exec) => {
    const agent = exec.agent
    if (agent === undefined) return undefined
    if (!isRoot(agent)) {
      const header = headerOf(agent)
      return header === undefined ? undefined : accessDenial(header, exec, cwdOf(agent.session))
    }
    const tool = exec.name.toLowerCase()
    if (tool === 'todo_write') {
      const todos = (exec.arguments as { todos?: unknown }).todos
      if (!Array.isArray(todos)) return undefined
      if (config.scopeGuard && scopeSeenOf !== undefined) {
        const contents = todos.flatMap((todo) => {
          const content = (todo as { content?: unknown }).content
          return typeof content === 'string' ? [content] : []
        })
        const problem = scopeGuardProblem(scopeSeenOf(agent.session), contents)
        if (problem !== undefined) return denial(`${problem} Resend todo_write with the full list.`, 'SCOPE_UNBOUND')
      }
      const ledger = ledgers.get(agent.session)
      if (ledger === undefined) return undefined
      for (const todo of todos as { content?: unknown; status?: unknown }[]) {
        if (todo.status !== 'completed' || typeof todo.content !== 'string') continue
        const problem = ledger.completionProblem(todo.content)
        if (problem !== undefined) return denial(`${problem} Resend todo_write with that item still in_progress.`, 'COMPLETION_WITHOUT_EVIDENCE')
      }
      return undefined
    }
    const turn = turns.get(agent.session)
    const filePath = (exec.arguments as { file_path?: unknown }).file_path
    if (turn !== undefined && EXPLORE_TOOLS.has(tool) && !inLedgerDir(agent.session, filePath)
      && ctx.tools.get(config.toolName, agent) !== undefined) {
      const refusal = turn.explore(config.toolName)
      if (refusal !== undefined) return denial(refusal, 'EXPLORE_BUDGET')
    }
    if (turn !== undefined && EDIT_TOOLS.has(tool) && typeof filePath === 'string') turn.edited(resolve(cwdOf(agent.session) ?? process.cwd(), filePath))
    const ledgerFile = (path: unknown): boolean => {
      if (!config.ledger.enabled || typeof path !== 'string') return false
      const target = resolve(cwdOf(agent.session) ?? process.cwd(), path)
      return target === ledgerPath(agent.session, 'plan.md') || target === ledgerPath(agent.session, 'notes.md')
    }
    if (config.enforceCoordination && EDIT_TOOLS.has(tool) && turn?.route === 'coordinate'
      && ctx.tools.get(config.toolName, agent) !== undefined && !ledgerFile(filePath)) {
      return denial(`This request is on the coordinate route, so \`${exec.name}\` is refused here to keep this conversation lean. `
        + `Delegate the change to \`${config.toolName}\` with subagent_type worker and todo set to the item, or tell the user why it cannot be delegated.`, 'COORDINATED_EDIT')
    }
    if (config.ledger.enabled && tool === 'write') {
      const args = exec.arguments as { file_path?: unknown; content?: unknown }
      if (typeof args.file_path !== 'string' || typeof args.content !== 'string') return undefined
      const cwd = cwdOf(agent.session)
      const target = resolve(cwd ?? process.cwd(), args.file_path)
      for (const [file, max] of [['plan.md', config.ledger.planMaxChars], ['notes.md', config.ledger.notesMaxChars]] as const) {
        if (target === ledgerPath(agent.session, file) && args.content.length > max) {
          return denial(`${file} would be ${args.content.length} characters; the limit is ${max}. Condense it (drop finished detail, keep decisions and open items) and write it again.`, 'LEDGER_TOO_LARGE')
        }
      }
    }
    return undefined
  })

  // ── output-limit continuation: resume a response cut off by the output-token limit ──
  if (config.maxTokensContinuations > 0) {
    const cutHandle = await ctx.sessionProjections.register({
      key: 'claudeModeOutputLimit',
      stateVersion: 1,
      stateSchema: zod.object({ turn: zod.number(), tools: zod.array(zod.string()) }).nullable(),
      init: () => null,
      apply: (state, event) => {
        if (event.type !== 'assistant/message') return state
        const tools = outputLimitCut(event.data.stream)
        return tools === undefined ? null : { turn: event.data.turn, tools: [...tools] }
      },
    })
    const continued = new WeakMap<Session, { turn: number; count: number }>()
    ctx.on('agent/turn-stopping', ({ agent, turn, signal }) => {
      if (signal.aborted) return
      const cut = cutHandle.stateOf(agent.session)
      if (cut === null || cut.turn !== turn) return
      const last = continued.get(agent.session)
      const count = last?.turn === turn ? last.count : 0
      if (count >= config.maxTokensContinuations) return
      continued.set(agent.session, { turn, count: count + 1 })
      const summary = `Claude mode: output limit reached; continuing (${count + 1}/${config.maxTokensContinuations})`
      agent.steer(notice(outputLimitNotice(cut.tools), summary))
    })
  }

  // Project instruction files are withheld from agent types that omit them.
  ctx.on('agent-instructions/omit', (agent, claimed) => headerOf(agent, claimed)?.omitProjectInstructions === true ? true : undefined)

  // Coordinator shell checks feed the verifier and completion checks.
  ctx.on('tools/result', (exec, result) => {
    const agent = exec.agent
    if (agent === undefined || !SHELL_TOOLS.has(exec.name.toLowerCase()) || !isRoot(agent)) return
    const ledger = ledgers.get(agent.session)
    if (ledger === undefined) return
    const text = textOf(result.content)
    const failed = result.isError || FAILED_RUN.test(text)
    const summary = text.split('\n').map(line => line.trim()).filter(line => line !== '' && !line.startsWith('[')).at(-1) ?? 'the command failed'
    ledger.recordCheck(!failed, summary.slice(0, 300))
  })

  // ── root: per-turn route and report-check notices ──
  ctx.on('agent/pre-step', async ({ agent, signal }, next): Promise<PreStepDecision> => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted || !isRoot(agent) || ctx.tools.get(config.toolName, agent) === undefined) return decision
    const added: UserMessage[] = []
    const messages = config.reportMaxChars === 0
      ? decision.messages
      : decision.messages.map(message => digestSettlement(agent.session, message))
    const request = decision.messages
      .filter(message => message.source.kind === 'user')
      .map(message => textOf(message.content))
      .join('\n')
      .trim()
    const route = request === '' ? undefined : classifyTurn(request, config.largeTextChars, config.routeByUncertainty)
    let turn = turns.get(agent.session)
    if (route !== undefined) {
      if (turn === undefined) turns.set(agent.session, turn = new TurnBudget(leanLimits))
      turn.start(route.route)
    }
    const escalation = turn?.step(config.toolName)
    if (escalation !== undefined) added.push(notice(escalation, 'Claude mode: direct request grew large; coordinate suggested'))
    if (config.routeReminder && route !== undefined) {
      const text = routeNotice(route, config, config.ledger.enabled ? ledgerDir(agent.session) : undefined)
      added.push(notice(text, `Claude mode route: ${route.route} (${route.signals.join(', ')})`))
    }
    const settled = ledgers.get(agent.session)?.drain() ?? []
    if (settled.length > 0) {
      const counts = settled.map(item => item.verdict).join(', ')
      added.push(notice(settlementNotice(settled, config.maxRedelegations), `Subagent report check: ${counts}`))
    }
    return added.length === 0 && messages === decision.messages ? decision : { ...decision, messages: [...messages, ...added] }
  }, { prepend: true })

  /** Shorten a long subagent settlement to `reportMaxChars`, saving the whole text to the ledger directory first. */
  const digestSettlement = (session: Session, message: UserMessage): UserMessage => {
    if (message.source.kind !== 'subagent-settled') return message
    const text = textOf(message.content)
    if (text.length <= config.reportMaxChars) return message
    const path = ledgerPath(session, `reports/${message.source.senderSessionId}.md`)
    let saved = 'the full text could not be saved'
    if (path !== undefined) {
      try {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, text)
        saved = `the full text is in ${relative(cwdOf(session) ?? process.cwd(), path).replaceAll('\\', '/')}; read it only if a detail you need is missing`
      } catch (error) {
        ctx.logger.warn(`claude-mode: cannot save the full subagent report to ${path}: ${String(error)}`)
      }
    }
    const digest = `${digestReport(text, config.reportMaxChars)}\n[Report shortened from ${text.length} to about ${config.reportMaxChars} characters; ${saved}.]`
    return freezeMessage({ ...message, content: [{ type: 'text', text: digest }] })
  }

  ctx.systemPrompt.context({
    name: 'claude-mode:agents',
    order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION') + 1,
    text: (context) => {
      const agent = context.agent
      if (agent === undefined || !isRoot(agent) || ctx.tools.get(config.toolName, agent) === undefined) return ''
      const agents = [...customAgents(agent.session).values()]
      if (agents.length === 0) return ''
      return `Custom agent types for \`${config.toolName}\` subagent_type: ${agents.map(agent => `${agent.name} (${agent.description})`).join('; ')}.`
    },
  })

  // ── the delegation tool ──
  const resolveType = (type: string, session: Session): ResolvedType => {
    if (Object.hasOwn(BUILT_IN_AGENT_TYPES, type)) {
      const spec = BUILT_IN_AGENT_TYPES[type as BuiltInAgentType]
      const header = { type, access: spec.access, omitProjectInstructions: spec.omitProjectInstructions }
      return { header, persona: builtInPersona(spec) }
    }
    const preset = config.presetTypes[type]
    if (preset !== undefined) {
      return { header: { type, access: { kind: 'all' }, omitProjectInstructions: false }, agentPreset: preset }
    }
    const custom = customAgents(session).get(type)
    if (custom === undefined) {
      const names = [...builtInNames, ...Object.keys(config.presetTypes), ...customAgents(session).keys()]
      throw new ClaudeModeError(`Unknown subagent_type "${type}". Use one of: ${names.join(', ')}.`, 'UNKNOWN_AGENT_TYPE')
    }
    return {
      header: {
        type,
        access: custom.tools === undefined ? { kind: 'all' } : { kind: 'tools', tools: custom.tools.map(tool => tool.toLowerCase()) },
        omitProjectInstructions: false,
      },
      // As in Claude Code, a custom agent's body is its whole system-prompt persona.
      persona: custom.prompt,
      ...custom.model === undefined ? {} : { agentOptions: { ...custom.model } },
    }
  }

  const startup = [...customAgents(undefined).values()]
  const typeCatalog = [
    ...Object.entries(BUILT_IN_AGENT_TYPES).map(([type, spec]) => `${type} (${spec.description})`),
    ...Object.keys(config.presetTypes).map(type => `${type} (runs under the ${config.presetTypes[type]} preset)`),
    ...startup.map(agent => `${agent.name} (${agent.description})`),
  ].join('; ')

  ctx.effect(() => ctx.tools.register(defineTool({
    name: config.toolName,
    host: 'independent',
    description: 'Delegate one self-contained task to a disposable subagent with its own context. It does not see this '
      + 'conversation, so the prompt must contain everything it needs. You receive only its final report '
      + '(Result, Files changed, Evidence, Open issues), never its intermediate tool output. The call returns at once; '
      + 'the report arrives as a later message. Agent types: ' + typeCatalog + '. Custom types from .claude/agents and '
      + '.evendeeper/agents may also be listed in the runtime context.',
    parameters: {
      description: { type: 'string', required: true, description: 'A short (3-5 word) description of the task, for display.' },
      subagent_type: { type: 'string', required: true, description: 'Agent type: explore, plan, worker, general, or a listed custom type.' },
      prompt: { type: 'string', required: true, description: 'The complete brief: goal, relevant files, constraints and the check that proves the task done.' },
      todo: { type: 'string', description: 'Exact text of the todo item this task carries out, so its report settles that item.' },
      name: { type: 'string', description: 'Optional short name: lower-case letters, digits and hyphens, starting with a letter.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true, const: 'activation' },
          name: { type: 'string', required: true },
          subagent_type: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `started ${value.subagent_type} subagent ${value.name}` }],
      presentationMeta: (_args, value) => ({ kind: value.kind, name: value.name }),
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const parent = exec.agent
      if (parent === undefined) throw new ToolContextUnavailableError(`${config.toolName} requires a calling agent`)
      if (args.prompt.trim() === '') throw new ToolArgsError(['prompt must not be empty'])
      const type = args.subagent_type.trim().toLowerCase()
      const resolved = resolveType(type, parent.session)
      const worker = resolved.header.access.kind !== 'read-only'
      const thin = worker ? briefProblem(args.prompt, config.briefMinChars, config.ledger.enabled) : undefined
      if (thin !== undefined) throw new ClaudeModeError(thin, 'THIN_BRIEF')
      const ledger = ledgerOf(parent.session)
      const task = args.todo?.trim() || args.prompt
      const mode = ledger.admit(task, worker)
      turns.get(parent.session)?.delegated()
      let context = ''
      if (config.ledger.enabled && type !== 'explore') {
        const plan = readLedgerFile(ledgerPath(parent.session, 'plan.md'), config.ledger.planMaxChars)
        const notes = readLedgerFile(ledgerPath(parent.session, 'notes.md'), config.ledger.notesMaxChars)
        context = [plan === '' ? '' : `Coordinator plan:\n${plan}`, notes === '' ? '' : `Coordinator notes:\n${notes}`].filter(Boolean).join('\n\n')
      }
      const brief = mode === 'finalizer'
        ? 'This is the final round: the delegation budget is spent. Bring the work to the best complete, consistent state you can '
          + 'without starting new features, run the project checks, and report honestly what is done and what is not.\n\n' + args.prompt
        : args.prompt
      const maxDepth = ctx.subagents.resolveMaxDepth()
      const toolFilter = childToolFilter(resolved.header.access, ctx.tools.getAll(parent).map(tool => tool.name))
      let started
      try {
        started = await ctx.subagents.startActivation({
          provider: config.provider,
          label: args.description,
          ...args.name === undefined ? {} : { name: args.name },
          prompt: [{ type: 'text', text: composeChildPrompt(resolved.header, brief, context) }],
          parent,
          ...resolved.persona === undefined ? {} : { persona: resolved.persona },
          ...toolFilter === undefined ? {} : { toolFilter },
          ...resolved.agentPreset === undefined ? {} : { agentPreset: resolved.agentPreset },
          ...resolved.agentOptions === undefined ? {} : { agentOptions: resolved.agentOptions },
          ...maxDepth === undefined ? {} : { maxDepth },
          signal: exec.signal,
          delivery: 'parent',
        })
      } catch (error) {
        ledger.settle(task, worker, parseReport('', false))
        ledger.drain()
        throw error
      }
      const notesPath = ledgerPath(parent.session, 'notes.md')
      started.result.then((result) => {
        const text = textOf(result.output)
        const report = parseReport(text, result.stopReason === 'completed')
        ledger.settle(task, worker, report)
        if (config.cutoffNotes && report.verdict === 'partial' && notesPath !== undefined) {
          mkdirSync(dirname(notesPath), { recursive: true })
          const heading = (task.split('\n')[0] ?? '').slice(0, 120)
          appendFileSync(notesPath, `\n## Cut-off report: ${heading}\n${tail(text.trim(), Math.floor(config.ledger.notesMaxChars / 4))}\n`)
        }
      }, (error: unknown) => {
        ctx.logger.warn(`claude-mode: subagent ${started.name} ended without a result: ${String(error)}`)
        ledger.settle(task, worker, parseReport('', false))
      })
      return { kind: 'activation' as const, name: started.name, subagent_type: type }
    },
  })))
}

function notice(text: string, summary: string): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'claude-mode', form: 'notice', summary },
  })
}

/** The header line of a first agent message, or '' when it has none. */
function renderedHeader(text: string): string {
  const header = parseTypeHeader(text)
  if (header === undefined) return ''
  return text.replace(/^Agent [^\s]+ sent a message:\s*/, '').split('\n')[0] ?? ''
}
