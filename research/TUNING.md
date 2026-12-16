# tuning log

every harness change i tried while benchmarking, in order. each entry: what failed, the guess, the change, before/after, and whether it stayed. a change only stays if it helps on held-out tasks, not just the ones i tuned on.

- **tuned on:** the hard suite ([hard-cases.mjs](uat/hard-cases.mjs), 18 tasks) and the core and bench suites.
- **held out:** the complex suite ([complex-cases.mjs](uat/complex-cases.mjs), 8 long tasks with hidden tests). i look at its failures to get ideas, but a change has to win on it in a fresh run.
- **model:** `qwen4-abliterated-nvfp4` (Qwen4-35B-A3B) on my local server, for every harness.
- **metrics:** pass rate with a 95% Wilson interval, mean partial credit (hidden tests passed / total), tokens per solved task (fresh input + output, cache reads excluded), median time and tool calls. report: `node research/uat/report.mjs <a.json> <b.json> ...`.

## baseline

### complex suite, 1 run each (EvenDeeper as of the credits commit)

| task | EvenDeeper | what went wrong |
| --- | --- | --- |
| semver bug hunt (4 injected bugs) | pass, 63/63, 110 s | — |
| json5 stringify rebuilt from the README | pass, 50/50, 127 s | — |
| kanban CLI from a spec | pass, 33/33, 173 s | — |
| 15-file refactor | pass, 11/11, 76 s | — |
| pipeline with 3 interacting faults | pass, 3/3, 60 s | — |
| dedupe: O(n²) + correctness | fail, 9/16 | fixed transitivity, missed the googlemail.com alias, still too slow |
| taskq: 10-item spec | fail, 9/10 | `--priority ""` accepted as 0 instead of an error |
| python → js template engine port | pass, 156/156, 351 s | — |

6/8. the whole suite took about 6 minutes of wall time at 4 parallel jobs, so these are still not long for this model.

both failures are the same habit: it stops once its own tests pass, without going back over the spec for edge cases. that's the first thing to try.

## T1: requirements re-check before "done"

- **failure:** dedupe and taskq above. its own tests went green, it stopped, and the spec's edge cases were never checked.
- **guess:** one forced pass over the requirements, checked by running the code rather than rereading its own tests, catches these. this is the AHE finish hook and the Hermes verify-on-stop idea, narrowed to requirements.
- **change:** `stopGate.review` in tool-todo. on the first stop of a substantial change turn (2+ files changed, or a 300+ char request with a change), the gate sends one notice: re-read the request and any spec it names, list every requirement including empty, missing and invalid input, error messages, exit codes, aliases and performance targets, run each one, fix gaps, and say what was checked. at most once per turn. off by default. overlay: [review.patch.yml](uat/review.patch.yml), condition `review`.
- **tests:** 2 new loop tests (fires once after a 2-file change, not when off, not for a short 1-file change). tool-todo 75/75.
- **result:** pending.
