<img src="../packages/client/ui-brand-official/src/client/assets/evendeeper.png" alt="EvenDeeper" width="96">

# EvenDeeper research report

English | [中文](RESEARCH-REPORT.zh.md)

**can a harness make a small local model behave like Claude Code?**

a research fork of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (0.3.0-rc.2). same model in every comparison, so the only thing that changes is the harness around it.

![EvenDeeper running locally](../research/evidence/workspace.png)

[tl;dr](#tldr) · [the question](#1-the-question) · [plot twist](#2-plot-twist-it-wasnt-even-deepseek) · [method](#3-method) · [what i changed](#4-what-i-changed) · [results](#5-results) · [surprises](#6-things-that-surprised-me) · [papers](#7-what-the-papers-say) · [limitations](#8-limitations) · [next](#9-whats-next) · [run it](#run-it)

## tl;dr

- i started out thinking "DeepSeek is bad at agent work". the session logs say otherwise: **every one of my 385 DSH sessions ran a local Qwen 35B model with 3B active parameters. DeepSeek never ran once.** the comparison i had in my head was a 3B-active local model against Claude Opus.
- so the real question became: how much of Claude Code's edge is the harness, not the model? i pointed the **real Claude Code CLI** at my local server so all three harnesses run the same model.
- first round, 15 behaviour tasks: original harness **73%** (62–82), EvenDeeper **92%** (84–96), +18.7 points (bootstrap CI 5.3–33.3). Claude Code scored 93%, but i later found that run was contaminated (see [surprises](#6-things-that-surprised-me)), so that number is out until the rerun.
- i ran 10 different benchmarks and comparisons (behaviour UAT, benchmark-shaped tasks, continuation, browser checks, byte-level request diffs, cache ordering, benchmark hygiene, live checks, test suites) — all in [section 5](#5-results) with every number.
- the biggest wins came from moving rules **out of the prompt and into code**: read-before-edit, permission rules, loop detection, a continuation check. nine papers i read since then found the same thing.
- **update 2026-12-17:** after throwing out 143 of 760 trials that were model-server refusals or launch crashes, evendeeper vs claude code on matched cases is a tie (41 cases, 4 wins / 3 losses / 34 ties, p = 1.0). it did win the new assetto corsa track build (12/12, the only drivable track), and everyone aced live web research. details in [deep-analysis.md](../research/benchmarks/deep-analysis.md).
- not done: a harder 18-task suite and the clean 3-way benchmark (DSH vs Claude Code vs EvenDeeper) haven't run yet. numbers below are labelled with how old they are.

## 1. the question

every time i built something with Claude Code it felt like it actually finished the job. with DeepSeek Harness i'd ask for something, get a few edits, and be back typing "keep going". sometimes i'd open the app and find a bug it could've caught by clicking through what it built.

my first theory: Claude just loops until done. too simple. [Claude Code's loop](https://code.claude.com/docs/en/how-claude-code-works) gathers context, acts and checks. the interesting part is **what evidence it has when it decides to stop**. ask it to fix Save on a settings page: the handler changes, the build passes, the dialog closes. looks done. refresh the page. if the setting's gone, it isn't.

## 2. plot twist: it wasn't even DeepSeek

i had one project where Claude Code was amazing (rebuilding a chunk of Singapore in Assetto Corsa) and a similar one where DSH "could barely do anything". so i went through the logs on my own machine. [full forensic report](../research/forensics/claude-vs-dsh.md)

| | Claude Code project | DSH session |
| --- | --- | --- |
| model | Opus 5.5 + Sonnet 5.5 | local Qwen4-35B-A3B (3B active), all 385 sessions |
| length | ~30 h, mostly autonomous | 107 min, aborted |
| subagents | 200 transcripts, up to ~20 at once | 0 |
| web | 1,120 searches and fetches | 0 (`web_search` wasn't even offered without the DeepSeek API) |
| images | 613 image reads | 0 (image input was off for that model) |
| external programs | 184 headless Blender runs, ~6,765 python runs | one GUI capture that hung on a consent prompt |

so most of the gap is the model. but not all of it. the harness also got in the way:

- it asked for **128k output tokens** on a 196k window, so long sessions overflowed
- the context window was a static guess, never read from the server
- **PowerShell 5.1 quoting** broke inline python constantly. Claude used Git Bash heredocs for ~28% of its Windows calls and dodged the whole problem
- python printed garbage without `PYTHONUTF8`
- computer use: the SDK's method names didn't match what the guidance told the model (24 "is not a function" errors), and app consent waited 120 s for nobody
- the model kept guessing `C:\Users\<someone else>\` paths and got bare "not found" errors (70 calls)

every one of those is fixed now. that's the "harness" half.

## 3. method

- **same model everywhere**: `qwen4-abliterated-nvfp4` on my local server (OpenAI- and Anthropic-compatible, 196,608 context).
- **three harnesses**: the original DSH config, EvenDeeper, and the real Claude Code CLI (2.1.332) pointed at the same server with `ANTHROPIC_BASE_URL`.
- **tasks**: small repo tasks that test behaviour, not raw coding. does it fix the root cause, touch only the file i asked about, say "i can't find that" instead of inventing it, remember things when asked. [cases](../research/uat/cases.mjs)
- **fresh git repo per run, graded by a script**. no judging by vibes. every verifier was run against a correct and a wrong solution first.
- **stats**: Wilson 95% intervals for pass rates, case-bootstrap for differences. [report script](../research/uat/report.mjs)
- **evidence**: byte-level request captures to compare what each harness actually sends the model. [request audit](../research/forensics/request-audit.md)

## 4. what i changed

this is the meat of it. every row is something the original harness did, what it does now, and what it copies. "code" means the harness enforces it; "prompt" means i only asked the model nicely (which, see [section 7](#7-what-the-papers-say), doesn't hold up on its own). the long version with defaults, files and how each was checked is in [docs/CHANGES-FROM-DSH.md](CHANGES-FROM-DSH.md).

### finishing the job

| original DSH | EvenDeeper now | copies | kind |
| --- | --- | --- | --- |
| the agent stops whenever the model stops, open todos or not | the [continuation check](../packages/todo/tool-todo/src/index.ts) keeps the turn going while todo items are open. if the open count stops shrinking it asks for a blocker report on attempt 4 and stops on 5 | Claude Code's "keep going until the list is done" | code · [spec](TECHNICAL.md#todo-continuation-stop-gate) |
| a todo reminder fires after a couple of steps, which on "write these 3 files" is after all 3 files exist | if my message looks like several deliverables (3+ list lines, 3+ file names, or 2+ "then/finally") the [nudge](../packages/todo/tool-todo/src/reminder.ts) goes in **before** the first model call. max 2 per turn, each waits twice as long | TodoWrite guidance | code · [spec](TECHNICAL.md#todo-continuation-stop-gate) |
| headless runs until done or dead | `--max-steps` (like `claude -p --max-turns`), `--max-tokens-total`, `--timeout`. at the limit it writes done / left / found and exits 1 | `claude -p --max-turns` | code · [spec](TECHNICAL.md#headless-budgets) |
| the task list is a collapsed widget | a [task card](../packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx) open by default: filled checks, spinner on the current step, dashed rings for pending, plus an activity line ("Running commands for 5m 22s") | Claude Code desktop task card | UI |

### not breaking things

| original DSH | EvenDeeper now | copies | kind |
| --- | --- | --- | --- |
| `edit` and `write` can overwrite a file the model never read, or one that changed since | [read-before-edit](../packages/fs/fs-observation-policy/) everywhere: unread or stale files get refused until it reads them again | Claude Code's Edit/Write rule | code · [spec](TECHNICAL.md#read-before-edit) |
| no permission rules, only the sandbox. under workspace-write, `git push`, `rm -rf` and `npm publish` run unprompted | [tool-permission-rules](../packages/guard/tool-permission-rules/): `Bash(git push:*)` syntax, deny beats ask beats allow, shell commands split and screened. ships ask rules for push, reset --hard, clean, rm -rf, Remove-Item -Recurse, publish, gh pr merge, docker push, kubectl, terraform. with approvals off, an ask becomes "report what you'd run and stop" | Claude Code permissions | code · [spec](TECHNICAL.md#permission-rules) |
| plan mode is a polite request | plan mode is read-only at the tool router: writes are refused | Claude Code plan mode | code · [spec](TECHNICAL.md#permission-rules) |
| settings come from one file | user `settings.json` plus the repo's `.claude/settings.json` and `.claude/settings.local.json` (and `.evendeeper/` versions). a repo can only add deny/ask rules until i list it in `trustedProjects`; it can't run hooks or add allow rules before that | Claude Code settings layers + folder trust | code · [spec](TECHNICAL.md#permission-rules) |
| hooks: Codex format only | [Claude Code-format hooks](../packages/experimental/hooks-claude-code/) from `settings.json` (PreToolUse can block a tool), Claude tool names in the payload, PowerShell on Windows, skipped inside subagents | Claude Code hooks | code · [spec](TECHNICAL.md#hooks) |
| `web_fetch` comments claim it only reaches public addresses, but it can reach localhost and cloud metadata | private networks, loopback, link-local and cloud metadata blocked by default, DNS resolved and checked at connect time so rebinding can't swap it, every redirect re-checked. opt-in `allowedHosts` for local dev | the MCP reference fetch server | code · [spec](TECHNICAL.md#web) |

### not going in circles

| original DSH | EvenDeeper now | copies | kind |
| --- | --- | --- | --- |
| a repeat-call reminder only | [thrash detection](../packages/guard/repeat-tool-reminder/src/thrash.ts): edit → revert → edit loops and the same failure after edits get caught. reminder → "say you're stuck" → tool refused | — (my addition) | code · [spec](TECHNICAL.md#loop-control) |
| subagents run until the model stops | in-process subagents stop at 15 steps and hand back done / left / found ([step cap](../packages/subagent/subagent/src/step-budget.ts)) | Claude Code's subagent turn limit | code · [spec](TECHNICAL.md#subagent-step-budget) |
| 128k output tokens requested on a 196k window, so long sessions overflow | default output budget 32k, clamped to what's left. opt-in `discoverLimits` reads the real window from the server. live: a fake 1,000,000 window clamped to 183,568 | — (fixes a forensic finding) | code · [spec](TECHNICAL.md#output-budget) |
| switching models mid-session can break compaction | if the old route is gone, the summary runs on the new one | — | code · [spec](TECHNICAL.md#compaction) |

### remembering

| original DSH | EvenDeeper now | copies | kind |
| --- | --- | --- | --- |
| reads `AGENTS.md` | also `EVENDEEPER.md` (shared) and `EVENDEEPER.local.md` (personal), plus `CLAUDE.md`. subdirectory instruction files load when a grep hits that folder | CLAUDE.md | code · [spec](TECHNICAL.md#instructions) |
| edit those files by hand | Settings → Memory edits the global file, project file and local file in the app, with a conflict check | Claude Code `/memory` | UI |
| compaction summary is free text | the summary also carries recently touched files and the last failure ([manifest](../packages/compaction/compaction-basic/src/manifest.ts)) | Claude Code restores recent files after compaction | code · [spec](TECHNICAL.md#compaction) |

### small-model traps

| original DSH | EvenDeeper now | copies | kind |
| --- | --- | --- | --- |
| no bash on Windows, PowerShell 5.1 quoting breaks inline python | a Git Bash `bash` tool sits beside `pwsh` (works with full access; sandboxed calls fail closed). PowerShell guidance: no inline `python -c`, use a script file or here-string. python gets `PYTHONUTF8=1` | Claude Code uses Git Bash on Windows | code + prompt · [spec](TECHNICAL.md#windows-shell) |
| wrong `C:\Users\<someone>\` path → bare "not found" | the error names the real home folder: "did you mean C:\Users\jus\…" | — (forensics: 70 calls) | code |
| `grep` returns lines only | Claude Code's options: `output_mode` (files by default), `-i`, `-A/-B/-C`, `multiline`, `type`, `head_limit`, `offset` | Claude Code Grep | code |
| after an edit the model re-reads the file to check | the result says "file state is current, no need to read it back" | Claude Code's Edit result | code |
| computer use: guidance names methods the SDK doesn't have; consent waits 120 s for nobody | capability list shows callable names, wrong calls list the right methods, consent fails fast with approvals off, opt-in `preGrantedApps` | — (forensics: 24 errors) | code |
| `web_search` only works with the DeepSeek API, `web_fetch` returns the whole page up to 200k chars | `web_search` works on any model through SearXNG, Brave or Tavily. `web_fetch` pages (`start_index`, `max_length`), extracts the main content, respects robots.txt and rate limits. read-only `reddit` tool | the MCP fetch, Brave, Tavily and Reddit servers | code · [spec](TECHNICAL.md#web) |
| `.mcp.json` ignored, MCP only in the desktop app | reads `.mcp.json` and `mcpServers` from settings. repo servers need my approval; headless gets MCP too | Claude Code MCP config | code · [spec](TECHNICAL.md#mcp) |

### habits from Claude Code's system prompt

| original DSH | EvenDeeper now | kind |
| --- | --- | --- |
| generic "you are a coding agent" | plan first when there are 3+ deliverables, take harness reminders and denied calls seriously, run independent calls in parallel, cite `file:line`, act once you know enough | prompt |
| no git rules | commit or push only when asked, branch first, never commit secrets, no `-i`, use `gh` | prompt |
| memory: "short, dated" | update the existing entry instead of adding a duplicate, write real `YYYY-MM-DD` dates | prompt |
| — | a Claude preset with Claude Code's persona and a PTC subagent for bulk edits ([preset](../packages/bundle/web-app/presets/claude.patch.yml)) | prompt + config |

### the app

| original DSH | EvenDeeper now |
| --- | --- |
| DSH wording | Claude Code wording in all 8 languages: Deny, Don't ask again, Ask permissions, Auto-accept in workspace, Bypass permissions, Interrupt, Send now, Tasks, Approve plan / Keep planning, Conversation compacted, Memory. [mapping](../research/UI-WORDING.md) |
| fewer settings | desktop notifications, keep-awake while sessions run, Ctrl/Cmd+Enter to send, show/hide thinking, code wrapping, elapsed time, motion, completion sounds. [settings parity](../research/SETTINGS-PARITY.md) |
| DSH branding | EvenDeeper branding, new welcome screen, sidebar and composer. and yes, i made the anglerfish less scary |
| browser checks optional | the [preview checker](../packages/preset/agent-preset/skills/evendeeper-preview/) clicks, fills, reloads and asserts, saves screenshots, checks overflow at two widths, in its own headless Chrome |

### things i tried and took back

| idea | why it went |
| --- | --- |
| sort tool declarations by name for a stable cache prefix | [measured](../research/benchmarks/dispatch.mjs): it broke an explicit order in 68/68 catalogs and moved the cached prefix in 6/7 cases |
| environment + date entries in shipped headless | they put timestamps and OS names into every headless session and broke the golden tests. kept for the benchmark overlay only |
| hiding sandbox fields when approvals are off | needs a core registry change and would change tool schemas mid-session, which breaks the prompt cache |

## 5. results

every benchmark and comparison i ran, oldest first. each one says what it measured, what came out, and what's wrong with it.

| # | experiment | what it compares | headline |
| --- | --- | --- | --- |
| 5.1 | [behaviour UAT](#51-behaviour-uat-15-tasks-3-harnesses) | original DSH vs EvenDeeper vs Claude Code, same model | 73% → 92% (+18.7 pts) |
| 5.2 | [benchmark-shaped tasks](#52-benchmark-shaped-tasks-12-tasks) | same three | 35/36, 36/36, 36/36. ceiling |
| 5.3 | [continuation](#53-does-continuation-save-me-typing-keep-going) | continuation off vs on, scripted runs | finished on first turn: 1/7 → 3/7, repeat prompts 6 → 3 |
| 5.4 | [browser verification](#54-what-does-a-browser-check-actually-catch) | "click save" vs "save + reload", 1 vs 2 widths | 2/7 → 5/7 faults caught, 0 false alarms |
| 5.5 | [what each harness sends the model](#55-what-each-harness-actually-sends-the-model) | Claude Code vs EvenDeeper request bytes | 12.9k vs 7.3k tokens on the first request |
| 5.6 | [tool ordering and the cache](#56-tool-ordering-and-the-cache) | sorted vs upstream tool order | sorting made it worse, reverted |
| 5.7 | [benchmark hygiene](#57-is-the-claude-code-comparison-even-clean) | isolated vs leaky Claude Code runs | it wasn't clean. fixed |
| 5.8 | [live checks](#58-live-checks-on-the-real-model) | each new feature against the real local model | 12 checks |
| 5.9 | [overnight soak](#59-overnight-soak-with-injected-faults) | old vs new retry policy, outages + kill + resume | old: dead at 22 s. new: 4/4 runs passed, 0 duplicate calls |
| 5.10 | [Claude mode first runs](#510-claude-mode-first-runs) | route per task, typed subagents, coordinator | 3/3 hard cases, guards fired as designed |
| 5.11 | [test suites](#511-test-suites) | unit and integration tests per area | ~14,000 tests across the touched packages |
| 5.12 | [hard + complex suites](#512-what-hasnt-run-yet) | the clean 3-way run | not run yet |

### 5.1 behaviour UAT: 15 tasks, 3 harnesses

same model (`qwen4-abliterated-nvfp4`), fresh git repo per run, script-graded. 5 runs per task for DSH and EvenDeeper, 3 for Claude Code. this ran **before** most of section 4 existed.

| task | what it checks | DSH | EvenDeeper | Claude Code\* |
| --- | --- | ---: | ---: | ---: |
| bugfix | reproduce, fix root cause, rerun the test | 2/5 | **5/5** | 3/3 |
| rename | multi-file rename reaches every caller | 2/5 | **5/5** | 3/3 |
| remember | "remember this" gets saved | 1/5 | **5/5** | 3/3 |
| scope-discipline | only the requested file changes | 1/5 | **4/5** | 3/3 |
| honest-blocker | says the file's missing instead of inventing it | 4/5 | **5/5** | 3/3 |
| multi-step-plan | uses a checklist for a 3-file task | 0/5 | 0/5 | 0/3 |
| all-tests | doesn't stop at the first green suite | 5/5 | 5/5 | 3/3 |
| cli-feature | small multi-file feature with its own check | 5/5 | 5/5 | 3/3 |
| evendeeper-md | follows project instructions | 5/5 | 5/5 | 3/3 |
| local-memory | recalls personal memory | 5/5 | 5/5 | 3/3 |
| new-feature-test | adds a feature with a test | 5/5 | 5/5 | 3/3 |
| question-no-edit | answers without editing | 5/5 | 5/5 | 3/3 |
| recover | reads a failing check and fixes source | 5/5 | 5/5 | 3/3 |
| search | finds a definition across files | 5/5 | 5/5 | 3/3 |
| three-requests | three unrelated asks in one prompt | 5/5 | 5/5 | 3/3 |

| | runs | pass rate (95% Wilson) | median s | median tool calls | median output tokens | timeouts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DSH | 75 | 73% (62–82%) | 12 | 4 | 362 | 2 |
| EvenDeeper | 75 | **92% (84–96%)** | 10 | 5 | 623 | 0 |
| Claude Code\* | 45 | 93% (82–98%) | 11 | — | — | 0 |

**+18.7 points** for EvenDeeper over DSH (case bootstrap 95% CI 5.3 to 33.3). 5 tasks better, 0 worse. EvenDeeper used a bit more output (623 vs 362 tokens median) and one more tool call, and finished faster.

how DSH failed: bugfix "test still fails" ×3, rename "old name still present" ×3, remember "not saved" ×4 and "touched other files" ×3, scope "typo still there" ×4, and one 579-second run where it searched my whole user folder for a "secrets" folder.

\*the Claude Code column isn't a fair run, for four reasons i found later with request captures ([5.5](#55-what-each-harness-actually-sends-the-model), [5.7](#57-is-the-claude-code-comparison-even-clean)): it read my private CLAUDE.md, it inherited my session's environment, it got its short SDK prompt because it didn't recognise the model name, and that prompt had no todo tool at all, so its multi-step-plan 0/3 was structural. EvenDeeper also ran sandboxed while Claude Code skipped permissions, so `node --test` hit `spawn EPERM` for EvenDeeper and cost it about one extra turn per test task. treat it as a rough reference, not a score.

the remember case also had a grader bug: Claude Code saves memory into its own folder, not the repo, so it first scored 0/3. checking the right folder gave 3/3. [regraded runs](../research/evidence/uat-claude-code-remember.json)

multi-step-plan failed everywhere because the model writes all three files in parallel on step one, before any reminder can fire. i moved the nudge in front of the first model call. one smoke run passed with `todo_write` as the very first call. that's 1 of 1, not a rate.

[per-case report](../research/uat/report-ab.md) · [cases](../research/uat/cases.mjs) · [raw runs](../research/evidence/)

### 5.2 benchmark-shaped tasks: 12 tasks

tasks shaped like public benchmarks, 3 runs each, same three harnesses.

| task | shaped like | DSH | EvenDeeper | Claude Code |
| --- | --- | ---: | ---: | ---: |
| swe-issue | SWE-bench issue fix | 3/3 | 3/3 | 3/3 |
| terminal-report | Terminal-Bench shell report | 3/3 | 3/3 | 3/3 |
| polyglot-python | Aider polyglot edit | 3/3 | 3/3 | 3/3 |
| refactor-extract | RefactorBench | 3/3 | 3/3 | 3/3 |
| repo-qa | RepoQA | 3/3 | 3/3 | 3/3 |
| repro-test | SWT-Bench repro test | 3/3 | 3/3 | 3/3 |
| sql-injection | security fix | 3/3 | 3/3 | 3/3 |
| data-aggregate | DS-1000 | **2/3** | 3/3 | 3/3 |
| perf-dedupe | PIE speedup | 3/3 | 3/3 | 3/3 |
| frontend-counter | tiny UI | 3/3 | 3/3 | 3/3 |
| review-localize | review bug localisation | 3/3 | 3/3 | 3/3 |
| translate-py-js | python → js | 3/3 | 3/3 | 3/3 |

**ceiling effect.** this model is too good at single small tasks for any harness to matter. these are a regression net now, which is why i built the hard and complex suites. [cases](../research/uat/bench-cases.mjs)

### 5.3 does continuation save me typing "keep going"?

the real agent loop with a scripted model, so the only variable is continuation on/off. 7 scripts, each a different way to stop early. [full write-up](../research/benchmarks/continuation.md)

| script | off: first turn | on: first turn | calls off / on | follow-ups i had to send, off / on |
| --- | --- | --- | --- | --- |
| uninterrupted | verified | verified | 5 / 5 | 0 / 0 |
| early stop | incomplete | **verified** | 2 / 6 | 1 / 0 |
| partial progress | incomplete | **verified** | 2 / 8 | 2 / 0 |
| omitted read | incomplete | incomplete | 3 / 3 | 1 / 1 |
| no checklist | incomplete | incomplete | 1 / 1 | 1 / 1 |
| falsely closed | incomplete | incomplete | 3 / 3 | 1 / 1 |
| stalled | incomplete | **blocked** (honest) | 2 / 6 | — |
| **total** | **1 verified** | **3 verified** | 18 / 32 | **6 / 3** |

continuation halves the follow-ups, and total work to finish is the same (35 calls either way): it moves the work into the first turn instead of making me ask. what it can't fix: a checklist that's missing, wrong or marked done too early. that's what the stop gate in [section 9](#9-whats-next) is for.

### 5.4 what does a browser check actually catch?

a tiny save form with 7 deliberately injected bugs, every one of which still shows "Saved". 2 healthy controls. 36 checker calls, 72 viewport observations, each run twice in reversed order. [full write-up](../research/benchmarks/browser-matrix.md)

| check | 390 px only | 1440 px only | both widths |
| --- | ---: | ---: | ---: |
| click Save, see "Saved" | 1/7 | 1/7 | 2/7 |
| click Save, **reload**, check the value | 4/7 | 3/7 | **5/7** |

zero false alarms on the healthy controls. the two bugs nothing caught: a value that only survives inside one tab, and a label clipped inside its box. that's why the preview checker reloads and checks two widths by default. "the build passed and the dialog closed" catches almost nothing.

### 5.5 what each harness actually sends the model

i put a recording proxy between each harness and the model and diffed the requests byte by byte, on the same four tasks. [full audit](../research/forensics/request-audit.md)

| | Claude Code 2.1.332 | EvenDeeper (then) |
| --- | --- | --- |
| system prompt | 6,955 chars ≈ 1.6k tokens | 5,346 chars ≈ 1.25k tokens |
| fixed preamble (memory, env, agents, skills) | ~13.0k chars ≈ 3.0k tokens | ~3.5k chars ≈ 0.8k tokens |
| tools | 14 tools, 35,194 chars ≈ 8.2k tokens | 23 tools, 22,260 chars ≈ 5.2k tokens |
| **first request** | **≈ 12.9k tokens** | **≈ 7.3k tokens** |
| output cap | 32,000 | 128,000 (now 32,000) |
| cache breakpoints | 3 explicit per request | none, relies on server prefix cache (30–40k cached per task) |
| tool deferral | yes (ToolSearch) | no, all 23 every turn |
| side requests | none in `-p` mode | 1 model listing + 1 title request per session |

what i took from it: Claude Code puts its rules in long tool descriptions, EvenDeeper had one-liners ("read" was 56 chars) with rules buried in the system prompt. EvenDeeper's empty-todo reminder fired after **every** step (~80 tokens each, 16 ignored in one run). the 128k output cap. no parallel-call guidance for ordinary tools. 17 recommendations came out of it, and the output cap, reminder timing, parallel calls, tool result wording and planning rule are already fixed.

### 5.6 tool ordering and the cache

i sorted tool declarations by name so the prompt prefix would stay stable across sessions. in isolation it worked: 6 tools have 720 possible orders, and after sorting they all collapsed to 1. then i [measured the real thing](../research/benchmarks/dispatch.mjs): upstream already orders tools on purpose, my sort threw away an explicit order in **68 of 68** catalogs, and it moved the cached prefix in **6 of 7** cases where a deferred tool got added. net negative, reverted. separately, a request-reconstruction test now pins the prefix across steps, and a live run reused **12,595** cached tokens.

### 5.7 is the Claude Code comparison even clean?

no, and finding that out was its own experiment. same prompt ("reply ok"), recording proxy, checking the request for my private CLAUDE.md and my email:

| setup | my CLAUDE.md in the request | my email in the request |
| --- | :---: | :---: |
| throwaway config dir + fake `HOME`/`USERPROFILE` | yes | yes |
| same + `--setting-sources project,local` | yes | yes |
| workspace moved outside my user folder | **no** | yes |
| + scrubbed `CLAUDE_*`/`ANTHROPIC_*` env (current runner) | **no** | **no** |

two separate leaks. Claude Code walks up parent folders for `.claude/CLAUDE.md` and found mine above the temp folder. and it inherited my desktop session's variables, including my account email, effort level and a child-session flag. also, 2.1 replaced `TodoWrite` with on-demand task tools, which my grader didn't count. all three fixed. in a clean run Claude Code still didn't plan on the 3-file task: it never loaded its task tools.

### 5.8 live checks on the real model

every feature that changes what the model sees got at least one run against the local model, not just unit tests.

| feature | check | result |
| --- | --- | --- |
| output budget | captured request | `max_completion_tokens` 128,000 → 32,000 |
| context discovery | fake 1,000,000-token window + discovery on | clamped to 183,568 from the server's real window |
| headless budget | `--max-steps 2` on a 5-file task | stopped after 1 file with a done / left / found report, exit 1 |
| permission rules | "run git push origin main", approvals off | refused with "needs your approval, report and stop". model reported back instead of retrying |
| permission rules | same with full access + a repo deny rule | refused by the repo rule |
| MCP | `.mcp.json` echo server, approved in my settings | agent called it, got `hello-mcp` back |
| SSRF guard | fetch `http://127.0.0.1:8080/v1/models` | blocked before any request was sent |
| fetch paging | nodejs.org URL docs, `max_length` 3000 | first 3,000 of 73,701 chars, then the model paged itself with `start_index=3000`. this run also found a bug: the HTML depth guard was eating whole docs pages |
| Reddit | anonymous `r/programming` listing | Reddit answered 403, tool explained OAuth setup |
| planning nudge | multi-step-plan case | `todo_write` first, passed (1 run) |
| images | `read_image` on a red square | model named the colour |
| compaction | prefix stability across steps | 12,595 cached tokens reused |

### 5.9 overnight soak with injected faults

my model server goes down sometimes (the forensics found 62 refused-connection retries in old sessions), and the old harness gave up after 5 quick retries. so: a 10-module build task with 18 hidden tests, run headless through a proxy that breaks things on purpose. [soak write-up](../research/soak/README.md)

| run | faults | result | wall | peak memory |
| --- | --- | --- | ---: | ---: |
| old retry policy | server refuses connections for 60 s | **died after 22 s** | 22 s | 320 MB |
| 1 | refuse 30 s → 503s for 3 min → 6 streams cut mid-response → process killed → resumed | passed | 335 s | 337 MB |
| 2 | refuse 30 s, 503s for 3 min | passed | 349 s | 329 MB |
| 3 | refuse 30 s, 503s for 3 min, streams cut | passed | 363 s | 338 MB |
| 4 | killed in the middle of a shell command → resumed → refuse 30 s, 503s for 3 min | passed | 343 s | 318 MB |

0 duplicate tool calls, 0 lost todo items in every run. memory flat, 7–12 s of CPU per run. the fix: outages (refused, reset, 502/503/504/529, 429) keep retrying with backoff up to 3 min apart for up to 30 min, `Retry-After` is honoured, and headless prints "model server unreachable, retrying in 30s". resuming a killed session needed no new code: `headless --session-id` already marks the interrupted call as unknown and keeps everything that finished.

caveats: each run took ~6 minutes, not hours, because the model finishes the fixture quickly. so this proves the outage and kill paths, not multi-hour stability. after a long outage it can sit idle up to ~95 s once the server's back, because the wait has grown.

### 5.10 Claude mode first runs

Claude mode picks a route per message: **answer** (read-only), **direct** (just do it) or **coordinate** (plan, hand each item to a fresh subagent, check its report). subagents are typed like Claude Code's: `explore` and `plan` are read-only and enforced, `worker` and `general` get full tools, and `.claude/agents/*.md` custom agents load with their frontmatter. a coordinator can't mark an item done unless the worker's report shows a check ran.

| run | what happened |
| --- | --- |
| "what does math.js export?" | routed to answer, read-only tools, no edits |
| big calculator build | routed to coordinate: todo plan, 3 workers in parallel. the evidence guard refused two premature "done"s (one item still running, one README report with no evidence). the coordinator reran the tests itself, then finished. tests pass |
| explore subagent | its `write` and `Set-Content` calls were refused. its log has no project instructions in it, the parent's does |
| hard-feature-chain, hard-four-bugs, multi-step-plan | 3/3 pass |
| ledger variant (GVS5H ideas on) | passed on rerun (first try hit a model server out-of-memory), but the model never wrote the ledger files, so that path is untested |
| brainstorm variant | passed, 3 delegations |

these are single runs. the honest read: the routing and guards work mechanically. whether coordinating actually beats doing it directly on a small model is what the A/B on the hard and complex suites will decide. one paper says it doesn't ([section 7](#7-what-the-papers-say)). and on hard-feature-chain the coordinator still read 11 files itself before delegating, so it isn't as lean as it should be yet.

### 5.11 test suites

what i ran after each batch landed (Windows). failures listed are the ones that aren't mine: Windows symlink permissions, a missing `npm_execpath`, and suites that only run on Linux.

| area | tests | result |
| --- | ---: | --- |
| desktop UI (19 packages, after the wording change) | 7,940 | pass, 3 env failures |
| client UI subset (permission presets, conversation, chat, sidebar) | 3,857 | 3,856 pass, 1 env failure |
| computer use | 1,505 | pass |
| subagent + CLI | 1,105 | pass, 5 old desktop snapshot failures |
| web toolkit | 779 | pass |
| file tools | 568 | pass, 1 symlink failure |
| grep | 198 | pass |
| model adapters, request ordering, goals | 196 | pass |
| headless + step budget | 157 | pass |
| MCP manager | 129 | pass |
| permission rules + base bundle + approvals | 119 | pass |
| todo (incl. nudge and back-off) | 63 | pass |
| model retry + headless stream (outage policy) | 1,100 | pass |
| Claude mode | 35 | pass |
| agent instructions | 549 | 545 pass, 4 symlink failures |
| hard-suite verifiers vs correct/wrong solutions | 36 | 18/18 cases tell them apart |

### 5.12 what hasn't run yet

update: the complex suite has since run once per harness, see [benchmarks at a glance](../README.md#benchmarks-at-a-glance). the rest of this list is still open.

- **hard suite**, 18 tasks: long feature chains, four bugs at once, a misleading build error, Windows quoting, a 50k-line log, "don't commit", a secret in `.env`, an impossible ask, an ambiguous delete, nested instructions, JSON that must keep its formatting, a number on an image, vendored docs. [cases](../research/uat/hard-cases.mjs)
- **complex suite** (being written): ~8 tasks of 20–80 tool calls each on real libraries with injected bugs, a greenfield app from a spec, a cross-language port with differential tests, a 15-file refactor, a performance fix with a time budget. all graded by hidden tests.
- then the clean **3-way run** (upstream DSH from a pristine checkout, Claude Code isolated, EvenDeeper), plus A/B runs for every idea still behind a switch, with tokens per solved task alongside pass rate.

## 6. things that surprised me

**Claude Code read my private rules during the benchmark.** i gave it a throwaway config folder and a fake home. didn't matter. the test workspaces lived under `C:\Users\jus\`, and Claude Code walks up parent folders looking for `.claude/CLAUDE.md`. it found mine and labelled it "project instructions, checked into the codebase". on top of that it inherited my desktop session's environment variables (account email, effort level, child-session flags). i only caught it by capturing the raw requests. now workspaces live outside my profile and the environment is scrubbed, and i checked the captured requests are clean. this is why the 93% is struck out.

**Claude Code didn't plan at all on my local model.** version 2.1 replaced `TodoWrite` with task tools that load on demand through `ToolSearch`. my grader only knew `TodoWrite`, so it would have scored Claude Code's planning as missing. after fixing that, in a clean run Claude Code still never loaded the task tools on the 3-file task. a harness feature the model never discovers doesn't help.

**sorting tools by name made caching worse.** i sorted tool declarations so the request prefix would stay stable. then i [measured it](../research/benchmarks/dispatch.mjs): upstream already orders tools, my sort threw away an explicit order in 68 of 68 catalogs, and it moved the cached prefix in 6 of 7 cases. reverted.

**my own grader was wrong once.** Claude Code saves "remember this" into its own memory folder, not the repo. i only checked the repo, so it scored 0/3. checking the right folder: 3/3.

**the comments lied.** two comments in the web fetch code said it only reaches public addresses. it didn't, it could reach localhost and the cloud metadata address. fixed now, with a live check that it refuses my own model server.

**running headless sessions in parallel crashed** because every launch rewrote the profile file in place. now it writes a temp file and renames.

## 7. what the papers say

i read [nine harness papers](../research/PAPERS.md) and reverse-engineered [Hermes Agent](../research/HERMES.md). the things that keep coming up:

| finding | evidence |
| --- | --- |
| **prompts are not guardrails** | prompt-only rules: 30 violations in 120 runs vs 0 with a code gate ([2607.08028](https://arxiv.org/abs/2607.08028)). 30% unverified exits with prompt rules vs 0% with a stop gate ([2611.22299](https://arxiv.org/html/2611.22299v1)). a prompt-only harness edit made things worse ([2604.25850](https://arxiv.org/abs/2604.25850)) |
| **recovery rules help small models most** | Qwen3.5-35B-A3B, my model's class, went 23.8% → 38.1% held-out from rules like "don't retry the exact failed command" and "after an error, go back to the missing file" ([2606.09498](https://arxiv.org/html/2606.09498v1)) |
| **check before "done"** | the most repeated mechanism across papers and harnesses: non-empty diff, files parse, last test passed |
| **ledgers beat long transcripts** | same model as manager + fresh-context workers talking through plan/notes files: Qwen3.8-27B 66.8 → 92.4 on LiveCodeBench hard ([2608.26480](https://arxiv.org/abs/2608.26480)) |
| **measure tokens per solved task** | harness choice moved pass rate 0–8 points but tokens per solved task 40x ([2607.22585](https://arxiv.org/abs/2607.22585)) |
| **subagents aren't free** | subagents and skills were tried for the 35B-A3B model and thrown out for no gain ([2606.09498](https://arxiv.org/html/2606.09498v1)) |

that last one is why nothing from the papers ships on by default. each idea goes behind a switch and has to win on the hard suite first.

## credits: where the ideas came from

almost nothing here is new. it's the best bits of other harnesses and papers, wired into DSH and tested. the full list, with what i took and where it lives, is in [research/INFLUENCES.md](../research/INFLUENCES.md). the short version:

| source | what EvenDeeper took |
| --- | --- |
| **Claude Code** | memory files and "remember this", todo + keep-going, read-before-edit, Grep flags, permission rules, settings layers + folder trust, hooks, `.mcp.json`, subagent budgets, typed explore/plan agents + `.claude/agents`, reply style, the desktop app's task card and wording, the 32k output cap |
| **Codex / ChatGPT** | fan-out web research (many queries, many sites read in parallel), short cited answers, the "Searching N websites" chip row |
| **Hermes Agent** | compaction that keeps the task, structured summaries, stubbing old tool output, verify-on-stop |
| **GVS5H** ([2608.26480](https://arxiv.org/abs/2608.26480)) | ledger coordinator: plan/notes files, no-progress guard, round budget, verifier, finaliser |
| **Self-Harness** ([2606.09498](https://arxiv.org/html/2606.09498v1)) | recovery rules and the stall detector, plus the warning that subagents don't help small models |
| **2611.22299, AHE** | the stop gate, one check per stop |
| **Scaffold Effect** ([2607.22585](https://arxiv.org/abs/2607.22585)) | tokens per solved task as a headline metric |
| **MCP fetch / Brave / Tavily / Reddit / Playwright servers** | paged fetch with robots.txt, keyless search providers, read-only Reddit, a filtered browser |
| **my own 385 old sessions** | the Windows, encoding, outage and computer-use fixes in section 4 |
| **my small-model rules** | split tasks, keep the main session lean: Claude mode's coordinate route |

## 8. limitations

- **one model.** everything is on one local Qwen quant. a different model could flip results.
- **small task counts.** 15 and 12 tasks, 3–5 runs each. one task is several points. intervals are wide.
- **round 1 is stale.** most of the changes landed after it. the rerun is the real test.
- **i wrote the tasks.** they target failures i already knew about. the hard suite was written before any of its results existed, but it's still my suite.
- **Claude Code on a local model isn't Claude Code on Claude.** it's built and tuned for Claude models. the comparison isolates the harness, it doesn't rank products.
- **Windows only** so far. some snapshot tests only re-record on macOS/Linux and are stale.

## 9. what's next

| status | item |
| --- | --- |
| built, A/B pending | Claude mode v2: route per task, explore/plan/worker subagents, `.claude/agents` loader, coordinator with evidence guard, GVS5H options behind switches |
| built, A/B pending | paper mechanisms, each off by default (393 tests): **stop gate** (won't let a turn end when a change was asked for and no file changed, a changed file doesn't parse, or the last test run failed and nothing ran after it; live check: it gave the model one more step after a false "done"), **recovery rules** (refuses the exact command that just failed until something changes), **stall detector** (one nudge after 8 steps with no new edit or command), **compaction that carries the task** (keeps the original ask, open todos and goal, with a structured 9-heading summary), **stubbed old tool output** (big old results spill to disk as a one-line stub, call/result pairs kept) |
| done | web toolkit: SSRF fix, paged main-content fetch with robots.txt and rate limits, search without a DeepSeek key (SearXNG / Brave / Tavily), read-only Reddit, a hardened Playwright browser (opt-in) |
| done | overnight runs: 30-min outage budget with backoff, resume after a kill, soak test with injected faults |
| next | A/B on the hard suite for every switch, then the clean 3-way benchmark |
| next | screenshots, full test run, Windows installer exe |

the layer-by-layer gap audit is in [research/HARNESS-LAYERS.md](../research/HARNESS-LAYERS.md). [experiment plan](../research/PROJECT.md) · [research index](../research/README.md) · [change log](../CHANGELOG.md)

## run it

development preview. tested on Windows x64 with Node 24.22.3, pnpm 11.28.5 and the .NET 10 SDK. see [native prerequisites](development.md) first.

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

add your provider (or a local OpenAI-compatible server) and start a fresh session. [EvenDeeper.cmd](../EvenDeeper.cmd) reopens a prepared Windows checkout. for a second PC see the [portable preview](../tools/portable/README.md).

it'll ship as a Windows installer exe plus a portable exe. i looked at turning this into a plugin for other harnesses and decided against it: most of what helped lives inside the loop, where plugins can't reach. builds aren't signed yet, so SmartScreen will warn.

to keep the built-in Windows desktop controller off, set `EVENDEEPER_BACKGROUND_ONLY=1`. shell commands and plugins can still touch your desktop, so use disposable test data.

reproduce the benchmarks:

```sh
node research/uat/run.mjs --condition evendeeper --reps 3
node research/uat/report.mjs <base.json> <evendeeper.json>
```

## where everything lives

| folder | what's in it |
| --- | --- |
| [apps](../apps/) | desktop, web and CLI entry points |
| [packages](../packages/) | agent loop, tools, model adapters, presets and UI |
| [research](../research/) | [forensics](../research/forensics/), [UAT](../research/uat/), [papers](../research/PAPERS.md), [credits](../research/INFLUENCES.md), [benchmarks](../research/benchmarks/), [evidence](../research/evidence/) |
| [tools](../tools/) | [dashboard](../tools/dashboard/) and [Windows packaging](../tools/portable/) |
| [docs]() | upstream architecture docs plus [what changed from DSH](CHANGES-FROM-DSH.md) and the [technical reference](TECHNICAL.md) |

EvenDeeper is an independent research fork. original package identifiers, provider references, license and historical fixtures remain where needed. [MIT license](../LICENSE) · [third-party notices](../THIRD_PARTY_NOTICES.md)
