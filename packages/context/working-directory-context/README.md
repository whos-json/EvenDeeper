---
description: "Required runtime context that names the Session's working directory in every model request, plus an optional platform, OS version, shell and git environment entry, for users and maintainers composing the directory service."
kind: "package-reference"
---

# @deepseek-ai/dsh-working-directory-context

English | [中文](README.zh.md)

## Summary

`dsh-working-directory-context` tells the model which directory it works in. Every request of an Agent carries the required runtime-context line `Current working directory: "<path>".`, which stays when optional runtime context is off and never enters the system prompt. Before each request the plugin validates the Session's directory through [`dsh-working-directory`](../../session/working-directory/README.md), so a directory that disappeared is replaced by the original project first. With `environment: true` it also adds an optional entry naming the platform, the OS version, the shell tool and a Claude Code style git snapshot taken at session start. The Claude agent preset mounts a second instance with the entry on, which shadows the deployment instance for that preset's agents. The `dsh-base` and `dsh-sdk-minimal` bundles mount it beside the directory service with the environment entry off.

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

Mount this plugin in a composition with `@deepseek-ai/dsh-working-directory` and `@deepseek-ai/dsh-system-prompt`, the two services it injects. Without configuration it adds only the working-directory line.

```yaml
- name: '@deepseek-ai/dsh-working-directory-context'
  config:
    environment: true
    gitTimeoutMs: 3000
    gitStatusLines: 10
    gitCommits: 5
```

| Field | Default | Meaning |
|---|---|---|
| `environment` | `false` | Add the optional `working-directory:environment` runtime-context entry: platform, OS version, shell tool and git snapshot |
| `gitTimeoutMs` | `3000` | Milliseconds each git command may run before the snapshot reports git as unavailable |
| `gitStatusLines` | `10` | Most `git status --short` lines the snapshot lists; the rest are counted |
| `gitCommits` | `5` | Recent commits the snapshot lists, newest first |

The environment entry is optional runtime context, so `includeRuntimeContext: false` on `dsh-system-prompt` removes it. Its text differs per machine and per checkout, so compositions with recorded golden output, such as the headless profile, leave it off.

The line names the directory `ctx.workingDirectory.get(session)` reports after validation. With the experimental [`dsh-tool-exec-host`](../../experimental/tool-exec-host/README.md) plugin and `allowHostSwitch: false`, an execution host that the Session selected is the Agent's only machine, and the line names the directory on that host instead.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design of the plugin; the observable behavior is covered in [Use this package](#use-this-package).

### Design concept

The plugin registers the required `working-directory:current` entry at the `WORKING_DIRECTORY` context order, 100, without variable interpolation, and a `system-prompt/assemble` listener with `prepend: true`, which makes it the outermost listener. For an assembly with an Agent, the listener awaits `ctx.workingDirectory.ensure(agent, signal)`, which may commit a recovery and queue its notice, runs the inner listeners, and then writes the entry with the current text: it adds the entry when an inner listener removed it and overwrites replaced text. Assemblies without an Agent carry no entry. Each assembly reads the optional `ctx.toolExecHosts` service through `ctx.get`, so the plugin has no runtime dependency on tool-exec-host.

With `environment: true`, the plugin also registers the optional `working-directory:environment` entry at the `ENVIRONMENT` context order, 105. The first assembly for a Session runs `git status --short --branch`, then `git symbolic-ref refs/remotes/origin/HEAD` (falling back to a local `main` or `master` branch) for the main branch and `git log -<gitCommits> --format="%h %s"` in the validated directory, each bounded by `gitTimeoutMs`, and keeps the resulting text until the Session's directory changes. An instance with the entry off leaves an entry another instance filled unchanged. The shell tool is the first of `bash` and `pwsh` that the Agent's tool registry exposes. A failed or timed-out `git status` yields the "not a git repository" line, and a failed optional query only drops its line; an aborted snapshot is retried by the next assembly. A Session with a selected execution host gets no environment text, because platform and git describe this process's machine.

Disposing the plugin removes the entries and the listener. An assembly that is in progress when the plugin is disposed rejects with `WorkingDirectoryError` `WORKING_DIRECTORY_UNAVAILABLE`.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: the context entry and the assembly listener |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these pages when the package-level contract is not enough.

- [Working directories](../../../docs/subsystems/working-directory.md) — directory selection, recovery, and model context.
- [`dsh-working-directory`](../../session/working-directory/README.md) — the directory service this plugin validates through and reads.
- [`dsh-tool-exec-host`](../../experimental/tool-exec-host/README.md) — execution-host selection and `allowHostSwitch`.
- [Context group map](../README.md) — sibling request-context packages.

-----

<a id="model-experience"></a>
## Model Experience

### Working directory context

#### What the model sees

One required runtime-context line for every request of an Agent, also when optional runtime context is off. `<path>` is the Session's directory, or the selected execution host's directory while `ctx.toolExecHosts` reports that the model cannot switch hosts. It is JSON-quoted and never interpolated, so `{{name}}` in a directory name stays literal, and a prompt-assembly transform cannot remove or replace the line. Only with `environment: true` and no selected execution host, one more optional runtime-context entry follows: `<platform>` is Node's `process.platform`, the OS version is Node's `os.version()` and `os.release()`, the shell clause is absent when neither `bash` nor `pwsh` is visible to the Agent, the main-branch line is absent when none is found, status lines beyond `gitStatusLines` become one `... and N more` line, a clean tree reads `Status: clean`, a repository without commits reads `Recent commits: none`, commit lines are cut at 120 characters, and a failed `git status` gives the second form.

##### Runtime-context line

```markdown
Current working directory: "<path>".
```

##### Environment entry

```markdown
Platform: <platform>. OS version: <version> <release>. Shell tool: <bash|pwsh>.
Is a git repository: yes.
Git snapshot at session start (not updated as you work):
Current branch: <branch>
Main branch: <main>
Status:
<git status --short lines>
Recent commits:
<short hash> <subject>
```

##### Environment entry without git

```markdown
Platform: <platform>. OS version: <version> <release>. Shell tool: <bash|pwsh>.
Is a git repository: no (or git is unavailable).
```

#### Token effect

One short line in each runtime-context snapshot; the environment entry adds up to about 20 short lines when enabled. A changed directory, a recovery, or a host selection that changes the named directory appends one snapshot; an unchanged directory adds nothing.

#### KV Cache effect

The line stays out of the system prompt, so the cached prefix is the same in every directory; a changed value appends one runtime-context snapshot after retained history. The environment text is computed once per Session directory, so it changes the snapshot only when the directory changes.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Missing original project** — when the Session's directory and the original project are both unavailable, `ensure` rejects and every model turn fails until a directory is [restored or selected](../../session/working-directory/README.md#known-limitations-and-deferred-work).
- **Local directory validated while an execution host is named** — the plugin calls `ensure` for the Session's local directory even while the line names an execution host's directory. A recovery records a `workspace-root/change` without `host`, which selects the local host, so the line and the following tool calls return to this machine.
- **Git snapshot is not refreshed** — the environment entry describes the checkout at the first assembly for a directory; commits and edits during the Session are not reflected, and the text says so.
- **Host directory not revalidated** — the line names the execution host's directory as the selection recorded it; nothing checks before a request that the directory still exists on that host.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
