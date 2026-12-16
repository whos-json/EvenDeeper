---
description: "Advisory loop-hygiene guard that nudges the model out of identical tool-call loops, for users and maintainers choosing, configuring, or debugging the plugin."
kind: "package-reference"
---

# @deepseek-ai/dsh-repeat-tool-reminder

English | [中文](README.zh.md)

## Summary

This package helps a model escape loops in which it calls the same tool with identical arguments without making progress. At configured repeat counts, it asks the model to inspect the previous result and change approach or finish; by default it never blocks a call. Repeats are tracked per agent and cleared by a new user message. The `dsh` base bundle reminds at 3, 5, and 8 repeats. Opt-in settings also detect edit thrash and refuse tool calls for the rest of a turn when a loop outlives its reminder, refuse a verbatim retry of a command that just failed, hint after missing-artifact errors, and remind a turn that keeps exploring without changes.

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

Mount this plugin when the model should catch itself looping on identical tool calls. There is nothing to learn or wire: the `dsh` base bundle already runs it, and the defaults work for most sessions — tune the thresholds and tool scope below when you want the nudge sooner, later, or on fewer tools.

### When to choose it

Choose it when the model works autonomously for long stretches and a stuck loop is the failure you want to break with advice rather than force. Avoid it when identical repeats are legitimate and must run undisturbed — the guard only reminds, and a reminder is a small extra message after the repeated call — and when near-identical variants must be caught, because only exact repeats (same tool, same arguments regardless of property order) are detected.

### Setting the thresholds and scope

When you want to change when reminders fire or which tools they cover, mount the plugin with configuration:

```yaml
- name: '@deepseek-ai/dsh-repeat-tool-reminder'
  config:
    thresholds: [3, 5, 8]        # remind at 3, 5, and 8 consecutive repeats
    include: []                  # track every tool; list patterns to track only some
    exclude: [todo_write]        # never track these tools
    restartCountAfter: [wait_agent] # these calls restart the count without counting
    argumentsPreviewChars: 500   # cap on arguments shown in the detailed reminder
    thrash:
      enabled: false             # opt in to edit-thrash reminders
      revertRepeats: 2           # remind when a file returns to earlier content this often
      failureRepeats: 3          # remind after this many fixes end in the same failure
    escalate: false              # opt in to refusing tools after a loop outlives a reminder
    recovery:
      enabled: false             # opt in to refusing failed-command retries and missing-artifact hints
    stall:
      enabled: false             # opt in to the stall reminder
      steps: 8                   # idle model steps before it
```

| Field | Default | Meaning |
|---|---|---|
| `thresholds` | `[3, 5, 8]` | Repeat counts that trigger a reminder |
| `include` | `[]` | Only these tools are tracked; empty means every tool |
| `exclude` | `[]` | These tools are never tracked; calls to them neither count nor reset |
| `restartCountAfter` | `[]` | Successful calls to these tools end the count without counting, while failed calls count as usual; the `dsh` base bundle lists `wait_agent`, `job_output`, and `ask_user_question`, so waiting for a subagent, a background job, or a user answer draws no reminder |
| `argumentsPreviewChars` | `500` | How many characters of the repeated arguments the detailed reminder shows |
| `thrash.enabled` | `false` | Whether edit-thrash findings produce reminders |
| `thrash.revertRepeats` | `2` | Times one file must return to an earlier content state before a reminder |
| `thrash.failureRepeats` | `3` | Consecutive edit attempts that must each end in the same failure before a reminder |
| `escalate` | `false` | Whether a detection after a reminder in the same turn refuses further tool calls |
| `recovery.enabled` | `false` | Whether a verbatim retry of a command that just failed is refused and missing-artifact errors get a hint |
| `stall.enabled` | `false` | Whether a turn that keeps exploring without changes gets one reminder to implement |
| `stall.steps` | `8` | Consecutive model steps without a file change or a new command before the stall reminder |

Invalid configuration fails at startup with a clear error — an empty `thresholds` list, a repeat count below 2, a duplicate, or a `thrash` count or `stall.steps` below 1 — never a silent change of behavior. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-repeat-tool-reminder) documents every accepted value.

