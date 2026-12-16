# Follow the agent: how Zed does it, and a port to EvenDeeper

**Research brief, 16 December 2026.** Zed source was read at commit `87d09998c57084dfd8e6316d350c5e71d17d0204`. That is the exact build installed on this PC: `%LOCALAPPDATA%\Programs\Zed Preview\Zed.exe` reports ProductVersion `1.33.0+preview.401.87d09998…`. The source came from a shallow, blob-filtered sparse fetch of that commit. Zed was not run and the binary was not disassembled. Zed is GPL/AGPL, so this port reuses ideas only and copies no code. EvenDeeper facts come from this checkout on `dev`, including uncommitted changes. All Zed paths are relative to the Zed repo root; all EvenDeeper paths are relative to this repo root.

## 1. Summary

- **In Zed, "follow the agent" is the collaboration follow feature with the agent as the leader.** `CollaboratorId` has two variants, `PeerId` and `Agent`. The crosshair button calls `workspace.follow(CollaboratorId::Agent)`. Tools publish one project-wide `AgentLocation` (a buffer plus an anchor). The workspace opens that buffer in the followed pane and moves a hollow "Agent" cursor there with autoscroll.
- **Zed shows code being typed live because its edit tool writes into the real editor buffer while the model is still streaming the arguments.** Streaming tools start on the first partial JSON. `old_text` is fuzzy-matched chunk by chunk, and each `new_text` chunk is applied to the buffer as a character diff. Every step moves the agent location.
- **Follow stops when the user edits, moves the selection, scrolls, switches tabs in that pane, or presses Escape.** The agent's own scrolling is marked as remote, so it never stops follow.
- **EvenDeeper already streams tool arguments token by token to the client.** It also has a partial-JSON reader (`PartialArguments`), a read-only CodeMirror 6 source view with line reveal, and an "Open in app" launcher. What it lacks is any consumer of tool locations, line numbers on edit diffs, a live edit overlay, and a follow toggle.
- **EvenDeeper runs tools only after the whole assistant message is committed.** So the live view has to be a client-side preview: the file as it is now, with the streaming `new_string` overlaid as an inline diff. When the tool runs, the real file replaces the preview. Doing this needs no loop change and no new session event.
- **Estimate: 6 to 8 working days** for the full design, in four shippable phases (section 5.8).

## 2. How Zed does it

### 2.1 The toggle

- **Button.** `ThreadView::render_follow_toggle` (`crates/agent_ui/src/conversation_view/thread_view.rs:7197`) is an `IconButton::new("follow-agent", IconName::Crosshair)`.
  - It sits right after `render_add_context_button` in the composer toolbar (`thread_view.rs:5802-5803`).
  - When on, its icon takes the agent cursor colour (`players().agent().cursor`).
  - The tooltip reads "Follow the Zed Agent" (or "Follow <agent>"), with the meta line "Track the agent's location as it reads and edits files."
- **State.** `toggle_following` (`thread_view.rs:4027`) flips `should_be_following` and calls `workspace.follow(CollaboratorId::Agent, …)` or `workspace.unfollow(…)`.
  - `is_following` (`thread_view.rs:4015`) reads the live workspace state while the thread is generating, and the sticky `should_be_following` flag otherwise.
- **Follow carries across turns.** Sending a message (`thread_view.rs:2429`), and the queue and regenerate paths (`:3260`, `:3529`, `:3588`, `:3931`), call `follow` again if `should_be_following` is set.
  - When a submission completes, `sync_follow_agent_state` (`thread_view.rs:1845`) copies back `workspace.is_being_followed(CollaboratorId::Agent)`. So if the user broke follow during the turn, the toggle shows off for the next turn.
- **Actions and keys.**
  - `agent::Follow` (`crates/agent_ui/src/agent_ui.rs:342`, registered in `agent_panel.rs:546`) starts following.
  - `agent::ChatWithFollow` (`agent_ui.rs:310`, handled in `message_editor.rs:1071`) sends the message and follows. It is bound to `ctrl-enter` in `assets/keymaps/default-windows.json:325`.
  - `workspace::Unfollow` is bound to `escape` (`default-windows.json:709`).
  - At this commit, `agent::Follow` has no default Windows binding.

### 2.2 The workspace follow machinery with the agent as leader

- **Leader identity.** `enum CollaboratorId { PeerId(PeerId), Agent }` is defined at `crates/workspace/src/workspace.rs:1432`.
- **Starting follow.**
  - `Workspace::follow` (`workspace.rs:6870`) skips the call and room logic for `Agent`.
  - `start_following` (`:6758`) records a `FollowerState` on the active pane.
  - For the agent, it then just calls `leader_updated` (`:6815-6818`).
