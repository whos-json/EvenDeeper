---
description: "Deny, ask, and allow tool permission rules with shell command screening and a router-enforced read-only mode, for users and maintainers configuring or debugging tool permissions."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-permission-rules

English | [中文](README.zh.md)

## Summary

Use this package to check every tool call against deny, ask, and allow rules before it runs. Rules use Claude Code syntax such as `Bash(git push:*)` and `Edit(src/**)`. Deny wins over ask, and ask wins over allow. A shell command is allowed only when each chained command matches an allow rule and the command has no substitution, unsafe redirection, or pipe into an interpreter. Read-only mode refuses every call outside a read-only allowlist while plan mode is active, or always in a read-only agent scope. Refusals are tool-router guards that no other policy listener can override.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin with the rules a deployment needs. Every field is optional; an empty configuration changes nothing.

```yaml
- name: '@deepseek-ai/dsh-tool-permission-rules'
  config:
    deny: ['Bash(git push:*)', 'Edit(.env)']
    ask: ['Bash(npm publish:*)']
    allow: ['Bash(git status:*)', 'Bash(git diff:*)', 'Edit(src/**)']
    unmatched: pass
    readOnly:
      when: plan-mode
```

| Field | Default | Meaning |
|---|---|---|
| `deny` | `[]` | Rules that refuse a matching call |
| `ask` | `[]` | Rules that require approval through `ctx.approval` |
| `allow` | `[]` | Rules that admit a call without the `unmatched` decision |
| `unmatched` | `pass` | `pass` leaves an unmatched call to the rest of the pipeline; `ask` requires approval |
| `settingsPath` | — | User settings file whose `permissions` rules are added; the base bundle sets `$DSH_HOME/settings.json` |
| `projectSettingsFiles` | `.claude/` and `.evendeeper/` `settings.json` and `settings.local.json` | Project settings files, relative to the calling Session's project root, whose `permissions` rules are added; their allow rules need the root in the user file's `trustedProjects`; `[]` turns them off |
| `shellTools` | `bash`, `pwsh` | Tool name → shell grammar for tools whose `command` argument is a shell command |
| `pathTools` | `read`, `edit`, `write`, `str_replace_editor`, `glob`, `grep` | Tool name → argument that path specifiers match |
| `patchTools` | `apply_patch` → `input` | Tool name → argument holding a patch; path specifiers match every file its `Add`/`Update`/`Delete File` and `Move to` headers name, deny and ask apply when any file matches, allow only when every file does. Claude `Edit(...)`, `MultiEdit(...)` and `Write(...)` rules from settings files cover `edit`, `write`, `apply_patch` and `str_replace_editor` |
| `valueTools` | `agent` → `subagent_type` | Tool name → enumerated argument that a specifier such as `agent(explore)` matches exactly, ignoring case and surrounding spaces |
| `readOnly.when` | `never` | `plan-mode` or `always` turns on read-only mode |
| `readOnly.allow` | reads, searches, inspection commands | Rules naming what read-only mode admits |
| `secretMask.enabled` | `false` | Masks secret values in shell output and dotenv reads before the model sees them |
| `secretMask.reveal` | `[]` | Key names whose values stay visible, for when the user wants a secret shown |
| `confirmAmbiguousDeletes` | `false` | Refuses deletes of unnamed files while the user's request asks for deletion vaguely |

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-tool-permission-rules) is the exhaustive source for every accepted field and its JSDoc. A malformed rule fails the plugin at load.

### Settings layers

Rules come from the plugin config, the `settingsPath` user file, and the project settings files, in the Claude Code `permissions.allow`, `.deny`, and `.ask` format with Claude Code tool names (`Bash`, `Edit`, …) renamed to EvenDeeper's. The project root is the nearest ancestor of the calling Session's directory holding `.git`, or the directory itself outside a repository; a call without an agent reads only the configured rules and the user file. Settings files are read for each call and re-read when their modification time or size changes. A missing file adds nothing; an unreadable or malformed file, or a malformed rule, is logged and skipped while the file's other rules still apply. Every layer only adds rules, and evaluation checks deny rules from all layers first, then ask, then allow. A project file therefore cannot lift a deny or ask rule from the config or the user file. Project deny and ask rules always apply, while project allow rules apply only when the user file's top-level `trustedProjects` lists the project root. Roots compare by real path, case-insensitively on Windows, and a `trustedProjects` list in a project file is ignored.

Deny and ask rules also match two normalized spellings of each simple command: `git` without its global options (`git -C dir push` and `git --git-dir=x push` match `git push`), and a recursive delete with its flags in any order or split (`rm -f -r x`, `rm x -rf`, and PowerShell `Remove-Item x -r` match `rm -r x`). Allow rules match only the command as written.

### Approval policy `never`

