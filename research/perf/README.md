# perf pass: headless cold start, loop overhead, rss, session writes

a resource and performance pass with one hard rule: zero quality impact. nothing the model sees, no tool behaviour, no outputs change. every fix had to keep the model request bodies byte-identical.

short version: cold start to the first model request got about 0.7 to 0.85 s faster (around 13%), all from one module-resolution step in app-boot. the per-step loop overhead, peak rss and session log cost didn't move, and i explain below why i left them alone.

## method

everything lives in this folder:

- `mock-openai.mjs` is a tiny openai-compatible `/v1/chat/completions` server that streams its answer instantly. it's scripted by how many tool results the request already holds, so each conversation is deterministic. it records every request body (`requests.main.jsonl` for the agent conversation, `requests.other.jsonl` for the title request) plus arrival and response times.
- `mock.patch.yml` is the profile overlay that points the headless profile at the mock (same shape as `research/uat/basalt.patch.yml`).
- `probe.mjs` is an `--import` preload for the measured process. it changes no product code. it writes peak rss (`process.resourceUsage().maxRSS`) on exit and wraps `zlib.zstdCompress` and `fs/promises.open` for `*.jsonl.zstd` appends, to time session log writes.
- `bench.mjs` is the driver. each run gets a fresh `DSH_HOME` and `DSH_AGENTS_HOME`, plus a fresh temp git repo with `src/a.txt` and `src/b.txt`. it spawns the source launcher (`node --import tsx/esm apps/cli/src/bin.ts headless --patch mock.patch.yml --permission-mode danger-full-access --approval-policy never --json ...`) with `TSX_TSCONFIG_PATH` set. `--built` runs `apps/cli/lib/bin.js` instead, and `--prof <dir>` adds `--cpu-prof --heap-prof`.
  - **cold**: one model reply. cold start = from spawn to the first agent request arriving at the mock.
  - **steps**: 30 model replies, 29 of them tool calls cycling read / grep / edit on `src/a.txt`, then text. step gap = time from the mock finishing response k to request k+1 arriving, which is the whole agent loop: stream parsing, tool run, session writes, prompt assembly.
  - each scenario runs 5 times and the table shows the median.
- `profile-summary.mjs` gives self time by area and function, caller chains (`PERF_CALLERS`), inclusive time (`PERF_INCL`, `PERF_INCL_TOP`) and a time window. `heap-summary.mjs` does the same for heap profiles.
- `compare-requests.sh <scratch> <files...>` is the identical-request check. it runs the bench into one fixed root path with your working-tree files, then again with HEAD's copy of those files, then byte-compares every recorded request body. using the same root path matters because the cwd is in the system prompt.

```sh
node research/perf/bench.mjs --runs 5 --root <scratch>/perf
node research/perf/bench.mjs --runs 1 --root <scratch>/prof --prof <scratch>/prof/cpu
PERF_INCL_TOP=60 node research/perf/profile-summary.mjs <file.cpuprofile> 0
sh research/perf/compare-requests.sh <scratch>/cmp packages/boot/app-boot/src/profile.ts packages/boot/app-boot/src/profile-resolution/resolver.ts
```

caveat: this is a shared windows box with a model server on it, and the first file read of a module is slow (defender scanning). run-to-run spread is wide, roughly ±1.5 s on cold start and 45 to 80 ms on step gap medians. so i ran the before/after cold set in both orders (before→after, then after→before), and i also checked the fix with cpu-profile inclusive time, which is steadier.

## before / after (source launcher, medians of 5)

