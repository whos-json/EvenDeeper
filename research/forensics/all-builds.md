# Every app build in DeepSeek Harness and EvenDeeper: where the time and the errors went

Date: 2026-12-16. Read-only analysis of local session logs. Nothing left the machine. The only network traffic was one local headless EvenDeeper run against the local model server. Numbers are aggregates and examples are paraphrased; raw dumps stayed in a scratch folder outside the repo. This widens [claude-vs-dsh.md](claude-vs-dsh.md), which covered only the Assetto Corsa rebuild.

## Headline

1. **Fewer than half of the turns in real DSH sessions ended normally.** There were 69 turns across the 13 sessions that had real work: 30 completed, 28 ended in an error, 8 were aborted by the user, and 3 hit the output cap. 22 of the 28 error endings were the model server or its configuration, not the agent: the server not running (9), the server's RAM or VRAM guard and internal faults (9), and a missing model or API key in the profile (4). 6 were the harness's own context handling: 5 context overflows and 1 failed model switch. Much of the "it kept erroring" feeling came from the stack around the model, not from the code it wrote.
2. **Time went into the model's thinking, not into tools.** Over about 4.5 hours of compute in the main sessions, 70% was model time, 26% tool time and 4% compaction. Within the model time, 124 minutes were generation and 65 minutes waiting for the first token. About 58% of the 1.07M output tokens were reasoning, because the server's chat template was set to its highest thinking level. Of the 65 minutes of first-token wait, 45 came from 111 steps (8% of steps) where more than half of a 30k+ token prompt had to be read again: 18 minutes while a subagent shared the single local server, 6 right after compaction, and the rest from slot churn on a server shared with other jobs.
3. **The tool error rate is about twice Claude Code's, including on the same apps.** DSH user sessions: 131 failed tool calls out of 1,614 (8.1%). Claude Code on this machine: 2,246 out of 60,927 (3.7%). On the two projects both harnesses worked on, the GPU-monitor desktop app ran at 6.3% in DSH against 2.2% in Claude Code, with "continue / still broken"-style follow-ups at 16% of prompts against 9%.
4. **The biggest error buckets are GUI automation, Windows PowerShell 5.1, and the model making up APIs and paths.** GUI automation (cua) accounted for 21% of the failed calls in real sessions. PowerShell 5.1 turned successful native commands into "errors" (a cargo build that finished, reported as exit 1) and broke inline `python -c` quoting. The model invented crate methods, SDK functions and other users' home folders. Most of the harness-side causes from the first report have since been fixed in EvenDeeper (Git Bash tool, UTF-8 preamble, home-path hint, cua SDK names, 32k output budget). Two more are fixed here (F4, F5).
5. **The benchmark sessions show one remaining harness trap that real sessions never hit.** In the workspace-write sandbox, `node --test` fails with `spawn EPERM` because the sandbox cannot create child stdio pipes. This showed up in 135 of 370 bench sessions (270 results), and the model burned steps working around it. Real sessions all ran with full access, so the user never saw it.

## 1. Inventory

Sources: 388 session logs under `~/.dsh/sessions` (zstd frames appended to one `session.v4.jsonl.zstd` per session; each frame has to be decoded separately). They split into:

| Group | Sessions | What they are |
|---|---|---|
| Real user work | 13 (5 projects; 5 of the sessions are subagent children) | The DSH desktop app, 2026-12-13 to 12-15 |
| EvenDeeper smoke checks | 2 + 5 scratch | One-line pings, no build work |
| EvenDeeper benchmark runs | 370 | Headless bench tasks under workspace-write, today 08:38–09:23 local, median 6 s each |
| Empty | 1 | No turns |

No other DSH home or session store has sessions. `%APPDATA%\@deepseek-ai\dsh-desktop` holds only Electron state. OpenCode and Hermes stores also exist on this machine; they are other harnesses and are out of scope here.

Real user sessions by kind of task (a CSV with every session is in the scratch folder):

