---
description: "The model-facing todo_write tool over the DeepSeek Harness session log: whole-list replacement, per-session ownership, the todos projection, opt-in continuation at stop attempts, and opt-in list reminders, for users and maintainers choosing, configuring, or debugging the tool."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-todo

English | [中文](README.zh.md)

## Summary

`dsh-tool-todo` gives the agent a structured task list to plan with: break multi-step work into concrete tasks, mark active work, and check items off as they finish. The list survives across turns and reopened sessions. One flag controls parallel `in_progress` items, an opt-in `continueUntilDone` flag keeps the turn going while todos are open, and an opt-in `reminder` policy (disabled by default) injects a bounded excerpt of the current list after unchanged assistant steps and, when configured, nudges toward a first list. An opt-in `stopGate` holds one stop per turn when the turn left no change, an unparsable edited file, an empty written artifact, or a failed project check. Each update replaces the whole list, and only the owning agent session can change it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Use this package when you want the agent to maintain a visible task list while it works: plan multi-step work, show what is active, and record completion. Mounting it with the parallelism flag is the only required setup; opt into `reminder.enabled: true` when long-running agents should receive periodic reconciliation nudges.

### When to choose it

Choose it when one agent session should own the task list and whole-list updates are fine — the common shape for planning tools. Avoid it when several agents must share one list or when you need per-item edits: the list belongs to one agent and every update replaces the whole list. It needs an agent session to exist at all; automation-only surfaces that never run an agent cannot use it.

### Minimal configuration

`allowParallelInProgress` is required with no default: a composition that omits it fails at load, and a non-boolean value is rejected. Set `true` for agents that may run work concurrently (subagents, background commands, workflow fan-out) and `false` for the single-active discipline.

`reminder` is optional and defaults to disabled (`enabled: false`), so compositions such as `dsh-base` keep reminders off until opted in. When `reminder.enabled` is `true`, `intervalSteps` sets how many completed `assistant/message` records must follow the latest Todo write or delivered reminder before injecting a nudge (default `64`), and `maxReminderChars` caps the complete model-visible reminder by JavaScript string length (default `16384`). The Loader rejects non-integer intervals, intervals below one, and character caps too small to preserve the fixed guidance and truncation notice.

`continueUntilDone` is optional and defaults to false; see [Continuation at stop attempts](#continuation-at-stop-attempts). Three further `reminder` fields apply only while no unfinished list exists: `emptyListIntervalSteps` (default `0`, off) sets how many assistant messages without an unfinished list precede the empty-list reminder, `emptyListMaxPerTurn` (default `2`, at least `1`) caps reminders per turn while no unfinished list exists, and `promptNudge` (default `false`) adds the multi-deliverable reminder before the first model call of a request that lists several deliverables. The EvenDeeper Standard, PTC and Claude presets set `continueUntilDone: true`, `reminder.enabled: true`, `emptyListIntervalSteps: 2` and `promptNudge: true`; the Claude preset also sets `reminder.intervalSteps: 10`, close to Claude Code's reminder cadence.

```yaml
- name: '@deepseek-ai/dsh-tool-todo'
  config:
    allowParallelInProgress: true
    continueUntilDone: true
    reminder:
      enabled: true
      intervalSteps: 64
      maxReminderChars: 16384
      emptyListIntervalSteps: 2
      emptyListMaxPerTurn: 2
      promptNudge: true
    stopGate:
      enabled: false
      parse: true
      checks: true
      checkArtifacts: false
      maxRetries: 1
      parseTimeoutMs: 5000
```

| Field | Default | Meaning |
|---|---|---|
| `allowParallelInProgress` | required | Whether several todos may be `in_progress` at once; also selects the active-status clause of the model description |
| `reminder.enabled` | `false` | Whether to inject stale-list update reminders on accepted model steps |
| `reminder.intervalSteps` | `64` | Assistant messages between a Todo write or delivered reminder and the next reminder |
| `reminder.maxReminderChars` | `16384` | Character cap for one complete model-visible reminder |
| `continueUntilDone` | `false` | Continue the same turn when the agent tries to stop with open todos |
| `reminder.emptyListIntervalSteps` | `0` | Assistant messages without an unfinished list before the empty-list reminder; `0` disables it |
| `reminder.emptyListMaxPerTurn` | `2` | Reminders per turn while no unfinished list exists, counting the multi-deliverable reminder |
| `reminder.promptNudge` | `false` | Inject the multi-deliverable reminder on a step whose entering user text lists several deliverables |
| `stopGate.enabled` | `false` | Hold one stop attempt per turn when the turn left no change, an unparsable edited file, an empty written artifact, or a failed check |
| `stopGate.parse` | `true` | Parse edited `.json`, `.js`/`.mjs`/`.cjs`, and `.py` files before a stop |
| `stopGate.checks` | `true` | Hold a stop whose latest test, build, or type-check command failed with nothing run after it |
| `stopGate.checkArtifacts` | `false` | Flag a reported write whose file is empty or missing on disk before the stop |
| `stopGate.maxRetries` | `1` | Gate messages per turn before the stop is allowed |
| `stopGate.parseTimeoutMs` | `5000` | Milliseconds one parse child may run before it is skipped |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-todo) is the exhaustive source for the accepted field.