- **Location source.**
  - `Project::set_agent_location(Option<AgentLocation>)` (`crates/project/src/project.rs:6850`) removes the old agent selection from the old buffer.
  - It then calls `buffer.set_agent_selections(…, CursorShape::Hollow)` on the new one and emits `project::Event::AgentLocationChanged`.
  - `AgentLocation` is `{ buffer: WeakEntity<Buffer>, position: Anchor }`. There is one per project, not one per tool call.
- **Reacting to a location change.**
  - The workspace subscribes at `workspace.rs:1992`. `handle_agent_location_changed` (`:7521`) builds a `ViewId { creator: Agent, id: buffer_entity_id }`.
  - It reuses an editor already open on that buffer in the followed pane, or builds one through `ProjectItemRegistry::build_item`.
  - It then calls `set_leader_id(Some(Agent))` and `update_agent_location(position)`.
  - `leader_updated` (`:7691`) activates that item in the pane, or adds it.
- **Moving the view.** `Editor::update_agent_location` (`crates/editor/src/items.rs:364`) places a remote selection at the anchor and calls `request_autoscroll_remotely(Autoscroll::focused())`.
  - `Editor::set_leader_id` (`items.rs:178`) hides the user's own selections while the editor is being led.
- **Visual marks.**
  - The agent's selection renders as a remote cursor labelled "Agent" in the agent player colour (`crates/editor/src/editor.rs:12336-12346`, `ReplicaId::AGENT`).
  - The followed pane gets a border in the agent colour, faded 30% (or 75% in a dock) (`crates/workspace/src/pane_group.rs:427-440`, `LeaderDecoration`).
- **Clearing the location.** At turn end, `AcpThread` calls `set_agent_location(None)` (`crates/acp_thread/src/acp_thread.rs:5088`, `:7871`). The cursor disappears, but the follow state stays.

### 2.3 What stops follow

- **Editor events.** `Editor::to_follow_event` (`items.rs:256`) returns `FollowEvent::Unfollow` for:
  - `EditorEvent::Edited`
  - local `SelectionsChanged` (a click or cursor move)
  - local `ScrollPositionChanged` (wheel, scrollbar or keys)
- **Agent scrolling is exempt.** Remote and auto scrolls set `local: false`, so the agent's own autoscroll never unfollows.
- **Who handles it.** The workspace item subscription (`crates/workspace/src/item.rs:853-858`) calls `workspace.unfollow(leader_id)` on that event.
- **Other triggers.**
  - A local `pane::Event::ActivateItem`, meaning the user picks another tab in the pane, unfollows that pane (`workspace.rs:6469-6470`).
  - Escape runs `workspace::Unfollow` (`workspace.rs:8549`).
  - Removing the pane unfollows it (`:6674`).

### 2.4 How tools report locations

- **The ACP field.** `acp::ToolCallLocation::new(path).line(Some(n))` holds an absolute path plus an optional 1-based line. It is pushed with `event_stream.update_fields(|u| u.locations(…))`.
  - `read_file` (`crates/agent/src/tools/read_file_tool.rs:160`, `:413`)
  - `grep` (`grep_tool.rs:363`, `:394`)
  - the edit session (`edit_session.rs:531`, `:721`)
- **External ACP agents.** For agents such as Claude Code over ACP, `AcpThread::resolve_locations` (`acp_thread.rs:6894`) opens each location's buffer and moves the agent location to the **last** location of the updated tool call.
  - It ignores an update that would move the cursor backwards on the same row (`:6930-6937`), so a coarse "line N" update from the edit tool does not reset a cursor that is mid-line.
- **Native tools move the location directly** (`EditSessionContext::set_agent_location`, `edit_session.rs:173`), as does `read_file` (`read_file_tool.rs:544`).
- **Subagents are excluded.** Both paths skip subagent threads: `should_update_agent_location = self.parent_session_id.is_none()` (`acp_thread.rs:6896`) and `!thread.is_subagent()` (`edit_session.rs:174-177`).

### 2.5 Live edits as tokens arrive

- **Partial JSON.**
  - Providers repair streamed tool JSON with `fix_streamed_json` (`crates/language_model_core/src/util.rs:22`), which wraps the `partial-json-fixer` 0.5.3 crate.
  - It first strips an odd trailing backslash, so each parse is a true prefix of the final string.
- **Streaming tools start early.**
  - `Thread` (`crates/agent/src/thread.rs:3996-4022`) starts a tool whose `supports_input_streaming()` is true on its first partial input.
  - It forwards later partials through a `ToolInputSender` and delivers the final value as `ToolInputPayload::Full`.
  - `ToolInput` is documented at `thread.rs:5538`.
- **The path waits until it is stable.** `EditFileTool::process_streaming_edits` (`crates/agent/src/tools/edit_file_tool.rs:107`) opens the `EditSession` only when the same `path` value appears in two partials in a row (`path_complete`).
  - `EditSession::new` (`edit_session.rs:~680-760`) then:
    1. reports a path-only location (`:720`)
    2. asks for permission
    3. opens the real buffer
    4. creates a pending `acp_thread::Diff` for the thread card
