# parity audit: agent loop, prompt and behaviour

how EvenDeeper's loop, system prompt, reminders, compaction, caching, subagents and plan mode compare with Claude Code (CC), item by item. read-only audit; nothing in the product was changed and no live model runs were made.

## how to read this

- **sources for CC.** the request capture in [forensics/request-audit.md](../forensics/request-audit.md) (CC 2.1.332, `-p`, unknown model id, so CC sent its Agent SDK prompt, not the long classic prompt), the CC docs at https://docs.claude.com/en/docs/claude-code/ (pages named per item: `memory`, `sub-agents`, `common-workflows`, `slash-commands`, `costs`, `settings`, `hooks`), and behaviour widely reported from the CC bundle. claims of the last kind are marked **(bundle, unverified)**: they need a capture before anyone builds on them. CC text is paraphrased, never pasted.
- **sources for EvenDeeper (ED).** every file named below was read in full for the paths assessed: `core/system-prompt` (index, admission), `core/agent-loop` (index, agent, runtime-context), the Claude preset (`bundle/web-app/presets/claude.patch.yml`), the headless bundle and UAT overlay, `preset/persona`, `preset/claude-mode` (all seven files), `todo/tool-todo` (index, reminder; stop-gate skimmed for model-facing text), `plan/plan-mode`, `compaction/compaction-basic` (index, config, summarizer, manifest; region read for range selection and checkpoint framing), `compaction/compaction-tool-result-pruner`, `compaction/command-compact`, `context/working-directory-context`, `context/time-context`, `context/agent-instructions` (framing in render.ts), the subagent settlement, step-budget and child-composition code, the tool pipeline's error and approval paths, and pi-ai's cache and mid-history system handling. paths below are relative to `packages/`.
- **the shipped target is the Claude preset** (web and SDK). headless and the UAT overlay are noted where they differ, because every benchmark number in this repo comes from headless plus [uat/evendeeper.patch.yml](../uat/evendeeper.patch.yml), not from the Claude preset.
- **severity.** blocking = a CC-shaped task can't be done or goes wrong by design. degrades = it works but costs turns, tokens or reliability. cosmetic = wording or presentation only.

## 1. system prompt content and structure

### 1.1 what each side sends