| Project (kind) | Turns | Prompts | Tool calls | Failed calls | Compactions | Turn endings that were not "completed" | Follow-up complaints |
|---|---|---|---|---|---|---|---|
| Rust rebuild of an open-source mail client (desktop app build), plus 2 subagents | 14 | 18 | 973 | 82 (8.4%) | 12 | 5 errors (all RAM guard, one of them in a subagent) | 5–6: laggy, looks bad, adding an account loads nothing, can't remove an account |
| GPU/system monitor desktop app: layout, UX audit, performance, README screenshots, plus 3 subagents | 22 | 19 | 364 | 23 (6.3%) | 7 | 3 context overflows, 3 output-cap stops, 4 aborts, 1 transport, 1 unknown model | 3 ("continue", "try", "fix app") |
| Assetto Corsa track rebuild (3D / game mod) | 2 | 3 | 131 | 18 (14%) | 1 | 1 transport (server down), 1 abort | 0, but aborted at the end |
| Local model server tuning: config, launch scripts, benchmarks (ops) | 26 | 30 | 122 | 7 (5.7%) | 6 | 17 errors (transport 7, server 4, context 2, missing API key 2, unknown model, model-switch failure), 2 aborts | 1 |
| Git pull and sync of an existing repo (chore) | 3 | 3 | 23 | 1 | 0 | 1 abort | 1 |
| **Total** | **69** | **75** | **1,614** | **131 (8.1%)** | **26** | **39 of 69** | **~10% of prompts** |

Tool mix in real sessions: pwsh 614, read 223, edit 182, cua_run_code 181, grep 128, apply_patch 80, read_image 58, write 46, web_fetch 39. All 13 ran a local Qwen4-35B-A3B (3B active) quantized model on the local server (`swift-qwen4-nvfp4`, `swift-qwen4-mxfp8` or `qwen4-abliterated-nvfp4`), and nearly all ran with `danger-full-access` and approval `never`. Only one approval prompt appeared in the whole set (16 s).

Bench sessions: 1,979 tool calls, 284 failed (14%), and 9 of 370 turns ended on the server's RAM guard. The rest completed.

## 2. Where the time went

Step-level wall-clock for the main session of each project. Model time runs from the request to the final message; tool time runs from the final message to the end of the step. Subagent time overlaps the parent and is left out.

| Project | Model (first token + generation) | Tools | Compaction | Output tokens (reasoning share) | Median gen speed |
|---|---|---|---|---|---|
| Mail client (Rust) | 49 min (11 + 39) | 39 min | 5 min | 569k (~55%) | 230 tok/s |
| GPU monitor app | 68 min (27 + 42) | 12 min | 4.5 min | 177k (~59%) | 79 tok/s |
| Server tuning (ops) | 47 min (17 + 30) | 4 min | 1.6 min | 178k (~73%) | 119 tok/s |
| Assetto Corsa | 19 min (9 + 10) | 13 min | 0.4 min | 65k (~49%) | 110 tok/s |
| Git sync | 5 min (2 + 3) | 1.4 min | 0 | 12k | 59 tok/s |
| **Total** | **189 min (65 + 124)** | **69 min** | **11 min** | **1.07M (~58%)** | |

What dominated:

- **Thinking volume.** Reasoning made up more than half the output, and the session that set the server's default chat template to the top thinking level ran at about 73%. On a 3B-active model this buys little and costs most of the wall clock. (Model and configuration. T3 in the tuning log covers sampling and thinking settings.)
- **Re-reading the prompt.** On 111 steps, more than half of a 30k+ token prompt was read again, costing 45 of the 65 minutes of first-token wait. In the GPU-monitor session, cache hits stayed stuck at the first ~14k tokens for 30 straight steps while a subagent ran on the same server, with 13–100 s per step, and recovered as soon as the subagent finished. A single local GPU with 4 slots can't keep the parent's prefix cached while a child runs. (Harness plus environment.)
- **Slow GUI loops.** In the mail-client session, 181 cua calls and repeated build-launch-screenshot cycles made up most of the 39 tool minutes. Its single longest wait was a 152 s `wait_agent`.
- **Not much else.** Dev servers that never exit did not show up: no call over 5 minutes in real sessions, and no blocked foreground server. npm installs did not show up either (the builds were Rust and Python). Retry delay was 0.5 minutes in total. Outages didn't cost waiting time; they killed turns outright (section 1), and the user then lost time noticing and re-prompting. One session logged 62 connection-refused retries before giving up.
- **Compaction.** 26 compactions, 11 minutes. The cost is less the time than what is lost: 5 turns died on context overflow before compaction could run, and one died when a model switch tried to compact on a route that no longer existed.