- **Deltas.** `StreamingParser` (`crates/agent/src/tools/edit_session/streaming_parser.rs`) turns growing partial objects into `OldTextChunk` and `NewTextChunk` events (or `ContentChunk` for `write_file`). It holds back a trailing `\` until the next partial confirms it.
- **Matching `old_text` while it streams** (`EditPipeline::process_event`, `edit_session.rs:470`):
  - Each chunk goes to a `StreamingFuzzyMatcher`. As soon as there is a match, it reveals the range in the diff card (`Diff::reveal_range`) and moves the agent location to the end of the match.
  - When `old_text` is done, it resolves the match, reports `ToolCallLocation` with the 1-based line (`:529-534`), and sets up re-indentation.
- **Applying `new_text` while it streams.**
  - Each chunk is re-indented, then fed to `streaming_diff::StreamingDiff::push_new` (`crates/streaming_diff/src/streaming_diff.rs:114`). This produces character operations against the matched old text.
  - `apply_char_operations` edits the real buffer through `agent_edit_buffer` (`edit_session.rs:1011`). That function wraps the edit in a transaction tagged `BufferEditSource::Agent` and calls `action_log.buffer_edited`.
  - The agent location moves to the edit cursor after every chunk (`:593`, `:629`, `:675`).
- **`write_file`.** `WritePipeline::process_event` (`edit_session.rs:405`) replaces the buffer with the first chunk, then appends each later chunk. It keeps the location at the end of the buffer.
- **What the user sees** in a followed editor: the file opens, scrolls to the matched region, and new code appears character by character under a hollow "Agent" cursor.
  - The thread card shows the same change as an inline diff multibuffer.
  - The `ActionLog` tracks the agent's edits for keep/reject review.
  - I did not trace how the editor draws those review hunks.

### 2.6 Parallel calls

There is one `AgentLocation` per project, so the last writer wins. Two tools streaming at once make the cursor jump between them. For ACP updates, the last location in a tool call wins.

## 3. EvenDeeper today

### 3.1 How tool calls reach the client

- **Provider deltas.** pi-ai `toolcall_delta` becomes a `{type:'tool-call-delta', index, id, name?, argumentsDelta}` chunk (`packages/llm/llm-pi-ai/src/stream.ts:293`; type in `packages/llm/llm/src/types.ts:500`). The DeepSeek provider does the same from `input_json_delta` (`packages/llm/llm-deepseek/src/translate.ts:83-86`).
- **Loop and transport.**
  - Chunks travel as transient `'agent/assistant-stream'` frames (`packages/core/agent/src/runtime-types.ts:155-188`, `:400`).
  - Then they go through `AssistantStreamListener` (`packages/api/session-controller/src/history/assistant-stream.ts:69-77`) over the WebSocket mux (`packages/api/gateway/src/stream-server.ts`).
  - On the client, they become synthetic `assistant/live-chunk` events (`packages/api/session-controller/src/client/sessions/assistant-stream.ts:143-168`).
- **The client fold already reads partial arguments.** `applyDelta` (`packages/client/ui-chat/src/client/conversation-nodes/tool.ts:82-111`) appends each delta into a `PartialArguments` on a `phase:'preparing'` tool node. The node publishes once per animation frame (`tool.ts:352`).
  - `PartialArguments` (`packages/util/values/src/partial-json.ts`) offers `has`, `complete(key)`, `text(key)`, `textPrefix`, `stringLength` and `settle`.
  - `FileMutationRow` already uses it for a live "KB" counter (`packages/client/ui-tool/src/client/tool/toolviews/file-mutation-row.tsx`).
- **Durable events.**
  - `tool/call {turn, step, callId, name, arguments}` and `tool/result {…, meta?}` (`packages/core/session/src/types.ts:361`, `:375-385`) are appended by `BatchSettlement` (`packages/core/tools/src/batch.ts:247`, `:256`).
  - Replay rebuilds the deltas from `assistant/message.stream` (`packages/llm/llm/src/assistant-stream.ts`, `expandAssistantStream`), so a reloaded session sees the same `preparing` phase.
- **Tools run late.** They are dispatched only after the `assistant/message` is appended (`packages/core/agent-loop/src/agent.ts:~555-585`). The file on disk changes only then. There is no tool progress event.

### 3.2 File tools and locations

- **`read`** (`packages/fs/tool-fs/src/read.ts`) takes `file_path`, `offset` and `limit`. Its result meta holds `{path, offset, lines, totalLines}`, which is enough to derive a line range.
- **`edit`** (`edit.ts`) takes `file_path`, `old_string`, `new_string` and `replace_all`.
  - The schema tells the model to send `file_path` first (`edit.ts:~90`).
  - `old_string` must match exactly and appear once unless `replace_all` is set.
  - Its meta is `{path, diffs}`.
- **`write`** (`write.ts`) takes `file_path` and `content`. Its meta is `{operation, path, diffs}`.
- **`apply_patch`** (`apply-patch.ts`) takes a single Codex-style `input`.
- **`grep`** (`packages/fs/tool-fs-search/src/grep.ts`) returns matches with `{path, lineNumber}`.
- **Diff meta has no line numbers.** `computeHunkDiffs` (`packages/fs/tool-fs/src/diff.ts:35`) drops `hunk.oldStart` and `hunk.newStart`. `FileDiff` is `{path, oldText, newText}` (`packages/core/tools/src/presentation.ts:34`). Both sides are LF-normalized.
- **`FileLocation {path, line?}` exists but nothing reads it.** It is defined at `presentation.ts:23` and returned by `presentCall` in read, edit, write, read-image and apply_patch. The only callers are tests.

### 3.3 Viewing code in the client

- **Right sidebar.** `ctx.sidebarRight.openResource(address, {params:{line}})` (`packages/client/ui-sidebar-right/src/client/service.ts:251`) opens a file tab. Chat's `openFile` builds the address with `fileAddressFor` (`packages/client/ui-chat/src/client/apply.ts:296-302`).
- **Source preview.** `PreviewEditor` (`packages/client/ui-sidebar-documentpreview/src/client/source/editor.ts:48`) is a read-only CodeMirror 6 view.
  - It has language loading, `revealLine` with a fading line mark, and in-place append on update.
  - It already watches `wheel`, `touchstart`, `pointerdown` and `keydown` (`inputEvents`, `editor.ts:61`) to cancel scroll restore. That is the same signal an un-follow needs.
- **Refresh.** The preview store has `autoRefresh` and `resourceChanged` (`store.ts:34`, `:130`), so it reloads after the tool writes.
- **Dependencies.** CodeMirror (`@codemirror/{state,view,language,language-data,search,commands}`) is in `ui-sidebar-documentpreview`. Shiki and `diff` are in `ui-primitives`, with a home-made `DiffBlock`. There is no Monaco and no `@codemirror/merge`.

### 3.4 Composer, shortcuts, locale, external editor

- **Composer.**
  - The "+" button is in `InputBar.tsx:511-524` (`packages/client/ui-conversation/src/client/skeleton/InputBar.tsx`).
  - Toolbar contributions go to slot `'conversation.input.left'` (contract in `packages/client/ui-conversation/src/client/contract/slots.ts:294-400`; example in `packages/client/ui-agent-preset/src/client/index.ts:256`).
- **Shortcuts.** `ctx.shortcuts.register({id, label, defaults, regions, modals, resolve})`. Example: `packages/client/ui-open-in-app/src/client/index.ts:86`.
- **Locale.** Each package has a `locales.ts` with 8 dictionaries (zh, en, ja, es, fr, de, ru, pt) and registers them with `ctx.locale.register(NS, …)`. `verify-client-ui-i18n` enforces this.
- **External editors.**
  - `packages/host/open-in-app` launches editors over host HTTP routes (`index.ts`, `catalog.ts`, `resolver.ts:81` `launchDetachedApp`). It works the same in web and desktop.
  - It opens a path only: no line, no `--goto`.
  - Its Zed entry has no `win32` spec (`catalog.ts:255-258`), although Zed Preview is installed at `%LOCALAPPDATA%\Programs\Zed Preview` with a `bin\` folder.
- **Subagents** run in child sessions with their own event streams (`SessionAddress {kind:'subagent', …}`, `packages/api/session-controller/src/types.ts:337-344`). Their tool calls never appear in the parent's stream.

## 4. Gap analysis

| Zed piece | EvenDeeper today | Gap |
| --- | --- | --- |
| Crosshair toggle by "+", sticky across turns | none | new composer button, shortcut, per-session state |
| `ToolCallLocation` on tool calls | `FileLocation` in `presentCall`, unused | a client-side location projection from partial arguments, and line numbers in the result meta |
| Path known before the edit streams | `file_path` is first in the schema; the client has `PartialArguments.complete('file_path')` | nothing on the host; client wiring only |
| Edit applied to the buffer while streaming | the tool runs after the message ends | client-side live overlay; the real file replaces it when the tool result lands |
| Fuzzy `old_text` match while streaming | exact match, single occurrence | prefix `indexOf` on LF-normalized text is enough |
| Editor follows (open, scroll, hollow cursor) | the preview opens at a line on click | a follow pane that tracks the target, with a caret and line mark |
| Unfollow on local edit, select, scroll, tab switch, Esc | `PreviewEditor` already detects user input | wire input to un-follow |
| Agent-coloured pane border | none | CSS border on the follow tab body |
| Subagents excluded; last location wins | not applicable | rule: follow only the viewed session; the most recently updated tool node wins |
| Follow in an external editor | open-in-app without a line; no Zed on Windows | `line` in the open request, per-app goto argv, Zed `win32` spec |

## 5. Port design

### 5.1 Principles

- **Client first.** Everything the live view needs is already on the client: streaming partial arguments, file reads through `workspaceFiles.read`, and CodeMirror. No new session event, no `SESSION_FORMAT_VERSION` bump, no agent-loop change.
- **The host change is limited to persisted result meta.** `edit` and `write` gain line numbers in their result `meta`, so a replayed or finished call can scroll to the exact changed line. Per the AGENTS.md rule, "Web cards derive from raw events and persisted result metadata".
- **Why not stream a `locations` field from the host?** The brief proposed a `locations` field on tool-call events, emitted from streaming partial arguments.
  - The host would have to parse the same deltas the client already parses and send them back on a new transient frame type. That duplicates data with no gain.
  - So "locations" becomes a field on the client's tool-call projection, computed from `PartialArguments` as soon as the path string is closed. It is as early as Zed (Zed waits for two equal partials; this waits for the closing quote) and costs no protocol change.
  - If an SDK or ACP consumer later needs locations, the same pure extractor can run on the host and fill ACP `ToolCallLocation` from `presentCall`. That is out of scope here.
- **Why not apply edits mid-stream like Zed?** That needs eager streaming tool execution in `agent-loop`. It would move the permission prompt into the middle of the stream, leave half-written files on abort, and break "plugins, not loop changes". The overlay gives the same visual result.

### 5.2 Location extraction (client, pure)

Add `toolLocation(name, args: PartialArguments, result?: {meta}): FollowLocation | undefined` in a new `packages/client/ui-follow-agent/src/client/locations.ts`.

```ts
type FollowLocation = {
  path: string               // as the model wrote it; resolved with the chat's sessionFilePath
  startLine?: number         // 1-based
  endLine?: number
  edit?: { oldText: string; newText: string; newDone: boolean } // edit/write overlay input
}
```

How each tool is handled:

- **`read`.** The path is known once `args.complete('file_path')`. The range is `offset` to `offset + limit - 1` once those keys are complete. Without them, it starts at line 1.
- **`edit`.**
  - The path comes from `file_path`.
  - The overlay is `textPrefix('old_string')` plus the growing `text('new_string')`.
  - The line is resolved in the pane (5.4) by matching `old_string` against the file.
- **`write`.** The path comes from `file_path`. The overlay is `oldText` = whole file (empty if missing) and `newText` = growing `content`. The caret follows the end of the streamed content, as Zed's `WritePipeline` does.
- **`grep`.** Location only after the result: the first match's `path` and `lineNumber`. While streaming, show nothing, because the `path` argument is usually a directory.
- **`apply_patch`.** The path comes from the first complete `*** Update File:` or `*** Add File:` line in the streamed `input`. The live overlay is deferred to a later version; the pane shows the result diff when the call finishes.
- **After the result.** Lines come from the result meta, and the overlay switches to the real file:
  - `read`: `meta.offset` and `meta.lines.length`
  - `edit` and `write`: `meta.diffs[i].newStart`, added in 5.6

### 5.3 Follow target and rules

The follow package keeps one `FollowTarget` per viewed session: `{callId, location, phase}`. It reads tool-call nodes through `ctx.uiConversation`, using the same `assistant/live-chunk`, `tool/call` and `tool/result` events as `tool.ts:382`. Which seam fits best, a registered view or reading the chat view's nodes, is to be confirmed during implementation.

Rules:

1. **Parallel calls: the most recently updated call wins**, which is Zed's last-writer rule. To stop flicker when calls run in parallel, a target stays at least 400 ms before another call may take over. A call that is still streaming beats one that has finished. The 400 ms value is a validated `Config` field, per the no-hardcoded-tunables rule.
2. **No backwards moves within one call.** An update from the same call that would move the caret to an earlier position on the same line is ignored, mirroring `acp_thread.rs:6930`.
3. **Subagents.** Follow only the session in the main view. Subagent sessions are separate streams and are ignored, as in Zed. Opening a subagent's own chat gives that view its own toggle.
4. **Turn end.** The caret clears but the follow toggle stays on, so the next turn follows again. This matches `should_be_following`.

### 5.4 Follow pane with a live inline diff

- **Tab kind.** Register a sidebar-right tab kind `'followAgent'` through `SidebarRightTabParamsMap` and open it with `ctx.sidebarRight.openContent('followAgent', {sessionId}, {reuse key per session})`. `compaction-preview.ts:50` and `ui-sidebar-browser` follow the same pattern.
- **Editor.** Reuse `PreviewEditor` from `ui-sidebar-documentpreview`.
  - Export it from `./client`.
  - Add two options:
    - an `extensions` hook for the follow overlay
    - an `onUserInput` callback, fired by the existing `inputEvents` listener
- **File text.** Load it with the same `workspaceFiles.read` remote, paging all pages up to a cap (5.7). Normalize CRLF to LF before matching, as the backend does for diffs.
- **Locating an edit while `old_string` streams.**
  - On each frame, run `indexOf(oldPrefix)` on the LF text.
  - When there is exactly one match, or `replace_all` is set and there is a first match, that is the anchor. Reveal its line and keep it.
  - If there is no match yet, keep the file at the last location. If there is still no match when `old_string` is complete, show a "No match yet" note. The tool will fail on its own, and its error row says why.
- **Rendering the overlay** as CodeMirror decorations from a `StateField` fed by an effect. No diff library is needed, because the replaced range is known.
  - The document becomes `before + newTextSoFar + after`.
  - Inserted lines get a line decoration with the existing diff-add colour.
  - The removed `old_string` lines render as one block widget above the insert, with the diff-remove colour and strikethrough.
  - A caret widget sits at the end of the streamed text, in an agent accent colour (Zed's hollow "Agent" cursor).
  - Each frame dispatches only the appended part of `new_string`, so updates cost O(delta).
  - `EditorView.scrollIntoView(caret, {y:'center'})` runs only while following.
- **When `tool/result` lands,** drop the overlay. The preview's `resourceChanged` refresh loads the real file. Reveal `meta.diffs[0].newStart` and mark the changed hunk lines for the fade period.
- **Pane border.** While following, the tab body gets a 2px border in the agent accent colour (Zed's `LeaderDecoration`). The tab title shows "Following agent".

### 5.5 Toggle, shortcut, un-follow

- **Button.** A crosshair icon button in slot `'conversation.input.left'`, ordered right after the "+" button.
  - It has `aria-pressed`, and its tooltip is localized.
  - If the icon set has no crosshair glyph, adding one goes through the `dsh-official-plugin-artwork` skill and needs designer approval.
- **Shortcuts** through `ctx.shortcuts.register`:
  - `agent.followToggle` on `primary+alt+KeyF`. No existing registration uses that combination; `KeyF` with `primary` alone is the preview's Find. (As built: `session.fork` already holds Cmd+Opt+F on macOS, so the shortcut is `primary+alt+KeyL`. See section 9.)
  - Optionally `agent.sendAndFollow` on `primary+Enter`, mirroring Zed's `ChatWithFollow`. This must be checked against the composer's existing Enter bindings first.
- **Un-follow** happens on any of:
  - `wheel`, `pointerdown`, `touchstart` or `keydown` inside the follow pane
  - selecting another tab in the sidebar
  - Escape while the pane has focus

  This matches Zed's local-edit, selection, scroll and tab-switch triggers. Programmatic scrolls never un-follow, because they do not raise those DOM events. On un-follow, the button turns off and the pane stays open on the current file.
- **State.** Kept per session in the client (no host setting): `following: boolean`. Optionally it can persist as a client preference, "Follow the agent by default".

### 5.6 Host change: line numbers in diff meta

- In `packages/fs/tool-fs/src/diff.ts` `computeHunkDiffs`, keep `hunk.oldStart` and `hunk.newStart`.
- Add the optional fields `oldStart?: number` and `newStart?: number` to `FileDiff` (`packages/core/tools/src/presentation.ts:34`). Optional fields keep old logs readable without a format bump.
- `apply_patch` builds its meta with the same function (`apply-patch.ts:136`), so it gets the fields at no extra cost.
- Under the session-reader compatibility rule, existing logs keep working without them: the pane then falls back to matching `newText` in the file.
- Also add the line to `presentCall` locations for read (it already has one), and for edit and write once known. This is optional.

### 5.7 Desktop and web: follow in an external editor

A second mode, "Follow in editor", is a menu option on the toggle (right-click or a split button). It drives the user's editor through the existing open-in-app plugin.

- **Host** (`packages/host/open-in-app/src`):
  - Add `line?: number` and `column?: number` to the `OPEN_IN_APP_OPEN_PATH` request.
  - Add a per-app `goto(path, line, column) => argv` in `catalog.ts`:
    - VS Code, Cursor and Windsurf: `['-r', '--goto', `${path}:${line}:${column}`]`. `-r` reuses the window.
    - Zed: `[`${path}:${line}:${column}`]`. The Zed CLI accepts `path:row:col`.
    - JetBrains: `['--line', String(line), path]`.
    - Apps without a goto ignore the line.
  - Add a Zed `win32` spec with paths `${LOCALAPPDATA}/Programs/Zed/bin/zed.exe` and `${LOCALAPPDATA}/Programs/Zed Preview/bin/zed.exe`. The exact CLI file name in `bin\` (`zed` vs `Zed.exe`) must be checked on the installed build; the folder lists both.
  - Launches still go through `launchDetachedApp` with argv, never a shell string.
- **Client.** Call open-in-app only when the target moves to a **new file**, or when a tool result gives an exact line. Never call it per token: an editor process spawn per animation frame would flood the machine. The editor shows the real file after the tool writes. It cannot show the streaming text, because nothing is on disk before execution. Say so in the option's description.

### 5.8 Files to touch, phases, effort

| Phase | Change | Packages and files | Effort |
| --- | --- | --- | --- |
| 1. Follow (no overlay) | new package `packages/client/ui-follow-agent` (`src/client/index.ts`, `locations.ts`, `target.ts`, `FollowButton.tsx`, `FollowPane.tsx`, `locales.ts`); wire into `packages/bundle/web-app/cordis.patch.yml` and `package.json`; add to `packages/README.md` group map; export `PreviewEditor` with `extensions` and `onUserInput` from `ui-sidebar-documentpreview` | client only | 2 days |
| 2. Live inline diff | `ui-follow-agent/src/client/live-edit.ts` (StateField, decorations, caret widget, match logic), CRLF normalization, large-file cap | client only | 2 days |
| 3. Result line numbers | `packages/fs/tool-fs/src/diff.ts`, `packages/core/tools/src/presentation.ts` (`FileDiff.oldStart/newStart`), tool-fs tests, recorded snapshots that include diff meta | host plus snapshots | 1 day |
| 4. Follow in editor | `packages/host/open-in-app/src/{catalog,index,resolver}.ts`, `packages/client/ui-open-in-app` request type, follow-mode menu | host plus client | 1 day |
| Cross-cutting | locales in 8 languages, docs (`docs/subsystems/…` client page and the package README in en and zh), UAT GIF in web and desktop | | 1 to 2 days |

**Total: 6 to 8 days.** Phases 1 and 2 alone, about 4 days, deliver what was asked: tracking the agent as it types code live.

**New locale keys** in the `ui-follow-agent` namespace, sentence case, in all 8 dictionaries:

- `follow.toggle.on`: "Follow the agent"
- `follow.toggle.off`: "Stop following the agent"
- `follow.toggle.hint`: "Track the agent's location as it reads and edits files"
- `follow.shortcut.label`: "Toggle follow the agent"
- `follow.pane.title`: "Following agent"
- `follow.pane.idle`: "Waiting for the agent to open a file"
- `follow.pane.noMatch`: "Looking for the text to replace"
- `follow.pane.tooLarge`: "File too large to follow live; showing the change when it lands"
- `follow.mode.pane`: "Follow in side pane"
- `follow.mode.editor`: "Follow in {app}"
- `follow.mode.editorHint`: "Opens files in your editor as the agent works. Live typing shows only in the side pane"

**Tests:**

- `ui-follow-agent/tests/locations.client.spec.ts`: pure extractor cases over `PartialArguments.fromText` prefixes, including a path cut mid-escape (`C:\\Us`), an unclosed path, read ranges, and write content.
- `target.client.spec.ts`: last-writer rule with the hold time, no backwards moves, subagent sessions ignored, toggle stays on across turns.
- `live-edit.client.spec.ts`: overlay on CRLF text, `old_string` matching zero, one or two times, `replace_all`, O(delta) dispatch, the overlay dropped on result.
- `follow-pane.client.spec.tsx` (jsdom): wheel, pointerdown and Escape un-follow; programmatic scroll does not.
- `packages/fs/tool-fs/tests/diff.spec.ts`: `newStart` is correct.
- `open-in-app` catalog tests: goto argv per app; Zed resolves on win32.
- One recorded web snapshot (`snapshots/web/…`) with an `edit` call streaming, so the PR preview shows the pane. Per AGENTS.md, add that content to the preview showcase generator.

## 6. Risks

- **Partial-JSON parsing.** `PartialArguments` already handles growing strings, but a value cut inside an escape (`\\`, `\u00`) must never put a wrong character into the overlay. Zed had exactly this bug and fixed it by holding back a trailing backslash (`util.rs:15-39`, `streaming_parser.rs` doc comment). Test `text()` on every cut point of a string containing `\\`, `\n`, `\"` and `\u` escapes before relying on it.
- **Large files.**
  - Paging a whole file into the browser and redecorating it every frame is the cost.
  - Cap live follow at, say, 2 MB or 20,000 lines; this cap is a `Config` field. Above it, show only a window of lines around the match, and fall back to the result diff.
  - Decorations must update incrementally (`StateField.map`), never be rebuilt.