### What each call does

The agent sends the ENTIRE list on every update; the new list replaces the previous one, so there are no partial updates or per-item edits. Each item is a short task description plus a status of `pending`, `in_progress`, or `completed`. A successful update returns the new counts — `Updated todo list: <pending> pending, <inProgress> in progress, <completed> completed.` — and the UI shows the new plan. Updates fail visibly when a task description is empty or duplicated, when an item carries fields beyond the description and status, or — when parallel work is disabled — when more than one task is marked in progress.

### Single owner

The task list belongs to the one agent session that created it — subagents and other agents each keep their own list, and there is no way to share a list between agents. A call from outside an agent session is rejected, so the agent learns the update failed instead of silently writing nowhere. If you need a list shared across agents, this package does not provide it.

### Advisory reminder trigger and reset rules

When `reminder.enabled` is `true`, a reminder becomes due only when the latest `todo/write` contains at least one `pending` or `in_progress` item, at least `reminder.intervalSteps` later `assistant/message` records exist, and the current agent's tool view still exposes `todo_write`. The plugin evaluates those conditions after downstream `agent/pre-step` listeners accept the step; rejection or cancellation adds nothing.

Every `todo/write` resets the count. A replacement containing only `completed` items, or an empty replacement, also disarms reminders until a later unfinished list is written. A delivered reminder resets the count again, so an unchanged list can produce another reminder only after a full interval.

### Empty-list reminder and prompt nudge

While no unfinished list exists, and `reminder.enabled` is `true`, two nudges can fire on an accepted step, together at most `emptyListMaxPerTurn` times per turn. With `promptNudge: true`, a step whose entering user message looks multi-deliverable receives the multi-deliverable reminder, so it reaches the model before its first call. A request looks multi-deliverable when it has three or more list lines (`1.`, `1)`, `-`, `*`, `•`), three or more distinct file-like names with an extension of two to five characters, or two or more of the sequencing words "then", "after that", "afterwards" and "finally". Otherwise, with `emptyListIntervalSteps` above `0`, the empty-list reminder fires after that many assistant messages without an unfinished list; each later one in the same turn waits twice as long as the previous one (2, 4, 8 … with the preset value). The per-turn count resets at `turn/start`. Both nudges are advisory: the model may still skip the list.

<a id="continuation-at-stop-attempts"></a>
### Continuation at stop attempts

With `continueUntilDone: true`, an `agent/turn-stopping` event for an agent that still sees `todo_write`, has open items and wrote its list during this turn steers a continuation message into the same turn. A list carried over from an earlier turn holds the turn open only after the agent writes it again, so an unrelated new request is not steered back to old work. A stop attempt that does not reduce the open count is a stall. The fourth consecutive stall asks for a blocker report instead; on the fifth the plugin rejects the next pre-step so the turn ends. Cancellation adds nothing. Continuation cannot catch work the model never listed or marked complete too early.

