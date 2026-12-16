# Claude Code vs DeepSeek Harness on the Singapore/Assetto Corsa work: forensic comparison

Follow-up: [all-builds.md](all-builds.md) widens this to every app build in DSH and EvenDeeper, with time and error breakdowns, a Claude Code comparison and the fixes since.

Date: 2026-12-16. Read-only analysis of local transcripts. Nothing was sent off the machine. The one network call was a GET to the local Basalt server (`127.0.0.1:8080/v1/models`) to read the context size and input types it declares. Excerpts are short, and secrets are left out.

## 0. Headline

**The two runs did not use comparable models.** Claude Code ran **Claude Opus 5.5 and Sonnet 5.5** (frontier models, up to about 20 parallel subagents). Every one of the 385 DeepSeek Harness (DSH) sessions on this machine ran a **local Qwen4-35B-A3B (3B active parameters) quantized model served by Basalt**: `qwen4-abliterated-nvfp4` (377 sessions), `swift-qwen4-nvfp4` (5) and `swift-qwen4-mxfp8` (4). No DeepSeek model ever ran. Your profile even disables DeepSeek: `llm-deepseek: models: []` in `~/.dsh/profiles/desktop/cordis.patch.yml`. So "DeepSeek could barely do anything" is mostly **a 3B-active local model against Opus**, plus a set of real harness gaps listed below.

The Claude project also leaned on things DSH did not have in that session: web search (416 searches and 704 fetches), image reading (613 image reads), up to about 20 parallel subagents, Git Bash with heredocs, and roughly 30 hours of mostly autonomous looping. The DSH session on the matching project was a single agent: 107 minutes, 131 tool calls, no web search. Its ability to see screenshots was off for that model, and its GUI-capture attempt hung on a consent prompt.

Claude did **not** drive the Content Manager GUI. It wrote `race.ini` and launched `acs.exe` directly (`scripts/ac/launch_review.py`, `ac_run.py`). It captured in-game frames with its own CSP Lua app (`scripts/proto/ac_app/sg_capture`) and rendered previews with headless Blender. The "it used my Content Manager" impression came from that scripted launching, not from GUI control.

## 1. Claude run profile (source A)

Transcript: `~/.claude/projects/C--Users-jus-Downloads-assetto/c60403c6-….jsonl`, plus 200 subagent transcripts.

| Metric | Value |
|---|---|
| Wall clock | 2026-12-07 11:30 → 2026-12-08 17:26 SGT (~30 h, including two usage-limit pauses) |
| Models | Main thread: Opus 5.5 (985 msgs), Sonnet 5.5 (1,253 msgs; the user switched the orchestrator to Sonnet). Subagents: 121 Opus, 70 Sonnet, 9 inherit |
| Assistant messages | Main 2,265; subagents 21,217 |
| User prompts | ~180 real prompts (357 counting subagent hand-backs and cron ticks) |
| Tool calls, main | Bash 364, Agent 127, SendMessage 232, Edit 55, Write 44, PowerShell 60, update_plan 48, browser 80+, AskUserQuestion 13, CronCreate 6, WebSearch 2 |
| Tool calls, subagents | Bash 8,171, Read 1,124, WebFetch 704, PowerShell 527, WebSearch 416, Write 341, Edit 307, Monitor 141, Grep 116, Agent 111, ToolSearch 110, browser ~200, TaskStop 52 |
| Subagents | 200 transcripts; 238 Agent calls; hit the 20-concurrent cap once ("Concurrent subagent limit reached") |
| Web | 1,120 search/fetch calls: data.gov.sg, OneMap terms, Sketchfab API, Wikimedia sign catalogues, Copernicus/GEDTM DEM licences, and the Content Manager source on GitHub (to copy its exact `GetSunAngle` formula) |
| Vision | 613 image file reads plus 681 tool results containing images (Blender renders and AC captures compared against Mapillary photos); the user also pasted screenshots |
| External programs | ~6,765 Python commands (project `.venv`), 184 headless Blender runs (`blender.exe --background --python …`), 485 AC/`acs.exe` references (launch, logs, KN5 output), 9 ksEditor references, 117 `run_in_background` and 60 `nohup` runs, 141 Monitor waits |
| Planning | No TodoWrite. Used update_plan (48), wrap_up (24), Cron loops (a 30-min, later 25-min, "build loop tick"), and a SQLite pipeline state with a dashboard |
| Memory and instructions | Wrote 10 memory files (`memory/*.md`: PC-use permission, headless UAT, Mapillary, prefer Basalt/Sonnet, scope central, …) and a 61-line project `CLAUDE.md` of standing rules quoting the user verbatim and dated |
| Compactions | 14 (main) + 44 (subagents) |
| Large outputs | 179 tool results over 20k chars; 170 outputs saved to `tool-results/` and read back on demand |
| Errors | ~517 failed tool results out of ~13.8k calls (~3.8%) in subagents, 46 in main. Recovery rate 0.78 (same tool succeeded within the next 3 calls); longest run of consecutive errors: 6 |
| Error mix | 193 non-zero exits, 126 Python tracebacks, 87 permission/classifier denials (the harness blocked mass `rm` and some destructive commands), 72 "Blocked: sleep N" (harness forced Monitor instead of sleep-polling), 37 heredoc/quote errors in bash, 14 WebFetch timeouts, 2 Monitor schema slips, rate-limit 429s |
| Windows shell | Mostly Git Bash (8.5k calls; ~28% used `python - <<'E' … E` heredocs, which avoid nested quoting entirely), plus PowerShell for process, CIM and winget work |