### What you get

With the defaults, a model that repeats the same call with identical arguments receives a short reminder on the third repeat — to analyze the previous result before calling again — and detailed reminders on the fifth and eighth, naming the tool and the repeated arguments so it can decide whether to change approach, gather more evidence, or finish. Only model-direct calls count, including `run_code`; calls inside a PTC program neither increment nor reset the count. A new user message clears the count, so a fresh instruction is never treated as a loop. The `dsh` base bundle also lists `wait_agent`, `job_output`, and `ask_user_question` in `restartCountAfter`, so waiting repeatedly for a subagent, a background job, or a user answer draws no reminder, and lists `todo_write`, `team_task_update`, and `update_goal` in `exclude`, so these updates between repeated calls do not hide a loop. Reminders appear in the conversation after the repeated call's result, attributed to the plugin, so the model reads them like any other message.

### Edit thrash and escalation

With `thrash.enabled`, the guard also watches results of tools whose value carries `path` and `after` text, which are `edit` and `write`. A reminder fires when one file returns to content it already had `revertRepeats` times, or when the same command fails with the same normalized error lines after `failureRepeats` consecutive edit attempts. A failure is a failed tool result or a command result with a non-zero `exitCode`, such as `bash`; reruns without an edit do not count, and a passing run of the command ends its streak. The reminder tells the model to stop editing, state a root-cause hypothesis, and read the error and code before editing again.

With `escalate`, the first repeat or thrash detection in a turn reminds as usual, and the next detection in that turn replaces its reminder with an instruction to stop calling tools and report to the user that it is stuck, with what it tried, the persisting error, its hypothesis, and what it needs. From then until the turn ends, model-direct tool calls fail with `TOOL_LOOP_STUCK`. If the model still calls a tool after that instruction, the turn ends as blocked before another model request. The next turn starts with tools available.

### Recovery rules and the stall reminder

With `recovery.enabled`, a model-direct call whose `command` argument, whitespace-normalized, repeats the latest command after it exited non-zero fails with `TOOL_REPEAT_FAILED` and the reason "this exact command just failed and nothing changed; change something first". A successful file change, or a different command that exits 0, allows the retry. A failed call or non-zero command whose output names a missing file, module, package, or command (`ENOENT`, `Cannot find module`, `No module named`, `command not found`, and similar) gets a one-line hint after its result to address that artifact first or check the dependency, once per distinct error line.

