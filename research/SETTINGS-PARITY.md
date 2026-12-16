# Claude desktop Code-tab settings parity

Status of each Claude desktop (Code tab) setting in EvenDeeper, as of 2026-12-16. "Exists" means a user-facing control already ships; "added" means this change implemented it.

| Claude desktop setting | EvenDeeper equivalent | Status |
|---|---|---|
| Default permission mode for new sessions (ask / accept edits / plan / bypass) | Settings → General default-permission row ([ui-permission-presets](../packages/client/ui-permission-presets/README.md)): Read only, Workspace write, Full access (Auto review when the experimental integration is loaded). Plan mode is a per-session composer control ([ui-plan](../packages/client/ui-plan)). | Exists (preset names differ; plan is per session, not a default) |
| Default model | Host model catalog `default` from deployment config; `/model` and the composer switch per session ([ui-model-selection](../packages/client/ui-model-selection/README.md)). | Partial: no Settings control. Skipped: needs a Host settings write path for the catalog default, which lives in `packages/llm` (owned by another agent). |
| Effort / thinking level | Per-model reasoning efforts in Models settings; per-session effort in the model picker. | Partial: no new-session default control (same reason as default model). |
| Auto-archive after PR merge or N idle days | None. Sessions archive manually. | Missing. Skipped: needs a Host scheduler plus forge PR-merge status wiring. |
| Worktree branch prefix | `worktree` plugin Config field "Prefix for automatically generated branch and checkout names" ([packages/experimental/worktree](../packages/experimental/worktree/src/index.ts)), set in `cordis.yml`. | Exists as config (experimental package) |
| "Use worktree" default | Per new Session worktree option from [client-ui-forge](../packages/experimental/client-ui-forge/README.md). | Partial: no default toggle. Skipped: experimental package, would need a persisted default and composer change. |
| Notify when a session finishes or needs input | Settings → General → Notifications → **Desktop notifications**. | **Added** |
| Notification sound | **Completion chime** (finish only), now shown under Notifications. | Exists (moved from Chat experience to Notifications) |
| Keep computer awake while sessions run | Settings → General → Notifications → **Keep computer awake** (Desktop only). | **Added** |
| Output style (default / explanatory / learning / concise) | Settings → Instructions edits `EVENDEEPER.md`, which can carry style guidance. | Missing as a picker. Skipped: a style choice is model-visible input, which requires a Session event and a system-prompt contribution (AGENTS.md "Model-visible ⟺ logged"); too large for this pass. |
| Theme (system / light / dark) | Settings appearance row ([ui-theme](../packages/client/ui-theme/README.md)). | Exists |
| Font size | Text, code and terminal font and size rows (ui-theme). | Exists |
| Send key (Enter vs Ctrl+Enter) | Settings → General → Interaction → **Send with Ctrl/Cmd+Enter** (default off: Enter sends). Plus the existing "Send behavior while busy" (queue vs steer). | **Added** (follow-up) |
| Show / hide thinking | Settings → General → Chat experience → **Show thinking** (default on). | **Added** (follow-up) |
| Extended context | Per-model context window field in Models settings. | Not applicable as a toggle: DeepSeek context length is a model property. |
| Custom instructions file | Settings → Instructions edits `EVENDEEPER.md` ([ui-settings-instructions](../packages/client/ui-settings-instructions)). | Exists |

## What was added

- **Desktop notifications** (`notify`, default off). Device preference in `evendeeper.behavior.v1`. Turning it on requests browser notification permission. With the `uiSession.sessionStatus` service, a Session that goes from running to stopped notifies "A session finished."; a Session that gains a pending interaction notifies "A session needs your input.". Only while the window lacks focus and permission is granted; a Session first seen already running or waiting does not notify. Clicking the notification focuses the window. Works in Web (browser Notification API) and Desktop (Electron renderer Notification; the Desktop permission handler allows non-media permissions).
- **Keep computer awake** (`awake`, default off, shown only when `dshDesktop.power` exists). While any Session is running, the renderer sends `dsh-desktop:power-keep-awake` `true`; Electron main holds one `powerSaveBlocker` `prevent-app-suspension` request and releases it on `false`, window close, navigation, or renderer exit. Only the product main document can send it.
- Completion chime moved to the Notifications group next to the new switches; the Chat experience group keeps turn duration, wrapping and reduced motion.

