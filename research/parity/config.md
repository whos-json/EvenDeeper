# configuration and extension surfaces: parity with Claude Code

this audit compares how EvenDeeper reads Claude Code configuration (settings files, permission rules, hooks, slash commands, skills, subagents, memory, MCP, output styles, status line, plugins, model aliases, headless flags, checkpoints) against the current Claude Code docs. the question for each item: if a Claude Code user copies their `~/.claude` and their repo's `.claude/` over, what keeps working?

method: i read every line of the code paths below, pulled the Claude Code docs on 2026-12-16 (every `docs.claude.com/en/docs/claude-code/<page>` link now redirects to `code.claude.com/docs/en/<page>`; permission rules moved to `/permissions` and the built-in command list to `/commands`), and ran one live headless check (section 10).

code read in full: `packages/experimental/hooks-claude-code/src/{config,index}.ts`, `packages/experimental/hook-protocol/src/*.ts`, `packages/guard/tool-permission-rules/src/*.ts`, `packages/mcp/mcp-manager/src/claude-servers.ts`, `packages/preset/claude-mode/src/agents.ts`, `packages/interaction/commands/src/builtin.ts`, the skill discovery and frontmatter parts of `packages/skill/skill-filesystem/src/{discover,index}.ts` and `packages/skill/tool-skill/src/index.ts`, the discovery parts of `packages/context/agent-instructions/src/{config,files}.ts`, `packages/bundle/headless/src/startup.ts` options, the relevant rows of `packages/bundle/base/cordis.patch.yml`, and the tool pipeline's pre-execute stage in `packages/core/tools/src/pipeline.ts`.

severity scale: **blocking** means a Claude Code user switching over loses something they rely on, or gets silently different behaviour; **degrades** means it works but worse or with friction; **cosmetic** means naming or polish.

## the one big structural gap

everything EvenDeeper reads lives under `$DSH_HOME` (default `~/.dsh`), not `~/.claude`. user hooks, user permission rules, user MCP servers and the trust list all come from `$DSH_HOME/settings.json` (`packages/bundle/base/cordis.patch.yml:347`, `:414`, `:678`). user memory is `$DSH_HOME/AGENTS.md` and `~/.agents/AGENTS.md` (`packages/context/agent-instructions/src/render.ts:141`, `files.ts:116`), user skills are `$DSH_HOME/skills` and `~/.agents/skills` (`skill-filesystem/src/index.ts:382-383`), user agents are `$DSH_HOME/agents` and only in the Claude preset (`packages/bundle/web-app/presets/claude.patch.yml:139`). nothing reads `~/.claude/settings.json`, `~/.claude/CLAUDE.md`, `~/.claude/skills`, `~/.claude/agents`, `~/.claude/commands` or `~/.claude.json`. the docs tell users to copy the file by hand (`docs/CHANGES-FROM-DSH.md:361`). project-level `.claude/` is read for settings and (Claude preset only) agents, but not for skills or commands.

on top of that, project hooks and project allow rules only take effect after the user hand-edits a `trustedProjects` array in `$DSH_HOME/settings.json` (`hooks-claude-code/src/index.ts:366-372`, `tool-permission-rules/src/index.ts:213-221`). Claude Code asks once with a trust dialog. so a fresh clone of a repo with `.claude/settings.json` hooks runs none of them and only logs a warning.

## 1. settings.json hierarchy