**CC.** two shapes exist. the classic prompt (sent for Claude model ids) is long, about 10 to 15k characters of system text, in this order: identity line; tone and conciseness (short answers, no preamble or postamble, few-line budget, examples); proactiveness (do what was asked, don't surprise the user); following conventions (mimic style, check a library is already used before importing it); code style (no comments unless asked); task management with TodoWrite (use it very often, mark done at once, worked examples); doing tasks (search, implement, verify with the project's lint/test commands, never commit unless asked); tool usage policy (batch independent calls in one message, prefer dedicated tools over Bash, use the Agent tool for open-ended search); code references as `file_path:line_number`; a long git commit protocol (run status, diff and log in parallel, draft a message, commit with a HEREDOC, retry once if a hook edits files, never push unless asked, never `--no-verify`, never `-i`) and a matching PR protocol; a security paragraph (help with defensive security, refuse malicious code); then the env block (cwd, is-git-repo, platform, OS version, today's date, model name and knowledge cutoff) and the gitStatus snapshot. CLAUDE.md and memory arrive in the first user turn as a `<system-reminder>` whose header says the instructions OVERRIDE default behaviour and must be followed exactly. (classic shape: **bundle, unverified** for exact wording; the structure matches the docs pages `memory` and `settings`.) the SDK shape the capture actually recorded is 6,955 characters: identity, stance, a security paragraph, a five-bullet harness block, reversibility and honest reporting, privacy, memory rules, environment facts, "context is summarised automatically, don't wrap up early" and an anti-dithering close. the env block, agent catalog, skills and date go in a separate system message after the first user message; CLAUDE.md, gitStatus and the attribution reminder go as three `<system-reminder>` blocks in front of the prompt inside the first user message (request-audit 1.1 to 1.3).

**ED (Claude preset).** one leading system message assembled by `core/system-prompt/src/index.ts` from ordered sections (`SECTION_ORDERS`, index.ts:192-229):
1. `harness:identity`, "You are an AI agent powered by EvenDeeper." (index.ts:520-526).
2. the persona prefix (`bundle/web-app/presets/claude.patch.yml:19-32`, about 4,300 characters): identity again ("You are a coding agent powered by {{model}}"), a style line (lead with the answer, concise, GitHub markdown, `file_path:line_number`, no preamble or emoji, one-sentence plan, milestone updates, end with what changed / how verified / what's not done), an unconditional todo rule for 3+ deliverables, a harness line (reminders come from the harness; a denied call means adjust; parallel independent calls; act when you know enough), a five-clause git line, the Claude-mode route paragraph, background verification bans, "define observable success", EVENDEEPER.md memory rules with absolute dates, completion review, read-before-edit, and PTC delegation.
3. `plan:policy` and `plan:status` only once plan mode has been entered (plan-mode/src/index.ts:186-214).
4. tool policy paragraphs contributed by each tool package (orders 1000 to 3100): shell semantics, read/write/edit/apply_patch rules, glob and grep over shell, jobs, web untrusted content, goals, workflow, subagents.
5. persona suffix (empty).

runtime facts arrive as separate user messages after the user's prompt: the runtime-context snapshot (`agent-loop/src/runtime-context.ts:76-92`, a `<system-reminder>` with cwd, sandbox, approvals, agent name, custom agent types), the skills catalog, the time reading (`context/time-context/src/index.ts:200-224`, every 10 minutes), the Claude-mode route notice (`preset/claude-mode/src/index.ts:179-211`) and the todo nudge. the environment entry (platform, shell tool, one-line git snapshot) exists in `context/working-directory-context/src/index.ts:120-162` but defaults to off (`environment: z.boolean().default(false)`, line 41), and the Claude preset does not turn it on.

**headless** (the benchmark surface) sends only "You are a coding agent powered by the {{model}} model." (`bundle/headless/cordis.patch.yml:9-12`) plus the identity line and tool paragraphs. the UAT overlay replaces it with the Standard persona and turns on `environment` and `time-context`.

### 1.2 section-by-section diff

| CC section (classic) | ED Claude preset | gap | severity |
| --- | --- | --- | --- |
| identity, one line | two lines (index.ts:524 and claude.patch.yml:20) | duplicate identity, flagged in the request audit and still present | cosmetic |
| tone / conciseness, several paragraphs with examples | one dense style line (claude.patch.yml:21) | ED has the rules, without CC's examples or its line budget | cosmetic for a capable model; see 1.3 for Qwen |
| proactiveness (do what was asked, don't add surprises) | not stated; only "Before completion compare the diff to the request" | missing scope-discipline sentence | degrades (scope creep is a known small-model habit; UAT `scope discipline` was 4/5) |
| following conventions (mimic style, check deps exist) | missing | missing | degrades |
| code style, no comments unless asked | missing | missing; small models over-comment | degrades |
| task management with TodoWrite | one rule line plus the tool description plus reminders (section 2) | ED is stricter (3+ deliverables forces a list before any tool call) | intentional difference, keep |
| doing tasks (search, implement, verify with project checks) | "Define observable success… Run relevant project checks…" (claude.patch.yml:27) | equivalent, ED stronger on verification | none |
| tool policy: batch independent calls | "Independent tool calls can run in parallel in one response." (line 23) | equivalent | none |
| tool policy: dedicated tools over shell | per-tool paragraphs (read, glob, grep) | equivalent, ED more verbose | none |
| tool policy: use the Agent tool for open search | route notice tells it to use explore on the coordinate and answer routes | different mechanism (code-driven route, section 6) | see 6 |
| `file_path:line_number` | stated twice (lines 21 and 23) | duplicate | cosmetic |
| git commit protocol: status/diff/log in parallel, HEREDOC message, hook retry, never push unless asked, never `--no-verify` | one line: "commit or push only when asked; branch first on the default branch; never commit secrets; no -i; use gh" (line 24) | no commit procedure, no HEREDOC, no `--no-verify` ban, no "never push unless asked" beyond "only when asked", no PR procedure | degrades for git tasks (commit messages break on quoting in pwsh and bash without the HEREDOC advice) |
| security / refuse malicious code | absent | absent | cosmetic for this user (local abliterated model; the paragraph has no effect on it) |
| env block: cwd, git repo, platform, OS version, date, model | cwd always; platform, shell, git one-liner only if `environment: true` (off in the preset); date via time-context (on in the preset); model only in the identity line; no OS version | missing platform and git facts in the shipped preset | degrades (request audit: wrong shell syntax and invented dates when these were missing) |
| gitStatus snapshot (branch, main branch, status lines, recent commits) | one sentence: branch, count of uncommitted changes, last subject (working-directory-context/src/index.ts:54-77), only when enabled | no main-branch name, no file list, one commit instead of five | degrades for git tasks |
| CLAUDE.md / memory with OVERRIDE header | EVENDEEPER.md, CLAUDE.md, AGENTS.md as a `<system-reminder>` with "Use them as guidance… They do not override system, developer, or direct user instructions" (`context/agent-instructions/src/render.ts:18-20`) | deliberately weaker framing; no `~/.claude/CLAUDE.md`, no `.claude/CLAUDE.md`, no `@path` imports (docs `memory`) | degrades instruction-following; see 1.3 |
| context will be summarised, don't wrap up early | absent | missing | cosmetic to degrades (small models hurry to finish as context grows) |

### 1.3 small-model notes for section 1

- **length.** ED's Claude-preset system text is already longer than CC's SDK prompt (about 4.3k persona plus about 4k of tool paragraphs). copying CC's classic prompt would roughly double it. [TUNING.md](../TUNING.md) and AHE ("prompt-only edits can make things worse", [INFLUENCES.md](../INFLUENCES.md)) argue against bulk text. recommendation: add the four missing one-liners (scope, conventions, no comments, don't wrap up early) and the git procedure as a short numbered block inside the shell tool description (where CC 2.x itself keeps it, request-audit 2.2), and drop the duplicate identity and `file:line` lines to pay for them. evidence that helps: the request audit tied wrong dates and shell syntax to missing env facts; there is no evidence either way for the style rules.
- **OVERRIDE header.** the request audit recommends keeping ED's softer framing until the `evendeeper-md` UAT case fails. that case currently passes. parity here would help only if instruction files start being ignored; it risks a small model treating a stale memory note as binding. keep, but make it a config switch so the A/B can be run.

## 2. reminders and injected context

| CC behaviour | ED behaviour | gap | severity |
| --- | --- | --- | --- |
| todo reminders: when the list is empty at the start of work, and when TodoWrite hasn't been used for several turns, a `<system-reminder>` nudges and repeats the current list (**bundle, unverified**; absent in the SDK capture because `-p` had no todo tool). CC's interactive mode has since moved to Task* tools (**unverified**) | `todo/tool-todo/src/reminder.ts`: a prompt nudge before the first call when the request looks multi-deliverable (lines 52-58, 70-74), an empty-list nudge every 2 steps doubling, capped at 2 per turn (lines 218-232), a stale-list reminder after 64 steps without a write (default `DEFAULT_REMINDER_INTERVAL_STEPS`, line 16); `continueUntilDone` steers "continue" when the model stops with open items (index.ts:206-231) | the list is cleared at every new turn (`turn/start` → null, index.ts:200-203), so a multi-turn task loses its list; CC keeps it across turns. stale reminder at 64 steps is far rarer than CC's | degrades (multi-turn work restarts planning every message) |
| file changed externally: if a file the model read changes on disk, the next turn carries a reminder with the changed snippet (**bundle, unverified**) | none. `fs-observation-policy` refuses the next edit with `FS_STALE_VERSION` ("re-read the file, then retry", `fs/tool-fs/src/error.ts:47-49`) | no proactive notice; the model learns only when an edit fails | degrades (one wasted call per external change; the CAPABILITIES row "change a handler externally, the agent must detect the change" depends on this) |
| malicious-code note appended to every Read result (**bundle, unverified**, older versions) | none | none needed | **do not copy**: ~60 tokens per read, no effect on an abliterated local model |
| plan mode reminder as a `<system-reminder>`, full on entry and shorter on later turns (**bundle, unverified**) | plan rules as a system section; for local models, pi-ai turns a mid-history system message into a user `<system-reminder>` (`llm/llm-pi-ai/src/context.ts:204-211`); a one-line "The user switched this session to plan mode." notice (plan-mode/src/index.ts:511-521) | equivalent | none |
| system-reminder trust model stated in the prompt | persona line "System reminders come from the harness, not the user." | equivalent | none |
| reminders placed **before** the prompt in the first user message | the prompt first, then up to five separate user messages: runtime context, skills, time, route notice, todo nudge (agent.ts:298-308 plus each plugin's `agent/pre-step` append) | still open from the request audit (item 4). recency now favours the route notice and todo nudge over the task, and some chat templates merge or mishandle consecutive user turns | degrades |
| runtime env changes are rare | runtime context re-sent whenever any part changes, with "replaces earlier versions" framing (runtime-context.ts:80-82) | fine; costs tokens on each change | none |

## 3. turn mechanics

| item | CC | ED | gap | severity |
| --- | --- | --- | --- | --- |
| parallel tool calls | several tool_use blocks per message; concurrency-safe tools run together, up to 10 (**bundle, unverified** for the number) | `maxParallelToolCalls` default 10 (`core/tools/src/batch.ts:24`, `agent-loop/src/index.ts:176`); parallel-safe calls batched, others serial; the `agent` tool is concurrency-safe (claude-mode index.ts:542) | equivalent | none |
| interleaved thinking | thinking between tool calls; capture shows `thinking: adaptive` and `clear_thinking keep: all` | `reasoning_content` echoed on assistant messages; opt-in `historyReasoning` strips old turns | equivalent for the local model | none |
| stop conditions | turn ends when a response has no tool_use; Stop hooks can block; user interrupt | step returns `completed` when no tool calls (agent.ts:568-569); `max-tokens`, `blocked`, `aborted`, `error` end reasons; `agent/turn-stopping` lets tool-todo continue up to 5 attempts and hooks block (agent.ts:378-382) | ED adds continuation-until-done (deliberate, from the user's "keep going" complaint) | none |
| continuation after max_tokens | on an output-limit stop CC resends with a hidden note to resume mid-thought without recap and split remaining work, up to a few times, and may first raise the output cap (**bundle, unverified**) | the turn ends `max-tokens` and truncated tool calls are dropped (`llm/llm/src/assembler.ts:135-151`, agent.ts:566). only tool-todo's open-list continuation can resume it; the goal driver disarms on max-tokens (goal-round-driver/src/index.ts:349-352) | no automatic resume | degrades (a 32k cap on a thinking model that writes whole files does hit; the user then types "continue", the exact complaint tool-todo was built for) |
| error recovery after a tool error | error text returned as a `tool_result` with `is_error: true`, wrapped in `<tool_use_error>`; model continues | `Error: <message>` text with `isError` (core/tools/src/pipeline.ts:839-846); OpenAI wire has no error flag so it is text only; repeat-tool-reminder adds thrash detection | equivalent; ED adds loop guards (deliberate) | none |
| user rejects a tool call | result says the user declined and to stop and wait for instructions; the turn ends (**bundle, unverified** for wording; the capture's harness bullet says "adjust, don't retry verbatim") | `Error: the user rejected tool "X"` (pipeline.ts:595-597) and the loop **continues** with the next model step; only `exit_plan_mode` dismissal concludes the turn (plan-mode index.ts:349-353) | the model keeps going after the user said no | degrades (user-visible: after a denied edit the agent tries something else instead of waiting) |
| user interrupt | a `[Request interrupted by user]` marker is added so the next turn knows (**bundle, unverified**) | partial text kept with `interrupted: true` (agent.ts:484-501), unfinished tools get "Error: tool call aborted"; no marker message | the model can't tell its last turn was stopped on purpose | cosmetic to degrades |
| Read line format | `cat -n` style, number then tab, 2,000-line default (request-audit 3.3) | `<path>…</path><type>file</type><content>` with `N: text` and an end-of-file footer (`fs/tool-fs/src/read-render.ts:172-191`) | different but documented; the edit description says to strip `N: ` | cosmetic |
| `<system-reminder>` tags | used for all injected context | used for runtime context, time, todo, route, instructions; plan-mode narration and subagent settlement are plain text | consistent enough | cosmetic |
| image blocks | Read returns images inline as image blocks | separate `read_image` tool; images in a mid-history system message are rejected by pi-ai (context.ts:62-67) | different tool split | cosmetic |
| mutation results say the file is current | yes | yes, `FILE_STATE_CURRENT_NOTE` (`fs/tool-fs/src/mutation-result.ts:9`) | done | none |

## 4. context management

| item | CC | ED | gap | severity |
| --- | --- | --- | --- | --- |
| auto-compact threshold | on by default; fires when usage nears the window minus an output reserve and a buffer, roughly 80 to 85% of a 200k window (docs `costs`; exact buffer **bundle, unverified**) | `thresholdTokens = min(window × 0.8, window − maxTokens − headroom)` (`compaction-basic/src/config.ts:221-224`), headroom default 65,536 (line 99). with the local server's 196,608 window and the 32k output cap that is min(157k, 99k) = **99k, about 50%**. a 64k window gets no pressure budget at all and only overflow recovery | ED compacts much earlier on big windows and never on small ones | degrades on small windows; on large windows see the note below |
| summary prompt | long structured instruction: an analysis scratchpad, then sections for primary request and intent, key technical concepts, files and code sections with snippets, errors and fixes, problem solving, all user messages verbatim, pending tasks, current work, and an optional next step quoting the latest request (**bundle, unverified**; docs `costs` confirm focus instructions) | default `freeform`: about 600 characters asking for progress, decisions, constraints, next steps (`compaction-basic/src/summarizer.ts:40-54`); opt-in `structured` with nine headings and update-not-rewrite (lines 57-91), sent as a final user message after the replayed history so the prefix cache is reused (good) | default summary is thin and drops the "all user messages" and "current work / next step with quotes" parts that keep CC on task | degrades (HERMES.md calls this where long tasks die for a 3B-active model) |
| what survives | the whole history is replaced by the summary; CC then re-attaches the most recently read files' contents, the todo list, the plan file and invoked skills (**bundle, unverified**) | a verbatim tail of 16% of the message budget (about 26k tokens here) is kept (`config.ts:23`, `region.ts:124-170`); the checkpoint adds a manifest of **file paths only** with line ranges and the latest failure tail (`compaction-basic/src/manifest.ts:113-121`); original request, goal and open todos are off by default (`manifestRequestChars 0`, `manifestTodos false`, `manifestGoal false`, config.ts:83-137) | no file contents re-attached (INFLUENCES.md's "re-attaches recently read files" overstates it: only paths); no todos or original request unless configured | degrades |
| `/compact` with instructions | `/compact [focus instructions]` (docs `slash-commands`, `costs`) | `/compact` takes no arguments; anything else returns the usage error (`compaction/command-compact/src/index.ts:15, 63-65`) | missing | degrades (cosmetic for most users) |
| microcompaction of old tool results | old tool results (reads, shell, search, fetch) are cleared to a short placeholder while the most recent few stay, so long sessions shed bulk before a full compact (**bundle, unverified**) | the pruner runs only once pressure crosses the threshold (index.ts:404-410). in `trim` mode (the Claude preset's mode) it head/tail-trims **every** result over 8,192 chars, including the newest one, because `protectRecent` applies only to `stub` mode (`compaction-tool-result-pruner/src/index.ts:161-168, 182-185`). `stub` mode (spill to disk, dedupe, protect 8 newest) is opt-in | ED can cut the result the model is about to use; nothing sheds old output before the threshold | degrades (correctness risk on the newest result) |
| context-window warnings | the UI shows context left until auto-compact; the model gets no warning, only the SDK prompt's "context is summarised automatically" line | no model-facing warning; no prompt line | prompt line missing (section 1) | cosmetic |
| overflow recovery | on prompt-too-long CC compacts and retries | `agent/request-error` with `CONTEXT_WINDOW_EXCEEDED`: prune, compact with zero retention, retry once (index.ts:256-300) | equivalent | none |

**small-model note on the threshold.** compacting at about 50% instead of about 83% is not obviously wrong for Qwen4-35B-A3B: quality on long inputs drops well before the window, and a lean context was the point of the T4 coordinator work (root input 16.8k → 2.0k tokens, one rep, [TUNING.md](../TUNING.md) T4). but each compaction costs a summary call and loses detail through a thin default summary. there is no measurement. recommendation: keep the threshold, make the structured summary plus the todo/request manifest the default, and A/B threshold 0.5 vs 0.8 on the complex suite before copying CC.

## 5. prompt caching

| item | CC | ED | gap | severity |
| --- | --- | --- | --- | --- |
| breakpoints | three: identity block, prompt body, and the last block of the last message (rolling); tools covered by the system breakpoint (request-audit 4) | Anthropic routes: pi-ai places breakpoints on the system prompt, the last tool and the last user message (`@earendil-works/pi-ai` `anthropic-messages.js` around lines 1040-1060, 1333-1353, 1448); retention defaults to short (`llm/llm-pi-ai/src/cache-options.ts:8-11`). OpenAI-compatible local server: automatic prefix caching, no markers | equivalent in effect | none |
| stable tool ordering | fixed built-in order, deferred tools via ToolSearch | lexicographic or configured `toolOrder` (`core/system-prompt/src/index.ts:286-300`); the old `stableTools` sort was removed after it moved the prefix (CHANGES-FROM-DSH) | equivalent | none |
| prefix stability | system and tools fixed; dynamic facts in messages | system prompt changes are appended as new system messages, never rewriting the head (admission.ts:87-147); `exit_plan_mode` is added once and kept (plan-mode index.ts:10-17); a prefix-stability test exists | good. two small leaks: the `agent` tool description embeds the custom-agent list read at plugin load (claude-mode index.ts:507-521), and the plan section text is added to history on first entry | cosmetic |
| deferred tools | 11 tools deferred behind ToolSearch (request-audit 2.1) | everything sent every turn | about 2k tokens a turn (request-audit item 13) | degrades (tokens only) |

## 6. subagent behaviour

| item | CC | ED (claude-mode) | gap | severity |
| --- | --- | --- | --- | --- |
| fresh context | a new agent knows only its prompt (capture: Agent description) | same: the `agent` tool says it does not see the conversation (claude-mode index.ts:517-521) | equivalent | none |
| only the final message returned | yes; "never fabricate or predict a pending agent's results" | the parent gets a settlement notice with the child's closing text (`subagent/subagent/src/continuation-messages.ts:154-176`); optional digest cap (index.ts:449-466, off) | ED lacks the "don't predict pending results" rule | cosmetic to degrades |
| background by default and notifications | background by default, notified on completion; `run_in_background: false` when the next step depends on it | always background: the call returns `started … subagent`, the report arrives later; an idle parent is woken (`manager.ts:1328-1349`) | no foreground option, so a parent that needs the answer now must end its step and wait | cosmetic |
| system prompt of the child | a dedicated short subagent prompt (agent for the CLI, do the task fully, report concisely, absolute paths), or the custom agent's body **as the system prompt** (docs `sub-agents`) | the child joins the parent's preset, so it gets the **full root persona** including the coordinator paragraph, route rules, PTC delegation and memory rules (claude.patch.yml:25, 32); type instructions and the custom agent body go in the first **user** message after a header (`claude-mode/src/types.ts:107-117`) | wrong persona for a worker; custom agent prompts are weaker than CC's | degrades. the plumbing already exists: `ChildComposition.persona` and `toolFilter` (`subagent/subagent/src/child-agent.ts:151-153, 200-213`) are applied on resume from the descriptor but are not on `SubagentStartRequest` (`subagent/subagent/src/types.ts:152-190`), so claude-mode can't pass them |
| built-in types | general-purpose (all tools), Explore (read-only search), Plan (read-only design), plus others; read-only types have edit/write tools **removed** from their tool list (capture: agent catalog) | explore, plan (read-only), worker, general, ptc (claude-mode/src/types.ts:29-60) | ED keeps every tool in the child's schema and refuses at call time through a guard (index.ts:243-262, 349-355) | degrades for Qwen: the child sees write/edit, calls them, gets refused, and spends a turn. fix with `toolFilter` above |
| read-only shell for explore/plan | Bash kept, read-only is an instruction | allowlist of read-only commands (`guard/tool-permission-rules/src/index.ts:112-122`); `find`, `rg`, `git grep`, `sed -n` are not on it | stricter than CC; missing search commands cause refusals | degrades |
| CLAUDE.md for Explore | Explore omits CLAUDE.md (**bundle, unverified**) | explore omits project instructions (types.ts:33) | equivalent | none |
| custom agents | `.claude/agents/*.md` and `~/.claude/agents/`; frontmatter name, description, tools (omitted = all), model (alias or inherit); body is the system prompt (docs `sub-agents`) | `.claude/agents`, `.evendeeper/agents`, `$DSH_HOME/agents`; same frontmatter; Claude tool names mapped (`claude-mode/src/agents.ts:26-52`); model aliases inherit, `provider/model` routes (lines 88-93); tools enforced by guard only | body as user text and tool list not filtered (above); `~/.claude/agents` not read unless configured; other frontmatter keys ignored | degrades |
| step limits | no subagent step cap | 15 steps, then a Done/Remaining/Findings report (`subagent/subagent/src/step-budget.ts`) | deliberate small-model guard | keep |
| delegation decision | the model decides; the description warns "when in doubt, don't spawn" | a lexical classifier routes each request (`claude-mode/src/classify.ts:54-75`); on the coordinate route the root's edit tools are **refused** (`enforceCoordination` default true, index.ts:381-385), 3 parallel workers max, evidence-checked completion (coordinator.ts:192-213) | large deliberate divergence | see note |

**small-model note on routing.** this is the biggest intentional break from CC. CC trusts the model; ED forces a coordinator on any request the regex scores as large (600+ characters with a change verb is enough, classify.ts:66). evidence for it: the user's own small-model rules and one T4 rep (root exploration 11 → 4 calls, input 16.8k → 2.0k, both passed). evidence against: none measured; the A/B is "pending" in TUNING.md, and a false coordinate route refuses edits the root could have made in one call. parity would likely hurt on long multi-file tasks (the coordinator idea exists because Qwen loses track) and help on long single-file requests that the regex misroutes. recommendation: keep routing, but turn `enforceCoordination` into a soft notice until the A/B lands, since a refused edit is the one part with a real downside and no data.

## 7. plan mode

| item | CC | ED | gap | severity |
| --- | --- | --- | --- | --- |
| read-only enforcement | edit/write tools disallowed; read, search and Explore/Plan agents allowed; recent versions write the plan to a plan file, the only file the model may edit (docs `common-workflows`; plan file **bundle, unverified**) | router guard: `readOnly.when: plan-mode` (`bundle/base/cordis.patch.yml:393-394`) with the allowlist above; refusal text "Plan mode is read-only… present the plan with exit_plan_mode" (tool-permission-rules index.ts:243-247) | `agent` is **not** on the allowlist, so explore/plan subagents can't run in plan mode; CC's plan flow is built around launching Explore agents | degrades (for the coordinator design this is the main research tool) |
| ExitPlanMode approval | options to approve with auto-accept edits, approve with manual approval, or keep planning with feedback; approval can change the permission mode | `exit_plan_mode(plan)`; options Approve / Keep planning with free-text feedback (plan-mode index.ts:322-374); dismissing ends the turn; approval doesn't change approval policy | no "approve and auto-accept edits" choice | cosmetic |
| plan text | plan file on disk | tool argument; requires a `#` heading (index.ts:327-329) | no file to reopen after compaction | cosmetic |
| todo during planning | not forbidden | forbidden by the plan section (claude.patch.yml:94) | deliberate | none |

## 8. model-facing errors and refusals

| case | CC (paraphrase) | ED (file:line) | gap |
| --- | --- | --- | --- |
| tool error | `<tool_use_error>` wrapper, `is_error` | `Error: <message>` (core/tools/src/pipeline.ts:839-846) | cosmetic |
| edit before read | "file has not been read yet, read it first" | "cannot modify X: file has not been read — read the file, then retry" (fs/tool-fs/src/error.ts:40-45) | equivalent |
| file changed since read | "modified since read, by the user or a linter, read it again" | "… file changed since it was read — re-read the file, then retry" (error.ts:47-49, patch/preflight.ts:51) | equivalent |
| user rejected | declined; stop and wait for the user | `Error: the user rejected tool "X"`, loop continues (pipeline.ts:595-597) | degrades (section 3) |
| permission deny rule | denied by settings | "Permission rule … denies this call. Do not retry it…" (tool-permission-rules index.ts:236) | equivalent, ED clearer |
| plan mode refusal | tool not available in plan mode | READ_ONLY_MODE_DENIED text (index.ts:243-247) | equivalent |
| claude-mode refusals | none (CC has no coordinator) | twelve coded refusals, e.g. COORDINATED_EDIT, EXPLORE_BUDGET, THIN_BRIEF, COMPLETION_WITHOUT_EVIDENCE (claude-mode/src/coordinator.ts:16-44) | ED-only; each is actionable and names the next step |
| interrupted tool | n/a | "outcome is unknown… do not retry blindly" (core/session/src/repair.ts:34-35) | ED better |
| todo stall | none | "No further progress. Report the concrete blocker…" (tool-todo index.ts:217-219) | ED-only |

## 9. places ED differs on purpose for the small model

| difference | where | evidence | would parity help Qwen? |
| --- | --- | --- | --- |
| forced todo before the first call for 3+ deliverables, prompt nudge | persona, reminder.ts | `multi-step-plan` 0/5 before, 1/1 after (single smoke run) | no; keep |
| continue until the list is done | tool-todo index.ts:206-231 | UAT +18.7 points overall with persona and reminders (CHANGES-FROM-DSH) | no; keep |
| request routing and refused root edits | claude-mode | one T4 rep | unknown; soften until measured |
| 15-step subagent cap, 3 workers, evidence-checked completion | step-budget.ts, coordinator.ts | none beyond design rationale (GVS5H paper) | probably no; keep |
| softer instruction-file framing | agent-instructions render.ts:18-20 | `evendeeper-md` passes | no change needed |
| earlier compaction, verbatim tail | compaction-basic config.ts | none | unknown; A/B |
| no malicious-code read note, no security paragraph | — | — | parity would only cost tokens |
| thrash and repeat detection | repeat-tool-reminder | Self-Harness paper; unit tests | no; keep |

## 10. prioritized gap list

effort: S = under half a day, M = one to two days, L = several days, each including tests and a snapshot refresh.

### P0

1. **Child persona and tool filtering for subagents.** add `persona` and `toolFilter` to `SubagentStartRequest` (`subagent/subagent/src/types.ts`) and pass them through to `applyChildComposition`; in claude-mode give each type a short CC-style subagent system prompt (type instructions or the custom agent body) and a tool allow list (read-only types drop write/edit/apply_patch). files: `subagent/subagent/src/{types,manager,child-agent}.ts`, `preset/claude-mode/src/{index,types}.ts`. why first: every worker currently runs under the coordinator persona and sees tools it will be refused. **M**.
2. **Pruner must not trim the newest results.** apply `protectRecent` in `trim` mode too, or switch the Claude preset to `stub` mode (spill store is mounted). file: `compaction/compaction-tool-result-pruner/src/index.ts:161-185`, `bundle/web-app/presets/claude.patch.yml:112-117`. **S**.
3. **Resume after max_tokens.** on a `max-tokens` step with no tool calls, steer one hidden "continue from where the output stopped, no recap, smaller pieces" message, at most two or three times per turn, as a plugin on `agent/turn-stopping` (like tool-todo), not a loop change. files: new listener in `todo/tool-todo` or a small guard package; config in the presets. **S–M**.
4. **Allow `agent` (explore and plan types only) in plan mode.** add a typed exception to the read-only allowlist, checked against `subagent_type`. files: `guard/tool-permission-rules/src/index.ts:112-122`, `preset/claude-mode/src/index.ts`. **S**.

### P1

5. **User rejection ends the turn.** conclude the turn on `APPROVAL_REJECTED` (the pipeline already supports `concludeTurn`) and word the result as "the user declined this call; stop and wait for their instructions". file: `core/tools/src/pipeline.ts:595-597`. **S**.
6. **Turn on the environment entry in the Claude preset and widen the git snapshot** (main branch, up to 10 status lines, last 5 commits, OS version). files: `bundle/web-app/presets/claude.patch.yml` (and standard, ptc), `context/working-directory-context/src/index.ts:54-77`. the headless golden-test objection in CHANGES-FROM-DSH applies to headless only. **S**.
7. **Keep the todo list across turns** and lower the stale-list interval to about 10 steps in the Claude preset. files: `todo/tool-todo/src/index.ts:200-203`, `reminder.ts:16`, preset. needs a session-format look since the `todos` projection version changes. **M**.
8. **Compaction defaults closer to CC:** `summaryTemplate: structured` with an "all user messages" and "current work and next step" heading, `manifestTodos`, `manifestGoal`, `manifestRequestChars: 2000` on, and re-attach the last 3 to 5 read files' current contents (capped) after the checkpoint. files: `compaction/compaction-basic/src/{summarizer,manifest,config}.ts`, preset. **M**.
9. **Prompt before reminders.** put the runtime context, skills and time readings in front of the user prompt (or merge them into one user message with the prompt last). file: `core/agent-loop/src/agent.ts:298-308` plus the pre-step listeners' append order; needs an architecture.md update per AGENTS.md. **M**.
10. **Persona additions:** scope discipline, follow conventions, no comments unless asked, "context is summarised automatically, don't wrap up early", "never predict a pending agent's result"; a short git commit procedure (parallel status/diff/log, HEREDOC or here-string message, never push unless asked, no `--no-verify`) in the bash and pwsh descriptions; drop the duplicate identity and `file:line` lines. files: presets, `core/system-prompt/src/index.ts:520-526` (or set `includeHarnessIdentity: false` in the Claude preset), `shell/tool-bash`, `shell/tool-pwsh`. **S**, then a UAT rerun.
11. **File-changed notice.** on `agent/pre-step`, compare observed file versions with disk and inject a short reminder naming changed files. files: `fs/fs-observation-policy`. **M**.

### P2

12. `/compact [instructions]` passed into the summary instruction. `compaction/command-compact/src/index.ts`, `compaction-basic`. **S**.
13. Soften `enforceCoordination` to a notice until the T4 A/B lands. `bundle/web-app/presets/claude.patch.yml` claude-mode config. **S**.
14. Add `find`, `rg`, `git grep`, `sed -n` (and pwsh equivalents) to the read-only allowlist. `guard/tool-permission-rules/src/index.ts`. **S**.
15. Interrupt marker message after a user cancel. `core/agent-loop` via a plugin on turn end. **S**.
16. Read `~/.claude/agents` by default and `~/.claude/CLAUDE.md`, `.claude/CLAUDE.md` and `@path` imports for instructions. `preset/claude-mode` config, `context/agent-instructions`. **M**.
17. Defer rarely used tools (goals, jobs, workflow, schedule, document, plugin manager) behind a search tool. `core/tool-registry-native`, presets. **L**.
18. Plan approval option "approve and auto-accept edits". `plan/plan-mode`. **S**.
19. Correct INFLUENCES.md: compaction lists recent file paths, it does not re-attach their contents (until item 8 lands). **S**.

## open questions

- the CC behaviours marked "bundle, unverified" (max-tokens recovery text, microcompaction, file-changed reminders, post-compact file re-attach, compaction prompt sections) need one recorded CC session with a Claude model id or a forced classic prompt, since the existing capture is the SDK shape.
- no Claude-preset request has ever been captured; every claim about its assembled prompt here is from reading code. one proxy capture of a coordinate-route task would confirm sections 1, 2 and 6.

## status (2026-12-16)

every finding below was re-checked against the code before it was changed. TUNING.md entries P-L1 to P-L9 have the details.

**done**

- **1. child persona and tool filtering (P-L1).** `SubagentStartRequest` has `persona` and `toolFilter`. they're recorded in the descriptor and applied on start and cold resume. a non-continuable provider rejects them. claude-mode gives built-in types a shared subagent persona plus their type instructions, and custom types their file body. read-only and custom-`tools` types get a deny list over the parent's tools. live capture: the explore child's request had its own 3.0k-char persona with no coordinator or route text, and 11 tools: no write, edit, apply_patch, agent, todo_write, goal or workflow tools.
- **2. pruner (P-L2).** trim mode now leaves the newest `protectRecent` (8) results alone on pressure. only context-overflow recovery trims everything.
- **3. max_tokens resume (P-L3).** done in claude-mode on `agent/turn-stopping`, with `maxTokensContinuations` (default 3). it fires on any max-tokens stop, not only ones with no tool calls: the assembler already drops cut tool calls, and the reminder names them and asks for a smaller resend.
- **4. plan-mode agents (P-L4).** a new `value` rule kind (`valueTools: { agent: subagent_type }`) and `agent(explore)` and `agent(plan)` in the default read-only allowlist.
- **5. rejection ends the turn (P-L5).** only for an interactive rejection. under policy `never` nothing changes.
- **6. environment entry (P-L6).** CC-shaped git snapshot and OS version in working-directory-context. on in the Claude preset only; standard and ptc are unchanged. date and model come from time-context and the persona's model line.
- **7. todo carry-over (P-L7).** an unfinished list survives the next turn start. continuation applies only once the list is written in the current turn. the Claude preset sets `reminder.intervalSteps: 10`.
- **10. persona (P-L8).** paraphrased lines added; the duplicate `file:line` line and the "coding agent" identity duplicate are gone. the git commit procedure went into the persona, not into the bash and pwsh descriptions, because those descriptions are shared by every preset.
- **12. `/compact <instructions>` (P-L9).** trimmed text is appended to the summary directive.

**left as proposals**

- **8. compaction depth.** structured template headings, manifests on, and re-attaching recent file contents need a summary-quality A/B on the local model before they become defaults. unchanged.
- **9. reminder ordering.** moving runtime context, skills and time ahead of the prompt changes the cache prefix and the loop's append order. it needs an architecture.md change and a cache-hit measurement. unchanged.
- **13. router softening.** `enforceCoordination` stays on until the T4 A/B lands. a notice-only mode would be a one-line config change in the preset once the data says so.
- 11 and 14 to 19 were not in scope for this pass.