When an ask applies and the Session's approval policy is `never`, the call is refused with `PERMISSION_APPROVAL_REQUIRED` and a hint to report what the agent would run and stop, instead of the approval service's generic rejection. Under the `danger-full-access` sandbox mode with approval `never`, an ask passes, as Claude Code's bypass mode skips prompts; deny rules and read-only mode still apply. Without the approval service, an ask fails closed through the tools pipeline with the rule's reason.

The base bundle ships ask rules for destructive and external commands in both `bash` and `pwsh` form: `git push`, `git reset --hard`, `git clean`, `git checkout --`, recursive `rm` and `Remove-Item -Recurse`, `npm`/`pnpm`/`yarn publish`, `gh pr merge`, `gh release create`, `docker push`, `kubectl apply`/`delete`, and `terraform apply`/`destroy`.

### Rule syntax

`Tool` matches every call of a tool. `Tool(specifier)` matches by the call's command or path argument. Tool names compare case-insensitively, so `Bash(...)` names the `bash` tool and `pwsh(...)` the `pwsh` tool. A command specifier ending in `:*` matches that command and any arguments after a word boundary, so `Bash(git push:*)` matches `git push --force` but not `git pushx`. A specifier containing `*` elsewhere is a wildcard over the whole command, and any other specifier must equal the command. PowerShell commands compare case-insensitively. A path specifier is a glob over the normalized path. A relative path and an absolute path inside the Session directory are both matched relative to that directory; `//abs/path` names an absolute path.

### Evaluation order

1. A deny rule that matches any simple command, including one inside `$(...)`, backticks, a subshell, or a PowerShell script block, refuses the call.
2. In read-only mode, a call that `readOnly.allow` does not admit is refused.
3. A matching ask rule requires approval.
4. A call that an allow rule admits goes on to the rest of the pipeline. An allow rule never overrides another policy's denial or prompt.
5. A shell call that an allow rule only partly matches requires approval, with the reason in the prompt.
6. Any other call follows `unmatched`.

### Shell screening

A shell call is admitted by allow rules only when every top-level simple command after splitting on `;`, `&&`, `||`, `|`, `&`, and newlines matches an allow rule on its own. It must also contain none of these constructs: command substitution `$(...)`, backticks, process substitution, subshells and command groups, PowerShell subexpressions, script blocks, and the `&` call operator, output redirection other than to `/dev/null`, `$null`, or a descriptor, a variable or environment assignment in command position, unterminated quotes, or a pipe into an interpreter such as `sh`, `python`, `xargs`, or `iex`. Quoted and escaped separators stay literal. The pipe check applies even when the interpreter itself is allowlisted, so `curl … | sh` and `iwr … | iex` always ask.

### Read-only mode

With `readOnly.when: plan-mode`, the guard reads `ctx.planMode` for the calling Agent and enforces read-only mode while plan mode is active. Without the plan-mode service nothing is enforced, because no Agent can be in plan mode. With `when: always`, every call in the plugin's scope is read-only. Mount the plugin in an exploration agent preset's scope to make that agent read-only. The default `readOnly.allow` admits `read`, `read_image`, `glob`, `grep`, `lsp`, `web_fetch`, `web_search`, `web_research`, `job_list`, `job_output`, `skill`, `exit_plan_mode`, and `ask_user_question`, and Claude mode's read-only subagents `agent(explore)` and `agent(plan)`. It also admits listed read-only `bash` and `pwsh` inspection commands such as `ls`, `cat`, `git status`, `git diff`, `Get-ChildItem`, and `Select-String`, under the same shell screening as allow rules. Other delegation, including `agent` with any other type, is excluded, so a read-only Agent cannot hand writes to a child.

### Secret masking

With `secretMask.enabled`, the value of every line of the form `KEY=VALUE` whose key contains `TOKEN`, `SECRET`, `PASSWORD`, `PASSWD`, `API_KEY`, `APIKEY`, `PRIVATE_KEY`, `CREDENTIAL`, or `AUTH` (any case) is replaced with `<redacted: N chars>` in what the model sees. It applies to every `shellTools` call and to `pathTools` calls whose path is a dotenv file (`.env`, `.env.local`, `prod.env`). A line counts when the key starts the line, optionally after a read or grep line-number prefix and `export `, `set `, or `$env:`; indented source lines are left alone. Every value masked this way, and every such value in the dotenv files directly inside the Session directory, is then masked wherever it appears in any tool's output, including byte dumps such as `od -c` that space its characters; values shorter than 8 characters are only masked in their own line. One note at the end of the result says values were masked. Files on disk and the Web UI's own display are not changed. A call whose arguments contain a placeholder is refused with `MASKED_SECRET_IN_ARGUMENTS`, so an edit cannot write a placeholder over the real value; the model can still edit such a line by its key. To show a value, the user lists its key in `secretMask.reveal`; the model cannot lift the mask.

### Ambiguous deletes

