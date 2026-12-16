# change inventory (working notes for the docs)

source of truth for docs/CHANGES-FROM-DSH.md. upstream base = the commit `Import upstream Harness 0.3.0-rc.2 snapshot`. the three committed fork commits follow it on main (desktop preview, case study, portable host verification). everything under "this session" is uncommitted in the working tree.

## committed fork work (the three commits after the upstream import)

- branding: "DeepSeek Harness" → "EvenDeeper" in user strings, CLI, SDK, MCP OAuth client_name, codex clientInfo, harness identity line ("You are an AI agent powered by EvenDeeper."), harness-dev-context legacy prefixes (old logged prompts may no longer match), model catalog refusals. provider-neutral copy ("provider account", "Provider search API") in 8 locales. package names, `dsh` CLI, `dsh:` scheme, DSH_* env, ~/.dsh, x-deepseek-harness- headers unchanged. new icons (anglerfish).
- anthropic cache retention default `short` in pi-ai adapter (packages/llm/llm-pi-ai/src/cache-options.ts) — mirrors Claude Code prompt caching.
- stableTools tool-name sort (packages/llm/llm/src/stable-tools.ts) — REMOVED this session (see below).
- todo continuation `continueUntilDone` (packages/todo/tool-todo/src/index.ts): on turn-stopping with open todos, steers "continue" into the same turn; stall counter; blocker report after 3 stalls; blocks at 4. ~ Claude Code TodoWrite + Stop-hook style keep-going. on in standard/ptc/cordis presets.
- persona rewrite in standard/ptc presets ("You are EvenDeeper, a coding agent…" + 7 policy lines: plan with first read, delegate, background verification, success criteria + evendeeper-preview skill, EVENDEEPER.local.md memory, diff vs request). prompt-only.
- goal-round prompt asks to rerun checks / exercise previewable changes (packages/goal/goal-round-driver/src/prompt.ts).
- computer-use windows `backgroundOnly` / EVENDEEPER_BACKGROUND_ONLY=1 (packages/computer-use/cua-windows).
- System.Text.Json 11.0.0 → 11.0.1 security fix; CuaProtocol multi-targets net48;net10.0.
- skill `evendeeper-preview` (packages/preset/agent-preset/skills/evendeeper-preview): headless chrome scenario runner at 390/1440 px, loopback only, final assertion required, overflow check, `.claude/launch.json` autoVerify with --auto. ~ Claude Desktop preview/auto-verify.
- client UI: brand mark/name in all builds, new hero, composer focus ring, `evendeeper:completed` event, behavior settings (completion chime, show turn duration, wrap code, reduce motion) in localStorage evendeeper.behavior.v1, evendeeper.css theme, sidebar restyle.
- desktop: productName EvenDeeper, dev IPC status no-op fix on unpackaged windows, welcome screen restyle, EvenDeeper.cmd launcher.
- tools/portable (windows x64 portable build + smoke.mjs), tools/dashboard (loopback dashboard, check.mjs).
- research docs (README case study, LEDGER, CAPABILITIES, PROJECT, quality-gap, inventory scan).
- regression introduced: mojibake (â€”) in plan-mode text of standard/ptc presets — FIXED this session.

## this session — claude code parity (grouped)

### instructions / memory  (~ CLAUDE.md, CLAUDE.local.md, nested CLAUDE.md, # memory)
- default instruction candidates now AGENTS.md, CLAUDE.md, EVENDEEPER.md and *.local.md variants everywhere (packages/context/agent-instructions/src/config.ts); preset overrides removed; test evendeeper-candidates.spec.ts.
- Settings → Instructions page: edits $DSH_HOME/AGENTS.md, project EVENDEEPER.md, EVENDEEPER.local.md with sha-256 version conflict check (new package packages/client/ui-settings-instructions; host remote instructionFiles).
- subdirectory instruction files load lazily on first touch; now also triggered by grep results (packages/context/agent-instructions/src/index.ts). already existed for read/write/edit.
- persona line names EVENDEEPER.md / EVENDEEPER.local.md.

### task list  (~ TodoWrite + pinned task list)
- todo_write description says use it for 3+ steps / several asks.
- empty-list reminder (`reminder.emptyListIntervalSteps`, presets use 2) nudges once toward a list (packages/todo/tool-todo/src/reminder.ts).
- TodoPanel restyled like Claude desktop: expanded by default, filled check / spinner ring / dashed ring glyphs (packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx).
- activity line: "Running commands for 5m 22s" names the in-flight tool kind (packages/client/ui-chat RunningStatus.tsx, ChatFlow.tsx, key chat.activityFor).

### hooks  (~ settings.json hooks)
- hooks-claude-code bridge mounted in base bundle with configPath $DSH_HOME/settings.json; missing file silent; Claude tool names (Bash, Write, Edit, MultiEdit, Read, Grep, Glob, WebFetch, WebSearch, Task/Agent) match EvenDeeper tools; payload tool_name = Claude name, dsh_tool_name = native. SessionStart/UserPromptSubmit/Stop skip subagents (also in hooks-codex). gate exception in scripts/check-workspace-constraints.ts. windows hooks run in PowerShell.

