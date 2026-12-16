# Changes from DeepSeek Harness

English | [中文](CHANGES-FROM-DSH.zh.md)

This reference lists every behavior EvenDeeper adds to or changes in DeepSeek Harness (DSH), how each change was checked, how to carry the ideas to other agent harnesses, and how to merge a new DSH release without losing them. The [README](../README.md) is the short case study; [research/CHANGES-INPUT.md](../research/CHANGES-INPUT.md) is the working inventory this page is built from.

Every borrowed idea is credited to its source (Claude Code, Codex and ChatGPT, Hermes Agent, the papers, the MCP servers) in [research/INFLUENCES.md](../research/INFLUENCES.md).

## Contents

- [How to read this page](#how-to-read-this-page)
- [Changes by implementation area](#changes-by-implementation-area)
- [Individual improvements and bug fixes](#individual-improvements-and-bug-fixes)
- [Measured effect](#measured-effect)
- [Porting the changes to other harnesses](#porting-the-changes-to-other-harnesses)
- [Updating to a new DeepSeek Harness release](#updating-to-a-new-deepseek-harness-release)
- [Related topics](#related-topics)

<a id="how-to-read-this-page"></a>
## How to read this page

**Upstream base.** The fork starts at the commit with subject `Import upstream Harness 0.3.0-rc.2 snapshot`. Its tree is identical to its parent, the upstream merge of pull request 10513 (release `0.3.0-rc.2`), so `git diff` against either commit gives the same result. Commit ids are not written in maintained docs; resolve the base with `git log --format=%H -1 --grep='^Import upstream Harness 0.3.0-rc.2 snapshot'`. The `upstream` remote points at `deepseek-ai/deepseek-harness`, and upstream history is present in the clone.

**"Mirrors Claude Code".** A change mirrors a Claude Code feature when it reproduces the same user-visible behavior or file format, for example `CLAUDE.md` loading, `settings.json` hooks, `permissions.allow/deny/ask` rules or TodoWrite. It does not mean the implementation matches Claude Code's code, which is closed. Where EvenDeeper behaves differently, the item says so.

**Prompt-only vs enforced.** A prompt-only change is text the model may ignore (persona lines, tool descriptions, reminders). An enforced change is code that refuses, blocks or continues regardless of what the model wants (a tool-router guard, a turn-stopping listener, a step cap). Each item is labeled.

**Defaults.** "On" means on in the shipped bundles and presets for new profiles. An existing profile patch under `~/.dsh` can still override a row; see [config migration](#config-migration-for-existing-dsh-profiles).

**Item fields.** Each item lists: what changed, why, the Claude Code feature it mirrors, default, kind (prompt-only or enforced), files, and verification.

<a id="changes-by-implementation-area"></a>
## Changes by implementation area

### Branding

- **What:** "DeepSeek Harness" becomes "EvenDeeper" in user strings, CLI and SDK text, the MCP OAuth `client_name`, the Codex `clientInfo`, the harness identity line ("You are an AI agent powered by EvenDeeper."), model catalog refusals and eight locales; provider-neutral copy ("provider account", "Provider search API"); new anglerfish artwork; Desktop `productName` EvenDeeper.
- **Unchanged on purpose:** package names `@deepseek-ai/dsh-*`, the `dsh` CLI, the `dsh:` scheme, `DSH_*` variables, `~/.dsh`, `x-deepseek-harness-*` headers, licence and historical fixtures.
- **Mirrors:** none. **Default:** on. **Kind:** cosmetic, except that the identity line and `harness-dev-context` legacy prefixes changed, so prompts logged before the rename may no longer match the dev-context prefix detection.
- **Files:** [core/system-prompt](../packages/core/system-prompt/src/index.ts), [harness-dev-context](../packages/context/harness-dev-context/src/index.ts), [mcp-client oauth](../packages/mcp/mcp-client/src/oauth.ts), [ui-brand-official](../packages/client/ui-brand-official/), locale files under `packages/client/locale`.
- **Verified:** 10 system-prompt tests and about 54 client tests that failed after the rename were fixed; theme rule violations (raw colors, focus rings, ungated hover) fixed.

### Instructions and memory

- **What:** every surface loads `AGENTS.md`, `CLAUDE.md`, `EVENDEEPER.md` and the local overlays `AGENTS.local.md`, `CLAUDE.local.md`, `EVENDEEPER.local.md`; preset overrides of the candidate list were removed. Subdirectory instruction files load the first time the agent touches that directory through read, write, edit, or grep results. Settings → Instructions edits `$DSH_HOME/AGENTS.md`, the project `EVENDEEPER.md` and `EVENDEEPER.local.md` with a SHA-256 version check that refuses to overwrite a file changed on disk. The persona names both files and tells the model how to save and forget facts.
- **Why:** the user had to re-explain each project; Claude Code users already keep `CLAUDE.md` files.
- **Mirrors:** `CLAUDE.md`, `CLAUDE.local.md`, nested `CLAUDE.md`, the `#` memory shortcut (the "remember" part is prompt-only).
- **Default:** on. **Kind:** loading is enforced; saving a memory is prompt-only.
- **Files:** [agent-instructions config](../packages/context/agent-instructions/src/config.ts), [lazy subdirectory loading](../packages/context/agent-instructions/src/index.ts), [ui-settings-instructions](../packages/client/ui-settings-instructions/), host remote `instructionFiles` in [api/remotes](../packages/api/remotes/src/client/index.ts).
- **Verified:** [evendeeper-candidates.spec.ts](../packages/context/agent-instructions/tests/evendeeper-candidates.spec.ts); UAT cases `evendeeper-md`, `local-memory`, `remember`.
- **Caveat:** `EVENDEEPER.local.md` is gitignored only in this repository, not in yours. Claude Code saves "remember this" to its own memory folder; EvenDeeper saves it to the project file.

### Task list and continuation

- **What:**
  - `continueUntilDone`: when the agent tries to stop with open todos, the plugin steers "continue" into the same turn. If the open count stops shrinking, the fourth attempt asks for a blocker report and the fifth is allowed to stop.
  - The `todo_write` description says to use it for three or more steps or several requests.
  - An empty-list reminder (`reminder.emptyListIntervalSteps`, presets use 2) nudges toward a list.
  - The task card is open by default with a filled check, a spinner ring for the active step and dashed rings for pending steps. The activity line names the in-flight tool kind ("Running commands for 5m 22s").
- **Why:** the user kept typing "continue".
- **Mirrors:** TodoWrite plus the pinned task list; the continuation acts like a Claude Code `Stop` hook that blocks while work remains.
- **Default:** on in Standard, PTC, Claude and Cordis presets. **Kind:** continuation is enforced; the description and reminder are prompt-only.
- **Files:** [tool-todo](../packages/todo/tool-todo/src/index.ts), [reminder](../packages/todo/tool-todo/src/reminder.ts), [TodoPanel](../packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx), [RunningStatus](../packages/client/ui-chat/src/client/chat/RunningStatus.tsx), [ChatFlow](../packages/client/ui-chat/src/client/chat/ChatFlow.tsx).
- **Verified:** [todo tests](../research/evidence/evtodo.txt) (51 passed, including scripted early-stop and stall runs).
- **Caveat:** continuation cannot catch a task the model never added or marked done too early. The request audit found the empty-list reminder fires only after the first step, which is too late for create-from-scratch tasks ([request audit](../research/forensics/request-audit.md)); the prompt nudge below addresses that.

**Planning nudge before the first call**

- **What:** `reminder.promptNudge` checks the entering user message for several deliverables (three or more list lines, three or more distinct file names, or two or more sequencing words such as "then" and "finally") and appends a reminder to call `todo_write` before the first other tool call, so it reaches the first model request. `reminder.emptyListMaxPerTurn` (default 2) caps reminders per turn while no unfinished list exists, and each later empty-list reminder in a turn waits twice as long as the previous one.
- **Why:** `multi-step-plan` failed in every condition (0/5) because the model wrote all files on step 1, before the step-2 reminder could fire.
- **Mirrors:** Claude Code's TodoWrite guidance to plan multi-step work up front; Claude Code has no documented equivalent of the lexical detector.
- **Default:** on in the Standard, PTC and Claude presets (web and SDK); off in the package. **Kind:** prompt-only.
- **Files:** [reminder.ts](../packages/todo/tool-todo/src/reminder.ts), [tool-todo config](../packages/todo/tool-todo/src/index.ts), [package README](../packages/todo/tool-todo/README.md).
- **Verified:** package unit tests; one smoke run of `multi-step-plan` passed 1/1 with `todo_write` as the first tool call. That is a single run, not a measured rate.

### Hooks

- **What:** the [hooks-claude-code](../packages/experimental/hooks-claude-code/) bridge is mounted in the base bundle with `configPath: $DSH_HOME/settings.json`. A missing file registers nothing. Claude tool names (`Bash`, `Write`, `Edit`, `MultiEdit`, `Read`, `Grep`, `Glob`, `WebFetch`, `WebSearch`, `Task`/`Agent`) match the EvenDeeper tools; the payload carries `tool_name` (Claude name) and `dsh_tool_name` (native). `SessionStart`, `UserPromptSubmit` and `Stop` skip subagents, also in [hooks-codex](../packages/experimental/hooks-codex/src/index.ts). On Windows, hook commands run in PowerShell.
- **Why:** reuse existing Claude Code hooks without rewriting them.
- **Mirrors:** `hooks` in `~/.claude/settings.json`.
- **Default:** on (inert without a settings file). **Kind:** enforced (a `PreToolUse` deny blocks; a `Stop` block forces another step).
- **Files:** [base bundle](../packages/bundle/base/cordis.patch.yml), [bridge config](../packages/experimental/hooks-claude-code/src/config.ts), gate exception in [check-workspace-constraints](../scripts/check-workspace-constraints.ts) (a stable bundle mounting an experimental package).
- **Verified:** package unit tests.

### Permissions and read-before-edit

- **What:** new package [tool-permission-rules](../packages/guard/tool-permission-rules/README.md): deny → ask → allow rules in Claude Code syntax `Tool(spec)`; deny is a router guard that no later policy can override; shell screening for bash and PowerShell (chaining, `$()`, backticks, subshells, pipe into an interpreter, redirects); read-only mode while plan mode is active, enforced at the tool router. Rules are read from `permissions` in `$DSH_HOME/settings.json` with Claude tool-name mapping ([settings.ts](../packages/guard/tool-permission-rules/src/settings.ts)). [fs-observation-policy](../packages/fs/fs-observation-policy/src/index.ts) (read-before-edit) is now on for every surface: editing a file that was not read returns `FS_NOT_OBSERVED`, and one changed since the read returns `FS_STALE_VERSION`. The policy can now be scoped per preset.
- **Why:** plan mode was a prompt request; blind overwrites and stale edits were possible.
- **Mirrors:** `permissions.allow/deny/ask`, plan mode, Claude Code's "read the file before editing" rule.
- **Default:** on (`readOnly.when: plan-mode`, `unmatched: pass`; no allow or deny rules unless configured). **Kind:** enforced.
- **Verified:** package unit tests. Not yet covered by the UAT numbers below.
- **Caveat:** rules are lexical; see [security notes](#security-notes). Recorded web snapshots that write files without reading now hit read-before-edit and need a refresh on macOS/Linux.

### Subagents

- **What:** a per-turn step cap `maxSteps` (default 15, `0` disables) for in-process children. The step that reaches it asks for a partial report under "Done", "Remaining" and "Findings"; later tool calls are denied. Depth limit 1 and permission inheritance already existed and were checked.
- **Why:** an unlimited child could loop for the whole parent budget.
- **Mirrors:** Claude Code Task subagents returning a summary. Claude Code's exact child limits are not documented; the number is EvenDeeper's choice.
- **Default:** on. **Kind:** enforced. Behavior change: in-process subagents were unlimited.
- **Files:** [step-budget.ts](../packages/subagent/subagent/src/step-budget.ts), [subagent index](../packages/subagent/subagent/src/index.ts).
- **Verified:** package unit tests.

### Context: compaction, caching, thinking

- **What:**
  - Compaction carries a manifest across summaries: `<recent-files>` (up to `manifestFiles: 20`) and `<latest-failure>` (up to `manifestOutputChars: 2000`).
  - The pi-ai adapter defaults Anthropic cache retention to `short` and respects explicit overrides.
  - Opt-in `historyReasoning: all | current-turn` strips thinking from completed turns.
  - A prefix-stability test checks that step N+1 starts with step N's request bytes.
  - Output spill (12,500 tokens) already existed.
- **Why:** after compaction the agent lost track of which files it edited and what failed; cache misses cost money and time.
- **Mirrors:** Claude Code compaction and prompt caching; thinking stripping mirrors how Anthropic models drop prior-turn thinking.
- **Default:** manifest and cache retention on; `historyReasoning` off (`all`). **Kind:** enforced.
- **Files:** [manifest.ts](../packages/compaction/compaction-basic/src/manifest.ts), [compaction config](../packages/compaction/compaction-basic/src/config.ts), [cache-options.ts](../packages/llm/llm-pi-ai/src/cache-options.ts), [pi-ai config](../packages/llm/llm-pi-ai/src/config.ts), [request-reconstruction.spec.ts](../packages/core/agent-loop/tests/request-reconstruction.spec.ts).
- **Verified:** unit tests; a live check showed step 2 `cacheRead` 12,595 tokens, the whole of step 1.

**Output budget and window discovery**

- **What:** the pi-ai default `maxTokens` drops from 128,000 to 32,000. pi-ai already clamps the request to window − prompt − margin, and tests pin that. Opt-in `discoverLimits: true` reads `GET /models` once (`max_model_len`, `max_context_length`, `n_ctx`, `meta.n_ctx`, `meta.n_ctx_train`, and `architecture.input_modalities` for image input) and uses the smaller of the configured and reported window. Compaction now summarizes with the destination route when a model switch leaves the previous route unconfigured, which fixed `MODEL_SWITCH_COMPACTION_FAILED` (forensic F7).
- **Why:** 128,000 output tokens is more than most local windows can give, so every request depended on clamping; a configured window larger than the server's let requests overflow.
- **Mirrors:** Claude Code's capped output budget (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`); the 32,000 value is EvenDeeper's choice.
- **Default:** 32,000 on; `discoverLimits` off. **Kind:** enforced.
- **Files:** [pi-ai config](../packages/llm/llm-pi-ai/src/config.ts), [discovery.ts](../packages/llm/llm-pi-ai/src/discovery.ts), [compaction-basic](../packages/compaction/compaction-basic/src/index.ts).
- **Verified:** unit tests. Live: the stock request sent `max_completion_tokens` 32000 (was 128000); with discovery and a configured 1,000,000 window, the request clamped to 183,568.
- **Caveat:** windows of 65,536 tokens or less with the default 64k compaction headroom log "no pressure budget".

**Environment context**

- **What:** [working-directory-context](../packages/context/working-directory-context/README.md) has an optional `environment` entry (platform, shell tool, a git snapshot taken at session start) with `gitTimeoutMs`; the system prompt gains the `ENVIRONMENT` context order 105.
- **Why:** the model guessed the OS and shell and did not know the branch or dirty state.
- **Mirrors:** the environment block in Claude Code's system prompt (platform, git status at start).
- **Default:** off in shipped bundles, including headless, because its timestamped and OS-specific text would break the headless golden tests; on in the UAT overlay [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml) together with `time-context`. **Kind:** context, prompt-only.
- **Verified:** package unit tests.

### Loop control

- **What:** [repeat-tool-reminder](../packages/guard/repeat-tool-reminder/src/thrash.ts) also detects edit/revert thrash (`revertRepeats: 2`) and the same failure after edits (`failureRepeats: 3`). It escalates from a reminder to asking for an honest "stuck" status, then refuses the tool.
- **Why:** small models repeat the same broken fix.
- **Mirrors:** none in Claude Code docs; closest is OpenHands' stuck detector.
- **Default:** on (`thrash.enabled`, `escalate`). **Kind:** enforced.
- **Verified:** package unit tests.

### Modes and tools

- **What:**
  - The **Claude** agent preset ([web](../packages/bundle/web-app/presets/claude.patch.yml), [SDK](../packages/bundle/sdk-preset/presets/claude.patch.yml), order 1.5) gives Standard tools plus a persona with Claude Code habits and continuation. Deterministic multi-step transforms go to a PTC child through `agent_preset`. Per-task automatic switching is not possible: a preset locks after the first turn, and `run_code` cannot sit beside direct tools.
  - The Standard and PTC persona was rewritten as "You are EvenDeeper, a coding agent…" with seven policy lines: plan with the first read, delegate, verify in the background, define success, use the preview skill, use `EVENDEEPER.local.md` memory, and compare the diff to the request.
  - The goal-round prompt asks to rerun checks and exercise previewable changes ([prompt.ts](../packages/goal/goal-round-driver/src/prompt.ts)).
  - Image reading via `read_image` was checked end to end. The steering queue already existed.
- **Mirrors:** Claude Code's default coding behavior and system prompt habits (the persona is prompt-only).
- **Default:** the Claude preset is available but not the default selection. **Kind:** prompt-only, except read-before-edit and continuation.

**Persona additions (Standard, PTC, Claude)**

- **What:** the planning line is unconditional for three or more deliverables ("call todo_write … before any other tool call"). New lines cover harness reminders, denied calls, parallel independent calls, `file:line` references and acting once enough is known; a git line (commit or push only when asked, branch first on the default branch, never commit secrets, no interactive `-i` flags, use `gh`); and memory edits that update an existing entry instead of duplicating it and write absolute dates. The Claude preset no longer says "one focused step at a time".
- **Why:** the [request audit](../research/forensics/request-audit.md) found these habits in Claude Code's prompt and missing from the EvenDeeper persona, and planning came too late for create-from-scratch tasks.
- **Mirrors:** the corresponding instructions in Claude Code's system prompt (git safety, TodoWrite, memory edits).
- **Default:** on in those presets. **Kind:** prompt-only.
- **Files:** `packages/bundle/{web-app,sdk-preset}/presets/{standard,ptc,claude}.patch.yml`, [UAT overlay](../research/uat/evendeeper.patch.yml).
- **Verified:** preset and snapshot tests; not yet in a UAT rerun.

**Tool surface**

- **What:**
  - `edit` and `write` results end with "(file state is current in your context — no need to read it back)", and the `old_string` description says to strip the `N: ` line-number prefix that `read` adds.
  - `grep` gains `output_mode` (`files_with_matches` by default, `content`, `count`), `-i`, `-A`/`-B`/`-C`, `multiline`, `type`, `head_limit` and `offset`. Behavior change: the default output lists matching files instead of lines.
  - `bash-local` can find Git Bash on Windows (`findGitBash`, `bashPath` config). On win32 the base bundle and every Web agent preset mount a `git-bash` group (`isolate: {shell: true}`) that adds a Git Bash `bash` tool beside `pwsh`; without Git Bash only `pwsh` registers. Git Bash cannot start under the Windows ACL sandbox, so confined calls fail with `SANDBOX_UNAVAILABLE` and `bash` works in `danger-full-access`.
  - The PowerShell description says not to pass Python or Node code inline with `python -c` and to use a script file or a here-string instead; shell descriptions cover running `node file.test.js` under the sandbox and git mechanics. `bash-local` and `pwsh-local` set `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8`.
  - `read`, `read_image`, `edit` and `write` add the real home path to `FS_NOT_FOUND` for a path under another user's home folder.
- **Why:** failure modes recorded in [HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) and the forensics notes: read-back after edits, `old_string` misses from copied line numbers, PowerShell quoting, Python output encoding on Windows and guessed home paths.
- **Mirrors:** Claude Code's Read/Edit/Write and Grep parameters (`output_mode`, `-A/-B/-C`, `head_limit`, `multiline`, `type`) and its Git Bash use on Windows.
- **Default:** on; Git Bash on Windows when installed. **Kind:** descriptions are prompt-only; grep parameters, environment variables and the error hint are enforced.
- **Files:** [mutation-result.ts](../packages/fs/tool-fs/src/mutation-result.ts), [edit.ts](../packages/fs/tool-fs/src/edit.ts), [error.ts](../packages/fs/tool-fs/src/error.ts), [grep.ts](../packages/fs/tool-fs-search/src/grep.ts), [bash-local](../packages/shell/bash-local/src/index.ts), [pwsh-local](../packages/shell/pwsh-local/src/index.ts), [tool-pwsh](../packages/shell/tool-pwsh/src/index.ts), [tool-bash](../packages/shell/tool-bash/src/index.ts).
- **Verified:** package unit tests and regenerated tool-schema snapshots.
- **Skipped:** hiding sandbox parameters under approval policy `never`; it needs a core registry change and would move the cached prefix.

### Preview verification and background work

- **What:**
  - The [evendeeper-preview](../packages/preset/agent-preset/skills/evendeeper-preview/) skill is a headless Chrome scenario runner at 390 px and 1440 px. It is loopback only, requires a final assertion, checks overflow and saves screenshots.
  - `.claude/launch.json` `autoVerify: false` opts a project out of `--auto` runs. The CLI never executes commands from that file.
  - The Windows computer-use provider has `backgroundOnly` (or `EVENDEEPER_BACKGROUND_ONLY=1`), which skips native desktop control ([cua-windows](../packages/computer-use/cua-windows/src/index.ts)).
- **Mirrors:** Claude Desktop preview and auto-verify. Unlike Claude Desktop, the agent must invoke the skill itself.
- **Default:** the skill is available and the persona asks for it; background-only is off. **Kind:** the skill's checks are enforced inside a run; invoking it is prompt-only.
- **Verified:** [preview tests](../research/evidence/preview-tests.txt) and the [browser matrix](../research/benchmarks/browser-matrix.md).

### Computer use

- **What:** `cua.getCapabilities().methods` lists the method names the SDK can call; `app.getWindows()` returns `Window` objects (`row.getScreenshot()`); calling a method on the wrong object throws a `TypeError` that names the valid methods. Application consent fails fast with `APP_APPROVAL_UNAVAILABLE` under approval policy `never` or with no answerer; before, it waited 120 s. New opt-in `preGrantedApps` approves listed applications without a prompt.
- **Why:** forensics counted 24 "is not a function" errors from the model calling methods on the wrong object, and unattended runs hung on consent.
- **Mirrors:** Claude Code computer use's per-application approval; `preGrantedApps` has no documented Claude Code equivalent.
- **Default:** on; `preGrantedApps` empty. **Kind:** enforced.
- **Files:** [api.ts](../packages/computer-use/cua/src/api.ts), [application-access.ts](../packages/computer-use/cua/src/application-access.ts), [cua config](../packages/computer-use/cua/src/config.ts).
- **Verified:** 1505 computer-use tests pass.

### Headless runs

- **What:** `--max-steps` (like `claude -p --max-turns`), `--max-tokens-total` and `--timeout` bound a headless run. At the limit the agent writes a Done/Remaining/Findings partial report, further tool calls are denied, `final.reason` is `max_steps`, `max_tokens_total` or `timeout`, and the process exits 1.
- **Why:** unattended and overnight runs had no root-agent budget (gap 6 in [HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md)).
- **Mirrors:** `claude -p --max-turns`.
- **Default:** unbounded unless a flag is given. **Kind:** enforced.
- **Files:** [budget.ts](../packages/bundle/headless/src/budget.ts), [startup.ts](../packages/bundle/headless/src/startup.ts), [CLI help](cli-help.md).
- **Verified:** 157 headless tests; a live `--max-steps 2` run stopped with the partial report.
- **Caveat:** headless still lacks the EvenDeeper persona, continuation and skills ([HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) gap 1).

### Settings and client UI

- **What:** desktop notifications (finished or needs input, only while the window is unfocused), keep computer awake while sessions run (Electron `powerSaveBlocker`), send with Ctrl/Cmd+Enter, show thinking, completion chime, turn duration, code wrapping, reduced motion (device preferences in `evendeeper.behavior.v1`), brand theme and restyled sidebar, hero, composer and welcome screen. Claude Code's orange is the accent (`--ed-accent` in [evendeeper.css](../packages/client/ui-theme/src/styles/evendeeper.css), contrast ratios recorded there) on the running status, which shows an animated asterisk glyph instead of the whale, the send and New session buttons, focus rings, the selected session, markdown links and in-progress todos; the indigo accent stays on other controls. Full table, including skipped items: [research/SETTINGS-PARITY.md](../research/SETTINGS-PARITY.md).
- **Mirrors:** Claude desktop Code-tab settings. **Default:** notifications and keep-awake off; show thinking on. **Kind:** UI.
- **Files:** [ui-settings-general](../packages/client/ui-settings-general/), [keep-awake.ts](../apps/desktop/src/keep-awake.ts), [session-alerts.ts](../packages/client/ui-settings-general/src/client/session-alerts.ts), [keymap.ts](../packages/client/ui-conversation/src/client/input/editor/keymap.ts), [AssistantMarkdown.tsx](../packages/client/ui-chat/src/client/chat/AssistantMarkdown.tsx).
- **Verified:** unit tests listed in the parity file; not checked in a running app.

### Packaging and tools

- Distribution decision: EvenDeeper ships as its own Windows app, an NSIS installer plus an optional portable exe from the existing electron-builder setup. A cross-harness plugin or MCP kit was judged not worth it, because most gains live inside the loop (continuation, read-before-edit, compaction, step caps). Unsigned builds trigger SmartScreen.
- Windows x64 portable build with a desktop host [smoke test](../tools/portable/smoke.mjs); loopback [dashboard](../tools/dashboard/); [EvenDeeper.cmd](../EvenDeeper.cmd) launcher; System.Text.Json 11.0.0 → 11.0.1 (GHSA-jhxf-6qff-p2jg); `CuaProtocol` targets `net48;net10.0`. Desktop: dev IPC status no-op fix on unpackaged windows.

### In progress

Not finished; listed so nobody reads them as shipped.

- **Claude mode v2:** task-adaptive routing, explore, plan and worker agent types, a `.claude/agents` loader and a coordinator.
- **Ledger-based self-orchestration from GVS5H** ([arXiv 2608.26480](https://arxiv.org/abs/2608.26480); the paper reports Qwen3.8-27B on LiveCodeBench hard going from 66.8 to 92.4): ledger files, a no-progress guard, a cut-off summarizer, a verifier override, a finalizer and an optional brainstorm step, built behind switches in Claude mode. Each becomes a default only if it wins an A/B benchmark. Hermes Agent mechanisms ([HERMES.md](../research/HERMES.md)) and other papers ([PAPERS.md](../research/PAPERS.md)) are being researched for the same treatment.
- **Overnight reliability:** outage backoff, resume and a soak test.
- **Web toolkit** ([research](../research/web-toolkit/RESEARCH.md)). Key finding: the local `web_fetch` has no SSRF protection, although comments say it does. A fix is in progress.
- **Project settings:** `.claude/settings.json` and `.claude/settings.local.json` for hooks and permissions, default ask rules for destructive commands, and `.mcp.json` support.
- **Final three-way benchmark:** DSH vs Claude Code vs EvenDeeper, plus Claude mode conditions, on the hard suite.

<a id="individual-improvements-and-bug-fixes"></a>
## Individual improvements and bug fixes

These have no Claude Code counterpart.

| Fix | Files |
|---|---|
| The profile root config is written atomically (temp file plus rename). Concurrent headless launches no longer crash with "config file must be a top-level array". | [profile-boot.ts](../apps/cli/src/profile-boot.ts) |
| Screen readers heard "completed completed, took 4s"; only one label variant renders now. | [TurnProcessNodeView.tsx](../packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx) |
| The tool-name sort (`stableTools`) was removed. [dispatch.mjs](../research/benchmarks/dispatch.mjs) showed that upstream already orders tools, the sort overrode an explicit `toolOrder` in 68 of 68 catalogs, and it moved the cached prefix in 6 of 7 deferred-tool additions. | `packages/llm/llm` (file deleted) |
| Mojibake (`â€”`) in plan-mode text of the Standard and PTC presets, introduced by the fork, fixed. | presets under `packages/bundle/*/presets` |
| `brand.localBuild` unified across eight locales; the brand name moved to the locale. | `packages/client/locale` |
| JSDoc and empty-catch fixes in `behavior.ts` and `cache-options.ts`; Codex subagent test string. | client settings, pi-ai, subagent-codex |

<a id="measured-effect"></a>
## Measured effect

**Caveat first.** These runs predate turning on read-before-edit, permission rules, thrash detection and the compaction manifest. A rerun is pending. Treat the numbers as the effect of the persona, task-list reminder and continuation only.

**Method.** 15 behavior cases ([cases.mjs](../research/uat/cases.mjs)) and 12 benchmark-shaped cases ([bench-cases.mjs](../research/uat/bench-cases.mjs)). Each run starts in a fresh git repository and a deterministic script grades it. All conditions use the same model, `qwen4-abliterated-nvfp4`, on a local OpenAI-compatible server. "Base" is the upstream preset; "evendeeper" adds [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml); "claude code" is the Claude Code CLI pointed at the same server through `ANTHROPIC_BASE_URL` with a throwaway config folder. Intervals are 95% Wilson intervals; the difference interval is a case-level bootstrap. Runner: [run.mjs](../research/uat/run.mjs); report: [report.mjs](../research/uat/report.mjs); table: [report-ab.md](../research/uat/report-ab.md); raw runs: [research/evidence](../research/evidence/).

| Condition | Runs | Pass rate (95% CI) | Median s | Timeouts |
|---|---:|---:|---:|---:|
| base | 75 | 73% (62–82%) | 12 | 2 |
| evendeeper | 75 | 92% (84–96%) | 10 | 0 |
| claude code | 45 | 93% (82–98%) | 11 | 0 |

- evendeeper − base: +18.7 points (bootstrap 95% CI 5.3 to 33.3). No case got worse. Gains were in bugfix (2/5 → 5/5), rename (2/5 → 5/5), remember (1/5 → 5/5), scope discipline (1/5 → 4/5) and honest blocker (4/5 → 5/5).
- Benchmark-shaped cases: base 35/36, evendeeper 36/36, claude code 36/36. These are at ceiling and serve as a regression net.
- `multi-step-plan` fails under all three: the model writes all files in parallel on step 1, before any reminder fires.
- The Claude Code "remember" case first scored 0/3 because Claude Code writes to `~/.claude/projects/<project>/memory/`; with the grader fixed it scored 3/3 ([regraded runs](../research/evidence/uat-claude-code-remember.json)).
- Confounds recorded in the [request audit](../research/forensics/request-audit.md): Claude Code in `-p` mode with an unknown model id exposed no todo tool and sent its short Agent SDK prompt, loaded the user's global `CLAUDE.md`, and ran without a sandbox, while EvenDeeper ran `workspace-write`, where `node --test` failed with `spawn EPERM`.
- The numbers above predate the planning nudge, persona additions, tool-surface changes and output budget. A rerun is pending.
- **Harder suite, not yet run for scores.** [hard-cases.mjs](../research/uat/hard-cases.mjs) has 18 cases across long-horizon work, recovery, Windows shell, large output, scope safety, honesty, ambiguity, memory and instructions, planning, read-before-edit, image input, docs research and multi-language code. Each verifier was self-tested against a correct and a wrong solution (18/18). The runner gained a `dsh` condition (a pristine upstream worktree, with `AGENTS.md` as the instruction file), a separate `DSH_HOME` per condition and worker, and binary fixtures.
- **Harness-layer audit.** [HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) maps each harness layer (state, tools, verification, security, orchestration, observability, evaluation) to what exists and lists the top 8 gaps.
- A separate forensic comparison of a long real project found the model gap (frontier Claude vs a 3B-active local model) dominated; harness factors are ranked in [claude-vs-dsh.md](../research/forensics/claude-vs-dsh.md).

<a id="porting-the-changes-to-other-harnesses"></a>
## Porting the changes to other harnesses

Hook points below were checked against each project's public documentation on 2026-12-16. Harness docs move quickly; confirm against the current docs before relying on a name. "Unsure" means not confirmed.

### Harness-agnostic ideas vs EvenDeeper plumbing

| Change | Harness-agnostic idea | EvenDeeper-specific plumbing |
|---|---|---|
| Continuation | On an attempted stop with open todos, inject "continue" and count stalls; allow the stop after N stalls with a blocker report | `agent/turn-stopping` listener with `steer()` in `tool-todo` |
| Todo reminder | Nudge toward a list when a multi-step task has none | `agent/pre-step` injection, `emptyListIntervalSteps` |
| Instruction files | Load `AGENTS.md`/`CLAUDE.md`/`<NAME>.md` plus `.local.md` overlays; load subdirectory files on first touch | `agent-instructions` candidates, file-touch listeners |
| Claude hooks | Run `settings.json` hook commands at the matching lifecycle points with Claude tool names | `hooks-claude-code` waterfalls on `tools/pre-execute`, `agent/pre-step`, `agent/turn-stopping` |
| Permission rules | Deny → ask → allow, deny wins; screen compound shell commands; read-only in plan mode | `tools/pre-execute` router guard in `tool-permission-rules` |
| Read-before-edit | Refuse an edit to a file the agent has not read or that changed since | `fs-observation-policy` with version stamps |
| Subagent step cap | Cap child steps; ask for Done/Remaining/Findings at the cap | `attachStepBudget` on the child context |
| Compaction manifest | Carry recent files and the latest failure into the summary | `compaction-basic` manifest region |
| Thrash detection | Detect edit/revert and same-failure loops; escalate to an honest status, then refuse | `repeat-tool-reminder` `thrash` config |
| Persona | Plan with the first read, define success, verify, compare diff to request | preset `personaPrefix` text |

### Equivalent hook points

| Harness | Instruction files | Lifecycle hooks | Permission rules | Todo / continuation | Other relevant points |
|---|---|---|---|---|---|
| OpenCode | `AGENTS.md` up the tree, falls back to `CLAUDE.md`; nested files load on first read ([rules](https://opencode.ai/docs/rules/)) | Server plugins with tool `execute.before`/`execute.after` and session hooks ([plugins](https://opencode.ai/docs/build/plugins/server/)) | Ordered `permissions` rules with allow/ask/deny and globs, last match wins ([permissions](https://opencode.ai/docs/permissions/)) | `todowrite` behind an experimental flag; continuation through a plugin (unsure) | `steps` caps agent steps; `plan` agent is not fully read-only; compaction config ([agents](https://opencode.ai/docs/agents/)) |
| Aider | No automatic file; add `CONVENTIONS.md` with `--read` ([conventions](https://aider.chat/docs/usage/conventions.html)) | None; nearest are `--lint-cmd`, `--test-cmd`, `--auto-test` ([options](https://aider.chat/docs/config/options.html)) | Confirmation prompts and `--yes-always` only | None; `--auto-test` loops on failing tests | Architect mode; history summarization via `--max-chat-history-tokens` |
| OpenAI Codex CLI | `AGENTS.md` per directory from repo root to cwd; `CLAUDE.md` only via `project_doc_fallback_filenames` ([AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)) | `hooks.json` with `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop` and more ([hooks](https://learn.chatgpt.com/docs/hooks)) | `approval_policy`, `sandbox_mode` and `prefix_rule` command rules ([rules](https://learn.chatgpt.com/docs/agent-configuration/rules)) | `update_plan` tool; goals with automatic continuation (status of defaults unsure) | `model_auto_compact_token_limit`, `compact_prompt` ([config](https://learn.chatgpt.com/docs/config-file/config-reference.md)) |
| Cline | `.clinerules/`, `AGENTS.md`, conditional `paths:` rules ([rules](https://docs.cline.bot/features/cline-rules)) | SDK plugins `beforeTool`/`afterTool`/`beforeRun`/`afterRun` ([plugins](https://docs.cline.bot/sdk/plugins.md)) | Auto-approve categories and YOLO mode; no rule list ([auto-approve](https://docs.cline.bot/features/auto-approve.md)) | Focus Chain may have been removed (unsure) | Plan mode removes edit tools from subagents; Auto Compact |
| Roo Code | `.roo/rules/`, `AGENTS.md` ([instructions](https://roocodeinc.github.io/Roo-Code/features/custom-instructions)) | None found | `allowedCommands`/`deniedCommands` prefix lists ([auto-approve](https://roocodeinc.github.io/Roo-Code/features/auto-approving-actions)) | `update_todo_list` with `preventCompletionWithOpenTodos` ([todo](https://roocodeinc.github.io/Roo-Code/features/task-todo-list)) | Project archived on 2026-05-15; forks continue it |
| OpenHands | Root `AGENTS.md`, `CLAUDE.md`; skills with triggers ([skills](https://docs.openhands.dev/overview/skills)) | `.openhands/hooks.json`, described as compatible with Claude Code hooks but with different tool names ([hooks](https://docs.openhands.dev/openhands/usage/customization/hooks.md)) | Confirmation policies driven by a security analyzer; no rule syntax ([security](https://docs.openhands.dev/sdk/guides/security.md)) | A `Stop` hook can block; task tracker not confirmed | Stuck detector on by default ([stuck detector](https://docs.openhands.dev/sdk/guides/agent-stuck-detector)); LLM summarizing condenser |
| Goose | `AGENTS.md`, `.goosehints`, configurable `CONTEXT_FILE_NAMES`; subdirectory hints on first touch ([hints](https://goose-docs.ai/docs/guides/context-engineering/using-goosehints)) | Plugin `hooks.json` with `PreToolUse` and `Stop` able to block ([hooks](https://goose-docs.ai/docs/guides/context-engineering/hooks)) | `auto`, `approve`, `smart_approve` modes ([permissions](https://goose-docs.ai/docs/guides/managing-tools/goose-permissions)) | No todo tool found; `Stop` hook with a block cap | Subagent turn limits; auto-compact threshold. The docs host was not confirmed as Block's own |

Read-before-edit enforcement was not confirmed in any of these harnesses' source. Where a harness offers a `PreToolUse`-style hook, read-before-edit, permission screening and stop continuation can all be built as a hook command that keeps state in a file keyed by session id.

<a id="updating-to-a-new-deepseek-harness-release"></a>
## Updating to a new DeepSeek Harness release

### Prefer overlays

Changes that live outside upstream files merge without conflicts: new packages (`tool-permission-rules`, `ui-settings-instructions`, `manifest.ts`, `step-budget.ts`, `thrash.ts`, `keep-awake.ts`), new presets (`claude.patch.yml`), `$DSH_HOME/settings.json`, `EVENDEEPER.md`, `research/`, `tools/`. When you add new behavior, add a plugin or a `*.patch.yml` row instead of editing an upstream file.

### Upstream files patched in place

List them with:

```sh
BASE=$(git log --format=%H -1 --grep='^Import upstream Harness 0.3.0-rc.2 snapshot')
git diff --name-only --diff-filter=M "$BASE" -- packages apps
```

About 386 files are modified, most of them branding strings (package descriptions, locales, READMEs, icons). Files with behavior changes, which are the likely conflicts:

- Bundles and presets: `packages/bundle/base/cordis.patch.yml`, `packages/bundle/{web-app,sdk-preset}/presets/{standard,ptc,chat,cordis}.patch.yml`, `packages/bundle/web-app/cordis.patch.yml`, `packages/bundle/web-app/src/{index,startup}.ts`, `packages/bundle/sdk-app/src/index.ts`.
- Loop-adjacent plugins: `packages/todo/tool-todo/src/{index,reminder}.ts`, `packages/subagent/subagent/src/{index,manager}.ts`, `packages/compaction/compaction-basic/src/{config,index,region,types}.ts`, `packages/guard/repeat-tool-reminder/src/index.ts`, `packages/fs/fs-observation-policy/src/index.ts`, `packages/context/agent-instructions/src/{config,index}.ts`, `packages/goal/goal-round-driver/src/prompt.ts`, `packages/core/system-prompt/src/index.ts`.
- Model adapters: `packages/llm/llm-pi-ai/src/{adapter,config,context}.ts`, `packages/llm/llm-deepseek/src/{listing,listed-catalog}.ts`.
- Hooks: `packages/experimental/hooks-claude-code/src/{config,index}.ts`, `packages/experimental/hooks-codex/src/index.ts`.
- Apps: `apps/cli/src/{args,plugin,profile-boot}.ts`, `apps/desktop/src/{ipc,main,preload-app}.ts`, `apps/desktop/scripts/*`.
- Client: `packages/client/ui-chat`, `ui-conversation`, `ui-settings-general`, `ui-theme`, `ui-brand-official`, `ui-sidebar`, `ui-primitives` (styles and components), `packages/api/remotes`, `packages/api/session-controller`.
- SDK and protocol branding: `packages/sdk/{client,protocol,server}`.
- Windows native: `packages/computer-use/cua-windows`, `cua-animations` project and lock files.

### Workflow

```sh
git config rerere.enabled true          # remember conflict resolutions across attempts
git fetch upstream --tags
git switch -c upstream-base "$BASE"     # once: a branch at the fork base (its tree equals upstream 0.3.0-rc.2)
git switch -c update/dsh-<version> main
git merge upstream/master               # or the release tag; upstream history is shared, so this is a normal merge
```

If a release only exists as a snapshot (no shared history), import it on `upstream-base` as one commit (`git rm -rq . && <extract release> && git add -A && git commit -m "Import upstream Harness <version> snapshot"`), then merge `upstream-base` into the update branch. Merge rather than rebase: the fork commits touch hundreds of files, and a merge resolves each conflict once; rerere replays resolutions if you redo the merge.

Conflict guidance: for branding conflicts take upstream and re-apply the rename; for presets keep upstream structure and re-add EvenDeeper rows (persona, `tool-todo` continuation and reminder, `fs-observation-policy`, `tool-permission-rules`, `hooks-claude-code`, `thrash`); if upstream changed an extension point (`agent/turn-stopping`, `tools/pre-execute`, compaction regions), update the plugin rather than the loop.

### Gates and UAT rerun checklist

1. `pnpm install`, `pnpm run build:artifacts`, `pnpm run typecheck && pnpm run lint`.
2. Focused tests: `pnpm exec vitest run packages/todo packages/guard packages/fs/fs-observation-policy packages/subagent/subagent packages/compaction/compaction-basic packages/context/agent-instructions packages/experimental/hooks-claude-code packages/llm/llm-pi-ai packages/core/agent-loop/tests/request-reconstruction.spec.ts`.
3. `pnpm run test:snapshot` on macOS or Linux; refresh fixtures that the fork's enforcement changes.
4. `pnpm run test:docs`; update this page and the README pair.
5. `pnpm run build:check`.
6. UAT: `node research/uat/run.mjs --condition base --reps 5 --out base.json`, then the same with `--condition evendeeper`, then `node research/uat/report.mjs base.json evendeeper.json`. Compare with the [measured effect](#measured-effect); copy any persona edits into [evendeeper.patch.yml](../research/uat/evendeeper.patch.yml) first.

<a id="related-topics"></a>
## Related topics

### Licence and notices

DSH is MIT-licensed ([LICENSE](../LICENSE), copyright DeepSeek). The MIT terms require keeping the copyright and permission notice in copies and substantial portions; the fork keeps `LICENSE` and [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) unchanged. New bundled dependencies must be added to the notices. The EvenDeeper name and artwork are the fork's own; upstream package identifiers stay to keep compatibility, not to claim upstream endorsement.

<a id="config-migration-for-existing-dsh-profiles"></a>
### Config migration for existing `~/.dsh` profiles

- Profile patches override bundle rows by id. A saved profile that sets `fs-observation-policy` `disabled: true`, a `tool-todo` config without `continueUntilDone`, or its own `system-prompt` persona keeps the old behavior. Remove those rows to get the new defaults.
- Create `$DSH_HOME/settings.json` (default `~/.dsh/settings.json`) to use hooks and permissions; copy from `~/.claude/settings.json` to reuse Claude Code rules. A missing file changes nothing.
- Instruction files: add `EVENDEEPER.md` or keep `AGENTS.md`/`CLAUDE.md`; all load. Add `EVENDEEPER.local.md` to your project's `.gitignore`.
- Presets saved from the Web editor override `config.plugins` of a preset row by id.

### Running the UAT against any OpenAI-compatible server

Edit [basalt.patch.yml](../research/uat/basalt.patch.yml) or pass your own file through `UAT_BASALT_PATCH`: set `baseURL`, `models[].id`, `contextWindow` and `input`, and export the key named in `apiKeyEnv` (`BASALT_API_KEY` defaults to `local`). Set `--timeout` for slow servers and `--jobs` to the server's parallel slots. For the Claude Code condition set `CLAUDE_EXE` and an `ANTHROPIC_BASE_URL` that speaks the Messages API; the model id is fixed in `run.mjs`.

### Known gaps vs Claude Code

- No automatic preview verification: the agent must call the skill.
- No auto memory folder; memory saving is prompt-only.
- No web search without the DeepSeek API ([forensics](../research/forensics/claude-vs-dsh.md), F13); web toolkit work is in progress.
- Headless does not load the EvenDeeper persona, continuation or skills ([HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md) gap 1).
- No project-level `.claude/settings*.json` or `.mcp.json` yet (in progress).
- No output-style picker, default model/effort control or auto-archive ([settings parity](../research/SETTINGS-PARITY.md)).
- No file rewind for edits.
- The planning nudge is lexical; a prose request with several deliverables gets no nudge before the first call.
- On Windows the Git Bash `bash` tool runs only in `danger-full-access`; under `read-only` and `workspace-write` the agent falls back to `pwsh`, where PowerShell 5.1 quoting still causes failures.

### Security notes

- Hooks run arbitrary commands from `settings.json` with your user rights, on every matching tool call. Review a settings file before copying it.
- Permission rules are lexical. They match command text, not effects: an allowed interpreter or script can still do anything, aliases and environment changes are not resolved, and path rules do not follow symlinks. Use the sandbox for containment.
- Read-before-edit prevents blind or stale overwrites by file tools only; shell commands can still write files.
- The local `web_fetch` has no SSRF protection yet: it can reach loopback and private-network addresses. A fix is in progress.
- `preGrantedApps` lets computer use control the listed applications without asking; keep the list short.
- Instruction files and memory enter the model context and may be sent to the provider; never store credentials there.

### Model dependence

All measurements use one local model. Prompt-only changes (persona, reminder, tool descriptions) depend on the model following them, and a stronger or weaker model may gain less or more. Enforced changes behave the same across models but can cost turns when a model hits a refusal repeatedly.
