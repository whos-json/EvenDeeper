# harness layers: what evendeeper has, what's missing

read-only audit of the working tree (2026-12-16), against a layered model of what a strong agent harness needs: durable state, tooling, verification, security, orchestration, observability, continuous eval. "base / headless / web" = packages/bundle/base, packages/bundle/headless, packages/bundle/web-app (+ presets). claude code comparisons marked "believe" are from memory and need checking.

| layer / capability | status | evidence | claude code | gap and size |
| --- | --- | --- | --- | --- |
| filesystem workspace | exists | fs-sandbox, tool-fs, tool-fs-search; on everywhere | Read/Write/Edit/Glob/Grep | none |
| spill large outputs | exists | spill-policy (12,500 tokens) + spill-local; tool-result-pruner | tool-results files | none |
| task ledger that can't silently lose items | partial | todo_write replaces the whole list; unfinished items can vanish; headless has no continueUntilDone | TodoWrite has the same weakness | reject drops of pending/in_progress unless `cancelled` with reason. S |
| session handoff notes | partial | compaction manifest, goal, EVENDEEPER.local.md; no handoff file | CLAUDE.md, auto-memory | write `.evendeeper/handoff.md` on stop with open work. S–M |
| checkpoints + rollback | partial | workspace-changes captures turn-start trees and pre-edit copies, web only, no restore; fork at seq exists | /rewind restores code and/or conversation | restore(seq) + rewind action, move to base, persist captures. M |
| repo as system of record | partial | instruction files; no auto-commit | same | parity |
| bash + code execution | exists (windows caveat) | tool-bash off on win32, pwsh falls back to PS 5.1; PTC run_code; jobs | Bash via Git Bash, PowerShell tool, background | enable bash on win32 with Git Bash. S–M |
| MCP + `.mcp.json` | partial | mcp-manager web/sdk only; nothing reads `.mcp.json` or `mcpServers` | project `.mcp.json`, user config | merge `.mcp.json` + settings `mcpServers`, mount in base. M |
| LSP / symbols | partial | tool-lsp + lsp-stdio built, not mounted; diagnostics ignored | believe LSP via plugins / IDE diagnostics | mount with detected servers. S (diagnostics M) |
| schema validation before execution | exists | core/tools schema → INVALID_ARGS | same | none |
| output sanitizing | exists | spill + pruner + image offload | same | none |
| structured error feedback | partial | good fs/sandbox/thrash hints; edit miss gives no nearest match; wrong-user path bare ENOENT | mostly plain | nearest-match on edit miss; wrong-user hint. S |
| static gates after edits | partial | PostToolUse hooks from `$DSH_HOME/settings.json` only; no project `.claude/settings*.json`; no built-in check | PostToolUse hooks from user/project/local settings | read project settings files (S); post-edit check plugin (M) |
| test / UI verification | partial | evendeeper-preview skill, persona; headless loads neither | prompt + Stop hooks, desktop preview | headless parity. S |
| builder / critic split | partial | goal-round re-prompts same agent; no default reviewer | subagents, /review | read-only reviewer subagent on completion. M |
| recurring-failure promotion | missing | thrash detection per session only | auto-memory, no automatic promotion | propose a dated pitfall line on thrash escalation. S–M |
| isolated sandbox | partial | writes confined only; reads/network/processes not | /sandbox fs + network on mac/linux | read confinement on windows L |
| tiered risk for destructive/external actions | partial | tool-permission-rules ships no default rules; git push, rm -rf, publish run unprompted | permission prompts, auto-mode classifier | default ask rules; ask→deny with hint when approvals off. S |
| least-privilege network | missing (shell) / partial (fetch SSRF guard) | no shell network policy | sandbox network allowlist | WebFetch(domain:) rules S; shell network L |
| secret scoping | exists | scrubbedParentEnv drops KEY/PASSWORD/SECRET/TOKEN, DSH_*; misses CREDENTIAL/AUTH/COOKIE/*_URL; telemetry FEEDBACK_ONLY unless disabled | believe no scrubbing | widen pattern S; consider telemetry off by default |
| bounded loops | partial | subagent maxSteps 15, goal cap, continuation stall cap, thrash refusal; no root step/token/time/USD caps; headless has no --max-steps | --max-turns; believe SDK maxBudgetUsd | headless --max-steps / --max-tokens-total with partial report. S–M |
| subagent isolation | exists (shared tree) | separate sessions, depth 1, step budget; worktree not mounted | believe worktree isolation option | opt-in worktree in claude preset. S–M |
| model routing | partial | per-call subagent routes, title model, external strong-model subagents; no cheap/strong policy | Haiku for titles/Explore, per-agent model | cheap-route explore preset. S |
| steering | exists | Agent.steer, queue/steer | queued messages | none |
| trajectory logging | exists | session.v4.jsonl.zstd with usage | jsonl transcripts | none |
| replay + fork from step N | partial | fork at seq; deterministic replay test-only | --resume, --fork-session, /rewind | `dsh replay` CLI. M |
| cost / efficacy telemetry | partial | token-meter, session-stats; no USD | /cost, total_cost_usd | per-route pricing → costUsd. S–M |
| golden benchmarks | partial | research/uat (cases, bench, hard), snapshots; not in CI | none built in | `pnpm uat` lane. S |
| production failure mining | missing | forensics were manual | none | scripts/mine-sessions.mjs → case stubs. M |

## top gaps by impact / effort

1. headless lacks the evendeeper behaviour stack (persona, continuation, reminder, preview skill, MCP). S
2. recovery hints for common weak-model failures (edit nearest match, wrong-user path). S
3. project-level `.claude/settings.json` / `settings.local.json` for hooks and permissions. S
4. built-in post-edit static gate, then LSP diagnostics. M
5. todo ledger that can't silently drop work. S
6. root-agent budgets for unattended runs. S–M
7. file checkpoints with restore / rewind. M
8. default ask/deny tier for destructive and external commands. S
