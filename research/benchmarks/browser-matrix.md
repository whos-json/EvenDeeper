# What a successful save can hide

Run from the repository root with Node 24 and installed Chrome. The experiment starts a temporary loopback HTTP server and launches isolated headless Chromium processes. It requires no provider key.

```sh
npm ci --prefix packages/preset/agent-preset/skills/evendeeper-preview
node research/benchmarks/browser-matrix.mjs
```

The [recorded matrix](../evidence/browser-matrix.json) includes the checker digest, environment, exact steps, independent measurements, timings and errors. Rerunning replaces that file only after all validations succeed. The checker leaves disposable screenshots in the system temporary directory.

## Method

The fixture must restore “Ada” after closing and reopening a tab within one browser context, fit each viewport and display the complete field label. An independent Playwright probe saves, measures the page and label, closes the tab, opens a new tab and reads the value. It checks the observed faulty widths against the injection plan before scoring.

Two controls save correctly with default or responsive styling. Seven mutations drop the write, write to the wrong key, drop only a narrow write, overflow only the narrow page, overflow only the wide page, persist only within a tab, or clip the field label inside its container. Every mutation still displays “Saved”.

The production preview checker runs each fixture twice per strategy. Both strategies check an empty field, enter “Ada”, click Save and assert “Saved”. One also reloads and checks the field. Both retain the built-in runtime and horizontal overflow checks. The second round reverses fixture and strategy order. A disagreement between repetitions or an unexpected error stops publication.

Each strategy gets one vote per fixture. A failure at any selected width detects the mutation. Single-width scores filter the same paired runs and use the same seven-fault denominator, including bugs confined to the omitted width. There are 36 checker calls and 72 viewport observations. Each elapsed time includes a fresh browser, both widths, screenshots, report writing and teardown. Deliberate assertion failures include polling timeouts. These timings cannot estimate isolated viewport cost or model latency.

## Limits

These are constructed regression cases. They measure the supplied scenarios and checker on this fixture. They do not estimate a real-world failure rate, evaluate a coding model or measure another product. A fresh tab in the same browser context checks tab lifetime only. Durability after process restart and server persistence require separate probes.