- **Windows paths.**
  - The model may write `C:\\x\\y`, `C:/x/y` or a relative path.
  - Resolve with the chat's existing `sessionFilePath` and `fileAddressFor`, never by hand.
  - Normalize CRLF to LF before matching `old_string`; the backend diffs on LF text.
  - For external editors, pass a native path in argv. `path:line:col` is ambiguous after a drive letter for some CLIs: VS Code `--goto` handles `C:\a.ts:10:1`; check Zed's handling.
- **The file changes between the read and the edit.** The overlay shows the file as the client read it. If the user or another tool changed it, the match may differ from what the tool finally does. The real file replaces the overlay at the result, so the pane self-corrects.
- **Parallel tool calls.** Several edits in one message stream one after another inside the message, but finish together. The hold time and the "streaming beats finished" rule stop the pane from jumping back to finished calls. Zed accepts the jumps.
- **Subagents.** Excluded by design, as in Zed. If the user wants to watch a subagent, they open its chat and toggle there.
- **Approval prompts.** Under "ask" permission, the tool waits for approval after streaming ends. The overlay then sits in its final state until approval. Mark it "Waiting for approval" so it is not mistaken for a written file.
- **Interrupted or failed calls.** Drop the overlay on an `interrupted` or error result, and keep showing the original file.
- **GPL.** Reimplement from this description only. Do not paste Zed code.

