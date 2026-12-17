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

one attempt per task (pass@1). no retries with test feedback: aider's polyglot leaderboard reports a second try after showing failing tests; this is the first-try number (`pass_rate_1`).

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
(pending)
<!-- results:end -->

## caveats

- small subsets: 20 tasks per benchmark (10 for SWE-bench Pro). one flipped task moves a rate by 5-10 points. read the paired sign tests, not the raw gaps.
- a local model, not hosted ones. Claude Code and Codex normally run on their makers' frontier models; here all four drive the same local qwen4. these numbers say nothing about Claude Code with Claude or Codex with GPT. they measure the harness around one model.
- harness effect vs model effect: the model is held fixed, so differences are the harness (prompt, tools, loop, context handling). they are also specific to this model; a harness tuned for one model's habits can rank differently on another.
- environment adapter: SWE-bench and terminal-bench run on Linux, the harnesses on Windows. SWE repos are mounted, so file tools work normally and only commands go through `docker exec`. terminal-bench tasks live entirely in the container, so every file edit goes through `docker exec` too. that handicaps every harness the same way, but harnesses with good shell habits gain from it, and absolute TB scores are not comparable to the public leaderboard (which runs agents inside the container).
- contamination: LiveCodeBench v6 (Jan-Apr 2025) is the newest release on the hub and likely predates qwen4's training cutoff. HumanEval+/MBPP+ are certainly in training data. treat them as a floor/sanity check.
- not run: KernelBench needs the GPU, which basalt holds for the model (both RTX 5080s at 14-15 of 16 GB); running kernels there would evict or crash the model server. SWE-Lancer Diamond, CrossCodeEval and CodeElo: left out for time (see below).
