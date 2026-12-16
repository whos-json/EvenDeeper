# hermes agent: what makes it good at long runs, and what evendeeper should take

read-only study, 2026-12-16. i read Nous Research's [hermes-agent](https://github.com/NousResearch/hermes-agent) source on `main` through raw.githubusercontent.com and the official docs (hermes-agent.nousresearch.com, which now 301s to hermesagent.com). nothing was cloned or run. then i checked each mechanism against the evendeeper tree.

two warnings up front.

- hermes `main` moves fast and is huge (`agent/` alone has 100+ modules). some claims i was asked to check describe an **older** hermes. where the current code says something different, i go with the code and say so.
- my fetch tool reads long files in 100k-char windows through a summarizer. constants below are quoted from the source text i saw. anything i couldn't see is marked **unconfirmed**.

[the short answer](#the-short-answer) · [claims checked](#claims-checked) · [mechanism by mechanism](#mechanism-by-mechanism) · [evendeeper map](#evendeeper-map) · [what to build](#what-to-build) · [sources](#sources)

## the short answer

hermes doesn't have one trick for long runs. it has a lot of small, boring guards that each stop one way a long session goes wrong:

1. **compaction keeps the task alive.** the head (first 3 messages) and a token-budgeted tail stay verbatim. the middle becomes a fixed-heading summary that gets *updated*, not rewritten, on every later compaction. the open todo list is re-injected after compaction.
2. **cheap before expensive.** old tool output gets deduped and stubbed to one line (`[terminal] ran \`npm test\` -> exit 1, 240 line(s) output`) before any LLM summary. often that's enough and no summary runs. originals go to disk so the model can re-read them.
3. **loop guards that know what a tool does.** same failing call, same no-op result, 2–4 call cycles and repeated successful writes are each counted separately. they warn first, then refuse.
4. **anything that changes mid-run goes at the end.** budget notes are appended to the newest tool result, memory is frozen at session start, and skill index changes ride on the next user message. the cached prefix never moves.
5. **subagents only hand back a summary.** children get a fresh conversation and their own terminal. memory, clarify and cron tools are blocked for them, and the parent gets back one summary (optionally schema-checked).

evendeeper already has versions of 2, 3, 4 and 5. the biggest gap is 1: what survives a compaction. for a 3B-active model that's where long tasks die, because after the summary it no longer knows the original ask or the open steps.

## claims checked

| # | claim | verdict | evidence |
| --- | --- | --- | --- |
| 1a | compressor triggers at ~50% | **true** | `ContextCompressor.__init__(threshold_percent=0.50, ...)` in `agent/context_compressor.py`; config `compression.threshold: 0.50`. but windows under 512K get a raise-only floor of 0.75 (`_SMALL_CTX_WINDOW_LIMIT = 512_000`, `_SMALL_CTX_THRESHOLD_PERCENT = 0.75`). the code says without it "compaction re-fires every 1-2 turns". so a 196k qwen actually compacts at **75%** |
| 1b | secondary ~85% gateway pass | **true** | "gateway session hygiene" in `gateway/run_turn_hygiene.py` fires at 85%, only when `len(history) >= 4`. it uses the last API token count, else a rough char estimate. the docs say 50% "caused premature compression on every turn in long gateway sessions". separately, `_MIN_CTX_TRIGGER_RATIO = 0.85` caps the agent trigger when the min-context floor binds |
| 1c | cheap tool-output pruning before any LLM call | **true** | `agent/context_compressor_prune.py`: pass 1 dedup, pass 2 one-line summaries for results > `_PRUNE_MIN_CHARS = 200`, pass 3 truncate old tool-call args, pass 3.5 drop old images (keep 3), pass 4 tail pressure demotion. placeholder `"[Old tool output cleared to save context space]"`. originals written to `cache/pruned/` first |
| 1d | protected anchors | **true** | `protect_first_n=3`, `protect_last_n=20` (minimum tail messages), `min_tail_user_messages=1`. lean tail = 2.5% of window clamped to 10K–25K tokens (`LEAN_TAIL_FLOOR_TOKENS`, `LEAN_TAIL_CAP_TOKENS`), never more than 20% (`TAIL_MAX_CONTEXT_FRACTION = 0.20`). system prompt is never in the window |
| 1e | structured summary template | **true** | headings `## Goal`, `## Constraints & Preferences`, `## Completed Actions`, `## Active State`, `## Blocked`, `## Key Decisions`, `## Errors & Fixes`, `## Resolved Questions`, `## Relevant Files`, `## Critical Context` (docs list a shorter older set: Goal / Constraints / Progress done-in-progress-blocked / Key Decisions / Relevant Files / Next Steps / Critical Context). lean mode adds `## User Messages (verbatim, newest first)` and a regex-built `## Anchor Index (mechanically extracted, exact)` of PRs, commits, branches, files, errors, URLs |
| 1f | optional auxiliary model | **true** | `auxiliary.compression` (`provider: auto`, `model: ""` = main model). it's "the ONLY auxiliary LLM call" per compaction. summary budget `content × 0.20`, min 2,000, ceiling 10,000–12,000 tokens |
| 1g | tool_call / tool_result pairing at cuts | **true, docs slightly stale** | `_align_boundary_forward/_backward` never split a call group. `_sanitize_tool_pairs` drops orphan results and **strips** orphan `tool_calls` (code comment: "stubs get dropped by repair_message_sequence when call_id != id"). an emptied assistant turn becomes `"(tool call removed)"`. the docs still say it injects stub results |
| 2a | subagent isolation, restricted tools, summary return | **true** | `tools/delegate_task_tool.py`: fresh conversation, own terminal, "only its final summary returns to you". blocked: `clarify`, `memory`, `cronjob` (+ `send_message` per docs), and `delegate_task` for leaf children. optional `output_schema` → `schema_valid`/`schema_errors` + one correction turn. `max_concurrent_children: 10`, `max_spawn_depth: 1` |
| 2b | shared thread-safe IterationBudget across parent + children | **false on current main** | `agent/iteration_budget.py` is thread-safe (`threading.Lock`, `consume()`, `refund()` for `execute_code` turns), but its docstring says "Each `AIAgent` (parent or subagent) holds its own". parent cap `agent.max_turns`, child cap `delegation.max_iterations`, both unlimited by default, and "combined iterations can exceed the parent's cap". older versions may have shared it: **unconfirmed** |
| 2c | 70% / 90% pacing warnings in tool results | **outdated** | a mirrored hermes commit says the two-tier `[BUDGET WARNING: ...]` notes were removed because they "caused models to abandon complex tasks prematurely" (mirror, not the official repo: **unconfirmed**). current `agent/turn_iteration_prep.py` has one **opt-in, one-shot** warning at `budget_warning_ratio` (no default; 0.9 only for kanban workers): `"[SYSTEM NOTICE — iteration budget checkpoint] You have used {used} of {maximum} iterations. Checkpoint durable progress now, then continue the task; do not stop solely because of this warning."` it's appended to the newest tool result, "never a synthetic user/system row", because "only the current tool-result tail is mutable; an older turn may already be cached" |
| 3a | SQLite WAL + FTS5 session store | **true** | `~/.hermes/state.db`, WAL, passive checkpoint every 50 writes, `BEGIN IMMEDIATE`, 1 s busy timeout plus jittered retries. `messages_fts` indexes `content`, `tool_name`, `tool_calls`. `messages_fts_trigram` handles CJK/substring and leaves out cron and subagent sessions. sessions chain by `parent_session_id` across compaction splits |
| 3b | recall tool | **true, but no LLM summary now** | `session_search` (parallel-safe). the README still says "FTS5 with LLM summarization", but the memory docs say results are real messages, "no LLM summarization, no truncation", and the model can scroll inside a hit session |
| 3c | memory | **true** | `MEMORY.md` (2,200 chars) + `USER.md` (1,375 chars) under `~/.hermes/memories/`, frozen into the system prompt at session start, so prefix cache survives. `memory` tool: add / patch / remove, errors when full instead of auto-compacting. plugins: Honcho, Hindsight, Supermemory, Mem0, OpenViking, Holographic |
| 3d | agent writes and refines skills | **true** | `skill_manage` (create, patch, write_file, remove_file, delete). trigger: `skills.creation_nudge_interval: 15` / `memory.nudge_interval: 10`, plus `agent/background_review.py`: after a turn a **forked** agent (16-iteration cap, same model and cached prompt by default) runs in a daemon thread with only skill or memory tools plus `read_file`/`search_files`. prompt: "Be ACTIVE — most sessions produce at least one skill update". skills live in `~/.hermes/skills/<name>/SKILL.md`. the index sits in the system prompt under `## Skills (mandatory)` in `<available_skills>` |
| 4 | parallel tool classification + conflict detection | **true** | `agent/tool_dispatch_helpers.py`. `_NEVER_PARALLEL_TOOLS = {clarify, manage_connections, manage_catalog, setup_beat, set_theme}`. `_PARALLEL_SAFE_TOOLS` = read_file, search_files, session_search, skill_view, skills_list, web_search, web_extract, vision_analyze, image_generate, connectors__execute. `_PATH_SCOPED_TOOLS` = readers {read_file, search_files} + writers {write_file, patch}. `_plan_tool_batch_segments` canonicalizes paths (`realpath`/`normcase`, V4A patch headers parsed) and closes a parallel run when a new path overlaps a reserved one (same path or ancestor/descendant) and either side writes. anything unscoped is a barrier. `_MAX_TOOL_WORKERS = 8`, batch deadline 420 s |
| 5 | cron / continuations | **true** | gateway ticks every 60 s with a file lock. each run is a **fresh** session. `context_from` injects other jobs' last outputs, `continuity=true` injects its own last output. `[SILENT]` suppresses delivery. cron runs can't create cron jobs |
| 6 | ~20K tokens of prompt overhead | **plausible, setup-dependent** | issue #34667 measured `system_prompt chars: 26236` + `tools JSON bytes: 48948` for 37 tools, roughly 18–20K tokens. third-party reports run 14K–25K. hermes ships `hermes prompt-size` and a tool-slimmer plugin because of this. there's no official figure |

## mechanism by mechanism

### compaction pipeline (`agent/context_compressor*.py`)

`compress()` runs in this order (from the code comments):

1. reset attempt state. bail if there are too few messages.
2. "phases 1-2": prune tool results (passes 1–4 below), then plan the window `compress_start..compress_end` with aligned boundaries.
3. reuse a summary prepared in the background if there is one (`prepare_ahead: true`). otherwise scan for handoffs.
4. "phase 3": a feasibility check, then one summary call. on failure, use a deterministic fallback summary with the same headings (8,000 chars max) unless `abort_on_summary_failure`.
5. "phase 4": archive the window, assemble head + summary + tail, run `_sanitize_tool_pairs`.

the pruning passes, which make no model call:

| pass | what | protects |
| --- | --- | --- |
| 1 dedup | byte-identical results → back-reference to the newest copy | nothing needed (lossless) |
| 2 summarize | non-tail results > 200 chars → one-line stub per tool (`[read_file] read {path} from line {offset} ({n} chars)`, `[terminal] ran ... -> exit N, L line(s) output \| last: ...`, `[delegate_task] ...`) | last `protect_last_n` messages, the running turn |
| 3 args | truncate big old tool-call arguments (`key=preview`, 40 chars per value, 120 total) | tail |
| 3.5 images | keep the newest 3 image results | pending round |
| 4 pressure | if the protected tail alone is over its soft ceiling, demote tail results oldest → newest | the last 3 messages and the unanswered tool round |

the unanswered round gets a head + tail excerpt (600 chars each) with a note to page or re-read instead of re-running. every stubbed original is saved to `cache/pruned/` first, and a failed write keeps the result whole.

the summary prompt treats the transcript as data and says to keep identifiers "EXACTLY". on later compactions it sends `PREVIOUS SUMMARY:` + `NEW TURNS TO INCORPORATE:` with "PRESERVE all existing information that is still relevant" and "ADD new completed actions to the numbered list". the summary message starts `[CONTEXT COMPACTION — REFERENCE ONLY]` and says the latest user message wins.

anti-thrash: failure cooldown 600 s, timeout ladder 60 → 300 → 900 s, a deterministic fallback after 3 overload aborts, `finish_reason=length` aborts (a cut-off summary would silently drop memory), `_ANTI_THRASH_RECOVERY_SECONDS = 300`. pruned skills get `[SKILL_PRUNED: ... reload with skill_view(name='<skill>')]`. `todo_list` re-injects open items after compaction under `[Your active task list was preserved across context compression]` (pending and in-progress only).

### loop guards (`agent/tool_guardrails.py`)

the controller has no side effects and returns allow / warn / steer / block / halt.

| detector | warn | refuse |
| --- | --- | --- |
| identical call + identical result streak | 3 (note in result) | 5 (steer, call still runs) |
| identical 2–4 call cycle | 3 laps | 5 laps |
| same failing args | 2 | 5 |
| same tool, different failing args | 3 | halt at 8 (only with hard stop, default off when attended) |
| idempotent tool, same result | 2 | 5 |
| same successful write replayed | – | 6th refused |
| repeated big result (≥ 512 chars) | stubbed to a reference from the 2nd repeat | – |

pollers (`*_poll`, `*_get_result`, `process_manage`) are exempt. a successful mutation clears the no-progress counts. per-turn caps: 50 web searches, 50 subagents.

### prompt layout and caching

- the system prompt is joined as `stable` (identity, tool guidance) → `context` (project files capped at 20K+ chars with a 70/20 head/tail split, git snapshot, platform hints) → `volatile` (skills index, memory snapshot, timestamp). it's built once per session and frozen.
- anything that changes mid-session goes on the current user message or the newest tool result: recall results, plugin context, skill index changes, budget warnings.
- anthropic `system_and_3`: one breakpoint on the system prompt and three rolling ones on the last three messages.

### other long-run bits

- interrupts: the API call runs in a thread. a new message or `/stop` abandons it and the partial response is discarded.
- fallback providers on 429 / 5xx / 401 / 403. three empty Codex continuations count as `incomplete_response`.
- subagent stall monitor: 450 s idle between turns, 1200 s inside a tool, a warning at ~80% of the idle window.
- filesystem checkpoints: opt-in. a shadow git repo snapshots before `write_file`/`patch`/destructive shell commands, at most one per dir per turn, 20 per project. `/rollback`.

## evendeeper map

| hermes mechanism | evendeeper status | evidence |
| --- | --- | --- |
| compaction trigger ~50% | **exists, effectively** | `compaction-basic/src/config.ts`: `thresholdRatio 0.8`, but `headroomTokens 65_536` comes off the top: `threshold = min(window × 0.8, window − maxOutput − 65,536)`. at 196,608 with 32K output that's ~98K, about 50%. depends on the route's max output |
| 85% safety net | **exists** | `compactIfNeeded('context-overflow')` prunes and then compacts on a provider overflow, ignoring the tail policy |
| cheap prune before summary | **partial** | `compaction-tool-result-pruner` runs first on pressure. but it only head/tail-trims results > 8,192 chars (4,096 + 1,024). it touches the recent tail too, has no dedup, no one-line stubs and no arg truncation. originals stay in the session log, which the model can't re-read. results under 8K are never shrunk |
| verbatim tail | **exists** | `retainRatio 0.16` of the message budget (~26K at 196K). region selection never splits a call group (`region.ts`, `compaction/src/tool-pairing.ts`) |
| protected head (first user exchange) | **missing** | `region.ts` starts the range at the first non-system node. the original request gets summarized away after the first compaction |
| structured summary template | **missing** | `summarizer.ts` `COMPACTION_INSTRUCTION` is a free-form 4-bullet "handoff summary" |
| iterative summary update | **partial** | the instruction says to merge an earlier `<compacted-summary>` block. there's no explicit previous-summary / new-turns framing |
| deterministic anchors | **partial** | `manifest.ts` carries `<recent-files>` (20) and `<latest-failure>` (2,000 chars). no anchor index for errors, commits, urls or user messages |
| todo survives compaction | **partial** | the todo projection survives (`tool-todo/README.md`), but nothing re-injects it at compaction. the reminder only fires after `intervalSteps` (default 64) of no writes |
| aux summary model | **exists** | `summarizationProvider/Model`. the default reuses the conversation route *and* replays its prefix so the KV cache is reused. for a single local GPU that's better than a second model |
| summary failure handling | **partial** | `compactionRetries 1`, `MAX_TOKENS` fails closed. no deterministic fallback, no cooldown |
| subagent isolation + summary return | **exists** | separate sessions, depth 1 (`subagent.maxDepth`), `maxActiveSubagents 8`, structured output, Done/Remaining/Findings at the cap |
| shared budget parent + child | **n/a** | hermes doesn't share either. evendeeper has child `maxSteps 15` (`step-budget.ts`) and root `--max-steps` / `--max-tokens-total` / `--timeout` in headless (`bundle/headless/src/budget.ts`, uncommitted) |
| budget checkpoint warning in tool result | **missing** | `attachReportBudget` only fires *at* the limit, as a new message. nothing warns earlier |
| loop guards | **partial** | `repeat-tool-reminder` + `thrash.ts`: repeat reminder, edit/revert (`revertRepeats 2`), same failure after edits (`failureRepeats 3`), escalating to refusal. no idempotent no-progress, no 2–4 cycle detection, no repeated-result stub |
| parallel read-only tools | **exists** | `core/tools/src/batch.ts`: fail-closed `isConcurrencySafe`. read, glob, grep, read_image, jobs, subagent spawn and session tools run in parallel (max 10). writes and shell are exclusive barriers |
| path-scoped parallel writes | **missing** | write/edit to different files run one at a time. no path reservation |
| SQLite WAL + FTS5 + recall tool | **exists, off** | `session-query-sqlite` (fts5 `unicode61`, WAL default), `tool-session-query` with `session_search` and 4 more tools. the `experimental-session-search` bundle ships switched off |
| memory store + frozen snapshot | **partial** | `EVENDEEPER.local.md` / `AGENTS.md` loading. saving is prompt-only. i didn't check whether a mid-session edit changes the system prompt |
| agent-written skills | **missing** | `skill`, `skill-filesystem`, `tool-skill` only discover and load. nothing writes or patches `SKILL.md` |
| background review fork | **missing** | `experimental/auto-review` exists but i didn't check what it does. no post-turn memory/skill fork |
| cron continuations | **partial** | `schedule/tool-schedule`, `goal` + `goal-round-driver` (256-round cap), `experimental/session-auto-resume` (off). no `context_from` / `continuity` chaining that i saw |
| file checkpoints / rollback | **partial** | see HARNESS-LAYERS.md (web-only captures, no restore) |
| prompt-size tool | **missing** | there's a prefix-stability test (`request-reconstruction.spec.ts`) but no per-surface token breakdown |

## what to build

ranked by my guess at benchmark impact per unit of effort on qwen ~35B-A3B at 196k. every item is a plugin row or config key, default **off**, so it can be A/B'd with `research/uat/run.mjs` the same way as the earlier conditions. the effect column is a guess, not a measurement.

| # | build | where / how | config (default) | size | expected effect on the local model |
| --- | --- | --- | --- | --- | --- |
| 1 | **checkpoint carries the task**: first user message verbatim, open todos, active goal | `compaction-basic/src/manifest.ts`: add `<original-request>` (first non-system user message, capped), `<open-todos>` (read the `todoReminder` projection the way the reminder does: pending + in_progress only), `<goal>` (from `ctx.goal` if mounted). same carry-forward rule as `<recent-files>` so it survives repeat compactions | `manifestRequestChars: 0`, `manifestTodos: false`, `manifestGoal: false` (0/false = off) | S | high. after compaction the model still knows what was asked and what's left. this is the single most common way long runs drift. continuation also stops thinking it's done |
| 2 | **structured, iterative summary** | `summarizer.ts`: alternative `COMPACTION_INSTRUCTION` with hermes' headings (Goal, Constraints, Completed Actions, Active State, Blocked, Key Decisions, Errors & Fixes, Relevant Files, Next Steps, Critical Context). when the region has a `<compacted-summary>`, frame it as `PREVIOUS SUMMARY` + `NEW TURNS` with "preserve, add, move in-progress to done". keep it as the final user message so the prefix-cache trick stays | `summaryTemplate: 'freeform' \| 'structured'` (`freeform`) | S | medium-high. small models write vaguer free-form summaries and lose details across 2+ compactions. fixed headings make them fill in Blocked and Next Steps |
| 3 | **stub old tool results before summarizing** | `compaction-tool-result-pruner`: a second mode. (a) dedup byte-identical results, (b) results outside the retained tail and over `stubMinChars` become a one-line stub per tool (read: path+range+chars, shell: command+exit+lines+last line on failure, grep/glob: pattern+hit count), (c) put the original in `spill-local` and add its locator so `read` can page it. tail untouched. runs on the same pressure hook | `mode: 'trim' \| 'stub'` (`trim`), `stubMinChars: 2000`, `dedup: false` | M | medium-high. often avoids the summary call entirely, so there's no lossy rewrite and the prefix stays warm. shorter context also helps a 3B-active model directly. the spill locator keeps stubbing recoverable |
| 4 | **budget checkpoint note in the newest tool result** | `subagent/src/step-budget.ts`: optional early threshold in `attachReportBudget`. once, at `warnRatio × limit`, append hermes' wording ("checkpoint durable progress now: update todos / notes, then continue; do not stop because of this") to the last tool result in `agent/pre-step`, never as a new message. reuse it for the headless root budgets | `warnRatio: 0` (off); try 0.8 | S | medium for unattended runs. the model writes todos / handoff before the hard stop, so the partial report and any resume start from real state. hermes removed its 70/90 nag because it made models quit early, so keep it one-shot and say "continue" |
| 5 | **no-progress and cycle detection** | `guard/repeat-tool-reminder`: add (a) idempotent no-progress: same read-only call + same result hash, warn at 2, refuse at 5, (b) 2–4 call cycles with identical args+results, warn at 3 laps, refuse at 5, (c) repeated large result (≥ 512 chars) → reference stub. exempt pollers (jobs status). any successful write clears the counts | `noProgress.enabled: false`, `cycles.enabled: false` | S–M | medium. small models loop on re-reading the same file or re-running the same failing test. thrash already catches the edit side. this catches the read and poll side |
| 6 | summary fallback + cooldown | `compaction-basic/src/index.ts`: on summary failure, land a deterministic checkpoint (manifest + last N user messages + "earlier turns dropped") instead of failing the turn. cool down for 5 min after 2 failures | `fallbackSummary: false` | S | low-medium. local servers time out on 100K-token summary calls. right now that can end a run |
| 7 | measure prompt overhead | a `dsh prompt-size` CLI or a headless `--print-prompt-size`: tokens for system prompt, tool schemas and instruction files, from the token meter | none | S | indirect. on a 196K window with slow local prefill, every 10K of fixed prompt costs latency on each cold request. measure before cutting tools |
| 8 | turn on session recall for long projects | mount `experimental-session-search` in a uat condition. no code | bundle off (existing) | S | low on single-session benchmarks. useful for multi-session work. it adds 5 tool schemas to every request, so measure with #7 first |
| 9 | path-scoped parallel writes | `core/tools`: `isConcurrencySafe(args)` + a new `scopePaths(args)` on write/edit. batch planner reserves canonical paths and breaks the parallel run on overlap where either side writes (hermes `_paths_overlap`: same path or ancestor/descendant) | `pathScopedWrites: false` | M | low. wall-clock only. it doesn't change correctness, and the multi-file-on-step-1 failure is about planning, not speed |
| 10 | post-session skill / memory review fork | new package: after `turn/end` on a session that used ≥ N tool steps, fork a child (step cap 16, tools: read, grep, `skill_write`, memory file edit only) with hermes' review prompt. needs a `skill_write` tool that writes `~/.dsh/skills/<name>/SKILL.md` through `skill-filesystem` roots, linted | `skillReview.enabled: false`, `minToolSteps: 15` | L | ~none on fresh-repo benchmarks. maybe positive over weeks of real use. risk: a 3B-active model writes bad skills that then cost context on every request. needs a write-approval stage |

things i'd skip:

- **a shared parent+child iteration budget.** hermes doesn't do it either, and the evendeeper child cap plus root budgets already bound runaway trees.
- **a second "gateway" threshold.** the provider-overflow path is the same safety net.
- **an auxiliary summary model by default.** for one local GPU, the current prefix-reusing self-summary is cheaper. keep the config for API users.

## sources

hermes source (main, read 2026-12-16):

- [agent/context_compressor.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/context_compressor.py)
- [agent/context_compressor_prune.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/context_compressor_prune.py)
- [agent/iteration_budget.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/iteration_budget.py)
- [agent/turn_iteration_prep.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/turn_iteration_prep.py)
- [agent/tool_executor.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/tool_executor.py)
- [agent/tool_dispatch_helpers.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/tool_dispatch_helpers.py)
- [agent/tool_guardrails.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/tool_guardrails.py)
- [agent/background_review.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/agent/background_review.py)
- [tools/delegate_task_tool.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/tools/delegate_task_tool.py)
- [tools/todo_tool.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/tools/todo_tool.py)
- [hermes_state.py](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/hermes_state.py)
- [cli-config.yaml.example](https://raw.githubusercontent.com/NousResearch/hermes-agent/main/cli-config.yaml.example)
- [repo root / README](https://github.com/NousResearch/hermes-agent)

hermes docs (hermes-agent.nousresearch.com → hermesagent.com):

- [context compression and caching](https://hermesagent.com/docs/developer-guide/context-compression-and-caching)
- [agent loop](https://hermesagent.com/docs/developer-guide/agent-loop)
- [prompt assembly](https://hermesagent.com/docs/developer-guide/prompt-assembly)
- [session storage](https://hermesagent.com/docs/developer-guide/session-storage)
- [memory](https://hermesagent.com/docs/user-guide/features/memory)
- [skills](https://hermesagent.com/docs/user-guide/features/skills)
- [delegation](https://hermesagent.com/docs/user-guide/features/delegation)
- [cron](https://hermesagent.com/docs/user-guide/features/cron)
- [checkpoints and rollback](https://hermesagent.com/docs/user-guide/checkpoints-and-rollback)

secondary, used only where marked:

- [issue #34667, prompt size measurement](https://github.com/NousResearch/hermes-agent/issues/34667)
- [mirrored commit noting removal of the 70/90 budget warnings](https://git.moleculesai.app/molecule-ai/hermes-agent/src/commit/0d0d27d45e4d6eeeb30d23f1011efff17b92e37e/website/docs/getting-started/quickstart.md) (a mirror, not the official repo)

evendeeper files read: `research/HARNESS-LAYERS.md`, `docs/CHANGES-FROM-DSH.md`, `packages/compaction/compaction-basic/src/{config,index,manifest,region,summarizer}.ts`, `packages/compaction/compaction-tool-result-pruner/src/{config,index}.ts` + README, `packages/compaction/compaction/src/tool-pairing.ts`, `packages/spill/spill-policy`, `packages/subagent/subagent/src/step-budget.ts` + README, `packages/core/tools/src/{batch,pipeline}.ts`, `packages/core/agent-loop/src/index.ts`, `packages/session-query/session-query-sqlite/src/{index,schema}.ts`, `packages/experimental/{session-search,tool-session-query}`, `packages/skill/*`, `packages/todo/tool-todo/src/reminder.ts` + README, `packages/goal/*` READMEs, `packages/experimental/session-auto-resume` README, `packages/bundle/headless/src/budget.ts`, bundle and preset `cordis.patch.yml` rows.
