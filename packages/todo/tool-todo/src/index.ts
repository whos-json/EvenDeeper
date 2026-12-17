/**
 * Model-facing whole-list replacement. Each call appends a `todo/write` snapshot to the calling
 * agent's session; replay is last-write-wins, and UIs render from session events. A non-agent
 * caller has no owning list and is rejected. Named exports preserve loader injection metadata.
 * @module @deepseek-ai/dsh-tool-todo
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import type { ZodType } from 'zod'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'todo-reminder': { kind: 'todo-reminder' } & ContextFormed
  }
}

import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { TodoItem } from './types.ts'
// Type-only: resolves the required ctx.sessionProjections service declaration.
import type {} from '@deepseek-ai/dsh-session-projection'
import {
  DEFAULT_MAX_REMINDER_CHARS,
  DEFAULT_REMINDER_INTERVAL_STEPS,
  installTodoReminder,
  MIN_REMINDER_CHARS,
  TODO_WRITE_TOOL_NAME,
  todoItemSchema,
} from './reminder.ts'
import { installStopGate } from './stop-gate.ts'
import type { ResolvedStopGateConfig } from './stop-gate.ts'
// The `todos` projection-key declaration lives in src/types.ts (its one home);
// this re-export projects the type face onto the package root AND keeps the
// module edge in the emitted index.d.ts, so aggregate programs consuming the
// declarations still receive the SessionProjectionMap merge.
export type * from './types.ts'
export { EMPTY_LIST_REMINDER, MULTI_DELIVERABLE_REMINDER, looksMultiDeliverable } from './reminder.ts'

export const name = 'tool-todo'
export const inject = ['tools', 'sessionProjections']

/** The valid {@link TodoItem} statuses, as a runtime set for input narrowing. */
const STATUSES = ['pending', 'in_progress', 'completed'] as const

/** Advisory stale-list reminder configuration. */
export interface ReminderConfig {
  /** Whether to inject stale-list update reminders on accepted steps; defaults to false. */
  enabled?: boolean
  /** Completed model steps (`assistant/message` events) between reminders; defaults to 64. */
  intervalSteps?: number
  /** Maximum characters in one complete model-visible reminder; defaults to 16384. */
  maxReminderChars?: number
  /**
   * Completed model steps without an unfinished list before a nudge to start one for multi-step work;
   * 0, the default, disables the nudge. Each later nudge in the same turn waits twice as long as the previous one.
   */
  emptyListIntervalSteps?: number
  /** Maximum nudges per turn while no unfinished list exists, including the prompt nudge; defaults to 2. */
  emptyListMaxPerTurn?: number
  /**
   * Whether a step whose entering user message looks multi-deliverable (three or more list items or file names, or
   * two or more sequencing words such as "then") gets a nudge to start a list before the model acts; defaults to false.
   */
  promptNudge?: boolean
}

/**
 * Pre-stop verification gate configuration. When a model-direct turn tries to end, an edit request with no
 * successful file change, an edited file that fails a cheap parse, a reported write whose file is empty on disk,
 * or a failed project check command with no later command steers one continuation reminder naming every finding;
 * after `maxRetries` reminders the stop is allowed.
 */
export interface StopGateConfig {
  /** Whether the gate runs; defaults to false. */
  enabled?: boolean
  /**
   * Whether edited files are parsed: `.json` with `JSON.parse`, and, when the `subprocess` service is mounted,
   * `.js`/`.mjs`/`.cjs` with `node --check` and `.py` with `python -m py_compile` if the interpreter is on PATH.
   * Defaults to true.
   */
  parse?: boolean
  /**
   * Whether a stop is held when the latest test, build, or type-check shell command (npm/pnpm/yarn test or build,
   * pytest, node --test, tsc, cargo test, go test, make test, and similar) exited non-zero and no shell command
   * ran after it; defaults to true.
   */
  checks?: boolean
  /**
   * Whether each file the turn changed through a successful write is checked on disk before the stop and
   * flagged when it is empty or missing although the write reported content; defaults to false.
   */
  checkArtifacts?: boolean
  /**
   * Whether the first stop of a substantial change turn (two or more files changed, or a request of
   * 300+ characters) asks once for a requirements re-check against the request and any
   * spec it names; defaults to false.
   */
  review?: boolean
  /** Gate reminders per turn before the stop is allowed; defaults to 1. */
  maxRetries?: number
  /** Milliseconds one parse child may run before it is skipped; defaults to 5000. */
  parseTimeoutMs?: number
}

/** Model-facing todo tool configuration. */
export interface Config {
  /**
   * Required deployment choice for whether several todos may be `in_progress` at once. True suits
   * agents that run work concurrently — subagents, background commands, workflow fan-out — and the
   * description then instructs the model to mark every actively worked task. False restores the
   * single-active discipline: the description asks for exactly one, and a call marking more is
   * rejected.
   */
  allowParallelInProgress: boolean
  /**
   * When true, an attempted stop with unfinished todos written during the turn injects a reminder and continues the same turn; a stall
   * (no decrease in open items) asks for a blocker report on the fourth attempt and allows the stop on the fifth.
   * Defaults to false.
   */
  continueUntilDone?: boolean
  /** Optional stale-list update reminder policy; disabled by default until opted in. */
  reminder?: ReminderConfig
  /** Optional pre-stop verification gate; disabled by default. */
  stopGate?: StopGateConfig
}

