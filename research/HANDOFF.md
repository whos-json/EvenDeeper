# Claude Code handoff

Reviewed the history through e878327d and inventoried the checkout on dev. The latest commits add Claude settings and hooks, CLI compatibility, tool aliases, permission prompts, subagent and retry behavior, and the streaming file diff. The working tree includes a separate browser and Web e2e repair plus generated docs. Preserve those edits.

## Benchmarks recovered from disk

| Condition | Hard and complex | Frontier | Blender, UI and breadth |
| --- | ---: | ---: | ---: |
| EvenDeeper default | 42/52 | 3/6 rerun | 4/28 original |
| Requirements re-check | 34/52 | 0/6 original | |
| Original DSH | 13/26 | 1/6 original | 9/28 original |
| Claude Code CLI | | 2/6 original | 3/28 original |
| Paper switches | 16/26 | | |
| Claude mode | 10/26 | | |

The original matrix contains model server RAM refusals. These are historical pass counts over scheduled trials. They should not be treated as a ranking. The upstream frontier rerun stopped with five infrastructure retry notices and zero scored cases. OpenCode stopped at 15 passes and four failures with six infrastructure retry notices. Preserve the partial logs. A retry notice counts an attempt, so several can belong to one case.

The runner waits for 7 GB of free RAM by default. At handoff the host had about 6.2 GiB free. No matrix workers were found. Resume with one worker once the existing guard permits it. Use a new output file and run a benign smoke before a full suite. Keep partial runs and compare only matched cases with valid results on both sides.

## Pending work

- Resume interrupted matrix conditions and competitor smoke tests, then compute paired outcomes with infrastructure failures excluded.
- Finish Web e2e repair and rerun the isolated desktop packaging smoke after the client build passes.
- Check remaining config parity against the implementation and audit, including permission modes, settings environment precedence and legacy MCP transport.
- Verify the remaining parity fixes with focused tests. Use the current configuration and tool audits as the source of acceptance cases.

Sources are the [bench runner](uat/README.md), [matrix records](evidence/matrix/), [config audit](parity/config.md), [tool audit](parity/tools.md), [loop audit](parity/loop.md), and [UI audit](parity/ui.md).

The latest Web replay passed all six queue tests. The combined queue and live-interactions run passed 15, skipped one and failed the canonical persistence comparison. The canonical replay subsequently passed with an updated fixture. Packed-worker boot passed twice after narrowing browser-only plugins and fixing DNS imports. The installer preparation, locale and runtime verification passed 34 with two skips after correcting the product-name assertions. The isolated uninstall fixture passed all 160 live checks across eight locales after switching to direct process creation, a short temporary path and native Save dialog handling. The shipped application still needs its own installer verification. See research/local-only/windows-uninstall-repaired.log. The resumed workspace checks passed bugfix, rename, question-no-edit, scope-discipline and multi-step-plan on Basalt with one worker.

The portable host smoke reached readiness and shut down cleanly using a workspace-local temporary profile. A first attempt in the system temp directory failed to create an atomic settings file with EPERM. The launcher preflight also passed when invoked from outside the repository. A minimal Electron version probe failed under Downloads and passed under Local AppData. The new shortcut and start.bat each opened a responsive EvenDeeper window with the launcher under Local AppData.

Theme checks passed 186 focused tests and a headless computed-color check for light, dark, higher contrast and forced colors. Sidebar keyboard-focus changes passed 60 focused tests. These checks cover the shared styles and sidebar behavior.

## December 17 paired rerun

The upstream checkout at 3a529451 and the working tree at e878327d both passed a fresh bugfix smoke using Node 24.19.0 and qwen4-abliterated-nvfp4. Upstream took 24 seconds and EvenDeeper took 22 seconds. Each used ten tools. A single run cannot establish a speed difference.

The frontier rerun alternates upstream and EvenDeeper on each of six cases with workspace access, one worker, a 7 GiB minimum free RAM check and Claude user config disabled. Earlier full-access runs are a separate condition. The local queue log is research/local-only/paired-1217.log. Each completed case has a separate JSON report alongside it. The upstream smoke is dsh-smoke-1217.json. Keep raw transcripts private.