The session log is the scheduling authority. When reminders are enabled, the plugin registers a host-only `todoReminder` unit on `ctx.sessionProjections` that folds `todo/write`, its own `todo-reminder` snapshot messages, and `assistant/message` records without adding a wire view. A reopened Session, a compacted conversation, and a checkpoint-restored Session therefore preserve both the current writer-authored list and reminder cadence without a second authoritative Todo copy or a new session event. The client-facing `todos` projection clears at the next `turn/start`, and reminders deliberately do not read it because an unfinished writer-authored list can still need reconciliation in a later turn.

<a id="stop-gate"></a>
### Stop gate

With `stopGate.enabled: true`, an `agent/turn-stopping` event for a model-direct turn checks that turn's own tool results and steers one continuation message naming every finding:

- **No change** — the turn's user message asks for a change (an edit verb such as fix, add, or implement, not phrased as a question) and no file-tool result changed a file. A change made only through a shell command is not seen.
- **Parse failure** — with `parse`, each file the turn changed through `write`, `edit`, or `apply_patch` and that still exists is parsed: `.json` with `JSON.parse`; when the `subprocess` service is mounted, `.js`, `.mjs`, and `.cjs` with `node --check` and `.py` with `python -m py_compile` if `python3` or `python` is on PATH. Each child runs at most `parseTimeoutMs`; a timeout, a missing interpreter, or output without a `SyntaxError`, `IndentationError`, or `TabError` line is not a finding.
- **Empty artifact** — with `checkArtifacts`, each file the turn changed through `write`, `edit`, or `apply_patch` is checked on disk before the stop: a write that reported content but left a 0-byte file, or no file at all, is a finding.
- **Failed check** — with `checks`, the latest shell command of the turn that looks like a test, build, or type check (npm, pnpm, yarn, or bun test or build, pytest, `node --test`, tsc, vitest, jest, cargo test, go test, make test, and similar) exited non-zero and no other shell command ran after it.

After `maxRetries` gate messages in one turn the stop is allowed. Cancellation adds nothing. The gate is off by default.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the tool and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The tool is built on four commitments:

