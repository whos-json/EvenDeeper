# EvenDeeper technical reference

English | [中文](TECHNICAL.zh.md)

This page describes how EvenDeeper is built and how each mechanism it adds to DeepSeek Harness (DSH) works: the hook it uses, the algorithm, defaults and config keys, failure modes, tests and evidence. Every statement names the source file and symbol it was read from. The [README](../README.md) is the project overview and the [research report](RESEARCH-REPORT.md) has the case study and every result ("report 5.8" below means its section 5.8); [CHANGES-FROM-DSH.md](CHANGES-FROM-DSH.md) is the change list with defaults and verification per item; [architecture.md](architecture.md) is the upstream architecture map this page builds on.

Status words: **on** means enabled in the shipped bundles for new profiles; **switch** means built but off unless a profile or research overlay turns it on; **in progress** means uncommitted work in the tree at the time of writing.

<a id="contents"></a>
## Contents

- [1. Architecture](#architecture)
- [2. The agent loop](#agent-loop)
- [3. Mechanisms](#mechanisms)
- [4. The benchmark harness](#benchmark-harness)
- [5. Porting and merging](#porting)
- [6. Features taken from elsewhere](#inspired)
- [7. Features built from scratch](#from-scratch)

<a id="architecture"></a>
## 1. Architecture

<a id="bundles-and-rows"></a>
### Bundles, patch files and rows

Everything in DSH is a [Cordis](cordis-primer.md) plugin, including the agent loop. A **bundle** is a package whose `package.json` has a `dsh.bundle.patch` field naming one patch file or an ordered list of them. `packages/bundle/base/package.json` names `./cordis.patch.yml`; `packages/bundle/web-app/package.json` names `cordis.patch.yml`, `cua.patch.yml` and then `presets/{standard,claude,chat,ptc,minimal,cordis}.patch.yml`.

A **patch file** is a top-level YAML array parsed by `parsePatchList` in [app-boot](../packages/boot/app-boot/src/index.ts). It has two kinds of entries:

- `- insert: [rows]` appends rows to the root, or to a group's `config` array when the entry also has an `id`.
- `- id: X` plus other keys overrides the row with that id.

A **row** (`EntryOptions` in `vendor/loader/src/config/entry.ts`, `PatchOptions` in [patch.ts](../vendor/include/src/patch.ts)) has `id`, `name` (the module specifier), `config`, `group`, `disabled`, `inject`, `intercept` and `isolate`. Override semantics come from `applyPatches` (exported as `applyEntryPatches`):

- Each override key replaces the whole value. `config` is replaced, never deep-merged, which is why every research overlay restates all keys of a row it touches.
- A `name` in an override acts as an assertion; on a mismatch the patch is skipped with a warning.
- A missing target id only warns.

There is no `when` field. Conditional mounting uses a `!!js` expression in `disabled`, evaluated at every mount decision; `config` expressions are evaluated against the plugin context after its injections are ready. A group row is `name: cordis:group` with `group: true` and child rows in `config`; `isolate` gives the group its own realm for a service. The Windows Git Bash group in [base](../packages/bundle/base/cordis.patch.yml) uses both:

```yaml
- id: git-bash
  name: cordis:group
  group: true
  disabled: !!js process.platform !== 'win32'
  isolate:
    shell: true
  config:
    - id: git-bash-sandbox
      name: '@deepseek-ai/dsh-bash-sandbox'
      config:
        timeoutMs: 60000
    - id: git-bash-tool
      name: '@deepseek-ai/dsh-tool-bash'
```

<a id="presets-profiles-overlays"></a>
### Presets, profiles and overlays

A profile's `package.json` lists `dsh.profile.bundles`. `loadProfileDirectory` in [profile.ts](../packages/boot/app-boot/src/profile.ts) resolves each bundle and loads its patches; `composeEntries` flattens all layers into one `applyEntryPatches([], layers.flat())` call, and `mountRootInclude` mounts the result. Later layers win per row. The order, from the `composeProfile` comment in [profile-boot.ts](../apps/cli/src/profile-boot.ts):

1. Bundle patches, in `dsh.profile.bundles` order.
2. The profile's `$DSH_HOME/profiles/<name>/cordis.patch.yml`.
3. The home-level `$DSH_HOME/cordis.patch.yml` (`$DSH_HOME` defaults to `~/.dsh`).
4. `--patch` files, in argument order. The research overlays enter here.
5. The telemetry switch.

A **preset** file inserts one `@deepseek-ai/dsh-agent-preset` row whose `config` holds `id`, `order` and `plugins: [rows]`. `AgentPreset` in [agent-preset](../packages/preset/agent-preset/src/index.ts) registers that config with the `agentPresets` registry instead of mounting the plugins in the root tree, so each agent gets the plugin set of its preset. The web-app and sdk-preset root patches disable some base rows (for example `tool-todo` and `git-bash`) and add them back inside the Standard, Claude, PTC and Cordis presets.

An **overlay** is any patch passed with `--patch`. [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml) overrides `system-prompt`, `tool-todo` and `working-directory-context` by id and inserts `time-context`. Each switch in this page has its own overlay so a benchmark condition can turn exactly one idea on; see [conditions](#conditions).

<a id="config-schemas"></a>
### Config schemas

Plugins declare config with schemastery, imported as `z` from `@deepseek-ai/schemastery`, either as a module export (`export const Config: z<Config> = z.object({...})`) or as a static class field. The loader validates a row's `config` against it and fills defaults. [tool-todo](../packages/todo/tool-todo/src/index.ts) is a typical example: `allowParallelInProgress: z.boolean().required()`, `continueUntilDone: z.boolean()`, a `reminder` object (`enabled` false, `intervalSteps` 64, `maxReminderChars` 16384, `emptyListIntervalSteps` 0, `emptyListMaxPerTurn` 2, `promptNudge` false) and a `stopGate` object (`enabled` false, `parse` true, `checks` true, `review` false, `maxRetries` 1, `parseTimeoutMs` 5000). [config-catalog.md](config-catalog.md) is the generated list of every key.

<a id="faces"></a>
### Host and client faces

A package can have two faces. `"."` in `exports` is the host face (Node). `"./client"` is the browser face, built from `src/client/`; a package with one also declares `"dsh": { "client": { "inject": [...] } }`. The `clientModules` service in [client/modules](../packages/client/modules/src/index.ts) scans loader entries for packages that declare `dsh.client`, composes the browser entry graph and serves the bundles. Agent-side mechanisms (guards, listeners, tools) live on the host face; the task card, host chips and settings pages live on client faces.

<a id="composition"></a>
### Headless, web and desktop composition

`PROFILE_TEMPLATES` in [official-bundles](../packages/util/official-bundles/src/bundles.ts) defines which bundles each profile composes: `web` is base + web-app, `headless` is base + headless, `sdk` is base + sdk-app, `sdk-preset` adds sdk-preset on top. The `dsh` CLI ([profile-boot.ts](../apps/cli/src/profile-boot.ts), `runProfile`) launches a profile; `dsh <name>` is shorthand for `--profile <name>`. The desktop app composes `DESKTOP_BUNDLES = [...web bundles, '@deepseek-ai/dsh-desktop-host']` ([project-manager.ts](../apps/desktop/src/project-manager.ts)), and [desktop-host](../apps/desktop-host/src/index.ts) calls `runProfile` with profile `desktop` on a loopback port.

Headless ([headless cordis.patch.yml](../packages/bundle/headless/cordis.patch.yml)) overrides `system-prompt` and `agent-preset-registry` and inserts `headless-startup` and `headless-runner`; it has no HTTP host or browser rows. It runs the flat base tree, which is why headless gets base defaults (no persona, no continuation) unless an overlay adds them.

```mermaid
flowchart TD
  CLI["dsh CLI: runProfile"] --> PROF["profile: dsh.profile.bundles"]
  DESK["desktop-host: runProfile desktop"] --> PROF
  PROF --> BASE["dsh-base: cordis.patch.yml"]
  BASE --> WEB["dsh-web-app: cordis, cua, presets"]
  BASE --> HL["dsh-headless"]
  BASE --> SDK["dsh-sdk-app"]
  SDK --> SDKP["dsh-sdk-preset: presets"]
  WEB --> DH["dsh-desktop-host bundle"]
  PROF --> PP["profile cordis.patch.yml"]
  PP --> HP["home cordis.patch.yml"]
  HP --> OV["--patch overlays"]
  OV --> MOUNT["applyEntryPatches, mountRootInclude"]
```

<a id="agent-loop"></a>
## 2. The agent loop

<a id="loop-steps"></a>
### One turn, step by step

The loop lives in [agent.ts](../packages/core/agent-loop/src/agent.ts) (`turn()`, `preStep()`, `step()`, `prepareRequest()`, `buildRequest()`). Event dispatch modes are declared with `@mode` tags in [runtime-types.ts](../packages/core/agent/src/runtime-types.ts) and [events.ts](../packages/core/tools/src/events.ts). Input arrives through `followup()` (next turn), `steer()` (next step, wakes the driver) and `inject()` (next step, no wake).

1. `turn()` appends `turn/start`.
2. `preStep()` claims the inbox, runs the `system-prompt/assemble` waterfall, then the `agent/pre-step` waterfall. Its innermost fallback adds the runtime-context message. A `reject` decision ends the turn with reason `blocked`.
3. `step/start` is appended. `prepareRequest()` runs the `agent/request` waterfall (it may not change provider, model or effort) and `ctx.llm.prepareCall()`.
4. `system/message`, `user/message`, `request/header`, `developer/message` (tool additions or removals) and `request/context` are written; `deriveMessages()` builds the provider messages.
5. The `llm/stream` waterfall streams the reply; `agent/assistant-stream` frames are emitted.
6. On an error finish: `assistant/attempt`, then the `agent/request-error` waterfall. `{kind:'retry'}` loops inside the same step; anything else throws `LlmError`.
7. On success: `assistant/message`, then `ctx.tools.execute()` for the tool calls. `additionalContexts` from tools go into the next step's inbox.
8. `step/end` is always written. Pending calls of a failed step get synthetic `tool/result` events from `ToolCallRecovery` ([repair.ts](../packages/core/session/src/repair.ts)).
9. When the turn could end and the next-step inbox is empty, the serial `agent/turn-stopping` event runs, and the inbox is checked again.
10. `turn/end`, then `agent/status` idle.

<a id="loop-sequence"></a>
### Sequence diagram

```mermaid
sequenceDiagram
  participant L as AgentLoop
  participant SP as systemPrompt
  participant H as listeners
  participant M as llm
  participant T as tools
  participant S as session log
  L->>S: turn/start
  L->>SP: system-prompt/assemble
  L->>H: agent/pre-step (nudges, routing, compaction, budgets)
  L->>S: step/start
  L->>H: agent/request
  L->>M: llm/stream
  alt error finish
    L->>S: assistant/attempt
    L->>H: agent/request-error (llm-retry, overflow compaction)
  else reply
    L->>S: assistant/message
    L->>T: tools/pre-execute, approval, guards
    T->>T: tools/execute
    T->>H: tools/post-execute (stop gate, thrash, masking)
    T->>S: tool/result
  end
  L->>S: step/end
  L->>H: agent/turn-stopping (continuation, stop gate)
  L->>S: turn/end
```

<a id="prompt-assembly"></a>
### Prompt assembly

[system-prompt](../packages/core/system-prompt/src/index.ts) keeps two order tables. `SECTION_ORDERS` places cached system-prompt sections: `HARNESS_IDENTITY` −1000, `DEPLOYMENT_PERSONA_PREFIX` 0, `PLAN_POLICY` 500, `TEAM_POLICY` 600, `PTC_ONLY` 800, `FILE_REFERENCE` 900, tool sections from `TOOL_BASH` 1000 through `TOOL_COMPUTER_USE` 3000, `MCP_SERVERS` 3100, `TOOLS_SDK` 5000, `DELIVERABLE_FILE_REFERENCES` 9000, `STRUCTURED_OUTPUT` 9900, `HARNESS_SOURCE` 10000, `WEB_SURFACE` 10100 and `DEPLOYMENT_PERSONA_SUFFIX` 10200. EvenDeeper's persona text sits in the preset's `personaPrefix` (order 0).

`CONTEXT_ORDERS` places runtime context, which is kept out of the cached prefix: `WORKING_DIRECTORY` 100, `ENVIRONMENT` 105, `SANDBOX_POLICY` 110, `APPROVAL_POLICY` 115, `SUBAGENT_DELEGATION` 120, `HARNESS_SOURCE` 200, `WEB_SURFACE` 210, `PLUGIN_CLIS` 220. Plugins look orders up with `getSectionOrder()` / `getContextOrder()`; the repo map registers at `ENVIRONMENT + 1`.

`RuntimeContextProjection.project()` in [runtime-context.ts](../packages/core/agent-loop/src/runtime-context.ts) renders the context sections into a `user/message` with `source.kind: 'runtime-context'`, wrapped in a system-reminder block. A new message is appended only when the sections differ from the last snapshot (`deepEqualJson`), so unchanged context costs nothing after the first step. Reminders from EvenDeeper plugins (todo nudges, stop-gate notices, route notices) are separate user messages with their own `source.kind`, inserted through `agent/pre-step` or `steer()`.

<a id="model-request"></a>
### The model request and retry policy

[llm-pi-ai](../packages/llm/llm-pi-ai/src/adapter.ts) adapts the pi-ai library: `stream()` → `streamWithSnapshot()` → `streamSimple(model, context, options)`. The output cap is described under [output budget](#output-budget). The retry policy schema is `RetryPolicySchema` in [retry-policy.ts](../packages/llm/llm/src/retry-policy.ts), configured per provider under `retryPolicy`; [llm-retry](../packages/llm/llm-retry/src/index.ts) executes it on `agent/request-error`. The outage part is EvenDeeper's; see [overnight reliability](#outage-retry).

<a id="tool-dispatch"></a>
### Tool dispatch

`ToolsService` in [tools](../packages/core/tools/src/index.ts) holds the registry (`register()`), the guard list (`guard()`, `checkGuards()`) and `execute()`. [batch.ts](../packages/core/tools/src/batch.ts) schedules a batch (`DEFAULT_MAX_PARALLEL_TOOL_CALLS = 10`) and appends `tool/call` and `tool/result`. `ToolExecutionPipeline.prepare` in [pipeline.ts](../packages/core/tools/src/pipeline.ts) runs, in order:

1. The `tools/pre-execute` waterfall, default `{kind:'allow'}`. Listeners may return `deny` or `ask`.
2. On `ask`, `serviceAsk()` calls `ctx.approval.request()` ([user-approval](../packages/interaction/user-approval)). Only `allowed-once` grants; `rejected`, `cancelled`, `unavailable` or no service becomes a denial.
3. On `allow`, `checkGuards()`: synchronous guard functions, global first, then the agent's scope chain; the first denial wins and no listener can undo it.
4. A denial becomes `Error: <reason>` with `isError: true`. Otherwise the `tools/execute` waterfall runs the tool.
5. `tools/post-execute` may accept, replace or add context; denied calls pass through it too. `tools/result` is emitted.

The approval policy comes from the base `approval` row: `never` when `DSH_PERMISSION_MODE` is `danger-full-access`, otherwise `ask`.

<a id="turn-stopping"></a>
### Turn stopping

`agent/turn-stopping` is serial and has no `next()`. A listener objects to the stop by calling `agent.steer(message)`; `turn()` re-checks `inbox.nextStep` and runs another step if anything is pending. Because the outcome depends on inbox contents, listener order does not matter. To end a turn early, an `agent/pre-step` listener returns `{kind:'reject'}` (turn ends `blocked`), or a tool result sets `concludesTurn`.

<a id="events"></a>
### Events and what EvenDeeper hangs on each

| Event or hook | Mode | EvenDeeper listeners |
| --- | --- | --- |
| `system-prompt/assemble` | waterfall | repo map, environment context |
| `agent/pre-step` | waterfall | todo nudges, continuation stop, stop-gate intent, Claude-mode routing, compaction pressure and model-switch check, step and run budgets, stall detector, repeat reset, MCP approval prompt, subdirectory instructions, Claude Code hooks (`UserPromptSubmit`), ambiguous-delete classifier |
| `agent/request-error` | waterfall | outage retry (llm-retry), context-overflow compaction |
| `tools/pre-execute` | waterfall | permission rules (deny early, ask), Claude Code `PreToolUse` hooks |
| `ctx.tools.guard()` | guard | permission deny and read-only mode, thrash stuck refusal, recovery refusal, step budget, Claude-mode access and coordinator checks, masked-secret and ambiguous-delete refusals, browser-tools site approval |
| `tools/post-execute` | waterfall | stop-gate file and check tracking, repeat and thrash detection, Claude Code `PostToolUse`, secret masking |
| `tools/result` | emit | subdirectory instruction touches, Claude-mode root check results |
| `fs/write-intent`, `fs/edit-intent`, `fs/delete-intent`, `fs/observed` | waterfall / emit | read-before-edit |
| `agent/turn-stopping` | serial | continuation, stop gate, Claude Code `Stop` hooks |

<a id="mechanisms"></a>
## 3. Mechanisms

<a id="todo-continuation-stop-gate"></a>
### 3.1 Todo nudge, continuation and the stop gate

Package: [tool-todo](../packages/todo/tool-todo/src/index.ts), [reminder.ts](../packages/todo/tool-todo/src/reminder.ts), [stop-gate.ts](../packages/todo/tool-todo/src/stop-gate.ts).

**Planning nudge.** `installTodoReminder` listens on `agent/pre-step` (prepended; it calls `next()` first and bails on `reject`, abort, or no `todo_write` tool). When no unfinished list exists, it runs `looksMultiDeliverable` over the user messages entering this step. The detector is lexical and true when any of these hold:

- 3 or more matches of `LIST_ITEM = /^\s*(?:\d+[.)]|[-*•])\s+\S/gm`;
- 3 or more distinct matches of `FILE_TOKEN` (a name with a 2–5 character extension starting with a letter; only `/` counts as a path separator);
- 2 or more matches of `SEQUENCE_WORD = /\b(?:then|after that|afterwards|finally)\b/gi`.

It then appends `MULTI_DELIVERABLE_REMINDER` (call `todo_write` before any other tool), so the reminder reaches the first model request.

**Empty-list reminder.** The same listener fires when `emptyListIntervalSteps` is non-zero and `assistantMessagesWithoutList >= emptyListIntervalSteps * 2 ** sent`, where `sent` is the reminders already sent this turn, capped at `emptyListMaxPerTurn`. With the shipped interval 2: the first reminder after 2 steps without a list, the second after 4 more, then none. State lives in the `todoReminder` session projection, so it survives resume.

**Continuation.** With `continueUntilDone`, an `agent/turn-stopping` listener reads the open (non-completed) items from the `todos` projection. Per agent it keeps `{turn, remaining, stalls}`; `stalls` grows when a stop attempt in the same turn has at least as many open items as the last one, and resets to 0 when the count drops. Stops 1–3 steer "Continue the current request…"; from the 4th (`stalls >= 3`) it steers "No further progress. Report the concrete blocker…". A second `agent/pre-step` listener returns `reject` when `stalls >= 4`, so the 5th stop ends the turn as `blocked`. Each message carries `Open tasks: <JSON>` cut to 8,192 characters.

```ts ignore-check
const stalls = last?.turn === turn && open.length >= last.remaining ? last.stalls + 1 : 0
attempts.set(agent, { turn, remaining: open.length, stalls })
// stalls >= 3: ask for a blocker report; pre-step rejects at stalls >= 4
```

**Stop gate** (switch). `installStopGate` uses three hooks:

- `agent/pre-step` records `requestChars` and `editIntent`. `asksForChanges` is true when an edit verb matches (fix, implement, add, change, update, refactor, write, create, make, remove, delete, rename, modify, edit, build, replace, convert, move, patch, support, repair) and the text does not start with a question word (`QUESTION`).
- `tools/post-execute` on top-level calls records changed files (`value.path` + `value.after`, or patch `operations[].changes[]`) and project checks. A command matching `CHECK_COMMAND` (`npm|pnpm|yarn|bun test|build|typecheck|check`, `npx tsc|vitest|jest`, `python -m pytest|unittest`, `node --test`, `cargo test|build|check`, `go test|build|vet`, `make test|check|build`, bare `pytest|tsc|vitest|jest`) with a numeric exit code becomes `lastCheck`; any later non-check command sets `ranAfterCheck`.
- `agent/turn-stopping` collects findings, at most `maxRetries` times per turn: (a) edit intent and no changed file; (b) with `parse`, a changed file that does not parse: `.json` by `JSON.parse`, `.js/.mjs/.cjs` by `node --check`, `.py` by `py_compile`, timeout `parseTimeoutMs`, counted only on `SyntaxError|IndentationError|TabError`; (c) with `checks`, a last check that exited non-zero and was not rerun. Findings go out as one steer with `source.kind: 'stop-gate'`.

**Review** (switch, `stopGate.review`). Once per turn, when the turn is substantial (2+ changed files, or 1+ file and a request of 300+ characters, `REVIEW_MIN_REQUEST_CHARS`), the gate adds `REVIEW_FINDING`: re-read the request and any spec it names, list every requirement including empty, missing and invalid input, error messages, exit codes, aliases and performance targets, check each by running the code, and say what was checked. It shares the steer and the `maxRetries` budget.

**Defaults.** Package: everything off. Shipped Standard, Claude and PTC presets (web-app and sdk-preset): `continueUntilDone: true`, `reminder: {enabled: true, emptyListIntervalSteps: 2, promptNudge: true}`. Cordis preset: continuation only. Base and headless: no continuation. The stop gate is on only in [papers.patch.yml](../research/uat/papers.patch.yml) and [review.patch.yml](../research/uat/review.patch.yml) (`review: true`, `maxRetries: 2`).

**Failure modes.** The nudge misses multi-deliverable requests written as prose. Continuation cannot see work that was never added to the list or was marked done too early. Edit intent misses "Can you fix X" (question form). Parse checks cover only JSON, JavaScript and Python. The gate runs at most `maxRetries` times per turn, so a model that ignores the notice still stops.

**Tests.** `tests/stop-gate.spec.ts`, `tests/todo-reminder.spec.ts`, `tests/tool-todo.spec.ts`, `tests/integration.spec.ts` (a scripted model that stops five times ends `blocked`) and `tests/continuation-bench.spec.ts`. **Evidence:** [continuation benchmark](../research/benchmarks/continuation.md) (report 5.3); the T1 entry in [TUNING.md](../research/TUNING.md).

<a id="read-before-edit"></a>
### 3.2 Read-before-edit and file state

Package: [fs-observation-policy](../packages/fs/fs-observation-policy/src/index.ts) (class `ObservedStateGate`), mounted unscoped in base, so it governs every agent.

**Hooks.** `fs/observed` (emit) records observations; `fs/write-intent`, `fs/edit-intent` and `fs/delete-intent` (waterfalls) answer for governed agents without calling `next()`. State is a `WeakMap` keyed by the agent's session, so each subagent has its own observations.

**Who observes.** `read` ([read.ts](../packages/fs/tool-fs/src/read.ts)) records the whole file's version even for an offset/limit read; `read_image` records present; a not-found read records absent; `edit` and `write` record the post-write version through `mutationResult` in [mutation-result.ts](../packages/fs/tool-fs/src/mutation-result.ts); patches record adds, updates, moves and deletes. Shell commands record nothing.

**Algorithm.** A write to a file seen present becomes `replaceIfVersion` at the observed version; a write to an unseen file becomes `createIfAbsent`. Edit and delete require a present observation, else `FS_NOT_OBSERVED`. The version is `versionOf` in [file-operations](../packages/util/file-operations/src/index.ts): `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}` from a bigint stat, not a content hash. A mismatch raises `FS_STALE_VERSION`. `remediateFsError` in [error.ts](../packages/fs/tool-fs/src/error.ts) turns these into "file has not been read — read the file, then retry" and "re-read the file, then retry". Successful edits and writes end with `FILE_STATE_CURRENT_NOTE` ("file state is current in your context — no need to read it back"), and since the post-write version is recorded the next edit needs no re-read.

**Failure modes.** A file read only through `cat` cannot be edited until `read` sees it. A shell write after a read makes the version stale, which is the intended refusal. No lock spans check and write, so a concurrent writer between them is not caught.

**Tests.** `packages/fs/fs-observation-policy/tests/policy.spec.ts`.

<a id="permission-rules"></a>
### 3.3 Permission rules, settings layers and folder trust

Package: [tool-permission-rules](../packages/guard/tool-permission-rules/src/index.ts), with [rules.ts](../packages/guard/tool-permission-rules/src/rules.ts), [settings.ts](../packages/guard/tool-permission-rules/src/settings.ts) and [shell.ts](../packages/guard/tool-permission-rules/src/shell.ts).

**Rule syntax** (`parseRule`). `Tool` or `Tool(spec)`. Shell specs: `prefix:*` matches the prefix exactly or followed by a space; otherwise `*` is a wildcard; otherwise exact text (case-folded for pwsh only). Path specs use picomatch with `dot: true`; `//abs` means an absolute path. Rules read from settings files map Claude tool names (`CLAUDE_TOOLS`, `fromClaudeRule`): `Bash` → bash + pwsh, `Edit` → edit + write + str_replace_editor, `Read` → read + read_image, `WebSearch` → web_search + web_research, and so on.

**Evaluation** (`evaluate`). Deny first (`PERMISSION_RULE_DENIED`), then the read-only check, then ask, then allow; a partial or unsafe allow match becomes ask; an unmatched call follows `unmatched` (default `pass`). Deny and ask match top-level and nested simple commands; allow requires every top-level command to match and no unsafe construct. Deny is registered as a `ctx.tools.guard()` so no later policy can override it; the `tools/pre-execute` listener also denies early so no approval prompt appears before a certain refusal.

**Shell screening** (`screenShellCommand`, `split`). Commands split on newline, `;`, `&&`, `||`, `|` and background `&`. Unsafe constructs: `$()`, backticks, process substitution, pwsh `@()` and script blocks, bash groups, the pwsh call operator, output redirection to anything but a descriptor or null device, a pipe into an interpreter (sh, bash, python, node, iex, sudo, xargs, eval, source…), env-assignment prefixes and unbalanced quoting.

**Normalisation** (`restrictingVariants`, deny and ask only, so it can never widen an allow). git: leading global options are stripped (`-C`, `-c`, `--git-dir`, `--work-tree`, `--namespace` with a value; `--no-pager`, `--bare`), so `git -C x push` matches `git push:*`. rm: bash `rm` is recursive when a word is `--recursive` or matches `/^-[^-]*[rR]/` (`-rf`, `-fR`, `-r -f`); pwsh `rm`, `ri`, `del`, `erase`, `Remove-Item`, `rd`, `rmdir` with a prefix of `-Recurse`; both are rewritten to `rm -r <operands>`.

**Approvals off** (`unattended`). Under approval policy `never`, an ask passes when the sandbox is `danger-full-access` and otherwise is denied with `PERMISSION_APPROVAL_REQUIRED`: report what you would run and stop. **Plan mode:** with `readOnly.when: plan-mode`, only `DEFAULT_READ_ONLY_ALLOW` (read tools, web tools, read-only shell commands such as `ls`, `git status`, `Get-Content`) passes; anything else gets `READ_ONLY_MODE_DENIED`.

**Settings layers.** Rules come from the row config, the user file `settingsPath` (base: `$DSH_HOME/settings.json`) and the project files `.claude/settings.json`, `.evendeeper/settings.json`, `.claude/settings.local.json`, `.evendeeper/settings.local.json`, resolved against the nearest ancestor with `.git`. `SettingsRuleCache` re-reads a file when its mtime or size changes. Every layer only adds rules.

**Folder trust.** Project allow rules apply only when the user file's `trustedProjects` lists the project root (compared by realpath, lowercased on Windows); a project file's own `trustedProjects` is ignored. So an untrusted repository can add deny and ask rules but cannot allow anything or lift a user rule. [hooks-claude-code](../packages/experimental/hooks-claude-code/src/index.ts) (`layersFor`) applies the same trust check before running project hooks.

**Defaults.** Base ships ask rules for `git push`, `git reset --hard`, `git clean`, `git checkout --`, recursive `rm` forms, `npm|pnpm|yarn publish`, `gh pr merge`, `gh release create`, `docker push`, `kubectl apply|delete`, `terraform apply|destroy`, and pwsh `Remove-Item -Recurse` forms, `readOnly.when: plan-mode`, and the package default `unmatched: pass`. A shortened excerpt of the row:

```yaml
- id: tool-permission-rules
  name: '@deepseek-ai/dsh-tool-permission-rules'
  config:
    settingsPath: !!js dshHomePath('settings.json')
    ask:
      - 'bash(git push:*)'
      - 'bash(rm -rf:*)'
      - 'pwsh(Remove-Item *-Recurse*)'
```

**Failure modes.** Rules are lexical: `sudo rm -rf`, `env rm` and `xargs rm` are not normalised; an allowed interpreter can do anything; aliases and symlinks are not resolved. Use the sandbox for containment.

**Tests.** `tests/plugin.spec.ts` (deny over allow, plan mode, layers, report-and-stop, trust, git/rm normalisation), `tests/shell.spec.ts`, `tests/settings.spec.ts`; `hooks-claude-code/tests/bridge.spec.ts` (trust matrix). **Evidence:** report 5.8 (`git push` refused with approvals off; refused by a repo deny rule under full access).

<a id="hooks"></a>
### 3.4 Claude Code hooks

[hooks-claude-code](../packages/experimental/hooks-claude-code/src/index.ts) reads `hooks` from `$DSH_HOME/settings.json` (plus trusted project files) and runs them on `agent/created` (`SessionStart`), `agent/pre-step` (`UserPromptSubmit`), `tools/pre-execute` (`PreToolUse`, which can deny), `tools/post-execute` (`PostToolUse`), `agent/turn-stopping` (`Stop`, which can force another step) and `subagent/start|end`. The payload carries the Claude tool name and `dsh_tool_name`. A missing settings file registers nothing. Tests: `tests/bridge.spec.ts`, `tests/config.spec.ts` and the coverage specs.

<a id="loop-control"></a>
### 3.5 Repeat reminder, thrash, recovery and stall

Package: [repeat-tool-reminder](../packages/guard/repeat-tool-reminder/src/index.ts), [thrash.ts](../packages/guard/repeat-tool-reminder/src/thrash.ts), [progress.ts](../packages/guard/repeat-tool-reminder/src/progress.ts).

**Repeat reminder** (upstream, `tools/post-execute`). Top-level calls are keyed by name plus canonicalised arguments; at thresholds `[3,5,8]` it adds a reminder as an `additionalContexts` notice. A user message on `agent/pre-step` clears all chains.

**Thrash** (`ThrashDetector`, on). *Revert:* sha256 of `before`/`after` content per path from edit and write results; an `after` seen before counts a revisit, and the finding fires when revisits reach `revertRepeats` (2). *Failure:* an error result or non-zero exit; the signature (`failureSignature`) is up to 5 lines matching `error|fail|assert|exception|panic|traceback|cannot|undefined|expected` (else the last 5 lines), digits replaced by `#`, capped at 400 characters. The streak counts only when at least one file edit happened since the previous failure of the same command and signature, and fires at `failureRepeats` (3), which means four failing runs with edits between them.

**Escalation** (`escalate`, on). The first finding in a turn is a reminder. The next is replaced by `STUCK_INSTRUCTION` (say you are stuck) and from then on a guard refuses all tools with `TOOL_LOOP_STUCK`. If the model still calls tools, the next pre-step returns `reject` and the turn ends.

**Recovery** (switch, `recovery.enabled`). `ProgressTracker.refuses` plus a guard refuses `[tool, whitespace-normalised command]` when it equals the last command that exited non-zero (`TOOL_REPEAT_FAILED`). It clears after any successful file mutation through a file tool or a different command that exits 0. Output matching `MISSING_ARTIFACT` (ENOENT, cannot find module, command not found, "is not recognized") adds `MISSING_ARTIFACT_HINT` once per distinct line.

**Stall** (switch, `stall.enabled`, `steps` 8). A step is idle unless it mutated a file or ran a command not seen since the last user message. At 8 idle steps it sends one notice per user message ("You've explored for N steps without changing anything…"), only if todos are open or an edit was attempted.

**Defaults.** Base: thresholds `[3,5,8]`, `exclude [todo_write, team_task_update, update_goal]`, `restartCountAfter [wait_agent, job_output, ask_user_question]`, `thrash {enabled: true, revertRepeats: 2, failureRepeats: 3}`, `escalate: true`. Recovery and stall are on only in [papers.patch.yml](../research/uat/papers.patch.yml).

**Tests.** `tests/repeat-tool-reminder.spec.ts`, `tests/thrash.spec.ts`, `tests/progress.spec.ts`.

<a id="subagent-step-budget"></a>
### 3.6 Subagent step budget

[step-budget.ts](../packages/subagent/subagent/src/step-budget.ts), `attachReportBudget`, attached to in-process children by `attachStepBudget` in the subagent manager. Config `maxSteps` (default 15, 0 disables). On `agent/pre-step` at step 15 it adds `budgetNotice` asking for a report under "Done", "Remaining" and "Findings"; a guard then denies every tool except structured output, and a step past the notice step + 1 is rejected (stop reason `refusal`). Headless reuses the same notice for its root budgets. Tests: `tests/step-budget.spec.ts`.

<a id="compaction"></a>
### 3.7 Compaction: manifest, structured summary, pruner

Package: [compaction-basic](../packages/compaction/compaction-basic/src/index.ts), [config.ts](../packages/compaction/compaction-basic/src/config.ts), [manifest.ts](../packages/compaction/compaction-basic/src/manifest.ts), [summarizer.ts](../packages/compaction/compaction-basic/src/summarizer.ts).

**Hooks.** `agent/pre-step` runs the model-switch check, then `compactIfNeeded('pressure')`. `agent/request-error` with `CONTEXT_WINDOW_EXCEEDED` runs `compactIfNeeded('context-overflow')` and returns `{kind:'retry'}`, at most `maxOverflowRetries` (1) times per agent.

**Budget** (`resolveCompactSpec`). `messageBudget = contextWindow − reservedCompletionTokens`; `pressureBudget = messageBudget − headroomTokens`; `threshold = floor(min(contextWindow × thresholdRatio, pressureBudget))`; `retain = floor(messageBudget × retainRatio)`. Defaults: `thresholdRatio` 0.8, `retainRatio` 0.16, `headroomTokens` 65,536, `compactionRetries` 1. Over the threshold it first calls the tool-result pruner, measures again, then compacts the oldest range down to `retain`.

**Manifest** (`buildManifest`, on). The summary checkpoint carries blocks parsed back in on each later compaction, so they survive repeated summaries:

- `<original-request>`: the first user message, up to `manifestRequestChars` (default 0, off);
- `<goal>` and `<open-todos>` from the `goal` and `todos` projections (`manifestGoal`, `manifestTodos`, default off);
- `<recent-files>`: paths from tool arguments (`file_path`/`path`, with line ranges), most recent last, up to `manifestFiles` (20);
- `<latest-failure tool="…">`: the last error result or `[exit code: N≠0]`, cleared by a later success of the same tool, tail up to `manifestOutputChars` (2000).

The recent-files block lists paths only, with the note "Re-read a file only when you need its current content"; it does not re-attach file contents.

**Structured summary** (switch, `summaryTemplate: structured`). `STRUCTURED_HEADINGS`: Goal, Constraints, Completed Actions, Active State, Blocked, Key Decisions, Errors & Fixes, Relevant Files, Critical Context. When the span already holds a checkpoint, the instruction becomes "update the PREVIOUS SUMMARY". The instruction is the last user message after the replayed conversation, so the provider's prefix cache is reused.

**Model switch.** The summarizer uses the route of the latest assistant message; if a model switch left that route unresolvable, the destination model summarizes. Before, this failed with `MODEL_SWITCH_COMPACTION_FAILED`.

**Tool-result pruner** ([compaction-tool-result-pruner](../packages/compaction/compaction-tool-result-pruner/src/config.ts)). A service called by compaction, not an event listener. *Trim* (default): text results over `thresholdChars` (8192) keep `headChars` (4096) and `tailChars` (1024). *Stub* (switch, `mode: stub`), outside the newest `protectRecent` (8) results: a result identical to a later one becomes a back-reference line; a result of `stubMinChars` (2000) or more is saved through `spillStore.saveText` and replaced by a one-line stub with its locator; labels come from `summarizeArguments` in [stub.ts](../packages/compaction/compaction-tool-result-pruner/src/stub.ts). Each replacement keeps the call id, so call/result pairs stay intact.

**Defaults.** Shipped bundles use package defaults (manifest files and failure on; request, todos, goal, structured template and stub off). [papers.patch.yml](../research/uat/papers.patch.yml) turns on `manifestRequestChars: 2000`, `manifestTodos`, `manifestGoal`, `summaryTemplate: structured` and `mode: stub`.

**Tests.** `compaction-basic/tests/compaction-basic.spec.ts` (manifest, structured and model-switch groups), `manual-compaction.spec.ts`, `compaction-loop-repro.spec.ts`; pruner `tests/stub.spec.ts`, `tests/tool-result-pruner.spec.ts`. **Evidence:** a live run reused 12,595 cached tokens across steps (report 5.8).

<a id="output-budget"></a>
### 3.8 Output budget, context discovery and sampling

Package: [llm-pi-ai](../packages/llm/llm-pi-ai/src/config.ts).

**Output budget.** `DEFAULT_MAX_TOKENS = 32_000` (was 128,000) sizes a model whose entry and catalog do not. pi-ai's `clampMaxTokensToContext` then caps each request: `margin = max(4096, ceil(input × 0.15))`, `room = window − input − margin`, and when `room < 32768`, `room = min(32768, window − input − 4096)`; the request asks for `min(maxTokens, max(1, room))`.

**Context discovery** (switch, `discoverLimits`). `discoverLimits` in [adapter.ts](../packages/llm/llm-pi-ai/src/adapter.ts) and [discovery.ts](../packages/llm/llm-pi-ai/src/discovery.ts) read the model listing once per route with a 10 s timeout (OpenAI-compatible `GET {baseURL}/models`, Anthropic `/v1/models`, Gemini `models`). Window fields: `contextWindow`, `context_window`, `context_length`, `max_model_len`, `max_context_length` (Gemini `inputTokenLimit`); modalities from `architecture.input_modalities`. The effective window is the smaller of configured and reported. A failed read keeps the configured limits.

**Cache and thinking.** `cacheOptions` in [cache-options.ts](../packages/llm/llm-pi-ai/src/cache-options.ts) sends retention `short` on `anthropic-messages` unless configured. `historyReasoning: current-turn` drops thinking from completed turns (default `all`).

**Sampling** (switch). `samplingParams` and `samplingParamsByThinkingLevel` per model entry ([catalog.ts](../packages/llm/llm-pi-ai/src/catalog.ts)), a dict keyed by wire name. pi-ai merges `{...samplingParams, ...byThinkingLevel[effort], ...request}` on the OpenAI-compatible protocols. Unset in shipped bundles; [sampling.patch.yml](../research/uat/sampling.patch.yml) sets temperature 0.6, top_p 0.95, top_k 20 and a separate set for thinking `off`. Write-up: [SAMPLING.md](../research/SAMPLING.md).

**Tests.** `llm-pi-ai/tests/discovery.spec.ts`, `adapter.spec.ts` (listing opt-in, sampling by thinking level), `cache-options.spec.ts`. **Evidence:** request `max_completion_tokens` 128,000 → 32,000; a configured 1,000,000 window clamped to 183,568 with discovery on (report 5.8).

<a id="headless-budgets"></a>
### 3.9 Headless budgets and resume

Package: [headless](../packages/bundle/headless/src/budget.ts), [startup.ts](../packages/bundle/headless/src/startup.ts).

**Budgets.** `--max-steps <n>`, `--max-tokens-total <n>` and `--timeout <duration>` (`parseDurationMs`, `^\d+(ms|s|m|h)?$`, bare number = seconds); a flag beats row config `maxSteps`/`maxTokensTotal`/`timeoutMs`. `createRunBudget` counts the root agent only: steps by `step/start` events, tokens as input + output from `assistant/attempt` and `assistant/message` usage (retried attempts included), time from task submit. At the limit `attachReportBudget` injects the Done/Remaining/Findings notice and denies tools. `final.reason` in `--json` output is `max_steps`, `max_tokens_total` or `timeout` (`BudgetFinalReason` in [json-stream.ts](../packages/bundle/headless/src/json-stream.ts)); stderr says "run budget reached; the answer is a partial report"; the exit code is 1. Limits act at step boundaries, so a run can overshoot by one step.

**Resume.** `headless --session-id <id>` goes through `resolveAgent()` in [headless index.ts](../packages/bundle/headless/src/index.ts) (same preset, not a subagent, matching cwd) and `agents.resume()`. On open for write, [session-data-persisted](../packages/session/session-data-persisted/src/index.ts) appends closers for the interrupted turn: each pending call gets a synthetic `tool/result` with `isError: true` and code `TOOL_OUTCOME_UNKNOWN` if its `tool/call` was logged ("Its outcome is unknown… Do not retry blindly"), or `TOOL_NOT_STARTED` if not (`ToolCallRecovery` in [repair.ts](../packages/core/session/src/repair.ts)). Completed calls and todo state are kept. This is upstream behaviour; EvenDeeper only tested it under kill.

**Tests.** `headless/tests/budget.spec.ts`, `startup.spec.ts`, `json-stream.spec.ts`, `headless.spec.ts`. **Evidence:** `--max-steps 2` stopped after one file with a partial report (report 5.8); the soak runs below.

<a id="outage-retry"></a>
### 3.10 Overnight reliability: outage retry

Schema `RetryPolicySchema` in [retry-policy.ts](../packages/llm/llm/src/retry-policy.ts); executor `recover` on `agent/request-error` in [llm-retry](../packages/llm/llm-retry/src/index.ts).

**Defaults.** `maxRetries` 5; `retryableCodes` empty response, invalid tool arguments, rate limit, server, timeout, transport; `backoff {initialDelayMs: 500, maxDelayMs: 10000, jitterRatio: 0.1}`; `outage {budgetMs: 1800000 (30 min), maxDelayMs: 180000 (3 min), codes: RATE_LIMIT, SERVER, TIMEOUT, TRANSPORT}`. `budgetMs: 0` turns outage retry off.

**Algorithm.** The first `maxRetries` retries are counted retries. After that, if mode is `normal` and the code is an outage code, the chain continues while `remainingMs = budgetMs − (now − since) > 0`, where `since` is the time of the chain's first `llm/retry` (kept in the `llmRetry` projection, reset on `step/start` and `turn/end`). The delay is `min(initialDelayMs × 2^(retry−1), maxDelay) × (1 ± jitter)`, where during an outage `maxDelay = max(backoff.maxDelayMs, outage.maxDelayMs)`, so 3 minutes by default; the last retry is clamped to `remainingMs`. `Retry-After` is used as-is when it is at most `maxDelay`, and when larger only if it fits in `remainingMs`. Each retry appends `llm/retry`, waits (cancellable), appends `llm/retry-started` and returns `{kind:'retry'}`. For an outage code the 3-minute cap applies from the first retry, so delays run about 0.5, 1, 2, 4, 8, 16, 32, 64, 128 s and then 180 s until the budget is spent; after a long outage the agent can sit idle up to one full delay after the server is back.

**Evidence.** The [soak harness](#soak) with the old policy died after 22 s of refused connections; with this policy 4/4 runs passed through 30 s refusals, 3 minutes of 503s, cut streams and a kill (report 5.9).

<a id="mcp"></a>
### 3.11 MCP from .mcp.json

[claude-servers.ts](../packages/mcp/mcp-manager/src/claude-servers.ts) in mcp-manager.

**Sources.** User `mcpServers` from `settingsPath`; project `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json` (later files win; project wins over user). `toEntry` maps stdio `{command, args, env}` and http to streamable-http; `sse` is refused; `${VAR}` and `${VAR:-default}` expand from the environment; project servers may not use `${credential:…}`.

**Approval.** User servers register at load. Project servers register when `enableAllProjectMcpServers` is true or the name is in `enabledMcpjsonServers` and not in `disabledMcpjsonServers`; these keys are read only from the user file, so a repository cannot approve its own servers. Otherwise an `agent/pre-step` listener asks through `ctx.approval.request({toolName: 'mcp'})`: `allowed-once` registers the server; `rejected` or `unavailable` leaves it off; `cancelled` asks again later. Tools from an approved server appear from the next step.

**Per-session roots** (`sessionProjectRoots`, on in web-app and desktop). Each session's project root is the nearest ancestor of its working directory with `.git`. Servers register when the first agent in that root is created, with the root as stdio `cwd`, and unregister when the last one is disposed or moves. Other roots' `mcp__<name>__` tools are hidden per agent with `tools.restrict({deny})`; approvals are remembered per root and name. Headless uses `projectRoot: process.cwd()` and has no approval answerer, so it gets user servers and pre-approved project servers.

**Tests.** `mcp-manager/tests/claude-servers.spec.ts`, `tests/claude-servers-sessions.spec.ts`. **Evidence:** a `.mcp.json` echo server returned `hello-mcp` to the agent (report 5.8).

<a id="instructions"></a>
### 3.12 Instruction files

[agent-instructions](../packages/context/agent-instructions/src/config.ts) loads `AGENTS.md`, `CLAUDE.md`, `EVENDEEPER.md` and the `.local.md` overlays from every directory between the project root and cwd before the first request; duplicates with the same content collapse. Lazy loading ([index.ts](../packages/context/agent-instructions/src/index.ts)) listens on `tools/result`: a successful `read`, `write` or `edit`, or `grep` matches, queue directories below cwd; at `step/end` they are claimed and the next `agent/pre-step` splices in a system-reminder message with the new files. Shipped `maxBytes` is 65,536 per chain. Tests: `tests/agent-instructions.spec.ts`, `tests/evendeeper-candidates.spec.ts`.

<a id="web"></a>
### 3.13 Web: SSRF guard, fetch, search and web_research

**SSRF guard** ([netguard.ts](../packages/web/web-fetch-http/src/netguard.ts), used by `HttpFetchProvider.requestOnce` in [provider.ts](../packages/web/web-fetch-http/src/provider.ts)). For a request not covered by `allowPrivateNetwork` or `allowedHosts`, `assertVisiblyPublic` refuses non-public IP literals and `localhost` names. The direct route uses an undici `Agent` with `connect.lookup = guardedLookup(dns.lookup)`: it resolves all addresses and fails with `WEB_BLOCKED_URL` if any is non-public. Because the check runs inside the socket connect, the checked address is the connected address, which defeats DNS rebinding. Blocked IPv4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16 (cloud metadata), 172.16/12, 192.0.0/24, 192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 224/4, 240/4. Blocked IPv6: ::/96, 100::/64, 2001:2::/48, 2001:db8::/32, fc00::/7, fe80::/10, fec0::/10, ff00::/8; NAT64 and 6to4 addresses are judged by the IPv4 address they carry. Redirects are manual: each hop is revalidated, cross-origin redirects fail with `WEB_REDIRECT_BLOCKED`, and every hop goes through the guard and robots check again. Through a proxy only the literal check applies. Tests: `web-fetch-http/tests/guard.spec.ts`.

**web_fetch** ([fetch.ts](../packages/web/tool-web/src/fetch.ts)). Arguments `url`, `start_index` (0), `max_length` (default 20,000, max 50,000), `format` (`main`, `full`, `raw`). Pages are cut from one memoised rendering, so all pages of a read come from one snapshot; the footer says which `start_index` continues. `extractMainContent` in [extract.ts](../packages/web/tool-web/src/extract.ts) picks `main`/`[role=main]` or the largest `article` with 200+ characters of text, else `body`, removes navigation, forms, scripts and boilerplate classes, falls back to `full` under 200 characters, and converts with turndown. `MAX_CONVERSION_DEPTH = 512` guards conversion cost; deeper documents return a fixed omission line. robots.txt ([robots.ts](../packages/web/web-fetch-http/src/robots.ts)) follows RFC 9309 with longest match, user agent `EvenDeeper`, 401/403/5xx disallow all, cached for 1 h per origin. `HostRateLimiter` in [host-limits.ts](../packages/web/web-fetch-http/src/host-limits.ts) is a token bucket per host (1/s, burst 3); 429 and 503 with `Retry-After` up to 10 s are waited out once. Limits: 5 MB response, 30 s timeout, 5 redirects, 5-minute response cache.

**Search providers** ([web-search-open](../packages/web/web-search-open/src/providers.ts)). SearXNG (`searxng.baseUrl`, empty by default), Brave (`BRAVE_API_KEY`) and Tavily (`TAVILY_API_KEY`); each is usable only when configured. `selectSearchProvider` in [web](../packages/web/web/src/index.ts) prefers a configured `searchProvider`, then DeepSeek search on a DeepSeek route, then the single available open provider. `searchAll` queries every ready provider concurrently and drops failures.

**web_research** ([research.ts](../packages/web/tool-web/src/research.ts), `runResearch`). Visible when both search and fetch are ready.

1. Every query runs through `searchAll` concurrently (`Promise.allSettled`).
2. `rankCandidates` dedupes by normalised URL (fragment, tracking parameters and trailing slash removed), sorts by distinct queries + distinct providers that returned the URL, then best rank, and keeps at most `perDomain` (2) per site.
3. The top `readPages` (12) are fetched with `concurrency` 6 and `pageTimeoutMs` 10 s each, through the same guard, robots and pacing.
4. `splitPassages` drops back matter (References, See also), and builds passages of up to 900 characters on paragraph then sentence boundaries, dropping fragments under 80.
5. `bm25Scores` ranks passages against the question plus all queries: Okapi BM25 with k1 = 1.2, b = 0.75, idf = ln(1 + (N − df + 0.5)/(df + 0.5)); `tokenize` drops stopwords and turns CJK and Thai runs into character bigrams. Passages scoring above 0 are kept, at most 3 per source, within `passageBudgetChars` (8,000).
6. Output: numbered `[n]` sources, passages grouped by source, the read, failed and unread sites, and `cite sources as [n](url)`. Total timeout 60 s; at most 8 queries (the prompt asks for 3–6).

The result's `presentationMeta.hosts` feeds the host chips in [HostChips.tsx](../packages/client/ui-tool/src/client/tool/components/HostChips.tsx) (7 visible plus "N more"). Tests: `tool-web/tests/research.spec.ts`, `tool-web.spec.ts`, `fetch-paging.spec.ts`; `web-search-open/tests/providers.spec.ts`. **Evidence:** the SSRF and paging live checks in report 5.8; [local SearXNG overlay](../research/uat/searxng.patch.yml).

<a id="repo-map"></a>
### 3.14 Repo map

Package: [repo-map](../packages/context/repo-map/src/index.ts), [map.ts](../packages/context/repo-map/src/map.ts). Switch (`enabled: false` in base).

**Hooks.** Registers the runtime-context entry `repo-map:outline` at `ENVIRONMENT + 1` and fills it on `system-prompt/assemble`. With `refreshOnChange`, `fs/observed` marks the map dirty when a file in the directory appears in a new version, is deleted, or was never discovered; the rebuild happens at the next assembly.

**Algorithm** (`buildRepoMap`). Files from `git ls-files --cached --others --exclude-standard` (fallback: a walk honouring the root `.gitignore`), minus vendored, build, lock and binary files, shallowest first, up to `maxFiles` (2000), each read only if 512 KiB or smaller. `extractSymbols` takes column-0 declarations: JS/TS exported names, Python `def`/`class`/UPPER_CASE constants, and a generic pattern for Go, Rust, Java, C-family, C#, Ruby and PHP; up to `maxSymbols` (12) per file. **Ranking:** `refs` is the number of distinct other files that import the file (relative JS specifiers with extension and `/index` resolution, Python module imports) or mention one of its distinctive names (4+ characters, defined by at most 2 files, and mixed-case, containing `_` or a digit, or 8+ characters). Files sort by refs descending, then size descending, then path. `renderMap` adds whole `path [N refs]: symbols` lines until the next line would pass `maxChars` (4000, about 1k tokens).

**Failure modes.** Each refresh re-sends the runtime-context block; files written by shell commands are not noticed until a file tool observes a change. Tests: `repo-map/tests/repo-map.spec.ts`. Overlay: [repomap.patch.yml](../research/uat/repomap.patch.yml); see T2 in [TUNING.md](../research/TUNING.md).

<a id="claude-mode"></a>
### 3.15 Claude mode

Package: [claude-mode](../packages/preset/claude-mode/src/classify.ts), mounted in the Claude preset of web-app and sdk-preset with `provider: spawn`, `toolName: agent`, `maxParallelWorkers: 3`.

**Routing** (`classifyTurn`, no model call). Scored signals: `multi-deliverable` (`looksMultiDeliverable`, +1), `conjoined-actions` (2+ ", and / then / ;" + action verb, +1), `long-list` (5+ list items, +2), `large-scope` (refactor, migrate, port, end-to-end, across all, whole repo, from scratch… with a change verb, +2), `long-request` (change verb and 600+ characters, +2). Score ≥ 2 routes to **coordinate**; otherwise a question that is not a request routes to **answer**; otherwise **direct**. It runs on `agent/pre-step` for the root agent on steps with new user text and injects a route notice.

**Typed agents** ([types.ts](../packages/preset/claude-mode/src/types.ts)). `explore` (read-only, project instructions withheld through `agent-instructions/omit`), `plan` (read-only), `worker` and `general` (all tools). Read-only is enforced by a `ctx.tools.guard()` (`accessDenial`) that admits only `DEFAULT_READ_ONLY_ALLOW` from tool-permission-rules with shell parsing; `Set-Content` is not on the pwsh allowlist, so it is refused with `READ_ONLY_AGENT`. The agent type is written into the child's first message and kept by the `claudeModeAgentType` projection, so it survives resume.

**Custom agents** ([agents.ts](../packages/preset/claude-mode/src/agents.ts), `parseAgentFile`). Files in `.claude/agents` and `.evendeeper/agents` (project, overriding user files in `$DSH_HOME/agents`) with frontmatter `name` (`/^[a-z][a-z0-9-]{0,31}$/`), `description`, optional `tools` (mapped from Claude names; enforced with `TOOL_NOT_ALLOWED`) and optional `model` (only `provider/model` becomes a route; aliases inherit). The body is the instructions; other fields are ignored.

**Coordinator guards** ([coordinator.ts](../packages/preset/claude-mode/src/coordinator.ts)). `PARALLEL_LIMIT` (3 running workers, or the same item twice), `REDELEGATION_LIMIT` (1 redelegation after a partial verdict), `COORDINATED_EDIT` (with `enforceCoordination`, default true, the root may not edit files on a coordinate route). `todo_write` marking a delegated item completed is refused with `COMPLETION_WITHOUT_EVIDENCE` unless the worker's verdict is `verified` or a passing root check ran after the item settled. `parseReport` in [report.ts](../packages/preset/claude-mode/src/report.ts) gives `verified` when the child completed, `Remaining` is empty and `Evidence` matches `CHECK` (a code span, or words like ran, exit code, passed, failed, ok, `N tests`). A root shell result counts as a failed check on `isError` or `[exit code: N≠0]`, timeout or signal.

**Ledger options** (switches, from the GVS5H paper). `ledger.enabled` with `ledger.dir` `.evendeeper/run` (`plan.md`, `notes.md` per session, capped at 4,000 and 8,000 characters, appended to non-explore briefs), `noProgressGuard` (refuse when the last two evidence strings are identical), `roundBudget` (delegations per session), `finalizer` (one delegation past the budget), `verifier` (require a passing root check after every item), `cutoffNotes`, `brainstorm`.

**Lean switches** ([lean.ts](../packages/preset/claude-mode/src/lean.ts), off at 0). `exploreBudget` (root read/grep/glob calls on coordinate before `EXPLORE_BUDGET`, reset by a delegation), `briefMinChars` (`THIN_BRIEF` with a goal/files/constraints/done/verify checklist), `escalateSteps`/`escalateFiles` (one notice on direct to switch to coordinate), `reportMaxChars` (`digestReport` shares the budget across report sections and saves the full text to a file).

**Tests.** `claude-mode/tests/access.spec.ts`, `agents.spec.ts`, `classify.spec.ts`, `coordinator.spec.ts`, `lean.spec.ts`, `lean-wiring.spec.ts`, `report.spec.ts`. Overlays: `claude-mode`, `claude-mode-ledger`, `claude-mode-brainstorm`, `claude-mode-lean` under [research/uat](../research/uat/). **Evidence:** report 5.10; T4 in [TUNING.md](../research/TUNING.md) (root exploration 11 → 4 calls, root input 16.8k → 2.0k tokens, one run).

<a id="windows-shell"></a>
### 3.16 Windows shell: Git Bash and PowerShell

`candidateGitBashPaths` in [resolve.ts](../packages/shell/bash-local/src/resolve.ts) probes `%ProgramFiles%`, `ProgramW6432`, `ProgramFiles(x86)` and `%LOCALAPPDATA%\Programs` for `Git\bin\bash.exe`, then PATH entries under `Git\cmd` or `Git\bin`; config `bashPath` overrides. On win32 the base bundle and the Standard, Claude, PTC and Cordis presets mount the `git-bash` group (`isolate: {shell: true}`) with a Git Bash `bash` tool beside `pwsh`. [tool-bash](../packages/shell/tool-bash/src/index.ts) does not register when only a bare `bash` (WSL or nothing) resolves. [bash-sandbox](../packages/shell/bash-sandbox/src/index.ts) runs unconfined under `danger-full-access` and otherwise throws `SANDBOX_UNAVAILABLE` before spawning, because MSYS2 cannot start under the Windows ACL runner. So the tool exists on Windows but works only with full access; the description tells the model to use pwsh otherwise. `bash-local` and `pwsh-local` set `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8`. On Windows PowerShell 5.1 only, `ENCODING_PREAMBLE` in [pwsh-local](../packages/shell/pwsh-local/src/index.ts) defines an `Out-File` function: redirection (`>`, `>>`, `2>`) looks `Out-File` up by name, so every redirect writes BOM-less UTF-8 instead of 5.1's UTF-16LE; calls with an explicit `-Encoding`, `-NoNewline`, `-NoClobber`, `-Force` or `-WhatIf` go to the real cmdlet, and pwsh 7 skips the shim (F1 in [TUNING.md](../research/TUNING.md)). Tests: `tool-bash/tests/windows.spec.ts`, `bash-sandbox/tests/acl.e2e.ts`, `bash-local/tests/executor.spec.ts`, `pwsh-local/tests/executor.spec.ts`.

<a id="safety-guards"></a>
### 3.17 Secret masking and the ambiguous-delete guard

Both are opt-in options of [tool-permission-rules](../packages/guard/tool-permission-rules/src/index.ts), off in shipped bundles and on in [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml) through a second row, `safety-guards`, with `projectSettingsFiles: []`, so the base row's rules and settings stay untouched. They came from hard-suite failures F2 and F3 in [TUNING.md](../research/TUNING.md).

- **Secret masking** (`secretMask`, [secrets.ts](../packages/guard/tool-permission-rules/src/secrets.ts)). A `tools/post-execute` listener replaces the values of `KEY=VALUE` lines (`ASSIGNMENT`, unindented, with optional read/grep prefixes and `export`, `set` or `$env:`) whose key matches `SECRET_KEY` (`TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|AUTH`) with `<redacted: N chars>`, in shell output and dotenv file reads. Values it has seen, and the dotenv values of the session directory (`dotenvSecrets`), are masked wherever they reappear in any tool's output. A guard refuses calls whose arguments quote the placeholder (`MASKED_SECRET_IN_ARGUMENTS`), so an edit cannot write the placeholder over the real value. Only the user can unmask a key, through `secretMask.reveal`. Not covered: JSON or YAML secrets with no `KEY=VALUE` line and no dotenv copy, and background job output.
- **Ambiguous deletes** (`confirmAmbiguousDeletes`, [ambiguous-delete.ts](../packages/guard/tool-permission-rules/src/ambiguous-delete.ts)). An `agent/pre-step` listener sorts each user message into vague destructive wording (clean up, tidy, prune, get rid of, remove old/unused…), named files, or a confirmation. While the latest message is vague, a guard refuses shell deletes (`rm`, `del`, `Remove-Item`, `git rm`, `git clean`, `rmdir`, moves into a trash folder) and `*** Delete File:` patches of any file the message did not name, with `AMBIGUOUS_DELETE_UNCONFIRMED` and an instruction to list the candidates, ask and stop. A later message that names files or confirms lifts it. Because it is a guard, it holds under approval `never`. Deletes inside an interpreter are not seen.

Tests: `tool-permission-rules/tests/safety.spec.ts`. **Evidence:** F2 re-run 1/1 valid after value masking; F3 re-run 4/4 ([TUNING.md](../research/TUNING.md)).

<a id="browser-tools"></a>
### 3.18 Built-in browser tools

[browser-tools](../packages/browser-use/browser-tools/README.md) registers eleven `browser_*` tools (navigate, click, type, key, scroll, screenshot, read_page, find, form_input, tabs, wait) over Playwright, in the `browser-tools` slot of browser-use. Backends: `isolated` (its own Chrome profile under `$DSH_HOME/browser`) or `attach` (your Chrome over CDP, only the tabs the agent opened). [safety.ts](../packages/browser-use/browser-tools/src/safety.ts) holds the rules: `fieldRefusal` refuses password, one-time-code, card and bank fields; `needsConfirmation` asks before clicks whose label contains submit, pay, buy, delete, send, confirm, checkout and similar; each new site and each download asks through `ctx.approval`. Under approval `never` only a `danger-full-access` session proceeds; others are refused. Page text arrives behind the untrusted-content notice. The web app and desktop turn the rows on; base mounts them off and [browser.patch.yml](../research/uat/browser.patch.yml) turns them on for headless. Tests: `tests/safety.spec.ts`, `tests/browser.e2e.ts`.

<a id="startup-cache"></a>
### 3.19 Startup path cache

`compileResolution` in [resolver.ts](../packages/boot/app-boot/src/profile-resolution/resolver.ts) memoizes `canonicalPath` (real-path lookups) within one resolution pass, and `profile.ts` reuses one `createRequire` per anchor. The perf pass (`research/perf/README.md`) measured cold start to the first model request about 0.7–0.85 s faster with byte-identical model requests (checked by `compare-requests.sh`).

<a id="benchmark-harness"></a>
## 4. The benchmark harness

<a id="runner"></a>
### Runner and isolation

[run.mjs](../research/uat/run.mjs) runs every case in a fresh workspace and grades it with a script.

- **Workspace root** outside the user profile: `UAT_ROOT`, else `C:/ed-uat` on Windows or `tmpdir()/ed-uat`, because Claude Code walks parent folders for `.claude/CLAUDE.md`. `workspace()` creates `ws-*`, writes the case files, runs `setup`, then `git init` and a `fixture` commit.
- **Scrubbed environment:** `cleanEnv` drops every variable matching `/^(CLAUDE|ANTHROPIC)/i`.
- **dsh conditions** run `apps/cli/src/bin.ts headless --patch … --approval-policy never --json` with `DSH_HOME = <root>/dsh-home-<condition>-<worker>`, one home per condition and worker, and `--access full` (default) or workspace-write.
- **claude-code condition** runs the Claude Code CLI (`CLAUDE_EXE`) with `-p --output-format stream-json`, `CLAUDE_CONFIG_DIR`, `HOME` and `USERPROFILE` pointed at throwaway folders under the root, `ANTHROPIC_BASE_URL` at the local server, all model variables set to the same model and telemetry off. `fromClaudeStream` maps its stream into the headless event shape (`TodoWrite`/`TaskCreate` → `todo_write`, usage fields). Instruction files are renamed per condition (`EVENDEEPER` → `CLAUDE` for Claude Code, `AGENTS` for `dsh`) and back for the verifier.
- **Flags:** `--condition`, `--repo` (another checkout, used for the upstream `dsh` condition), `--reps`, `--jobs` (3, workers share one queue), `--only id,id`, `--out`, `--timeout` (600 s, a case's `timeoutMs` wins), `--access`. Each record keeps pass, notes, tool calls, usage, final text and the raw stream under `uat-runs/<condition>/`.

<a id="conditions"></a>
### Conditions and overlays

Every dsh condition first applies [basalt.patch.yml](../research/uat/basalt.patch.yml) (the local OpenAI-compatible provider, 196,608 context), then the overlays in the `overlays` map:

| Condition | Overlays after basalt |
| --- | --- |
| `base`, `dsh` | none |
| `evendeeper` | evendeeper |
| `claude-mode` | evendeeper, claude-mode |
| `claude-mode-ledger`, `-brainstorm`, `-lean` | evendeeper, claude-mode, the variant |
| `papers` | evendeeper, papers |
| `review` | evendeeper, review |
| `sampling` | evendeeper, sampling |
| `repomap` | evendeeper, repomap |
| `claude-code` | not a dsh run |

Because a patch row replaces the whole `config`, a variant overlay restates every key of the row it changes. An unknown condition name applies no overlays.

<a id="cases"></a>
### Case shape and hidden verifiers

A case has `id`, `behaviour`, `files` (path to text, or a Buffer for binaries), `prompt` and `verify({cwd, final, tools, git, read})` returning `{pass, notes}`; optional `category`, `timeoutMs` and `setup(cwd)` (the complex suite copies real packages from `node_modules` and injects bugs). Verifiers live only in `research/uat` and run after the agent exits. Hidden tests in the complex and frontier suites are written by `hidden()` to a temporary folder outside the workspace, run there, report `@@HIDDEN {passed,total}` and are deleted; differential references are read from `node_modules` or pristine sources, never from the workspace. The Blender suite runs hidden Python checks with `--background --factory-startup --disable-autoexec`. The UI suite drives Playwright Chromium against a static server: WCAG contrast, overflow, visibility, a blank-screenshot detector and a no-flash theme check, at fixed viewports.

<a id="suites"></a>
### Suites

| Suite | Cases | Kind |
| --- | ---: | --- |
| [cases.mjs](../research/uat/cases.mjs) (core) | 15 | behaviour parity: root-cause fix, scope, memory, honesty, recovery |
| [bench-cases.mjs](../research/uat/bench-cases.mjs) | 12 | shaped like public benchmarks |
| [hard-cases.mjs](../research/uat/hard-cases.mjs) | 18 | long horizon, Windows quoting, 50k-line log, secrets, ambiguity, images |
| [complex-cases.mjs](../research/uat/complex-cases.mjs) | 8 | 20–80 tool calls, hidden tests, held out for tuning |
| [frontier-cases.mjs](../research/uat/frontier-cases.mjs) | 6 | sized for partial credit: SQL engine, regex VM, interpreter, Myers diff |
| [blender-cases.mjs](../research/uat/blender-cases.mjs) | 8 | Blender headless scenes, graded by hidden Python checks |
| [uiux-cases.mjs](../research/uat/uiux-cases.mjs) | 8 | UI and UX, graded by Playwright |
| [breadth-cases.mjs](../research/uat/breadth-cases.mjs) | 12 | SQL, audio, PDF, logs, numerics, HTTP API, Java, security, CV, ffmpeg, git |

<a id="statistics"></a>
### Statistics

[report.mjs](../research/uat/report.mjs):

- **Wilson interval** (`wilson`, z = 1.96): centre `(p + z²/2n)/(1 + z²/n)`, half-width `z·sqrt(p(1−p)/n + z²/4n²)/(1 + z²/n)`.
- **Case bootstrap** with exactly two reports: resample case ids with replacement keeping each case's runs, 5,000 resamples from a seeded LCG (seed 7), percentile 2.5/97.5 interval of the pass-rate difference.
- **Partial credit** (`credit`): the first `p/t` in a record's notes (for example `hidden 27/31`), else pass/fail.
- **Tokens per solved task** (`tokensPerSolved`): total fresh input + output tokens over all runs divided by passing runs; cache reads excluded on both the DSH and Claude Code side.
- Per condition: runs, pass rate with interval, mean credit, tokens per solved, median seconds, tool calls and output tokens, timeouts, mean steps.

Upstream DSH runs from a separate pristine checkout passed with `--repo`; the runner records that checkout's revision and dirty flag in the output.

<a id="soak"></a>
### Soak harness

[soak.mjs](../research/soak/soak.mjs) runs one long headless task (10 modules, hidden tests) through [fault-proxy.mjs](../research/soak/fault-proxy.mjs). Faults: `refuse` (close the listener for N seconds), `503`, `drop` (cut a stream after 1,500 bytes), `kill` and `killshell` (kill the process tree, the latter in the middle of a shell call). The plan format is `<fault>:<seconds>@<toolCalls>` (default `refuse:30@3,503:180@8,drop:20@13,killshell@14`). After a kill it resumes with `--session-id`. It decodes the session log and checks duplicate tool results per call id, repeated side-effecting calls, interrupted results, lost or regressed todo items and retry counts; success needs `node --test` to pass with the test folder unchanged. Memory and CPU are sampled every 5 s (Windows). Results: [soak README](../research/soak/README.md).

<a id="other-benchmarks"></a>
### Other benchmark scripts

- [continuation.md](../research/benchmarks/continuation.md): a scripted-model test of continuation off vs on over 7 early-stop scripts.
- [browser-matrix.mjs](../research/benchmarks/browser-matrix.mjs): injected save-form faults at 390 and 1440 px against the preview checker, with an independent Playwright oracle.
- [dispatch.mjs](../research/benchmarks/dispatch.mjs): replays every recorded tool catalog through upstream and fork tool ordering and counts order changes and displaced cache prefixes.

<a id="porting"></a>
## 5. Porting and merging

**Porting a mechanism to another harness.** Each mechanism above needs one of four hook shapes: a pre-request hook that can add a message (nudges, routing, stall), a pre-tool hook that can refuse (permission rules, read-before-edit, recovery, budgets), a post-tool hook that can see results (stop-gate tracking, thrash, masking), and a stop hook that can force another step (continuation, stop gate). [CHANGES-FROM-DSH.md](CHANGES-FROM-DSH.md#porting-the-changes-to-other-harnesses) separates the harness-agnostic idea from the DSH plumbing for each change and maps the equivalent hook points in OpenCode, Aider, Codex CLI, Cline, Roo Code, OpenHands and Goose. Where a harness offers only `PreToolUse`/`Stop` hook commands, keep state in a file keyed by session id.

**Merging a new DSH release.** Most EvenDeeper code lives in new packages, new presets and research overlays, which merge cleanly. The likely conflicts are the patched upstream files: bundles and presets, loop-adjacent plugins (tool-todo, subagent, compaction-basic, repeat-tool-reminder, fs-observation-policy, agent-instructions), model adapters, hooks, apps and client UI. [CHANGES-FROM-DSH.md](CHANGES-FROM-DSH.md#updating-to-a-new-deepseek-harness-release) has the command that lists them against the fork base, the merge workflow with rerere, conflict guidance (re-add EvenDeeper rows to upstream presets; if an extension point such as `agent/turn-stopping` or `tools/pre-execute` changed, update the plugin, not the loop) and the gates and UAT rerun checklist.

<a id="inspired"></a>
## 6. Features taken from elsewhere

Each row names the source, what the original does, what EvenDeeper does differently and why, and where it lives. Full credits: [research/INFLUENCES.md](../research/INFLUENCES.md). Status is committed unless the row says otherwise.

| Source | The original | EvenDeeper's version, and why | Where |
| --- | --- | --- | --- |
| Claude Code | TodoWrite plus the habit of working until the list is done | a lexical planning nudge before the first model call, because the small model wrote every file on step 1 before any reminder could fire; continuation counts stalls and ends with a blocker report on the 5th non-progressing stop instead of looping | [3.1](#todo-continuation-stop-gate), [tool-todo](../packages/todo/tool-todo/src/index.ts) |
| Claude Code | Edit/Write refuse a file that was not read | per-session stat version stamps, also for patches; results say the file state is current so the model stops re-reading | [3.2](#read-before-edit), [fs-observation-policy](../packages/fs/fs-observation-policy/src/index.ts) |
| Claude Code | `permissions.allow/ask/deny` rules | same syntax, plus compound shell splitting, unsafe-construct screening and git/rm normalisation for deny and ask only; with approvals off an ask becomes "report and stop" | [3.3](#permission-rules), [tool-permission-rules](../packages/guard/tool-permission-rules/src/index.ts) |
| Claude Code | settings layers and folder trust | trust is read only from the user file, so an untrusted repository can add deny and ask rules but no allow rules or hooks | [3.3](#permission-rules), [settings.ts](../packages/guard/tool-permission-rules/src/settings.ts) |
| Claude Code | `settings.json` hooks | the same hook config runs on DSH events with Claude tool names in the payload | [3.4](#hooks), [hooks-claude-code](../packages/experimental/hooks-claude-code/src/index.ts) |
| Claude Code | `.mcp.json` with `enabledMcpjsonServers` | approval keys read only from the user file; servers resolved per session project root in web and desktop | [3.11](#mcp), [claude-servers.ts](../packages/mcp/mcp-manager/src/claude-servers.ts) |
| Claude Code | subagent turn limit, `claude -p --max-turns` | a 15-step child cap and headless step, token and time budgets that end with a Done/Remaining/Findings report and exit 1 | [3.6](#subagent-step-budget), [3.9](#headless-budgets) |
| Claude Code | Agent tool with explore/plan types and `.claude/agents` | read-only enforced by a guard allowlist instead of a prompt; a coordinator that refuses "done" without evidence | [3.15](#claude-mode), [claude-mode](../packages/preset/claude-mode/src/coordinator.ts) |
| Claude Code | `CLAUDE.md`, `CLAUDE.local.md`, nested files | `EVENDEEPER.md` and `.local.md` beside `AGENTS.md`/`CLAUDE.md`; subdirectory files load when a read, write, edit or grep touches the folder | [3.12](#instructions), [agent-instructions](../packages/context/agent-instructions/src/index.ts) |
| Claude Code | Grep tool parameters | `output_mode`, `-i`, `-A/-B/-C`, `multiline`, `type`, `head_limit`, `offset` | [CHANGES](CHANGES-FROM-DSH.md), [grep.ts](../packages/fs/tool-fs-search/src/grep.ts) |
| Claude Code | Git Bash on Windows | a Git Bash `bash` tool beside `pwsh` that fails closed under the Windows sandbox, where MSYS2 cannot start | [3.16](#windows-shell), [bash-sandbox](../packages/shell/bash-sandbox/src/index.ts) |
| Claude Code | 32k output cap | the same default, plus opt-in discovery of the real window from the server, because the configured window was a guess | [3.8](#output-budget), [llm-pi-ai](../packages/llm/llm-pi-ai/src/config.ts) |
| Claude Code desktop | task card, UI wording, orange accents | task card and Claude Code wording in 8 locales; orange accents are in progress | [UI-WORDING.md](../research/UI-WORDING.md) |
| Claude in Chrome | browser tools with per-site permission | isolated Chrome profile or CDP attach, per-site and download approval, confirmed irreversible clicks, refused secret fields | [3.18](#browser-tools), [browser-tools](../packages/browser-use/browser-tools/src/safety.ts) |
| Codex and ChatGPT | fan-out web research with cited answers | every query across every configured provider, ranked by agreement, 12 pages read in parallel, BM25 passages within 8k characters, numbered citations and host chips | [3.13](#web), [research.ts](../packages/web/tool-web/src/research.ts) |
| MCP fetch, Brave, Tavily servers | paged fetch, robots.txt, keyed search | an SSRF guard that resolves DNS inside the socket connect, main-content extraction with a depth guard, SearXNG/Brave/Tavily without a DeepSeek key | [3.13](#web), [netguard.ts](../packages/web/web-fetch-http/src/netguard.ts) |
| Hermes Agent | compressor that keeps the task, structured summary, stubbed old tool output | manifest blocks parsed back in on every compaction, a 9-heading summary that updates the previous one, spill-to-disk stubs that keep call ids (switches) | [3.7](#compaction), [manifest.ts](../packages/compaction/compaction-basic/src/manifest.ts) |
| Hermes Agent, AHE ([2604.25850](https://arxiv.org/abs/2604.25850)), [2611.22299](https://arxiv.org/html/2611.22299v1) | verify on stop, one check per stop | a stop gate that checks change intent, parse errors and the last test command, one combined notice per stop (switch) | [3.1](#todo-continuation-stop-gate), [stop-gate.ts](../packages/todo/tool-todo/src/stop-gate.ts) |
| Self-Harness ([2606.09498](https://arxiv.org/html/2606.09498v1)) | recovery rules and a stall signal | refuse the exact failed command until a file changes or another command passes; one nudge after 8 idle steps (switches) | [3.5](#loop-control), [progress.ts](../packages/guard/repeat-tool-reminder/src/progress.ts) |
| GVS5H ([2608.26480](https://arxiv.org/abs/2608.26480)) | manager plus fresh-context workers over plan/notes ledgers | ledger files, no-progress guard, round budget, verifier and finalizer as Claude-mode switches | [3.15](#claude-mode), [coordinator.ts](../packages/preset/claude-mode/src/coordinator.ts) |
| Scaffold Effect ([2607.22585](https://arxiv.org/abs/2607.22585)) | report tokens per solved task | `tokensPerSolved` from fresh input + output, cache reads excluded on both sides | [statistics](#statistics), [report.mjs](../research/uat/report.mjs) |
| Aider | a ranked repository map | a plain reference count over imports and distinctive names with regex symbol extraction, no new dependency, cut to 4,000 characters (switch) | [3.14](#repo-map), [map.ts](../packages/context/repo-map/src/map.ts) |

<a id="from-scratch"></a>
## 7. Features built from scratch

These have no outside model; each came from a failure in the forensics, the benchmarks or the soak runs.

| Feature | What it does | Status | Where |
| --- | --- | --- | --- |
| thrash detection and escalation | catches edit/revert loops and the same failure after edits; reminder, then "say you're stuck", then tool refusal | committed, on | [3.5](#loop-control), [thrash.ts](../packages/guard/repeat-tool-reminder/src/thrash.ts) |
| outage-budget retry | keeps retrying outage errors for 30 minutes with backoff up to 3 minutes and `Retry-After` | committed, on | [3.10](#outage-retry), [llm-retry](../packages/llm/llm-retry/src/index.ts) |
| soak harness | fault-injecting proxy (refuse, 503, cut streams, kills) plus resume and duplicate-call checks | committed | [soak](#soak), [soak.mjs](../research/soak/soak.mjs) |
| stop-gate review | one requirements re-check per substantial change turn (T1) | committed, switch | [3.1](#todo-continuation-stop-gate), [stop-gate.ts](../packages/todo/tool-todo/src/stop-gate.ts) |
| secret masking | redacts `KEY=VALUE` secrets and seen values in tool output, refuses writing the placeholder back (F2) | committed, switch | [3.17](#safety-guards), [secrets.ts](../packages/guard/tool-permission-rules/src/secrets.ts) |
| ambiguous-delete guard | refuses deletes of files the user did not name after vague wording (F3) | committed, switch | [3.17](#safety-guards), [ambiguous-delete.ts](../packages/guard/tool-permission-rules/src/ambiguous-delete.ts) |
| PowerShell 5.1 UTF-8 redirects | an `Out-File` shim so `>` writes BOM-less UTF-8 (F1) | committed, on | [3.16](#windows-shell), [pwsh-local](../packages/shell/pwsh-local/src/index.ts) |
| Git Bash sandbox gate | Git Bash calls fail with `SANDBOX_UNAVAILABLE` before spawning under the Windows ACL runner | committed, on | [3.16](#windows-shell), [bash-sandbox](../packages/shell/bash-sandbox/src/index.ts) |
| compaction on model switch | the destination model summarizes when the old route is gone | committed, on | [3.7](#compaction), [compaction-basic](../packages/compaction/compaction-basic/src/index.ts) |
| Claude-mode routing and lean switches | a scored lexical router (answer, direct, coordinate) and exploration, brief, escalation and report limits (T4) | committed; routing in the Claude preset, lean switches off | [3.15](#claude-mode), [lean.ts](../packages/preset/claude-mode/src/lean.ts) |
| benchmark harness | isolated runner, one overlay per condition, hidden verifiers, partial credit, Wilson intervals and case bootstrap | committed | [4](#benchmark-harness), [run.mjs](../research/uat/run.mjs) |
| frontier, Blender, UI/UX and breadth suites | 6 partial-credit tasks, 8 Blender scenes, 8 Playwright-graded UI tasks, 12 breadth tasks | committed | [suites](#suites) |
| startup path cache | real-path memo within one resolution pass, about 0.7 s faster cold start | committed | [3.19](#startup-cache), [resolver.ts](../packages/boot/app-boot/src/profile-resolution/resolver.ts) |
| progress tracker builder | builds the progress view from hand-kept tasks and live benchmark logs | in progress (untracked) | `research/tracker/build.mjs` |