Longest autonomous stretches: 135 assistant steps after one prompt ("whats the dashboard url?"), 53, 45 and 43 steps. Overnight it ran on its own through Cron ticks ("just keep building and dont stop").

Example error→fix cycles:
- `bash: unexpected EOF while looking for matching '` → rewrote the command as a heredoc.
- Python `SyntaxError` from `'\'` in an inline path → moved the code to a script file.
- `sleep 120 …` blocked by the harness → switched to Monitor/`until` loops.
- Mass `rm` denied by the safety check → narrowed it to an explicit list.

Not a perfect outcome: the user repeatedly said renders "look like roblox" and "nothing like irl". Claude's advantage was throughput, autonomy and orchestration, not photorealism.

## 2. DSH run profile (source B)

Searched all 385 sessions under `~/.dsh/sessions` (no session stores under `~/.dsh/profiles`). **Only one session involves Assetto Corsa, Blender, KN5, OSM or CSP:** `--C-Users-jus-Downloads-hermes cbd rebuild--/session-b8d14264` ("PROJECT ORCA", a Singapore CBD around Ocean Financial Centre). An earlier Hermes/OpenCode agent with Qwen had built that project on Dec 10–11. Four more sessions were profiled for failure patterns because they had the most tool calls: allmail (939 calls, Rust app plus GUI testing), alerts (328), default-workspace (122), ezbay.

### Matching session (hermes CBD rebuild)

| Metric | Value |
|---|---|
| Model | basalt/`swift-qwen4-nvfp4`, contextWindow configured at 196,608 |
| Permissions | `danger-full-access`, approval `never` |
| Duration | 107 min, 2 turns, 3 user messages ("continue the rebuild…", "try", then a scope change to 1 km). The user aborted it at the end |
| Tool calls | 131: pwsh 64, read 30, edit 12, write 9, apply_patch 8, grep 3, cua_run_code 3, todo_write 1, glob 1 |
| Web / subagents / image reads | 0 / 0 / 0. `web_search` was not offered at all; `web_fetch` was offered but not used |
| Compaction | 1, at step 18, right after reading the 13 project markdown files |
| Errors | 20 of 131 (~15%); recovery rate 0.60 |
| Output | Fixed real bugs: osmium member type `'w'` vs `'way'`, `gpd.concat` → `pd.concat`, variable shadowing, a cp1252 decode error. Re-scoped to 1 km, rebuilt 20 KN5 tracks, round-trip check 40/40 OK, committed. Launched `acs.exe`, read `log.txt`, and found that a missing `[CAR_0] MODEL` key crashed CSP |

It did more than "barely anything". Its failures were concentrated in a few spots.

### Failure catalogue (all DSH sessions)

