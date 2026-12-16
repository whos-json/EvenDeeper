# EvenDeeper research project

## Question

Why can two coding assistants produce dramatically different results from the same brief? We want to measure how much of the difference comes from the environment around a model. Hold the model constant and change how it sees the workspace, acts, checks its work and recovers after failure.

The [initial research](README.md) found that 277 of 345 messages carrying a plan update also included another tool call. That suggests a design experiment. Pair plan updates with the first useful read. The count alone says nothing about correctness. We also observed delegated work, workflow replay and browser actions. These remain useful for independent subtasks when the user permits delegation.

## One task through EvenDeeper

Consider a settings dialog that closes but loses the saved value.

1. In Standard or PTC, the persona asks for an outcome-based checklist including verification. Read the handler and persistence code alongside the plan. The model decides which tools to call.
2. Use the registered filesystem and shell tools to reproduce the failure. Retrieve focused context. For large tasks return only the file, evidence and conclusion from independent investigations.
3. Edit the smallest relevant surface. Run project checks. The [browser skill](../packages/preset/agent-preset/skills/evendeeper-preview/SKILL.md) can run a JSON scenario against a local server. Fill the field, click Save, reload and check the persisted value. It opens fresh browser contexts at 390 and 1440 pixels, saves screenshots and a report, and exits unsuccessfully on failed checks. It is a skill invoked via shell. Browser checks are not automatically run on every turn.
4. The [todo plugin](../packages/todo/tool-todo/src/index.ts) listens for an attempted stop. Standard, PTC and Cordis enable continueUntilDone in the Web and SDK preset files. If open items remain, the plugin inserts a reminder into the same turn. A shrinking number of open items resets the stall counter. With no decrease, the fourth attempt asks for a blocker report and the fifth blocks the next step. Cancellation and existing runtime limits still apply.
5. Report what changed, checks and unresolved items. The runtime trusts the model's checklist. It cannot catch an omitted requirement, a falsely completed item or a list that was cleared. No list means no forced continuation. The separate goal driver has its own limits. A failed browser scenario fails the checker and is not an unconditional veto on the entire conversation.

## Request and cache design

The [dispatch path](../packages/llm/llm/src/index.ts) first projects files, images and provider-supported tool updates. Upstream already orders tool declarations through its tool catalog and explicit `toolOrder`. A name sort added early in the fork was removed after the [dispatch benchmark](benchmarks/dispatch.mjs) showed it overrode `toolOrder` in 68 of 68 catalogs and moved the cached prefix in 6 of 7 deferred-tool additions. Changing a definition still changes the prefix; a [prefix-stability test](../packages/core/agent-loop/tests/request-reconstruction.spec.ts) checks that each step's request starts with the previous step's bytes.

On the Anthropic Messages route the [adapter](../packages/llm/llm-pi-ai/src/adapter.ts) selects short retention unless a profile overrides it. The installed SDK already emits cache controls for tools, system content and eligible conversation history. The native Messages serializer retains its own thinking signatures, tool IDs and matching results. We do not inject vendor-specific cache fields into every request. See [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) and [automatic prefix caching](https://api-docs.deepseek.com/guides/kv_cache/).

Measure warm and cold requests separately. Compare provider-reported cache reads, writes, uncached input, latency and billed cost. Keep credentials, model, tool definitions and conversation fixed. Add one turn, then perturb tool registration order. Repeat after changing one tool description as a negative control. The local tests establish prefix stability and option selection. They cannot establish remote hit rates or cost savings.

## Research behind the choices

| Evidence | Design implication and limit |
| --- | --- |
| [Claude Code loop](https://code.claude.com/docs/en/how-claude-code-works) and [hooks](https://code.claude.com/docs/en/hooks) | Gathering context, acting and verifying can repeat. Our stop policy is an independent implementation. |
| [SWE-agent](https://arxiv.org/abs/2405.15793) | The interface available to a coding agent matters. Compare structured checks with shell-only feedback on identical repositories. |
| [Lost in the Middle](https://arxiv.org/abs/2307.03172) | Retrieval accuracy varied with information position. Test targeted context against full logs. The paper does not directly measure this app. |
| [AlphaCodium](https://arxiv.org/abs/2401.08500) | Test-driven iteration is worth evaluating. Programming contest results do not predict visual quality. |
| [Long-running harnesses](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) | Incremental implementation and browser verification informed the preview workflow. This is vendor engineering experience. |
| [SGLang](https://arxiv.org/abs/2312.07104) | Shared prefixes can reduce repeated processing in a supporting runtime. We have no visibility into a hosted provider's eviction decisions. |

## Evaluation plan

Start with ten frozen tasks across UI, persistence, error recovery and multi-file refactors. Use fresh workspaces and three repetitions per condition. Compare the upstream revision with the same model and budget, then add planning, stop enforcement, preview checks and the enforcement plugins individually. Randomize order. Capture the first runnable draft and final result. Use held-out tests and blind visual review. Record false completion, blocked runs, unnecessary retries, time and cost per passing task. Count an exhausted budget as unfinished. Do not score a tool call as success.

## Origin and coverage

The baseline is the MIT-licensed [upstream repository](https://github.com/deepseek-ai/deepseek-harness) at release 0.3.0-rc.2 (upstream pull request 10513; see [how to resolve the base commit](../docs/CHANGES-FROM-DSH.md#how-to-read-this-page)). The fork keeps attribution, provider names, package paths, compatibility identifiers and historical fixtures. Branding work covers the sidebar, desktop PNGs and product strings. Legacy assets, documentation and distribution metadata still need review before a public release.

[scan.py](inventory/scan.py) inventories Git-tracked and nonignored files, excludes its own report and classifies each UTF-8 line by keyword. The [CSV](inventory/coverage.csv) is a snapshot during development. Hashes identify the exact revisions scanned. Binary entries receive hashes only. This is automated triage, not a manual audit. Manual study concentrated on preset configuration, loop termination, task state, provider dispatch, replay and preview verification.
See the [research ledger](LEDGER.md) for raw evidence locations, tests and reproduction commands.
[Capability study and release criteria](CAPABILITIES.md)
