---
description: "Optional runtime context with a ranked map of the working directory's files and their top-level declarations, after Aider's repo map, for users and maintainers tuning how fast a model orients in a repository."
kind: "package-reference"
---

# @deepseek-ai/dsh-repo-map

English | [中文](README.zh.md)

## Summary

`dsh-repo-map` gives the model a compact outline of the repository before its first tool call, so it spends fewer early steps on glob and read just to find its way around. The outline lists the working directory's files ranked by how often other files import or name them, each with its top-level declarations, cut to a character budget. It is rebuilt after a file tool creates, changes or deletes a file. The idea and the ranking by references come from [Aider's repository map](https://aider.chat/docs/repomap.html); this package uses regular expressions instead of tree-sitter and a reference count instead of a graph ranking, so it adds no dependency. `dsh-base` mounts it with `enabled: false`; [`research/uat/repomap.patch.yml`](../../../research/uat/repomap.patch.yml) turns it on.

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

Mount the plugin in a composition with `@deepseek-ai/dsh-working-directory` and `@deepseek-ai/dsh-system-prompt`. It registers nothing until `enabled` is true.

```yaml
- id: repo-map
  name: '@deepseek-ai/dsh-repo-map'
  config:
    enabled: true
    maxChars: 4000
```

| Field | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Register the `repo-map:outline` runtime-context entry; when false the plugin adds nothing |
| `maxChars` | `4000` | Character budget of the map text, header and trailer included; at least 200 |
| `maxFiles` | `2000` | Most files discovered, read and ranked; shallower paths are kept first |
| `maxSymbols` | `12` | Most declarations listed per file; the rest are counted as `+N more` |
| `refreshOnChange` | `true` | Rebuild the map before the next request after a file tool changed a file in the directory |
| `gitTimeoutMs` | `3000` | Milliseconds `git ls-files` may run before the directory walk is used |

The entry is optional runtime context, so `includeRuntimeContext: false` on `dsh-system-prompt` removes it. A Session with a selected execution host gets no map, because the map reads this machine's files.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The plugin registers the optional `repo-map:outline` entry one position after the `ENVIRONMENT` context order, and a `system-prompt/assemble` listener. Before each assembly for an Agent, the listener builds the map of the Session's working directory when none is cached or the cached one is stale, then writes the current text into the entry. Maps are cached per directory, so Sessions and subagents in one directory share one map.

Building a map has four steps.

1. **Files.** `git ls-files --cached --others --exclude-standard` lists tracked and unignored files; when git fails, a directory walk honors the root `.gitignore`. Dependency, cache and build directories (`node_modules`, `dist`, `build`, `target`, `__pycache__` and similar), lockfiles and binary or minified files are dropped, and the shallowest `maxFiles` paths are kept.
2. **Declarations.** Files up to 512 KiB are read. Declarations at column 0 are extracted with regular expressions: functions, classes, consts, types, interfaces and enums for JavaScript and TypeScript, limited to the exported ones when the module exports anything; `def`, `class` and upper-case constants for Python, without `_` names; and `func`, `fn`, `class`, `struct`, `trait`, `type` and similar keywords for Go, Rust, Java, C and other languages.
3. **Ranking.** A file's reference count is the number of distinct other files that import it (relative JavaScript and TypeScript specifiers, Python modules) or name one of its distinctive declarations. A declaration is distinctive when it is mixed-case, holds `_` or a digit, or has 8 or more characters, and at most two files declare it. Files sort by reference count, then size, both descending, then path.
4. **Budget.** Whole lines are added in rank order while they fit in `maxChars`, and a trailer counts the files left out.

With `refreshOnChange`, an `fs/observed` listener marks a cached map stale when a file tool reports a new version of a file it saw before, a deleted file it saw before, or a path the map has not discovered. Repeated reads report the same version and leave the map alone. A failed or aborted build is retried by the next assembly; a build failure logs a warning and the request goes out without the map.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: configuration, the context entry, the assembly and observation listeners |
| [`src/map.ts`](src/map.ts) | File discovery, declaration extraction, import resolution, ranking and the budget cut |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Aider repository map](https://aider.chat/docs/repomap.html) — the design this package follows.
- [`dsh-working-directory-context`](../working-directory-context/README.md) — the working-directory and environment entries next to the map.
- [`dsh-system-prompt`](../../core/system-prompt/README.md) — runtime-context entries and snapshots.
- [Context group map](../README.md) — sibling request-context packages.

-----

<a id="model-experience"></a>
## Model Experience

### Repository map

#### What the model sees

With `enabled: true`, one optional runtime-context entry after the environment entry. `<N>` counts the files discovered after skipping. Each line is a repository-relative path, ` [<refs> refs]` when other files reference it, and its declarations: `name()` for functions, `class Name` for classes, structs and traits, bare names otherwise. The trailer appears only when the budget left files out. A directory with no listable files gets no entry.

##### Map entry

```markdown
Repository map: files of the working directory ranked by how often other files reference them, with their top-level declarations (<N> files). Read a file before editing it.
src/inventory.py [1 refs]: LOW_STOCK, class Inventory, total_value()
src/pricing.py [1 refs]: PRICES, price_for()
tests/test_inventory.py: test_total()
README.md
(+<M> more files)
```

#### Token effect

At most `maxChars` characters, about 1000 tokens at the default, in the first runtime-context snapshot. A rebuild whose text changed appends a new snapshot that repeats every runtime-context entry; edits inside function bodies leave the text unchanged unless they change a file's size rank.

#### KV Cache effect

The map stays out of the system prompt, so the cached prefix is the same for every repository. A changed map appends one snapshot after retained history and leaves earlier cache entries valid.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Shell edits are not observed** — files created or changed by shell commands do not mark the map stale; the next file-tool change does.
- **First write of an unread file** — an edit to a listed file the Session never read before reports no earlier version, so it does not mark the map stale.
- **Regex declarations** — multi-line signatures, decorators on their own line and re-exports (`export { a } from`) are not extracted.
- **Root `.gitignore` only** — the fallback walk ignores nested `.gitignore` files and negated patterns.
- **Size ties reorder** — files with equal reference counts are ordered by size, so a growing file can move and change the text.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