/** Schemastery configuration for the todo tool consumer. */
export const Config: z<Config> = z.object({
  allowParallelInProgress: z.boolean().required(),
  continueUntilDone: z.boolean(),
  reminder: z.object({
    enabled: z.boolean().default(false),
    intervalSteps: z.number()
      .step(1)
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .default(DEFAULT_REMINDER_INTERVAL_STEPS),
    maxReminderChars: z.number()
      .step(1)
      .min(MIN_REMINDER_CHARS)
      .max(Number.MAX_SAFE_INTEGER)
      .default(DEFAULT_MAX_REMINDER_CHARS),
    emptyListIntervalSteps: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(0),
    emptyListMaxPerTurn: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(2),
    promptNudge: z.boolean().default(false),
  }).default({}),
  stopGate: z.object({
    enabled: z.boolean().default(false),
    parse: z.boolean().default(true),
    checks: z.boolean().default(true),
    checkArtifacts: z.boolean().default(false),
    review: z.boolean().default(false),
    maxRetries: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(1),
    parseTimeoutMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(5_000),
  }).default({}),
})

const DESCRIPTION_HEAD =
  'Record and update a task list to plan multi-step work and show progress; skip it for trivial '
  + 'single-step tasks. Use it proactively when a task needs three or more distinct steps or the user lists several things to do. Add one todo per concrete step before you start. '

const DESCRIPTION_PARALLEL =
  'While work remains, keep the todos being worked on `in_progress`, several only when work runs in parallel. '

const DESCRIPTION_SINGLE =
  'While work remains, keep exactly one todo `in_progress`. '

const DESCRIPTION_TAIL = 'Mark each todo `completed` as soon as it is done.'

/**
 * The model-facing description for one activation. The active-status clause is the only part that
 * varies, because it is the only instruction the parallel policy changes.
 * @param allowParallel - whether several todos may be `in_progress` at once.
 * @returns the composed tool description.
 */
function describe(allowParallel: boolean): string {
  return DESCRIPTION_HEAD
    + (allowParallel ? DESCRIPTION_PARALLEL : DESCRIPTION_SINGLE)
    + DESCRIPTION_TAIL
}

/**
 * Validate the value constraints the ParameterSchemaSpec can't express and build the canonical {@link
 * TodoItem}[]: trimmed non-empty unique content, a trimmed `activeForm` kept only when non-empty, and at most one `in_progress` item unless the
 * deployment allows parallel work. The registry has already enforced the status enum and rejected
 * unknown item keys (`additionalProperties: false` — the logged snapshot must equal what the model
 * believes it wrote, so a nested/extended item shape fails loud at the schema boundary instead of
 * silently flattening); the cast below records that guarantee.
 * @param raw - the model-supplied list, already schema-checked.
 * @param allowParallel - whether several items may be `in_progress` at once.
 * @returns the canonical list.
 */
function toTodoList(raw: { content: string; status: string; activeForm?: string }[], allowParallel: boolean): TodoItem[] {
  const todos: TodoItem[] = []
  const seen = new Set<string>()
  let active = 0
  for (const [index, item] of raw.entries()) {
    const content = item.content.trim()
    if (content.length === 0) {
      throw new ToolArgsError([`todos[${index}].content must be a non-empty string`])
    }
    if (seen.has(content)) {
      throw new ToolArgsError([`todos[${index}].content duplicates ${JSON.stringify(content)}`])
    }
    seen.add(content)
    if (item.status === 'in_progress') active++
    const activeForm = item.activeForm?.trim()
    todos.push({ content, status: item.status as TodoItem['status'], ...activeForm ? { activeForm } : {} })
  }
  if (!allowParallel && active > 1) {
    throw new ToolArgsError([`at most one task may be in_progress (got ${active})`])
  }
  return todos
}

/** Wire payload schema of the `todos` projection (whole list or pre-first-write null). */
const todosProjectionSchema: ZodType<TodoItem[] | null> = zod.union([
  zod.array(todoItemSchema),
  zod.null(),
])

