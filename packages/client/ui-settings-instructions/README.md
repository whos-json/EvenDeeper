---
description: "The Instructions settings page: edit the user AGENTS.md and the current project's EVENDEEPER.md and EVENDEEPER.local.md over the instructionFiles Host Remote."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-instructions

English | [中文](README.zh.md)

## Summary

Open **Settings** and select **Instructions** to edit the instruction files the agent reads at the start of each session without leaving the client. The page edits exactly three files: **User instructions** (`$DSH_HOME/AGENTS.md`, every project), **Project instructions** (`EVENDEEPER.md` at the project root, shared and committed), and **Personal project memory** (`EVENDEEPER.local.md` at the project root, for one person). Each file saves on its own, and a save that would overwrite a change made on disk since the page loaded is refused with a **Reload** action.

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

The **Instructions** entry in Settings opens the page. Each file shows its label, its absolute Host path, a hint about its reach, and a monospace editor; a file that does not exist yet reads as empty and is created by **Save**. Typing marks the file with **Unsaved changes** and enables its **Save**; leaving Settings drops unsaved drafts. The project files belong to the Session shown in the main view: its project root is the nearest ancestor of the Session's workspace that contains `.git`, else the workspace itself. Without such a Session the page shows the user file alone.

When a file changed on disk after the page read it, **Save** writes nothing and says so; **Reload** reads every file again and replaces the drafts. A failed save for any other reason keeps the draft and says the file was not saved.

The Host half is loaded from the web-app bundle with one required setting:

| Field | Meaning |
|---|---|
| `userFile` | Absolute path of the user file; the bundle sets `!!js dshHomePath('AGENTS.md')`. |
| `maxBytes` | Inclusive UTF-8 byte cap on one file, for reads and writes; default 256 KiB. |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host half is `InstructionFiles`, a `TypertRemoteService` on the `instructionFiles` namespace with two methods. `read(sessionId)` returns the user file, plus the project and local files when `ctx.workspaceFiles.scopeOf` resolves the Session's workspace root. `write(sessionId, kind, text, expectedVersion)` derives the path from `kind` alone, so the client never names a path; it refuses an unknown kind (`gateway/bad-request`), text over the cap (`instruction-file/too-large`), and a project kind without a resolvable Session (`instruction-file/no-project`). The version is the SHA-256 of the file's bytes, empty for a missing file; a write whose `expectedVersion` differs from the current version returns `{ ok: false, reason: 'conflict', file }` with the current content. Writes go through `writeFileAtomic`, which creates the parent directory and replaces the file by rename. A file that is not UTF-8 reads as `instruction-file/not-text`.

The browser half registers the `instructions` entry in the `settings.section` slot. `InstructionsController` keeps the page snapshot (one draft per file) and calls the Remote; it reads the Session whose `mainView` retention is positive at each load. `InstructionsSection` reads on mount and renders each file inside a `SettingsForm` from `ui-primitives`, whose copy comes from this package's `settings.instructions` dictionary. The `instructionFiles` Remote is mounted by the `api-remotes` assembly; LiveShare classifies both endpoints as owner-only.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [agent-instructions](../../context/agent-instructions/README.md) — the loader that reads these files into the session context.
- [ui-settings](../ui-settings/README.md) — the `settings.section` slot the page registers into.
- [ui-primitives](../ui-primitives/README.md) — the settings form the page renders.
- [workspace-files](../../api/workspace-files/README.md) — the Session workspace resolution the Host half reuses.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package edits files on disk and registers no model surface; the agent-instructions loader owns what reaches the model.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Check and replace are two steps** — the version check and the replacing rename are not atomic, so a write by another program between them is overwritten.
- **Only the main-view Session** — the page edits the project files of the Session shown in the main view when it opens; another project needs that Session opened first.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
