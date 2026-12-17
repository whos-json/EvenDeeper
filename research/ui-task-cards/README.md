# inline task and subagent cards

porting how the claude code desktop app shows a plan and its subagents in the chat.

## what claude does

- **task card**: a rounded bordered card pinned under the latest message. bold one-line heading, then one row per step: filled check (done, muted), spinning ring (in progress, bright), dashed ring (pending). it updates live.
- **subagent card**: one compact card per spawned agent. title, model chip, status dot, `›`, and a muted line under it that says what the agent is doing right now. clicking it opens the agent's transcript.
- **collapsed lines**: muted one-liners with a trailing `›` and a shimmer while they're active.

## what evendeeper had

- the todo list was a strip docked above the composer, not in the chat.
- `subagent` calls used the generic details row ("Subagent · <description>"), folded into the turn's collapsed process group. there was no live child status and no way to open the child from the row.
- collapsed rows had a leading icon only, with no trailing `›`.

## what changed

| piece | where |
|---|---|
| new `conversation.chat.tail` slot, rendered right after the last chat row | `ui-chat` ChatView, declared in `ui-conversation` |
| todo card moved into that slot and restyled as a bordered card. heading is the active item's `activeForm`. the done tick is cut out of the disc with an svg mask so it reads on any theme | `ui-conversation` TodoPanel |
| `subagentActivity` projection: latest tool call (+ one-line arg detail) of a subagent's open turn, cleared at turn end. it only folds for sessions with a subagent descriptor | `subagent/subagent` projection.ts |
| `SubagentToolCard`, registered for `subagent` / `subagent_fork` at priority -10 so it shadows the details row. it links to the child through the parent's `subagentCatalog`, by agent name once the receipt lands and by description before that. it shows model (`modelSelection`), dot (running / done / failed / idle) and the live step, and opens the child on click | `ui-subagent` |
| root delegation calls get `groupTree: 'turn'`, so the card stays visible outside the folded process like claude's | `ui-chat` conversation-nodes/tool.ts |
| trailing `›` on every expandable disclosure row, rotated down while open | `ui-primitives` DisclosureRow |

everything uses existing theme tokens (`--dsw-alias-*`, `--ed-accent`, `--dsw-radius-lg`). no theme files were touched.

## screenshots (real app, cdp on :9334, local qwen4)

1. `1-intermediate-subagent-card-hidden-in-group.png`: first pass. the task card is live, but the subagent card is swallowed by "Updated the plan and coordinated subagents". this led to the `groupTree: 'turn'` fix.
2. `2-live-task-card-and-subagent-card.png`: live. the task card is headed by the active form with a spinner on step 1. the subagent card shows its model, a running ring, and `grep · packages/client/ui-subagent/src`. the trailing `›` shows on "Retried model request (6/5) · 17s".
3. `3-finished-task-card-and-subagent-card.png`: finished. the card reads "completed · 12s" with a green dot, and the task card has all three steps checked.
4. `4-failed-child-card.png`: the child hit the model server's ram guard, so the card shows a red dot and "Failed · 51s".
5. `5-card-opens-child-transcript.png`: clicking the card opens the child's transcript.

i have no "before" screenshots of the original ui. the dev app links package `lib/` builds, so showing the old ui would have meant rebuilding the old code while other sessions were building into the same tree. the "what evendeeper had" section above describes it instead.

## known gaps

- two concurrent `subagent` calls with the same description share the newest catalog entry until their receipts land (marked `shortcut:` in the code).
- when the parent turn dies (e.g. the ram guard), the task card keeps spinning on its last `in_progress` item because the list is never rewritten. claude has the same behaviour, but it reads as stale.
- the task card sits below the "Calling tools for …" running line rather than above it, because that line lives inside the chat flow slot.
