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

## T2: repo map (Aider-style)

- **failure:** on complex tasks the model spends its first 5–15 steps on glob/read just to find its way around (taskq read 15 files before the first edit).
- **guess:** a compact ranked outline of files and top-level symbols up front saves those steps and tokens.
- **change:** `@deepseek-ai/dsh-repo-map`, off by default. a runtime-context entry listing git-tracked files ranked by how many other files import or mention them, with each file's top-level declarations (regex, no new dependency), cut to 4,000 chars (~1k tokens). rebuilt when a file tool sees a file change. overlay [repomap.patch.yml](uat/repomap.patch.yml), condition `repomap`. 12 tests. live check: the map was in the first request and picked up a new function after an edit.
- **risk:** each refresh re-sends the whole runtime-context block (~2.9 KB in the live run); shell-written files aren't noticed until a file tool touches something.
- **result:** pending.

## T3: sampling and thinking settings

- **finding:** EvenDeeper sends no sampling fields, so the server's defaults apply. those defaults (temperature 1.0, top_p 0.95, top_k 20, thinking on at high) are exactly Qwen4-35B-A3B's official thinking-mode set, so the main loop was already right by accident. the session-title request also thinks at high, which is wasted work. full write-up: [SAMPLING.md](SAMPLING.md).
- **change:** per-model `samplingParams` and `samplingParamsByThinkingLevel` in the model config (llm-pi-ai), unset by default. overlay [sampling.patch.yml](uat/sampling.patch.yml) tries the Qwen 3.5/3.6 precise-coding set (temperature 0.6, presence 0) and turns thinking off for the title request. condition `sampling`.
- **open question:** is 0.6 better than 1.0 for coding on this model? needs the A/B.
- **result:** pending.

## T4: lean coordinator for Claude mode

- **failure:** in coordinate mode the coordinator read 11 files itself before delegating, so its context wasn't lean, which is the whole point of coordinating with a small model.
- **change:** four switches in claude-mode, all off by default: an exploration budget (4 root read/grep/glob calls, then delegate an explore agent), a refusal of thin worker briefs (< 200 chars) with a goal/files/constraints/done/verify checklist, a one-time hint to switch from direct to coordinate after 25 steps or 6 files, and worker reports capped at 2,500 chars with the full text saved to a file. overlay [claude-mode-lean.patch.yml](uat/claude-mode-lean.patch.yml), condition `claude-mode-lean`.
- **first run (1 rep, hard-feature-chain):** root exploration 11 → 4 calls, root input tokens 16.8k → 2.0k, 90 s → 56 s, both passed.
- **result:** A/B pending.