**Claude Code** ([settings](https://code.claude.com/docs/en/settings), [managed settings](https://code.claude.com/docs/en/managed-settings)): precedence managed > `--settings`/CLI > `.claude/settings.local.json` > `.claude/settings.json` > `~/.claude/settings.json`. managed files at `C:\Program Files\ClaudeCode\managed-settings.json` (Windows), `/Library/Application Support/ClaudeCode/` (macOS), `/etc/claude-code/` (Linux), plus `managed-settings.d/*.json`, registry/plist policy and server-managed settings. list keys concatenate across scopes, scalars take the highest scope. edits apply live. dozens of keys: `permissions`, `env`, `model`, `hooks`, `statusLine`, `outputStyle`, `apiKeyHelper`, `cleanupPeriodDays`, `attribution` (successor of `includeCoAuthoredBy`), `enableAllProjectMcpServers`, `enabledMcpjsonServers`, `disabledMcpjsonServers`, `disableAllHooks`, `respectGitignore`, `alwaysThinkingEnabled`, `effortLevel`, `language`, `autoMemoryEnabled`, `claudeMdExcludes`, `enabledPlugins`, `extraKnownMarketplaces`, `sandbox`, `fallbackModel`, and more.

**EvenDeeper:** there is no settings loader. each plugin that cares reads its own keys from the files it is pointed at:

| key | read by | file:line | notes |
| --- | --- | --- | --- |
| `permissions.allow/ask/deny` | tool-permission-rules | `tool-permission-rules/src/settings.ts:77-84` | user file plus `.claude/settings.json`, `.evendeeper/settings.json`, `.claude/settings.local.json`, `.evendeeper/settings.local.json` (`settings.ts:91-93`) |
| `hooks` | hooks-claude-code | `hooks-claude-code/src/config.ts:107-152`, `index.ts:210-212` | same file list |
| `mcpServers`, `enableAllProjectMcpServers`, `enabledMcpjsonServers`, `disabledMcpjsonServers` | mcp claude-servers | `mcp-manager/src/claude-servers.ts:195-208` | approvals only from the user file |
| `trustedProjects` (EvenDeeper-only) | both of the above | `settings.ts:80`, `index.ts:329-330` | user file only |
| `permissions.defaultMode`, `permissions.additionalDirectories`, `permissions.disableBypassPermissionsMode`, `env`, `model`, `statusLine`, `outputStyle`, `apiKeyHelper`, `cleanupPeriodDays`, `attribution`/`includeCoAuthoredBy`, `disableAllHooks`, `respectGitignore`, `alwaysThinkingEnabled`, `effortLevel`, `language`, `fallbackModel`, `sandbox`, `enabledPlugins`, `claudeMdExcludes`, everything else | nobody | repo-wide grep finds no reader | silently ignored |

managed/enterprise settings: not read anywhere. `--settings <file>` / `--setting-sources`: no such flags (`packages/bundle/headless/src/startup.ts:88-98`). the "project root" for project files is the nearest `.git` ancestor (`settings.ts:101-106`), which matches Claude Code. files are re-read on mtime/size change, so edits apply live, which matches.

**gap:** only three keys out of roughly sixty are honoured, the user file is in the wrong place, there is no managed scope, and unknown keys are dropped without a warning. `env` matters most in practice (people put `ANTHROPIC_*`, proxy and tool variables there), then `permissions.defaultMode` and `model`.

**severity:** blocking (location and `env`), degrades (the rest).

**fix:** add one small `claude-settings` service (new package under `packages/settings/`) that reads, in order, managed (`C:\Program Files\ClaudeCode\managed-settings.json` and the macOS/Linux paths plus `managed-settings.d`), `~/.claude/settings.json` (honouring `CLAUDE_CONFIG_DIR`), `$DSH_HOME/settings.json`, project, local; merges lists by concatenation and scalars by precedence; watches mtimes; and warns once per unknown key. point tool-permission-rules, hooks-claude-code and claude-servers at it instead of their three private readers. apply `env` to the shell-env plugin and to MCP stdio children. map `model` through the alias table in section 8. effort: 2-3 days.

## 2. permission rules and modes

**Claude Code** ([permissions](https://code.claude.com/docs/en/permissions)): deny, then ask, then allow, first match wins. `Bash(npm run test:*)` and `Bash(npm run test *)` are equivalent; a trailing ` *` also matches the bare command. compound commands split on `&&`, `||`, `;`, `|`, `|&`, `&`, newline, and every part must be allowed; wrappers like `timeout`, `nice`, `nohup`, `env VAR=x` are stripped. Read/Edit rules use gitignore syntax with four anchors: `//abs`, `~/home`, `/relative-to-settings-file`, and `./rel` or bare (cwd-relative; bare names in deny/ask match at any depth). `WebFetch(domain:example.com)`, `mcp__server`, `mcp__server__*`, `mcp__server__tool`, `Agent(Explore)`, `Skill(name)`, `Tool(param:value)`. modes: `default`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`, set by `permissions.defaultMode`, `--permission-mode` or Shift+Tab. `additionalDirectories` widens file access.

**EvenDeeper:** `tool-permission-rules` does most of the matching well and in places better (nested `$()`/backtick/subshell screening, pipe-into-interpreter, git global-option and `rm -r` normalisation for deny/ask: `shell.ts:57-193`, `rules.ts:292-335`). what differs:

1. **allow does not grant.** a matching allow rule returns `pass`, which only means "do not add an ask from this plugin" (`index.ts:257-261`). whether a call prompts is decided by the sandbox preset (`read-only`/`workspace-write`/`danger-full-access`) and approval policy (`ask`/`never`). so `Bash(npm test:*)` in allow does not stop a sandbox escalation prompt, and nothing in EvenDeeper prompts for an unmatched Bash call the way Claude Code's `default` mode does (the base row leaves `unmatched: 'pass'`, `index.ts:128`). the two systems are orthogonal and the doc does not say so. severity: blocking (silently different security behaviour).
2. **modes.** `permissions.defaultMode` is ignored. `--permission-mode` takes EvenDeeper preset names (`startup.ts:90`; presets at `cordis.patch.yml:~290-303`), so `--permission-mode acceptEdits`, `plan` or `bypassPermissions` fails. there is a rough mapping (`default` ≈ workspace-write + ask, `bypassPermissions` ≈ danger-full-access + never, `plan` = plan mode, which is enforced read-only at `index.ts:226-249`), but `acceptEdits`, `dontAsk` and `auto` have no counterpart. severity: blocking for scripts that pass `--permission-mode`.
3. **tool-name coverage.** Claude names mapped: Bash, PowerShell, Edit, MultiEdit, Write, Read, Grep, Glob, WebFetch, WebSearch (`settings.ts:23-34`). not mapped: `Agent`/`Task`, `Skill`, `NotebookEdit`, `TodoWrite`, `ExitPlanMode`. a rule like `Agent(Explore)` or `Skill(deploy)` passes through as an unknown tool and never matches. severity: degrades.
4. **MCP rules.** EvenDeeper MCP tools are named `mcp__<server>__<tool>` (`claude-servers.ts:348`), so `mcp__github__create_issue` works. but `mcp__github` (whole server) compares by exact tool equality (`rules.ts:325`) and never matches, and `mcp__github__*` fails the rule regex (`rules.ts:214`, `*` is not allowed in a tool name) and is dropped with a warning. severity: blocking for anyone who denies or allows an MCP server wholesale.
5. **WebFetch(domain:...).** `web_fetch` is neither a shell nor a path tool (`index.ts:131-132`), so a specifier never matches; `WebFetch(domain:x)` in allow or deny does nothing, and the deny case is silent. severity: blocking for the deny case (a user's domain block is not enforced).
6. **path anchors.** `//abs` works (`rules.ts:273`) but on Windows the subject is `C:/...` so a Claude-style `//c/Users/...` rule does not match. `~/` is not expanded. `/path` (relative to the settings file) is treated as an absolute POSIX pattern. bare names do not match at any depth: `Read(.env)` denies `./.env` but not `sub/.env`. relative paths are only derived for absolute arguments inside cwd (`rules.ts:242-246`). `!` negation is not supported. severity: degrades (deny rules quietly cover less than the user thinks).
7. **shell details.** trailing ` *` does not match the bare command (`rules.ts:259-262`: `ls *` compiles to `^ls .*$`). leading `VAR=x` and wrappers (`timeout`, `nice`, `nohup`, `xargs`) are not stripped; `VAR=x cmd` is instead flagged unsafe, so it asks (`shell.ts:185`). `Tool(param:value)` rules are unsupported. severity: cosmetic to degrades.
8. **additionalDirectories.** ignored; the headless `--add-dir` flag exists (`startup.ts:93`) but only widens the sandbox write roots. severity: degrades.
9. **project allow needs `trustedProjects`.** project deny/ask always apply, project allow only after trust (`index.ts:217-221`). this is safer than Claude Code but undocumented in the UI and needs a hand edit. severity: degrades.

**fix:** (a) add a `grant` outcome: when an allow rule fully matches, return `allow` and tell the sandbox/approval layer to skip its prompt for that call, and add `unmatched: 'ask'` for shell and write tools when the session is in a `default`-like mode (`tool-permission-rules/src/index.ts`, `packages/interaction/permission-presets`). (b) accept Claude mode names in `--permission-mode` and `permissions.defaultMode` and map them onto presets plus an `acceptEdits` preset (workspace-write, edits auto, shell asks) (`permission-presets`, `bundle/headless/src/startup.ts`). (c) allow `*` in tool names and treat `mcp__server` as a prefix (`rules.ts:214`, `:325`, `:355`). (d) add a `domain` subject kind for `web_fetch`/`web_research` reading the URL host (`rules.ts`, `index.ts:131`). (e) implement the four path anchors and any-depth bare names, and normalise Windows drive paths to `/c/...` before matching (`rules.ts:234-279`). (f) map Agent/Task/Skill/NotebookEdit/TodoWrite (`settings.ts:23`). (g) strip the documented wrappers and env prefixes before allow matching (`shell.ts`). effort: 3-4 days total; (c) and (d) are half a day each.

## 3. hooks

**Claude Code** ([hooks](https://code.claude.com/docs/en/hooks)): 35 events now, the classic ones being PreToolUse, PostToolUse, PostToolUseFailure, PermissionRequest, UserPromptSubmit, Notification, Stop, SubagentStart, SubagentStop, PreCompact, PostCompact, SessionStart, SessionEnd. handler types `command`, `http`, `mcp_tool`, `prompt`, `agent`. matchers: `*`/empty = all; letters, digits, `_`, `-`, space, `,`, `|` = exact list; anything else = regex. stdin common fields: `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, plus per-event fields. exit 0 = success (plain stdout becomes context for UserPromptSubmit and SessionStart); exit 2 = block with stderr fed to Claude on blocking events; other = non-blocking error. JSON: `continue`, `stopReason`, `suppressOutput`, `systemMessage`, `decision: "block"` + `reason`, `hookSpecificOutput.permissionDecision` allow/deny/ask (allow skips the permission prompt), `permissionDecisionReason`, `updatedInput`, `additionalContext`. default timeout 600 s. matching hooks run in parallel and identical commands are deduplicated. `$CLAUDE_PROJECT_DIR` exported. on Windows the default hook shell is Git Bash; `"shell": "powershell"` opts in to PowerShell. `stop_hook_active` tells a Stop hook it already forced a continuation.

**EvenDeeper** (`hooks-claude-code`, `hook-protocol`):

- **events:** SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop, SubagentStart, SubagentStop (`config.ts:11-19`). anything else in the file is skipped without a warning (`config.ts:115-117`). missing: Notification, PreCompact, PostCompact, SessionEnd, PostToolUseFailure, PermissionRequest and the newer events. severity: blocking for users with PreCompact or SessionEnd hooks (common for transcript backup), degrades otherwise.
- **handler types:** command only; others are skipped with a warning (`config.ts:126-130`). `shell`, `async`, `if`, `statusMessage`, `once`, `args` fields are ignored. severity: degrades.
- **Windows shell:** hooks run through `ctx.shell`, which on win32 is the shared pwsh executor (`cordis.patch.yml:308-334`; `hook-protocol/src/runner.ts:583-603`). a Claude Code hook like `jq -r .tool_input.command | grep -q rm && exit 2` or `"$CLAUDE_PROJECT_DIR"/.claude/hooks/check.sh` does not run under PowerShell 5.1. severity: blocking on Windows.
- **matcher:** literal class is `[A-Za-z0-9_|]` (`matcher.ts:354`), so `"Edit, Write"` or a hyphenated MCP tool name is treated as a regex. tool subjects are the native name plus Claude aliases (`index.ts:603-606`); missing aliases for `todo_write` → TodoWrite, `skill` → Skill, `exit_plan_mode` → ExitPlanMode, `job_output` → BashOutput, `job_kill` → KillShell, notebook editing. SubagentStart/Stop always report `agent_type: "general-purpose"` (`index.ts:576`), so a matcher on a custom agent name never fires. severity: degrades.
- **stdin:** `session_id`, `hook_event_name`, `cwd`, tool fields and `prompt` are right. `transcript_path` is always `""` (`index.ts:592`), `permission_mode` is missing, `stop_hook_active` is always `false` (`index.ts:622`, `:635`). `tool_input` keeps native argument names, which match Claude Code for read/edit/write/bash, but `apply_patch` is aliased to Edit/MultiEdit (`config.ts:31`) while its input is a patch string, so an Edit hook reading `.tool_input.file_path` gets nothing. `tool_response` is flattened text, not Claude's structured object (`index.ts:619`). severity: blocking for Stop hooks (the standard loop guard `if stop_hook_active: exit 0` never trips, and EvenDeeper has no cap of its own: `index.ts:538` TODO), degrades for the rest.
- **exit codes and JSON:** exit 2 blocks with stderr as reason (`codec.ts:66-69`); JSON parsed only on exit 0 and only if stdout starts with `{` (`codec.ts:72-86`), which matches. `permissionDecision: allow` does **not** skip the permission pipeline: the bridge just calls `next()` (`index.ts:505-507`). `continue: false` is logged but not honoured (`index.ts:450`). `systemMessage` is logged as a warning and not shown (`index.ts:439-441`). `updatedInput` is ignored with a warning (`index.ts:436-438`). plain stdout on exit 0 is not added as context for SessionStart/UserPromptSubmit; only `additionalContext` is (`index.ts:453-457`). `suppressOutput` is not read. severity: degrades; plain-stdout context is blocking for the common "inject git status / ticket text at SessionStart" hook pattern.
- **execution:** hooks run one after another (`index.ts:414-446`), not in parallel, with no dedupe. a hook's `timeout` (seconds) and the 600 s default match (`runner.ts:536`, `:590`).
- **trust:** project hooks run only for roots listed in `trustedProjects` (`index.ts:366-372`). see the structural gap above.

**fix:** add the missing events on existing extension points: Notification on `approval/request`, PreCompact/PostCompact around the compaction plugin, SessionEnd on agent disposal, PostToolUseFailure in the post-execute listener when `result.isError` (`hooks-claude-code/src/{config,index}.ts`). run hooks through a Git Bash executor on Windows when available, falling back to pwsh, and honour per-hook `shell` (reuse the `git-bash-sandbox` row's executor, `cordis.patch.yml:319-331`). track forced Stop continuations per turn and send `stop_hook_active: true` after the first, with a cap. treat plain exit-0 stdout as context for SessionStart and UserPromptSubmit. map `allow` to a pre-execute `allow` that skips later asks. honour `continue: false` by stopping the turn, show `systemMessage` as a notice, honour `updatedInput` for PreToolUse. fill `transcript_path` with the session log path and add `permission_mode`. widen the literal matcher class. run matching hooks with `Promise.all` and dedupe identical commands. effort: 3-4 days.

## 4. slash commands

**Claude Code** ([commands](https://code.claude.com/docs/en/commands), [skills](https://code.claude.com/docs/en/skills)): about 100 built-ins, including `/init`, `/compact`, `/clear`, `/resume`, `/model`, `/agents`, `/mcp`, `/memory`, `/permissions`, `/review`, `/cost`, `/status`, `/hooks`, `/config`, `/add-dir`, `/rewind`, `/export`, `/context`, `/output-style`, `/plugin`. custom commands in `.claude/commands/*.md` and `~/.claude/commands/*.md`, subdirectories namespace as `/dir:name`, `$ARGUMENTS`, `$ARGUMENTS[N]`, `$1`, frontmatter `description`, `argument-hint`, `allowed-tools`, `model`, `disable-model-invocation`, inline `` !`cmd` `` and `@file` expansion. MCP prompts appear as `/mcp__server__prompt`.

**EvenDeeper:** the command registry has `compact`, `plan`, `goal`, `feedback`, `permission`, `export` (`packages/interaction/commands/src/builtin.ts:4-11`), plus `timeline` (experimental) and a client-side `file`. a user-invocable skill can be called as `/<skill-name>` at the start of a message (`tool-skill/src/index.ts:203-240`). there is no loader for `.claude/commands` or `~/.claude/commands` (repo-wide grep finds none), no `$ARGUMENTS` substitution anywhere, no `` !`cmd` `` or `@file` expansion in command bodies, no MCP prompt commands.

missing built-ins with real use: `/init`, `/clear` (desktop has "new session"), `/resume` (desktop session list), `/model` (desktop picker), `/memory`, `/mcp`, `/hooks`, `/permissions` (there is `/permission` for presets), `/status`, `/cost`, `/context`, `/add-dir`, `/agents`, `/review`, `/rewind`, `/config`, `/output-style`.

**gap:** custom project commands, the main team-shared extension, are dead. in the live run the model received the literal text `/foo bar` and said it did not know the command (section 10).

**severity:** blocking (custom commands), degrades (built-ins: the desktop UI covers several).

**fix:** register a `claude-commands` provider that scans `~/.claude/commands` and `<root>/.claude/commands` recursively, maps `dir/name.md` to `dir:name`, and on invocation substitutes `$ARGUMENTS`, `$ARGUMENTS[N]`, `$N`, expands `` !`cmd` `` through the shell with the call going through the permission pipeline, inlines `@file`, and honours `allowed-tools` (as a per-turn tool restriction) and `model`. the cheapest route is to treat each command file as a user-invocable skill with `disable-model-invocation: true` and add argument substitution to the skill renderer, since `/name` dispatch already exists in `tool-skill`. then add `/init`, `/memory`, `/mcp`, `/status`, `/context`, `/cost` as thin commands over existing services. effort: 2 days for custom commands, 2-3 days for the built-ins.

## 5. skills

**Claude Code** ([skills](https://code.claude.com/docs/en/skills)): `~/.claude/skills/<name>/SKILL.md`, `.claude/skills/<name>/SKILL.md`, nested `.claude/skills` loaded on demand, plugin skills as `/plugin:name`, `--add-dir` skills. frontmatter `name`, `description`, `when_to_use`, `allowed-tools`, `disable-model-invocation`, `user-invocable`, `argument-hint`, `arguments`, `model`, `context: fork`, `hooks`, `paths`. name+description always listed, body loaded on invocation, supporting files on demand. `/skill-name args` and model auto-invocation through the Skill tool.

**EvenDeeper:** progressive disclosure, the `skill` tool, `/name` user invocation, `disable-model-invocation` and `user-invocable` all exist and match (`skill-filesystem/src/index.ts:1120-1131`, `tool-skill/src/index.ts:203-240`). but the scanned roots are `<root>/.dsh/skills`, `<root>/.agents/skills` (`discover.ts:183-186`), `$DSH_HOME/skills`, `~/.agents/skills` and the bundled dir (`index.ts:379-387`). **`.claude/skills` and `~/.claude/skills` are not scanned.** `allowed-tools`, `model`, `context: fork`, `arguments`/`$ARGUMENTS`, `when_to_use` and `paths` are not read.

live check: `.claude/skills/hello/SKILL.md` did not appear in the session's skill list (section 10).

**severity:** blocking (location), degrades (frontmatter).

**fix:** add `.claude/skills` to the project roots in `discover.ts:183` and `~/.claude/skills` to the user roots in `index.ts:381`, then read `allowed-tools` and `$ARGUMENTS`. effort: half a day for the roots, 1 day for the frontmatter.

## 6. subagents

**Claude Code** ([sub-agents](https://code.claude.com/docs/en/sub-agents)): `.claude/agents/` and `~/.claude/agents/` (recursive), `--agents` JSON, plugin agents. frontmatter `name` (up to 256 chars), `description`, `tools`, `disallowedTools`, `model` (`sonnet`/`opus`/`haiku`/`inherit`/id), `permissionMode`, `maxTurns`, `skills`, `mcpServers`, `hooks`, `memory`, `background`, `effort`, `isolation`, `color`. built-ins Explore, Plan, general-purpose. invoked through the `Agent` (formerly `Task`) tool.

**EvenDeeper:** `claude-mode/src/agents.ts` reads `<root>/.claude/agents/*.md` and `.evendeeper/agents/*.md` (not recursive, `agents.ts:121`) and `$DSH_HOME/agents`, parses `name`, `description`, `tools` (mapped from Claude names, `agents.ts:29-60`) and `model` only when written as `provider/model`; Claude aliases silently inherit (`agents.ts:88-92`). names are capped at 32 lowercase chars (`agents.ts:46`). `disallowedTools`, `permissionMode`, `maxTurns`, `skills`, `mcpServers`, `hooks`, `effort`, `isolation`, `background` are ignored. the tool is called `agent` with types `explore`, `plan`, `worker`, `general` (`claude-mode/src/index.ts:514-527`), not `Agent`/`Task` with `Explore`/`Plan`/`general-purpose`.

the larger problem: `claude-mode` is mounted only in the Claude preset of the web and SDK bundles (`packages/bundle/web-app/presets/claude.patch.yml:131`, `sdk-preset/presets/claude.patch.yml:132`), which is not the default selection, and not in headless. in every other surface `.claude/agents` is never read and the delegation tool is the generic `subagent`. live check: headless exposed `subagent` and `subagent_fork`, no `agent` tool, and `bar` was never offered (section 10).

**severity:** blocking (not loaded outside one non-default preset), degrades (frontmatter, names).

**fix:** split the agent catalog out of claude-mode into a small plugin mounted in the base bundle that feeds custom types to the standard `subagent` tool; read `maxTurns` into the existing step budget (`subagent/src/step-budget.ts`), `disallowedTools` into the tool restriction, `model` through the alias table; make the scan recursive; lift the name cap to 256. effort: 2 days.

## 7. memory (CLAUDE.md)

**Claude Code** ([memory](https://code.claude.com/docs/en/memory)): managed `C:\Program Files\ClaudeCode\CLAUDE.md` (and macOS/Linux paths), user `~/.claude/CLAUDE.md`, project `./CLAUDE.md` or `./.claude/CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules/*.md`, auto memory under `~/.claude/projects/<project>/memory/`. loads CLAUDE.md and CLAUDE.local.md from cwd and every ancestor up to (not including) the filesystem root; subdirectory files load when Claude touches files there. `@path` imports resolve relative to the importing file, up to 4 hops, not inside code. HTML comments stripped. AGENTS.md is only a fallback when no CLAUDE.md exists. `/memory` edits.

**EvenDeeper:** loads `AGENTS.md`, `CLAUDE.md`, `EVENDEEPER.md` plus their `.local.md` overlays (`agent-instructions/src/config.ts:12-13`) in every directory from the project root (nearest `.git`) down to cwd (`files.ts:427-436`), and subdirectory files on first touch, which matches the nested behaviour. differences:

- ancestors above the git root are not read (`files.ts:429` walks `ancestorChain(projectRoot, cwd)`), so a `~/work/CLAUDE.md` shared by several repos is lost.
- `.claude/CLAUDE.md` is not a candidate (candidates are bare file names, `config.ts:137-140` rejects paths).
- user memory is `$DSH_HOME/AGENTS.md` and `~/.agents/AGENTS.md`, not `~/.claude/CLAUDE.md` (`render.ts:141`, `files.ts:116`).
- **`@imports` are not expanded** (no import handling anywhere in the package). live check: the model received `@docs/extra.md` as literal text and had to read the file with a tool (section 10). a model that does not take the hint never sees the imported rules.
- no managed CLAUDE.md, no `.claude/rules/`, no `claudeMdExcludes`, no HTML comment stripping, no auto-memory folder (memory saving is prompt-only to `EVENDEEPER.local.md`, `docs/CHANGES-FROM-DSH.md:51`).
- AGENTS.md and CLAUDE.md both load when both exist; Claude Code loads AGENTS.md only as a fallback. harmless unless they conflict.
- `/memory` does not exist; the desktop has Settings → Instructions.

**severity:** blocking (`@imports`, user file location), degrades (ancestors above git root, `.claude/CLAUDE.md`, rules).

**fix:** add an import pass in the render step: for each loaded file, expand `@path` tokens outside code spans and fences, resolving relative to the file, depth 4, cycle-safe, through the same bounded reader (`agent-instructions/src/files.ts` `readBounded`, new `imports.ts`). add `~/.claude/CLAUDE.md` as a user-global root and `.claude/CLAUDE.md` as a project candidate (allow one subdirectory segment in candidates). walk ancestors above the git root for user-owned directories. effort: 1.5 days for imports, 1 day for the rest.

## 8. MCP

**Claude Code** ([mcp](https://code.claude.com/docs/en/mcp)): scopes local (`~/.claude.json` per project), project (`.mcp.json`), user (`~/.claude.json`), plugin, managed (`managed-mcp.json`). `${VAR}` and `${VAR:-default}` in command, args, env, url, headers; an unset variable without default loads with the literal text and a warning. transports stdio, http, sse (deprecated, still accepted), ws. OAuth through `/mcp`. resources via `@server:uri` mentions, prompts as `/mcp__server__prompt`. `-p` loads project servers without prompting; interactive asks once. `claude mcp add/list/remove/get`, `--mcp-config`, `--strict-mcp-config`.

**EvenDeeper** (`mcp-manager/src/claude-servers.ts`): reads `mcpServers` from `$DSH_HOME/settings.json` (user) and from `<root>/.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json` (project) (`:195-200`). `${VAR}` and `${VAR:-default}` are supported (`:99-115`) but an unset variable **throws** and the server is skipped (`:113`). transports: stdio and http only; `"type": "sse"` is rejected with an error (`:163-164`), `ws` unknown. project servers need `enableAllProjectMcpServers`/`enabledMcpjsonServers` in the user file or an approval prompt per session (`:263-269`, `:275-294`); under `--approval-policy never` the approval resolves `rejected`, so **headless never starts an unapproved project server**, the opposite of `claude -p`. OAuth exists in `mcp-client/src/oauth.ts`. tool naming `mcp__<server>__<tool>` matches. `~/.claude.json` (where `claude mcp add` writes) is not read, so servers added with the Claude CLI do not appear. there is an `mcp-resources` package with resource tools; no `@server:resource` mention syntax and no MCP prompts as commands. no `--mcp-config` flag.

note that Claude Code does not read `mcpServers` from `settings.json` at all; EvenDeeper reading it there is harmless extra.

**severity:** blocking (`~/.claude.json` not read; sse rejected; headless refuses project servers), degrades (unset variable throws, no prompts/resources syntax).

**fix:** read `~/.claude.json` top-level `mcpServers` (user) and `projects[<root>].mcpServers` (local) (`claude-servers.ts:177-209`). accept `sse` by mapping to the client's SSE transport (or to streamable-http with SSE fallback, as Claude Code now does). keep the literal and warn on unset variables. in headless with approval `never`, auto-start project servers as `claude -p` does, or at least when `danger-full-access` is set. add `--mcp-config <file>` to headless. register MCP prompts as `mcp__server__prompt` commands. effort: 2 days.

## 9. output styles, status line, plugins, model aliases, headless, checkpoints

**output styles** ([output-styles](https://code.claude.com/docs/en/output-styles)): built-in Default, Explanatory, Learning, and others; custom `.claude/output-styles/*.md` and `~/.claude/output-styles`; `outputStyle` setting; `/output-style`. EvenDeeper: none (no reader for the key or the directories; `docs/CHANGES-FROM-DSH.md:376` lists it as a known gap). severity: degrades. fix: an `output-style` plugin that loads the markdown body into the persona slot of `system-prompt` and honours `keep-coding-instructions`. effort: 1 day.

**status line** ([statusline](https://code.claude.com/docs/en/statusline)): `statusLine: {type: "command", command, padding}` runs a script with a JSON blob (model, workspace, cost, context window, ...) on stdin. EvenDeeper: none; the CLI has no persistent TUI footer and the desktop has its own status UI. severity: cosmetic for desktop users, degrades for terminal users. fix: if an interactive CLI ever ships, run the command on each turn with the documented fields. effort: 1 day once a TUI exists.

**plugins and marketplaces** ([plugins](https://code.claude.com/docs/en/plugins)): `.claude-plugin/plugin.json` bundling skills, agents, hooks (`hooks/hooks.json`), `.mcp.json`, output styles; marketplaces; `/plugin`, `enabledPlugins`. EvenDeeper: has its own Cordis plugin system (`packages/boot/plugin-manager`) and the hooks bridge substitutes `${CLAUDE_PLUGIN_ROOT}` (`config.ts:86-91`) but nothing loads a Claude Code plugin directory or marketplace. severity: degrades (growing as more tooling ships as plugins). fix: a loader that, for each enabled plugin directory, registers its `skills/` as a skill root, `agents/` as an agent dir, `hooks/hooks.json` through the existing bridge with `pluginRoot` set, and `.mcp.json` through claude-servers. no marketplace client needed at first; accept `--plugin-dir`. effort: 2-3 days.

**model aliases** ([model-config](https://code.claude.com/docs/en/model-config)): `default`, `opus`, `sonnet`, `haiku`, `opusplan`, `sonnet[1m]`, plus `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`, `model` setting, `--model`, `/model`. EvenDeeper: model routes are `provider/model`; the `model` setting is ignored, headless has no `--model` (`startup.ts:88-98`), agent frontmatter aliases silently inherit (`agents.ts:90`). severity: degrades. fix: a configurable alias table (`opus`/`sonnet`/`haiku` → route, `opusplan` → plan-mode route + execution route) consulted by `--model`, the `model` setting and agent frontmatter, with `ANTHROPIC_DEFAULT_*_MODEL` honoured when the provider is Anthropic. effort: 1 day.

**headless** ([cli-reference](https://code.claude.com/docs/en/cli-reference), [headless](https://code.claude.com/docs/en/headless)): `claude -p`, `--output-format text|json|stream-json`, `--input-format stream-json`, `--resume <id>`, `--continue`, `--allowedTools`, `--disallowedTools`, `--permission-mode`, `--max-turns`, `--append-system-prompt`, `--system-prompt`, `--model`, `--mcp-config`, `--settings`, `--add-dir`, `--verbose`. EvenDeeper `dsh headless` (`startup.ts:88-98`): `--json` (its own NDJSON event schema, not Claude's `system/init` / `assistant` / `result` messages), `--session-id` (≈ `--resume`), `--permission-mode` (preset names), `--approval-policy`, `--add-dir`, `--max-steps` (≈ `--max-turns`), `--max-tokens-total`, `--timeout`, stdin via `-`. missing: `-p` spelling, text/json/stream-json selection, stream-json input, `--continue`, `--allowedTools`/`--disallowedTools`, `--append-system-prompt`/`--system-prompt`, `--model`, `--mcp-config`, `--settings`. also headless runs without the EvenDeeper persona, skills catalogue parity and continuation (`docs/CHANGES-FROM-DSH.md:204`). severity: blocking for CI scripts written against `claude -p`. fix: add the flags as thin mappings (`--allowedTools` → configured allow rules plus a tool restriction, `--disallowedTools` → deny, `--append-system-prompt` → system-prompt suffix, `--continue` → latest session for cwd, `--model` → alias table) and an `--output-format` that emits Claude-shaped `json` and `stream-json` alongside the native `--json`. effort: 2-3 days.

**checkpoints and rewind** ([checkpointing](https://code.claude.com/docs/en/checkpointing)): every prompt checkpoints Claude's file edits; `/rewind` or Esc Esc restores code, conversation or both. EvenDeeper: conversation rewind exists as a child session (`SessionOrigin = 'rewind'`, `packages/core/session/src/types.ts:154`), and `/timeline` imports task-tree checkpoints, but i found no restore of file edits. severity: degrades. fix: snapshot pre-edit contents in the `edit`/`write`/`apply_patch` tools per turn (the `workspace-changes` recorder already observes mutations, `packages/deliverables/workspace-changes/src/index.ts:183-192`) and offer "restore code" on the rewind action. effort: 2-3 days.

## 10. live check

one headless run (the model server was short on RAM; the first nine requests failed with `SERVER` and the tenth went through, so there was exactly one model step before the 280 s wrapper timeout). setup in a fresh git repo with fresh `DSH_HOME`:

- `.claude/settings.json` with `permissions.allow` `["Bash(echo:*)","Read"]`, `deny` `["Read(./secret.txt)","Bash(curl:*)"]`, `defaultMode: acceptEdits`, `additionalDirectories`, `env: {CFG_ENV_PROBE}`, `model: sonnet`, `outputStyle: Explanatory`, and hooks on SessionStart, UserPromptSubmit, PreToolUse (`Bash|Read`), Stop, PreCompact, SessionEnd, each running a node script that appends stdin to a log;
- `$DSH_HOME/settings.json` with `trustedProjects` listing the repo (without it no project hook runs);
- `CLAUDE.md` containing a rule and `@docs/extra.md`; `docs/extra.md` with a second rule;
- `.claude/commands/foo.md` using `$ARGUMENTS`, `.claude/agents/bar.md`, `.claude/skills/hello/SKILL.md`.

prompt: `/foo bar`, then state both rules, `echo` the env variable, read `secret.txt`, list subagent types and skills.

| what | result |
| --- | --- |
| SessionStart hook | ran; stdin had `session_id`, `hook_event_name`, `source: "startup"`, `cwd`; `transcript_path: ""`; no `permission_mode` |
| UserPromptSubmit hook | ran with the prompt; exit 0, decision pass |
| PreToolUse hook on `read` | invoked with matcher `Bash|Read`, but the hook process ended with exit 143 after 0.5 s and wrote nothing; the tool ran anyway (non-blocking). cause not diagnosed; worth a focused test, because if a terminated PreToolUse hook is treated as "pass" a blocking hook can be skipped silently |
| PreToolUse on the denied `read secret.txt` | no hook invocation: the deny rule refused the call first. Claude Code runs PreToolUse before the permission check |
| `Read(./secret.txt)` deny | honoured: `PERMISSION_RULE_DENIED` |
| `CLAUDE.md` | loaded |
| `@docs/extra.md` import | not expanded; the model saw the literal line and read the file itself |
| `/foo bar` custom command | not expanded; the model said it was not a known command |
| `.claude/skills/hello` | not in the skill list (only bundled skills were listed) |
| `.claude/agents/bar` | not offered; headless tools were `subagent` and `subagent_fork`, no `agent` tool |
| `env` from settings | the `echo` call started when the run timed out; the code has no reader for `env`, so it would have been empty |
| `defaultMode`, `model`, `outputStyle`, `additionalDirectories` | ignored (no reader) |
| Stop, PreCompact, SessionEnd hooks | Stop not reached before timeout; PreCompact and SessionEnd are unsupported events |

## prioritized gap list

| priority | gap | severity | files | effort |
| --- | --- | --- | --- | --- |
| P0 | read `~/.claude/settings.json`, `~/.claude/CLAUDE.md`, `~/.claude/skills`, `~/.claude/agents`, `~/.claude/commands`, `~/.claude.json` (user scope) in addition to `$DSH_HOME` | blocking | new settings service; agent-instructions `files.ts`, skill-filesystem `index.ts:381`, claude-mode agents, claude-servers | 2 days |
| P0 | replace hand-edited `trustedProjects` with a one-time trust prompt (desktop) and a `--trust` flag (headless) | blocking | hooks-claude-code `index.ts:352-373`, tool-permission-rules `index.ts:200-224` | 1 day |
| P0 | custom slash commands from `.claude/commands` with `$ARGUMENTS`, `` !`cmd` ``, `@file`, `allowed-tools` | blocking | tool-skill, skill-filesystem (treat as user-only skills) | 2 days |
| P0 | `@imports` in CLAUDE.md (relative, depth 4, not in code) | blocking | agent-instructions new `imports.ts` | 1.5 days |
| P0 | `.claude/skills` project root | blocking | skill-filesystem `discover.ts:183` | 0.5 day |
| P0 | custom agents loaded in every surface, not only the Claude preset | blocking | split claude-mode `agents.ts` into a base-bundle plugin feeding `subagent` | 2 days |
| P0 | allow rules that actually grant, and Claude permission-mode names (`default`, `acceptEdits`, `plan`, `bypassPermissions`, `dontAsk`) for `--permission-mode` and `permissions.defaultMode` | blocking | tool-permission-rules `index.ts:251-262`, permission-presets, headless `startup.ts` | 2 days |
| P0 | hooks on Windows run in Git Bash by default (pwsh opt-in via `shell`) | blocking | hooks-claude-code `index.ts:424`, base bundle git-bash row | 1 day |
| P0 | `stop_hook_active` and a Stop continuation cap | blocking | hooks-claude-code `index.ts:539-547`, `:622` | 0.5 day |
| P1 | `mcp__server` / `mcp__server__*` rules and `WebFetch(domain:...)` rules | blocking | tool-permission-rules `rules.ts:214`, `:325`, new domain subject | 1 day |
| P1 | settings `env` applied to shells and MCP children; `model` through an alias table; warn on unknown keys | blocking/degrades | new settings service, shell-env, claude-mode agents | 1.5 days |
| P1 | missing hook events: PreCompact, PostCompact, SessionEnd, Notification, PostToolUseFailure | degrades | hooks-claude-code `config.ts:11`, `index.ts` | 1.5 days |
| P1 | hook output semantics: plain stdout as context, `permissionDecision: allow` grants, `continue: false`, `systemMessage`, `updatedInput`, `transcript_path`, `permission_mode`, parallel run and dedupe | degrades | hooks-claude-code `index.ts:395-457`, hook-protocol | 2 days |
| P1 | diagnose PreToolUse hook terminated with exit 143 during the live run | unknown, possibly blocking | hook-protocol `runner.ts`, shell executor | 0.5 day |
| P1 | MCP: read `~/.claude.json`, accept `sse`, warn not throw on unset variables, start project servers in headless like `claude -p`, `--mcp-config` | blocking | claude-servers `:99-209`, headless startup | 2 days |
| P1 | headless flags: `-p`, `--output-format text/json/stream-json`, `--input-format stream-json`, `--continue`, `--allowedTools`, `--disallowedTools`, `--append-system-prompt`, `--system-prompt`, `--model` | blocking for CI | bundle/headless `startup.ts`, `json-stream.ts` | 2-3 days |
| P2 | path rule anchors (`~/`, `/` settings-relative, any-depth bare names, Windows `//c/` form), `!` negation, wrapper/env-prefix stripping, trailing ` *` | degrades | tool-permission-rules `rules.ts`, `shell.ts` | 1.5 days |
| P2 | memory: ancestors above the git root, `.claude/CLAUDE.md`, `.claude/rules/`, managed CLAUDE.md, HTML comment stripping, `/memory` | degrades | agent-instructions | 1.5 days |
| P2 | agent frontmatter: `disallowedTools`, `maxTurns`, `permissionMode`, `skills`, `effort`; recursive scan; 256-char names | degrades | claude-mode `agents.ts` | 1 day |
| P2 | skill frontmatter: `allowed-tools`, `model`, `context: fork`, `arguments`, `when_to_use` | degrades | skill-filesystem `index.ts:1080-1165` | 1 day |
| P2 | Claude Code plugin directories (`--plugin-dir`, `enabledPlugins`) feeding skills, agents, hooks, MCP | degrades | new loader reusing the bridges | 2-3 days |
| P2 | managed/enterprise settings files and `managed-mcp.json` | degrades (enterprise blocking) | settings service | 1 day |
| P2 | output styles (`outputStyle`, `.claude/output-styles`, `/output-style`) | degrades | new plugin on system-prompt | 1 day |
| P2 | built-in commands: `/init`, `/memory`, `/mcp`, `/hooks`, `/status`, `/context`, `/cost`, `/add-dir`, `/agents` | degrades | thin commands over existing services | 2-3 days |
| P2 | file restore on rewind (checkpoints) | degrades | edit/write tools, workspace-changes | 2-3 days |
| P2 | status line command | cosmetic until a TUI exists | CLI | 1 day |

P0 total is about 12 days; P1 about 12 days; P2 about 18 days.

## Status

what changed after this audit, and what is still open. details and test counts are in `research/TUNING.md` P-C1 to P-C8.

| finding | state |
|---|---|
| user file in the wrong place | `~/.claude` (or `$CLAUDE_CONFIG_DIR`) is read beside `$DSH_HOME`: CLAUDE.md, skills, commands, settings hooks, settings env, `~/.claude.json` MCP servers. off with `DSH_CLAUDE_USER_CONFIG=0`. |
| `.claude/skills`, `.claude/commands` | discovered; commands namespaced by subfolder (`/ops:deploy`), `$ARGUMENTS`/`$1`, `` !`cmd` `` through the shell tool and its approvals, `@file` through `read`. |
| `@imports` in CLAUDE.md | done: relative, `~/`, absolute, 5 levels, cycle-safe, not in code. |
| `env` | applied to the process at launch, so tool processes and MCP stdio children inherit it (credential names are scrubbed for children as before). an exported variable still wins. |
| hooks | user layer from `~/.claude/settings.json`; SessionEnd, PostToolUseFailure, PreCompact, Notification added (11 of 30); `stop_hook_active` and a continuation cap; `permission_mode`; `transcript_path` for uncompressed logs; `continue:false`, `systemMessage`, plain-stdout context; failures, kills and timeouts warn and continue; Git Bash on Windows when the hook is unconfined; hooks run under the Session's sandbox policy. |
| headless flags | `-p`, `--output-format`, `--resume`, `--continue`, `--max-turns`, `--model`, `--append-system-prompt`, `--disallowedTools`. |
| MCP | `~/.claude.json` user and local scopes, `${VAR:-default}`, literal-with-warning for unset variables. |

still open:

- `sse` MCP transport: mcp-client only has stdio and streamable HTTP. adding it touches the client, the connector UI and egress checks.
- `updatedInput` on PreToolUse: `PreToolDecision` has no argument rewrite (core/tools owns it).
- `~/.claude/agents`: the agent roster lives in claude-mode (`userAgentsDir`), owned elsewhere.
- `allowed-tools` and `model` in command frontmatter are recorded but not honoured; they need allow-grants and the model alias table (section 8).
- `argument-hint` does not reach the `/` menu (the remote skill list has no field for it), and the client chip does not style `a:b` names.
- an edit to a file pulled in by `@import` does not refresh instructions until the importing file changes.
- headless shows no logger warnings, so a hook failure there is only visible in the session log (`hook/result`).
- `--continue` picks the newest created Session in the directory; the session list has no last-activity time.
- managed settings, `model`, `outputStyle`, `statusLine` and the other ignored keys from section 1 are unchanged.

### plan: permission modes, trust prompt, allow-grants

these wait for the tool-permission-rules work in flight; nothing here is implemented.

1. **`~/.claude/settings.json` permissions.** `tool-permission-rules` takes one `settingsPath`. add a list (`settingsPaths`, lowest first) and concatenate deny/ask/allow across them, with `~/.claude/settings.json` before `$DSH_HOME/settings.json`; the bundle passes `!!js claudeUserHome()`. a second plugin row would also work but would evaluate allow partial matches separately, so one list is better.
2. **mode names.** accept `default`, `acceptEdits`, `plan`, `bypassPermissions`, `dontAsk` (and `auto` as an alias of the current auto preset) in `--permission-mode`, in `permissions.defaultMode`, and in the session picker; map them onto presets: default → workspace-write + ask; acceptEdits → workspace-write with edits granted and shell asking (new preset); plan → plan mode on; bypassPermissions → danger-full-access + never; dontAsk → ask turned into deny. the hooks bridge already reports `permission_mode` with these names, so it would read the preset instead of guessing from sandbox + approval.
3. **allow-grants.** a full allow-rule match returns a `grant` that tells the approval layer to skip its prompt for that call (today allow only means "not denied"). in `default` mode, shell and write tools that no rule matches ask. headless `--allowedTools` would then add session-scoped allow rules instead of warning.
4. **trust prompt.** a first-run question per project root ("trust this folder's hooks, MCP servers and settings env?"), written to `trustedProjects` in `$DSH_HOME/settings.json` (the hooks bridge already reads it). headless keeps today's rule: only listed roots run project hooks, and project MCP servers wait for `enabledMcpjsonServers`. project `env` is applied today without trust, the same as the project `.env`; once the prompt exists it should be gated the same way.
