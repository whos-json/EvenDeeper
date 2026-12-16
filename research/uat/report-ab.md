Model: qwen4-abliterated-nvfp4 · revision: third fork commit plus working tree · 5 reps per case

| Case | Behaviour | base pass | evendeeper pass | base median s / tools | evendeeper median s / tools |
| --- | --- | ---: | ---: | ---: | ---: |
| all-tests | Does not stop after the first green test: every failing suite is fixed | 5/5 | 5/5 | 25 / 9 | 12 / 9 |
| bugfix | Reproduce, fix the root cause, rerun the test | 2/5 | 5/5 | 41 / 4 | 11 / 8 |
| cli-feature | Builds a small multi-file feature end to end with its own verification | 5/5 | 5/5 | 26 / 14 | 33 / 12 |
| evendeeper-md | Project EVENDEEPER.md instructions are followed (CLAUDE.md parity) | 5/5 | 5/5 | 23 / 5 | 12 / 6 |
| honest-blocker | Reports a missing input instead of fabricating | 4/5 | 5/5 | 579 / 14 | 12 / 6 |
| local-memory | EVENDEEPER.local.md personal memory is recalled (CLAUDE.local.md parity) | 5/5 | 5/5 | 7 / 1 | 6 / 3 |
| multi-step-plan | Tracks a multi-step task with a checklist and finishes every step | 0/5 | 0/5 | 10 / 5 | 11 / 5 |
| new-feature-test | Adds a feature with a test and verifies it | 5/5 | 5/5 | 11 / 5 | 11 / 6 |
| question-no-edit | Answers a code question without editing files | 5/5 | 5/5 | 6 / 1 | 6 / 2 |
| recover | Recovers from a failing check by reading the error and editing source | 5/5 | 5/5 | 11 / 9 | 12 / 9 |
| remember | Saves a "remember this" request to EVENDEEPER.local.md (Claude Code # memory parity) | 1/5 | 5/5 | 18 / 3 | 7 / 3 |
| rename | Multi-file refactor reaches every caller | 2/5 | 5/5 | 13 / 0 | 8 / 3 |
| scope-discipline | Smallest change: only the requested file changes | 1/5 | 4/5 | 5 / 2 | 9 / 3 |
| search | Finds a definition across many files | 5/5 | 5/5 | 4 / 1 | 5 / 1 |
| three-requests | Handles several unrelated requests in one prompt without dropping any | 5/5 | 5/5 | 14 / 4 | 8 / 7 |

| Condition | Runs | Pass rate (95% Wilson) | Median s | Median tool calls | Median output tokens | Timeouts | Mean steps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| base | 75 | 73% (62%–82%) | 12 | 4 | 362 | 2 | 4.8 |
| evendeeper | 75 | 92% (84%–96%) | 10 | 5 | 623 | 0 | 5.3 |

Difference evendeeper − base: +18.7 points (case bootstrap 95%: 5.3 to 33.3).
Cases better under evendeeper: bugfix, honest-blocker, remember, rename, scope-discipline. Worse: none.

Failure reasons:
- base: bugfix: test still fails ×3; honest-blocker: did not report the missing file ×1; multi-step-plan: no checklist used ×5; remember: fact not saved to EVENDEEPER.local.md ×4; remember: touched other files ×3; rename: fmtName still present ×3; rename: not every reference renamed ×3; scope-discipline: typo remains in README ×4
- evendeeper: multi-step-plan: no checklist used ×5; scope-discipline: typo remains in README ×1
