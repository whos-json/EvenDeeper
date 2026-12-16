---
name: evendeeper-preview
description: Check local UI interactions, layout and persistence in isolated headless Chrome.
---

Run the project tests first. For automatic verification after edits, check the workspace root for `.claude/launch.json`. If `autoVerify` is false, skip the automatic preview and report it as skipped. Explicit user requests for a preview still apply. Never run launch commands from that file. Start a trusted loopback HTTP fixture with disposable data and browser auto-open disabled. Keep secrets out of scenarios, URLs and screenshots. Use a direct page URL and same-origin assets. This helper buffers responses, so avoid streaming HTTP fixtures. Browser routing does not isolate the server or protect against hostile applications.

Run `node "<skill-directory>/check.mjs" --auto scenario.json` from the project root. Omit `--auto` only for a user-requested check. If dependencies are missing, run `npm ci --prefix "<skill-directory>"` in a writable checkout. If Chrome is unavailable, report the blocker. Never attach to an existing browser, open a visible window or use desktop input for preview checks.

```json
{"url":"http://127.0.0.1:5173/settings","steps":[{"visible":"dialog"},{"fill":"#name","value":"Ada"},{"click":"#save"},{"hidden":"dialog"},{"reload":true},{"input":"#name","value":"Ada"}]}
```

Use actual selectors from the page. Assert visibility before testing disappearance with the same selector. Finish with an observable assertion such as `{"text":"#error","value":"Required"}`. The 390 and 1440 pixel checks start with separate storage. Reload within a check to test persistence. Inspect both screenshots in the printed evidence directory for clipped text, spacing and alignment. Keep evidence private. Reproduce failures and rerun after edits. Report untested paths. Shut down only the servers you started.
