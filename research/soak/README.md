# soak runs

English | [中文](README.zh.md)

**can an unattended run survive the model server going away?**

the [claude vs dsh forensics](../forensics/claude-vs-dsh.md) had runs dying on basalt outages: 62 refused-connection retries across the long project and turns that just ended. the old default retry policy gave up after five retries with at most 10s between them, so roughly 15–30 seconds of outage killed a turn. that's fine for a flaky request. it's not fine for "i restarted the model server while the overnight run was going".

so this folder is a soak harness: one long-ish headless task, a proxy that breaks the model connection on a schedule, and one hard kill of the headless process with a resume.

## what changed in the harness

- **outage budget in the retry policy.** `retryPolicy.outage` on every provider (normal mode): once an outage failure (`TRANSPORT`, `TIMEOUT`, `SERVER`, `RATE_LIMIT`, which covers refused/reset connections, `fetch failed`, 502/503/504/529 and 429) uses up `maxRetries`, the same retry chain keeps going. backoff keeps doubling up to `outage.maxDelayMs` (default 3 min) until `outage.budgetMs` (default 30 min) has passed since the chain's first retry. `Retry-After` is waited verbatim, even past the cap if the remaining budget covers it. client errors (400/401/403/404/413) are never in either set. `outage.budgetMs: 0` brings back the old count-only behaviour. code: [retry-policy.ts](../../packages/llm/llm/src/retry-policy.ts), [llm-retry](../../packages/llm/llm-retry/src/index.ts).
- **no double retry.** pi-ai's own retry is already off (`maxRetries: 0` in [the pi-ai adapter](../../packages/llm/llm-pi-ai/src/adapter.ts)), so `dsh-llm-retry` is the only layer that retries.
- **a status line you can see.** every scheduled retry was already a durable `llm/retry` event and the web chat already renders it as a countdown row. headless `--json` now also prints it: `{"type":"status","phase":"retrying","delayMs":29500,"code":"TRANSPORT","message":"model server unreachable, retrying in 30s",…}`.
- **crash/kill resume.** nothing new needed: `headless --session-id <id> "<prompt>"` already adopts the persisted session, the agent-loop resume closes the interrupted turn (`turn/end` interrupted), answers any call that was still running with `TOOL_OUTCOME_UNKNOWN`, and leaves completed tool results alone. the todo ledger, goal and compaction manifest are projections over the session log, so they come back with it. the soak checks this end to end.

## session auto-resume on desktop

i looked at mounting [session-auto-resume](../../packages/experimental/session-auto-resume/README.md) in the desktop profile and left it as an opt-in (plugins → more → experimental → session auto-resume). what it does: marks every session with a running turn, and on the next host start it restores those sessions and sends a logged "the harness was restarted, continue" message. crash loops (host died within 60s) fall back to asking in a card.

why not on by default:

- desktop doesn't restart a crashed host by itself; the fatal-recovery dialog asks you. so for an unattended night it only kicks in when you next open the app, which is when you can click continue anyway.
- with the default `policy: resume`, quitting the app mid-turn means the work continues on the next launch. that's surprising if you quit to make it stop.
- `DESKTOP_BUNDLES` only seeds new profiles, so existing installs wouldn't get it anyway.

if you want it, switch it on and set `policy: ask` in your profile patch if you'd rather confirm every restart.

## the harness

- [fault-proxy.mjs](fault-proxy.mjs): loopback proxy in front of the model server. `refuse` closes the listener and every open socket so clients get `ECONNREFUSED`, `503` answers every request with a 503, `drop` cuts streaming responses after ~1.5 KB. standalone mode has a control port (`POST :<port+1>/fault {"mode":"refuse","seconds":30}`).
- [soak.mjs](soak.mjs): copies [fixture/](fixture/) (ten modules, ten test files, 18 tests, `node --test`) into a fresh git repo, runs `headless --json` through the proxy with the basalt + evendeeper patches, fires the plan (`refuse:30@3,503:180@8,drop:20@13,killshell@14` by default: each fault fires once the run has made that many tool calls and the previous window closed; `killshell` waits for a shell call so the kill lands mid-command), then resumes with `--session-id`. it samples working set and cpu of the headless node process every 5s with `Get-Process`.
- recorded: fixture tests pass and test files untouched, retries by code, callIds with more than one result, completed calls repeated after the resume (and which of those had side effects), interrupted results, todo items lost or regressed across the kill, wall time, peak rss, cpu seconds.