- **Whole-list replace, log-backed state.** The model resends the entire list; the `todo/write` snapshot lives on the event-sourced session log, so durability, replay, and resume reconstruction come from the log rather than a service.
- **Single owner.** The list belongs to the calling agent session; there is no shared or swarm scope, and non-agent callers are rejected.
- **Deployment policy, not a coded rule.** `allowParallelInProgress` is a required composition choice because the tool cannot observe runtime concurrency; `reminder` is opt-in policy kept inside the owning package.
- **Validation keeps the logged snapshot honest.** Schema-level rejection of unknown keys and `execute`-level rejection of empty or duplicate content keep the durable snapshot equal to what the model believes it wrote.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config` schema, tool registration, `todos` projection unit, `MessageSourceMap` augmentation |
| [`src/stop-gate.ts`](src/stop-gate.ts) | Opt-in pre-stop verification gate: no-change, parse, empty-artifact, and failed-check findings |
| [`src/reminder.ts`](src/reminder.ts) | Host-only `todoReminder` projection registration, pre-step reminder trigger, and bounded excerpt rendering |
| [`src/types.ts`](src/types.ts) | The one home of the `todos` projection-key declaration and its payload types |
| [`src/client.ts`](src/client.ts) | Client-namespace re-export of the types outlet |

### Export shape

The plugin is a function/namespace plugin: it exports `name` / `inject` / `Config` / `apply` and no default export. A stray `export default` would make the Loader's `unwrapExports` collapse the module and drop `inject` (see [postmortem 0001](../../../docs/postmortem/0001-acp-default-export-drops-inject.md)).

### Session projection

When the composition mounts `ctx.sessionProjections` ([`@deepseek-ai/dsh-session-projection`](../../session/session-projection/README.md)), this package registers the `todos` unit on an injected child: the projection is the standing plan — the latest whole `todo/write` list, `null` before the first write. When the next turn starts, a list with unfinished items carries over, as Claude Code's TodoWrite list does, and a finished list is cleared; `turn/end` keeps the finished checklist visible. A host-only `todoWrittenThisTurn` unit records whether the current turn wrote the list, for continuation. The key merges into `SessionProjectionMap` here; carriers serve the value on the history tail page and the `session/projection` push frame. When `reminder.enabled` is `true`, [src/reminder.ts](src/reminder.ts) additionally registers the host-only `todoReminder` unit (without a wire view) to track unfinished Todo items and assistant messages since the last write or reminder.

### Call mechanics

Each call validates the submitted list against the schema, rejects incoherent input, and on success appends the full snapshot as a `todo/write` session event and returns the new counts; the current list is always the most recent `todo/write` in the log (last-write-wins on replay). When reminders are enabled and truncation is necessary, `renderReminder` keeps a contiguous excerpt centered on the transition from completed work to the first unfinished item, prioritizing that first unfinished item, its immediately preceding completed item, and subsequent work before using spare characters for older completed items; the reminder source declares `kind: 'todo-reminder'` and `form: 'snapshot'`, mirroring the model-visible text in one named section. See [src/index.ts](src/index.ts) and [src/reminder.ts](src/reminder.ts) for the exact steps.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the session subsystem to the group page and the generated catalogs.

- [Todo subsystem](../../../docs/subsystems/todo.md) — the `todo/write` event payload, ownership rules, and `TodoItem`.
- [todo group map](../README.md) — the sibling group page and its package table.
- [Generated tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-todo) — the `todo_write` schema the model receives.
- [Generated configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-todo) — every accepted config field and its source declaration.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`todo_write` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-todo): an object with one required `todos` array of `{ content, status, activeForm? }` items, where `activeForm` is the optional present-tense label Claude Code sends and `status` is `pending`, `in_progress`, or `completed`. The `todos` description states that each call replaces the whole list; the tool description's active-status clause follows `allowParallelInProgress`.

#### Token effect

Fixed schema cost on every request where the tool is visible; the description and schema are stable for a given configuration.

#### KV Cache effect

Prefix-stable while the definition and visibility are unchanged. Plugin lifecycle or scoped restrictions may invalidate reuse from this schema.

### Tool-call history and result

#### What the model sees

Each assistant tool call retains the entire replacement list in its arguments. Success returns exactly `Updated todo list: <pending> pending, <inProgress> in progress, <completed> completed.` Stable failures are `Error: invalid arguments: todos[<i>].content must be a non-empty string`, `Error: invalid arguments: todos[<i>].content duplicates "<content>"`, and — only where the deployment set `allowParallelInProgress: false` — `Error: invalid arguments: at most one task may be in_progress (got <n>)`, all `ToolArgsError` `INVALID_ARGS`, plus `Error: todo_write requires an owning agent session` as `ToolContextUnavailableError` `TOOL_CONTEXT_UNAVAILABLE`. The full `todo/write` session event is UI and replay state, not a second model message.

#### Token effect

Token growth scales with every full list the model submits, and those call arguments remain until compaction. The result itself is small and fixed-shape.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Stale-list reminder snapshot

#### What the model sees

Only when `reminder.enabled` is `true` and the interval expires, the next accepted request receives one retained user-role message. `<items>` contains complete lines from the latest Todo list, one originally numbered `[status]` line per item with JSON-quoted content. If the full message exceeds `reminder.maxReminderChars`, the excerpt centers on the last completed and first unfinished items and includes the exact marker `[todo items outside this excerpt omitted; rebuild or clear the list instead of guessing their contents]`.

##### Reminder template

```markdown
<system-reminder>
An open task list has remained unchanged while the work continued. Reconcile it with actual progress before proceeding when the list is still useful. Invoke `todo_write` with `todos` set to the entire replacement array: move finished work to `completed` as soon as it finishes, mark work currently underway `in_progress`, and leave later work `pending`. Rebuild the array when its items no longer match the task. If tracking adds no value, clear the recorded list with `todos: []`. Keep this maintenance note out of the response to the user.

