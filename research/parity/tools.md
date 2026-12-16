# tool surface parity: Claude Code vs EvenDeeper

audit date 2026-12-16. read-only: no product code was changed and no models were run. this compares every Claude Code tool with the nearest EvenDeeper tool, as shipped in the Claude preset ([claude.patch.yml](../../packages/bundle/web-app/presets/claude.patch.yml); the SDK copy is generated from it).

## how to read this

- **EvenDeeper claims** cite `file:line` under `packages/` unless another root is given. the implementations listed in each section were read in full. web, todo, ask-user, plan-mode, skill, subagent, jobs, worktree, schedule and MCP were read by two helper passes, and their key line numbers were spot-checked.
- **Claude Code claims** cite one of these sources:
  - [tools-reference](https://code.claude.com/docs/en/tools-reference) (docs.claude.com/en/docs/claude-code/* redirects there)
  - [sub-agents](https://code.claude.com/docs/en/sub-agents)
  - [hooks](https://code.claude.com/docs/en/hooks)
  - the captured request bytes in [request-audit.md](../forensics/request-audit.md) §2 (Claude Code 2.1.332)
  - the tool schemas Claude Code exposed to the session that ran this audit (marked "live schema")

  facts none of these cover are marked **unverified**.
- **severity** is judged for a model trained on Claude Code behaviour:
  - **blocking**: a Claude-shaped call fails, or does something silently wrong.
  - **degrades**: the call works, but the model wastes turns or gets worse results.
  - **cosmetic**: naming or wording only.

## the cross-cutting finding: unknown arguments are silently dropped

The root of every tool's parameter object is compiled with no `additionalProperties: false` (`core/tools/src/schema.ts:450-458`). Validation therefore checks only the declared keys, and any key the model sends that EvenDeeper does not declare is ignored without an error. This turns many small naming differences into silent misbehaviour:

| Claude-shaped call | what EvenDeeper does |
|---|---|
| `bash {timeout: 600000}` | uses the 120 s default |
| `grep {glob: "*.ts"}` | searches every file type |
| `web_fetch {prompt: …}` | returns the raw page |
| `exit_worktree {action: "remove"}` | keeps the tree |
| `bash {dangerouslyDisableSandbox: true}` | stays sandboxed |

Claude Code puts `additionalProperties: false` on every tool ([request-audit.md](../forensics/request-audit.md) §2.2 "Schema conventions"). Where a Claude-named field is required instead (`todos[].activeForm` is rejected, `skill` is missing a required `name`), the call fails loudly.

**Fix:** accept the Claude names as aliases in each tool (listed per tool below), and then close the root object, so the next mismatch fails loudly instead of silently. Files: `core/tools/src/schema.ts:450` (an opt-in `closed` flag per tool, so existing tools are not broken all at once).

## second cross-cutting finding: names are never mapped for the model

claude-mode does not rename any tool. The model sees `read`, `edit`, `write`, `bash`/`pwsh`, `grep`, `glob`, `todo_write`, `agent` and so on. Claude names are mapped only in three internal places, and the three maps disagree with each other:

| map | file | missing or inconsistent |
|---|---|---|
| custom-agent `tools:` frontmatter | `preset/claude-mode/src/agents.ts:29-44` | `NotebookEdit`→`edit` is a guess. No `Agent`/`Task`, `AskUserQuestion`, `ExitPlanMode`, `WebFetch`-style `mcp__*`, `TaskStop` or `Monitor`. Unmapped names pass through verbatim (`:59`) and match nothing |
| hook payload `tool_name` | `experimental/hooks-claude-code/src/config.ts:25-38` | no `agent` (the claude-mode tool), so `Agent`/`Task` hooks never fire in the Claude preset. `pwsh` reports as `Bash`, not `PowerShell`. No `read_image`→`Read`, `todo_write`→`TodoWrite` or `web_research`. `tool_input` keeps EvenDeeper field names (`experimental/hooks-claude-code/src/index.ts:458-467`), so a hook reading `.tool_input.timeout` or `.tool_input.glob` sees nothing |
| permission rules | `guard/tool-permission-rules/src/settings.ts:23-34` | `Edit(...)` covers `edit`, `write` and `str_replace_editor` but **not `apply_patch`**, which the Claude preset registers (`fs/tool-fs/src/index.ts:71,113`). A `deny: ["Edit(secrets/**)"]` rule can therefore be bypassed through `apply_patch`. No `Agent`, `NotebookEdit` or `TodoWrite` |

Renaming the model-facing tools to Claude names is not required: the model reads the schema it is given. The maps must still agree, and the permission gap is a security bug. **Fix:** one shared `CLAUDE_TOOL_NAMES` table, exported from `tool-permission-rules`, imported by all three files, with `apply_patch` under `Edit`/`MultiEdit` and `agent` under `Agent`/`Task`.

## summary table

| Claude Code tool | EvenDeeper equivalent | status | worst severity |
|---|---|---|---|
| Read | `read` (`fs/tool-fs/src/read.ts:95`) + `read_image` (`fs/tool-fs/src/read-image.ts:293`) | partial | degrades |
| Write | `write` (`fs/tool-fs/src/write.ts:66`) | partial (near parity) | cosmetic |
| Edit | `edit` (`fs/tool-fs/src/edit.ts:79`) | partial (near parity) | degrades |
| MultiEdit | none (`apply_patch` is the closest) | n/a, gone from Claude Code's tool table | — |
| NotebookEdit | none | missing | degrades |
| Glob | `glob` (`fs/tool-fs-search/src/glob.ts:324`) | partial (near parity) | cosmetic |
| Grep | `grep` (`fs/tool-fs-search/src/grep.ts:415`) | partial | blocking (silent `glob` drop) |
| Bash | `bash` (`shell/tool-bash/src/index.ts:513`) | partial | blocking (silent `timeout` drop) |
| PowerShell | `pwsh` (`shell/tool-pwsh/src/index.ts:436`) | partial | blocking (silent `timeout` drop) |
| TaskOutput / BashOutput | `job_output` (`jobs/tool-jobs/src/index.ts:434`) | partial | cosmetic |
| TaskStop / KillShell | `job_kill` (`jobs/tool-jobs/src/index.ts:573`) | partial (cannot stop agents) | degrades |
| Monitor | none | missing | degrades |
| WebFetch | `web_fetch` (`web/tool-web/src/fetch.ts:680`) | partial | degrades |
| WebSearch | `web_search` (`web/tool-web/src/search.ts:374`) | partial | blocking |
| TodoWrite | `todo_write` (`todo/tool-todo/src/index.ts:268`) | partial | blocking |
| Agent (Task) | claude-mode `agent` (`preset/claude-mode/src/index.ts:514`) + `subagent_fork` | partial | degrades |
| SendMessage | `send_message` (`subagent/tool-subagent-control/src/index.ts:44`) | partial | degrades |
| ListAgents | `list_agents` (`subagent/tool-subagent-control/src/list-agents.ts:46`) | parity | cosmetic |
| AskUserQuestion | `ask_user_question` (`interaction/tool-ask-user/src/index.ts:40`) | partial | blocking |
| EnterPlanMode | none (user `/plan` only, `plan/plan-mode/src/index.ts:264-309`) | missing | degrades |
| ExitPlanMode | `exit_plan_mode` (`plan/plan-mode/src/index.ts:313`) | partial | degrades |
| Skill | `skill` (`skill/tool-skill/src/index.ts:123`) | partial | blocking |
| SlashCommand | user `/name` skill invocation (`skill/tool-skill/src/index.ts:216-243`) | n/a, merged into Skill in Claude Code | — |
| EnterWorktree / ExitWorktree | `enter_worktree` / `exit_worktree` (`experimental/tool-worktree/src/index.ts:45,72`), not in any shipped preset | missing (shipped) | degrades |
| CronCreate / CronDelete / CronList | `schedule_create` / `schedule_edit` / `schedule_list` / `schedule_view` (`schedule/tool-schedule/src/index.ts:372-495`) | partial | degrades |
| ScheduleWakeup | none | missing | cosmetic |
| ListMcpResourcesTool | `list_mcp_resources` (`mcp/mcp-resources/src/tools.ts:34`) | partial | degrades |
| ReadMcpResourceTool | `read_mcp_resource` (`mcp/mcp-resources/src/tools.ts:54`) | parity | — |
| MCP tool naming `mcp__server__tool` | `mcp/mcp-client/src/tools.ts:155-161` | parity (no plugin form) | cosmetic |
| ToolSearch (deferred tools) | none (only wire-level `deferLoading` and per-MCP-server `load_tools`) | missing | cosmetic |

**Counts (31 rows):**

| status | count | tools |
|---|---|---|
| parity | 3 | ListAgents, ReadMcpResource, MCP naming |
| partial | 19 | |
| missing | 7 | NotebookEdit, Monitor, EnterPlanMode, Enter/ExitWorktree (counted once), ScheduleWakeup, ToolSearch |
| not applicable | 2 | MultiEdit, SlashCommand. Claude Code itself dropped them: neither appears in the [tools-reference](https://code.claude.com/docs/en/tools-reference) table |

Five of the partial rows fail outright on a Claude-shaped call: TodoWrite, AskUserQuestion, Skill, WebSearch and Grep. A sixth, Bash/PowerShell, misbehaves silently.

## per-tool sections

### Read

**Claude Code** ([tools-reference](https://code.claude.com/docs/en/tools-reference); live schema; [request-audit.md](../forensics/request-audit.md) §2.2 Read row):
- Parameters: `file_path` (absolute), `offset`, `limit`, `pages` (PDF ranges, max 20 pages per call), `allow_large`.
- Reads 2000 lines by default, in `cat -n` format starting at 1.
- Output limit of 25,000 tokens.
- Reads images (PNG/JPEG/GIF/WebP), PDFs and `.ipynb` notebooks (cells with outputs).
- An empty or missing file gives an error or a reminder.

**EvenDeeper** `read`, `fs/tool-fs/src/read.ts:94-227`:
- **Parameters:** `file_path`, `offset` (1-based, default 1), `limit` (default 2000). `limit` is also the maximum: `limit > 2000` is rejected with "limit must be less than or equal to 2000" (`read.ts:56-62`, `READ_LIMIT` at `:16`). Both are typed `number`, not `integer` (`read.ts:105-106`).
- **Line format:** `N: text`, a colon and a space (`fs/tool-fs/src/read-render.ts:183`), not `cat -n`'s right-aligned number plus tab.
- **Envelope:** `<path>…</path><type>file</type><content>…</content>`, with a footer of either "(Showing lines a-b of N. Use offset=… to continue.)" or "(End of file - total N lines)" (`read-render.ts:172-190`).
- **Caps:** lines over 2000 characters are cut with "... (line truncated to 2000 chars)" (`read-render.ts:11,69-71`). Output stops at 50 KiB with "(Output capped …)" (`read-render.ts:14,175-176`).
- **Offset past end of file:** throws `FS_NOT_FOUND` "offset N is out of range" (`read-render.ts:100-103`). Claude Code returns a warning instead.
- **Images and PDFs:** a PNG or a PDF sent to `read` fails with "cannot read X: binary file" (`util/file-operations/src/index.ts:312-314,346`), with no hint to use `read_image`. Images go to a separate `read_image` tool (only `file_path`; PNG/JPEG/WebP/GIF; auto-downscaled; gated on the model route accepting images; `fs/tool-fs/src/read-image.ts:291-386`).
- **Not supported:** PDFs and `pages` are not supported anywhere. Notebooks come back as raw JSON text.
- **Encoding:** strict UTF-8 (`index.ts:315-321`). CRLF lines are stripped of `\r` for display (`read-render.ts:96-98`).
- **Wrong-user paths:** a path under another user's home folder gets a "did you mean" hint (`fs/tool-fs/src/home-hint.ts:100-109`).
- **Read-before-edit:** every successful read records the file version (`read.ts:180`), including partial reads.

**Differences and severity:**

| difference | severity |
|---|---|
| `N: ` prefix vs `cat -n` tab (the `edit` description compensates, `edit.ts:94`) | degrades (copied prefixes miss `old_string`) |
| `limit` capped at 2000 with an error | degrades |
| offset past end of file is an error | cosmetic |
| no PDF, no notebook view, binary error without a `read_image` hint | degrades |
| `read_image` is a second tool | cosmetic (the model finds it, but the description should say so) |

**Fix:**
- `read-render.ts:183`: render `${String(n).padStart(6)}\t${text}` to match `cat -n`, and change the `edit.ts:94` hint to "line number + tab".
- `read.ts:60`: clamp `limit` instead of throwing, and let the byte cap govern.
- `util/file-operations/src/index.ts:313`: when the extension is an image, say "use read_image".
- Add a notebook renderer for `.ipynb` (cells plus outputs) in `read.ts`.
- PDF support needs a new provider (pdftoppm or pdf.js); that is P2.

### Write

**Claude Code:** creates or overwrites files. Overwriting a file that was not read first fails ([tools-reference](https://code.claude.com/docs/en/tools-reference); [request-audit.md](../forensics/request-audit.md) §2.2 Write row).

**EvenDeeper** `write`, `fs/tool-fs/src/write.ts:64-152`:
- **Parameters:** `file_path` and `content`, plus `sandbox_permissions`/`justification` under a confining file system (`write.ts:73-81`).
- **Read-before-overwrite is enforced:**
  - With no prior observation, the write intent is `createIfAbsent` (`fs/fs-observation-policy/src/index.ts:66-72`), and an existing file fails with "cannot overwrite existing X without reading it first" (`util/file-operations/src/index.ts:292-293`). The tool then rewrites that to "file has not been read — read the file, then retry" (`fs/tool-fs/src/error.ts:40-45`).
  - A file changed since the read fails as stale (`util/file-operations/src/index.ts:254`, `error.ts:47-48`).
- **Result:** "Created file / Updated file (file state is current in your context — no need to read it back)" inside the path envelope (`write.ts:36-43`, `fs/tool-fs/src/mutation-result.ts:60`).

**Differences:**
- The escalation fields are dead surface when approvals are off ([request-audit.md](../forensics/request-audit.md) §2.2): cosmetic.
- The result wording differs from Claude Code's "File created successfully at: …" (**unverified** wording): cosmetic.

**Fix:** none needed for parity. Optionally hide the escalation fields when the approval policy is `never` (already listed as skipped in [CHANGES-FROM-DSH.md](../../docs/CHANGES-FROM-DSH.md) "Tool surface").

### Edit

**Claude Code:** `file_path`, `old_string`, `new_string`, `replace_all` (default false). `old_string` must match exactly once unless `replace_all` is set. Read-before-edit is required. "Strip the Read line prefix (line number + tab)" ([tools-reference](https://code.claude.com/docs/en/tools-reference); [hooks](https://code.claude.com/docs/en/hooks) Edit `tool_input`; live schema).

**EvenDeeper** `edit`, `fs/tool-fs/src/edit.ts:77-172`:
- **Parameters:** the same four, plus the escalation fields (`edit.ts:86-99`).
- **Argument checks:** an empty `old_string` and `old_string === new_string` are rejected (`edit.ts:47-57`).
- **Read-before-edit:** an unread file fails with "edit requires reading X first", rewritten to "file has not been read — read the file, then retry" (`fs/fs-observation-policy/src/index.ts:88-98`; `fs/tool-fs/src/error.ts:40-45`). A stale read fails with "file changed since it was read — re-read the file, then retry" (`error.ts:47-48`).
- **Uniqueness:** zero matches gives "old_string was not found in X". More than one match without `replace_all` gives "old_string matched N times in X; provide a more specific old_string or set replace_all to true" (`util/file-operations/src/index.ts:425-435`).
- **Line endings:** CRLF files are matched in LF form and written back as CRLF (`util/file-operations/src/index.ts:304-310,366-369`).
- **BOM:** a UTF-8 BOM is dropped on decode (the `TextDecoder` default, `:317`) and not restored. This is **unverified** at run time.
- **Result:** "The file X has been updated successfully. (file state is current …)" (`edit.ts:65-69`), which is Claude-style.

**Differences:**

| difference | severity |
|---|---|
| prefix hint says `N: ` because Read differs | degrades, fixed by the Read change |
| possible BOM loss | degrades for BOM files on Windows, **unverified** |
| no smart-quote normalisation of `old_string` (Claude Code behaviour **unverified**; no doc covers it) | — |

**Fix:** keep the BOM in `readForEdit`/`restore` (`util/file-operations/src/index.ts:366-369,310`), and add a test.

### MultiEdit

Claude Code no longer lists it ([tools-reference](https://code.claude.com/docs/en/tools-reference)). It was also absent from the captured request ([request-audit.md](../forensics/request-audit.md) §2.1). EvenDeeper has `apply_patch`, which is registered whenever `edit` is (`fs/tool-fs/src/index.ts:71,113`). A Claude model has no reason to call MultiEdit.

**Recommendation:** disable `apply_patch` in the Claude preset (`applyPatch: false` on the `tool-fs` row, `claude.patch.yml:59-60`). It is an unfamiliar second edit path, and today it bypasses `Edit(...)` permission rules (see the cross-cutting section).

### NotebookEdit

**Claude Code:** edits Jupyter cells by `cell_id`, with replace (the default), insert (needs `cell_type`) and delete ([tools-reference](https://code.claude.com/docs/en/tools-reference); the parameter names are only partly documented).

**EvenDeeper:** no equivalent. claude-mode maps the name to `edit` for custom agents (`preset/claude-mode/src/agents.ts:36`), so an agent file that lists only NotebookEdit gets raw JSON editing.

**Severity:** degrades, because notebook work goes through JSON text edits.

**Fix:** a `notebook_edit` tool in `fs/tool-fs/src/` that parses `.ipynb`, edits by cell id or index, and writes through the same `fs/write-intent` guard. Effort M.

### Glob

**Claude Code:** `pattern` and `path`. Results are sorted by modification time and capped. Ignored files are included by default ([tools-reference](https://code.claude.com/docs/en/tools-reference)). The description warns not to pass "undefined" or "null" as the path ([request-audit.md](../forensics/request-audit.md) §2.2).

**EvenDeeper** `glob`, `fs/tool-fs-search/src/glob.ts:320-345`:
- **Parameters:** the same two (`glob.ts:333-341`).
- **Search:** `rg --files --sort=modified --no-ignore --hidden`, with VCS directories excluded (`glob.ts:103-134`).
- **Basename rule:** a pattern with no `/` matches the basename at any depth (`glob.ts:337-338`).
- **Cap:** 100 paths (`glob.ts:26`). The Claude preset sets `sampleOverCapGlobResults: false` (`claude.patch.yml:63-64`), so the head is kept and the full list is spilled to a file (`glob.ts:245-252`).
- **No results:** "No files found" (`glob.ts:256`).

**Differences:**
- `rg --sort=modified` lists oldest first. If Claude Code lists newest first, the 100-path head shows the wrong end. The direction is **unverified** in the docs.
- The basename-at-any-depth rule differs from strict glob semantics: cosmetic, and documented in the schema.

**Fix:** confirm the direction. If Claude Code is newest-first, use `--sortr=modified` at `glob.ts:117`.

### Grep

**Claude Code** (live schema; [request-audit.md](../forensics/request-audit.md) §2.2 Grep row; [tools-reference](https://code.claude.com/docs/en/tools-reference)):
- `pattern`, `path`, `glob`, `type`, `output_mode` (`files_with_matches` default / `content` / `count`).
- `-A`, `-B`, `-C`, `context`, `-n` (default true), `-i`, `-o`.
- `multiline`, `head_limit` (default 250, 0 = unlimited), `offset`.
- Respects `.gitignore`. Content lines come back in ripgrep's `path:line:text` form (**unverified** for the exact layout).

**EvenDeeper** `grep`, `fs/tool-fs-search/src/grep.ts:412-535`:
- **Parameters:** `pattern`, `path`, `include`, `type`, `output_mode`, `-i`, `-A`, `-B`, `-C`, `multiline`, `head_limit` (default 250), `offset` (`grep.ts:424-443`).
- **Filter name:** the file filter is called `include`, not `glob`. It must be one glob: a comma list or `!negation` is rejected (`grep.ts:108-119`).
- **Not supported:** `-n`, `-o` and `context`.
- **Output:** grouped by file, with `Line N: text` for matches and `Line N- text` for context lines (`grep.ts:255-267`). The header is "Found N matches" (`grep.ts:279-289`).
- **Paging:** the footer reads "(Showing a-b of N. Pass offset=… to see more.)" (`grep.ts:326-328`). Default content results over the cap spill to a file (`grep.ts:507-534`).
- **Empty results:** "No matches found" or "No results at offset" (`grep.ts:321-323`).

**Differences:**

| difference | severity |
|---|---|
| `glob` is silently ignored, because the root is open, so the search runs unfiltered | blocking (silently wrong) |
| `-n:false`, `-o` and `context` are silently ignored | degrades |
| output layout differs from `path:N:text` | cosmetic |
| files mode keeps ripgrep's order, not modification time (**unverified** for Claude Code) | cosmetic |

**Fix:** in `grep.ts:64-77,131-153,424-443`:
- Accept `glob` as an alias of `include`, and accept comma lists by emitting several `--glob=` flags.
- Add `context` (alias of `-C`), `-n` (when false, drop numbers) and `-o` (`--only-matching`).

Effort S.

### Bash

**Claude Code:**
- Schema: `command`, `description` (optional), `timeout` (ms, default 120000, max 600000), `run_in_background`, `dangerouslyDisableSandbox` (live schema; [request-audit.md](../forensics/request-audit.md) §2.2 Bash row).
- Output is cut at about 30,000 characters (failures at about 10,000).
- A `cd` carries over only from a foreground command that exits 0 inside the project. Environment variables do not persist.
- A command still running at its timeout moves to the background.
- Background tasks have a 30-minute default limit, 2 hours at most (unattended runs only).
- A completion notification re-invokes the model.
- Sources for these behaviours: [tools-reference](https://code.claude.com/docs/en/tools-reference), and the `tool_input` example on [hooks](https://code.claude.com/docs/en/hooks).

**EvenDeeper** `bash`, `shell/tool-bash/src/index.ts:513-560`, with the executor in `shell/bash-local/src/index.ts`:

- **Parameters** (`index.ts:516-545`):
  - `description` is **required**.
  - `command`.
  - `timeoutMs`, not `timeout`.
  - `workdir`, an EvenDeeper extra.
  - `run_in_background`.
  - `sandbox_permissions`/`justification` when sandboxed.
  - Parameters the composition does not advertise are rejected (`index.ts:93-105`).
- **Timeouts:**
  - The default is 120,000 ms and the cap 600,000 ms (`shell/bash-local/src/index.ts:111-112`). A larger request is silently clamped (`util/timeout/src/index.ts:45-55`).
  - On Windows the Claude preset's Git Bash group sets a 60,000 ms default (`claude.patch.yml:53-56`).
  - The tool states no numbers to the model (`index.ts:525-530`).
  - At its timeout, a foreground command becomes a background job instead of being killed (`promoteOnTimeout` default true, `index.ts:53-66`). The model sees "[still running after N ms; moved to background job ID]" (`shell/tool-bash/src/render.ts:78-83`).
- **cwd:** every call gets a fresh shell, so `cd` never persists. The description says to use `workdir` (`index.ts:153`). In Claude Code a `cd` does persist after a successful foreground command, so a Claude model chains `cd x && …` and then expects the next call to run in `x`.
- **Output:**
  - The cap is 64,000 bytes, tail kept (`shell/bash-local/src/index.ts:113`), with the notice "[output truncated; full output: PATH]" (`render.ts:12-16`).
  - Stderr follows in a `[stderr]` section. A non-zero exit appends `[exit code: N]`, and timeouts and signals get their own markers (`render.ts:29-67`).
  - Empty output reads "(no output)".
- **Environment:** `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8` are set (`shell/bash-local/src/index.ts:36-37`).
- **Windows:** the description covers Git Bash path rules and says Git Bash cannot start under the sandbox (`index.ts:146-151`).
- **Git guidance:** in the description (`index.ts:159`). The commit-only-when-asked part lives in the persona (`claude.patch.yml:24`).
- **Background:** `run_in_background` returns "started background job ID" with no output file path, and has no time limit (`index.ts:533`). Completion re-wakes the owner (`jobs/tool-jobs/src/index.ts:400-411`).

**Differences:**

| difference | severity |
|---|---|
| `timeout` is silently dropped, so long commands run under the default and are promoted to a background job | blocking (silent), softened by promotion |
| `cd` does not persist | degrades (frequent with Claude habits) |
| `dangerouslyDisableSandbox` is silently ignored | degrades |
| required `description` | cosmetic (Claude models nearly always send it) |
| 64 KB tail vs about 30 K characters | cosmetic |
| no background time limit, no output file path | cosmetic |
| 60 s default on Windows Git Bash | degrades |

**Fix:**
- `shell/tool-bash/src/index.ts:71-75,117,386,642`: accept `timeout` as an alias of `timeoutMs`, and state "default 120000, max 600000" in the description.
- Make `description` optional, defaulting it to the command (`index.ts:114`).
- Opt-in cwd persistence: after a foreground exit 0, parse a trailing `pwd` sentinel and store it via `ctx.workingDirectory`, limited to the workspace (M).
- Remove `timeoutMs: 60000` from `claude.patch.yml:56`.

The same changes apply to `pwsh`.

### PowerShell

**Claude Code:** the `PowerShell` tool (opt-in via `CLAUDE_CODE_USE_POWERSHELL_TOOL=1`) takes the same `tool_input` as Bash ([tools-reference](https://code.claude.com/docs/en/tools-reference); [hooks](https://code.claude.com/docs/en/hooks)).

**EvenDeeper** `pwsh`, `shell/tool-pwsh/src/index.ts:436-560`:
- Mirrors the `bash` parameters, including `timeoutMs` and a required `description` (`index.ts:438-460`).
- Defaults are 120,000 ms and 600,000 ms, with a 64,000-byte output cap (`shell/pwsh-local/src/index.ts:157-159`).
- The description covers PowerShell 5.1 quoting, here-strings for Python, `[exit code: 1]` for force-killed processes, and ConstrainedLanguage under the sandbox (`index.ts:152-175`).
- On Windows it is the only shell available under the sandbox (`claude.patch.yml:42-58`; `shell/tool-bash/src/index.ts:146-151`).

**Differences:**
- The same `timeout` alias gap as Bash: blocking (silent).
- The hook alias reports `pwsh` as `Bash` (`experimental/hooks-claude-code/src/config.ts:28`), so a `PowerShell` matcher never fires: degrades.

**Fix:** the same alias work as Bash, and set `pwsh: ['PowerShell', 'Bash']` in the hooks alias map. Claude Code's docs say a `Bash` matcher covers both.

### TaskOutput / BashOutput

**Claude Code:** TaskOutput was "Removed in v2.1.277". Claude now reads the background task's output file with Read ([tools-reference](https://code.claude.com/docs/en/tools-reference)). The older BashOutput took a filter regex.

**EvenDeeper** `job_output`, `jobs/tool-jobs/src/index.ts:434-548`:
- **Parameters:** `job_id`, `wait` (default false), `timeout_ms` (default 30,000, max 600,000).
- **Reads:** each read returns only output not yet read, with stderr shown separately (`jobs/tool-jobs/render.ts:75-84`).
- **Completion notice:** inlines output up to 2048 bytes, otherwise says "Read its output with job_output" (`index.ts:154-183`).

**Differences:** no output file path is exposed, so Claude's "Read the output file" habit has nothing to read: degrades. No filter: cosmetic.

**Fix:** put the job's spill or output file path in the background-start result and in the completion notice (`shell/tool-bash/src/index.ts:384,651`; `jobs/tool-jobs/src/index.ts:161-183`).

### TaskStop / KillShell

**Claude Code:** TaskStop stops a background task by ID: a shell, a teammate or a named background agent ([tools-reference](https://code.claude.com/docs/en/tools-reference)).

**EvenDeeper:**
- `job_kill` takes `job_id` and an optional `reason`, and returns `cancellation-requested` or `already-finished` (`jobs/tool-jobs/src/index.ts:573-617`).
- Jobs come only from bash, pwsh, terminal and workflow. Subagents are not jobs.
- `interrupt_agent` exists (`subagent/tool-subagent-control/src/index.ts:121-160`) but is turned off in the Claude preset (`claude.patch.yml:124-127`).

**Severity:** degrades. A Claude model has no way to stop a runaway agent.

**Fix:** set `interrupt: true` in `claude.patch.yml:127`, or let `job_kill` accept an agent name and call `ctx.subagents.interrupt`.

### Monitor

**Claude Code:** runs a command in the background and feeds each output line back to Claude. `timeout_ms` defaults to 5 minutes, with a 30-minute maximum ([tools-reference](https://code.claude.com/docs/en/tools-reference)). It was a deferred tool in the capture ([request-audit.md](../forensics/request-audit.md) §1.2). Claude Code used it 141 times in the forensic project ([claude-vs-dsh.md](../forensics/claude-vs-dsh.md) line 24).

**EvenDeeper:** none. The nearest options are `job_output wait:true` polling and the experimental `terminal_read`.

**Severity:** degrades. Claude habits for watching dev servers and logs become polling loops.

**Fix:** a `monitor` tool in `jobs/tool-jobs` that starts a job and turns each new batch of output lines into a wake-up notice. It would reuse the settlement delivery path (`jobs/tool-jobs/src/index.ts:372-413`), with parameters `command`, `description` and `timeout_ms` (default 300000, max 1800000). Effort M.

### WebFetch

**Claude Code:**
- Parameters: `url`, `prompt` and, from v2.1.290, `offset`.
- A small model (Haiku) answers the prompt over the page converted to markdown.
- Pages are cached for 15 minutes. Direct calls read the first 100,000 characters. HTTP is upgraded to HTTPS.
- A cross-host redirect returns the new URL with no content.
- It refuses localhost and hostnames without a dot.
- Sources: [tools-reference](https://code.claude.com/docs/en/tools-reference), [hooks](https://code.claude.com/docs/en/hooks), [sub-agents](https://code.claude.com/docs/en/sub-agents) (the web-fetch agent runs on Haiku).

**EvenDeeper** `web_fetch`, `web/tool-web/src/fetch.ts:680-698`:
- **Parameters:** `url`, `start_index` (default 0), `max_length` (1,000–50,000, default 20,000) and `format` (main/full/raw). There is no `prompt`.
- **Output:** the raw page markdown under an untrusted-content header (`fetch.ts:476`; `web/tool-web/src/trust.ts:7`), with the paging footer "Call web_fetch with start_index=N to continue" (`fetch.ts:477-479`).
- **Cache:** 5 minutes, 32 entries (`web/web-fetch-http/src/index.ts:81-82`).
- **Scheme and redirects:**
  - There is no http→https upgrade (`web/web-fetch-http/src/policy.ts:33`).
  - Redirects are followed only within the same origin, up to 5 hops. Because the scheme counts, http→https on the same host is treated as cross-origin (`policy.ts:66-68`).
  - A cross-origin redirect throws `WEB_REDIRECT_BLOCKED`, naming only the origin (`web/web-fetch-http/src/provider.ts:156-160`).
- **Address checks:** refuses private and loopback targets at connect time (`web/web-fetch-http/src/netguard.ts:128-180`).
- **Extra refusals Claude Code lacks:**
  - robots.txt is enforced (`provider.ts:180-209`).
  - Requests to one host are paced at 1 per second (`index.ts:78-79`).
  - Content types other than HTML, text, JSON and XML are refused, including PDF (`policy.ts:79-85`).

**Differences:**

| difference | severity |
|---|---|
| `prompt` silently dropped, raw page returned | degrades (context bloat) |
| `offset` vs `start_index` | degrades (silently ignored) |
| http URLs and same-host https redirects fail | degrades |
| redirect error lacks the full URL | degrades |
| 5-minute vs 15-minute cache | cosmetic |
| robots.txt, PDF refusals | degrades |

**Fix:**
- In `fetch.ts:683` and `parseFetchArgs` (`fetch.ts:142`): add `prompt`, run a configured small-model route over the page (or, at minimum, echo the prompt and keep only matching passages, as `web_research` does), and alias `offset`.
- In `policy.ts:33,66`: upgrade http to https, and treat a same-host scheme upgrade as same-origin.
- Put `validatedTarget.href` in the redirect message (`provider.ts:157-160`).
- Set `cacheTtlMs: 900000`.
- Offer a robots override in the Claude preset.

Effort M.

### WebSearch

**Claude Code:** `query` (required), `allowed_domains` or `blocked_domains` (not both), up to 8 backend searches per call ([tools-reference](https://code.claude.com/docs/en/tools-reference); [hooks](https://code.claude.com/docs/en/hooks)).

**EvenDeeper** `web_search`, `web/tool-web/src/search.ts:374-444`:
- **Parameters:** `queries`, an array of 1–10 strings, required (`search.ts:376-383`). There is no `query` and there are no domain filters.
- **Output:** an untrusted notice, an optional answer, then `- [title](url) — excerpt` lines and a cite-your-sources line (`search.ts:88-110`). This is close to Claude Code.
- **Providers:** SearXNG, Brave or Tavily (`web/web-search-open/src/providers.ts:142-239`).
- **`web_research`:** an extra tool (`web/tool-web/src/research.ts:515`), on by default. Its guidance tells the model to prefer it (`research.ts:594`).

**Differences:**

| difference | severity |
|---|---|
| `{query}` fails on a missing required `queries` | blocking (first call) |
| no domain filters | degrades |
| `web_research` competes with the familiar tool | degrades |

**Fix:**
- In `search.ts:54-66,378`: accept `query` as an alias for `[query]`.
- Add `allowed_domains`/`blocked_domains`, filter `result.sources` by hostname, and reject calls that pass both.
- Soften the `research.ts:594` guidance in the Claude preset rather than disabling `web_research`, which is a genuine improvement for small models.

Effort S.

### TodoWrite

**Claude Code:**
- `todos[]` of `{content, status: pending|in_progress|completed, activeForm}`. The schema shape is **unverified** here: TodoWrite is not on the docs page, and the 2.1.332 capture exposed no todo tool ([request-audit.md](../forensics/request-audit.md) §2.1).
- Exactly one item `in_progress` at a time.
- Claude Code now disables TodoWrite by default in favour of TaskCreate/TaskGet/TaskList/TaskUpdate ([tools-reference](https://code.claude.com/docs/en/tools-reference)).

**EvenDeeper** `todo_write`, `todo/tool-todo/src/index.ts:268-323`:
- **Item shape:** `{content, status}` only, with `additionalProperties: false` at item level (`index.ts:276-289`). A Claude-shaped item carrying `activeForm` is therefore rejected.
- **Validation:** duplicate content is rejected (`index.ts:196-199`). More than one `in_progress` is allowed because the Claude preset sets `allowParallelInProgress: true` (`claude.patch.yml:156`), which contradicts the persona's "Keep one active step" (`claude.patch.yml:22`).
- **Result:** "Updated todo list: N pending, N in progress, N completed." (`index.ts:320-323`).
- **Turn reset:** the projection resets the list at every `turn/start` (`index.ts:233-236`).
- **Extras:** continue-until-done steering (`index.ts:241-266`), reminders (`todo/tool-todo/src/reminder.ts`), and claude-mode's completion-needs-evidence guard (`preset/claude-mode/src/index.ts:357-366`).

**Differences:**

| difference | severity |
|---|---|
| `activeForm` rejected | **blocking** (every Claude-shaped call fails) |
| duplicates rejected | degrades |
| list reset per turn | degrades |
| parallel in_progress contradicts the prompt | degrades |
| result wording | cosmetic |

**Fix:**
- Add an optional `activeForm` in `todo/tool-todo/src/index.ts:279-287`, `types.ts`, `reminder.ts` (`todoItemSchema`) and the output schema, and show it in the task card while the item is in progress.
- Drop the duplicate check (`index.ts:196-199`).
- Set `allowParallelInProgress: false` (`claude.patch.yml:156`).
- Keep the list across turns (`index.ts:235`).

Effort S.

### Agent (Task)

**Claude Code:**
- Parameters: `description`, `prompt`, `subagent_type` (general-purpose, Explore, Plan, claude, statusline-setup, claude-code-guide, web-fetch, or a custom agent), `model` (alias), `run_in_background`, `isolation: "worktree"`, `name`.
- A foreground call returns the agent's final message as the tool result. Background calls notify on completion.
- Frontmatter fields: `name`, `description`, `tools`, `disallowedTools`, `model`, `permissionMode`, `maxTurns`, `skills`, `mcpServers`, `hooks`, `memory`, `background`, `isolation`, `effort`, `color` and `initialPrompt`.
- Sources: [sub-agents](https://code.claude.com/docs/en/sub-agents), [tools-reference](https://code.claude.com/docs/en/tools-reference), [hooks](https://code.claude.com/docs/en/hooks).

**EvenDeeper:** claude-mode `agent`, `preset/claude-mode/src/index.ts:514-602`.
- **Parameters:** `description`, `subagent_type`, `prompt`, `todo` and `name` (`index.ts:522-528`).
- **Always asynchronous:** it returns "started TYPE subagent NAME", and the report arrives later as a `subagent-settled` message (`index.ts:517-520,539,569-600`).
- **Types:**
  - Built-in: `explore`, `plan`, `worker`, `general` (`preset/claude-mode/src/types.ts:29-60`), plus `ptc` (`claude.patch.yml:137-138`).
  - Custom agents come from `.claude/agents`, `.evendeeper/agents` and the user directory (`index.ts:121`; `preset/claude-mode/src/agents.ts:112-150`).
  - Input is lower-cased (`index.ts:547`), so `Explore` and `Plan` work. `general-purpose` fails with `Unknown subagent_type` (`index.ts:491-495`).
- **Frontmatter:** only `name` (lower-case, 32 characters at most), `description`, `tools` and `model` are read (`preset/claude-mode/src/agents.ts:46,78-101`). Claude model aliases such as `sonnet` silently inherit the parent's model (`agents.ts:88-92`).
- **Not present:** no `model` parameter, no `run_in_background`, no `isolation`.
- **Children:** read-only access for explore and plan is enforced (`index.ts:243-262`). There is a 15-step budget (`subagent/subagent/src/step-budget.ts`), depth 1, and 8 concurrent agents per tree.
- **Coordinator guardrails:** route reminders, `COORDINATED_EDIT` refusals on the coordinate route, the explore budget and evidence checks (`index.ts:349-398`).
- **Forks:** `subagent_fork` sits beside `agent` (`claude.patch.yml:140-144`). It inherits the conversation and bypasses the guardrails, because fork children have no type header (`index.ts:352-354`).

**Differences:**

| difference | severity |
|---|---|
| no foreground result, so the model may stall or redo the work | degrades |
| `general-purpose` unknown | degrades (one failed call) |
| no `model`/`isolation`/`run_in_background` (silently dropped) | degrades |
| most frontmatter dropped, upper-case names rejected | degrades |
| hooks never see `agent` as Agent | degrades |
| extra coordinator refusals | degrades (unfamiliar, though deliberate) |

**Fix:**
- In `preset/claude-mode/src/index.ts`:
  - Add `run_in_background` (default false). When false, await `started.result` (already available at `index.ts:587`) and return the closing text as the tool result.
  - Alias `general-purpose`→`general` in `resolveType` (`index.ts:481`).
  - Add `model` (map aliases through a config table to `provider/model`) and `isolation`, which needs the worktree tools.
- In `preset/claude-mode/src/agents.ts:78-99`: parse `disallowedTools`, `maxTurns` (feed `attachStepBudget`) and `permissionMode`, and relax the name rule to Claude's (at most 256 characters, no `:`).
- Add `agent` to the hooks alias map.

Effort M–L.

### SendMessage / ListAgents

**Claude Code:** SendMessage sends to a subagent by ID or name, a teammate, or another session, and resumes the subagent with its context intact. ListAgents lists the targets ([tools-reference](https://code.claude.com/docs/en/tools-reference)). The live schema uses `to` and `message`.

**EvenDeeper:**
- `send_message` takes `agent` and `message` (`subagent/tool-subagent-control/src/index.ts:44-86`). It reaches only the caller's own agent tree (`subagent/subagent/src/index.ts:356-368`).
- `list_agents` takes no parameters and returns name, status and description (`subagent/tool-subagent-control/src/list-agents.ts:46-111`). That is parity within one tree.
- `wait_agent` (`subagent/tool-subagent-control/wait-agent.ts:91-118`) is an extra that encourages polling.

**Severity:** `to` fails with a missing required `agent`: degrades.

**Fix:** accept `to` as an alias (`subagent/tool-subagent-control/src/index.ts:50-61`). Effort S.

### AskUserQuestion

**Claude Code:** 1–4 questions, each with `question`, `header` (a short chip), 2–4 `options` of `{label, description, preview?}` and `multiSelect`. An "Other" free-text choice is added automatically. These fields are **unverified** here: the docs page documents only the `askUserQuestionTimeout` setting ([tools-reference](https://code.claude.com/docs/en/tools-reference)).

**EvenDeeper** `ask_user_question`, `interaction/tool-ask-user/src/index.ts:40-118`:
- **Parameters:** `questions[]` of `{id (required), question, header?, options?: [{label, description?}], multi_select?}`. Extra keys are allowed (`index.ts:44-76`).
- **Answers:** JSON `{"answers":[{id, selected[], custom?}]}` (`index.ts:98-118`).
- **Limits:** no checks on question or option counts, and no `preview`.
- **Blocking:** legacy mode blocks indefinitely; the timed variant is in `interaction/tool-ask-user/timed.ts`.

**Differences:**

| difference | severity |
|---|---|
| required `id` | **blocking** |
| `multiSelect` accepted but ignored | degrades (multi-select becomes single-select) |
| no `preview` | cosmetic |
| result shape | cosmetic |

**Fix:** in `interaction/tool-ask-user/src/index.ts:52,107` and `timed.ts:19-25,80,123`, make `id` optional (default it to the question index) and read `multiSelect ?? multi_select`. Effort S.

### EnterPlanMode / ExitPlanMode

**Claude Code:** EnterPlanMode lets Claude propose entering plan mode. ExitPlanMode presents the plan for approval and exits. Edits are blocked in plan mode ([tools-reference](https://code.claude.com/docs/en/tools-reference)).

**EvenDeeper:**
- **Entering:** no model-callable enter tool. Plan mode starts only with the user's `/plan` command (`plan/plan-mode/src/index.ts:264-309`).
- **`exit_plan_mode`:**
  - Takes a required `plan`, which must start with a `# ` heading (`plan/plan-mode/src/index.ts:313-345`).
  - It is offered only while plan mode is active (`index.ts:425-428`).
  - Approve gives "Plan approved — plan mode exited; carry out the plan starting with your next step." (`index.ts:330`). Keep planning throws `PLAN_REVISION_REQUESTED` with the feedback (`index.ts:391-398`).
- **Edits:** plan mode itself is prompt-only (`index.ts:5-7`; `claude.patch.yml:94`). [CHANGES-FROM-DSH.md](../../docs/CHANGES-FROM-DSH.md) "Permissions" says read-only is enforced at the tool router by `tool-permission-rules` (`readOnly.when: plan-mode`). That row was not re-read in this pass, so whether it is mounted in the Claude preset is **unverified**.

**Differences:**

| difference | severity |
|---|---|
| no enter tool | degrades |
| `#` heading required | degrades (one failed call) |
| edit blocking depends on a separate plugin | **unverified** |

**Fix:**
- Add `enter_plan_mode` in `plan/plan-mode/src/index.ts`: confirm through userQuestions, then `set(agent, true)`.
- Auto-prefix `# Plan` instead of rejecting (`index.ts:343`).
- Confirm that the `tool-permission-rules` read-only row is active for the Claude preset.

Effort S–M.

### Skill / SlashCommand

**Claude Code:** Skill takes `skill` (for example `pdf` or `plugin:skill`) and an optional `args`. The catalog is listed in a system reminder (live schema; [tools-reference](https://code.claude.com/docs/en/tools-reference)). SlashCommand no longer exists as a separate tool.

**EvenDeeper** `skill`, `skill/tool-skill/src/index.ts:123-188`:
- **Parameters:** `name` (required) (`index.ts:127`). Names must be kebab-case (`skill/skill/src/index.ts:25`), so `plugin:skill` is rejected (`index.ts:171-173`).
- **Not present:** no `args`.
- **Output:** a `<skill_content>` block (`skill/skill/src/index.ts:185-198`).
- **Catalog:** sent as a system reminder, with descriptions capped at 500 characters (`index.ts:32,287-356`).
- **User invocation:** a user typing `/name` injects the skill (`index.ts:216-243`).

**Differences:**

| difference | severity |
|---|---|
| `{skill}` fails on a missing required `name` | **blocking** |
| no `args` | degrades |
| no namespaced names | degrades |

**Fix:** in `skill/tool-skill/src/index.ts:127,171-187`, accept `skill` as an alias, add `args` (append it to the rendered content), and strip a `prefix:`. Effort S.

### EnterWorktree / ExitWorktree

**Claude Code:** EnterWorktree creates or enters a git worktree and switches the session into it. ExitWorktree keeps or removes it and returns to the original directory ([tools-reference](https://code.claude.com/docs/en/tools-reference)). Isolation via worktree is also an Agent and frontmatter option ([sub-agents](https://code.claude.com/docs/en/sub-agents)).

**EvenDeeper:**
- `enter_worktree` takes `name?` and `from?` (`experimental/tool-worktree/src/index.ts:45-71`). Worktrees go under `.agents/worktrees` (`experimental/worktree/src/index.ts:107`).
- `exit_worktree` takes no parameters and always keeps the worktree (`index.ts:72-85`).
- Both are mounted only by `experimental/forge-bundle/cordis.patch.yml:5`, not by the Claude preset.

**Severity:** degrades (absent in the shipped preset).

**Fix:** add `action: keep|remove` and `discard_changes`, refusing a dirty remove. Mount both in `claude.patch.yml`, then wire Agent `isolation`. Effort M.

### CronCreate / CronDelete / CronList / ScheduleWakeup

**Claude Code:** session-scoped cron prompts. ScheduleWakeup reschedules a self-paced `/loop` between one minute and one hour out, and `stop: true` cancels ([tools-reference](https://code.claude.com/docs/en/tools-reference)).

**EvenDeeper:**
- **`schedule_create`:** `title`, `prompt`, `rrule` (an RFC 5545 subset, not cron) and `target` (`this_session|new_once|new`) (`schedule/tool-schedule/src/index.ts:377-386`).
- **Other tools:** `schedule_list`, `schedule_view`, and `schedule_edit` with `action` `update|delete`.
- **Scope:** tasks are persistent and host-scoped, not session-scoped (`index.ts:5-6`). Subagents are refused (`index.ts:313-315`).
- **Mounting:** the schedule service exists only in the web and SDK apps (`bundle/web-app/cordis.patch.yml:167-168`).
- **ScheduleWakeup:** no equivalent.

**Severity:** degrades. A cron string fails on the required `rrule`.

**Fix:**
- Accept `cron` as an alternative to `rrule`; the service already supports a `kind:'cron'` timing (`schedule/schedule/src/index.ts:111`).
- Add `schedule_wakeup` (`delaySeconds` clamped to 60–3600, mapped to `kind:'after'`, target `this_session`).

Effort S–M.

### ListMcpResources / ReadMcpResource / MCP naming

**Claude Code:**
- ListMcpResourcesTool takes an optional `server`. ReadMcpResourceTool takes `server` and `uri`.
- MCP tools are named `mcp__<server>__<tool>`, and plugin servers use `mcp__plugin_<plugin>_<server>__<tool>` ([hooks](https://code.claude.com/docs/en/hooks); [tools-reference](https://code.claude.com/docs/en/tools-reference)).

**EvenDeeper:**
- `list_mcp_resources` **requires** `server` (`mcp/mcp-resources/src/tools.ts:34-43`).
- `read_mcp_resource` takes `server` and `uri` (`tools.ts:54-64`).
- `list_mcp_resource_templates` is an extra (`tools.ts:44`).
- Tool names come from `mcp__${server}__${tool}`, with unsafe characters replaced, a 64-character cap and a hash suffix (`mcp/mcp-client/src/tools.ts:122-128,155-161`). There is no plugin form.

**Severity:** a missing `server` fails: degrades. Naming: cosmetic.

**Fix:** make `server` optional and list every server in scope when it is omitted (`mcp/mcp-resources/src/tools.ts:15-18`; `mcp/mcp-resources/src/index.ts:125`). Effort S.

### ToolSearch (deferred tools)

**Claude Code:** deferred tools are listed by name only in the environment message, and ToolSearch (`select:A,B` or keywords, `max_results`) loads their schemas. Eleven tools were deferred in the capture ([request-audit.md](../forensics/request-audit.md) §1.2, §2.1). ToolSearch was used 110 times in the forensic project ([claude-vs-dsh.md](../forensics/claude-vs-dsh.md) line 24).

**EvenDeeper:**
- No ToolSearch.
- `deferLoading` is only a wire-level flag for tools added mid-session (`core/tools/src/schema.ts:648-651`; `llm/llm/src/content.ts:309-347`).
- The nearest equivalent to on-demand loading is per-MCP-server `toolLoading: 'on-demand'`, which exposes an `mcp__<server>__load_tools` tool (`mcp/mcp-client/src/tool-loading.ts:55-164`; default `eager` at `mcp/mcp-client/src/config.ts:67`).
- Everything else is sent every turn: 23 tools, about 5.2k tokens ([request-audit.md](../forensics/request-audit.md) §2.1).

**Severity:** cosmetic for correctness, since a Claude model calls ToolSearch only when it sees deferred names. It matters for token cost.

**Fix (P2):** a `tool_search` tool over a deferred set. Candidates are goals, schedule, workflow, document, present, cordis_inspect and the web tools. It should support `select:` and keyword queries, delegating to the existing tool-addition path. Effort L.

## EvenDeeper tools Claude Code lacks

| tool | where | helps or confuses a Claude-style model |
|---|---|---|
| `apply_patch` | `fs/tool-fs/src/apply-patch.ts`, registered with `edit` (`fs/tool-fs/src/index.ts:71`) | confuses. It is a second edit path, and it bypasses `Edit(...)` permission rules. Disable it in the Claude preset |
| `read_image` | `fs/tool-fs/src/read-image.ts:293` | helps, but Claude expects Read to handle images. Mention it in the read description and the binary-file error |
| `web_research` | `web/tool-web/src/research.ts:515` | helps small models, but its "prefer this" guidance (`:594`) overrides a familiar habit. Soften the wording |
| `subagent_fork` | `claude.patch.yml:140-144` | mild confusion. It is a second delegation tool beside `agent`, with no guardrails |
| `wait_agent` | `subagent/tool-subagent-control/wait-agent.ts:91` | confuses. It invites polling, against "end your turn while waiting" |
| `job_list` | `jobs/tool-jobs/src/index.ts:550` | helps (Claude has `/tasks` for the user only) |
| `create_goal` / `get_goal` / `update_goal` | `goal/tool-goal/src/index.ts:208-249`, mounted at `claude.patch.yml:76-79` | unfamiliar. Neutral to mildly confusing beside `todo_write` |
| `workflow` | `claude.patch.yml:149-150` | roughly parity with Claude Code's Workflow ([tools-reference](https://code.claude.com/docs/en/tools-reference)) |
| `present`, `document_*`, `cordis_inspect` | `claude.patch.yml:167-172` | neutral. They are extra schema tokens every turn, so they are candidates for deferral |
| `list_mcp_resource_templates`, `schedule_view` | as above | helpful, harmless |

## prioritized gap list

effort: **S** ≤ half a day, **M** 1–2 days, **L** 3+ days, each including tests and the tool-schema snapshot refresh.

### P0: Claude-shaped calls fail or go silently wrong

1. **todo_write accepts `activeForm`** and keeps one `in_progress` item (`todo/tool-todo/src/index.ts:279-287,196-199`; `claude.patch.yml:156`). S.
2. **ask_user_question:** `id` becomes optional and `multiSelect` is read (`interaction/tool-ask-user/src/index.ts:52,107`; `timed.ts`). S.
3. **skill accepts `skill`** and `args`, and strips a `plugin:` prefix (`skill/tool-skill/src/index.ts:127,171`). S.
4. **web_search accepts `query`** and adds the domain filters (`web/tool-web/src/search.ts:54,378,424`). S.
5. **bash/pwsh accept `timeout`**, state the default and the cap, and make `description` optional. Remove the 60 s Git Bash override (`shell/tool-bash/src/index.ts:71,117,525`; `shell/tool-pwsh/src/index.ts:448`; `claude.patch.yml:56`). S.
6. **grep accepts `glob`** (a list too), `context`, `-n` and `-o` (`fs/tool-fs-search/src/grep.ts:64,131,424`). S.
7. **Close the permission bypass:** `Edit(...)` must cover `apply_patch`, and `apply_patch` should be disabled in the Claude preset (`guard/tool-permission-rules/src/settings.ts:26`; `claude.patch.yml:59`). S.
8. **Fail loudly on unknown arguments** once the aliases land: an opt-in closed root per tool (`core/tools/src/schema.ts:450`). M.

### P1: behaviour differs enough to cost turns

9. **Agent foreground mode** (`run_in_background` default false), the `general-purpose` alias, a `model` alias table and more frontmatter fields (`preset/claude-mode/src/index.ts:481,514-602`; `agents.ts:78-99`). M–L.
10. **Read output in `cat -n` form**, `limit` clamped rather than rejected, a `read_image` hint on binary files, and notebook rendering (`fs/tool-fs/src/read-render.ts:183`; `read.ts:60`; `util/file-operations/src/index.ts:313`). M.
11. **One shared Claude-name table** for agents, hooks and permissions, including `agent`→Agent and `pwsh`→PowerShell. Consider translating hook `tool_input` field names such as `timeoutMs` to `timeout` (`experimental/hooks-claude-code/src/config.ts:25`; `index.ts:464`). S–M.
12. **web_fetch:** `prompt` handling, `offset` alias, http→https, same-host upgrade redirects, full URL in the redirect error, 15-minute cache (`web/tool-web/src/fetch.ts:142,683`; `web/web-fetch-http/src/policy.ts:33,66`; `provider.ts:157`). M.
13. **Stopping agents:** `interrupt: true`, or `job_kill` by agent name (`claude.patch.yml:127`). S.
14. **send_message `to` alias** and **list_mcp_resources optional `server`** (`subagent/tool-subagent-control/src/index.ts:51`; `mcp/mcp-resources/src/tools.ts:16`). S.
15. **Bash cwd persistence** after a successful foreground `cd`, limited to the workspace. M.
16. **Background output file path** in the start result and the completion notice (`shell/tool-bash/src/index.ts:384`; `jobs/tool-jobs/src/index.ts:161`). S.
17. **Plan mode:** an `enter_plan_mode` tool, no `#` requirement, and confirmation of router-level read-only in the Claude preset (`plan/plan-mode/src/index.ts:343`). S–M.
18. **todo list kept across turns**, and duplicates allowed (`todo/tool-todo/src/index.ts:235,197`). S.

### P2: missing tools and polish

19. **Monitor tool** in `jobs/tool-jobs`. M.
20. **NotebookEdit tool** in `fs/tool-fs`. M.
21. **Worktree tools** shipped with keep/remove and wired to Agent `isolation`. M.
22. **`cron` in schedule_create**, plus `schedule_wakeup`. S–M.
23. **ToolSearch** over a deferred set, to save about 2k tokens a turn ([request-audit.md](../forensics/request-audit.md) §2.2). L.
24. **PDF reading** with `pages`. M–L.
25. **Small fixes:** UTF-8 BOM preservation on edit (S); confirm the Glob sort direction (S); soften the `web_research` preference (S); drop the escalation fields when approvals are off (M, needs a registry change).

## not checked

- **Run-time behaviour:** nothing was run, including BOM handling, the Glob sort direction against a live Claude Code, and the exact layout of Claude Code's Grep content output.
- **Plan mode:** whether the `tool-permission-rules` read-only row is active inside the Claude preset.
- **Claude Code schemas not on the docs pages:** TodoWrite `activeForm` and the AskUserQuestion field names. They are marked unverified above; check them against a captured Claude Code request before implementing the P0 aliases.

## Status

2026-12-16. P0 items 1–7 are fixed, and so are the small parts of P1 #10 and #11. details are in [TUNING.md](../TUNING.md) P-T1…P-T9.

- **#1 todo_write:** done. `activeForm` is stored, and the Claude preset allows one `in_progress` item.
- **#2 ask_user_question:** done. `id` is optional (defaults `q1`, `q2`…), `multiSelect` is read, and the web row renders it.
- **#3 skill:** done. `skill`, `args` and `plugin:` names work.
- **#4 web_search:** done. `query`, `allowed_domains` and `blocked_domains` work. filtering happens after the provider returns results.
- **#5 bash/pwsh:** done. `timeout` is accepted, `description` is optional, and the Git Bash default is 120 s.
- **#6 grep:** done. `glob` (lists and `!`), `context`, `-n` and `-o` work.
- **#7 permissions:** `Edit`/`MultiEdit`/`Write` rules cover every file an `apply_patch` names. apply_patch is still enabled in the Claude preset.
- **#8 unknown arguments:** changed course. roots stay open, and a successful result ends with a note that names the ignored fields and the accepted ones. error results get no note.
- **#10 read (partial):** `limit` is clamped, binary images point to `read_image`, PDFs say they are unsupported, and notebooks carry a raw-JSON note. the `cat -n` format is only a proposal, and notebook rendering is not done.
- **#11 name table (partial):** permissions and claude-mode share `CLAUDE_TOOL_NAMES`, and hooks mirrors it by hand. `pwsh`→PowerShell and `agent`→Agent/Task are fixed. hook `tool_input` field names are not translated.
- **still open:** P1 #9 and #12–#17, and all of P2.