```sh
node research/soak/soak.mjs                       # local basalt on :8080, proxy on :8193
node research/soak/soak.mjs --plan "refuse:600@3" --deadline-min 40   # a 10-minute outage
```

## results

2026-12-16, local basalt (`qwen4-abliterated-nvfp4`, 4 slots shared with other agents, one run at a time), windows 11, default retry policy unless noted. raw numbers in the `results-2026-12-16-*.json` files.

| run | faults that actually fired | retries | task (18/18 tests, tests untouched) | wall | peak rss |
| --- | --- | --- | --- | --- | --- |
| baseline, `outage.budgetMs: 0` (the old policy) | refuse 60s | 5 transport, then the turn died with `ECONNREFUSED` | **failed** at 22s | 22s | 320 MB |
| run 1 | refuse 30s → 503 for 3 min (back to back) → stream drops for 20s → kill between tool calls → resume | 12 transport, 3 server, longest wait 129s | passed | 335s | 337 MB |
| run 2 | refuse 30s, 503 for 3 min | 6 transport, 9 server, longest 136s | passed | 349s | 329 MB |
| run 3 | refuse 30s, 503 for 3 min, stream drops for 20s (6 streams cut) | 12 transport, 9 server, longest 118s | passed | 363s | 338 MB |
| run 4 | kill **while `pwsh` was running** → resume → refuse 30s, 503 for 3 min, drop window (no traffic landed in it) | 6 transport, 9 server, longest 140s | passed | 343s | 318 MB |

recovery across the kills:

- run 4 (kill mid-command): 25 events were durable at the kill. the resumed turn got 1 interrupted tool result for the `pwsh` call that was running, 0 callIds with two results, 0 completed calls repeated. no todo list existed yet at that point, so this run says nothing about the ledger.
- run 1 (kill between calls): soak.mjs had a bug here (below), so i decoded the log by hand afterwards: the five `write` calls for modules 1–5 finished before the kill and none of them ran again; the resumed turn wrote modules 6–10, ran the tests and closed the same 4-item todo list. the interrupted turn ended with `turn/end` interrupted.
- cpu: 7–12 cpu-seconds per headless process over ~6 minutes. memory stayed flat around 320–340 MB working set, no growth across retries.

## what went wrong, honestly

- **the runs are short.** i was aiming for 30–60 minutes. the model batches all ten modules into one or ten `apply_patch` calls and the whole fixture finishes in ~6 minutes, most of which is the 3.5 minutes of injected outage. so this shows the outage and kill paths work, not that a 6-hour run is stable. a bigger fixture is the next step.
- **tool-call triggers starve.** the plan fires on tool-call counts, and runs 2 and 3 finished before the kill (and in run 2, the drop) came up. run 4 moved the kill to the front.
- **soak.mjs bug in run 1.** the session log is one zstd frame per appended batch and node's `zstdDecompressSync` only decodes the first frame, so the pre-kill snapshot read as 1 event and the automated recovery numbers in run 1 compared against nothing. fixed (split at frame magic) before run 2; run 1 keeps a `note` saying so.
- **slow pickup after a long outage.** once the delay has grown to 2+ minutes, the run sits idle for up to that long after the server is back (run 4: ~95s). that's the price of the 3 minute cap; lower `outage.maxDelayMs` if you'd rather hammer a dead server more often.
- **the web retry row shows "retry 7 of 5"** during the outage phase, because the event still carries the normal-mode `maxRetries`. cosmetic; i didn't touch the client.
- **not covered:** 408/409 handling depends on pi-ai's error text (408 reads as `TIMEOUT` from "Request Timeout"; 409 is not retried), the desktop app was not soaked, and nothing ran longer than the 30 minute budget.
