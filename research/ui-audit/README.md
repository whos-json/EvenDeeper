# ui audit — 2026-12-17

full pass over the desktop app in both shipped themes (light, dark; `system` just picks one of those). every screen got a CDP screenshot at 1440×900 and a scripted WCAG check: each visible text node's colour against the background actually behind it, with alpha layers blended (4.5:1 for body text, 3:1 for large text).

screens: sidebar, new session empty state, a finished chat, the trajectory tab, the permission and model pickers, the More menu, plugins, automation tasks, settings (general, models, agent presets, memory), and the boot splash.

`before-*.png` is the app as it was. `after-*.png` is the app after these fixes. after the fixes the contrast script reports zero failures on every screen in both themes.

## findings and fixes

| # | finding | fix | where |
|---|---------|-----|-------|
| 1 | the empty state sat on a darker rectangle. a radial gradient was bounded by the hero box, so its top and bottom edges showed hard against the canvas (the "weird design") | dropped the gradient. the hero now sits straight on the canvas | `ui-conversation/.../HeroShell.module.css` |
| 2 | hero title too big and too tight: 32px/600 at -0.035em, with the composer chips 12px under it | brand font (Montserrat 500), 22–26px clamp, -0.01em, mark 64px, 20px clear space above the chips | same file |
| 3 | primary actions in two colours: New session was purple, but Add plugin, New, every switch and checkbox were upstream black/white | brand-primary, primary button fill/hover and the text on them now map to the EvenDeeper accent tokens, so every primary affordance shares one ink in both themes (#fff on #6244bf 6.78:1, #171128 on #bba6ff 8.73:1) | `ui-theme/src/styles/evendeeper.css` |
| 4 | the switch "off" track was rgba(0,0,0,.12), about 1.3:1 on white, which fails the 3:1 non-text rule | new `--dsw-alias-switch-track` token (light #8e8ca3 3.27:1, dark #646279 3.22:1). Switch reads it, with the old value as fallback | `evendeeper.css`, `ui-primitives/.../Switch.module.css` |
| 5 | caption text was the upstream blue-grey #adb2b8 in light (1.98:1). it fails on the trajectory lane labels, diff line meta and other captions | light caption #6c6a7f (4.86:1 on layer-2), dark #8f8ca3. both match the violet-grey palette | `evendeeper.css` |
| 6 | sidebar timestamp on the selected row was 4.47:1 on the selected-row wash (light) | light tertiary #636174 → #5c5a6d (4.96:1) | `evendeeper.css` |
| 7 | trajectory kind tags: CONTEXT 3.07:1 (light), ASSISTANT 3.69:1 (light) and 3.94:1 (dark) | tag ink now blends toward primary text instead of secondary, keeping the green and violet hues | `ui-trajectory/.../TrajectoryTable.module.css` |
| 8 | error red #ec1313 was 4.50:1 on white (just under) and 4.17:1 on layer-2 (models "API key missing", Delete) | light error #d91a1a: same red one step deeper, 5.11:1 / 4.74:1 | `evendeeper.css` |
| 9 | sidebar row timestamps at 10px were too small to read comfortably | 11px with tabular numbers so "4min" / "19h" line up | `ui-workspace/.../Rows.module.css` |
| 10 | font stacks skipped the Windows 11 fonts: UI text fell back to plain Segoe UI and code to Consolas | `Segoe UI Variable Text` ahead of Segoe UI, `Cascadia Mono` ahead of Consolas (both ship in C:\Windows\Fonts) | `ui-theme/src/styles/base.css` |
| 11 | boot splash said "HARNESS" (upstream name) | says "EvenDeeper", without the wide uppercase tracking | `web/src/boot-page.ts` + css, tests |

## checked and fine

- dark theme text contrast was already clean everywhere except the trajectory ASSISTANT tag
- menus and pickers (permission, model, More): text all passes, radii match the 10/12px tokens
- focus ring already uses the accent, and `prefers-contrast: more` already collapses tertiary into secondary

## left alone

- the sidebar brand PNG is 1254px and 526KB, shown at about 24px. on one cold start it failed to load once and showed a broken image, then loaded fine on retry. worth shipping a small svg or webp
- page gutters drift by a few px between plugins (x=378–380) and automation tasks (x=376 / 388). small, and it's per-page layout, not a token
- disabled send button contrast is low in both themes. WCAG exempts disabled controls, so left as is