| metric | before | after | note |
|---|---|---|---|
| cold start to first request, round 1 (before ran first) | 5592 ms | 4742 ms | -850 ms |
| cold start to first request, round 2 (after ran first) | 5195 ms | 4491 ms | -704 ms |
| cold start inside the steps scenario | 5210 ms | 3717 ms | noisy, same direction |
| `compileResolution` cpu, inclusive (profile, median of 5 vs 5) | 737 ms | 246 ms | the fixed step |
| `packageDirFromAnchor` cpu, inclusive | 154 ms | 134 ms | the smaller fix |
| per-step gap, median over 29 steps | 46.8 ms | 46.6 ms | unchanged, see below |
| per-step gap, total over 29 steps | 3444 ms | 3140 ms | within noise |
| peak rss, cold | 344 MB | 343 MB | unchanged |
| peak rss, 30 steps | 349 MB | 350 MB | unchanged |
| session log appends, 30 steps | 92 | 92 | |
| session log append wall time, 30 steps | 267 ms | 255 ms | ~2.8 ms per append, unchanged |
| zstd compress time inside that | 54 ms | 43 ms | ~0.5 ms per append |
| session log bytes appended | 54.9 KB | 54.8 KB | |

one built-lib run for reference (`--built`, single run, not a median): cold 5.9 to 8.4 s, steps gap median 104 ms, rss 286 to 317 MB. the built lib on disk is stale right now: `dsh-web-search-open` and `dsh-tool-reddit` have no `lib/` yet, so two plugins fail to import. so these numbers are only a rough guide.

## where the time goes

### cold start (~5 to 7 s source, cpu profile of one run)

- **module loading is most of it.** ~4.3 s of the cold profile sits under `loader.import`. that's node reading, resolving and compiling a few hundred modules, and it's dominated by sync fs: `readFileUtf8` 1.4 s, `existsSync` 0.84 s, `lstat` 0.46 s, `open` 0.41 s, `internalModuleStat` 0.40 s. on the built path, `open` alone was 2.7 s on a cold file cache, so on this box the os/defender cost per file is what really dominates.
- **tsx transpilation (source launcher only).** about 1.1 s of cpu is tsx's cache lookup (`existsSync` 555 ms, cache `readFileSync` ~520 ms). another ~400 ms goes to node reading external source maps, because tsx turns source maps on. the heap holds ~13 MB of source-map cache. tsx's keep-names `__name` wrappers also show up in the step loop. the built `lib/` path avoids all of this (rss ~290 to 317 MB vs ~345 MB), so any shipped carrier should use `lib/`. i didn't touch the launcher.
- **app-boot runtime resolution, ~0.8 to 1.5 s.** `createRuntimeResolution` → `collectInstallationScopePackages` does a bfs over the whole installed dependency graph (~1900 unique `package.json` probes). then `ResolutionRouter` → `compileResolution` canonicalises every entry with the js `realpathSync`, which walks every path component with `lstat`. it did that twice per installation entry: once for `realDir` and again inside `prefixes()`. this is the one i fixed.
- smaller items: settings `describe` ~160 ms, schemastery `toJSON` ~50 ms, compatibility preflight `manifestOf` reads each plugin manifest twice (~35 ms of extra reads), `getDshRuntimeVersion` re-reads app-boot's package.json 122 times (~25 ms).

### per-step loop (~45 to 80 ms per step at the median)

- during the steps phase the main thread is **~86% idle**. busy js is only ~30 to 35 ms a step, spread thin over cordis context proxies, `snapshotJsonValue` / `deepFreeze` / json-schema checks on tool results, the openai sdk and stream parsing. no single function is worth chasing.
- the idle time is i/o waits, by tool:
  - **grep ~270 ms**: spawning `rg.exe` through a windows job object.
  - **read ~50 ms, edit ~60 ms**.
- what fills those waits:
  - agent-instructions re-runs `findProjectRoot` and the instruction-file probes on every step, about 100 async `stat` + `realpath` calls per step. without a `.git` that walk goes all the way to the drive root, which is why the fixture runs `git init`.
  - settings files get `statSync`'d about 4 times per step (5 files).
  - the session log gets ~3 fsynced appends per step.
- these re-checks are freshness by design: instruction files, settings and durability are re-observed on every step. caching them would change what the model sees when a file changes mid-session, so they're off-limits under the zero-quality rule.

### peak rss (~345 MB source, ~290 to 317 MB built)