Files: `packages/client/ui-settings-general/src/client/{behavior.ts,BehaviorRows.tsx,index.ts,locales.ts,session-alerts.ts}`, `src/types.ts` (`DesktopPowerBridge`), `package.json` and `tsconfig.client.json` (ui-session-status type dependency), README.md / README.zh.md / README.i18n.yaml; `apps/desktop/src/{keep-awake.ts,ipc.ts,preload-app.ts,main.ts}`; tests `packages/client/ui-settings-general/tests/{session-alerts,behavior,apply}.client.spec.ts`, `apps/desktop/tests/{keep-awake,preload-app}.spec.ts`.

## Follow-up: send key and show thinking

- **Send with Ctrl/Cmd+Enter** (`ctrlSend`, default off). General settings mirrors it as `data-even-ctrl-enter-send` on the document element, the same way existing flags (`data-even-nowrap`, `data-even-hide-duration`) reach their consumers. The composer keymap (`ui-conversation/src/client/input/editor/keymap.ts`) reads it on each Enter, after the IME composition guard and after menu arbitration: plain Enter returns to Lexical plain-text, which inserts a line break; exactly Ctrl+Enter or Cmd+Enter submits with the configured delivery mode. Limitation: in this mode the complementary (accelerated) delivery has no keyboard gesture, and the shortcut catalog and steer placeholder still describe the default keys.
- **Show thinking** (`thinking`, default on). Off sets `data-even-hide-thinking`; `AssistantMarkdown` in ui-chat follows it through a new `useDocumentFlag` hook and does not render reasoning blocks, and renders nothing for a reasoning-only group part, so no empty or unlabeled region reaches screen readers. Each rendered reasoning wrapper now carries a stable `data-chat-reasoning` attribute. Limitation: hidden reasoning is not rendered at all (no collapsed placeholder); turn-process titles and the running status are unchanged.
- Files: `ui-settings-general/src/client/{behavior.ts,index.ts,locales.ts}` (4 keys × 8 locales); `ui-chat/src/client/chat/{AssistantMarkdown.tsx,document-flag.ts}`; `ui-conversation/src/client/input/editor/keymap.ts`; tests `ui-chat/tests/reasoning-row.client.spec.tsx`, `ui-conversation/tests/keymap-routing.client.spec.tsx`, `ui-settings-general/tests/{behavior,apply,groups}.client.spec.ts(x)`; README en/zh pairs of all three packages.
- Verified: vitest `packages/client/ui-chat` + `packages/client/ui-conversation` (125 files, 2130 tests) and `ui-settings-general` with the new specs (17 files, 197 tests); `tsc --noEmit -p` on the three `tsconfig.client.json`; i18n, export-jsdoc, empty-catch, unknown-casts, doc-budgets gates; translation pairing re-recorded for the three READMEs. Not checked in a running app.

## Verification

Passed: vitest on `packages/client/ui-settings-general` plus `apps/desktop/tests/keep-awake.spec.ts` and `preload-app.spec.ts` (17 files, 169 tests); `tsc --noEmit -p packages/client/ui-settings-general/tsconfig.client.json`; `tsc --noEmit -p apps/desktop/tsconfig.host.json` (after `tsc -b` of the settings package so Desktop sees the new `types` export); `verify-client-ui-i18n`, `verify-locale-metadata`, `verify-export-jsdoc`, `verify-empty-catch`, `verify-no-unknown-casts`, `verify-package-dependencies`, `verify-optional-dependency-imports`, `verify-doc-budgets`; translation pairing re-recorded. `gen-config-catalog` not run: no plugin config schema changed.

Not verified: nothing was checked in a running Web or Desktop app. Unchecked in practice: that Windows shows renderer notifications for the packaged app (needs an AppUserModelID, which the installer normally sets), that `powerSaveBlocker` actually prevents sleep, and that the notification title (the document title) reads well.