Current todo list:
<items>
</system-reminder>
```

##### Empty-list reminder template

```markdown
<system-reminder>
No open task list is recorded for this work. If the task has three or more distinct steps or the user asked for several things, call `todo_write` now with one todo per step and keep it updated as you go. Skip it for questions and single small edits. Keep this maintenance note out of the response to the user.
</system-reminder>
```

##### Multi-deliverable reminder template

```markdown
<system-reminder>
This request lists several deliverables. Before your first other tool call, call `todo_write` with one todo per deliverable, then keep it updated as you go. Keep this maintenance note out of the response to the user.
</system-reminder>
```

#### Token effect

Zero tokens while `reminder.enabled` is `false` (default) or before a reminder is due. When enabled and due, each delivered reminder adds the fixed guidance plus a bounded excerpt of the current list centered on the first unfinished item to retained history until compaction shadows it; `reminder.intervalSteps` bounds frequency and `reminder.maxReminderChars` bounds each model-visible reminder.

#### KV Cache effect

Append-only; the reminder follows the reusable request prefix. A later reminder adds another suffix, while compaction may replace an older visible span.

### Continuation message

#### What the model sees

Only with `continueUntilDone: true`, a stop attempt with open items appends one steered user-role message to the same turn. The open-task JSON is cut at 8192 characters. After three stalls the first line is replaced by the blocker request.

##### Continuation template

```markdown
Continue the current request. Execute and verify the remaining work before stopping. Update todo_write with the full list. Respect cancellation, scope and approvals. Never clear an unresolved task to exit.
Open tasks: <JSON array of open item contents>
```

##### Blocker template

```markdown
No further progress. Report the concrete blocker and unfinished tasks. Do not claim success.
Open tasks: <JSON array of open item contents>
```

#### Token effect

One short message per stop attempt with open items; a stall run ends after at most five attempts.

#### KV Cache effect

Append-only; the message follows the reusable request prefix.

### Stop-gate message

#### What the model sees

Only with `stopGate.enabled: true`, a stop attempt with findings appends one steered user-role message (source `stop-gate`) to the same turn, at most `maxRetries` times per turn.

##### Stop-gate template

```markdown
Before stopping, verification found:
- <finding>
Fix this and verify, or, if it is intended or no file change was needed, say so plainly in your final reply.
```

#### Token effect

Zero tokens while the gate is off or finds nothing; one short message per held stop, with each quoted error line capped at 300 characters.

#### KV Cache effect

Append-only; the message follows the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the tool or its optional reminder is a poor fit. They are current package constraints, not a task backlog.

- **Single-owner scope only** — the list belongs to the one calling agent session; subagent, shared, and swarm scopes are a deliberate cut, and a non-agent caller is rejected.
- **The item shape is deliberately minimal** — `content` plus three-state `status`; whole-list replacement needs no stable id, priority, or active-form fields.
- **Whole-list replacement is the only operation** — no partial updates, no read-back tool, and no per-item edits; the model must resend the entire list each call.
- **Reminders are advisory and opt-in** — disabled by default (`reminder.enabled: false`); when enabled, stale-list reminders only suggest updates after an unfinished `todo/write` and `intervalSteps` assistant messages, the empty-list and multi-deliverable reminders only suggest a first list, and none of them blocks final answers or certifies completion; stale-list reminders may omit items outside the active excerpt boundary.
- **The stop gate reads tool results, not the workspace** — it sees file changes only from file-tool results; `checkArtifacts` confirms those same reported paths against disk and discovers no others; it recognizes check commands and edit requests lexically, and allows the stop after `maxRetries` messages whether or not the finding was fixed.
- **Multi-deliverable detection is lexical** — the list-line, file-name and sequencing-word counts miss prose requests and can fire on a pasted list that is not a set of tasks.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and directions that are not decided. It is explicitly non-authoritative — shipped behavior and limits live in the sections above and in the package code.

#### Future: cross-agent and shared lists

The single-owner scope is a deliberate cut, and cross-agent or shared lists remain a separate future design: they would need per-item log deltas and explicit scope selection, and would change the model-visible contract. No design exists yet.

</details>