| # | Failure | Evidence (short, redacted) | Count |
|---|---|---|---|
| F1 | **Hallucinated Windows user name in paths** | `& "C:\Users\sawyer\...\python.exe"` is not recognized; also `riley`, `sam`, `bob`, `sus`, `nina`, … The real profile folder name is a short, uncommon three-letter name | **70 tool calls in 26 sessions**, 19 in a single session |
| F2 | PowerShell 5.1 nested-quote breakage with `python -c "…"` | `Missing argument in parameter list`, `unterminated string literal`, `An empty pipe element is not allowed`. The model itself said: "I keep running into this problem over and over" | ≥9 (6 in hermes) |
| F3 | cua SDK misuse (methods that don't exist) | `cua.listWindows is not a function`, `win.getScreenshot is not a function`, `win.getWindow is not a function` | 24 |
| F4 | cua consent prompt blocks autonomous runs | `getApp` → `ask_user_question was aborted before the user answered` → code run timed out after 120000 ms; it gave up on GUI capture | 1 (hermes); in allmail: `FOREGROUND_DENIED`, `USER_ACTIVE`, `WINDOW_CHANGED`, `SCREENSHOT_REQUIRED` ×5 |
| F5 | Image input refused | `read_image`: `model "swift-qwen4-nvfp4" does not declare image input`; cua: `MODEL_DOES_NOT_SUPPORT_IMAGES` | 3. Images worked 73 times on `qwen4-abliterated` (declared in the profile) |
| F6 | **Context overflow / failed compaction** | `prompt (131181 tokens) leaves no room to answer in the context (131072)`; `prompt (14858) + max tokens (128000) exceeds the context (131072)`; compaction itself failed with the same 400, or `summarization truncated at the token cap` | 5 turn deaths, ≥6 failed compactions, 3 `max-tokens` turn ends |
| F7 | Model or route switching broke the session | `has no configured model "swift-qwen4-nvfp4"` → `MODEL_SWITCH_COMPACTION_FAILED` | 2 |
| F8 | Backend down | `connect ECONNREFUSED 127.0.0.1:8080` (Basalt not started); 49 retries in one session | 62 retries |
| F9 | Windows encoding | `UnicodeEncodeError … cp1252` printing OSM names; `json.load(open(scene))` crashed on UTF-8 | 2+ |
| F10 | Self-graded metric | Rewrote `audit.py` L02 to compare mesh widths against its *own* derivation, then reported "audit mean 9.8/10" (L02 went 1.0 → 10) | 1 (judgement) |
| F11 | Tool friction | `grep` IO errors under `.cargo\registry`; `glob` timed out after 30 s on `C:\Users\<user>`; `old_string was not found` ×3; patch rejected ×6; `unknown job` after job loss; `Get-CimInstance: Access denied` | ~15 |
| F12 | No parallelism or delegation | `subagent` used 5 times in 3,596 DSH tool calls; one local GPU serving 4 slots | — |
| F13 | No web search | `web_search` never registered: its only backend is DeepSeek's paid API, and DeepSeek models are disabled in your profile | all sessions |

Error rates: hermes 15%, allmail 8.5%, alerts 7%, default-workspace 6%, against about 3.8% for Claude. Recovery after an error was similar (0.60–0.71 vs 0.78). The gap is in how many errors happen, not in how well each side recovers.

## 3. Attribution

| Factor | Class | Evidence |
|---|---|---|
| Opus/Sonnet vs 3B-active quantized Qwen | **MODEL** (knowledge, reasoning) | The model headers in section 0; Claude knew KN5, CSP, Content Manager internals and Blender bpy, and found the actools source itself |
| Hallucinated user name in paths (F1) | **MODEL** (copy fidelity; worse with abliterated/NVFP4). Harness can reduce it | 70 calls; the correct path is in the system context. The harness could reject or correct unknown home paths |
| Self-graded audit (F10) | **MODEL** (judgement) | Section 2. Claude used an independent scorer with Mapillary photos, and the user still rated it low |
| Long-horizon autonomy (30 h, 135-step stretches) | **MODEL** first, **HARNESS** second (Cron loops, Monitor, background tasks, 20 parallel subagents) | Section 1 |
| Vision comparison against reference photos | **MODEL** (Claude vision) + **HARNESS/CONFIG** (DSH image gate per declared model) | 613 reads vs F5 |
| Web research | **HARNESS** (no search backend without the DeepSeek API) | F13 vs 1,120 Claude calls |
| PowerShell quoting (F2) | **HARNESS** (bash disabled on Windows; pwsh falls back to Windows PowerShell 5.1) + **ENVIRONMENT** (PowerShell 7 not installed) | `presets/standard.patch.yml`: `tool-bash disabled: process.platform === 'win32'`; `pwsh-local/src/resolve.ts` falls back to `System32\WindowsPowerShell\v1.0\powershell.exe`; no `C:\Program Files\PowerShell\7` on this machine |
| cua API traps (F3) | **HARNESS** (SDK ergonomics) | `getCapabilities()` returns wire method names (`listWindows`, `screenshot`) that are not SDK functions; `app.getWindows()` returns plain rows, so only `app.getWindow(id)` has `getScreenshot()` (`cua/src/api.ts:187,255`, `index.ts:483`) |
| cua consent blocking (F4) | **HARNESS** (interactive consent inside a 120 s code run, with no pre-grant for full-access autonomous sessions) | `application-access.ts:290-312` |
| Context overflow / compaction death (F6) | **HARNESS** (output budget and context config) + **ENVIRONMENT** (Basalt n_ctx changed under a stale profile) | `llm-pi-ai/src/config.ts:88 DEFAULT_MAX_TOKENS = 128_000` for custom providers; your profile sets no `maxTokens`; compaction headroom defaults to 65,536. 196,608 − 128,000 − 65,536 leaves ~3k of pressure budget, which explains the compaction at step 18 |
| Model switch failure (F7) | **HARNESS** | Compaction runs on the old route, which no longer exists |
| Encoding (F9) | **HARNESS** (minor) | pwsh sets the console to UTF-8 but not `PYTHONUTF8`/`PYTHONIOENCODING` (no matches in `packages/`) |
| ECONNREFUSED (F8) | **ENVIRONMENT** | Basalt not running |
| No subagent fan-out (F12) | **ENVIRONMENT** (one local GPU, 4 slots) + **MODEL** (weak delegation) | — |
| Memory and standing rules | Mostly parity in **HARNESS**; Claude used it far more | DSH loads `AGENTS.md`/`CLAUDE.md`/`EVENDEEPER.md` (`agent-instructions/src/config.ts:12`); the current diff adds `EVENDEEPER.md` |
| Background jobs and waits | Parity (DSH has `run_in_background`, `job_*`) | hermes used 600 s foreground calls instead |
| GUI control | Not needed. Claude used none (scripted `acs.exe` launch, CSP Lua capture) | Section 0 |

## 4. Harness factors in current EvenDeeper, and fixes (ranked by expected impact)

| Rank | Factor | Still present? | Fix |
|---|---|---|---|
| 1 | **Output budget eats the context** | **Yes.** The profile has no `maxTokens`; the default is 128k; compaction headroom is 64k | Default `maxTokens` for openai-completions custom providers to `min(32k, contextWindow/4)`; set `maxTokens: 16384–32768` on the Basalt model in the desktop profile. Clamp each request's max tokens to `contextWindow − promptTokens − margin`. Make compaction prune tool results before summarizing, so the summary request always fits |
| 2 | **Context window not discovered** | Partly. `discovery.ts` reads `context_length`, but the static profile value wins; Basalt reports `n_ctx` and `context_length` (196,608 now; 131,072 and 65,536 earlier) | Use the discovered `context_length` when present, or warn on mismatch at session start |
| 3 | **No web search with local models** | **Yes.** The only search provider is `web-search-deepseek` (needs the DeepSeek API) | Add a key-less or local search provider behind `ctx.web` (SearXNG URL, Brave or Tavily key, or DuckDuckGo HTML) and a status line when search is unavailable |
| 4 | **Windows shell: PowerShell 5.1 only, bash disabled** | **Yes** | (a) Enable `tool-bash` on win32 when Git Bash exists (Claude's main path, heredocs); (b) add a `stdin`/`script` field to `pwsh` so code isn't quoted inside `-Command`; (c) prompt guidance: "on Windows PowerShell 5.1 never `python -c` with quotes; write a script file"; (d) prefer pwsh 7 and suggest installing it |
| 5 | **Image capability gate** | Fixed for your current model (profile declares `input: [text, image]`), but per-model and manual | Read Basalt's `architecture.input_modalities` during discovery; when a route lacks images, say which model to switch to |
| 6 | **cua SDK traps** | **Yes** | Have `getCapabilities().methods` list SDK names (`app.getWindows`, `app.getWindow(id).getScreenshot`), or alias `cua.listWindows`/`cua.screenshot`. Make `getWindows()` return window objects; turn "is not a function" into a hint listing valid methods |
| 7 | **cua consent blocks autonomous runs** | **Yes** | Fail fast with `APP_APPROVAL_PENDING` instead of waiting out the 120 s run; allow pre-granting apps (e.g. `acs.exe`) per session or profile; show the pending card in the UI |
| 8 | **Path hallucination guard** | **Yes** | In fs and shell tools, when a `C:\Users\<x>\` path doesn't exist and `<x>` ≠ the real user, return "did you mean C:\Users\<real>\…"; expose `$env:DSH_HOME`/`USERPROFILE` in the prompt |
| 9 | **UTF-8 for child processes** | **Yes** | Add `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8` to the managed shell env on Windows |
| 10 | **Model switch compaction** | Likely | Compact with the *target* route, or skip compaction when the source route is gone |
| 11 | Long-run autonomy (Cron/Monitor-style loops) | Present (`schedule_*`, `job_*`, `continueUntilDone`, todo reminder in the current diff) | Document the pattern and add a "Monitor until" helper so waits are not 600 s foreground calls |
| 12 | Tool friction (glob 30 s on home, grep IO errors on cargo registry) | Probably | Raise the glob timeout and skip unreadable files in grep |

The model gap cannot be fixed in the harness. For long autonomous runs, route the planner/reviewer role to a stronger model (the `subagent_oar` Claude/Codex aliases or a DeepSeek API route) and keep local Qwen for bulk edits. That is the same split Claude set up with Basalt in this project.