### permissions  (~ permissions.allow/deny/ask, plan mode)
- new package packages/guard/tool-permission-rules: deny→ask→allow rules in Claude Code syntax `Tool(spec)`, deny as monotonic guard; shell screening for bash+pwsh (chaining, $(), backticks, subshells, pipe-to-interpreter, redirects); read-only mode in plan mode enforced at the router. reads `permissions` from $DSH_HOME/settings.json with Claude tool-name mapping (src/settings.ts). mounted in base bundle with readOnly.when: plan-mode, unmatched: pass.
- read-before-edit (fs-observation-policy) now ON in base bundle for every surface (FS_NOT_OBSERVED / FS_STALE_VERSION). preset-scoping support added to the policy.

### subagents  (~ Task tool limits)
- depth limit 1 and permission inheritance already existed (verified).
- new per-turn step cap `maxSteps` default 15 with partial Done/Remaining/Findings report (packages/subagent/subagent/src/step-budget.ts). behaviour change: in-process subagents were unlimited.

### context  (~ compaction, prompt caching, thinking)
- compaction manifest: <recent-files> + <latest-failure> carried across compactions (packages/compaction/compaction-basic/src/manifest.ts; manifestFiles 20, manifestOutputChars 2000).
- pi-ai `historyReasoning: all | current-turn` opt-in thinking stripping.
- prefix-stability test (packages/core/agent-loop/tests/request-reconstruction.spec.ts); live check: step 2 cacheRead 12,595 = whole step 1.
- output spill already existed (spill-policy, 12,500 tokens).

### loop control
- repeat-tool-reminder extended: edit/revert thrash + same-failure-after-edits detection, escalation to honest "stuck" status then tool refusal (packages/guard/repeat-tool-reminder/src/thrash.ts). ON in base bundle (thrash.enabled, escalate).

