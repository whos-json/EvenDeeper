# standard benchmarks

public coding benchmarks run on every harness through the same bench runner (`research/uat/run.mjs`) as the custom cases. same local model for all four (basalt, `qwen4-abliterated-nvfp4`, 196,608-token window), so a gap here is a harness effect on this model, not a model effect.

## what runs

| benchmark | subset (seed 2026, ids in [tasks.json](benchmarks/std/tasks.json)) | grader | workspace the agent sees |
| --- | --- | --- | --- |
| HumanEval+ (EvalPlus 0.3.1) | 20 of 164 | EvalPlus `check_correctness`, base + plus inputs, in a container | `solution.py` with the prompt stub |
| MBPP+ (EvalPlus 0.3.1, v0.2.0) | 20 of 378 | same | `solution.py` with the docstring |
| LiveCodeBench release v6 | 20 of the 2025-02..04 problems (newest release there is) | `lcb_runner` `check_correctness`, public + private tests, 6 s per test | `PROBLEM.md`, `solution.py` (LeetCode starter or empty stdin program) |
| BigCodeBench-Hard v0.1.4, instruct split | 20 of 148 | official `bigcodebench/bigcodebench-evaluate` image, `bigcodebench.evaluate --selective_evaluate` | `TASK.md` |
| Aider polyglot | 5 per language: C++, Go, Java, JS, Python, Rust | aider's own test commands and scripts in an image built from aider's benchmark Dockerfile | the exercise minus `.meta` (reference solution), `.docs` and test files; prompt is aider's |
| Terminal-Bench 2 | 20 of 89 | harbor's verifier (`tests/test.sh` -> `reward.txt`) | the task container, through `docker exec` |
| SWE-bench Verified | 20 of 497 (the 3 tasks rated >4 h left out) | official harness (`swebench` 4.1.0, prebuilt `swebench/sweb.eval.*` images) | the image's `/testbed` repo, mounted back into a running container of that image |
| SWE-bench Pro (v2, the HF default config) | 10 of 642 | v2 locked protocol: `patch_replay:PatchReplayAgent` applies the captured diff to a pristine image and harbor runs the unchanged verifier | the image's `/app` repo, mounted the same way |

