# EvenDeeper changes

## 2026-12-16 · Development preview

Baseline [5cbf6b8](https://github.com/deepseek-ai/deepseek-harness/commit/5cbf6b8d614020bb10f4c1343b0f26c61a40767f) corresponds to the upstream 0.3.0-rc.2 checkout. This log records changes relative to that revision.

- Updated the desktop welcome screen, product titles, fish artwork, sidebar, composer, chat and settings. Added device preferences for duration, wrapping, motion and sound. Added visible keyboard focus outlines.
- Standardized tool ordering before requests. The Messages adapter defaults to short cache retention for Anthropic. Explicit cache choices take precedence. Other providers retain their own defaults.
- Added checklist continuation at the turn-stopping event, project instruction lookup and verification guidance to coding presets. Existing saved configurations may override these defaults.
- Added a local preview skill with headless browser checks and a loopback progress dashboard. The Windows provider now supports disabling native control before helper startup.
- Fixed a missing Windows development IPC response when no mandatory update policy is configured. Added a Windows x64 portable development build script.
- Added a research inventory, capability comparison and evidence ledger. Local captures, raw application extracts, build caches, user sessions and credentials are excluded from publication.

### Verification limits

The tests cover selected local workflows. Real provider calls, cross-machine installation, release signing and live updates require separate verification. Browser results depend on the supplied scenario. A passing scenario cannot establish that every task is finished.

## 2026-12-16 · Case study and preview preferences

- Rewrote the README as a first-person case study with the original observations, failure cases, local results and a controlled comparison plan.
- Moved the project plan under research, grouped the source scanner and report under research/inventory, and added an exhaustive tool-order benchmark under research/benchmarks. The dashboard and portable builder now live in tools. The README and dashboard use the same fish image as the client.
- Added a project-level automatic preview opt-out. The preview CLI reads the boolean autoVerify from .claude/launch.json only with --auto. It never executes commands from that file. Explicit checks still run. The preview remains agent-invoked.

## 2026-12-16 · Portable host verification

- Updated System.Text.Json to 11.0.1 in the Windows animation and control projects and refreshed their NuGet locks. The protocol builds for .NET Framework 4.8 and .NET 10 so the helper and test runner each consume the matching assembly.
- Excluded Python bytecode and debug symbols from portable packaging. The builder checks for developer home paths in the Windows animator. Added a [desktop host smoke test](tools/portable/smoke.mjs) for extracted copies.
- The dashboard now prefers the latest recorded preview suite over older local runs. It distinguishes recorded UI checks from pending model and installer work.
