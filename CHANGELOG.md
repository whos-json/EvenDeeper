# EvenDeeper changes

## Unreleased · Claude Code parity

Full detail, defaults, files and verification: [docs/CHANGES-FROM-DSH.md](docs/CHANGES-FROM-DSH.md).

- Instructions and memory: every surface loads `AGENTS.md`, `CLAUDE.md`, `EVENDEEPER.md` and their `.local.md` overlays; subdirectory files also load from grep results. New Settings → Instructions page edits the global file, `EVENDEEPER.md` and `EVENDEEPER.local.md` with a conflict check.
- Task list: `todo_write` guidance for 3+ steps, an empty-list reminder (presets: every 2 steps), a Claude-style task card open by default, and an activity line naming the running tool kind.
- Hooks: the Claude Code hook bridge is mounted in the base bundle and reads `$DSH_HOME/settings.json`; Claude tool names match EvenDeeper tools; session, prompt and stop hooks skip subagents.
- Permissions: new `tool-permission-rules` package with deny/ask/allow rules in Claude Code syntax, shell command screening and router-enforced read-only plan mode; rules also read from `settings.json`. Read-before-edit (`fs-observation-policy`) is on for every surface.
- Subagents: per-turn step cap `maxSteps` (default 15) with a partial Done/Remaining/Findings report. In-process subagents were unlimited before.
- Context: compaction carries recent files and the latest failure; opt-in `historyReasoning: current-turn`; request prefix-stability test.
- Loop control: edit/revert and same-failure thrash detection with escalation, on in the base bundle.
- Modes: new Claude agent preset (Standard tools, Claude Code habits, PTC delegation for bulk transforms).
- Settings: desktop notifications, keep computer awake, send with Ctrl/Cmd+Enter, show thinking.
- Removed the tool-name sort (`stableTools`): upstream already orders tools, and the sort broke explicit `toolOrder` and moved the cache prefix.
- Fixed: concurrent headless launches crashing on the profile config (atomic write); duplicate "completed completed" accessible label; mojibake in preset plan-mode text; rename test failures; theme rule violations.
- Planning: `reminder.promptNudge` asks for a task list before the first model call when a request lists several deliverables; `reminder.emptyListMaxPerTurn` (default 2) caps empty-list reminders with doubling back-off. On in the Standard, PTC and Claude presets.
- Persona (Standard, PTC, Claude): planning is unconditional for 3+ deliverables; new lines for harness reminders, denied calls, parallel calls, `file:line` references, git (commit or push only when asked, branch first, no secrets, no `-i`, `gh`) and memory edits (update, absolute dates). The Claude preset dropped "one focused step at a time".
- Tools: `edit`/`write` results say the file state is current; `old_string` guidance strips read line numbers; `grep` gains `output_mode` (default `files_with_matches`, a behavior change), `-i`, `-A`/`-B`/`-C`, `multiline`, `type`, `head_limit` and `offset`; PowerShell guidance avoids inline `python -c`; `PYTHONUTF8=1` for bash and pwsh; wrong-user home path hint on `FS_NOT_FOUND`; Git Bash detection in `bash-local` (not yet enabled on win32).
- Model output: default `maxTokens` 128,000 → 32,000; opt-in `discoverLimits` reads the server's window from `GET /models`. Compaction falls back to the destination route on a model switch (fixes `MODEL_SWITCH_COMPACTION_FAILED`).
- Context: optional `environment` entry in `working-directory-context` (platform, shell tool, git snapshot), context order `ENVIRONMENT` 105; off in shipped bundles, on in the UAT overlay.
- Computer use: `getCapabilities().methods`, `Window` rows from `app.getWindows()`, wrong-object calls name the valid methods, consent fails fast with `APP_APPROVAL_UNAVAILABLE` instead of waiting 120 s, opt-in `preGrantedApps`.
- Headless: `--max-steps`, `--max-tokens-total` and `--timeout` stop with a Done/Remaining/Findings report, `final.reason` and exit code 1.
- Research: harness-layer audit ([HARNESS-LAYERS.md](research/HARNESS-LAYERS.md)), 18-case hard suite ([hard-cases.mjs](research/uat/hard-cases.mjs)) with self-tested verifiers and a pristine `dsh` condition, web toolkit research ([RESEARCH.md](research/web-toolkit/RESEARCH.md)). Decision: ship as a Windows app (NSIS installer, optional portable exe), not a cross-harness kit.
- In progress, not shipped: `web_fetch` SSRF protection, Claude mode v2, ledger-based orchestration behind switches, overnight reliability, project `.claude/settings*.json` and `.mcp.json`, default ask rules, and the three-way benchmark.
- Measured (before the enforcement changes above): 15-case UAT pass rate 73% base, 92% EvenDeeper, 93% Claude Code on the same local model ([report](research/uat/report-ab.md)). A rerun is pending.

## 2026-12-16 · Development preview

Baseline: upstream DeepSeek Harness release [0.3.0-rc.2](https://github.com/deepseek-ai/deepseek-harness) (upstream pull request 10513), imported as the commit `Import upstream Harness 0.3.0-rc.2 snapshot`. This log records changes relative to that revision.

- Updated the desktop welcome screen, product titles, fish artwork, sidebar, composer, chat and settings. Added device preferences for duration, wrapping, motion and sound. Added visible keyboard focus outlines.
- Standardized tool ordering before requests. The Messages adapter defaults to short cache retention for Anthropic. Explicit cache choices take precedence. Other providers retain their own defaults.
- Added checklist continuation at the turn-stopping event, project instruction lookup and verification guidance to coding presets. Existing saved configurations may override these defaults.
- Added a local preview skill with headless browser checks and a loopback progress dashboard. The Windows provider now supports disabling native control before helper startup.
- Fixed a missing Windows development IPC response when no mandatory update policy is configured. Added a Windows x64 portable development build script.
- Added a research inventory, capability comparison and evidence ledger. Local captures, raw application extracts, build caches, user sessions and credentials are excluded from publication.

### Verification limits

The tests cover selected local workflows. Real provider calls, cross-machine installation, release signing and live updates require separate verification. Browser results depend on the supplied scenario. A passing scenario cannot establish that every task is finished.

## 2026-12-16 · Case study and preview preferences

- Rewrote the README as a first-person case study with the original observations, failure cases, local results and a controlled comparison plan.
- Moved the project plan under research, grouped the source scanner and report under research/inventory, and added an exhaustive tool-order benchmark under research/benchmarks. The dashboard and portable builder now live in tools. The README and dashboard use the same fish image as the client.
- Added a project-level automatic preview opt-out. The preview CLI reads the boolean autoVerify from .claude/launch.json only with --auto. It never executes commands from that file. Explicit checks still run. The preview remains agent-invoked.

## 2026-12-16 · Portable host verification

- Updated System.Text.Json to 11.0.1 in the Windows animation and control projects and refreshed their NuGet locks. The protocol builds for .NET Framework 4.8 and .NET 10 so the helper and test runner each consume the matching assembly.
- Excluded Python bytecode and debug symbols from portable packaging. The builder checks for developer home paths in the Windows animator. Added a [desktop host smoke test](tools/portable/smoke.mjs) for extracted copies.
- The dashboard now prefers the latest recorded preview suite over older local runs. It distinguishes recorded UI checks from pending model and installer work.
