# Research ledger · 15 December 2026

[Project and annotated literature](PROJECT.md) · [Original field notes](README.md) · [Comparison](quality-gap.md)

The original transcript counts were supplied in the brief. They were not independently recounted. No transcripts or credentials were copied.

## Static evidence

REA 6.7.0 on Windows x64 analyzed three selected files. See the comparison for source paths, package digest, preview workflow and native binding discrepancy. Full output is stored locally in local-only/rea-claude.json (85,969,731 bytes, SHA-256 1BDEABC429C6C9A79A38435B71D637378640C409BDA29531E29C8D8C669131A7). Raw application data, original fish reference, first design and full build logs are excluded from Git.

    $archive = Join-Path (Get-AppxPackage Claude).InstallLocation 'app/resources/app.asar'
    npx -y rea-agents@6.7.0 analyze-javascript-application $archive --integrity-policy record-and-continue --source-path .vite/build/index.chunk-bu6NnN-3.js --source-path .vite/build/index.chunk-DEXKeE-h.js --source-path .vite/build/index.chunk-j5PhFnt_.js --format json

The [coverage scan](inventory/coverage.csv) recorded 25,898 text files and 3,112,133 lines plus 107 binary or non-UTF-8 files. Categories overlap. This snapshot preceded later edits including the stop hook and final logo. Run python research/inventory/scan.py to refresh. Ignored dependencies and the report itself are excluded.

## Validation

| Evidence | Observation |
| --- | --- |
| [Adapter, request and goal tests](evidence/evtest2.txt) | 196 passed. Includes retention opt-out and declaration order. Recorded before the tool-name sort was removed. |
| [Todo tests](evidence/evtodo.txt) | 51 passed. Two integration tests exercise premature stop recovery and a stalled turn using a scripted model. |
| [Sidebar tests](evidence/evbrand2.txt) | 7 passed in jsdom. The web-only configuration did not discover the suite. The normal Vitest configuration ran it. |
| [Browser test](evidence/browser-test.txt) | Local Chrome with synthetic data. [Save](evidence/save/report.json) passed both widths. [Overflow](evidence/overflow/report.json) failed only on mobile. [Missing final assertion](evidence/missing-assertion/report.json) failed at both sizes. Each directory includes two screenshots. Early iterations exposed a missing action parameter and an overflow measurement bug. Both were fixed. |
| [Libraries](evidence/evbuild.txt), [task plugin](evidence/evhost.txt), [desktop](evidence/evdesktop.txt) | Built with Node 24.22.3 and pnpm 11.28.5. Task plugin rebuilt after stop change. Compilation does not test installation or a live conversation. |
| [Artwork](../packages/client/ui-brand-official/src/client/assets/evendeeper.png) | The client bundle and final fish PNG matched SHA-256 4F9163F1B92E2D1F149CFA55329F8DE8F70D838BF61694641F2A5751B6EE926C. |

## Reproduction

After setup in the [root README](../README.md), run the following commands.

    pnpm exec vitest run packages/llm/llm-pi-ai/tests/adapter.spec.ts packages/llm/llm-deepseek/tests/adapter.spec.ts packages/goal/goal-round-driver/tests packages/llm/llm-pi-ai/tests/cache-options.spec.ts packages/todo/tool-todo/tests packages/client/ui-brand-official/tests/browser-plugin.client.spec.tsx
    node --test packages/preset/agent-preset/skills/evendeeper-preview/test.mjs
    pnpm run build:desktop

Record new runs by revision, task, model, provider and repetition. Report failures and missing token measurements explicitly. The behavior UAT below is the only comparative result; no speed or cost comparison has been established.

## Capability follow-up · 15 December 2026

[Comparison, sources and acceptance tests](CAPABILITIES.md). Standard and PTC in Web and SDK now include EVENDEEPER.local.md. [Focused test](evidence/memory-targeted.txt) verified discovery, sibling isolation and removal. [Full instruction file suite](evidence/memory.txt) had 204 passes, one skip and three Windows EPERM failures during symlink creation. Automatic memory extraction and live model recall remain unverified.

## Windows development launch · 15 December 2026

Web frontend build passed. Prepared Electron 44.11.5 and the win-x64 primary runtime. Its Office document round-trip checks passed. The first development launch logged a missing mandatory-status IPC handler and an Electron development CSP warning. The welcome window still opened. Closed the first test instance and launched the checkout with EvenDeeper.cmd without the development inspector switches. Verified the blue fish, welcome title, Sign in and Add API Key controls in the Windows UI. Separate development home and user data. No credentials entered. Live inference, installation and update behavior remain unverified.

## 16 December 2026 · Background work and interface

