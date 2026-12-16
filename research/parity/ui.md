# user-facing experience parity: Claude Code vs EvenDeeper

audit date 2026-12-16. read-only: no product code was changed. this compares what a Claude Code user sees and does (desktop app Code tab and the CLI) with what EvenDeeper's web/desktop client shows today, item by item, and ends with a prioritised gap list.

## how to read this

- **EvenDeeper claims** cite `file:line` under `packages/client/` unless another root is given. Six helper passes read the client packages; coverage is listed at the end so nobody mistakes this for more than it is. Claims that drive a P0 or P1 were spot-checked against the code or the screenshots below.
- **Claude Code claims** cite the docs (docs.claude.com/en/docs/claude-code/* redirects to code.claude.com/docs/en/*):
  - [interactive-mode](https://code.claude.com/docs/en/interactive-mode): shortcuts, quick commands, queueing, task list, `/diff`
  - [desktop](https://code.claude.com/docs/en/desktop): sidebar, worktrees, Changes card and diff view, panes, permission modes, notifications, usage
  - [checkpointing](https://code.claude.com/docs/en/checkpointing): rewind menu
  - [permissions](https://code.claude.com/docs/en/permissions): prompt options and comments
  - and what the Claude Code desktop app running this audit shows (marked "live").
- **severity**: **blocking** = a Claude Code user cannot do the thing or is actively misled; **degrades** = possible but slower, noisier or hidden; **cosmetic** = looks or words only.
- **screenshots** were taken with Playwright against the built web UI (`apps/web/dist`, built 15:02 today, so it already contains the first half of the orange work) using a scripted fake model. They live in `C:\Users\jus\AppData\Local\Temp\claude\s\071428427545\scratchpad\parity-ui\` (scratch, not committed):
  - `01-home.png` start screen
  - `02-slash-menu.png` the `/` menu
  - `03-at-menu.png` the `@` menu
  - `04-transcript-done.png` a finished turn (todo_write, read, grep, glob, edit, reply)
  - `05-group-expanded.png` the same turn after clicking "Completed in 1s"
  - `07-model-picker.png`, `08-permission-picker.png`
  - `09-permission-prompt.png` a `write` call in "Ask permissions" mode (no prompt appears; see 3)
  - `10-running.png`, `11-running-row.png`, `11b-running-row-crop.png`, `12-running-dark.png` running state with a queued message

## overlap with the orange-accent work

Another agent is adding Claude orange right now. Its uncommitted edits touch `ui-theme/src/styles/evendeeper.css` (new `--ed-accent*` tokens, light `#b75a39`, dark `#d97757`), the send button (`ui-conversation/.../InputBar.module.css`), the in-progress todo glyph (`TodoPanel.module.css:133`), markdown links (`ui-primitives/.../MarkdownText.module.css:66-90`), the New session button (`ui-sidebar/.../SidebarRoot.module.css:919-936`), the selected session row (`ui-workspace/.../Rows.module.css:25`) and the running glyph (`ui-chat/src/client/chat/ChatView.module.css:323-383`, `RunningGlyph.tsx`). Everything in section 9 that is about colour belongs to that agent; this doc only lists what is still off. Two things to hand them:

- New session hover darkens twice: `background: var(--ed-accent-hover)` plus the older `filter: brightness(0.92)` (`SidebarRoot.module.css:926-933`), and the appended `letter-spacing: -0.035em` fights `0.04em` at `:327`.
- `.fileMention` inline-code links stay link-blue (`MarkdownText.module.css:330,342,349`) while `.fileLink` went orange.

## 1. the transcript

### 1a. assistant text, code blocks, file links

- **Claude Code:** markdown with highlighted code blocks; file references written as `path:line` are clickable and open the file (live; the desktop Files pane opens at the line).
- **EvenDeeper:** markdown via `ui-primitives` MarkdownText (`ui-chat/src/client/chat/AssistantMarkdown.tsx:88-99`), body 14/24px (`AssistantMarkdown.module.css:9-22`). Code blocks use Shiki with lazy languages (`ui-primitives/src/client/markdown/highlight.ts:21-42`), a copy button and a wrap toggle (`CodeBlock.tsx:112-129,233-243`), a language label at the top left (`04-transcript-done.png`). Line numbers are off by default (`CodeBlock.tsx:43`). File links exist but only for files the turn *produced* or *presented*: `chatFileMentions.forClosing` takes `selectProducedFiles(owner)` and `presentedForClosing(owner)` (`ui-deliverables/src/client/index.ts:106-117`), and only on the final reply (`ui-chat/src/client/chat/AssistantNodeView.tsx:31-39`). In `04-transcript-done.png` both `src/app.ts:2` (inline code) and `src/app.ts:5` (plain text) render as dead text even though the turn edited that file. Clicks open the right sidebar, not an editor (`ui-chat/src/client/apply.ts:296-303`).
- **gap:** arbitrary `path` and `path:line` references are not links; the `:line` suffix defeats the produced-file match.
- **severity:** degrades.
- **fix:** add a generic path/`path:line` linkifier in `ui-primitives/src/client/markdown/MarkdownText.tsx` (inline code and bare text), resolved against the session cwd with the existing `file-path.ts` helper in `ui-chat/src/client/file-path.ts`, and pass the line to the file tab. Keep `chatFileMentions` for the "produced file" preview button.

### 1b. tool-call rows

- **Claude Code:** one compact line per call with a verb and the target: "Read file.ts", "Ran `npm test`", "Edited file.ts +3 −1" followed by the diff inline; a status bullet per call (live).
- **EvenDeeper:** one 24px row: 16px icon, 13px title, dot, summary (`ui-tool/src/client/ToolRow.module.css:1-43`). Titles are nouns, not verbs: Read, Edit, Write, Bash, "Pwsh", Grep, Glob, "Search", "Fetch", "Source code", "Update tasks" (`ui-tool/src/client/model/tool-call-model.ts:31-35,79-132`). The bash summary is the model's *description*, not the command (`terminal-card-model.ts:73-75`; `bash-sample.tsx:73`). `pwsh` has no row of its own and falls back to the generic card (`bash-sample.tsx:155-161`). Every `browser_*` tool shows "Tool call · browser_x · arg" (`tool-call-model.ts:430`). No row shows a duration or a done/failed icon; running is a text shimmer only (`ToolRow.tsx:155-163,460`). The transcript also shows plumbing rows Claude Code never shows: "Context injection · runtime-context", "Context injection · todo-reminder" (`09-permission-prompt.png`; `ui-chat/src/client/chat/ContextInjectionRow.tsx`).
- **gap:** wrong verb form, command hidden behind description, generic browser/pwsh rows, no status glyph, harness plumbing visible.
- **severity:** degrades (the hidden command matters most: you cannot see what ran without expanding).
- **fix:** verb titles and command-as-summary in `ui-tool/src/client/model/tool-call-model.ts` and `terminal-card-model.ts`; a `pwsh` branch in `bash-sample.tsx`; a browser row family (Navigated / Clicked / Typed / Screenshot) in `ui-tool/src/client/toolviews/`; a status bullet in `ToolRow.tsx`; hide context-injection and system-prompt rows unless the work-details mode is `verbose` (`ui-chat/src/client/presentation-policy.ts:27-60`).

### 1c. edits and inline diffs

- **Claude Code:** "Update(file)" / "Edited file +3 −1" with a numbered red/green diff shown inline under the row (live; desktop Changes card shows `+12 −1` that opens the diff view, [desktop](https://code.claude.com/docs/en/desktop) "Review changes with diff view").
- **EvenDeeper:** the `+N −M` counts are colourless until hover (`ui-tool/src/client/ToolRow.tsx:236,329-333`; `ToolRow.module.css:64-89`); the diff is inside the collapsed body, capped at 9 lines (`ui-tool/src/client/model/diff-card-model.ts:8`; `ToolRow.tsx:350-363`). `DiffBlock` has no line numbers, no `+`/`−` marker column and no syntax colour, only row tints (`ui-primitives/.../DiffBlock.tsx:72-80`; `DiffBlock.module.css:43-54`). In a finished turn the edit is behind two clicks: the turn header, then the group (`05-group-expanded.png` shows only "Searched code, read files, edited files").
- **gap:** you never see the diff unless you dig.
- **severity:** degrades.
- **fix:** render edit/write rows open by default with the diff (cap ~20 lines, "show more"), coloured counts always; add a line-number gutter and marker column to `DiffBlock.tsx`; reuse the Shiki highlighter already used by the review tab (`ui-deliverables/src/client/FileDiff.tsx:116-125`).

### 1d. grouped runs of calls

- **Claude Code:** consecutive reads/searches collapse to "Read 5 files, searched 2 patterns" (live); MCP repeats collapse to "Called slack 3 times" ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) Ctrl+O row).
- **EvenDeeper:** consecutive tool and reasoning rows form a group (`ui-chat/src/client/conversation-nodes/process-groups.ts:147-165`); the finished header is a category list without counts, "Searched code, read files, edited files" (`ui-chat/src/client/locale.ts:295-312`; `step-process.ts:28-84`; `05-group-expanded.png`). Then the whole turn's process collapses under "Completed in 1s" on completion (`04-transcript-done.png`; collapse timing setting `locale.ts:404-411`).
- **gap:** no counts, and a double collapse (turn, then group) that hides edits as well as reads.
- **severity:** degrades.
- **fix:** counted summaries ("Read 3 files, searched 2 patterns, edited 1 file") in `step-process.ts` and the locale strings; keep edits, failed calls and permission outcomes outside the collapsed group; default collapse timing to "On next message" so the last turn stays readable.

### 1e. thinking

- **Claude Code:** "✻ Thinking…" while running, then a dim "∴ Thought for 12s" line, expandable with Ctrl+O (live).
- **EvenDeeper:** a collapsed row titled "Think" (`ui-chat/src/client/locale.ts:460`; `ReasoningRow.tsx:59,95-107`), latest paragraph shimmering while streaming (`ReasoningRow.tsx:12-33`). No duration; the string "Thought for a while" exists but is unused (`locale.ts:469`). A setting hides thinking entirely (`AssistantMarkdown.tsx:73-80`).
- **gap:** label and missing duration.
- **severity:** cosmetic.
- **fix:** "Thinking…" while streaming and "Thought for {duration}" after, from the reasoning block timestamps, in `ReasoningRow.tsx` and `locale.ts`.

### 1f. todo / task list

- **Claude Code:** the checklist shows in the status area under the latest output, up to five items, ☐ pending, ◼/highlighted in progress, ☒ struck-through done; Ctrl+T toggles it ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) "Task list").
- **EvenDeeper:** "Tasks" panel docked above the composer (`ui-conversation/src/client/skeleton/TodoPanel.tsx:128-135`), counts header "{done} completed · {active} in progress · {pending} pending" (`:68-79`), expanded by default, click to collapse (`:82`), in-progress spinner in orange (`TodoPanel.module.css:133`), done items grey but not struck through (`:127-129`), 260px scroll cap. In the transcript the `todo_write` row is "Update tasks · N/M completed" with the list only on expand (`ui-tool/src/client/toolviews/todo-row.tsx:30-78`).
- **gap:** close; no strikethrough, no keyboard toggle.
- **severity:** cosmetic.
- **fix:** strikethrough on done and bold on in-progress in `TodoPanel.module.css` (orange agent's file; coordinate); bind Ctrl+T to the panel collapse in `ui-conversation/src/client/apply.ts`.

### 1g. subagent rows

- **Claude Code:** a Task/Agent row with live state, its own tool-use count, tokens and elapsed time, expandable to the subagent's steps; desktop also has a subagent pane ([desktop](https://code.claude.com/docs/en/desktop) "Arrange your workspace").
- **EvenDeeper:** the chat row is a static "Create subagent · description" (`ui-tool/src/client/toolviews/details-row.tsx:27-30,43-89`). Live state, tokens and a ticking duration exist, but only in the Session panel "Subagents" list and the breadcrumb switcher (`ui-subagent/src/client/SubagentCatalog.tsx:251-257,296-314,481-554`). Opening a subagent works (own session or sidebar, `SubagentCatalog.tsx:396-411`).
- **gap:** the transcript row is dead while the subagent runs.
- **severity:** degrades.
- **fix:** feed the catalog's live state (StateDot, tool count, tokens, elapsed) into the subagent tool row in `details-row.tsx`, reusing `SubagentCatalog` selectors; click opens the existing sidebar chat.

### 1h. background task rows

- **Claude Code:** background shells and agents show in the transcript and in `/tasks` / the Background tasks pane; Ctrl+B backgrounds a running call ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) "Background Bash commands").
- **EvenDeeper:** jobs appear only in the Session panel "Background jobs" section with status, stop and a live terminal (`ui-jobs/src/client/index.ts:52-111`; `JobActivityViews.tsx:260-288`). The chat row for a background launch is the generic IN body (`ui-tool/src/client/toolviews/bash-sample.tsx:59-64`). No Ctrl+B.
- **gap:** background work is invisible from the transcript; cannot background a running call.
- **severity:** degrades.
- **fix:** a "Running in background · <cmd>" row with live status from `ui-jobs` in `bash-sample.tsx`; Ctrl+B needs a host-side "move to background" route before any UI.

### 1i. running line: spinner, elapsed, tokens, interrupt hint

- **Claude Code:** `✻ Pondering… (12s · ↑ 1.2k tokens · esc to interrupt)`, orange glyph cycling `· ✢ ✳ ✶ ✻ ✽`, rotating whimsical verbs (live).
- **EvenDeeper:** the glyph cycle is already Claude's (`ui-chat/src/client/chat/ChatView.module.css:323-383`; still asterisk under reduced motion, `RunningGlyph.tsx:7-18`), orange via the new token. Text is "Deep diving for 37s ···" or "{activity} for {duration}" (`ui-chat/src/client/locale.ts:387-389`; `RunningStatus.tsx:36-50`; `11b-running-row-crop.png`). No token counter and no interrupt hint anywhere (`ui-chat` grep; `ui-conversation` has none either).
- **gap:** no tokens, no "esc to interrupt", fixed DeepSeek-era verb, 12px text.
- **severity:** degrades (the interrupt hint is how users learn the key).
- **fix:** append `· ↑ {tokens} tokens · esc to interrupt` in `RunningStatus.tsx` using the live usage that `StatsPills.tsx:251-348` already reads; swap "Deep diving" for a short verb list in `locale.ts` (keep one EvenDeeper verb if branding wants it).

### 1j. interrupt behaviour

- **Claude Code:** a single Esc stops the turn, keeps the work so far, sends queued messages next, and shows "Interrupted by user" ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) Esc row).
- **EvenDeeper:** Esc must be pressed twice within the stop window (`ui-conversation/src/client/stop-sequence.ts`; `stop-shortcut.ts:31-63`; fixed binding `apply.ts:294`; 500ms window `shortcuts/src/client/index.ts:27-28`). A single Esc in the editor only closes menus (`keymap.ts:299-308`). The Send button becomes "Interrupt" when the draft is empty (`InputBar.tsx:379,580-583`). The stopped reply gets an "Interrupted" pill (`ui-chat/src/client/locale.ts:471`). The queue survives the stop (`service.ts:553-558`), but nothing sends it automatically.
- **gap:** Esc-Esc is Claude Code's rewind gesture; EvenDeeper uses it for stop, so muscle memory does the wrong thing in both directions.
- **severity:** blocking.
- **fix:** single Esc stops when no menu/dialog is open (`stop-shortcut.ts`, `apply.ts:289-299`); after a user stop, flush the queue (`service.ts`); free Esc-Esc for rewind (item 4).

## 2. composer

### 2a. @-mention

- **Claude Code:** `@` opens fuzzy file path autocomplete (and live sessions) ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) "Quick commands").
- **EvenDeeper:** `@` trigger served by `ui-input-trigger` (`ui-conversation/src/client/input/hub.ts:401-405`; `contract/input.ts:92-138`), files and sessions per the placeholder; dropped desktop paths become `@path` chips (`ui-conversation/src/client/apply.ts:511-551`). See `03-at-menu.png`.
- **gap:** none material.
- **severity:** cosmetic.
- **fix:** none.

### 2b. slash menu and commands

- **Claude Code:** `/` lists built-ins and skills; built-ins include /clear /compact /model /effort /resume /rewind (/undo) /memory /config /cost /context /init /review /agents /permissions /hooks /mcp /help /status /diff /tasks /branch.
- **EvenDeeper:** the menu has "Add" (File, Goal, Plan, Feedback) and "Commands" (Compact, Permission, Model, Export) plus Skills (`ui-commands/src/client/presentation.ts:19-22,74-86`; `02-slash-menu.png`). The skill row shows "DSH sandbox" in its description. No /clear /resume /rewind /memory /config /cost /context /init /review /agents /permissions /hooks /mcp /help /status /diff /tasks /effort.
- **gap:** most Claude Code commands are missing; several map to UI that already exists (settings, memory page, context meter, review tab, fork).
- **severity:** degrades.
- **fix:** register thin client commands in `ui-commands/src/client/service.ts` that open existing surfaces: /clear (new session in same workspace), /resume (Ctrl+K session search), /memory (Memory settings page), /config (settings), /context (ContextMeter panel), /diff (changes review tab), /branch (existing fork), /effort (effort submenu), /help (shortcut reference), /cost (usage pill). /rewind, /hooks, /mcp, /init, /review need real features.

### 2c. `#` memory shortcut and `!` shell mode

- **Claude Code:** the current quick-command table lists `/`, `!` (shell mode), `@`, `:` and `?`; `#` is no longer listed ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) "Quick commands"). `!cmd` runs a shell command and adds its output to the session.
- **EvenDeeper:** neither `#` nor `!` (`ui-conversation/src/client/apply.ts:272-299`).
- **gap:** no shell mode. `#` is not needed for parity any more.
- **severity:** degrades for `!`.
- **fix:** an `!` trigger in `ui-input-trigger` that sends the line to the host shell tool as a user-run command and appends the result as a user-visible block.

### 2d. image paste, newline, history

- **Claude Code:** paste images, Shift+Enter (and `\`+Enter) newline, Up recalls history, Ctrl+R reverse search.
- **EvenDeeper:** paste in `ui-conversation/src/client/input/editor/keymap.ts:346-362`, drag-drop and picker (`InputBar.tsx:474-533`), png/jpeg/webp/gif (`service.ts:643`); Enter sends, Shift+Enter newline (`keymap.ts:318-345`); Up recall only from an empty draft with the caret at the end, current session only (`keymap.ts:251-261`; `facade.ts:544-564`). No reverse search. The drop overlay is DeepSeek Chat art with hard-coded blue (`ui-attachment/src/DropOverlay.tsx:12-79`).
- **gap:** no Ctrl+R history search; DeepSeek drop art.
- **severity:** cosmetic.
- **fix:** a history popup on Ctrl+R in `keymap.ts` over the prompts `facade.ts:151-163` already collects; replace `DropOverlay.tsx` art with a plain orange-outlined drop zone (orange agent).

### 2e. queued messages

- **Claude Code:** Enter while running queues; queued entries show in grey in the conversation; Ctrl+Enter sends now; Esc interrupts and sends the queue ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) "Queue messages while Claude works").
- **EvenDeeper:** a QueueDock above the composer with edit, remove and "Send queued message now" (`ui-conversation/src/client/queue/QueueDock.tsx:226-341`); Ctrl+Enter on an empty draft sends the whole queue (`view-binding.ts:147-153`); placeholder "Cmd/Ctrl+Enter sends all queued messages now" (`10-running.png`).
- **gap:** close; queue not auto-sent after a user stop (see 1j).
- **severity:** cosmetic.
- **fix:** covered by 1j.

### 2f. permission mode switcher

- **Claude Code:** Manual / Accept edits / Plan / Auto / Bypass permissions; Shift+Tab cycles; desktop Cmd+Shift+M opens the menu ([desktop](https://code.claude.com/docs/en/desktop) "Choose a permission mode"; [interactive-mode](https://code.claude.com/docs/en/interactive-mode) Shift+Tab row).
- **EvenDeeper:** picker with Ask permissions / Auto-accept in workspace / Bypass permissions (+ experimental Auto review) (`ui-permission-presets/src/client/PermissionSelect.tsx:79-219`; `presentation.ts:4-19`; `08-permission-picker.png`). Plan is a separate chip turned on by `/plan` (`ui-plan/src/client/PlanModeControl.tsx:19-70`). Shift+Tab only leaves menus (`keymap.ts:290-298`).
- **gap:** no Shift+Tab cycling; Plan is not in the cycle; labels differ ("Manual", "Accept edits").
- **severity:** blocking (Shift+Tab is the most used Claude Code key after Enter and Esc).
- **fix:** Shift+Tab in `keymap.ts` (when no menu is open) cycles presets then plan, calling the existing `PermissionSelect` setter and `/plan`; add Plan to the picker list; Cmd/Ctrl+Shift+M opens the picker. Rename labels to "Manual" / "Accept edits" only if the semantics match (see `research/UI-WORDING.md` caveat on workspace-write).

### 2g. model picker

- **Claude Code:** model picker under the prompt box, effort menu; Cmd+Shift+I / Cmd+Shift+E ([desktop](https://code.claude.com/docs/en/desktop) "Start a session").
- **EvenDeeper:** trigger shows model and effort, two-level menu with provider groups and search (`ui-model-selection/src/client/ModelSelect.tsx:516-722`; `07-model-picker.png`); `/model` popup (`client/index.ts:127-168`); no `/effort`, no shortcuts. Error copy says "DSH" (`locales.ts:58`).
- **gap:** small.
- **severity:** cosmetic.
- **fix:** `/effort` and two shortcuts in `ui-model-selection/src/client/index.ts`.

## 3. permission prompts

- **Claude Code:** inline prompt that shows the exact command or the edit diff; options "Yes", "Yes, and don't ask again for …" (per repo for Bash, until session end for edits), "No"; Tab on Yes/No opens a comment field sent to Claude; Esc = No; desktop cards offer Allow once / Allow for this session / Always allow / Deny ([permissions](https://code.claude.com/docs/en/permissions) "Permission system", "Add a comment when you answer a permission prompt"; [desktop](https://code.claude.com/docs/en/desktop)). In Manual mode, file edits ask.
- **EvenDeeper:** the prompt replaces the composer, not inline (`ui-approval/src/client/index.ts:97-106`); headline is the requester's reason or "EvenDeeper wants to run {tool} with elevated permissions" (`ApprovalPanel.tsx:11-14`); the command or diff appears only if another plugin fills the optional detail slot (`ApprovalCard.tsx:20,83`), and the card renders no diff itself. Options: Deny, Allow once; "Don't ask again" checkbox only on the `remember` variant, which plain tool approval never passes (`ApprovalPanel.tsx:12-19`; decision type `'allowed-once' | 'rejected'`, `contract/slots.ts:76`). No session scope, no deny-with-feedback, no number keys. **Live check:** in "Ask permissions" a `write` call is not prompted at all; it fails with "Error: [sandbox: file access denied under read-only mode]" (`09-permission-prompt.png`).
- **gap:** the default "ask" mode denies edits instead of asking; prompts lack the diff, session scope and feedback.
- **severity:** blocking.
- **fix:** route sandbox write denials in read-only + ask to an approval request (host side, the sandbox/approval policy, not the client); in the client, fill `conversation.approval.detail` from `ui-tool` with the command (bash/pwsh) and a `DiffBlock` for edit/write; add `allowed-session` and `rejected-with-feedback` decisions to `ui-approval/src/client/contract/slots.ts` with a text field and 1/2/3 keys in `ApprovalCard.tsx`.

## 4. diff review, checkpoints, rewind

- **Claude Code:** a Changes card with `+12 −1` that opens the diff view; line comments (hover, +, Enter, Cmd/Ctrl+Enter to submit) that Claude then applies; Cmd+Shift+D toggles the diff pane ([desktop](https://code.claude.com/docs/en/desktop) "Review changes with diff view"). `/diff` in the CLI ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) "Review changes with /diff"). Checkpoints every prompt; `/rewind` or Esc-Esc opens a menu to restore code, conversation, both, or summarize from/up to a point ([checkpointing](https://code.claude.com/docs/en/checkpointing)).
- **EvenDeeper:** a changed-files card in the turn tail with hover diff preview and a per-turn Review tab (split/unified, Shiki, "Open file") (`ui-deliverables/src/client/ChangedFiles.tsx:17-105`; `ReviewTab.tsx:139-162`; `FileDiff.tsx:116-125`). **The card is gated behind developer tools**: `showCodeDiff: ctx.configForms.developerTools.enabled` (`ui-deliverables/src/client/index.ts:73`), so a normal user sees no Changes card. Scope is one turn; no cumulative session diff, no comments, no accept/reject, no checkpoints, no rewind (grep across the session/workspace/deliverables packages finds only archive undo). `docs/CHANGES-FROM-DSH.md` "Known gaps" already lists "No file rewind for edits".
- **gap:** no rewind at all; diff review hidden by default; no comment-to-fix loop.
- **severity:** blocking (rewind), degrades (diff gating, comments).
- **fix:** (1) drop the developer-tools gate at `ui-deliverables/src/client/index.ts:73` (one line, biggest win per effort); (2) add a session-scope diff address next to the per-turn one in `ui-deliverables/src/client/changes.ts` and a Cmd/Ctrl+Shift+D toggle; (3) rewind needs host file snapshots per prompt (new core plugin) plus a rewind menu in `ui-conversation` bound to Esc-Esc on an empty draft and `/rewind`; conversation-only rewind can reuse fork-at-seq (`ui-workspace/src/client/navigation.ts:340-355`) right away; (4) line comments in `FileDiff.tsx` that post a composed message.

## 5. session management

- **Claude Code:** sidebar with group/sort, archived view, rename by clicking the title, archive from the row menu, Cmd+N new, Ctrl+Tab switch, split view, optional worktree per session in `.claude/worktrees/` ([desktop](https://code.claude.com/docs/en/desktop) "Organize and find sessions", "Run a session in its own worktree"). `/resume`, `/branch`.
- **EvenDeeper:** grouped by workspace, tree or flat; manual or recency order (`ui-workspace/src/client/WorkspaceBrowser.tsx:144-208`); 5 per workspace then "Show N more" (`:57,656-678`); Ctrl+K search over titles and content although the placeholder says "Search session names" (`locales.ts:191`); rename is a modal (`RenameSession.tsx`; double-click `Rows.tsx:583-588`); archive with undo and a stop-and-archive confirm (`ArchiveSession.tsx:130-142`); pin; fork at last completed turn only (`slots.ts:461-462`); no delete; resume restores the last session at startup (`navigation.ts:182-184`). No worktree per session (`tree.ts:417-418` only displays a checkout cwd). Group-by label typo "WorkSpace" (`locales.ts:173`).
- **gap:** no worktrees, no fork-from-message, modal rename, no session switch keys.
- **severity:** degrades.
- **fix:** inline title rename in the conversation header (`ui-conversation/src/client/skeleton/ConversationHeader.tsx`); fork-from-message action on user bubbles calling `navigation.ts` fork with `atSeq`; Ctrl+Tab cycling in `ui-workspace/src/client/shortcuts.ts`; worktree toggle on the start screen needs a host worktree service (EvenDeeper already has enter/exit worktree tools per `research/parity/tools.md`).

## 6. panes

- **Claude Code:** Changes, Browser, Terminal, Files, Plan, Background tasks, subagent panes; drag to arrange; Cmd+\ closes; Ctrl+` terminal; Cmd+Shift+B browser ([desktop](https://code.claude.com/docs/en/desktop) "Arrange your workspace").
- **EvenDeeper:** dockkit right sidebar with up to two split panes, floating tabs, fullscreen (`ui-sidebar-right` locales `:62-93`); terminal tab with agent badge and hand-back (`ui-sidebar-terminal`), browser tab with address bar (`ui-sidebar-browser`), Workspace files tree (`ui-sidebar-files`), document preview, plan preview (`ui-plan/src/client/PlanCard.tsx:43-83`), Session panel with subagents and jobs (`ui-session-panel/src/client/ActivitySection.tsx`). Shortcuts: Ctrl+Alt+B toggle, Ctrl+\ split, Ctrl+W close tab (`ui-sidebar-right/src/client/shortcuts.ts:30-72`).
- **gap:** the panes exist; key bindings and the "tasks" pane differ (tasks are a session-panel section, not a pane).
- **severity:** cosmetic.
- **fix:** add Claude's bindings as defaults (Ctrl+` terminal, Ctrl/Cmd+Shift+B browser, Ctrl/Cmd+Shift+D changes) in the respective `shortcuts.ts`; leave layout alone. (dockkit and documentpreview were only skimmed.)

## 7. status and notifications

- **Claude Code:** OS notification when a session finishes and you are not viewing it ([desktop](https://code.claude.com/docs/en/desktop) "Get notified when a session finishes"); Context card with % full and `/context` breakdown; usage ring for plan usage ([desktop](https://code.claude.com/docs/en/desktop) "Check usage"); CLI warns "Context left until auto-compact: N%".
- **EvenDeeper:** HTML5 notifications "A session finished." / "A session needs your input.", off by default, only while unfocused (`ui-settings-general/src/client/session-alerts.ts:36-49`); completion chime off by default (`behavior.ts:4,44-67`); keep-awake (`apps/desktop/src/keep-awake.ts:9-17`). Context meter under the composer with % and a System/Tools/Messages breakdown (`ui-conversation/src/client/skeleton/ContextMeter.tsx:97-166`), token and cache pills (`ui-chat/src/client/chat/StatsPills.tsx:296-330`). No cost in dollars, no auto-compact warning, no taskbar badge.
- **gap:** no warning before auto-compact; notifications off by default.
- **severity:** degrades (compaction surprises users), cosmetic (defaults).
- **fix:** colour the ContextMeter ring and show "N% left until auto-compact" past a threshold, using the compaction trigger ratio from `packages/compaction/compaction-basic/src/config.ts`; default notifications on in desktop (`behavior.ts`); cost only if the provider reports prices.

## 8. keyboard shortcuts

- **Claude Code:** Esc interrupt; Esc-Esc clear draft or rewind; Shift+Tab mode cycle; Ctrl+O transcript / view modes; Ctrl+R history search; Ctrl+B background; Ctrl+T task list; Ctrl+G external editor; `?` shortcut help; desktop Cmd+/ shortcuts, Cmd+N, Ctrl+Tab, Cmd+Shift+D/B/M/I/E ([interactive-mode](https://code.claude.com/docs/en/interactive-mode) "General controls"; [desktop](https://code.claude.com/docs/en/desktop) "Keyboard shortcuts").
- **EvenDeeper:** fixed Enter, Shift+Enter, Ctrl+Enter, `/`, `@`, Esc-Esc = stop (`ui-conversation/src/client/apply.ts:272-299`); editable app commands with a recorder and conflict check (`ui-shortcuts/src/client/Reference.tsx:27-48,160-227`), Ctrl/Cmd+/ opens the reference (`ui-shortcuts/src/client/index.ts:47-65`) which matches Claude desktop. Missing: single-Esc stop, Shift+Tab, Ctrl+O, Ctrl+R, Ctrl+B, Ctrl+T, Ctrl+Tab, Cmd+Shift+D/M/I/E.
- **gap:** the three highest-traffic keys (Esc, Esc-Esc, Shift+Tab) behave differently.
- **severity:** blocking (covered by 1j and 2f), degrades for the rest.
- **fix:** see 1j, 2f, 4; Ctrl+O cycles the existing work-details modes (`ui-chat/src/client/presentation-policy.ts`), Ctrl+T toggles the Tasks panel, Ctrl+Tab cycles sessions.

## 9. visual language

- **Claude Code:** warm neutrals (cream light, charcoal dark), Claude orange accent, dense rows, the orange `✻` spinner (live).
- **EvenDeeper:** after the orange work, the accent is orange on send, New session, selected row, links, todo spinner and running glyph (`ui-theme/src/styles/evendeeper.css:13-18,36-41,63-65`; screenshots). Still not Claude:
  - backgrounds are blue-tinted (`#fbfcff`, sidebar `#f0f3fa`, dark `#111521`) (`evendeeper.css:22-56`); the boot canvas and Electron fallback colours differ again (`ui-theme/src/boot-theme.ts:15-16`; `apps/desktop/src/main.ts:253-255`), so there is a flash at load;
  - `--even-accent` is still indigo and drives hover washes and the sidebar nav active fill (`evendeeper.css:19,42,60-62`); the active view tab underline is blue (`ui-conversation/.../ConversationRoot.module.css:279-300`; "Chat" tab in screenshots); plan chip, input focus borders, tags, switches, drop zone, user bubble (`design-platform.css:311-312`) are blue/indigo;
  - brand: whale logo and "What are we building?" hero (`EmptyHero.tsx`), Montserrat brand font (`ui-theme/src/styles/base.css:10`), DeepSeek fish fallback logo (`ui-sidebar/src/client/SidebarRoot.tsx:41-49`), "DSH"/"Harness" in error copy;
  - density: transcript 14/24px, tool rows 24px/13px, session rows 32px with a 10px timestamp (`ui-workspace/src/client/rows/Rows.module.css:113-226`); reasonable, slightly airier than Claude desktop. Extra chrome Claude Code lacks: Chat/Trajectory tabs, turn rail, timestamps and thumbs on every message, "Standard mode" chip.
- **gap:** palette outside the accent, brand leftovers, extra chrome.
- **severity:** cosmetic.
- **fix:** orange agent: warm neutral bases, retire `--even-accent` into `--ed-accent`, blue leftovers listed above. Separately: hide the Trajectory tab and turn rail unless developer tools are on (`ui-conversation/src/client/skeleton/ConversationSession.tsx`), and remove "DSH"/"Harness" strings from the locales named above.

## prioritised gap list

Effort: S = under half a day, M = 1 to 3 days, L = a week or more (includes host work).

### P0

1. **Ask mode denies edits instead of prompting** (3). Host: turn read-only sandbox write denials into approval requests under the ask policy. M.
2. **Single Esc should interrupt; Esc-Esc must not stop** (1j, 8). `stop-shortcut.ts`, `apply.ts`, queue flush in `service.ts`. S.
3. **Shift+Tab cycles permission modes including Plan** (2f). `keymap.ts`, `PermissionSelect.tsx`, `ui-plan`. S.
4. **Permission prompt shows the command/diff and offers session scope and deny-with-feedback** (3). `ui-approval` contract and card, detail filled from `ui-tool`. M.
5. **Un-gate the Changes card** from developer tools (4). `ui-deliverables/src/client/index.ts:73`. S.
6. **Rewind / checkpoints** (4). Host snapshots per prompt plus a rewind menu on Esc-Esc and `/rewind`; conversation-only rewind via fork-at-seq first. L (conversation-only: M).

### P1

7. **Edit rows show the diff inline with coloured counts; line numbers in DiffBlock** (1c). `ToolRow.tsx`, `diff-card-model.ts`, `DiffBlock.tsx`. M.
8. **Running line adds tokens and "esc to interrupt"; drop "Deep diving"** (1i). `RunningStatus.tsx`, `locale.ts`. S.
9. **Tool rows use verbs and show the command; pwsh and browser rows; status bullet; hide context-injection rows** (1b). `ui-tool` models and toolviews, `presentation-policy.ts`. M.
10. **Counted group summaries; keep edits outside collapsed groups; don't double-collapse the last turn** (1d). `step-process.ts`, `process-groups.ts`, locale. M.
11. **Missing slash commands that map to existing UI** (2b): /clear /resume /memory /config /context /diff /branch /effort /help /cost. `ui-commands`. S to M.
12. **`path:line` links anywhere in replies** (1a). `MarkdownText.tsx`. S.
13. **Live subagent rows in the transcript** (1g). `details-row.tsx` + `SubagentCatalog` state. M.
14. **Auto-compact warning on the context meter** (7). `ContextMeter.tsx`. S.
15. **`!` shell mode** (2c). `ui-input-trigger` + host route. M.

### P2

16. Background job rows in chat; Ctrl+B (1h). M (Ctrl+B: L).
17. Fork from a message, inline rename, Ctrl+Tab, worktree-per-session (5). S each, worktree L.
18. "Thought for Ns" (1e), task list strikethrough and Ctrl+T (1f), Ctrl+R history search (2d), Ctrl+O view-mode cycle (8), `/effort` and model shortcuts (2g), Claude pane shortcuts (6). S each.
19. Visual: warm neutrals, retire indigo, brand leftovers, hide Trajectory/turn rail by default (9). Orange agent for colour; S to M for the rest.
20. Notifications on by default in desktop (7). S.

## coverage

Read in full by the helper passes: all of `ui-chat` (125 files, about 20k lines, non-English locale blocks skipped), all of `ui-conversation` except non-English locales, all of `ui-tool`, `ui-subagent`, `ui-jobs`, `ui-agent-team`, `ui-workflow-run`, `ui-approval`, `ui-permission-presets`, `ui-user-questions`, `ui-plan`, `ui-model-selection`, `ui-input-trigger`, `ui-commands`, `ui-shortcuts`, `ui-session-status`, `ui-goal`, `ui-secret-mask`, `ui-message-feedback`, `ui-attachment`, `shortcuts`, `ui-workspace`, `ui-sidebar`, `ui-session`, the TS of `ui-session-panel`, most of `ui-deliverables`, `ui-theme`, `ui-brand-official`, `ui-settings-general`, and the ui-trajectory entry files.

Only skimmed or grepped (the "read every line" bar was **not** met here): `ui-trajectory` internals (debug tab), `ui-sidebar-right`, `ui-sidebar-terminal`, `ui-sidebar-browser`, `ui-sidebar-files`, `ui-sidebar-documentpreview`, `ui-dockkit`, `ui-layout`, `ui-open-in-app`, `ui-file-actions`, `ui-settings`, about 70 `ui-primitives` CSS files and 120 TS files outside markdown/code/diff, `apps/desktop/src/main.ts` beyond the window, menu and deep-link sections. None of the P0 or P1 items depend on those packages except pane shortcuts (6). The ~50 smaller client packages not listed (plugin market, schedule, account, settings subpages) were out of scope for the transcript/composer/session experience.

## Status

Fixed (see `research/TUNING.md` P-U1 to P-U6; screenshots in `C:\Users\jus\AppData\Local\Temp\claude\s\071428427545\scratchpad\parity-ui-fixed\`):

- P0 #1 "ask" mode prompts for writes (tool-fs sandbox; tool-permission-rules untouched).
- P0 #2 one Esc interrupts; the queue sends after a stop. Esc-Esc rewind stays unbound (no picker exists).
- P0 #3 Shift+Tab cycle with plan in the picker and a brief highlight on change.
- P0 #4 richer prompt: diff/patch/command inside, Allow once / Allow for this session / Deny with feedback.
- P0 #5 Changes card on by default, with a General setting to hide it.
- orange: sidebar brightness/letter-spacing conflict, blue `.fileMention`.

Left:

- all P1 items (running line with tokens, coloured +N −M edit rows and DiffBlock line numbers, hiding Context injection rows, counted group summaries, Bash command-first rows, `path:line` links).
- session rules are client memory per tool; no command-pattern rules, nothing persisted.
- the plan-mode "Plan" chip duplicates the picker's "Plan mode" label.
- `approval-composer` golden and the edited `queue-actions` / `live-interactions` e2e were not re-run against fixtures.
