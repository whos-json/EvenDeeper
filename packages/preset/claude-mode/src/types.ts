/**
 * Built-in Claude mode agent types and the first-message header that tells a
 * child which type it runs as. The header is the durable record a child-side
 * guard reads, so it survives persistence and cold resume.
 * @module @deepseek-ai/dsh-claude-mode/types
 */

import { REPORT_FORMAT } from './report.ts'

/** Built-in agent type names. */
export type BuiltInAgentType = 'explore' | 'plan' | 'worker' | 'general'

/** Tool access of one agent type. */
export type AgentAccess =
  | { readonly kind: 'read-only' }
  | { readonly kind: 'all' }
  | { readonly kind: 'tools'; readonly tools: readonly string[] }

/** One built-in type's catalog entry and the instructions that end its persona. */
export interface BuiltInAgentSpec {
  readonly description: string
  readonly access: AgentAccess
  /** Whether project instruction files (AGENTS.md, EVENDEEPER.md and similar) are withheld from the child. */
  readonly omitProjectInstructions: boolean
  readonly instructions: string
}

/** The built-in agent types. */
export const BUILT_IN_AGENT_TYPES: Readonly<Record<BuiltInAgentType, BuiltInAgentSpec>> = {
  explore: {
    description: 'read-only search: find files, symbols and facts; returns concise findings with file:line',
    access: { kind: 'read-only' },
    omitProjectInstructions: true,
    instructions: 'You are an explore agent. You can read and search but cannot change files or state. '
      + 'Search broadly, read only the excerpts you need and stop when the question is answered. '
      + 'Report concise findings, each with a file_path:line_number reference. Do not paste whole files.',
  },
  plan: {
    description: 'read-only design: inspects the code and returns a numbered step plan with files, checks and risks',
    access: { kind: 'read-only' },
    omitProjectInstructions: false,
    instructions: 'You are a plan agent. You can read and search but cannot change files or state. '
      + 'Ground the plan in the actual code. Return a numbered list of small, independently verifiable steps; '
      + 'for each give the files to change and the check that proves it done. List risks and open questions under Open issues.',
  },
  worker: {
    description: 'executes exactly one ledger item with full tools and must run its checks',
    access: { kind: 'all' },
    omitProjectInstructions: false,
    instructions: 'You are a worker agent. Carry out exactly the one task in the task message and nothing else. '
      + 'Read files before editing them. Run the check named in the task (or the closest relevant test) and fix failures '
      + 'until it passes or you hit a concrete blocker. Do not mark anything done in any task list; the coordinator does that.',
  },
  general: {
    description: 'general-purpose: research or multi-step work that fits no other type',
    access: { kind: 'all' },
    omitProjectInstructions: false,
    instructions: 'You are a general-purpose agent. Complete the task in the task message fully, then stop.',
  },
}

/**
 * System-prompt persona shared by every built-in agent type, placed before the
 * type's instructions. It replaces the delegating agent's persona, so a child
 * never receives coordinator or routing rules written for the root agent.
 */
export const SUBAGENT_PERSONA = 'You are a subagent started by another agent to carry out one task. '
  + 'You cannot see that agent\'s conversation: the task message holds everything you are given. '
  + 'Do the task completely, without adding work nobody asked for and without leaving it half done. '
  + 'Use only the tools you have. Your final message is your report: the delegating agent reads it and passes on what matters, '
  + 'so make it concise and complete, give absolute file paths, and do not use emojis.'

/**
 * The system-prompt persona of a built-in type.
 * @param spec - the built-in type.
 * @returns the shared subagent persona followed by the type's instructions.
 */
export function builtInPersona(spec: BuiltInAgentSpec): string {
  return `${SUBAGENT_PERSONA}\n\n${spec.instructions}`
}

/** Agent type a child runs as, read from its first message. */
export interface AgentTypeHeader {
  readonly type: string
  readonly access: AgentAccess
  readonly omitProjectInstructions: boolean
}

const HEADER = /^\[agent type: ([a-z][a-z0-9-]{0,31}); access: (read-only|all|tools=([\w.,-]*)); project-instructions: (on|off)\]/

/**
 * Render the header line that opens a child's task.
 * @param header - the type and its tool access.
 * @returns one line, parsed back by {@link parseTypeHeader}.
 */
export function renderTypeHeader(header: AgentTypeHeader): string {
  const access = header.access.kind === 'tools' ? `tools=${header.access.tools.join(',')}` : header.access.kind
  return `[agent type: ${header.type}; access: ${access}; project-instructions: ${header.omitProjectInstructions ? 'off' : 'on'}]`
}

/**
 * Read the header from the start of a child's first message text.
 * @param text - message text; the header must start it, after an optional "Agent <name> sent a message: " prefix.
 * @returns the header, or undefined when the text has none.
 */
export function parseTypeHeader(text: string): AgentTypeHeader | undefined {
  const body = text.replace(/^Agent [^\s]+ sent a message:\s*/, '')
  const match = HEADER.exec(body)
  if (!match) return undefined
  const access: AgentAccess = match[2] === 'read-only'
    ? { kind: 'read-only' }
    : match[2] === 'all' ? { kind: 'all' } : { kind: 'tools', tools: (match[3] ?? '').split(',').filter(Boolean) }
  return { type: match[1] ?? '', access, omitProjectInstructions: match[4] === 'off' }
}

/**
 * Compose a child's complete first message. Type instructions are not part of
 * it: they belong to the child's system-prompt persona.
 * @param header - its type header.
 * @param task - the coordinator's brief.
 * @param context - optional curated context (ledger plan and notes) appended after the task.
 * @returns the message text.
 */
export function composeChildPrompt(header: AgentTypeHeader, task: string, context?: string): string {
  return [
    renderTypeHeader(header),
    REPORT_FORMAT,
    '',
    'Task:',
    task.trim(),
    ...context === undefined || context === '' ? [] : ['', context],
  ].join('\n')
}
