<p align="center">
  <img src="packages/client/ui-brand-official/src/client/assets/evendeeper.png" alt="EvenDeeper" width="112">
</p>

# EvenDeeper

<p align="center">A Claude Code-style coding agent harness for any model, local or hosted.</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="Platform: Windows" src="https://img.shields.io/badge/platform-Windows-0078D6">
  <img alt="Node 24" src="https://img.shields.io/badge/node-24-339933">
  <img alt="Status: preview" src="https://img.shields.io/badge/status-preview-orange">
</p>

English | [中文](README.zh.md)

[Why](#why-evendeeper) · [Features](#features) · [Benchmarks](#benchmarks-at-a-glance) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Docs](#documentation) · [Status](#project-status)

![EvenDeeper desktop app running a session](research/evidence/workspace.png)

## Why EvenDeeper

Coding agents on smaller models tend to stop early, say "done" while tests still fail, overwrite files they never read, and leave you typing "keep going". EvenDeeper is a fork of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (0.3.0-rc.2) that moves Claude Code's loop discipline out of the prompt and into code: the agent keeps working while its task list is open, edits only what it has read, asks before destructive commands, and gets caught when it goes in circles. It works with any OpenAI-compatible, Anthropic or DeepSeek endpoint, including a model on your own machine. The project started as a question, "how much of Claude Code's edge is the harness rather than the model?", and every change is benchmarked against the original harness and the real Claude Code CLI on the same model ([research report](docs/RESEARCH-REPORT.md)).

## Features

Each item links to its engineering spec in [docs/TECHNICAL.md](docs/TECHNICAL.md).

**Finishing the job**

- [Todo continuation](docs/TECHNICAL.md#todo-continuation-stop-gate): the turn continues while todo items are open, and ends with a blocker report when progress stalls.
- [Planning nudge](docs/TECHNICAL.md#todo-continuation-stop-gate): multi-step requests get a "plan first" reminder before the first model call.
- [Stop gate and requirements re-check](docs/TECHNICAL.md#todo-continuation-stop-gate) (opt-in): a stop is challenged when nothing changed, a changed file does not parse, or the last test failed.

**Safety**

- [Permission rules](docs/TECHNICAL.md#permission-rules): Claude Code `allow`/`ask`/`deny` syntax, compound shell commands split and screened, default ask rules for push, reset, recursive deletes and publish.
- [Settings layers and folder trust](docs/TECHNICAL.md#permission-rules): `.claude/` and `.evendeeper/` project settings; an untrusted repository can only tighten rules.
- [Read-before-edit](docs/TECHNICAL.md#read-before-edit): edits to unread or changed files are refused.
- [Secret masking and vague-delete confirmation](docs/TECHNICAL.md#safety-guards) (opt-in): `.env` values are redacted from tool output, and "clean up the old files" cannot delete files you did not name.
- The DSH [sandbox](docs/architecture.md), plus an [SSRF guard](docs/TECHNICAL.md#web) for web fetches.

**Tools**

- [Git Bash beside PowerShell](docs/TECHNICAL.md#windows-shell) on Windows, with UTF-8 redirect fixes for PowerShell 5.1.
- [web_research](docs/TECHNICAL.md#web): fan-out search across SearXNG, Brave and Tavily, parallel page reads, cited passages.
- [Browser control](docs/TECHNICAL.md#browser-tools): `browser_*` tools on an isolated Chrome profile with per-site approval.
- [MCP from `.mcp.json`](docs/TECHNICAL.md#mcp) and settings `mcpServers`, with approval for project servers.
- [Repo map](docs/TECHNICAL.md#repo-map) (opt-in): a ranked outline of files and symbols in context.
- [Claude Code hooks](docs/TECHNICAL.md#hooks) and [instruction files](docs/TECHNICAL.md#instructions) (`AGENTS.md`, `CLAUDE.md`, `EVENDEEPER.md`).

**Claude mode**

- [Routing and typed subagents](docs/TECHNICAL.md#claude-mode): answer, direct or coordinate per message; read-only `explore` and `plan` agents, `.claude/agents` custom agents, and a coordinator that will not mark work done without evidence.

**Reliability**

- [Outage retry](docs/TECHNICAL.md#outage-retry): up to 30 minutes of backoff when the model server is down.
- [Resume](docs/TECHNICAL.md#headless-budgets) a killed headless session, and [run budgets](docs/TECHNICAL.md#headless-budgets) (`--max-steps`, `--max-tokens-total`, `--timeout`).
- [Compaction](docs/TECHNICAL.md#compaction) that keeps touched files and the last failure, plus a 32k [output budget](docs/TECHNICAL.md#output-budget) with context-window discovery.
- [Loop detection](docs/TECHNICAL.md#loop-control): edit/revert and repeated-failure thrash, escalating to a refusal.

**Desktop app**

- Claude Code wording in 8 languages ([mapping](research/UI-WORDING.md)), an open task card, notifications, keep-awake and the rest of the [settings parity list](research/SETTINGS-PARITY.md). Light and dark themes use violet for selection and mint for live following.

**Benchmarks**

- [A benchmark harness](docs/TECHNICAL.md#benchmark-harness) with isolated runs, hidden verifiers, partial credit, Wilson intervals and eight suites, from small behaviour checks to Blender, UI/UX and breadth tasks.

## Benchmarks at a glance

Every comparison runs the same local model (`qwen4-abliterated-nvfp4`, Qwen4-35B-A3B) under each harness, in a fresh git repository, graded by a script.

| Comparison | Original DSH | EvenDeeper | Claude Code CLI |
| --- | ---: | ---: | ---: |
| Behaviour UAT, 15 tasks, 5/5/3 runs each (pass rate, 95% Wilson) | 73% (62–82) | **92% (84–96)** | 93%\* |
| Benchmark-shaped tasks, 12 tasks × 3 runs | 35/36 | 36/36 | 36/36 |
| [Complex suite](research/evidence/complex/), 8 long tasks with hidden tests, 1 run each (pass / mean credit) | 5/8 / 81% | **6/8 / 93%** | 6/8 / 86% |
| Complex suite, fresh tokens per solved task | 81,763 | **48,768** | not recorded |
| [Overnight soak](research/soak/README.md) with outages, cut streams and a kill | old retry policy died after 22 s | 4/4 runs passed | — |

\*The Claude Code behaviour run was contaminated by its own config discovery; see [why it is struck out](docs/RESEARCH-REPORT.md#57-is-the-claude-code-comparison-even-clean). The behaviour difference is +18.7 points for EvenDeeper over DSH (case bootstrap 95% CI 5.3 to 33.3). Task counts are small, so intervals are wide.

The earlier hard and complex matrix recorded 42/52 for EvenDeeper and 34/52 with the requirements re-check enabled. The [handoff](research/HANDOFF.md) identifies historical runs affected by model server refusals. Full results, method and caveats: [research report](docs/RESEARCH-REPORT.md#5-results) and [tuning log](research/TUNING.md).

**honest status (2026-12-17, [deep analysis](research/benchmarks/deep-analysis.md)).** i pooled all 760 trials and dropped the 143 where the model server refused for low RAM or the harness crashed at launch. on matched cases vs claude code it's basically a tie: 41 cases, 93% vs 90%, 4 wins / 3 losses / 34 ties, sign test p = 1.0. vs the original harness it's 7 wins / 3 losses (p = 0.34). the old "blender / UI / breadth 4/28" run was mostly refusals, so i dropped it.

| new case | EvenDeeper | original DSH | Claude Code | Codex |
| --- | --- | --- | --- | --- |
| [Assetto Corsa track build](research/uat/ac-cases.mjs), hidden kn5 verifier and a live drive in the game through CSP | **12/12** · 459 s | 10/12 · 405 s | 10/12 · 1367 s | 9/12 · 609 s |
| [live web research](research/uat/web-cases.mjs), 20 products, 61 facts checked against endoflife.date / npm / k8s | **61/61** · 381 s (with SearXNG) | **61/61** · 256 s | 60/61 · 678 s | 57/61 · 1004 s |

these are one run each. a 30-case matrix with the installed DSH app, Claude Code and Codex is running, and public benchmarks (SWE-bench, Terminal-Bench, Aider Polyglot, LiveCodeBench, BigCodeBench, EvalPlus) are being wired up.

## Quick start

<a id="run"></a><a id="run-from-source"></a>

### Prerequisites

- Windows x64 (the only tested platform so far)
- Node 24.22.3 or later, pnpm 11, the .NET 10 SDK and Git; see [native prerequisites](docs/development.md)
- Optional: Git for Windows, for the `bash` tool

### Install and run

```sh
git clone https://github.com/whos-json/EvenDeeper.git
cd EvenDeeper
pnpm install --frozen-lockfile
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
pnpm run dev:desktop
```

Add a provider in the app's settings and start a session. [EvenDeeper.cmd](EvenDeeper.cmd) reopens a prepared Windows checkout; the [portable preview](tools/portable/README.md) covers a second PC.

### Headless

```sh
pnpm dsh headless "run the tests and fix what fails"
pnpm dsh headless --max-steps 40 --timeout 30m --json "add a --verbose flag to the CLI"
```

At a budget limit the run prints a Done / Remaining / Findings report and exits 1; `--session-id <id>` resumes a session. All flags: [CLI reference](docs/cli-help.md#dsh-headless).

### Configure a model

- **DeepSeek:** set `DEEPSEEK_API_KEY`; the base bundle's DeepSeek route reads it.
- **Local OpenAI-compatible server** (llama.cpp, vLLM, LM Studio and similar): copy [basalt.patch.yml](research/uat/basalt.patch.yml), set `baseURL`, the model `id` and `contextWindow`, then pass it with `--patch` or put it in `~/.dsh/cordis.patch.yml`.
- **Anthropic or other hosted APIs:** add a provider route with `apiKeyEnv: ANTHROPIC_API_KEY` as shown in the [llm-pi-ai README](packages/llm/llm-pi-ai/README.md), or add it in the desktop settings.

### Optional: local web search

`web_search` and `web_research` need a search provider. Run SearXNG locally ([setup notes](research/SEARXNG.md)) and pass [searxng.patch.yml](research/uat/searxng.patch.yml), or set `BRAVE_API_KEY` or `TAVILY_API_KEY`.

## How it works

Everything in DSH, the agent loop included, is a [Cordis](docs/cordis-primer.md) plugin configured by rows in YAML patch files. EvenDeeper is mostly new plugins and rows: guards that refuse a tool call (which no later listener can undo), listeners on the loop's pre-step, post-tool and turn-stopping events, and one small overlay file per benchmark condition. The [technical reference](docs/TECHNICAL.md) covers the loop step by step, every event EvenDeeper hooks, and each mechanism's algorithm, defaults, failure modes and tests.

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

## Inspired by, and built from scratch

Most of EvenDeeper adapts ideas from other harnesses and papers; the [full table](docs/TECHNICAL.md#inspired) says what each original does and what changed.

| Source | What EvenDeeper took |
| --- | --- |
| Claude Code | todo continuation, read-before-edit, permission rules, settings layers and trust, hooks, `.mcp.json`, subagent limits, typed agents, Git Bash, the 32k output cap, desktop wording |
| Claude in Chrome | browser tools with per-site approval |
| Codex and ChatGPT | fan-out web research with cited passages |
| Hermes Agent | task-keeping compaction, structured summaries, stubbed tool output, verify on stop |
| Papers: AHE [2604.25850](https://arxiv.org/abs/2604.25850), [2611.22299](https://arxiv.org/html/2611.22299v1), Self-Harness [2606.09498](https://arxiv.org/html/2606.09498v1), GVS5H [2608.26480](https://arxiv.org/abs/2608.26480), Scaffold Effect [2607.22585](https://arxiv.org/abs/2607.22585) | stop gate, recovery rules and stall detection, ledger coordinator, tokens per solved task |
| Aider | the repo map |
| MCP fetch, Brave and Tavily servers | paged fetch with robots.txt, open search providers |

Built from scratch, each from a measured failure ([full table](docs/TECHNICAL.md#from-scratch)): thrash detection, outage-budget retry and the soak harness, the stop gate's requirements re-check, secret masking, vague-delete confirmation, PowerShell 5.1 UTF-8 redirects, the Git Bash sandbox gate, the Claude-mode router and lean switches, the startup path cache, and the benchmark harness with its frontier, Blender, UI/UX and breadth suites. Credits in detail: [research/INFLUENCES.md](research/INFLUENCES.md).

## Documentation

| Document | Contents |
| --- | --- |
| [Technical reference](docs/TECHNICAL.md) | architecture, the agent loop, every mechanism, the benchmark harness |
| [Changes from DSH](docs/CHANGES-FROM-DSH.md) | each change with default, files and verification; porting and merging upstream |
| [Research report](docs/RESEARCH-REPORT.md) | the original question, forensics, method, all results, surprises, papers, limitations |
| [Influences](research/INFLUENCES.md) | where every idea came from |
| [Tuning log](research/TUNING.md) | each harness change tried during benchmarking, before and after |
| [Benchmarks](research/benchmarks/) and [UAT cases](research/uat/) | scripts, suites and raw evidence |
| [Architecture](docs/architecture.md) | the upstream DSH architecture map |

## Project status

EvenDeeper is a development preview, tested on Windows x64 only. Builds are not signed, so SmartScreen warns. It will ship as a Windows installer and a portable exe; a plugin kit for other harnesses was considered and dropped because most gains live inside the loop. Set `EVENDEEPER_BACKGROUND_ONLY=1` to keep the built-in Windows desktop controller off; shell commands and plugins can still touch your desktop, so use disposable test data.

Next: finish the benchmark matrix, A/B every opt-in switch on the held-out suites, run the clean three-way comparison (upstream DSH, Claude Code, EvenDeeper), and package the installer. The research roadmap is in [section 9 of the report](docs/RESEARCH-REPORT.md#9-whats-next).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Agent and documentation conventions are in [AGENTS.md](AGENTS.md) and [docs/AGENTS.md](docs/AGENTS.md).

## License and credits

[MIT](LICENSE). EvenDeeper is an independent research fork of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness); original package identifiers, provider references, the license and historical fixtures remain where needed. [Third-party notices](THIRD_PARTY_NOTICES.md).

## Latest benchmark handoff

See the [handoff](research/HANDOFF.md) for the recovered benchmark matrix, interrupted reruns and remaining parity work. The [continuation experiment](research/benchmarks/continuation.md) compares the same scripted model traces with the stop policy on and off. The [browser fault matrix](research/benchmarks/browser-matrix.md) checks what a Save confirmation, a reload and two viewport sizes each catch.

### Latest verification on dev

The Web queue passed all six tests. The first combined Web run had 15 passes, one skip and a mismatch in a saved session. The canonical replay passed after refreshing three prompt and reminder records. The packed-worker boot test passed twice after fixing DNS resolution and excluding host-only Playwright automation and shell hooks from that browser-only build. Desktop and hosted Web retain those tools.

The local Basalt model passed five workspace smoke cases covering a bug fix, a rename, a question that should leave files untouched, scope discipline and a multi-step plan. Both harnesses passed a fresh paired bug fix with ten tool calls each. This small sample cannot establish a coding advantage. The [handoff](research/HANDOFF.md) separates the completed paired frontier runs from older results with infrastructure failures.

Across six paired tasks, EvenDeeper passed three file verifiers and the original passed one. **Each harness completed normally and passed verification on one task.** EvenDeeper completed the multi-library task and exited blocked on the other five. The original completed the async task, timed out on diff and failed verification on the other four. Each cell shows hidden assertions passed, elapsed seconds and tool calls. The model was the same, but output caps differed.

| Task | EvenDeeper | Original |
| --- | --- | --- |
| SQL | 142/143 · 767 s · 100 calls | 114/143 · 402 s · 28 calls |
| Regex | 344/402 · 1,269 s · 98 calls | 396/402 · 1,001 s · 54 calls |
| Interpreter | **100/100** · 883 s · 134 calls | 99/100 · 634 s · 38 calls |
| Diff | 4/41 · 547 s · 37 calls | 0/41 · 3,000 s timeout · 149 calls |
| Async bugs | **46/46** · 222 s · 56 calls | **46/46** · 235 s · 28 calls |
| Multi-library | **40/40** · 155 s · 60 calls | 24/40 · 176 s · 46 calls |

Both harnesses encountered Windows workspace permission failures on all six tasks. These results measure performance under that constraint. EvenDeeper reported the wrong error for malformed SQL and missed zero-length regex matches. The original missed one interpreter diagnostic for an unfinished block. EvenDeeper used more time and tools on the first three tasks.

The Claude presets now read personal agents from `~/.claude/agents` before EvenDeeper user and project definitions. Set `DSH_CLAUDE_USER_CONFIG=0` to skip the Claude user directory. Editing a definition in place refreshes the next lookup. Search now respects `!*.d.ts` alongside `*.ts` across the two glob fields.

Claude Code parity is still open. EvenDeeper implements headless invocation, checklist continuation and much of the settings and tool shape. The configuration audit still records differences in permission modes, allow grants, project trust and settings precedence. The browser preview requires the agent to invoke its checks. Equivalent coding outcomes with matched models and budgets have yet to be measured. See the [config audit](research/parity/config.md) and [benchmark handoff](research/HANDOFF.md).

### Select effort for Basalt

In Desktop, add a custom OpenAI Chat Completions provider in Settings → Models. Set the base URL to `http://127.0.0.1:8080/v1`, use the local Basalt credential, and add model `qwen4-abliterated-nvfp4`. Configure effort mappings Off → `none`, Low → `low`, High → `high` and Extra high → `xhigh`. Select the model and effort in the composer. For a source Web launch, [the Basalt overlay](tools/profiles/basalt-effort.patch.yml) supplies the same route using `BASALT_API_KEY`.

Double-click [start.bat](start.bat) at the repository root to launch the prepared Windows desktop build. You can also double-click the EvenDeeper shortcut beside it.

### Watch the agent edit

Click the crosshair in an active session to open Follow the agent. You can also use Ctrl+Alt+L on Windows or Cmd+Alt+L on macOS. The pane shows streamed file writes and edits before they settle on disk. Scroll in the code to pause and select Resume following to catch up.

On Windows, all 43 Follow the agent unit tests passed. A headless browser replay also passed. It opened the pane mid-write, watched a streamed edit settle to disk, paused on scroll, resumed and closed with the shortcut. A scripted TypeScript replay checked two increasing partial writes before the file existed. During the edit, disk still held the original code. The replay then compared the saved file with the expected result. Models that return complete tool calls in one chunk cannot show intermediate typing. See the [browser test](apps/web/tests/follow-agent.e2e.ts).

### Windows launcher diagnostics

Run `start.bat --check` to check the prepared runtime without opening a window. A normal launch records Electron errors in `apps/desktop/.desktop-build/launcher-<process-id>.log` and displays its exit code if startup fails. This launcher keeps the built-in Windows desktop controller disabled.

Installer packaging, locale and runtime verification passed 34 checks with two skips. The isolated Windows installer fixture passed 160 live checks across eight locales, including uninstall, report saving and installation takeover. Installing, launching and uninstalling the shipped app through its interactive installer remain separate checks.

Check for updates opens the [latest EvenDeeper GitHub release](https://github.com/whos-json/EvenDeeper/releases/latest) for manual download. Until a release is published this leads to the releases list. The desktop startup suite passed 195 tests.

### Windows executable

After preparing the desktop build, run `.\tools\portable\build-launcher.ps1` in PowerShell. It builds the native EvenDeeper.exe launcher under Local AppData and creates an EvenDeeper shortcut in the checkout. Rebuild the shortcut after moving the folder or changing Electron versions. On the Windows test PC, the same launcher probe failed under Downloads with 0x80000003 and passed under Local AppData. Both the shortcut and start.bat opened a responsive desktop window.

checked again on 2026-12-17: `EvenDeeper.cmd --check` exits 0, and a normal launch opens a responsive window. i typed a message into it over the devtools protocol and qwen4 replied in 4 s. if a screen grab of the window comes out blank except the menu bar, that's GDI `PrintWindow` missing GPU-composited content, not a dead app. use a CDP screenshot instead. no NSIS installer is built yet, and the portable zip is from the Dec 16 build. The EXE is a launcher for the prepared checkout and depends on its bundled runtime.

The resumed Basalt workspace-sandbox runs passed bugfix and rename. Rename was followed by another RAM wait. The packed Web test now serves the image on Windows and reaches worker boot, where it reports missing native Playwright TLS support and missing preview settings. See the [handoff](research/HANDOFF.md).