the heap profile (live at exit, ~100 MB sampled) is mostly compiled module code (`compileSourceTextModule` 26 MB) and source text, plus tsx's cache and the source-map cache in source mode. product data structures are small (zod 2.5 MB, cordis 1.5 MB, schemastery 1.5 MB). cutting rss for real means loading fewer modules, e.g. lazy-loading plugins the headless profile doesn't use. that changes plugin activation order and timing, so i left it alone.

### session log write cost

- each durable append costs: one zstd frame (with checksum), then open with `'a'` → stat (rollback size) → write → fsync → close.
- that's **~2.8 ms wall per append**, of which zstd is ~0.5 ms. 30 steps make 92 appends, ~265 ms total, about 8% of the step gaps.
- batching appends or holding the handle open would save most of it, but it changes the durability guarantee ("appends are durable on resolution") and the torn-tail rollback logic. not a zero-risk change, so i skipped it.

## fixes

both are in `packages/boot/app-boot`, and both are pure memoisation within one call. no inputs or outputs change.

1. **`compileResolution` resolves each real directory once** (`src/profile-resolution/resolver.ts`). a per-compile `Map` caches `canonicalPath(path)`, and `prefixes()` takes that cached lookup for installation entries, which before were canonicalised twice (`realDir`, then the prefixes). why it's safe:
   - same function, same arguments, results reused within one synchronous compile. the filesystem can't meaningfully change between the two calls.
   - the cache lives and dies with the compile, so `replace()` still re-reads everything.
   - effect: `compileResolution` inclusive cpu went from 737 ms to 246 ms (medians), and cold start dropped ~0.7 to 0.85 s in both run orders.
2. **one `createRequire` per bfs package instead of per dependency** (`src/profile.ts`). `collectInstallationScopePackages` and `dependencyClosure` now create the anchor's `require` once per queue item and pass it to `packageDirFromAnchor`. other callers keep the default `createRequire(anchor)`. why it's safe:
   - `resolve.paths(name)` from the same anchor returns the same list either way, so the probe order and results are identical.
   - effect is small: ~20 ms of allocation off `packageDirFromAnchor`.

## identical-request check

`sh research/perf/compare-requests.sh <scratch>/cmp packages/boot/app-boot/src/profile.ts packages/boot/app-boot/src/profile-resolution/resolver.ts` (2 runs per scenario, fixed root):

```
identical cold-1/requests/requests.main.jsonl (1 requests, 35405 bytes)
identical cold-1/requests/requests.other.jsonl (1 requests, 801 bytes)
identical cold-2/requests/requests.main.jsonl (1 requests, 35405 bytes)
identical cold-2/requests/requests.other.jsonl (1 requests, 801 bytes)
identical steps-1/requests/requests.main.jsonl (30 requests, 2282300 bytes)
identical steps-1/requests/requests.other.jsonl (1 requests, 831 bytes)
identical steps-2/requests/requests.main.jsonl (30 requests, 2282300 bytes)
identical steps-2/requests/requests.other.jsonl (1 requests, 831 bytes)
```

## things i found but didn't fix

- **grep output order isn't deterministic across runs, and the model sees it.** grep over a directory with more than one match (`rg --json` with no `--sort`) lists files in ripgrep's thread order. two identical runs gave `src\a.txt, src\b.txt` once and `src\b.txt, src\a.txt` the next time. that's why the bench greps a single file. fixing it (`--sort=path`, or sorting the parsed matches) would change tool output and turn off ripgrep's parallelism, so it needs its own decision. it also breaks prompt-cache reuse whenever a turn gets replayed.
- `getDshRuntimeVersion()` re-reads and parses app-boot's `package.json` on every call (122 times per boot). memoising it would break the unit tests that swap `readFileSync` per call, so i left it.
- compatibility preflight `manifestOf` re-reads a manifest that `PluginPackages.packageOf` has already parsed and cached. reusing the cached copy might give a stale manifest after an in-place plugin upgrade (same dir and name key), so i left it.
