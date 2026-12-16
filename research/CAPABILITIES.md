# EvenDeeper capability study

15 December 2026 · Windows desktop · [Project](PROJECT.md) · [Ledger](LEDGER.md)

## A complete task

Ask for a settings bug fix, step away and return to a reviewable result. Recover the right test command, reproduce the defect in an isolated browser, edit, rerun and present evidence beside the diff. If interrupted, recover the last confirmed observation and refresh stale inputs. A successful build alone cannot prove the setting survived a reload.

Status after the Claude Code parity work: [docs/CHANGES-FROM-DSH.md](../docs/CHANGES-FROM-DSH.md). Behavior UAT results and method: [ledger](LEDGER.md#16-december-2026--behavior-uat). Layer-by-layer gaps: [HARNESS-LAYERS.md](HARNESS-LAYERS.md). Harder acceptance cases, not yet scored: [hard-cases.mjs](uat/hard-cases.mjs).

Source availability does not establish activation. The [web preset](../packages/bundle/web-app/presets/standard.patch.yml) and [SDK preset](../packages/bundle/sdk-preset/presets/standard.patch.yml) are starting points. Saved profiles can override them.

## First priority · Trustworthy local execution

| Reference | Local implementation and gap | Acceptance test |
| --- | --- | --- |
| [Memory](https://code.claude.com/docs/en/memory) | Standard and PTC now discover EVENDEEPER.local.md using the [instruction reader](../packages/context/agent-instructions/src/config.ts). Saving and forgetting rely on model instructions. Automatic extraction remains open. | Save a preference, reopen, correct it, reopen and forget it. Confirm isolation from sibling repositories. |
| [Desktop preview](https://code.claude.com/docs/en/desktop) | The [checker](../packages/preset/agent-preset/skills/evendeeper-preview/check.mjs) runs fixed scenarios. The [experimental Playwright provider](../packages/experimental/browser-use-playwright-mcp/README.md) supports a browser per session. Add provider selection, readiness and exploratory inspection. | Verify failed save, retry, reload and mobile layout. Record requests, console and before/after evidence. |
| [Headless execution](https://code.claude.com/docs/en/headless) | The [headless profile](../packages/bundle/headless/README.md) supports one-shot tasks, JSON events and session IDs. `--max-steps`, `--max-tokens-total` and `--timeout` stop a run with a Done/Remaining/Findings report and exit 1. Headless does not yet load the EvenDeeper persona, continuation or skills. Running a browser without a window is a separate feature. Attach events to the dashboard by session ID. | Interrupt and resume without repeating a completed side effect. |
| [Computer use](https://code.claude.com/docs/en/computer-use) | The CLI reference describes macOS constraints. Our [Windows provider](../packages/computer-use/cua-windows/README.md) documents window selection, consent and input. Consent fails fast with `APP_APPROVAL_UNAVAILABLE` when nobody can answer; opt-in `preGrantedApps` skips the prompt for listed applications. Native input may take focus. Prefer browser automation for web tasks. | Switch focus to a second editor during a disposable test. No input should reach it. Cancellation must stop input. |
| [Stop hooks](https://code.claude.com/docs/en/hooks) | The [todo listener](../packages/todo/tool-todo/src/index.ts) continues unfinished work. The [hook bridge](../packages/experimental/hooks-claude-code/README.md) is mounted in the base bundle and reads `$DSH_HOME/settings.json`; the package remains experimental. A model can still close every item without verification. Bind proof to task, revision and edited files. | Fail a test and mark everything complete. Require repair or report a blocker. Recheck after later edits. |
| [Rewind](https://code.claude.com/docs/en/checkpointing) | [Session checkpoints](../packages/session/session-checkpoint-policy/README.md) protect logs. File undo needs original content, post-edit hashes and a conflict preview. Disclose uncovered shell operations. | Edit a dirty file and let the user edit again. Rewind must preserve their edits or present a conflict. |

## Second priority · Longer work

| Reference | Direction | Acceptance test |
| --- | --- | --- |
| [Context budget](https://code.claude.com/docs/en/context-window) | Standard declares compaction and result pruning. The compaction manifest now carries recent files and the latest failure. The output default is 32,000 tokens, and opt-in `discoverLimits` reads the server window. Windows of 65,536 tokens or less log "no pressure budget" with the default headroom. Still retain objective, verified results and open issues. | Force compaction and change a handler externally. The agent must detect the change. |
| [Specialists](https://code.claude.com/docs/en/sub-agents) | In-process children stop at a 15-step per-turn cap with a partial report. Use [delegation](../packages/subagent/subagent/README.md) and [workflows](../packages/workflow/workflow/README.md) for independent read-only review with reproduction steps. | Seed a regression outside the handler and compare with self-review at equal cost. |
| [Worktrees](https://code.claude.com/docs/en/worktrees) | [Worktree tools](../packages/experimental/tool-worktree/README.md) are experimental. Associate checkout ownership and preview ports with a task. | Run conflicting edits in separate checkouts. Review the collision and retain dirty worktrees. |
| [Teams](https://code.claude.com/docs/en/agent-teams) | Add dependencies, task owners, cancellation and stale result detection. | A late worker result cannot close a reassigned task. |
| [Schedules](https://code.claude.com/docs/en/scheduled-tasks) | Standard declares jobs and schedules. Surface [job lifecycle](../packages/jobs/jobs/README.md), output, owner and next run. | Restart the UI and reconnect without starting a duplicate. |
| [Review](https://code.claude.com/docs/en/code-review) | Review local diffs with [symbol navigation](../packages/lsp/tool-lsp/README.md) where available and bounded search elsewhere. | Find every affected caller while excluding unrelated same-name symbols. |
| [Skills](https://code.claude.com/docs/en/skills) | Load detailed verification recipes only when relevant. Display which recipe ran. | A UI change loads preview guidance. A documentation edit avoids a browser launch. |
| [Remote control](https://code.claude.com/docs/en/remote-control) and [channels](https://code.claude.com/docs/en/channels) | Later phase. Keep the current dashboard local. Remote sessions need separate authorization and identity controls. | Untrusted events cannot approve tools or start work. |

## Memory boundaries

An instruction overlay enters model context and may enter retained session history. Git ignore does not prevent provider transmission. Other projects need their own ignore rules. Removing an entry affects future discovery and does not erase old conversations. Notes cannot grant authority.

Add a source, project identity, confirmation date and replacement link per fact. Keep temporary task state in session history. Use [authorized history search](../packages/experimental/tool-session-query/README.md) when enabled. Append retrieved facts after stable context and measure cache reads. Test corrections, contradictions and abstention with [LongMemEval](https://arxiv.org/abs/2410.10813) as a reference.

## Release criteria

Use disposable browser fixtures inspired by [WebArena](https://arxiv.org/abs/2307.13854) and native application tasks inspired by [OSWorld](https://arxiv.org/abs/2404.07972). No WebArena or OSWorld scores have been measured here; the behavior UAT in the [ledger](LEDGER.md) is the only comparative result. Record success, false completion, interruption recovery, unintended edits, elapsed time and cost.

After core features work end to end, review visual hierarchy, empty and loading states, error recovery, keyboard navigation, focus, contrast, small windows, scaling and themes. Reproduce each bug, add a regression test, fix and retest. Smoke-test clean Windows installation, upgrade and restart. Record remaining issues by severity before release.
