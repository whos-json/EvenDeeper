# UI wording: Claude Code terms

EvenDeeper's UI copy now uses Claude Code's terms (desktop Code tab and CLI) wherever EvenDeeper has the same concept. Only the values changed. Keys and behaviour are the same, and the brand stays "EvenDeeper". All 8 locales were updated. The table shows the English text. zh uses the usual Chinese UI phrasing (询问权限 / 自动接受编辑 / 绕过权限, 不再询问, 立即发送, 对话已压缩, 已中断, 记忆).

## Renamed

| Old (en) | New (en) | Claude Code source term | Surface (package · key) |
|---|---|---|---|
| Waiting for approval | Waiting for permission | permission prompt | ui-approval · `waiting`; ui-workspace · `status.waitingApproval` |
| Approval details | Permission request details | permission request | ui-approval · `detail.aria` |
| Tool {toolName} requests privileged execution | EvenDeeper wants to run {toolName} with elevated permissions | "Claude wants to …" | ui-approval · `escalation` |
| Reject | Deny | Deny | ui-approval · `reject` (button + Esc shortcut label) |
| Remember my choice | Don't ask again | "Yes, and don't ask again" | ui-approval · `rememberChoice` |
| Remember my choice for this app | Don't ask again for this app | same | ui-approval · `rememberChoiceForApp` |
| Approval | Permission | permission prompt | ui-workspace · `status.compact.approval` (session row badge) |
| Approval area | Permission prompts | permission prompt | ui-shortcuts · `approval` (shortcut group) |
| Read Only | Ask permissions | permission mode `default` ("Ask permissions") | ui-permission-presets · `preset.readOnly` (settings + composer picker) |
| Workspace Write | Auto-accept in workspace | permission mode `acceptEdits` | ui-permission-presets · `preset.workspaceWrite` |
| Full access | Bypass permissions | permission mode `bypassPermissions` | ui-permission-presets · `preset.fullAccess` |
| Enable Full access? / Enable Full access | Enable Bypass permissions? / Enable Bypass permissions | same | ui-permission-presets · `confirm.title`, `confirm.enable` (+ the noun in `confirm.description`) |
| Default session permission | Default permission mode | permission mode | ui-permission-presets · `title` |
| Access mode, current: {name} | Permission mode, current: {name} | permission mode | ui-permission-presets · `mode` (composer picker aria-label) |
| Switch the permission preset (sandbox mode + approval policy) | Switch the permission mode (sandbox + approval policy) | permission mode | ui-commands · `description.permission` |
| Message or run a task, / commands, @ files or sessions | Ask EvenDeeper to do something, / commands, @ files or sessions | "Ask Claude …" composer | ui-conversation · `placeholder.default` |
| Stop generating | Interrupt | "esc to interrupt" | ui-conversation · `input.stop` |
| Steer message / Steer | Send now | Queue / Send now | ui-conversation · `input.send.steer`, `settings.enter.steer` |
| Steer queued message | Send queued message now | Send now | ui-conversation · `queue.steer` |
| Steering is available only while the agent is running | Send now is available only while EvenDeeper is running | Send now | ui-conversation · `queue.steer.unavailable` |
| Steering failed. Try again. | Send now failed. Try again. | Send now | ui-conversation · `queue.steerFailed` |
| Cmd/Ctrl+Enter steers all queued messages | Cmd/Ctrl+Enter sends all queued messages now | Send now | ui-conversation · `placeholder.steerQueue` |
| Use the complementary Queue / Steer action | Use the complementary Queue / Send now action | Queue / Send now | ui-conversation · `shortcut.complementary` |
| To-dos | Tasks | Tasks (task list) | ui-conversation · `todo.title` (task list card) |
| Update to-do list | Update tasks | Tasks | ui-conversation · `todo.rowTitle` |
| The to-do list is empty | No tasks | Tasks | ui-conversation · `detail.todo.empty` |
| Approve | Approve plan | Approve plan | ui-user-questions · `plan.approve` (plan review card) |
| Request changes | Keep planning | "No, keep planning" | ui-user-questions · `plan.discuss` |
| Context compacted | Conversation compacted | "Conversation compacted" | ui-chat · `message.compaction`; ui-trajectory · `layout.compacted` |
| Compacting context… | Compacting conversation… | "Compacting conversation…" | ui-chat · `message.compaction.running`; ui-trajectory · `layout.compacting` |
| Stopped | Interrupted | "Interrupted by user" | ui-chat · `message.stopped` (turn header + reply tail) |
| New Session | New session | New session | ui-sidebar · `session.new`; ui-workspace · `session.new` (fr also fixed: "Nouvelle séance" became "Nouvelle session") |
| Instructions | Memory | /memory | ui-settings-instructions · `nav` |
| User instructions / Project instructions / Personal project memory | User memory / Project memory / Project memory (local) | /memory: user, project, project (local) | ui-settings-instructions · `user`, `project`, `local` |
| Edit the instruction files the agent reads… | Edit the memory files EvenDeeper reads… | memory files | ui-settings-instructions · `description`, `noProject`, `loadFailed` |

On semantics: `read-only` + ask maps to "Ask permissions" because writes go through a permission prompt. `danger-full-access` + approval `never` is exactly "Bypass permissions". `workspace-write` maps to "Auto-accept in workspace" because workspace edits go through without a prompt. One caveat: inside its sandbox, workspace-write also runs commands without asking, while Claude Code's Accept edits still asks before commands. So the label says it allows a little less than it does. It never claims more.

## Deliberately not renamed

- **"Auto review" (experimental permission mode)**: it is the name of the `auto-review` plugin. That plugin's own metadata, denial notices ("Rejected by Auto review") and tool rows use the name, and they are outside this package's dictionaries. Calling the picker entry "Auto mode" would make one feature show two names.
- **"Allow" / "Allow once"**: these already match Claude Code. EvenDeeper has no separate "Allow for this session" scope: remembering a choice persists it, and that is what the "Don't ask again" checkbox says.
- **"Plan mode on" chip, /plan, /compact labels**: these already use Claude Code's words. `description.compact` stayed as "Compact older conversation history". Claude Code's "Clear conversation history but keep a summary" would overstate it, because DSH keeps recent items.
- **"Plan review" header, "Refuse"**: Claude Code has no separate "refuse the plan" action. "Ready to code?" doesn't fit plans that aren't about code.
- **"Deep diving…" running status**: this is EvenDeeper's own spinner verb, the same way Claude Code uses its own whimsical verbs.
- **Hero placeholder ("Describe a task, @ a file…")**: kept as-is. It is already an imperative, Claude-style prompt.
- **"Queue" / "Queued"**: already Claude Code's term.
- **"Task stopped" and the DSH-process crash notice**: these come from a host or process failure, not a user interrupt. The "DSH" brand string in `message.failure.interrupted` is a branding question, not a terminology one.
- **Team tasks, automation tasks, "Shared tasks"**: these are different concepts from the session task list.
- **Hooks / MCP servers / Output style settings pages**: no such client settings pages exist yet.
- **Liveshare "仅可查看" (view only)**: this is liveshare's share tier, not the permission mode.
- **Model-facing text** (skills, system prompts, recorded session fixtures): out of scope. Note that `diagnose-windows-sandbox-acl` still tells the model the mode is "full access (Chinese UI: 完全权限)". Its UI label is now "Bypass permissions" / 绕过权限, so that skill text should be updated together with its recorded snapshot `snapshots/session/windows-acl-skill`.