Both SQL solutions failed the strict verifier. Upstream passed 114 of 143 assertions in 402 seconds with 28 tool calls. EvenDeeper passed 142 in 767 seconds with 100 calls. It reported a missing column when the query omitted FROM and the verifier expected a syntax error. Basalt logged output caps of 128,000 and 32,000 tokens respectively during these runs. They measure default behavior with different generation budgets.

For the next independent verification experiment, test whether checking error categories and empty inputs alongside ordinary examples improves correctness per tool call. Keep the active comparison unchanged.

Both regex solutions failed the strict verifier. Upstream passed 396 of 402 assertions in 1,001 seconds with 54 tool calls. EvenDeeper passed 344 in 1,269 seconds with 98 calls. It missed zero-length matches, including the empty match at the start of "baaa" for /a*/. The SQL and regex outcomes favor different implementations on partial credit.

EvenDeeper passed all 100 interpreter assertions in 883 seconds with 134 calls. Upstream passed 99 of 100 interpreter assertions in 634 seconds with 38 tool calls. Its diagnostic for an unfinished block failed the strict verifier. The dashboard now preserves the last trial header when the runner logs a RAM wait.

Across the first three pairs, EvenDeeper made 332 calls versus 120 upstream. Read, glob and grep accounted for 156 versus 57, or 99 of the 212 additional calls. These counts come from the tools arrays in the six single-case reports, checked against toolCalls after excluding infrastructure failures. The reports contain tool names without arguments, so they cannot establish repeated reads of unchanged files. Capture file identifiers and version changes in a separate instrumented run before deciding whether to suppress any reads.

### Terminal status audit

All three EvenDeeper reports recorded exit 1 and a blocked final reason. The three upstream reports recorded exit 0 and completed. The interpreter passed the hidden verifier despite the blocked exit. The EvenDeeper logs mention Windows sandbox permission diagnostics in all three tasks. This explains why successful file verification can coexist with a blocked status. It does not establish the cause of every failed assertion. Compare tool results from the preserved JSONL streams before attributing extra calls to redundant exploration. The report now counts clean completions and verifier passes separately. Keep the original access policy for the remaining trials.

The diff trial timed out upstream after 3,000 seconds and 149 calls with 0/41. EvenDeeper exited blocked after 547 seconds and 37 calls with 4/41. Upstream then passed the async case with 46/46 in 235 seconds and 28 calls.

The first four matched pairs all contain explicit Windows workspace grant failures on both sides. Counting error tool results containing the exact text `windows-acl workspace grant failed:` in the local JSONL streams gives 5, 8, 5 and 9 upstream versus 10, 9, 9 and 3 for EvenDeeper in SQL, regex, interpreter and diff order. This counts failed calls, not independent host failures. The dashboard separates passing files from clean agent completion. Before a future independent run, check that a harmless workspace command succeeds under the same sandbox on both builds.

EvenDeeper also passed 46/46 async assertions, in 222 seconds with 56 calls. Its final reason was blocked with exit 1. Upstream completed with exit 0. The headless dashboard check verified the two distinct outcomes.

### December 17 paired run complete

All 12 trials finished with a verifier result. The multi-library task passed 40/40 for EvenDeeper in 155 seconds and 60 calls with a completed exit. Upstream passed 24/40 in 176 seconds and 46 calls. Across six tasks EvenDeeper passed three verifiers, used 485 tools and recorded five blocked exits. Upstream passed one verifier, used 343 tools and timed out once. Each harness achieved one verified completion with exit zero. This is a comparison of defaults on Basalt, without a Claude Code condition.

All 12 raw streams contained Windows workspace grant failures. The last two pairs added 12 and 3 such failures for EvenDeeper and 5 and 6 upstream, giving totals of 46 and 38 respectively. No trial was excluded as a model-server refusal. Preserve these results separately from any rerun on a host with functioning workspace grants. The dashboard and report distinguish verifier outcomes from successful agent completion.