## 7. Credit line plan for research/INFLUENCES.md

This adds a new "Zed" section in the existing lowercase voice. INFLUENCES.md itself is not edited yet.

| idea | what EvenDeeper does with it | where | status |
| --- | --- | --- | --- |
| "follow the agent" crosshair toggle in the agent panel: the editor opens what the agent reads or edits, scrolls there and shows edits as they stream; stops when you scroll, click or type | crosshair button by "+", `ctrl+alt+F`, live side pane with the streaming edit as an inline diff, un-follow on scroll, click or Esc, optional "follow in VS Code or Zed" | ui-follow-agent, ui-sidebar-documentpreview, open-in-app | being built |

## 8. Open questions

1. Is a side-pane preview acceptable for "live", given that EvenDeeper writes the file only when the tool runs? The alternative is eager streaming tool execution, which is a loop change with permission and abort costs.
2. Should follow be on by default for new sessions, or off as in Zed?
3. Should Ctrl+Enter mean "send and follow" as in Zed, or keep its current meaning?
4. For "follow in editor", which editor should be the default: the last one used in "Open in app", or a separate setting?
5. Is the 2 MB / 20,000-line live cap right for this user's repositories?
6. Should `apply_patch` get a live overlay in the first version, or only the result diff?

## 9. Status / as built

