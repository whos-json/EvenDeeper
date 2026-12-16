# rust, native code and startup: what's actually worth doing

research and planning only. nothing here is built yet, and no product code changed. every recommendation has to pass one hard rule: **the agent's output doesn't change**. model requests stay byte-identical (prompts, tool descriptions, tool results, ordering) and tools behave the same. anything that breaks that is marked "changes output".

## summary

1. **don't rewrite in rust.** the harness isn't the slow part. a step spends ~86% of its time waiting on the model and tools, the busy js is ~30–35 ms a step, and a median benchmark task runs 31 s. a perfect rust rewrite of ~750k lines would save a few seconds per task at most.
2. **biggest cheap win: run benchmarks from the built `lib/` instead of tsx.** cold start went from ~5.3 s to ~3.3 s, about 2 s per task, and all 30 recorded requests were byte-identical (2.28 MB). it touches one research file and no product code.
3. **next: the node compile cache, then prebundling the few third-party deps that load hundreds of files.** a headless boot loads 1,473 modules (14.8 MB). openai, pi-ai, execa and zod alone take ~600 ms unbundled and ~53 ms bundled. the compile cache gave ~0.5–0.9 s on a loaded box, also byte-identical.
4. **electron → tauri isn't worth it.** it would save ~370 MB of disk out of a 1.2 GB install. published numbers show no memory win on windows once webview2 is counted. the hard parts (`<webview>`, shared-texture gpu frames, keyboard interception, websocket cookie auth, the updater) are weeks of risky work.
5. **git bash in the sandbox isn't a rust problem, and it isn't a few lines of config either.** i reproduced it: there are two separate access-denied walls (an existing medium-integrity msys namespace, then msys's own signal pipe). the realistic fixes are a dedicated sandbox user or microsoft's new MXC containers. it also changes output on purpose (the bash tool becomes usable in confined modes), so it needs its own decision.

## options, ranked by value to you

| # | option | user-visible benefit | effort | risk | breaks or blocks | quality impact | recommendation |
|---|---|---|---|---|---|---|---|
| 1 | benchmarks launch built `apps/cli/lib/bin.js`, not tsx on source | **-2.0 s cold start per task** (5.3 → 3.3 s, measured), -60 MB rss (364 → 302 MB) | 0.5 day | low: a stale `lib/` would silently test old code, so add a freshness check | nothing upstream; `research/uat/run.mjs` is fork-local | **none, shown**: 30-step session requests byte-identical, src vs built | do it first |
| 2 | node compile cache (`module.enableCompileCache()`) in the CLI launcher, desktop host and bench runner | ~0.5–0.9 s cold start (measured on a loaded box, noisy); also helps desktop app launch | 0.5–1 day | low: v8 code cache only; node rejects stale entries itself; `NODE_DISABLE_COMPILE_CACHE=1` turns it off | none; tiny upstream diff | **none, shown**: 30-step requests byte-identical, built vs built+cache | do it |
| 3 | prebundle heavy third-party deps into the plugin that owns them (pi-ai + openai in `llm-pi-ai`, opentelemetry + got in `telemetry/otel`, domino in `tool-web`, execa in the cli) | estimated -0.6 to -1.0 s cold start: those deps are ~780 of 1,473 modules; 4 of them went from ~600 ms to ~53 ms in isolation | 2–4 days | medium: duplicated module instances (`instanceof`, singletons), `import.meta.url` asset paths, lazy provider imports | small conflicts in build config on upstream merges | none expected; prove it with the same byte-compare plus `pnpm run test:snapshot` | do it after 1–2, one package at a time, keep zod and cordis external |
| 4 | warm daemon for benchmarks (one process serves many tasks) | saves the remaining ~1.5–3 s per task | 4–6 days | high: state leaks between tasks (caches, env, cwd, module-level singletons), which is exactly what changes output | the bench methodology; claude-code comparisons stop being like for like | changes output risk; you'd have to show every task's requests match a cold run | not now. after 1–3 the remaining saving is small |
| 5 | git bash under the windows-acl sandbox (dedicated sandbox user, or MXC) | bash usable in read-only / workspace-write instead of pwsh (pwsh 5.1 quoting causes failures, `docs/CHANGES-FROM-DSH.md`) | spike 1–2 days, then 1–3 weeks | high: security-sensitive; the sandbox-user route needs admin setup | the sandbox design notes; upstream's windows-acl tests | **changes output** (on purpose): the bash tool description and results differ in confined modes. benchmarks run `danger-full-access`, so they don't change | spike only if you use confined modes day to day |
| 6 | electron → tauri | -~370 MB install (of 1.2 GB); **no memory win on windows** (published: electron ~282 MB vs tauri ~313 MB) | 6–10 weeks | high | the whole desktop app, updater, publisher; upstream desktop merges become impossible | none on the agent, but a huge UI regression surface | don't |
| 7 | node SEA single exe | none for speed; the exe is already electron + bundled node | 1–2 weeks | high: needs one bundled file or node 26's experimental VFS; plugins are resolved from disk | the plugin loader | none expected, unshown | don't |
| 8 | bun or deno runtime | maybe faster startup | weeks | high: different fs, encoding and child-process behaviour; koffi, node-pty and job objects on windows | everything native | **changes output** (tool behaviour) | don't |
| 9 | rust for hot spots (repo-map, bm25, json, diff, token counting) | ~0 ms in practice (see measurements) | days each | medium | upstream merges | none expected | don't |
| 10 | full rust rewrite | at most a few seconds per task | years (750k lines) | extreme | every upstream merge, both sdks, the plugin ecosystem | changes output | don't |

## measurements

all on this box: windows 11 build 26300, node 24.19.0, a local model server and a 4-job benchmark running at the same time, and only ~2.6 GB of ram free. absolute numbers drift by a second or more between batches, so compare within a batch.

### method

- a scratchpad copy of `research/perf/bench.mjs` that takes a custom entry, node args and env. it uses the same instant mock model (`research/perf/mock-openai.mjs`), probe (`research/perf/probe.mjs`) and overlay (`research/perf/mock.patch.yml`). cold start is the time from spawn to the first model request.
- request equality: i normalised the per-run root path out of `requests.main.jsonl`, then ran `cmp`.
- module count: an `--import` hook using `module.registerHooks` that records every `file:` url loaded, plus its size.
- hot spots: called `buildRepoMap`, `bm25Scores` / `splitPassages` and `JSON.parse` directly from source, median of 3.

### startup (headless, cold, medians of 3)

| launcher | cold start | peak rss | requests vs source |
|---|---|---|---|
| tsx on source (what `research/uat/run.mjs` does today) | 5,330 ms (5,328 / 5,331 / 6,348) | 343 MB | baseline |
| built `apps/cli/lib/bin.js` | 3,283 ms (3,048 / 3,283 / 3,444) | 302 MB | identical (cold, and the 30-step session) |
| built + `NODE_COMPILE_CACHE` (interleaved with plain built, box busier) | 5,060 ms vs 5,963 ms plain | 302–315 MB | identical (30-step session) |
| 30-step session, one run each: src / built / built+cache | 5,051 / 3,060 / 3,618 ms cold; step gap median 46.5 / 50.3 / 46.9 ms | 364 / 302 / 302 MB | all three byte-identical, 30 requests, 2,281,980 bytes |

- the built `lib/` is no longer stale: the previous pass (`research/perf/README.md`) saw two plugins without `lib/` and a 104 ms step gap. now the built path matches source per step.
- compile cache: 9.5 MB on disk after one warm-up run. the gain is real but noisy here, so re-measure on a quiet box.

### what a headless boot loads (built)

1,473 modules, 14.8 MB of source. the top packages by file count:

| package | files |
|---|---|
| openai | 236 |
| @earendil-works/pi-ai | 198 |
| execa | 109 |
| zod | 97 |
| yaml | 73 |
| @opentelemetry/* | ~250 |
| @mixmark-io/domino | 52 |
| semver | 46 |
| got + http2-wrapper | 45 |

workspace packages are only a handful of files each. so the per-file cost (open, stat, defender scan) sits in third-party dependency trees, not our code. this agrees with the earlier profile: ~4.3 s under `loader.import`, dominated by sync fs.

### bundling experiment

esbuild bundled pi-ai + openai + execa + zod into one 2.7 MB file:

| | import time |
|---|---|
| unbundled | 388 / 733 / 699 ms |
| bundled | 55 / 51 / 53 ms |

that's roughly 0.6 ms saved per module avoided. bundling the whole cli into one file isn't practical: plugins are found at runtime by app-boot's package resolution (`packages/boot/app-boot/src/profile.ts`, `src/profile-resolution/resolver.ts`), not through static imports. so the plan prebundles inside each owning plugin instead.

### desktop app (installed build at `%LOCALAPPDATA%\Programs\DeepSeek Harness`, built 14 dec)

- **install size 1.2 GB**:
  - electron runtime ~370 MB (the exe alone is 235 MB)
  - `app.asar` 234 MB
  - `app.asar.unpacked` 267 MB, of which libreoffice-kit is 192 MB
  - `resources/runtime` 271 MB: python 160 MB, node.exe 90 MB, pnpm 22 MB
- **so tauri would only remove the ~370 MB electron part.** the separate node.exe is already shipped.
- **idle rss and time to first window: not measured.** free ram was ~2.6 GB with the model server and a benchmark running, so launching the app risked disturbing both. method for later: launch the app, wait 20 s, sum `WorkingSet64` and `PrivateMemorySize64` over all `DeepSeek Harness` processes plus the host child. time to first window = from spawn until `MainWindowHandle` is non-zero.
- **the agent host is a child process** running electron's own node (`ELECTRON_RUN_AS_NODE=1`). see `apps/desktop/src/host-process.ts` and `apps/desktop/src/node-environment.ts`.
- **an NSIS build was being staged** while i worked (`apps/desktop/.desktop-build/portable/stage`, 378 MB, being written at 15:03). i didn't run or touch any build. `scripts/electron-builder-config.mjs` has only an `nsis` target for windows. there's no `portable` target, despite the staging folder name.

### hot spots (from source, medians of 3)

| task | time | worth native? |
|---|---|---|
| repo-map on this repo (2,000 files, the max) | ~890 ms | no: it's off by default, cached per directory, and mostly file reads |
| bm25 over 1.2 MB of text (1,381 passages) | ~53 ms | no: real pages are far smaller |
| `JSON.parse` of a 20 MB tool result | ~57 ms | no: v8's parser is already native |

- the step loop's ~30–35 ms of busy js is spread thin (earlier perf pass), with no single function worth porting.
- **native code already in use:** ripgrep (rust), esbuild (go), rolldown via tsdown (rust), @swc (rust), @napi-rs/canvas and @napi-rs/webcodecs (rust, napi-rs), sharp (libvips), koffi (c ffi), node-pty, sqlite3, sherpa-onnx, and the repo's own `native/system` addon (c).

### git bash under the sandbox: reproduced

- **the runner is typescript calling win32 through koffi**, not native code (`packages/sandbox/sandbox-windows-acl/src/runner.ts`, `src/token.ts`, `src/acl.ts`, `packages/subprocess/win32-process/src/process.ts`). the token:
  - `CreateRestrictedToken(DISABLE_MAX_PRIVILEGE | WRITE_RESTRICTED)` with restricting sids logon + everyone (+ workspace/temp capability sids in workspace-write)
  - low integrity (`token.ts:156-165`)
  - an unnamed kill-on-close job object
  - no appcontainer and no private desktop
- **the product never runs bash confined.** it refuses up front in `packages/shell/bash-sandbox/src/index.ts:102-106`, and the e2e test `packages/shell/bash-sandbox/tests/acl.e2e.ts:60-64` checks that. i ran the built runner directly instead:
  1. `bash.exe` from git → `fatal error - NtCreateDirectoryObject(\BaseNamedObjects\msys-2.0S5-1888ae32e00d56aa): 0xC0000022` (access denied). an unconfined msys process (any git bash window) has already created that directory at medium integrity, and the low-integrity confined token can't open it.
  2. a private copy of `usr\bin` (a different install key, so a fresh namespace) gets past that. it then dies with `couldn't create signal pipe, Win32 error 5`, in both read-only and workspace-write. my reading: msys gives its own pipes and objects a security descriptor naming the user sid, and a write-restricted token also needs a restricting sid (logon / everyone) in that dacl. cygwin hit the same error under constrained tokens: https://sourceware.org/pipermail/cygwin-patches/2009q4/006671.html
- **so it's not a few lines of configuration.** the fixes that would actually work:
  - adding the user sid as a restricting sid: this undoes write confinement everywhere the user can write, so no.
  - running confined commands as a separate local sandbox user (codex's "elevated" mode: `CreateProcessWithLogonW` into a sandbox account, then a restricted token).
  - microsoft execution containers (MXC), which codex now recommends on windows 11 builds 26100.9278 / 26200.9278 and later.
- **codex has no msys-specific handling either.** its token is `DISABLE_MAX_PRIVILEGE | LUA_TOKEN | WRITE_RESTRICTED` with capability + logon + everyone sids, no integrity change and a private desktop (https://raw.githubusercontent.com/openai/codex/main/codex-rs/windows-sandbox-rs/src/token.rs, https://raw.githubusercontent.com/openai/codex/main/codex-rs/windows-sandbox-rs/src/desktop.rs, https://learn.chatgpt.com/docs/windows/windows-sandbox, https://openai.com/index/building-codex-windows-sandbox/). there's an open report of git bash chains failing in its sandbox (https://github.com/openai/codex/issues/7298).
- **cursor hits the same msys failure** (`CreateFileMapping ... Win32 error 5`) and has no fix (https://forum.cursor.com/t/git-bash-fails-in-cursor-shell-tool-on-windows-due-to-sandbox-restrictions/150918).
- **rust wouldn't help.** koffi already makes the same win32 calls a rust crate would. the problem is the token design, not the language.
- **low integrity is load-bearing here.** it's what blocks deletes through the parent directory's `FILE_DELETE_CHILD`, so it can't simply be dropped (`.agents/notes/implemented/feature/2026-09-19-windows-acl-mandatory-integrity-confinement.md`).

### tauri, from source reading and published numbers

- **electron apis in use** (all in `apps/desktop/src`, nothing in `packages/`):
  - `BrowserWindow` with `titleBarOverlay`
  - `protocol.handle` for `dsh-app://`
  - `session.webRequest.onBeforeSendHeaders`, to put the host cookie on `ws://` upgrades
  - `<webview>` for the sidebar browser (`browser-guests.ts`)
  - `WebContentsView` overlays
  - `sharedTexture` plus native `frame-forwarding.node` for computer-use frames
  - `before-input-event` / `sendInputEvent` for keyboard capture
  - about 48 `ipcMain` handlers and 11 preloads
  - `electron-updater` with a custom feed, tray, dialogs, single instance, deep links
- **the hard ones for tauri / webview2:**
  - webview2 doesn't expose websocket upgrades to request interception
  - there's no `<webview>`, and tauri's multiwebview is unstable
  - there's no shared-texture equivalent
  - there's no keyboard pre-dispatch hook
  - the updater feed and signing differ, which pulls in `apps/desktop-publisher`
  - the host would move to the bundled node.exe, so every native addon gets rebuilt for its abi
- **the agent's `browser_*` tools don't depend on electron**: they use playwright-core against system chrome or cdp (`packages/browser-use/browser-tools/src/browser.ts`).
- **published numbers:**
  - tauri says a minimal app can be under 600 KB (https://v2.tauri.app/start/); webview2 ships with windows 11 (https://v2.tauri.app/distribute/windows-installer/).
  - an independent windows benchmark of empty apps (https://github.com/Elanis/web-to-desktop-framework-comparison): electron ~374 MB build, ~282 MB memory, ~193 ms start; tauri ~3 MB, ~313 MB, ~658 ms. on windows, tauri is smaller on disk but not lighter in ram, and it starts slower.

## phased plan for the top three

### phase 1: benchmarks run the built cli (half a day)

- **change**: in `research/uat/run.mjs` (lines ~36 and ~112), spawn `apps/cli/lib/bin.js` instead of `--import tsx/esm apps/cli/src/bin.ts`.
  - keep `--launcher tsx` as an escape hatch.
  - before the first task, fail loudly if any `packages/**/src/*.ts` or `apps/cli/src/*.ts` is newer than its package's `lib/`, and tell the user to run `pnpm run build:artifacts`.
  - the same applies to the `C:\ed-bench` copy.
- **check that output is unchanged**:
  1. `sh research/perf/compare-requests.sh` style: record a cold run and a 30-step run with each launcher into the same root, then `cmp` the request files. done once already in the scratchpad; repeat in the real runner.
  2. re-run a fixed benchmark subset (for example 6 `review-hc` cases, reps 1) with both launchers and compare pass/fail and tool-call counts. with a non-deterministic local model, expect noise; the byte-compare is the actual check.
- **verify the speed-up**: the `ms` field per record in the matrix json, before and after.
- **rollback**: `--launcher tsx`, or revert the one file.

### phase 2: compile cache (one day)

- **change**:
  - `apps/cli/src/installed-bin.ts` (the shipped cli entry): call `module.enableCompileCache(<DSH_HOME>/cache/node-compile)` before the dynamic import of `profile-boot`. `bin.ts` already imports profile-boot lazily, so most modules load after the call.
  - `apps/desktop/src/node-environment.ts`: add `NODE_COMPILE_CACHE` pointing under the desktop home for the host child.
  - `research/uat/run.mjs`: the same env var.
- **check that output is unchanged**: the same byte-compare as phase 1, cold and 30-step. done once in the scratchpad (built vs built+cache: identical). add a unit test that the host env contains the variable, and that `NODE_DISABLE_COMPILE_CACHE` still wins.
- **verify the speed-up**: interleaved runs on a quiet box (`bench.mjs --built` with and without the env), median of 5. on desktop, time from host spawn to its ready message.
- **rollback**: users can set `NODE_DISABLE_COMPILE_CACHE=1` with no rebuild; otherwise revert two lines.

### phase 3: prebundle heavy deps per plugin (2–4 days, one package per change)

- **change**: for each owning package, add tsdown `noExternal` for its heavy deps, then rebuild `lib/`:
  - `packages/llm/llm-pi-ai/tsdown.config.ts`: `@earendil-works/pi-ai`, `openai`
  - `packages/telemetry/otel`: a new tsdown config for `@opentelemetry/*`, `got`
  - `packages/web/tool-web`: `@mixmark-io/domino`
  - `apps/cli/tsdown.config.ts`: `execa`
  - keep `zod`, `yaml`, `@deepseek-ai/cordis` and anything shared across plugins external, so there's one instance each.
  - check each bundle for `import.meta.url`, `__dirname`, `require.resolve` and worker or wasm assets before turning it on.
- **check that output is unchanged**, per package:
  1. the byte-compare (cold + 30 steps).
  2. `pnpm run test:snapshot` (recorded-session replay).
  3. the package's own tests.
  4. one real-model headless run against the local model to exercise the provider path end to end.
  5. the module count from the probe hook should drop by roughly the package's file count.
- **verify the speed-up**: the same cold bench, median of 5, before/after each package. the target is about 1.5–2.0 s cold for headless in total.
- **rollback**: revert the tsdown config per package; no data or format changes.
- **upstream**: small config conflicts only. it's worth offering upstream, since it helps every DSH user.

## what not to do

- **a full rust rewrite.**
  - ~750k lines, plus both sdks, the cordis plugin ecosystem and the upstream DSH merge stream.
  - the harness costs ~47 ms a step, 86% of it idle waiting on tools and the model.
  - a median benchmark task takes 31 s (52 `review-hc` tasks, `research/evidence/matrix/review-hc.json`), and the frontier tasks take ~6 minutes.
  - so even a zero-cost harness would save ~3 s of startup plus ~1 s per 30 steps, and phases 1–3 get most of the startup part in about a week.
  - a rewrite would also change tool behaviour in a thousand small ways, which breaks the zero-output-change rule by construction.
- **rust for repo-map, bm25, json or diff.** they measure at 50–900 ms on worst-case inputs, are off the hot path or cached, and v8 is already native for json.
- **tauri.** see above: it saves ~370 MB of disk, has no ram win on windows, and costs months of rework plus the loss of upstream desktop merges.
- **bun or deno.** runtime differences in fs, encoding and subprocess handling change tool results, and native addons and windows job objects are unproven there.

## questions for you

1. do you mostly run the desktop app in `danger-full-access`, or in workspace-write / read-only? confined bash only matters in the second case.
2. are benchmark runs ok to depend on `pnpm run build:artifacts` being current (phase 1 adds a staleness check that stops the run)?
3. is a windows defender exclusion for the repo and `C:\ed-bench` acceptable to you? the first-file-open cost on this box is largely the scanner. it's a security setting, so it's your call, and i haven't measured it.
4. do you want me to measure the desktop app's idle memory and time to first window when the model server is idle? it needs ~1.5 GB of free ram.
5. for phase 3, is it ok to send the prebundling change upstream, or should it stay fork-only?
6. your windows build is 26300. if MXC is available on it, it's the most promising route to sandboxed git bash. want a 1–2 day spike on that?
