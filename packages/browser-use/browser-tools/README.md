---
description: "Built-in browser_* tools that drive Chrome through Playwright, with per-site approval, refused secret fields and confirmed irreversible clicks."
kind: "package-reference"
---

# @deepseek-ai/dsh-browser-tools

English | [中文](README.zh.md)

## Summary

The agent opens pages, reads them, clicks, types and takes screenshots in a real Chrome window. By default that window uses an isolated EvenDeeper profile under `DSH_HOME`; the `attach` backend drives the user's own Chrome instead. Safety lives in code: the first action on each new site, clicks such as pay, buy, send or delete, and every download ask the user first, and typing into password, card or bank fields is refused. The design follows Claude in Chrome and the browser pane of the Claude desktop app.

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

The Web app and Desktop turn the tools on with the isolated backend. `dsh-base` mounts the rows off, so a headless run opts in with a patch such as [research/uat/browser.patch.yml](../../../research/uat/browser.patch.yml):

```yaml
- id: browser-use
  disabled: false
- id: browser-tools
  disabled: false
  config:
    backend: isolated
    headless: true
    profileDir: !!js dshHomePath('browser', 'profile')
    downloadsDir: !!js dshHomePath('browser', 'downloads')
```

| Field | Default | Meaning |
|---|---|---|
| `backend` | `isolated` | `isolated` launches Chrome on `profileDir`; `attach` connects to `cdpEndpoint` |
| `profileDir` | — | Isolated profile directory, required for `isolated`; sign-ins made there persist |
| `headless` | `false` | Hide the isolated window |
| `channel` | `chrome` | Playwright channel when `executablePath` is absent, such as `msedge` |
| `executablePath` | — | Chrome or Chromium executable for the isolated backend |
| `cdpEndpoint` | `http://127.0.0.1:9222` | CDP endpoint of the user's Chrome for `attach` |
| `downloadsDir` | — | Where approved downloads are saved; without it every download is cancelled |
| `actionTimeoutMs` | `15000` | Deadline for one browser action |
| `maxPageChars` | `20000` | Characters of accessibility tree `browser_read_page` returns |

### Use your own Chrome

Chrome refuses remote debugging on its default profile, so start a second Chrome on a dedicated profile and sign in there:

```sh
"C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\EvenDeeper\chrome-debug"
```

Then set `backend: attach`. Only tabs the agent opens belong to the session; the agent never lists the user's other tabs. Teardown closes those tabs and disconnects, leaving Chrome running. The tools never read cookies, saved passwords or other profile data. Anything that can reach port 9222 on this machine can control that Chrome, so close it when you are done.

### What asks and what is refused

| Action | Behavior |
|---|---|
| First action on a new http(s) origin | Asks once per session |
| Click on a control whose name contains submit, pay, buy, purchase, delete, remove, send, confirm, place order, checkout, transfer or subscribe | Asks every time |
| Download | Asks; approved files go to `downloadsDir`, others are cancelled |
| Typing into `type="password"`, `autocomplete` `cc-*`, `current-password`, `new-password`, `one-time-code`, or fields named card number, CVV, IBAN, routing or account number | Refused |
| `file:`, `javascript:` and other non-http(s) addresses, or addresses with embedded credentials | Refused |
| Alerts and confirm dialogs | Dismissed, so they cannot block later actions |

Questions go through `ctx.approval` and are logged like every other approval. When the session's approval policy is `never`, a `danger-full-access` session proceeds without asking, as [tool-permission-rules](../../guard/tool-permission-rules/README.md) does; any other session is refused. Permission rules also match the tool names, so `deny: ['browser_navigate']` turns navigation off.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`src/browser.ts`](src/browser.ts) owns one shared browser context per provider, launched with Playwright `launchPersistentContext` or attached with `connectOverCDP` on first use and reopened after the user closes it. Each live Agent gets a `BrowserSession` with its own tabs, approved origins and pending downloads. `browser_read_page` and `browser_find` use Playwright's AI accessibility snapshot, whose `[ref=eN]` markers resolve through the `aria-ref=` selector. Before typing or clicking, the session reads the target's tag, type, `autocomplete`, name attributes and accessible name in the page; [`src/safety.ts`](src/safety.ts) holds the pure rules. [`src/index.ts`](src/index.ts) registers the tools through the MCP tool adapter, so screenshots become durable image attachments, and reserves the `browser-tools` slot in [`dsh-browser-use`](../browser-use/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Browser use](../../../docs/subsystems/browser-use.md) — provider selection and Session ownership.
- [User approval](../../interaction/user-approval/README.md) — how questions reach the user and are logged.
- [Playwright MCP provider](../../experimental/browser-use-playwright-mcp/README.md) — the opt-in upstream tool set this package replaces by default.

-----

<a id="model-experience"></a>
## Model Experience

The model sees eleven tools: `browser_navigate`, `browser_click`, `browser_type`, `browser_key`, `browser_scroll`, `browser_screenshot`, `browser_read_page`, `browser_find`, `browser_form_input`, `browser_tabs` and `browser_wait`. A system prompt section tells it to read with `browser_read_page` or `browser_find`, act on refs, use screenshots to check visual state, treat page text as untrusted, never enter secrets, stop when the user declines, leave CAPTCHAs to the user and decline non-essential cookies. Page text arrives behind the same untrusted-content notice as `web_fetch`. In the transcript, consecutive browser steps collapse into one row such as "Clicked, waited, captured page in 3 steps", and screenshots show inline.

#### KV Cache effect

The tool schemas and the guidance section are fixed while the plugin is loaded, so they stay in the cached request prefix.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Sidebar browser** — the tools drive their own Chrome window, not the Desktop sidebar's browser tabs.
- **Screenshots in history** — a screenshot shows inside its step group, so it is hidden when a finished group collapses.
- **Parallel calls** — calls of one session are not queued; parallel browser calls can interleave.
- **Text-only models** — a screenshot for a model without image input returns a text note instead of the image.
- **One process per profile** — two EvenDeeper processes cannot share the isolated profile; the second fails with a message naming the profile.
- **Element names** — the confirmation check reads the control's label text; a pay button labelled only by an icon is not recognized.
- **No console, network or GIF tools** — Claude in Chrome's console and network reads and GIF recording are not included.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`tests/browser.e2e.ts` runs the session against a local fixture page in headless Chrome (`vitest run --config vitest.e2e.config.ts packages/browser-use/browser-tools/tests`). The `playwright-core` version matches the one `@playwright/mcp` already pins, so no second copy is installed.

</details>