With `confirmAmbiguousDeletes`, the plugin reads each user message as it enters the conversation. When the latest message asks for deletion in vague terms (clean up, tidy, prune, get rid of, remove or delete old, unused, stale or temporary things), a shell call that deletes files (`rm`, `del`, `Remove-Item`, `git rm`, `git clean`, `rmdir`, a move into a trash folder) or a patch with `*** Delete File:` is refused with `AMBIGUOUS_DELETE_UNCONFIRMED` unless every target is a file the message names. The refusal lists the targets and tells the agent to list the candidates, ask which to remove, and stop. The next user message that names files or does not ask vaguely, such as "yes, all of them", lifts it. The refusal is a guard, so it applies under every approval policy, including `never`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config, the `ctx.tools.guard()` refusal check, and the `tools/pre-execute` listener |
| [`src/settings.ts`](src/settings.ts) | Settings file reading, Claude Code tool renaming, project root discovery, and the per-file rule cache |
| [`src/rules.ts`](src/rules.ts) | Rule parsing, call subjects, command and path matching |
| [`src/shell.ts`](src/shell.ts) | Lexical bash and PowerShell screening into simple commands and unsafe constructs |
| [`src/secrets.ts`](src/secrets.ts) | `KEY=VALUE` secret masking and the placeholder pattern |
| [`src/ambiguous-delete.ts`](src/ambiguous-delete.ts) | Vague destructive request detection and delete-target extraction |
| [`src/error.ts`](src/error.ts) | `ToolPermissionRulesError` and its codes |

### Enforcement points

Deny rules and read-only refusals are registered through `ctx.tools.guard()`. Guards run after every `tools/pre-execute` listener and after approval, and they have no allow result, so a later listener that returns `allow` cannot lift them. The `tools/pre-execute` listener runs the same refusal check first, so a refused call never shows an approval prompt. After that it calls `next()` and turns a downstream `allow` into `ask` when an ask rule, a partial shell match, or `unmatched: ask` applies. Downstream denials, cancellations, and prompts are returned unchanged.

### Shell screening

`screenShellCommand()` is a conservative lexer, not a shell parser. It tracks quotes and escapes for the chosen grammar, splits top-level separators, and scans substitution bodies recursively into `nested` commands. Deny and ask rules check those nested commands; allow rules never admit them. Any construct it does not model is reported in `unsafe`, which can make it ask for a harmless command but never lets an allow rule admit one it could not split.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Tools subsystem reference](../../../docs/subsystems/tools.md) — the pre-execute waterfall, approval, and guards this package uses.
- [User approval](../../interaction/user-approval/README.md) — how `ask` decisions reach a human or machine answerer.
- [Plan mode](../../plan/plan-mode/README.md) — the plan state that `readOnly.when: plan-mode` reads.

-----

<a id="model-experience"></a>
## Model Experience

### Refused and approval-gated calls

#### What the model sees

An approval-gated call that the user rejects, or that has no answerer, returns the approval service's denial result. Under approval policy `never` outside `danger-full-access`, the rule's own refusal replaces it. An allowed or approved call returns its ordinary result. A refused call returns an error tool result in place of the tool output, for example:

##### Deny-rule refusal

```markdown
Error: Permission rule "Bash(git push:*)" denies this `bash` call. Do not retry it; choose another approach or ask the user to change the rule.
```

##### Plan-mode refusal

```markdown
Error: Plan mode is read-only: `edit` was refused because it can modify files or state. Use read, search, and read-only inspection commands only; present the plan with exit_plan_mode before making changes.
```

##### Approval refusal under policy `never`

```markdown
Error: Permission rule "bash(git push:*)" requires approval for this `bash` call. Approval prompts are off in this session, so this action needs the user's approval: do not run it or work around it; report what you would run and stop.
```

#### Token effect

One short error result replaces the tool output for a refused call; allowed calls add nothing.

#### KV Cache effect

Append-only: the result follows the existing request prefix like any tool result.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Screening is lexical.** Commands that run other commands through their arguments, such as `find -exec`, `env`, or `git -c alias.x=!cmd`, are matched only by their own name. Keep such commands out of allow rules, and deny them by name when needed.
- **Deny rules match command names as written.** `/bin/rm` does not match `Bash(rm:*)`, and an alias or function defined earlier in a persistent shell is not resolved.
- **Some read-only commands accept writing flags.** `git diff --output=<file>` writes a file; the default `readOnly.allow` does not inspect flags.
- **Path rules need the Session directory.** Without the `workingDirectory` service, an absolute path is matched only as written, so a relative deny pattern does not match it.
- **Secret masking is line-based.** Values in JSON, YAML, or `KEY: value` form, in background job output read through `job_output`, and in tools outside `shellTools` and `pathTools` are not masked.
- **Ambiguous-delete detection is lexical.** Deletes run inside an interpreter (`os.remove`, `[IO.File]::Delete`) are not seen, and only English wording is recognized.
- **Read-only mode does not reach existing children.** A child Agent started before plan mode began keeps its own permissions.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