## 3. Error taxonomy (real sessions, 131 failed calls + turn-level failures)

Counts are after reading the failures, not just regex buckets. Some calls fit two rows; each is counted once under its main cause.

| # | Category | Count | Attribution |
|---|---|---|---|
| 1 | Model server and profile failures that ended the turn (server down, RAM/VRAM guard, internal fault, unknown model, missing key) | 22 of 69 turns | Environment; harness for RAM (fixed, F4) |
| 2 | GUI automation (cua): user active or no foreground (6), screenshot required (5), window changed (4), non-existent SDK functions (5), coordinates outside the window (3), images refused by the model (2), 120 s timeout (2) | 28 calls | Harness (SDK, consent) + model |
| 3 | PowerShell 5.1 friction: native stderr wrapped as error records, so a successful `cargo check 2>&1` reports exit 1; parameter typos; null pipeline values | ~30 show the 5.1 wrapping; ~14 are false failures | Harness/environment (5.1 only); fixed by the Git Bash tool |
| 4 | Compile errors from invented crate APIs (egui methods that don't exist in the pinned version) | 14 | Model |
| 5 | Invented home folder (`C:\Users\<other name>\…`) | 14 (10 in one session); 44 more in bench | Model; the harness hint covers read/edit only |
| 6 | Runtime exceptions in the model's own scripts (Python tracebacks, osmium and pandas misuse) | ~20 | Model |
| 7 | Patch and edit mismatches: target text not found, file not read first, missing patch header | 9 (bench: 9, of which 7 missing `*** Begin Patch`) | Model; harness leniency (fixed, F5) |
| 8 | Context overflow and output cap | 5 overflows + 3 cap stops | Harness (fixed: 32k output default) + stale window in the profile |
| 9 | Shell quoting (`python -c "…"` inside `-Command`) | 6 | Harness (fixed by Git Bash and heredocs) + model |
| 10 | Search tool friction: grep IO errors in the cargo registry, glob/grep 30 s timeouts on the whole home folder | 7 (bench: 4 timeouts) | Harness (partly fixed) + model (searching too broadly) |
| — | Smaller: image attachments not found (2), job lost after restart (2), cp1252 encoding (2), Access denied on CIM (1) | 7 | Mixed |
| — | Bugs the user reported after "done" | ~6 (mail client) | Model, plus no end-to-end check of the main flow |

Paraphrased examples, two per category:

1. The Assetto Corsa session's first turn died with connection refused because the server wasn't up yet (session-b8d14264). The mail-client session lost a turn to the RAM guard, and the user had to type "retry" (session-be9e714e).
2. The model called `cua.listWindows()`, which isn't an SDK function, then timed out waiting for app consent (session-b8d14264). In the mail client, a paste was refused because the user was typing, and a click was refused because the window had moved (subagent d54ed2f4, session-be9e714e).
3. `cargo check 2>&1 | Select-Object` printed "Finished" but came back as exit 1 with "At line:1 char:227" wrapping, so the model treated a good build as broken (session-be9e714e). A path probe found cargo but still exited 1 because one probe in the list failed (same session).
4. The model called `ScrollArea::id_source` and `CentralPanel::show_inside`, which don't exist in the pinned egui version, and fixed them one compile at a time (session-be9e714e).
5. The model ran Python from `C:\Users\<invented name>\...\python.exe` 10 times in one session (session-da22d18e). In bench, it read `C:\Users\<invented name>\projects\webapp\config.js` for a workspace that lives elsewhere.
6. Osmium member type `'w'` against `'way'`, and `gpd.concat` used for `pd.concat` (session-b8d14264).
7. The patch target text didn't match after an earlier edit (session-be9e714e, 5 times). In bench, a patch started at `*** Update File:` and was refused outright.
8. "prompt (131181 tokens) leaves no room to answer" in the server-tuning and GPU-monitor sessions (session-148d10ca, session-da22d18e).
9. A multi-line `python -c` inside a PowerShell `-Command` hit "Missing argument in parameter list" (session-b8d14264, 5 times).
10. grep over `.cargo\registry` returned IO errors, and a glob over the home folder timed out after 30 s (session-be9e714e, bench).

## 4. Against Claude Code

51 main Claude Code transcripts with tool use and 783 subagent transcripts across 13 projects (this project's own conversations are left out). The models were Opus, Sonnet and Haiku 5.5, and one project used Fable.

| Metric | DSH real sessions | Claude Code (all) | Same app: GPU monitor (DSH / Claude) | Same repo: ezbay (DSH / Claude) |
|---|---|---|---|---|
| Failed tool calls | 8.1% | 3.7% | 6.3% / 2.2% | 4.3% / 3.7% |
| Follow-ups like "continue", "still broken", "doesn't work" | ~10% of prompts | 4.1% | 16% / 9% | 1 of 3 / 6.5% |
| User interrupts or aborts | 8 of 69 turns | 17 in 1,455 prompts | 4 / 1 | 1 / 0 |
| Typical time per prompt | 2–8 min per turn (16 min for the mod) | median 40–55 s per turn on most projects | ~4.7 min / 39 s | ~2.7 min / 52 s |
| Turns ended by infrastructure | 22 of 69 | rare (a few 429s and usage-limit pauses) | | |

"Time to first working result" can't be read cleanly from either log, because neither records when the user saw it work. Time per turn is the closest proxy, and Claude also fanned work out to parallel subagents, which shortens wall clock further.

How Claude Code avoided the same classes:

- **Shell:** mostly Git Bash with heredocs, so no 5.1 stderr wrapping and almost no `-c` quoting. It still had 247 quoting errors in 60k calls, about 0.4%.
- **Edits:** plain old/new-string edits with read-before-edit (67 refusals, all recovered), and no patch envelope to get wrong.
- **Paths:** it rarely invented a home folder, which comes down to model copy fidelity.
- **Long jobs:** `run_in_background`, Monitor, and a harness block on `sleep N` polling.
- **Infrastructure:** a hosted API, so no local RAM or VRAM guard and no "server not started".
- **GUI:** it barely used desktop automation. It drove apps through scripts and a headless browser, which avoids the cua failure class entirely.

Separating the causes. The model gap (3B-active quantized Qwen against frontier models) explains the invented APIs and paths, the script exceptions, the weak end-to-end checks behind "done", the heavy thinking, and the self-graded audit noted in the first report. The harness and environment explain the turn deaths, the PowerShell 5.1 false failures, the patch-envelope refusals, cache loss from subagents sharing one GPU, the cua SDK and consent traps, and the context overflows. By count, roughly half of the failed calls and nearly all the dead turns sit on the harness and environment side.

## 5. Cause → EvenDeeper status

Checked against the current code.

| Cause | Status | Mechanism |
|---|---|---|
| PowerShell 5.1 stderr wrapping and `-c` quoting | **Fixed (mostly)** | Git Bash `bash` tool enabled on Windows (`git-bash-tool` row in `packages/bundle/sdk-preset/presets/standard.patch.yml`); pwsh 5.1 stays for Windows-only work |
| 5.1 redirects writing UTF-16 | **Fixed** | F1 `ENCODING_PREAMBLE` Out-File shim in pwsh-local |
| cp1252 encoding in Python children | **Fixed** | `PYTHONUTF8` set in pwsh-local and bash-local |
| Output budget eating the context (overflow, output-cap stops) | **Partly fixed** | `DEFAULT_MAX_TOKENS = 32_000` in llm-pi-ai (was 128k); discovery reads `context_length`. A stale static window in the profile can still overflow |
| Server RAM guard killing turns | **Fixed (F4)** | "RAM low … request stopped" → `SERVER`, so normal and 30-minute outage retry apply. I1 handles the server side and the bench runner |
| Server down (connection refused) | **Fixed earlier** | `TRANSPORT` with outage retry (30-minute budget) |
| Missing patch header | **Fixed (F5)** | fs-patch adds the missing `*** Begin Patch` when `*** End Patch` is present |
| Invented home folder | **Partly fixed** | `homePathHint` on read/edit not-found errors (tool-fs). Not in grep/glob (tool-fs-search) or shell output, which is where 11 of the 14 real cases were |
| cua SDK traps | **Fixed** | `SDK_NAMES` aliases and hints in `cua/src/api.ts` |
| cua consent blocking autonomous runs | **Partly fixed** | Pending-approval handling in `application-access.ts`. USER_ACTIVE and window-changed errors remain by design |
| Image input refused | **Fixed for the current model** | Profile declares image input |
| Stopping early with work left | **Fixed** | Todo continuation (`continueUntilDone`) and the stop gate in tool-todo |
| Read-before-edit | **Already present** | `FS_NOT_OBSERVED` in tool-fs |
| Model switch compacting on a dead route | **Not fixed** | `MODEL_SWITCH_COMPACTION_FAILED` still raised in compaction-basic |
| Subagents evicting the parent's prefix cache on one local GPU | **Not fixed** | No awareness of a single shared local server |
| grep IO errors on unreadable files | **Partly fixed** | search-core reports partial results as `incomplete` rather than failing |
| `node --test` EPERM under workspace-write | **Not fixed (documented)** | Pipe creation blocked by the restricted token; the pwsh prompt says to run test files directly, and the model ignores it about a third of the time |
| Attachments not found by `read_image`, lost jobs after restart | **Not investigated** | 2 cases each |

## 6. Still open (proposals)

1. **Home-path hint for search and shell.** Move `homePathHint` into a shared package (or tool-permission-rules' post-execute listener, which already maps shell and path tools) and append it to grep/glob not-found results and to shell output containing "not recognized" or "cannot find path" for another user's home folder. That covers 11 of the 14 real cases. It needs cross-package plumbing, and tool-fs-search is being edited by another change right now.
2. **Single-GPU subagent policy.** When every route points at one local server, either run subagents one at a time with the parent idle, or warn before fanning out. Measured cost: 18 minutes of re-prefill in the real sessions, and 3 subagents in one session ran at 51–57 tok/s against 79–230 for single runs.
3. **Spawn EPERM hint.** When a sandboxed shell result contains `spawn EPERM`, append the existing guidance (run `node file.test.js`, or escalate once) to the result itself, since the model doesn't act on it from the system prompt. This also makes the bench fairer, since it hit 36% of bench sessions.
4. **Thinking budget per role.** Default the local model to medium thinking for tool-heavy steps and keep high only for planning. 58% reasoning output means about 70 minutes of the 124 generation minutes. Needs an A/B (T3).
5. **Prune and compaction without cache breaks.** Pruning rewrites old tool results in place, so the cache misses from that point on. Batch prunes so they land together with compaction instead of one by one.
6. **Model switch.** Compact on the target route, or skip compaction when the source route is gone.
7. **End-to-end check of the main flow before "done" for GUI apps.** The mail client shipped without a working add-account flow. The T1 requirements re-check covers specs, but not "run the main user flow once".

## Method notes

- The session format is zstd frames appended to one file. Node's `zstdDecompressSync` stops after the first frame, so each frame was decoded on its own.
- A tool result can be logged twice (re-surfaced after a prune). Only the first one was counted; counting both inflates tool time about 10×.
- Shell failures count as errors when the result is flagged or ends with a non-zero exit code. Claude Code errors are its `is_error` results, and Bash exits are flagged the same way.
- "Follow-up complaint" uses the same regex on both sides (continue, keep going, still broken, doesn't work, not working, try again, and similar).
