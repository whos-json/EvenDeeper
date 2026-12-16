---
description: "Follow the agent: a crosshair toggle in the Session header and a right Sidebar pane that shows the file the agent reads or writes, with streaming edits drawn live as an inline diff."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-follow-agent

English | [中文](README.zh.md)

## Summary

`dsh-client-ui-follow-agent` lets the reader follow the agent while it works. A crosshair toggle in the Session header opens a right Sidebar pane. The pane shows the file the agent is reading or writing, and draws a streaming `write`, `edit`, or `apply_patch` as an inline diff while the model is still producing the tool arguments, with a caret at the typing point. It moves to each new file the agent touches, and stops following when the reader scrolls, clicks, or types in the code. The idea and the interaction come from Zed's "follow the agent" ([design notes](../../../research/zed-follow/DESIGN.md)).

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

The `@deepseek-ai/dsh-web-app` bundle loads this package by default. Following is off for every Session until the reader turns it on, and the choice then holds for that Session until the page reloads.

- **Toggle.** A crosshair icon button is the first Session header utility (order `-15`, before the Session panel toggle). Its tooltip says "Follow the agent" or "Stop following the agent" and shows the keycaps. `aria-pressed` reports the state; while following, the glyph takes the accent colour over the accent's subtle fill.
- **Shortcut.** `agent.followToggle`, Primary+Alt+L on desktop (macOS, Windows, Linux) and on Web for macOS and Windows. Web on Linux admits only a few fixed chords, so it has no default there; the reader can bind one in the shortcut settings. The command acts on the Session on screen and is blocked with "Open a session to follow the agent" when there is none.
- **Pane.** Turning following on opens the `follow-agent` tab in the right Sidebar. Its header shows the path, the call's status (Writing, Applying, Applied, Not applied, Reading, Read), and either "Following" or a "Resume following" button. While following, the pane wears a 2px accent frame and scrolls the caret, or the change, to the middle of the view.
- **Un-follow.** A wheel turn, a pointer press, a touch, or any key except Tab and lone modifiers inside the code stops following. Closing the tab stops following too. The pane then keeps the call it showed and still takes that call's own updates, but never switches to another call; "Resume following", the toggle, or the shortcut jumps to the latest call.
- **What it draws.** Context lines are numbered. Replaced lines are struck through in the deleted-diff colour and take no number. Lines being written take the added-diff colour, and the caret is an accent bar. After the tool ran, the pane reloads the file and marks the change with an accent edge whose fill fades. A `read` highlights the returned line range on the accent's subtle fill.
- **Caps.** A file over `limits.maxBytes` (default 2 MiB) or `limits.maxLines` (default 20,000) shows "This file is too large to follow live" instead of code. So does a streaming write whose content passes the byte cap. Files that are not UTF-8 text, or that hold NUL bytes, show "This file can't be shown".

| Config | Default | Meaning |
|---|---|---|
| `limits.maxBytes` | `2097152` | Largest file, and largest streamed write content, drawn live |
| `limits.maxLines` | `20000` | Most lines drawn live |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

**Streaming arguments already reach the browser.** Provider `tool-call-delta` chunks travel as `agent/assistant-stream` frames and arrive in the Conversation engine as `assistant/live-chunk` events carrying `{ id, name?, argumentsDelta }`, then a `block-end` with the complete arguments, then the durable `tool/call` and `tool/result`. The package needed no Host, contract, or session-event change.

**Target.** The package registers its own `follow-agent` Conversation target. Its Definition folds one root file tool call (`read`, `edit`, `write`, `apply_patch`) per call id into a `PartialArguments` view: deltas append in place and bump a revision, `block-end` and `tool/call` settle the text, and `tool/result` records `done` or `failed` and the result metadata. A call still streaming or running when its Step or Turn closed shows as failed. The builder keeps the call the agent touched most recently, except that a call still streaming keeps the pane against a different call that only finished meanwhile. Live chunks publish once per animation frame.

