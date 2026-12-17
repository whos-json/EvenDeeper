# deep analysis: is evendeeper actually done? (2026-12-17)

short answer: **no.** the app works and some cases are real wins, but i can't show it beats claude code yet.

## what i did

- pulled every bench report under `research/evidence` and `research/local-only` into one table with [all-records.mjs](all-records.mjs). that's 760 trials.
- threw out the trials that never really ran. a trial is infra (not a fail) when the local model server refused the request (`RAM low … request stopped`) or the harness crashed in under 10 s without a tool call. **143 of 760 were infra, so 617 are left.**
- compared harnesses only on the same case, valid on both sides, and ran a sign test on the cases where they differ.

## the big catch: a lot of old numbers were broken

- the old README line "Blender / UI / breadth 4/28" came from `evidence/matrix/evendeeper-design.json`. almost every trial in it hit model-server refusals. it measured my RAM, not the harness. it's out.
- running two bench queues at once dropped free RAM to ~4 GB and the server started refusing. from now on, one queue at a time. the runner waits for 7 GB free before each trial.
- the first upstream (dsh) runs from the matrix all crashed in under 10 s because the runner got a relative `--repo` path. fixed in `run.mjs` (resolve to absolute), crashed files deleted, rerun.

## paired results (valid trials only, same case on both sides)

| evendeeper vs | cases | pass rate ed vs them | ed better / worse / tie | sign test p |
| --- | ---: | --- | --- | ---: |
| claude code cli | 41 | 93% vs 90% | 4 / 3 / 34 | 1.0 |
| original dsh (source) | 33 | 78% vs 71% | 7 / 3 / 23 | 0.34 |
| opencode | 24 | 80% vs 67% | — | 0.51 |
| evendeeper base config | 27 | 96% vs 89% | — | 0.125 |
| claude mode switch on | 13 | 67% vs 77% | — | — |
| paper switches on | 19 | 86% vs 95% | — | — |
| requirements re-check on | 26 | 79% vs 77% | — | — |

what that says:

- **vs claude code it's a tie.** 34 of 41 cases come out the same. 4 wins, 3 losses. nothing close to significant.
- vs the original harness it leans our way (7 vs 3) but p = 0.34, so that's still not proof.
- the opt-in switches (claude mode, paper mechanisms, re-check) don't help on this data. they stay off.
- cases nobody has solved yet: `hard-secret-env` and `hard-ambiguous-cleanup` (evendeeper never passed), `frontier-sql` and `frontier-diff` (nobody fully passed). losses to claude code: `complex-dedupe-perf`, `frontier-async-bugs`, `scope-discipline`.

## new cases this round

### assetto corsa track build ([ac-cases.mjs](../uat/ac-cases.mjs))

each harness gets the kn5 format spec and has to write a stdlib-only python generator for a closed circuit. a hidden verifier ([ac_verify.py](../uat/ac_verify.py)) parses the kn5 and runs 11 static checks: length, width, corners, hairpin, spawn dummies, surfaces, poly budget. then it loads the track in the real game through CSP, drops a car in the pits, and reads wheel loads from shared memory.

| harness | score | time | tools | notes |
| --- | --- | ---: | ---: | --- |
| **evendeeper** | **12/12 pass** | 459 s | 50 | 3226 m, 7 corners, 161° hairpin, car sits on the road |
| original dsh | 10/12 | 405 s | 35 | 4 corners, car fell through (wheel load 0) |
| claude code | 10/12 | 1367 s | 136 | road 14.8 m wide, 3 corners |
| codex | 9/12 | 609 s | 41 | 3 edge loops, not a clean circuit |

one run each, so it's a single data point. but it's the only harness that built a track you can actually drive on.

### live web research ([web-cases.mjs](../uat/web-cases.mjs))

the agent looks up the current release, date and source for each product. answers are scored against endoflife.date, the npm registry and the kubernetes stable marker. a date also counts if the cited page shows it.

- **6 products, 19 checks:** every valid run of every harness got 19/19. evendeeper took 64 s / 21 tools. codex 83 s, claude code 201 s / 48 tools.
- **20 products, 61 checks (pass at 90%):**

| harness | checks | time | tools |
| --- | ---: | ---: | ---: |
| evendeeper + searxng | **61/61** | 381 s | 39 |
| original dsh | **61/61** | 256 s | 18 |
| claude code | 60/61 | 678 s | 169 |
| evendeeper, no search tool | 60/61 | 193 s | 54 |
| codex | 57/61 | 1004 s | — |

every harness is good at this. the misses are versioning edge cases: nginx mainline vs stable, .NET 10 vs 11, a postgres release date.

## does the exe work?

- `EvenDeeper.cmd --check` exits 0. the shortcut points at `%LOCALAPPDATA%\EvenDeeper\launcher-…\EvenDeeper.exe`, which exists.
- a normal launch opens a responsive "EvenDeeper" window. i drove it over the devtools protocol: typed "reply with exactly the word ED294665", it answered in 4 s on qwen4 and showed the turn stats.
- gotcha: a GDI `PrintWindow` capture of the window comes back blank except the menu bar. that's a capture artifact (the content is GPU-composited), not a blank app. use CDP screenshots instead.
- no NSIS installer is built right now. the portable zip is from the Dec 16 build.

## so what's left

- the 30-case matrix (evendeeper, the dsh app, claude code, codex) is still running. results go into this file when it's done.
- public benchmarks (SWE-bench Verified/Pro, Terminal-Bench, Aider Polyglot, LiveCodeBench, BigCodeBench, EvalPlus) are being wired up now that docker works.
- rerun the blender / UI / breadth suites that refusals ruined.
- fix the cases evendeeper never passes and log each one in [TUNING.md](../TUNING.md).
- UI pass: the empty state looks odd and all the themes need an audit. that's underway.
