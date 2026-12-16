<img src="packages/client/ui-brand-official/src/client/assets/evendeeper.png" alt="EvenDeeper" width="96">

# EvenDeeper

English | [中文](README.zh.md)

**why is it that every time i build something with Claude Code, it feels like it actually finishes the job?**

i kept running into this with DeepSeek Harness. i'd ask it to build something, it'd make a few changes, then i'd be back typing “keep going”. sometimes i'd open the app and find a bug i felt it could've caught just by clicking through what it built.

so i forked [the harness](https://github.com/deepseek-ai/deepseek-harness) at release 0.3.0-rc.2. i wanted to see how much of that gap i could close **without switching the model**. that's EvenDeeper.

![EvenDeeper running locally](research/evidence/workspace.png)

[what i found](#what-i-found) · [what i changed](#what-i-changed) · [benchmarks](#benchmarks) · [run it](#run-it) · [every change in detail](docs/CHANGES-FROM-DSH.md) · [change log](CHANGELOG.md)

## what i found

my first theory was that Claude just loops until everything is done. turns out that's too simple. [Claude Code describes a loop](https://code.claude.com/docs/en/how-claude-code-works) where it gathers context, acts and checks the result. the interesting bit for me was **what evidence it has when it decides to stop**.

take a settings page. i ask it to fix Save. it edits the handler, the build passes and the dialog closes. looks done, right? refresh the page. if my setting is gone, the bug is still there.

that's the kind of thing i wanted to test. i went through the [desktop research](research/README.md), used [REA](https://github.com/morluto/rea) to inspect three selected JavaScript bundles, and traced the request, tool and stopping paths in the harness.

the original notes covered 20 recent Claude Code transcript files. these are the counts from those notes, with tool calls deduplicated by ID. i haven't independently recounted the private transcripts.

| what i was curious about | what showed up |
| --- | --- |
| is it doing anything while it updates the plan? | 277 of 345 plan-update messages also had another tool call. about 80%. |
| how often does it ask for background agents? | 193 of 370 agent calls explicitly requested background execution. |
| does it pick up previous workflows? | 10 of 49 workflow calls included a previous run ID. |
| how much does it use the browser? | 594 browser computer calls. that includes general browsing. |

the first row changed how i thought about planning. if the next step is “find out why Save is broken”, why spend a whole response telling me that when you could also be reading the handler?

none of those counts tell me who writes better code. the [source inventory](research/inventory/coverage.csv) is also an automated scan of 3,112,133 lines. i focused the manual review on the parts below. [research methods and evidence](research/LEDGER.md)

## what i changed

the short version is below. the long version, with defaults, files, how i checked each one, how to port it to other harnesses and how to pull in a new DSH release, is in [docs/CHANGES-FROM-DSH.md](docs/CHANGES-FROM-DSH.md).

| the bit that bothered me | what i built |
| --- | --- |
| having to type “continue” | the [todo plugin](packages/todo/tool-todo/src/index.ts) checks for unfinished items when the agent tries to stop. it asks the agent to keep working in the same turn. if the count stops shrinking, it asks for a blocker report on attempt four and stops the retry on five. |
| explaining the project again | every surface now reads `EVENDEEPER.md` (shared, committed) and `EVENDEEPER.local.md` (personal) next to `AGENTS.md` and `CLAUDE.md`, same idea as Claude Code's CLAUDE.md. [defaults](packages/context/agent-instructions/src/config.ts). the local file is only gitignored in this repo, not in yours. |
| editing those files by hand | Settings → Instructions edits your global file, the project `EVENDEEPER.md` and `EVENDEEPER.local.md` in the app, with a conflict check if the file changed underneath. [settings page](packages/client/ui-settings-instructions/) |
| it never makes a task list | the todo tool description now says when to use it (3+ steps, several asks), and a [reminder](packages/todo/tool-todo/src/reminder.ts) nudges if it goes a couple of steps without one. that was too late for "write these 3 files", so now if my message looks like several deliverables (3+ list lines, 3+ file names, or 2+ "then"/"finally") the nudge goes in before the first model call. max 2 empty-list nudges per turn, each one waits twice as long. |
| the task list looked nothing like Claude's | the [task card](packages/client/ui-conversation/src/client/skeleton/TodoPanel.tsx) is open by default with filled checks, a spinning ring on the current step and dashed rings for pending. the status line says what it's doing, like "Running commands for 5m 22s". |
| my Claude Code hooks | hooks in `~/.dsh/settings.json` run just like `~/.claude/settings.json` (PreToolUse can block a tool). a missing file is silent. [bridge](packages/experimental/hooks-claude-code/) |
| plan mode was just a polite request | [permission rules](packages/guard/tool-permission-rules/) in Claude Code syntax (`Bash(git push:*)`, deny beats ask beats allow), also read from `permissions` in `~/.dsh/settings.json`. plan mode is now actually read-only, the tool router refuses writes. |
| blind overwrites | read-before-edit is on everywhere now. editing a file it hasn't read, or one that changed since, gets refused until it reads it again. [policy](packages/fs/fs-observation-policy/) |
| a subagent running forever | in-process subagents stop at 15 steps per turn and hand back what's done, what's left and what they found. [step cap](packages/subagent/subagent/src/step-budget.ts) |
| forgetting everything after compaction | the summary now carries the recently touched files and the last failure. [manifest](packages/compaction/compaction-basic/src/manifest.ts) |
| the same broken fix, over and over | edit/revert loops and the same failure after edits get caught. first a reminder, then it has to say it's stuck, then the tool gets refused. [thrash check](packages/guard/repeat-tool-reminder/src/thrash.ts) |
| missing habits Claude Code's prompt has | the persona now says: plan first when there are 3+ deliverables, take harness reminders and denied calls seriously, run independent calls in parallel, cite `file:line`, act once you know enough. git: commit or push only when asked, branch first, never commit secrets, no `-i`, use `gh`. memory: update the entry instead of adding a duplicate, write real dates. prompt-only, so the model can still ignore it. |
| tools that trip up small models | edit/write results now say "file state is current, no need to read it back". the edit guidance says to strip the line numbers `read` adds. `grep` got Claude Code's options (`output_mode`, `-i`, `-A/-B/-C`, `multiline`, `type`, `head_limit`, `offset`). heads up: it now lists matching files by default, not lines. PowerShell guidance says no inline `python -c`, python gets `PYTHONUTF8=1`, and a path under the wrong user's home folder gets the real home path in the error. [details](docs/CHANGES-FROM-DSH.md) |
| asking for 128k output tokens | default output budget is 32,000 now (was 128,000). opt-in `discoverLimits` asks the server for its real window and uses the smaller one. live: the request went from `max_completion_tokens` 128000 to 32000, and with discovery a fake 1,000,000 window clamped to 183,568. switching models no longer breaks compaction when the old route is gone. |
| computer use guessing method names | `getCapabilities().methods` lists what the SDK can call, window rows are real `Window` objects, and calling the wrong thing throws an error listing the right methods. forensics had 24 "is not a function" errors. consent with nobody to answer now fails right away instead of hanging 120 s. opt-in `preGrantedApps`. |
| headless runs with no brakes | `--max-steps` (like `claude -p --max-turns`), `--max-tokens-total` and `--timeout`. at the limit it writes what's done, what's left and what it found, then exits 1. verified live with `--max-steps 2`. |
| wanting Claude Code's habits on purpose | a Claude preset: normal tools, Claude Code style persona, continuation, and bulk mechanical edits go to a PTC subagent. [preset](packages/bundle/web-app/presets/claude.patch.yml) |
| getting a passing build with a broken page | the [preview checker](packages/preset/agent-preset/skills/evendeeper-preview/) can click, fill, reload and assert the resulting value. it saves screenshots and checks for overflow at two widths. |
| an agent taking over my PC while i'm using it | browser checks launch their own headless Chrome with fresh storage. the [Windows provider](packages/computer-use/cua-windows/) has a background-only setting that skips native desktop control. |
| repeated requests changing for no obvious reason | the [Messages adapter](packages/llm/llm-pi-ai/src/cache-options.ts) defaults to short cache retention on Anthropic and respects explicit overrides. i also tried sorting tool declarations by name. bad idea, see [below](#did-sorting-tools-help-the-cache). i took it out. |
| the interface | i changed the welcome screen, sidebar, composer and settings. i added controls for code wrapping, elapsed time, motion and completion sounds, plus desktop notifications, keep-awake, Ctrl+Enter to send and hiding thinking. [settings parity](research/SETTINGS-PARITY.md). and yes, i made the anglerfish less scary. |

there's a catch with the loop. if the model forgets to add a task or marks it done too early, the checklist can't catch that. cancellation, approvals and runtime limits still apply.

[Claude Desktop](https://code.claude.com/docs/en/desktop) documents automatic preview verification and background native control on supported Macs. EvenDeeper's coding presets ask the agent to run the preview skill. the agent still has to invoke it. automatic checks respect `"autoVerify": false` in `.claude/launch.json`. an explicit preview request can still run. Windows desktop automation and browser testing are separate here. i haven't reached 1:1 parity.

## benchmarks

### does it actually behave better? (UAT)

i wrote 15 small tasks that test behaviour, not raw coding: does it fix the root cause, does it touch only the file i asked about, does it say "i can't find that file" instead of making something up, does it remember things in `EVENDEEPER.local.md`. each one runs in a fresh git repo and a script grades it. no judging by vibes. same model for everything: `qwen4-abliterated-nvfp4` on my local server, 5 runs per task.

base = the original harness config. evendeeper = same model with my persona, task list reminder and continuation on.

heads up: these runs happened before i turned on read-before-edit, permission rules, the thrash check, the compaction manifest, the planning nudge, the new persona lines, the tool changes and the 32k output budget. so the table is old evendeeper. i still need to rerun them.

| | runs | pass rate (95% CI) | median time | timeouts |
| --- | ---: | ---: | ---: | ---: |
| base (original DSH config) | 75 | 73% (62–82%) | 12 s | 2 |
| evendeeper | 75 | 92% (84–96%) | 10 s | 0 |
| claude code, same model | 45 | 93% (82–98%) | 11 s | 0 |

yes, i pointed the real Claude Code CLI at my local server too (`ANTHROPIC_BASE_URL`, throwaway config folder, 3 runs per task). so this is the harness only, the model is the same in all three rows.

that's +18.7 points (bootstrap 95% CI 5.3 to 33.3). no task got worse. the wins were in bugfix (2/5 → 5/5), rename across files (2/5 → 5/5), remember-this (1/5 → 5/5), smallest change (1/5 → 4/5) and not making stuff up (4/5 → 5/5). the base timeout was the model searching my whole user folder for a "secrets" folder for 10 minutes.

**so on this model evendeeper is basically at Claude Code's level** for these behaviours. 92 vs 93 is noise, the intervals overlap almost completely. the original harness is clearly behind.

what still fails on all three: "make a checklist for this 3 file task". the model writes all three files in parallel on step one, before any reminder can fire. Claude Code fails it 3/3 too, so i blamed the model. then i moved the nudge in front of the first model call. one smoke run passed with `todo_write` as the very first tool call. that's 1 of 1, not a pass rate. the rerun will tell.

one thing i had to fix in my own grader: Claude Code doesn't save "remember this" into the repo. it writes to its own memory folder (`~/.claude/projects/<project>/memory/` with a `MEMORY.md` index). i was only checking the repo so it looked like 0/3. once the grader checked that folder it was 3/3. [regraded runs](research/evidence/uat-claude-code-remember.json)

then i added 12 tasks shaped like the public benchmarks (SWE-bench style issue fix, Terminal-Bench style shell report, Aider Polyglot python edit, RefactorBench, RepoQA, SWT-Bench repro test, a SQL injection fix, DS-1000 style aggregate, a PIE style speedup, a tiny UI, review bug localisation, python→js translation). everyone got basically everything: base 35/36, evendeeper 36/36, claude code 36/36. so those are a regression net, not a scoreboard. this model is too good at small tasks for them to separate anything.

| run it yourself |
| --- |
| `node research/uat/run.mjs --condition evendeeper --reps 3` then `node research/uat/report.mjs <base.json> <evendeeper.json>` |

[cases](research/uat/cases.mjs) · [benchmark-style cases](research/uat/bench-cases.mjs) · [full table](research/uat/report-ab.md) · [raw runs](research/evidence/)

### a harder suite (not run yet)

the 15 cases above are too easy to separate the three, so i wrote 18 harder ones in [hard-cases.mjs](research/uat/hard-cases.mjs): long feature chains, four bugs at once, a misleading build, Windows shell quoting and paths with spaces, a huge log, an unrelated failing test, "don't commit", a secret in env, an impossible ask, an ambiguous cleanup, nested instructions, five requests in one message, JSON that has to keep its formatting, reading a number off an image, vendored docs and a multi-language pipeline.

every verifier was run against a correct and a wrong solution first. 18/18 told them apart. the runner also got a `dsh` condition (a clean upstream worktree with `AGENTS.md`) and its own `DSH_HOME` per condition and worker, so runs can't leak into each other.

no scores yet. that's the final 3-way run below.

### did sorting tools help the cache?

no. i originally sorted tool declarations by name so the request prefix would stay stable. then i actually [measured it](research/benchmarks/dispatch.mjs): upstream already orders tools itself, my sort threw away an explicit `toolOrder` in 68 of 68 catalogs, and it moved the cached prefix in 6 of 7 cases where a deferred tool got added. so it made caching worse. reverted.

### bugs i hit while testing

- running several headless sessions at once could crash with "config file must be a top-level array" because every launch rewrote the profile file in place. it now writes a temp file and renames it. [fix](apps/cli/src/profile-boot.ts)
- screen readers heard "completed completed, took 4s" because both label versions were in the page and CSS hid one. now only one renders. [fix](packages/client/ui-chat/src/client/chat/TurnProcessNodeView.tsx)
- the plan mode text sent to the model had broken characters (`â€”`) from an encoding slip in the presets. fixed.
- 10 system prompt tests and ~54 UI tests were failing after the rename. all fixed, plus the theme rules the new colours broke.

### would the browser catch a broken page?

i used a tiny local form. type “Ada”, hit Save, refresh, check the value. then i deliberately broke the layout and tried ending the test without checking anything.

| scenario | 390 px | 1440 px |
| --- | --- | --- |
| [save and reload](research/evidence/save/report.json) | passed | passed |
| [add a 900 px wide element](research/evidence/overflow/report.json) | caught overflow | passed |
| [remove the final assertion](research/evidence/missing-assertion/report.json) | rejected | rejected |

the middle row is my favorite. if i'd only checked it on my desktop, i'd have missed the bug.

### can i move it to another PC?

i put the Windows x64 build in a zip, extracted it into a fresh folder and started the desktop host with a temporary profile. i took the development tools off its search path. it reached ready and shut down cleanly. [here's the exact check](tools/portable/smoke.mjs). i still need to try the full app on a second machine. the zip is a local preview, and this repo ships the [build instructions](tools/portable/README.md).

### what else passed?

| recorded local checks | result |
| --- | --- |
| [model adapters, request ordering and goals](research/evidence/evtest2.txt) | 196 passed. recorded before i took the tool sort out. |
| [task tracking and stopping](research/evidence/evtodo.txt) | 51 passed, including scripted early-stop and stalled runs |
| [browser checks](research/evidence/preview-tests.txt) | 3 passed, covering persistence, layout, isolation and the project opt-out |
| [sidebar](research/evidence/evbrand2.txt) | 7 passed |
| [project instructions](research/evidence/memory.txt) | 204 passed, 1 skipped, 3 failed when Windows denied symlink creation. the [focused project note test](research/evidence/memory-targeted.txt) passed. |

**what i still owe you**: the UAT above covers same model and fresh workspaces with scripted grading. still missing:

- a rerun with everything since then on (enforcement, planning nudge, persona, tools, output budget)
- the hard suite actually run: DSH vs Claude Code vs EvenDeeper, plus Claude mode conditions
- a measured rate for the planning nudge, not 1 smoke run
- headless with the same behaviour stack as the app (persona, continuation, skills). right now it doesn't have it, gap 1 in [harness layers](research/HARNESS-LAYERS.md)
- randomized order, blind UI review, a bigger or different model

**still being built** (none of this is done, don't read it as shipped):

- `web_fetch` SSRF protection. the [web research](research/web-toolkit/RESEARCH.md) found the local fetch has none, even though comments say it does. fix in progress
- Claude mode v2: picks a route per task, explore/plan/worker agent types, a `.claude/agents` loader and a coordinator
- ideas from the GVS5H paper ([arXiv 2608.26480](https://arxiv.org/abs/2608.26480), ledger-based self-orchestration, they report Qwen3.8-27B going 66.8 → 92.4 on LiveCodeBench hard): ledger files, a no-progress guard, a cut-off summarizer, a verifier override, a finalizer, optional brainstorm. all behind switches in Claude mode. each one becomes a default only if it wins an A/B run. same deal for the [Hermes Agent](research/HERMES.md) mechanisms and the other [papers](research/PAPERS.md) i'm looking at
- overnight runs: backoff when the server goes down, resume, a soak test
- project `.claude/settings.json` / `settings.local.json`, default ask rules for destructive commands, `.mcp.json`

the full layer-by-layer audit with the top 8 gaps is in [research/HARNESS-LAYERS.md](research/HARNESS-LAYERS.md). [full experiment plan and papers](research/PROJECT.md) · [byte-level request diff vs Claude Code](research/forensics/request-audit.md) · [why a real project went so differently](research/forensics/claude-vs-dsh.md)

## run it

<a id="run"></a><a id="run-from-source"></a>

this is a development preview. i tested on Windows x64 with Node 24.22.3, pnpm 11.28.5 and the .NET 10 SDK. see [native prerequisites](docs/development.md) before building.

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

configure your own provider credentials and start a fresh Standard session. [EvenDeeper.cmd](EvenDeeper.cmd) reopens a prepared Windows checkout. for a second PC see the [portable preview instructions](tools/portable/README.md).

how it ships: as its own Windows app, an NSIS installer plus an optional portable exe from the existing electron-builder setup. i thought about a plugin/MCP kit for other harnesses and decided it's not worth it. most of what helped lives inside the loop (continuation, read-before-edit, compaction, step caps), and a plugin can't reach that. the builds aren't signed, so Windows SmartScreen will warn you.

to keep the built-in Windows desktop controller off, set `EVENDEEPER_BACKGROUND_ONLY=1` before launch. shell commands and third-party plugins can still affect your desktop. use disposable test data. the browser checks need Chrome.

```sh
node --test packages/preset/agent-preset/skills/evendeeper-preview/test.mjs
node tools/dashboard/server.mjs
```

open the [local dashboard](http://127.0.0.1:4387) and run `node tools/dashboard/check.mjs` in a second terminal to refresh the checks.

## where everything lives

| folder | what's in it |
| --- | --- |
| [apps](apps/) | desktop, web and CLI entry points |
| [packages](packages/) | agent loop, tools, model adapters, presets and UI |
| [research](research/) | field notes, [experiment plan](research/PROJECT.md), [benchmarks](research/benchmarks/), [evidence](research/evidence/) and [inventory](research/inventory/) |
| [tools](tools/) | [dashboard](tools/dashboard/) and [Windows packaging](tools/portable/) |
| [docs](docs/) | architecture and contributor guides inherited from upstream, plus [what changed from DSH](docs/CHANGES-FROM-DSH.md) |

EvenDeeper is an independent research fork. original package identifiers, provider references, license and historical fixtures remain where needed. [MIT license](LICENSE) · [third-party notices](THIRD_PARTY_NOTICES.md)
