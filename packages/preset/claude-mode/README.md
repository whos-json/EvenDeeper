---
description: "The Claude mode orchestration row: per-turn routing, typed subagents, custom agent files and coordinator guardrails, for users and maintainers configuring or debugging the claude preset."
kind: "package-reference"
---

# @deepseek-ai/dsh-claude-mode

English | [中文](README.zh.md)

## Summary

`dsh-claude-mode` makes the `claude` agent preset behave like Claude Code's orchestration, tuned so small local models keep track of large tasks. Each user request is classified without a model call as a question (`answer`), a small change (`direct`) or a large task (`coordinate`), and a route notice tells the agent how to work. On the coordinate route the root agent is a lean coordinator: it plans with `todo_write` and hands each item to a disposable subagent through the `agent` tool, so exploration, analysis and execution happen in child contexts and only reports come back.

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

The `claude` preset mounts this row in its delegation group in place of the generic `subagent` spawn tool. Children start under the same preset, so the row also enforces each child's agent type.

### Configuration

```yaml
- id: claude-mode
  name: '@deepseek-ai/dsh-claude-mode'
  config:
    provider: spawn
    toolName: agent
    maxParallelWorkers: 3
    presetTypes:
      ptc: ptc
    claudeHome: !!js claudeUserHome()
    userAgentsDir: !!js dshHomePath('agents')
```

| Field | Default | Meaning |
|---|---|---|
| `provider` | `spawn` | `ctx.subagents` provider children start on |
| `toolName` | `agent` | Model-facing delegation tool name |
| `routeReminder` | `true` | Add the per-turn route notice to root agents |
| `enforceCoordination` | `true` | On a coordinate route, refuse the root agent's `write`, `edit`, `apply_patch` and `str_replace_editor` calls so changes go to workers |
| `largeTextChars` | `600` | Request length at which a change request counts as large |
| `maxParallelWorkers` | `3` | Workers (types that can change files) one parent runs at once |
| `maxRedelegations` | `1` | Extra delegations of one item after a partial report, before the coordinator must escalate |
| `presetTypes` | `{}` | Extra `subagent_type` values that start a child under another agent preset |
| `claudeHome` | none | Both bundled Claude presets read the Claude user agents directory first. Set `DSH_CLAUDE_USER_CONFIG=0` to omit it. |
| `userAgentsDir` | none | User agent directory, read before project directories |
| `projectAgentsDirs` | `.claude/agents`, `.evendeeper/agents` | Project agent directories, relative to the project root |
| `ledger` | off | Plan and notes files under `.evendeeper/run/<session id>/`, given to workers and capped at 4,000 and 8,000 characters |
| `noProgressGuard` | `false` | Refuse a task whose last two reports carried identical evidence |
| `roundBudget` | `0` | Delegations per root Session; `0` is unlimited |
| `cutoffNotes` | `false` | Append partial (cut-off) reports to the ledger notes file |
| `verifier` | `false` | Require the coordinator to rerun a delegated item's check, and pass, before completing it |
| `scopeGuard` | `false` | Refuse a `todo_write` that adds an item whose content carries no `requirement:` line naming the requirement that would fail without it |
| `finalizer` | `false` | After the round budget, allow one final worker that brings the work to its best complete state |
| `brainstorm` | `false` | Ask for one read-only approaches-and-pitfalls agent before the first worker of a large task |
| `exploreBudget` | `0` | Root `read`, `grep` and `glob` calls allowed on a coordinate request between delegations; `0` is unlimited (suggested: 4) |
| `briefMinChars` | `0` | Minimum brief length for agent types that can change files; `0` is off (suggested: 200) |
| `escalateSteps` | `0` | Direct-route steps after which one notice suggests switching to coordinate; `0` is off (suggested: 25) |
| `escalateFiles` | `0` | Files a direct request may edit before that notice; `0` is off (suggested: 6) |
| `reportMaxChars` | `0` | Largest subagent report entering the root's context, in characters; `0` is off (suggested: 2,500) |
| `maxTokensContinuations` | `3` | Automatic continuations per turn after a response stops at the output-token limit; `0` is off |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-claude-mode) is the exhaustive source for every accepted field and its JSDoc.

### Agent types

| Type | Tools | Project instructions | Use |
|---|---|---|---|
| `explore` | read-only | withheld | Find files, symbols and facts; concise findings with file:line |
| `plan` | read-only | included | A numbered step plan with files, checks and risks |
| `worker` | all | included | Carry out exactly one ledger item and run its check |
| `general` | all | included | Work that fits no other type |

Every type ends with the report headings Result, Files changed, Evidence and Open issues. A child stopped by its step budget answers under Done, Remaining and Findings instead, which the coordinator treats as partial.

### Custom agents

The catalog checks file names, sizes and modification times on lookup so edits apply to future delegations. Markdown files with Claude Code frontmatter in `userAgentsDir` and the project agent directories become extra types; project files override user files of the same name. `name` (lower case) and `description` are required, `tools` is a comma-separated list of Claude Code or EvenDeeper tool names (`Read, Grep, Bash`), and `model` is `provider/model` or omitted to inherit the parent's route. The body is the child's whole system-prompt persona. A file that cannot be used, or that reuses a built-in name, is logged and skipped. Custom types are listed in the runtime context of root agents.