**Locations.** `followLocation` reads where a call points from its lazy arguments: a path only once its closing quote arrived, the decoded prefix of `old_string`, `new_string`, or `content` (a cut escape is held back), and for `read` the result's last line number before `offset` and `limit`. `patchLocation` parses Codex patch text incrementally: a partial last line never counts as a header or a marker, the latest `*** Add File` becomes a streaming write, and the latest hunk of the latest `*** Update File` becomes a live replace, with the complete hunks before it applied in memory first.

**View model.** `buildFollowView` turns the call and the loaded file into four whole-line segments (before, removed, inserted, after) and a caret offset. A live replace finds the text to replace after the hunk's seek text, widens it to whole lines, and moves context lines both sides share out of the change: leading ones at once, trailing ones once the text is complete. A finished replace is found again in the reloaded file by its new text. Matching runs on LF text.

**Controller.** One `FollowController` per Session binding holds the follow flag, the shown call, and the loaded file, and publishes the view. A file loads once per path and again after a call finished, so the view shows what is on disk after the tool ran; a reload keeps the previous view instead of flashing a loading row. Reads go through `remote.workspaceFiles` (`stat` before `readBytes`, so the byte cap applies before the bytes move) and resolve the path against the Session directory.

**Pane.** Plain DOM, no editor: lines render in memoized 200-line blocks so a growing write redraws only its last block, line numbers come from a CSS counter, and scrolling to the anchor is a `scrollTop` write from an effect. No other client plugin's values are imported.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Dictionaries, target, controllers, tab type, header toggle, pane, shortcut |
| [`src/client/definition.ts`](src/client/definition.ts) | The `follow-agent` target: Definition, call choice, builder |
| [`src/client/locations.ts`](src/client/locations.ts) | Where a call points; incremental `apply_patch` parsing |
| [`src/client/view-model.ts`](src/client/view-model.ts) | Segments, caret, and anchor for the pane |
| [`src/client/controller.ts`](src/client/controller.ts) | Per-Session follow state, file loading, view publication |
| [`src/client/read-file.ts`](src/client/read-file.ts) | Capped UTF-8 file reads |
| [`src/client/FollowPane.tsx`](src/client/FollowPane.tsx) | The pane and its tab title |
| [`src/client/FollowToggle.tsx`](src/client/FollowToggle.tsx) | The header toggle |
| [`src/index.ts`](src/index.ts) | Host Config: the live-view caps |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Zed follow design](../../../research/zed-follow/DESIGN.md) — how Zed does it, the gap analysis, and what was built.
- [ui-conversation](../ui-conversation/README.md) — the Conversation engine, targets, and the Session header seat.
- [ui-sidebar-right](../ui-sidebar-right/README.md) — the tab system the pane lives in.
- [Client package map](../README.md) — adjacent browser UI packages.

-----

<a id="model-experience"></a>
## Model Experience

None. The package only reads the conversation stream and workspace files; it adds no tool, prompt section, or session event.

#### KV Cache effect

None.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Preview, not the file.** EvenDeeper writes the file only when the tool runs, so the streaming diff is drawn over the file as last loaded. A file another process changed in between shows its old text until the call finishes.
- **First match only.** A live edit is placed at the first match of its old text (after the hunk's seek text for patches); `replace_all` shows the first site only.
- **No line numbers from the Host.** File-tool diff metadata carries no line numbers, so a finished change is found again by its new text and falls back to the whole file when that text occurs nowhere.
- **No syntax highlighting.** The pane is plain text.
- **No hold time.** The pane switches as soon as another call changes; only a streaming call holds it against finished ones.
- **No external editor.** Following in VS Code or Zed is deferred.
- **Send and follow.** Zed's Ctrl+Enter send-and-follow is not offered: Primary+Enter is already bound to the composer's complementary delivery. The sticky per-Session toggle covers the case.
- **Crosshair glyph.** The primitives icon set has no crosshair, so the package draws its own 16px glyph in the icons' 1px stroke; it awaits design review.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