/**
 * Register the `todo_write` tool on `ctx.tools` and the `todos` unit on
 * `ctx.sessionProjections`.
 * @param ctx - registrant context carrying the tool and session-projection registries.
 * @param config - deployment's explicit todo policy.
 * @returns when the plugin is ready.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const allowParallel = config.allowParallelInProgress
  // Standing-plan fold: latest whole todo/write list. The next turn/start clears a finished list (turn/end keeps
  // it visible) and carries a list with unfinished items over, as Claude Code's TodoWrite state persists; null
  // before the first write or after a finished list's turn ends; every other event returns the same state reference.
  const checklist = await ctx.sessionProjections.register<'todos', TodoItem[] | null>({
    key: 'todos',
    stateSchema: todosProjectionSchema,
    init: () => null,
    apply: (state, event) => {
      if (event.type === 'todo/write') return event.data.todos
      if (event.type === 'turn/start') return state?.some(item => item.status !== 'completed') === true ? state : null
      return state
    },
    wire: { viewSchema: todosProjectionSchema, view: state => state, summary: false },
    stateVersion: 3,
  })
  if (config.continueUntilDone) {
    // A stop attempt is distinct from an ordinary tool step. Only interrupt
    // the former, and never enqueue another turn after cancellation.
    const attempts = new WeakMap<object, { turn: number; remaining: number; stalls: number }>()
    // A list carried over from an earlier turn only holds this turn open once the agent writes it again, so a new
    // unrelated request is not steered back to old work.
    const writtenThisTurn = await ctx.sessionProjections.register({
      key: 'todoWrittenThisTurn',
      stateVersion: 1,
      stateSchema: zod.boolean(),
      init: () => false,
      apply: (state, event) => event.type === 'todo/write' ? true : event.type === 'turn/start' ? false : state,
    })
    ctx.on('agent/turn-stopping', ({ agent, turn, signal }) => {
      if (signal.aborted || !ctx.tools.get(TODO_WRITE_TOOL_NAME, agent)) return
      if (!writtenThisTurn.stateOf(agent.session)) return
      const open = checklist.stateOf(agent.session)?.filter(item => item.status !== 'completed')
      if (!open?.length) return
      const last = attempts.get(agent)
      const stalls = last?.turn === turn && open.length >= last.remaining ? last.stalls + 1 : 0
      attempts.set(agent, { turn, remaining: open.length, stalls })
      const text = (stalls >= 3
        ? 'No further progress. Report the concrete blocker and unfinished tasks. Do not claim success.'
        : 'Continue the current request. Execute and verify the remaining work before stopping. Update todo_write with the full list. Respect cancellation, scope and approvals. Never clear an unresolved task to exit.')
        + '\nOpen tasks: ' + JSON.stringify(open.map(item => item.content)).slice(0, 8192)
      agent.steer(createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'todo-reminder', form: 'snapshot', sections: [{ name: 'todo-reminder', text }] },
      }))
    })
    ctx.on('agent/pre-step', ({ agent, turn }, next) => {
      const state = attempts.get(agent)
      if (state?.turn === turn && state.stalls >= 4) return Promise.resolve({ kind: 'reject' as const })
      return next()
    })
  }
  ctx.tools.register(defineTool({
    name: TODO_WRITE_TOOL_NAME,
    host: 'independent',
    description: describe(allowParallel),
    parameters: {
      todos: {
        type: 'array',
        required: true,
        description: 'The COMPLETE task list, replacing any previous list.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            content: { type: 'string', required: true, description: 'What the task is — a short imperative line.' },
            status: {
              type: 'string',
              required: true,
              enum: [...STATUSES],
              description: 'pending (not started) | in_progress (now) | completed (done).',
            },
            activeForm: { type: 'string', description: 'Optional present-continuous form shown while the task is in progress, e.g. "Running tests".' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          todos: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                content: { type: 'string', required: true },
                status: { type: 'string', required: true, enum: [...STATUSES] },
                activeForm: { type: 'string' },
              },
            },
          },
          counts: {
            type: 'object',
            additionalProperties: false,
            required: true,
            properties: {
              pending: { type: 'integer', required: true },
              inProgress: { type: 'integer', required: true },
              completed: { type: 'integer', required: true },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Updated todo list: ${value.counts.pending} pending, ${value.counts.inProgress} in progress, ${value.counts.completed} completed.`,
      }],
    },
    execute(args, exec) {
      const todos = toTodoList(args.todos, allowParallel)
      if (!exec.agent) {
        // The list is per-agent-session state; a non-agent caller (no owning
        // session) has nowhere to write it. Reject rather than silently no-op.
        throw new ToolContextUnavailableError('todo_write requires an owning agent session')
      }
      exec.agent.session.append('todo/write', { todos })
      const count = (status: TodoItem['status']): number => todos.filter(t => t.status === status).length
      return Promise.resolve({
        todos: todos.map(todo => ({ content: todo.content, status: todo.status, ...todo.activeForm === undefined ? {} : { activeForm: todo.activeForm } })),
        counts: {
          pending: count('pending'),
          inProgress: count('in_progress'),
          completed: count('completed'),
        },
      })
    },
    presentCall: args => ({ card: 'generic', title: 'Update todo list', kind: 'other', rawInput: args.todos }),
  }))

  const stopGate = config.stopGate as Required<StopGateConfig>
  if (stopGate.enabled) installStopGate(ctx, stopGate satisfies ResolvedStopGateConfig)

  const reminder = config.reminder as Required<ReminderConfig>
  if (reminder.enabled) {
    await installTodoReminder(ctx, reminder)
  }
}