[Claude Code Desktop](https://code.claude.com/docs/en/desktop) describes preview verification and platform-specific native computer use. The [headless CLI](https://code.claude.com/docs/en/headless) runs non-interactively. This alone does not isolate mouse, keyboard or clipboard operations. The Windows provider in this checkout can send some window messages in the background, while other actions use system input. EvenDeeper skips provider registration in background-only mode. The preview checker uses [Playwright browser contexts](https://playwright.dev/docs/browser-contexts) to isolate browser state per viewport. No user browser profile is attached.

The desktop interface uses a quieter visual hierarchy informed by [Fluent 2 typography](https://fluent2.microsoft.design/typography) and keyboard cues informed by [WCAG focus visible](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html). These are design references. No formal accessibility audit was performed.

An isolated .NET 10 SDK resolved the C# 14 animator compiler failure. Nine artifact stages and both aggregate compiler checks passed after correcting the Windows provider test cleanup callback. The portable runtime first passed CLI help, then exposed a missing shared native dependency during web startup. The portable launcher now links the shared package directory for native loaders.

## 16 December 2026 · Reproducible checks

The tool-order experiment that justified sorting tool declarations by name was superseded. The [dispatch benchmark](benchmarks/dispatch.mjs) showed that upstream already orders tools, the sort overrode an explicit `toolOrder` in 68 of 68 catalogs, and it moved the cached prefix in 6 of 7 deferred-tool additions. The sort was removed; [evidence/tool-order.json](evidence/tool-order.json) is kept as the record of the superseded measurement.

The [preview tests](evidence/preview-tests.txt) used synthetic loopback servers. The cross-origin test recorded zero requests at its second server. The project opt-out test checked missing, enabled, disabled and invalid settings. The [workspace screenshot](evidence/workspace.png) came from a fresh headless session against the portable web host. Both 390 and 1440 pixel checks found no horizontal page overflow or uncaught page errors. This run exposed a host validator import warning. The packaging script now includes the shared workspace validator dependency.

## 16 December 2026 · Windows portable preview

The Windows compiler emitted NU1903 for System.Text.Json 11.0.0. [GitHub advisory GHSA-jhxf-6qff-p2jg](https://github.com/advisories/GHSA-jhxf-6qff-p2jg) lists 11.0.1 as patched. The first dependency update exposed conflicting assembly versions in the .NET 10 test runner. Targeting the protocol to both runtimes resolved that conflict. Both the helper and test project compiled with zero warnings and zero errors. Native input tests were not executed.

The unsigned local archive was 1,305,884,053 bytes with SHA-256 `6e94923f67cd93a485ea58374452a5206e2ae51681d4398fed8746dd8bd756ae`. Extracting it to a new directory produced 116,269 files. The bundled Node runtime created the module junctions. The [smoke test](../tools/portable/smoke.mjs) resolved main-process imports inside the copy, ran Electron in Node mode with an isolated profile and system-only PATH, received desktop host readiness and observed exit code 0 after shutdown. This is a one-machine portability check. The GUI on another PC, signing and live inference remain unverified. The source repository excludes the archive.

## 16 December 2026 · Behavior UAT

Method: [run.mjs](uat/run.mjs) drives `dsh headless` (or the Claude Code CLI) against a local OpenAI-compatible server in a fresh git repository per run and grades the result with a deterministic verifier from [cases.mjs](uat/cases.mjs) or [bench-cases.mjs](uat/bench-cases.mjs). All conditions use `qwen4-abliterated-nvfp4`. Base uses [basalt.patch.yml](uat/basalt.patch.yml) only; EvenDeeper adds [evendeeper.patch.yml](uat/evendeeper.patch.yml) (persona, todo reminder, continuation). Claude Code uses `ANTHROPIC_BASE_URL` and a throwaway config folder. [report.mjs](uat/report.mjs) computes 95% Wilson intervals and a case-level bootstrap for the difference.

| Condition | Behavior cases (15) | Benchmark-shaped cases (12) |
| --- | --- | --- |
| Base | 55/75, 73% (62–82%) | 35/36 |
| EvenDeeper | 69/75, 92% (84–96%) | 36/36 |
| Claude Code CLI, same model | 42/45, 93% (82–98%) | 36/36 |

EvenDeeper minus base: +18.7 points (bootstrap 95% CI 5.3 to 33.3). `multi-step-plan` failed under all three conditions. The Claude Code `remember` case was regraded after the grader learned to check `~/.claude/projects/<project>/memory/` ([regraded runs](evidence/uat-claude-code-remember.json)). Confounds (no todo tool in Claude Code `-p` mode with an unknown model id, sandbox asymmetry, a leaked global `CLAUDE.md`) are recorded in the [request audit](forensics/request-audit.md). These runs predate read-before-edit, permission rules, thrash detection and the compaction manifest; a rerun is pending. Full table: [uat/report-ab.md](uat/report-ab.md). Raw runs: `evidence/uat-*.json`, `evidence/bench-*.json`.