### Coordinator guardrails

The coordinator cannot mark a delegated todo item completed until its report's Evidence shows a check ran, or the coordinator ran a passing shell check after the report. A partial item can be re-delegated `maxRedelegations` times; after that the tool refuses it and the agent tells the user. A report check notice after each settled child states the verdict. Delegation guardrail state is held in memory and starts empty after a restart.

Lean-coordinator checks keep the root context small for small models and are off by default. `exploreBudget` refuses further root `read`, `grep` and `glob` calls on a coordinate request once the budget is spent, telling the agent to delegate an `explore` agent with one precise question; any delegation resets the count, and files in the Session's ledger directory are exempt. `briefMinChars` refuses a short brief to a type that can change files with a checklist: goal, files or area, constraints, done criteria and how to verify. `escalateSteps` and `escalateFiles` add one notice per request when a direct request passes the step count or edits that many files, suggesting a todo plan and workers. `reportMaxChars` shortens a longer subagent report before it enters the root, sharing the budget across its headed sections, and saves the whole text to `<ledger dir>/<session id>/reports/<child session id>.md`.

### Output-limit continuation

When a response stops at the output-token limit, the turn would otherwise end with the work half done. Up to `maxTokensContinuations` times per turn, the plugin steers one `<system-reminder>` into the same turn telling the model to continue without a recap. Tool calls in a cut response are never run; the reminder names each one and asks the model to send it again, smaller. The per-turn count is held in memory.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Routing

`classifyTurn` scores signals in the request text: listed deliverables and chained actions count one point, five or more list items, large-scope words with a change verb, or a long change request count two. Two points route to `coordinate`; otherwise a question routes to `answer` and anything else to `direct`. A `agent/pre-step` listener classifies each step's entering user text and appends the route notice as a `claude-mode` user message with `form: 'notice'`, so the transcript shows the route on its collapsed row.

### Child type enforcement

The `agent` tool opens the child's first message with a header line such as `[agent type: explore; access: read-only; project-instructions: off]`. A Session projection keeps the header of the first message from another agent, and a `ctx.tools.guard()` check refuses calls outside the type's access, using the read-only allowlist of `dsh-tool-permission-rules`. The `agent-instructions/omit` bail event withholds instruction files from types that omit them.

Each child also starts with its own persona and tool list. The `agent` tool passes `persona` and `toolFilter` on the start request: a built-in type gets the shared subagent persona followed by its type instructions, a custom type gets its file body, and a preset type keeps its preset's persona. The persona replaces the root's persona prefix, so children never see coordinator or routing rules. Read-only types and custom types with a `tools` list get a deny list over the parent's tools, so refused tools are not in their schema; the guard above still checks every call.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: `Config`, the `agent` tool, notices, guards and the type projection |
| [`src/classify.ts`](src/classify.ts) | Deterministic request routing |
| [`src/types.ts`](src/types.ts) | Built-in agent types, the type header and child prompt composition |
| [`src/report.ts`](src/report.ts) | Report sections and verdicts |
| [`src/coordinator.ts`](src/coordinator.ts) | Per-Session ledger, guardrails and `ClaudeModeError` |
| [`src/lean.ts`](src/lean.ts) | Exploration budget, brief checklist and direct-route escalation |
| [`src/agents.ts`](src/agents.ts) | Custom agent file loading and tool name mapping |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [tool-subagent package](../../subagent/tool-subagent/README.md) — the generic delegation tool this row replaces in the claude preset.
- [tool-permission-rules package](../../guard/tool-permission-rules/README.md) — the read-only allowlist explore and plan agents use.
- [Generated configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-claude-mode) — every accepted config field.

-----

<a id="model-experience"></a>
## Model Experience

### The route notice

#### What the model sees

Each new user request in a root agent is followed by a `<system-reminder>` naming the route and how to work on it; settled children add a report check notice with one verdict line per item. Children see their type persona as their system prompt and their type header and the report format before their task.

#### Token effect

A route notice costs roughly 40 to 200 tokens per user request and a report check about 40 tokens per settled child. Child tool output never enters the parent; only the child's final report does, capped at `reportMaxChars` when set. The escalation notice costs about 60 tokens once per request.

#### KV Cache effect

Notices are appended after the request, so earlier messages stay unchanged and reusable.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Heuristic routing** — the classifier reads only the request text; a terse large request can route to `direct`, which `escalateSteps` and `escalateFiles` only flag, never reroute.
- **Shell exploration is not budgeted** — `exploreBudget` counts `read`, `grep` and `glob`; root shell commands such as `cat` or `rg` are not counted.
- **In-memory guardrails** — ledger verdicts, attempts and round counts reset when the process restarts.
- **No worktree isolation** — workers share the parent's checkout.
- **Continuation count in memory** — the output-limit continuation count resets when the process restarts.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