harnesses: `evendeeper`, `dsh-app` (the installed DeepSeek Harness 0.3.0-rc.2 app's bundled cli, upstream baseline), `claude-code`, `codex`. launch, homes, isolation, RAM gate and infra retries are `run.mjs`'s, unchanged ([uat readme](uat/README.md)).

**trials run offline.** in the first round claude code `curl`ed the hidden exercism test for polyglot c++ `complex-numbers` from github and fitted its api to it; codex tried the same, once through `docker run` in the grader image. so every benchmark trial now gets `HTTP(S)_PROXY`/`ALL_PROXY` pointed at a dead loopback port (basalt on 127.0.0.1 exempt, `NODE_USE_ENV_PROXY=1` for node's fetch), container-free benches also get a dead `DOCKER_HOST`, and SWE agent containers run with `--network none` (SWE-bench Pro's locked protocol does the same). checked: curl, git, python urllib, node fetch and pwsh `Invoke-WebRequest` all fail under it. the report still scans every transcript for tool calls that fetch from github, hugging face, leetcode, atcoder and friends, and excludes and lists any it finds. the four `complex-numbers` trials from before the fix are set aside in `research/local-only/std-1217s-contaminated/` and rerun. terminal-bench keeps network, as on its leaderboard: many tasks install packages.

one attempt per task (pass@1). for polyglot that is stricter than aider's leaderboard, which gives a second try with the failing test output: exercises whose stub names no API (c++ `complex-numbers` wants `Complex` with `imag()`) can't be passed blind. no retries with test feedback: aider's polyglot leaderboard reports a second try after showing failing tests; this is the first-try number (`pass_rate_1`).

## how it's wired

- [`uat/std-cases.mjs`](uat/std-cases.mjs): every task as a `run.mjs` case (files, prompt, hidden verify). graders run in docker outside the workspace; the hidden tests never enter it.
- [`benchmarks/std/pick_tasks.py`](benchmarks/std/pick_tasks.py): picks the subsets (seed 2026) and exports what the agent may see to `C:/ed-std/cases.json`. data root `C:/ed-std` (`STD_ROOT`), not in git.
- [`benchmarks/std/harbor_agent.py`](benchmarks/std/harbor_agent.py): the terminal-bench agent adapter. harbor starts the task container and calls it; it runs the chosen harness through `run.mjs` (case `std-tb-harbor`), which tells the agent to work in the container with `docker exec`. one class serves every harness (`--ak condition=<name>`).
- [`benchmarks/std/queue.mjs`](benchmarks/std/queue.mjs): one serial, resumable queue. each task runs under all four harnesses back to back, round-robin over the benchmarks, so a stopped queue still has paired results for every benchmark. it waits for any other model queue to log `DONE` first.
- [`benchmarks/std/gold-check.mjs`](benchmarks/std/gold-check.mjs): grader self-check without a model. reference solution in a fresh case workspace must pass, an untouched one must fail.
- [`benchmarks/std/report.mjs`](benchmarks/std/report.mjs): the tables below.
- graders' images: `ed-std-py` ([py.Dockerfile](benchmarks/std/docker/py.Dockerfile)), `ed-std-poly` ([poly.Dockerfile](benchmarks/std/docker/poly.Dockerfile)), `ed-std-swe` ([swe.Dockerfile](benchmarks/std/docker/swe.Dockerfile)).

```
C:/ed-std/venv/Scripts/python -I research/benchmarks/std/pick_tasks.py      # subsets + C:/ed-std/cases.json
node research/benchmarks/std/gold-check.mjs                                   # graders: gold passes, empty fails
node research/benchmarks/std/queue.mjs <tag> --after research/local-only/m30-<tag>.log
node research/benchmarks/std/report.mjs <tag> --write
```

## grader checks

<!-- gold:start -->
reference solution in a fresh case workspace through the case's own verify (`gold-check.mjs`), plus an untouched workspace that must fail:

- HumanEval+, MBPP+, BigCodeBench-Hard: checked on a sample task each, gold passes, empty fails. LiveCodeBench: hand-written correct solutions for `abc398_a` (42/42) and `3753` (33/33) pass, a wrong one fails.
- Aider polyglot: all 30 exercises, gold passes and empty fails, except rust `decimal`, whose reference solution needs an external crate (`num-bigint`), which aider's "only standard libraries" prompt rules out anyway.
- SWE-bench Verified: `psf__requests-6028`, `astropy__astropy-14096` and `django__django-13012` resolved with the gold patch through the full path (repo copy, mounted container, diff, official harness). the rest are still being checked.
- Terminal-Bench 2 (harbor `-a oracle`): `build-pmars` is broken today (its pinned Debian `dpkg-dev` version is gone, oracle scores 0), so its trials say nothing about harnesses. the other tasks are being checked one at a time.
- found and fixed on the way: dataset clones had CRLF from the global `core.autocrlf` (broke `gradlew` and task scripts), the C++ CMakeLists needs the exercise's own folder name, `docker cp` can't create django's symlinks on Windows (now a `tar -h` stream), swebench 5.x needs a prebuilt-image field and 4.x imports the Unix-only `resource` module (so the harness runs in its own linux container with the docker socket).
<!-- gold:end -->

## results

<!-- results:start -->
| benchmark | harness | pass | n | rate | median time | mean tool calls | infra (excluded) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HumanEval+ | evendeeper | 2 | 2 | 100% | 18 s | 3.0 | 0 |
| HumanEval+ | dsh-app | 2 | 2 | 100% | 7 s | 3.0 | 0 |
| HumanEval+ | claude-code | 2 | 2 | 100% | 11 s | 3.0 | 0 |
| HumanEval+ | codex | 2 | 2 | 100% | 15 s | 6.5 | 0 |
| MBPP+ | evendeeper | 2 | 2 | 100% | 13 s | 3.0 | 0 |
| MBPP+ | dsh-app | 2 | 2 | 100% | 8 s | 4.5 | 0 |
| MBPP+ | claude-code | 2 | 2 | 100% | 9 s | 3.0 | 0 |
| MBPP+ | codex | 2 | 2 | 100% | 11 s | 2.0 | 0 |
| LiveCodeBench v6 (2025-02..04) | evendeeper | 2 | 2 | 100% | 33 s | 6.5 | 0 |
| LiveCodeBench v6 (2025-02..04) | dsh-app | 2 | 2 | 100% | 46 s | 8.5 | 0 |
| LiveCodeBench v6 (2025-02..04) | claude-code | 2 | 2 | 100% | 20 s | 4.5 | 0 |
| LiveCodeBench v6 (2025-02..04) | codex | 2 | 2 | 100% | 19 s | 2.5 | 0 |
| BigCodeBench-Hard (instruct) | evendeeper | 1 | 2 | 50% | 145 s | 13.5 | 0 |
| BigCodeBench-Hard (instruct) | dsh-app | 1 | 2 | 50% | 66 s | 12.5 | 0 |
| BigCodeBench-Hard (instruct) | claude-code | 1 | 2 | 50% | 20 s | 6.5 | 0 |
| BigCodeBench-Hard (instruct) | codex | 1 | 2 | 50% | 28 s | 4.5 | 0 |
| Aider polyglot (1 try) | evendeeper | 1 | 2 | 50% | 256 s | 29.5 | 0 |
| Aider polyglot (1 try) | dsh-app | 0 | 2 | 0% | 66 s | 23.5 | 0 |
| Aider polyglot (1 try) | claude-code | 1 | 2 | 50% | 41 s | 15.0 | 0 |
| Aider polyglot (1 try) | codex | 1 | 2 | 50% | 23 s | 6.5 | 0 |
| Terminal-Bench 2 | evendeeper | 1 | 1 | 100% | 123 s | 22.0 | 1 |
| Terminal-Bench 2 | dsh-app | 1 | 2 | 50% | 154 s | 15.5 | 0 |
| Terminal-Bench 2 | claude-code | 1 | 2 | 50% | 967 s | 43.0 | 0 |
| Terminal-Bench 2 | codex | 0 | 0 | - | - | - | 2 |
| SWE-bench Verified | evendeeper | 2 | 2 | 100% | 560 s | 40.0 | 0 |
| SWE-bench Verified | dsh-app | 1 | 2 | 50% | 621 s | 59.5 | 0 |
| SWE-bench Verified | claude-code | 1 | 1 | 100% | 96 s | 38.0 | 0 |
| SWE-bench Verified | codex | 1 | 1 | 100% | 809 s | 92.0 | 0 |
| SWE-bench Pro (v2) | evendeeper | 1 | 1 | 100% | 1740 s | 141.0 | 1 |
| SWE-bench Pro (v2) | dsh-app | 0 | 1 | 0% | 445 s | 23.0 | 1 |
| SWE-bench Pro (v2) | claude-code | 1 | 1 | 100% | 1800 s | 104.0 | 0 |
| SWE-bench Pro (v2) | codex | 1 | 1 | 100% | 1739 s | 141.0 | 0 |
| all | evendeeper | 12 | 14 | 86% | 80 s | 25.3 | 2 |
| all | dsh-app | 9 | 15 | 60% | 76 s | 18.5 | 1 |
| all | claude-code | 11 | 14 | 79% | 20 s | 20.9 | 0 |
| all | codex | 10 | 12 | 83% | 20 s | 23.1 | 2 |

| benchmark | evendeeper vs | paired tasks | evendeeper wins | losses | ties | sign-test p |
| --- | --- | --- | --- | --- | --- | --- |
| HumanEval+ | dsh-app | 2 | 0 | 0 | 2 | 1.000 |
| HumanEval+ | claude-code | 2 | 0 | 0 | 2 | 1.000 |
| HumanEval+ | codex | 2 | 0 | 0 | 2 | 1.000 |
| MBPP+ | dsh-app | 2 | 0 | 0 | 2 | 1.000 |
| MBPP+ | claude-code | 2 | 0 | 0 | 2 | 1.000 |
| MBPP+ | codex | 2 | 0 | 0 | 2 | 1.000 |
| LiveCodeBench v6 (2025-02..04) | dsh-app | 2 | 0 | 0 | 2 | 1.000 |
| LiveCodeBench v6 (2025-02..04) | claude-code | 2 | 0 | 0 | 2 | 1.000 |
| LiveCodeBench v6 (2025-02..04) | codex | 2 | 0 | 0 | 2 | 1.000 |
| BigCodeBench-Hard (instruct) | dsh-app | 2 | 0 | 0 | 2 | 1.000 |
| BigCodeBench-Hard (instruct) | claude-code | 2 | 0 | 0 | 2 | 1.000 |
| BigCodeBench-Hard (instruct) | codex | 2 | 0 | 0 | 2 | 1.000 |
| Aider polyglot (1 try) | dsh-app | 2 | 1 | 0 | 1 | 1.000 |
| Aider polyglot (1 try) | claude-code | 2 | 0 | 0 | 2 | 1.000 |
| Aider polyglot (1 try) | codex | 2 | 0 | 0 | 2 | 1.000 |
| Terminal-Bench 2 | dsh-app | 1 | 0 | 0 | 1 | 1.000 |
| Terminal-Bench 2 | claude-code | 1 | 1 | 0 | 0 | 1.000 |
| SWE-bench Verified | dsh-app | 2 | 1 | 0 | 1 | 1.000 |
| SWE-bench Verified | claude-code | 1 | 0 | 0 | 1 | 1.000 |
| SWE-bench Verified | codex | 1 | 0 | 0 | 1 | 1.000 |
| SWE-bench Pro (v2) | dsh-app | 1 | 1 | 0 | 0 | 1.000 |
| SWE-bench Pro (v2) | claude-code | 1 | 0 | 0 | 1 | 1.000 |
| SWE-bench Pro (v2) | codex | 1 | 0 | 0 | 1 | 1.000 |
| all | dsh-app | 14 | 3 | 0 | 11 | 0.250 |
| all | claude-code | 13 | 1 | 0 | 12 | 1.000 |
| all | codex | 12 | 0 | 0 | 12 | 1.000 |

contaminated (fetched benchmark sources, or tried before the offline fix; excluded): claude-code std-swev-astropy__astropy-14096, codex std-swev-django__django-13012

tried to fetch benchmark sources offline (blocked, kept): codex std-swev-astropy__astropy-14096, dsh-app std-poly-cpp-complex-numbers, dsh-app std-swev-astropy__astropy-14096, dsh-app std-swev-django__django-13012, evendeeper std-poly-cpp-complex-numbers, evendeeper std-swev-astropy__astropy-14096, evendeeper std-swev-django__django-13012
<!-- results:end -->

## caveats

- small subsets: 20 tasks per benchmark (10 for SWE-bench Pro). one flipped task moves a rate by 5-10 points. read the paired sign tests, not the raw gaps.
- a local model, not hosted ones. Claude Code and Codex normally run on their makers' frontier models; here all four drive the same local qwen4. these numbers say nothing about Claude Code with Claude or Codex with GPT. they measure the harness around one model.
- harness effect vs model effect: the model is held fixed, so differences are the harness (prompt, tools, loop, context handling). they are also specific to this model; a harness tuned for one model's habits can rank differently on another.
- environment adapter: SWE-bench and terminal-bench run on Linux, the harnesses on Windows. SWE repos are mounted, so file tools work normally and only commands go through `docker exec`. terminal-bench tasks live entirely in the container, so every file edit goes through `docker exec` too. that handicaps every harness the same way, but harnesses with good shell habits gain from it, and absolute TB scores are not comparable to the public leaderboard (which runs agents inside the container).
- contamination: LiveCodeBench v6 (Jan-Apr 2025) is the newest release on the hub and likely predates qwen4's training cutoff. HumanEval+/MBPP+ are certainly in training data. treat them as a floor/sanity check.
- not run: KernelBench needs the GPU, which basalt holds for the model (both RTX 5080s at 14-15 of 16 GB); running kernels there would evict or crash the model server. SWE-Lancer Diamond, CrossCodeEval and CodeElo: left out for time (see below).