Built on 2026-12-16 as the client package [`ui-follow-agent`](../../packages/client/ui-follow-agent/README.md), wired into the web-app bundle. The answers to section 8 are: (1) the live side pane is fine; (2) follow is off by default and sticky per Session; (3) Ctrl+Enter keeps its meaning; (4) the built-in pane is the only viewer; (5) 2 MB / 20,000 lines is the cap; (6) `apply_patch` is live.

| Design item | As built |
| --- | --- |
| 5.1 streaming arguments | Already in the browser as `assistant/live-chunk` `tool-call-delta` and `block-end` events. No Host, contract or session-event change was needed. |
| 5.2 location extraction | `locations.ts`: write, edit, read (result line numbers first) and incremental `apply_patch`. A partial last line never counts as a header. The latest hunk is typed live, and the complete hunks before it are applied in memory. |
| 5.3 follow target and rules | Its own `follow-agent` Conversation target. The latest changed call wins, but a streaming call keeps the pane against calls that only finished. The 400 ms hold time is not built. |
| 5.4 pane with live inline diff | Plain-DOM pane in the right Sidebar: struck-through removed lines, added-colour typed lines, an accent caret, a settled fade after the tool ran, and read-range highlight. Lines render in memoized 200-line blocks. No CodeMirror, because client plugins may not import each other's values, so there is no syntax highlighting. |
| 5.5 toggle, shortcut, un-follow | Crosshair header utility at order -15 and `agent.followToggle`. The design said `primary+alt+KeyF`, but `session.fork` holds Cmd+Opt+F on macOS, so the shortcut is **Primary+Alt+L** on desktop and on macOS/Windows Web (Linux Web has no default). Wheel, pointer, touch or a key in the code un-follows, as does closing the tab. "Resume following" is in the pane header. Send-and-follow is not built, because Primary+Enter is already the composer's complementary delivery. Esc is not an un-follow key, because Esc stops the response. |
| 5.6 Host line numbers in diff meta | Not built, because tool-fs was being changed in parallel. A finished change is found again by its new text in the reloaded file. |
| 5.7 external editor | Not built (answer 4). |
| caps | `limits.maxBytes` / `limits.maxLines` Host config, checked by `stat` before the bytes are read. |
| crosshair glyph | Local 16px SVG in the icons' 1px stroke; awaits design review. |

Tests: unit specs for locations, view model, target and builder, controller, file reads and the pane (`packages/client/ui-follow-agent/tests`), plus the `apps/web/tests/follow-agent.e2e.ts` browser test with a scripted model that streams a write and an edit.