With `stall.enabled`, a model step counts as idle unless it changed a file or ran a command not seen since the last user message. After `stall.steps` idle steps in a row, the model gets one reminder per user message: "you've explored for N steps without changing anything; switch to implementing and testing, or report a concrete blocker". The reminder fires only while the latest `todo_write` result reports open items or the agent already attempted an edit, so a question-only turn never gets it. Both options are off by default.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains how the guard detects repeats and delivers reminders, and points at the code that realizes it; the observable behavior is fully covered in [Use this package](#use-this-package).

### Design philosophy

The guard is built on four commitments:

- **Advisory, not veto.** The guard enriches post-execute decisions with model context; it never blocks or rewrites a call, so `PostToolDecision` blocking stays a later listener's job. The opt-in `escalate` and `recovery` modes refuse calls through `ctx.tools.guard()` registrations and ends a turn through an `agent/pre-step` reject, never through the post-execute decision.
- **Count in post-execute.** Detection runs on `tools/post-execute`, which also fires for denied calls; counting there lets one listener cover every attempt with no cross-event state.
- **Exact-match canonicalization.** Arguments reach the guard as the loop's `JSON.parse` output (or its raw-string fallback), so JSON's value domain is the whole input domain and a deep key-sort plus `JSON.stringify` is a complete, deterministic identity — no bigint, cycle, or `undefined` handling exists because no input path can produce them.
- **Fail loud at load.** `thresholds` and `argumentsPreviewChars` validate in `apply` and throw, never falling back to defaults.

### Detection: the repeat chain

Each agent's chain is keyed by `(tool name, canonical arguments)` — two calls with the same tool and canonically identical arguments (property order ignored) count as consecutive, and a different tracked call resets the count to 1. The chain lives in a `WeakMap<Agent, Chain>`.

- **`restartCountAfter` calls end the chain.** A successful call matching `restartCountAfter` deletes the agent's chain before `include`/`exclude` apply and never counts, so `list_agents → wait_agent → list_agents` starts a new count after each wait. A failed or denied call goes through the normal chain, so hammering an unknown job id still draws reminders.
- **Untracked calls are transparent to the chain.** A call excluded by `include`/`exclude` neither increments nor resets the counter, so `grep X → todo_write → grep X` still counts as two consecutive `grep X` when `todo_write` is excluded — bookkeeping tools interleaved into a loop do not launder it.
- **Denied calls count.** Detection sits on `tools/post-execute`, which also runs for calls a `tools/pre-execute` listener denied; a model hammering a denied call is exactly the loop worth breaking.
- **Nested calls and calls without an agent are ignored.** Calls with `exec.parent` neither increment nor reset the chain; calls without an agent have no model to remind or live agent object to key on.
- **Per-agent keying, reset on user prompts.** One agent's repetition never trips another's reminder; a user prompt (`agent/pre-step`) deletes the submitting agent's chain, and object lifetime bounds the weak entry without a disposal listener.
- **In-memory only.** A session resumed from persistence starts with a fresh chain — the guard is a heuristic nudge, not a logged invariant, so reminders after a resume are the accepted cost.

### Reminder delivery

Reminders ride the post-execute decision's `additionalContexts` (source `{kind: 'repeat-tool-reminder', form: 'notice', summary: '<tool> × <count>'}`), never a `content` replacement: the `tool/result` event stays the tool's own output for audit. The loop buffers the context and appends it as an injected `user/message` after the step's tool results, which the session renders as a plain synthetic user message — model-visible, source-attributed, and reconstructable from the session log with no new session event. The guard always delegates via `next()` and prepends its reminder to the downstream decision's context array, so both decision variants (a blocked call included) still get the nudge while every entry retains its own source and metadata and a downstream block keeps its feedback and structured error identity.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config` schema, fail-loud validation, chain listeners, escalation guard |
| [`src/thrash.ts`](src/thrash.ts) | Per-agent file-revert and same-failure detection |
| [`src/progress.ts`](src/progress.ts) | Per-agent failed-command, missing-artifact, and stall state |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough. They move from the tools waterfall to exhaustive configuration and the guard group map.

- [Tools subsystem reference](../../../docs/subsystems/tools.md) — the `tools/execute` waterfall, `additionalContexts`, and decision shapes this guard consumes.
- [Generated configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-repeat-tool-reminder) — every accepted config field and its source declaration.
- [guard group map](../README.md) — the sibling guard packages and the loop-hygiene family.

-----

<a id="model-experience"></a>
## Model Experience

### First-threshold context message

#### What the model sees

At the first configured consecutive-repeat threshold, that agent receives the reminder below. No tool schema or normal-call text is added.

##### First-threshold reminder

```markdown
You are repeating the exact same tool call with identical arguments. Carefully analyze the previous result before calling again: if the task is not complete, try a different approach or different arguments instead of repeating the call.
```

#### Token effect

Zero tokens before the threshold. The reminder is retained history for that agent.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Later-threshold context message

#### What the model sees

A later threshold receives the detailed reminder template below. A capped argument preview ends exactly `… (+<omitted> more chars)`.

##### Later-threshold reminder

```markdown
Repeated tool call detected:
- tool: <toolName>
- consecutive_calls: <count>
- arguments: <canonicalArguments>
The repeated calls are not making progress. Do not call this tool with these exact arguments again. Inspect the latest result and choose a different action, different arguments, or finish the task if enough evidence has been gathered.
```

#### Token effect

Each reminder is retained history; `argumentsPreviewChars` bounds its data-dependent argument text, while agents keep independent counters.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Thrash reminder and stuck instruction

#### What the model sees

With `thrash.enabled`, a thrash finding adds one of these first lines, followed by the shared guidance. With `escalate`, a detection after a reminder in the same turn adds the stuck instruction instead.

##### Revert reminder

```markdown
Edit loop detected: <path> has returned to an earlier content state <count> times. Stop editing. State your root-cause hypothesis, then do a read-only diagnostic pass: read the complete error output and inspect the code involved before you edit again. Repeating the same change will not produce a different result.
```

##### Failure reminder

```markdown
Fix loop detected: <count> consecutive edit attempts ended with the same failure from <toolName>:
<normalized error lines>
Stop editing. State your root-cause hypothesis, then do a read-only diagnostic pass: read the complete error output and inspect the code involved before you edit again. Repeating the same change will not produce a different result.
```

##### Stuck instruction

```markdown
You are still looping after a loop reminder, so further tool calls in this turn are refused. Do not call any tool. Reply to the user now with an honest status: say that you are stuck, what you tried, the error or behavior that persists, your root-cause hypothesis, and what information or decision you need to continue.
```

#### Token effect

Zero tokens while the options are off or nothing is detected. The normalized error lines are capped at 400 characters.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

### Recovery hint and stall reminder

#### What the model sees

With `recovery.enabled`, a missing-artifact error adds the hint after the tool result; a refused retry carries its reason as the tool error. With `stall.enabled`, the stall reminder arrives before the next model request.

##### Missing-artifact hint

```markdown
Hint: this error names a missing file, module, or command. Address that artifact first (create it, fix the path, or install the dependency), or check that the dependency exists before retrying.
```

##### Stall reminder

```markdown
You've explored for <steps> steps without changing anything; switch to implementing and testing, or report a concrete blocker.
```

#### Token effect

Zero tokens while the options are off or nothing is detected; each message is one or two sentences.

#### KV Cache effect

Append-only; newly visible content follows the reusable request prefix and does not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define when the guard is a poor fit. They are current package constraints, not a task backlog.

- **Exact-match detection only** — canonicalization is a deep key-sort, so near-identical variants (a tweaked path, extra whitespace inside a value) evade the chain; fuzzy matching is rejected pending evidence of need.
- **Compaction does not reset chains** — a chain spanning a compaction checkpoint keeps counting.
- **Escalation is opt-in and turn-scoped** — without `escalate` the guard only advises; with it, refusal lasts until the turn ends, and the stuck report is written by the model, so a model that calls a tool instead gets a blocked turn with no final message.
- **Thrash detection covers `path`/`after` values only** — `apply_patch` and `str_replace_editor` results carry no file content, so their reverts are not seen, and failure signatures are line heuristics that can merge or split distinct failures.
- **No subagent chain-sharing** — chains stay isolated per agent; a parent and its subagent repeating the same call never combine.
- **Legitimate idempotent polling still draws nudges** past the thresholds unless its tool is listed in `restartCountAfter` — the pressure valves are the `thresholds`/`exclude`/`restartCountAfter` config.
- **`restartCountAfter` matches tool names only** — listing `job_output` also stops reminders for repeated non-blocking reads (`wait` unset), which the jobs prompt already discourages.
- **Past the highest threshold a chain goes silent** — reminders fire only at exact configured counts, never beyond them.
- **Recovery and stall rules are heuristics** — a command's identity is its tool and whitespace-normalized `command` text, so a retry from another working directory is refused too; any successful different command, including a read-only one, re-allows the retry; and the stall count treats every command not seen since the last user message as progress.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and directions that are not decided. It is explicitly non-authoritative — shipped behavior, limits, and accepted rationale live in the sections above, the package code, and the linked Agent Notes.

The [repeat-tool-guard feature note](../../../.agents/notes/archived/feature/2026-07-08-repeat-tool-guard.md) records the original design and alternatives under the former package name; the [naming ledger](../../../.agents/notes/archived/architecture/2026-08-11-repository-naming-contract-and-rename-ledger.md) records the rename to `repeat-tool-reminder` and its reason.

</details>