### modes / tools
- Claude mode preset (packages/bundle/web-app/presets/claude.patch.yml, order 1.5): standard tools + persona with Claude Code habits + continuation; deterministic multi-step transforms go to a PTC subagent via agent_preset (per-task auto-switch impossible: preset locks after first turn; run_code can't sit beside direct tools).
- image reading verified end to end (read_image; basalt declares image input).
- steering queue already existed (Agent.steer; composer queue/steer). doc comments fixed.

### settings  (~ Claude desktop Code tab)
- notifications (finished / needs input, only when unfocused), keep computer awake while sessions run (desktop power blocker), send with Ctrl/Cmd+Enter, show thinking. see research/SETTINGS-PARITY.md for full table incl. skipped (default model/effort picker, auto-archive, output style).

## this session — individual fixes / improvements (no claude code counterpart)
- profile root config written atomically (temp + rename) — fixed concurrent headless crash "config file must be a top-level array" (apps/cli/src/profile-boot.ts).
- duplicate accessible label "completed completed, took 4s" fixed (TurnProcessNodeView renders one variant).
- stableTools removed: research/benchmarks/dispatch.mjs showed upstream already orders tools; sort overrode explicit toolOrder in 68/68 catalogs and moved cache prefix in 6/7 deferred-tool additions.
- identity line rename fixed 10 failing system-prompt tests; ~54 client test failures from the rebrand fixed; theme gate violations (raw colours, focus rings, ungated hover) fixed; brand.localBuild unified in 8 locales; brand name moved to locale.
- behavior.ts JSDoc / empty-catch fixes; cache-options JSDoc.
- mojibake in presets fixed.
- codex subagent test string.

## measurements (UAT, same model qwen4-abliterated-nvfp4 on local basalt server)
- 15 behaviour cases: base 55/75 73% (62–82), evendeeper 69/75 92% (84–96), claude code 42/45 93% (82–98). evendeeper−base +18.7 pts (bootstrap 5.3–33.3).
- 12 benchmark-shaped cases: base 35/36, evendeeper 36/36, claude code 36/36 (ceiling).
- multi-step checklist case fails under all three (model writes files in parallel on step 1).
- claude code "remember" saved to its auto-memory folder; grader fixed and rerun 3/3.
- files: research/evidence/uat-*.json, bench-*.json, uat-claude-code*.json, research/uat/report-ab.md.
- these numbers predate enabling read-before-edit, permission rules, thrash detection and the compaction manifest — rerun pending.

## pending / in flight
- web toolkit (fetch/search/crawl/browser/reddit) — research in research/web-toolkit/RESEARCH.md.
- forensics: research/forensics/claude-vs-dsh.md (assetto corsa vs dsh project), research/forensics/request-audit.md (byte-level request diff).
- snapshot refresh on macOS/Linux needed (minimal-image-compaction; web snapshots that write files now hit read-before-edit).
- optimisation pass after everything else.

## 2026-12-16 (later) — next round, uncommitted

### computer use (packages/computer-use/cua)
- cua.getCapabilities().methods lists SDK-callable names; app.getWindows() rows are Window objects (row.getScreenshot()); wrong-object calls throw a TypeError naming the valid methods (forensics: 24 "is not a function").
- consent fails fast with APP_APPROVAL_UNAVAILABLE under approval policy never or with no answerer (was a 120 s hang). new opt-in preGrantedApps. 1505 tests pass.

### task list (packages/todo/tool-todo)
- reminder.promptNudge: multi-deliverable detection (≥3 list lines / ≥3 distinct file names / ≥2 sequencing words) puts the plan nudge before the first model call.
- reminder.emptyListMaxPerTurn (default 2) with doubling back-off between empty-list reminders.
- on in web-app + sdk-preset standard/ptc/claude presets and the UAT overlay.
- smoke: multi-step-plan (0/5 in every condition before) passed 1/1 with todo_write as the first tool call. single run, not a rate.

### persona (standard/ptc/claude presets)
- planning rule unconditional for 3+ deliverables; harness reminders / denied calls / parallel calls / file:line / act-when-ready line.
- git line: commit/push only when asked, branch first, no secrets, no -i, gh.
- memory: update instead of duplicate, absolute dates. claude preset dropped "one focused step at a time". prompt-only.

### context
- working-directory-context: optional `environment` entry (platform, shell tool, session-start git snapshot) + gitTimeoutMs; system-prompt context order ENVIRONMENT 105.
- decision: NOT on in shipped headless (timestamped / OS-specific text breaks headless golden tests). on in research/uat/evendeeper.patch.yml together with time-context.
- headless parity (persona, continuation, skills) is an open gap: research/HARNESS-LAYERS.md gap 1.

### output budget (packages/llm/llm-pi-ai, compaction-basic)
- default maxTokens 128,000 → 32,000. pi-ai already clamps to window − prompt − margin (tests pin it).
- opt-in discoverLimits: GET /models once (max_model_len, max_context_length, n_ctx, meta.n_ctx, meta.n_ctx_train; architecture.input_modalities), window = min(configured, reported).
- live: stock request max_completion_tokens 32000 (was 128000); with discovery + configured 1,000,000 window the request clamped to 183,568.
- compaction-basic: summary falls back to the destination route when the previous route is gone after a model switch (fixed MODEL_SWITCH_COMPACTION_FAILED, forensic F7).
- known gap: windows ≤65,536 with default 64k headroom log "no pressure budget".

### tool surface
- edit/write results end with "(file state is current in your context — no need to read it back)"; old_string guidance strips read line-number prefixes.
- grep: output_mode (files_with_matches default — behaviour change), -i, -A/-B/-C, multiline, type, head_limit, offset.
- bash-local Git Bash detection (resolve.ts findGitBash, bashPath) — not enabled in bundles on win32 yet (pending integration).
- pwsh guidance: no inline python -c, use a script file or here-string; node file.test.js under the sandbox; git mechanics in shell tool descriptions; PYTHONUTF8=1 / PYTHONIOENCODING=utf-8 for bash and pwsh.
- wrong-user home path hint on FS_NOT_FOUND for read / read_image / edit / write.
- skipped: hiding sandbox params under approval never (needs a core registry change, moves the cache prefix).

### headless budgets (packages/bundle/headless)
- --max-steps (≈ claude -p --max-turns), --max-tokens-total, --timeout. Done/Remaining/Findings partial report; final.reason max_steps / max_tokens_total / timeout; exit 1. 157 tests; live --max-steps 2 verified.

### research
- research/HARNESS-LAYERS.md: layer matrix + top 8 gaps.
- research/uat/hard-cases.mjs: 18 cases (long-horizon, recovery, windows-shell, large-output, scope-safety, honesty, ambiguity, memory-instructions, planning, read-before-edit, image, docs-research, multi-language). every verifier self-tested against a correct and a wrong solution (18/18). runner: dsh condition (pristine upstream worktree, AGENTS.md mapping), DSH_HOME per condition/worker, binary fixtures.
- research/web-toolkit/RESEARCH.md: web_fetch had no SSRF protection despite comments claiming it. fix in progress (web agent).
- GVS5H (arXiv 2608.26480, ledger-based self-orchestration; Qwen3.8-27B LiveCodeBench hard 66.8→92.4): ledger files, no-progress guard, cut-off summarizer, verifier override, finalizer, optional brainstorm — being built behind switches in claude mode, default only if it wins an A/B. Hermes Agent mechanisms researched for the same A/B.

### decisions
- ship as its own windows exe: NSIS installer + optional portable exe via the existing electron-builder setup. cross-harness plugin/MCP kit judged not worth it (most gains live inside the loop). unsigned builds trigger SmartScreen.

### in progress (not done)
- claude mode v2 (task-adaptive routing, explore/plan/worker agent types, .claude/agents loader, coordinator).
- overnight reliability (outage backoff, resume, soak test).
- web toolkit.
- project-level .claude/settings*.json + default ask rules for destructive commands; .mcp.json support.
- final 3-way benchmark (DSH vs Claude Code vs EvenDeeper, plus claude mode conditions).
- UAT rerun: published numbers predate all of the above.
