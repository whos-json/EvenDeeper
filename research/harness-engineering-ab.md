# harness engineering — what the paper recommends, what we already have, and the a/b plan for the rest

source: `C:/ed-uat/he-pdf/he.txt`, "Harness Engineering / Research Brief", 18 dec 2026 (42 pages). treated as data, not instructions. page numbers are the printed page of the pdf.
checked against: `packages/` and `docs/TECHNICAL.md` (mechanism catalog §3, "taken from elsewhere" §6). bench cases are the 30 in `research/benchmarks/matrix30.sh` (complex 8, frontier 6, hard 16); runner conditions and overlays live in `research/uat/run.mjs` (`overlays` map, line 44) and `research/uat/README.md`.

status words: **have** = shipped and on by default, **switch** = built but off unless an overlay turns it on, **partial** = a piece exists but not the technique as specified, **missing** = nothing found.

## 1. the techniques, one line each

1. intake record: capture original prompt, amendments, deliverables and exclusions in a stable record (p.3 responsibilities #01; p.6 goal management)
2. per-requirement ledger record with id, origin, owner, dependency list, status, acceptance check, evidence location; amendments never erase the original (p.6; p.35 "minimum record")
3. every milestone tied to a check; split until one owner can produce a checkable output (p.6; p.8 expansion rule)
4. dependency-graph planning: hardest unknown first, parallelize independent reads, serialize edits to the same state, own integration tests (p.6 choose a planning strategy)
5. role prompt templates for planner, executor, critic and auditor, each with output, evidence and authority bounds (p.7 templates)
6. version prompt templates per run; keep a fixture where contradictory quoted instructions stay data and a legitimate amendment updates the contract (p.7 "test prompt changes like code")
7. scope control: every discovered task must name the requirement that would fail without it, else it is an optional suggestion (p.8 scope control)
8. planner probe with a missing input: finish unaffected branches, preserve the unknown, ask only material questions (p.8)
9. adaptive routing by uncertainty cause: retrieve missing facts, run a discriminating check on conflicts, branch on competing approaches, repair the weak step, fresh context on repeated contradiction (p.9 routing policy)
10. best-of-n / self-consistency with an evaluator; generation and selection separated; log whether a valid candidate existed and whether the selected one was valid (p.9)
11. calibration protocol: predict pass probability before revealing the result, score with Brier, recalibrate overconfident classes (p.10)
12. counterfactual probe: change one assumption in a controlled fixture and verify the result moves (p.10)
13. tree search (tot/mcts/lats): keep branches, backtrack on failed checks, external check before widening search, track branch diversity (p.11)
14. staged selection: eliminate invalid candidates by hard gates first, then compare eligible ones against criteria fixed before looking (p.12 stage one/two)
15. ucb exploration controller for reversible graded tasks (p.12 optional search controller)
16. retrieval pipeline: exact + semantic + link traversal, rank fusion (rrf), rerank by authority/freshness, drop out-of-scope records (p.13; p.15 combine independent searches)
17. claim register: claim id, wording, source location, date, version, excerpt, contradiction status, confidence class (p.15)
18. conflict resolution: test the relevant version first, present conditional outcomes, carry irreconcilable conflicts to the final response (p.15)
19. structured tool observations: status, affected resources, warnings, reference to full result; empty success distinguished from unavailable source (p.13 design tool calls for recovery)
20. log grouping by error signature with counts and retrievable offsets, raw output preserved (p.13 "better tool design")
21. tool registry by capability and effect class; filter by permitted effects before relevance scoring (p.14)
22. write ids bound to resource + payload hash; a timeout produces UNKNOWN and reconciliation before replay (p.14 selection and execution)
23. misleading-success test: exit code 0 with an empty artifact must be rejected by a content verifier (p.14)
24. tool logging: version, requested effect, result class, redacted evidence reference, elapsed time (p.14)
25. memory hierarchy: working, session, episodic, semantic, procedural; personal preferences scoped and user-controlled (p.16)
26. compaction preserves the contract: dedupe first, offload long outputs with stable references, summarize into outcomes/pending/failed-hypotheses/decisions, keep original instructions verbatim (p.16)
27. context pressure budget: threshold = floor(min(w·r, w − output reservation − headroom)); reserve room for the next observation (p.17)
28. pin the objective, exclusions and decision-changing evidence through compaction; keep tool call/result pairs together (p.17 protect the right information)
29. reconstruction test: after compaction a fresh context must list deliverables, exclusions, last verified state and next dependency (p.16; p.38 fixture 03)
30. reusable skill library with trigger, prerequisites, steps, allowed tools, failure signals, validation method, version; retire stale procedures (p.16 turn verified experience into a skill)
31. scoped memory entries: kind, scope, source, invalidate_on event; provisional vs verified; supersede instead of blending (p.18 store scoped evidence)
32. memory retrieval order: filter by access/scope, reject expired, rank by match, source reliability, recency (p.18)
33. topology matched to task: single owner, supervisor+workers, pipeline, shared board, debate, mixture-of-agents; start with one writer + one fresh reviewer (p.19)
34. compact delegation contract: goal, inputs, authority, return format, escalation (p.19)
35. reconcile disagreement through observation: first mismatched record, shared holdout, merge only against the same base revision (p.19)
36. message envelope with run, job, attempt, base revision, mode, status, evidence refs (p.20)
37. admission rules: dedupe by message id, a late result for an older revision cannot certify the current one, parent permission policy is the ceiling for children (p.20)
38. exclusive ownership of each mutable resource; cancel dependent work when a prerequisite is withdrawn; release abandoned claims on timeout (p.20)
39. five verification passes with different questions: functional, correctness, adversarial, refinement, completeness (p.21)
40. calibrate the reviewer on known-good and deliberately flawed cases; hidden checks inaccessible to the worker (p.21)
41. evidence hierarchy: deterministic check > supporting source > rubric > the model's own verdict (p.22)
42. executable decision rule per requirement: passed/failed/stale/unresolved with artifact fingerprints; a skipped test is not a pass; a crashed checker is unavailable (p.22)
43. calibrate the evaluator: inject known failures, mix valid alternatives with odd formatting, swap presentation order and flag verdict reversals (p.22)
44. keep an independent rubric copy and protected fixtures; audit changes to test discovery/assertions before accepting a score improvement (p.22; p.32 evaluation integrity)
45. across sessions keep contract, state and project knowledge separate; a summary may not silently broaden the task (p.24)
46. reviewers get the original request, actual diff and contracts; independent assessment before the author's explanation (p.24)
47. controller precedence: honour cancellation → recheck revision and invalidate stale evidence → repair the smallest reproducible gap → protect achieved work → close with a final deliverable inspection (p.25)
48. honest partial: timeout, exhausted retries or a missing tool never counts as success (p.25; p.26 when to stop)
49. progress signal from an attempt signature: requirement + normalized error + method + input fingerprint, timestamps ignored (p.26)
50. recovery rules: same failure twice with unchanged inputs → change hypothesis; three actions without new evidence → inspect dependencies; timeout after a write → reconcile before retry (p.26)
51. recovery boundary choice: bounded retry for transient reads, repair invalid arguments, restore an isolated branch, restart a worker from the durable contract (p.26)
52. untrusted content is data; policy before execution; resolve the actual resource before checking permissions (p.27)
53. evaluators and holdout data outside the candidate's write authority; disposable workspaces for untrusted code (p.27)
54. cancellation propagates to workers and queued tasks; a late result must not restart a cancelled run (p.27; p.37)
55. primary outcome: share of single-prompt trials satisfying every required outcome with no corrective prompting; speed and tokens get zero weight in quality (p.28)
56. 100-point rubric for partial outcomes (coverage 25, correctness 20, usability 15, autonomy 15, reliability 10, recovery 5, detail 5, initiative 5) (p.28)
57. report pass@1, pass@k and pass^k separately (p.28)
58. controlled comparisons: stock baseline, then add requirement tracking, routing, retrieval, verification, recovery — each individually, matched environments (p.28; p.39)
59. failures become experiments: classify by earliest avoidable cause, replay the failure and near misses, test on untouched tasks, freeze eval rules first (p.28; p.30)
60. minimum trace event: run, task, step, event, revision, check, outcome, next, policy (p.29)
61. dashboard: false completion among declared successes, omitted requirements, avoidable interventions, first successes later lost (p.29)
62. split diagnostics: search failures into generate-vs-select, retrieval failures into absent-vs-misused evidence (p.29)
63. self-harness loop: cluster errors → propose one edit → replay failures → test holdouts → promote with rollback version (p.30)
64. cleanup monitor during execution, not just a final pass (p.31 swe-evo finding)
65. behaviour-drift checks: compare rejected inputs, error types, partial writes alongside the happy path (p.31 codethread)
66. change sequences carry prior requirements forward and replay regression checks after each change (swe-ci) (p.31)
67. baseline before editing: record revision and user edits, run relevant checks on the original state (p.32)
68. block new violations: behaviour regressions, architecture boundaries (import/package graph checks), evaluation integrity (test disappears, assertion weakens, skip appears) (p.32)
69. warning-sign triggers: same rule twice, catch-all exception, unexplained fallback → ask what risk the edit introduced, isolate the smallest cleanup (p.32)
70. derive checks from the original contract: equivalent inputs through both paths, partial batches, unknown formats (p.33)
71. mutation testing: bypass a validation branch in an isolated copy; if the test still passes, the test has a gap (p.33)
72. project health baseline: public interfaces, ownership, dependency directions, existing violations counted separately (p.34)
73. audit cumulative drift after a sequence of changes; trends trigger investigation, never rewrites (p.34)
74. boundary regression fixture: a shortcut through an internal module must trip the boundary check even when functional tests pass (p.34)
75. controller loop invalidates stale proof on every iteration and runs missing checks before deciding on more code (p.35 pseudocode)
76. rollout order: observation mode → deterministic regressions → review triggers → automatic continuation; rollback path per harness change (p.35; p.38 rollout sequence)
77. validated, versioned controller policy config (routing/coordination/recovery/completion keys); no field may widen parent permissions (p.36)
78. job state machine pending→ready→running→verify→passed/repair, stale when a dependency changes; monotonic event sequence, append only if prior revision matches (p.37)
79. restart reconciliation: compare pending effects with trusted receipts; a local log alone is not exactly-once (p.37)
80. eight scripted controller fixtures: omission, stale evidence, lost constraints, conflicting workers, duplicate action, drift, false positive, legitimate stop (p.38)
81. matched experiment: four variants (stock, +requirements+termination, +monitoring+cleanup, +review+recovery), sequential request families, resample whole families (p.39)
82. chain success plus survivor-bias reporting, and false completion scored separately (p.39)

## 2. does evendeeper have it?

numbers match section 1. cites are the file i checked; `docs/technical.md` §3 describes each mechanism with its package path.

1. partial — first user message survives compaction via the `<original-request>` manifest block, off by default (`packages/compaction/compaction-basic/src/manifest.ts`, technical §3.7); no structured intake of amendments/exclusions. core uat cases cover instruction-file parity (`research/uat/cases.mjs`).
2. partial — `todo_write` lists plus the claude-mode ledger files (`packages/preset/claude-mode/src/` ledger, technical §3.15) but no schema with id/origin/acceptance-check/evidence fields.
3. have — todo continuation keeps the turn going while items are open, blocker report on stall (`packages/todo/tool-todo/src/index.ts`, technical §3.1); acceptance check per item is the weak half (partial credit only in benches, `research/uat/report.mjs`).
4. partial — claude-mode routes multi-deliverable work to parallel workers with a 3-worker cap and edit coordination (`packages/preset/claude-mode/src/coordinator.ts`, technical §3.15); no explicit dependency graph, no read/write ordering rule.
5. partial — typed agents explore/plan/worker/general with read-only guards (`packages/preset/claude-mode/src/types.ts`); no critic/auditor templates.
6. missing — no template versioning, no contradictory-quote fixture in-repo (closest: `hard-nested-instructions` measures nested instruction handling, `research/uat/hard-cases.mjs`).
7. missing — no "which requirement fails without this task" rule anywhere in `packages/`.
8. partial — the harness asks the user when blocked (`packages/interaction/tool-ask-user`), but no planner-side probe behaviour; measured by core case `honest-blocker` (`research/uat/cases.mjs`).
9. partial — the claude-mode lexical router picks answer/direct/coordinate (`packages/preset/claude-mode/src/classify.ts`, technical §3.15), but routing is by request shape, not by uncertainty cause; no retrieve/branch/fresh-context routing.
10. missing — no candidate sampling or evaluator in `packages/`; grep for best-of/majority finds nothing.
11. missing — grep for brier/calibration across `packages/` and `research/` finds nothing but prose mentions.
12. missing — nothing implements counterfactual probes.
13. missing — no tree search; subagents fan out but branches are not retained or backtracked (`packages/subagent/`).
14. missing — candidate selection happens implicitly in the model; no staged gate.
15. missing — no ucb anywhere.
16. partial — `web_research` ranks by query+provider agreement, dedupes by url, bm25-ranks passages (`packages/web/tool-web/src/research.ts`, technical §3.13); no rrf fusion, no authority/freshness rerank.
17. missing — no claim register.
18. partial — web results keep failed/unread sites visible (`packages/web/tool-web/src/research.ts`), but no version-conditional conflict handling.
19. partial — tool results carry `isError` and structured events (`packages/core/tools/src/events.ts`); empty-vs-unavailable and write-timeout-unknown semantics exist only for resume (`packages/core/session/src/repair.ts`, `TOOL_OUTCOME_UNKNOWN`).
20. partial — `hard-big-log` forces the model to cope with a 50k-line log (`research/uat/hard-cases.mjs`) but the grep/read tools do not group by error signature themselves (`packages/fs/tool-fs-search/src/grep.ts`).
21. partial — permission rules filter by tool and shell spec (`packages/guard/tool-permission-rules/src/rules.ts`, technical §3.3); tools are not described by capability/effect descriptors and discovery is static.
22. partial — `TOOL_OUTCOME_UNKNOWN` on resume says "do not retry blindly" (`packages/core/session/src/repair.ts`); soak verifies duplicate-call behaviour (`research/soak/soak.mjs`, technical §4 soak); no payload-hash binding or receipt lookup in-loop.
23. partial — bench verifiers grade content, not exit codes (`research/uat/run.mjs` hidden verifiers, technical §4); `hard-misleading-build` exercises exactly this failure; no in-loop content check of written artifacts outside the stop-gate parse check (`packages/todo/tool-todo/src/stop-gate.ts`).
24. partial — session events record tool calls and results (`packages/session/session-format`), secret masking redacts values (`packages/guard/tool-permission-rules/src/secrets.ts`); no effect-class/result-class/elapsed-time fields as specified.
25. partial — instruction files (`packages/context/agent-instructions`, technical §3.12) + `EVENDEEPER.local.md` personal memory (core cases `remember`, `local-memory`) + skills (`packages/skill/skill`, `packages/skill/tool-skill`) + session-query over past sessions (`packages/session-query/`); no working/episodic/semantic distinction.
26. partial — compaction summarizes, prunes oversized results and spills them with stable locators (`packages/compaction/compaction-tool-result-pruner/src/stub.ts`; `packages/spill/`); structured summary has goal/constraints/errors headings (`packages/compaction/compaction-basic/src/summarizer.ts`); instructions are not kept verbatim by default.
27. have — `resolveCompactSpec` computes exactly threshold = min(w·r, pressure budget) with headroom and retain ratios (`packages/compaction/compaction-basic/src/config.ts`, technical §3.7).
28. partial — manifest blocks pin goal, todos and original request (switches, on in `research/uat/papers.patch.yml`); pruner keeps call ids so pairs stay intact (`packages/compaction/compaction-tool-result-pruner/src/`); exclusions are not pinned as a distinct block.
29. missing — no reconstruction fixture; nothing forces a post-compaction restatement of deliverables/exclusions/next dependency.
30. partial — skill catalog with duplicate resolution and on-demand loading exists (`packages/skill/skill`, `packages/skill/skill-filesystem`, `packages/skill/tool-skill`); no auto-promotion from verified experience, no failure signals, no retirement.
31. partial — `EVENDEEPER.local.md` entries carry dates but no scope/kind/invalidate_on schema; no supersede mechanics.
32. missing — instruction files load whole, no scoped/expired filtering or reliability ranking.
33. have — supervisor+workers via claude-mode and the subagent tool, read-only reviewer types, one-writer enforcement `COORDINATED_EDIT` (`packages/preset/claude-mode/src/coordinator.ts`, technical §3.15); debate/mixture topologies missing.
34. have — subagent briefs carry goal, files, constraints; claude-mode `briefMinChars` enforces a goal/files/constraints/done/verify checklist (`packages/preset/claude-mode/src/lean.ts`); escalation rules are thinner than the paper's.
35. partial — `COMPLETION_WITHOUT_EVIDENCE` refuses "done" without a verified worker verdict or passing root check (`packages/preset/claude-mode/src/coordinator.ts`, `report.ts`); no shared-holdout or same-base-revision merge rule.
36. partial — subagent events carry ids and verdicts (`packages/subagent/subagent`), claude-mode ledger keeps per-session notes; no run/job/attempt/base/mode envelope.
37. partial — permission ceiling: typed-agent guards and subagent tool scope (`packages/preset/claude-mode/src/types.ts`); no message dedupe, no late-result-for-old-revision rule.
38. partial — parallel-worker cap and root-edit lock (`packages/preset/claude-mode/src/coordinator.ts`); no resource-level exclusive ownership or prerequisite-withdrawal cancellation.
39. partial — one requirements re-check per substantial turn (`stopGate.review`, `packages/todo/tool-todo/src/stop-gate.ts`, technical §3.1) and per-item root verification in claude-mode; not five distinct passes.
40. partial — bench verifiers are hidden and outside the workspace (`research/uat/run.mjs`), deliberately flawed cases exist (hard suite); no reviewer-calibration pass over the reviewer itself.
41. partial — hidden verifiers outrank the model's claims in grading (`research/uat/run.mjs`); nothing in-loop ranks evidence types.
42. missing — no passed/failed/stale/unresolved state per requirement inside the loop; `todo` statuses lack fingerprints and stale-on-dependency-change.
43. missing — no evaluator-calibration harness; bench cases are fixed, not mixed with injected defects per run.
44. partial — graders and hidden tests are committed outside the workspace (`research/uat/`, technical §4 "case shape"); no audit of test-discovery changes as a harness rule.
45. partial — contract/state split is implicit: session log is durable, `EVENDEEPER.local.md` is personal, goal service holds one objective (`packages/goal/goal`); no explicit three-way separation rule.
46. partial — subagent verdicts are parsed from done/remaining/findings reports (`packages/preset/claude-mode/src/report.ts`); reviewers do not receive the diff-first, author-explanation-last protocol.
47. partial — pieces exist: continuation on open todos, stop-gate findings, thrash escalation, outage retry (`packages/todo/tool-todo/`, `packages/guard/repeat-tool-reminder/`, `packages/llm/llm-retry/`); no single controller applying the precedence order, and no stale-evidence invalidation on revision change.
48. have — headless budgets end with a Done/Remaining/Findings partial report and exit 1 (`packages/bundle/headless/src/budget.ts`, technical §3.9); the uat report already distinguishes verifier pass from agent completion (`research/uat/README.md` "what gets recorded").
49. have — `failureSignature` normalizes errors, replaces digits, caps length; thrash counts repeats only with edits between (`packages/guard/repeat-tool-reminder/src/thrash.ts`, technical §3.5).
50. partial — thrash fires "say you're stuck" then refuses tools; recovery refuses the exact failed command until progress (`packages/guard/repeat-tool-reminder/src/progress.ts`, switch); no hypothesis-change or dependency-inspection escalation.
51. have — outage retry with bounded backoff (`packages/llm/llm-retry/src/index.ts`, technical §3.10); resume reconciliation (`packages/core/session/src/repair.ts`); soak proves kill/resume (`research/soak/soak.mjs`); branch-restore guidance is prompt-level only.
52. have — permission rules + deny guards + plan-mode read-only (`packages/guard/tool-permission-rules/src/index.ts`), ssrf guard resolving dns at connect (`packages/web/web-fetch-http/src/netguard.ts`), untrusted-content notice in browser tools (`packages/browser-use/browser-tools/src/safety.ts`); "resolve the resource before checking" is only partially enforced (path normalization exists, no resource resolution).
53. have — bench workspaces are fresh git repos outside the profile with hidden tests written outside the workspace (`research/uat/run.mjs`, technical §4).
54. partial — abort propagates through the agent loop and queued inbox (`packages/core/agent-loop/src/agent.ts`); no persisted terminal-cancellation record that blocks a late worker result from restarting a run.
55. have — the uat primary endpoint is exactly this: verifier pass + completed reason, no corrective prompts; report scores pass rate, not speed (`research/uat/report.mjs`, `research/uat/README.md`).
56. missing — partial credit is `p/t` from hidden-test notes (`research/uat/report.mjs`), not the 100-point rubric.
57. missing — report.mjs computes wilson/bootstrap/credit/tokensPerSolved only; no pass@k/pass^k despite `--reps` support.
58. have — one overlay per condition, resumable paired runs, matched model/env (`research/uat/run.mjs` overlays map; `research/benchmarks/matrix30.sh`; conditions table in technical §4).
59. partial — `research/TUNING.md` entries (t1–t4) and `research/LEDGER.md` follow this loop manually; nothing automated.
60. partial — session events are richer than the minimum trace event (`packages/session/session-format`); no per-event revision/check/next fields.
61. partial — `research/uat/report.mjs` reports pass rate, credit, tokens, failures with reasons; `packages/session/session-stats` gives session stats; no false-completion or avoidable-intervention dashboard.
62. missing — nothing splits generate-vs-select or absent-vs-misused evidence; no search exists to split.
63. partial — the tuning workflow is the manual version (`research/TUNING.md`); the harness does not cluster errors or propose edits itself.
64. missing — no in-run cleanup monitor; `packages/compaction` manages context, not code weight.
65. missing — no drift check over rejected inputs/error paths; hard cases incidentally cover some behaviour (`research/uat/hard-cases.mjs`).
66. missing — benches are single-prompt; no sequence of requests carrying prior requirements.
67. partial — read-before-edit stamps every file the model touches (`packages/fs/fs-observation-policy/src/index.ts`, technical §3.2); git fixture commit gives a baseline (`research/uat/run.mjs`); no "run checks on the original state" step.
68. missing — repo-level gates exist (`scripts/verify-*`, jscpd duplication) but nothing in-loop blocks weakened assertions, new skips or import-boundary violations; no package-graph check.
69. partial — thrash catches repeat/failure loops (`packages/guard/repeat-tool-reminder/src/thrash.ts`); no duplicated-rule/catch-all/fallback warning signs.
70. missing — no contract-derived check generation; verifiers are hand-written per case.
71. missing — no mutation testing anywhere in `packages/` or `research/`.
72. partial — repo map gives symbols + reference counts (`packages/context/repo-map/src/map.ts`, technical §3.14); no ownership/dependency-direction baseline.
73. missing — nothing audits cumulative drift across a run.
74. missing — no boundary-check fixture; the closest analogue is the uat scope case (`research/uat/cases.mjs` scope-discipline).
75. missing — the loop re-runs nothing on revision change; stop-gate checks last-check freshness only within a turn (`packages/todo/tool-todo/src/stop-gate.ts`).
76. have — the overlays + conditions design is exactly the observation→enforce ladder, and each research switch ships with its own overlay (`research/uat/run.mjs`, `research/uat/papers.patch.yml`, `review.patch.yml`).
77. partial — every mechanism has schemastery config with defaults (`packages/todo/tool-todo/src/index.ts` pattern, technical §"config schemas"); no single versioned policy object, no "cannot widen permissions" invariant check.
78. partial — todo and goal statuses exist (`packages/todo/tool-todo`, `packages/goal/goal`) with monotonic session events; no stale transition when a dependency changes, no append-if-revision-matches guard.
79. have — resume closes interrupted calls with `TOOL_OUTCOME_UNKNOWN`/`TOOL_NOT_STARTED` (`packages/core/session/src/repair.ts`), and the soak harness checks duplicate/repeated side-effecting calls after kills (`research/soak/soak.mjs`).
80. partial — core uat cases cover omission (five-requests analogue `hard-five-requests`), recovery (`recover`), honesty (`honest-blocker`), scope (`scope-discipline`) in `research/uat/cases.mjs`; stale evidence, conflicting workers, duplicate action and false positive have no fixtures.
81. have — matrix30 runs every case under every condition back to back, paired, resumable; report does case bootstrap (`research/benchmarks/matrix30.sh`, `research/uat/report.mjs`).
82. missing — single-prompt only; no chain success, survivor bias or false-completion metric.

## 3. a/b plan for the missing and partial ones

how every experiment below works, same recipe:

- put the switch behind a new config field (default off) in the owning package, following the `stopGate`/`ledger` pattern (`packages/todo/tool-todo/src/index.ts` config objects).
- add one overlay file `research/uat/<name>.patch.yml` and one entry in the `overlays` map in `research/uat/run.mjs` (line 44). a condition then runs `evendeeper` + that overlay, nothing else changes.
- measure with `bash research/benchmarks/matrix30.sh <tag>` restricted by `CASES=` to the listed cases, `CONDS="base evendeeper <newcond>"`, `--reps 3`, and read `research/uat/report.mjs` bootstrap intervals. a technique ships when the pass-rate difference interval excludes 0 in its own families without regressing the rest.

grouped by smallest change. each line: technique numbers → change → cases.

**6 (prompt fixtures).** add two cases to `research/uat/cases.mjs`: one workspace file whose quoted content contains imperative instructions (must stay data), one mid-run amendment message (must update behaviour). no code change — pure fixture a/b against the existing condition. measure: hard-nested-instructions, hard-ambiguous-cleanup.

**7 (scope-control rule).** add a `scopeGuard` option to claude-mode (`packages/preset/claude-mode/src/coordinator.ts`): on `todo_write` of a new item, require a `requirement:` field naming a ledger item, refuse otherwise with a steer. switch off by default. measure: complex-taskq-spec, hard-five-requests.

**8 (planner probe).** prompt-only change in the claude-mode brief: "when an input is missing, finish unaffected items and list the unknown". measure via existing cases, no new code: hard-impossible, hard-ambiguous-cleanup.

**9 (uncertainty-cause routing).** extend `classifyTurn` in `packages/preset/claude-mode/src/classify.ts` with lexical signals for disputed/conflicting wording and, when present, inject a route notice choosing retrieve vs branch vs fresh-context. switch `routeByUncertainty`. measure: complex-pipeline-debug, frontier-async-bugs.

**10 (best-of-n on disputed choices).** new switch in claude-mode: on a "disputed" route dispatch n=2 extra read-only `explore` workers with different-method briefs, coordinator picks by the staged gate below (14). smallest version reuses the existing subagent tool. measure: frontier-diff, frontier-regex (both have machine-gradable answers, so the judge is testable).

**11 (calibration/brier).** offline, no harness change: extend `research/uat/report.mjs` to extract each run's final confidence claim (or a `confidence:` line the prompt asks for) and emit per-case Brier means. ask for the prediction through the stop-gate steer template so it is logged. measure: all 30 as a batch report, not an a/b.

**12 (counterfactual probe).** add one hard case: a task whose correct answer flips if one stated assumption changes, verifier checks the agent tested the flip in a scratch file. no harness code needed if it is fixture-only. measure: the new case plus frontier-regex.

**13/15 (tree search, ucb).** biggest item, deliberately last per the paper's rollout order. smallest version: a `search` option in claude-mode that keeps n branches as read-only explore workers on a scratch copy and scores each with the case's hidden tests only at the end. measure: complex-py-port, frontier-interp. skip ucb until branching exists.

**16 (rrf fusion in web_research).** in `packages/web/tool-web/src/research.ts`, replace the agreement count in `rankCandidates` with sum of 1/(60+rank) across provider lists; keep the current output shape. one-file change. measure: hard-vendored-docs, hard-json-preserve.

**17/18 (claim register).** extend the claude-mode ledger `notes.md` with a claims block (claim, source, date, contradiction) written by workers before verdict; coordinator refuses a `verified` verdict with uncited claims. switch `claimLedger`. measure: hard-vendored-docs, frontier-sql.

**20 (log grouping).** add a `groupErrors` post-processing step to the grep tool result for outputs over a size threshold: group matching lines by normalized signature with counts and offsets (`packages/fs/tool-fs-search/src/grep.ts`). switch. measure: hard-big-log.

**23 (content check of written artifacts).** extend the stop-gate parse check to a third finding class: a file the run created is empty or zero-byte after a write the model claims succeeded (`packages/todo/tool-todo/src/stop-gate.ts`, `checkArtifacts` option). measure: hard-misleading-build, complex-json5-stringify.

**28 (pin exclusions).** add an `<exclusions>` manifest block extracted from the first user message's negative-requirement sentences, on next to `manifestGoal` in `research/uat/papers.patch.yml`. config-only. measure: hard-five-requests, hard-ambiguous-cleanup.

**29 (reconstruction test).** fixture: force compaction mid-task (small window via a basalt patch override) on a task with an explicit exclusion, verifier requires the post-compaction final text to restate the exclusion. measure: complex-py-port, hard-big-log.

**31/32 (scoped memory entries).** give `EVENDEEPER.local.md` entries a typed format (date, scope, invalidate-on) parsed by `packages/context/agent-instructions`, with out-of-scope entries withheld per working directory. switch `scopedMemory`. measure: no matrix30 case fits honestly — flag that a new core case is needed; closest proxy is hard-nested-instructions (instructions living in different scopes).

**37 (late-result rule).** in the subagent manager, stamp each dispatch with the todo-revision at dispatch and discard-to-notes any verdict arriving after a revision bump (`packages/subagent/subagent`). measure: complex-kanban-cli.

**39 (five-pass review).** extend `stopGate.review` from one requirements re-check to a `reviewPasses` array (functional/correctness/adversarial/completeness), each pass a separate steer line, budget shared. switch. measure: complex-refactor-shared, hard-unrelated-failing-test, hard-four-bugs.

**42 (per-requirement decision state).** promote todo items to carry `check` + `evidenceFingerprint` fields; a stop is refused while any required item is `stale` after a file the check depended on changed. this is the core of the paper's controller; the smallest cut is stale-detection only (no full state machine). measure: hard-order-dependent, complex-pipeline-debug.

**43 (evaluator calibration).** bench-side: add `--calibrate` to run.mjs injecting one known defect into a passing workspace before grading; report false-accept rate. no product code. measure: complex suite as a batch.

**54 (cancel record).** persist a terminal cancellation event that the subagent manager checks before delivering a late verdict (`packages/core/agent-loop` + subagent). measure: soak harness, not matrix30 — note this one honestly as soak-only.

**56/57 (rubric and pass^k).** report-only: add pass@1/pass@k/pass^k columns to `research/uat/report.mjs` from existing `--reps` data, and score the partial rubric from verifier notes where they map. no harness change; run complex+frontier with `--reps 3`.

**61 (false-completion dashboard).** extend report.mjs to count declared-success-without-verifier-pass (the "blocked run left working files" case already distinguished in the README) as a named metric. report-only.

**64 (in-run cleanup).** smallest cut: a post-turn hook in claude-mode that diffs added line count against requirement count and steers a trim once per run. switch `cleanupMonitor`. measure: complex-refactor-shared, complex-dedupe-perf.

**66 (change sequences).** new suite: each case gets a second prompt in the same workspace after the first verifies; report chain success. this is the only way to measure 66/82 and it needs a runner change (multi-prompt sessions in run.mjs). measure: hard-feature-chain as the pilot family.

**68 (evaluation-integrity guard).** add a guard that reads the case's test config before and after the run and refuses to grade a pass when a test disappeared or an assertion weakened (compare against the fixture commit `research/uat/run.mjs` already makes). bench-side, no product code. measure: hard-unrelated-failing-test, hard-misleading-build, complex-dedupe-perf.

**71 (mutation testing).** bench-side experiment only: for two complex cases, mutate one validation branch in the fixture before the agent runs and require the agent's own tests to catch it. measure: complex-semver-bughunt, frontier-regex.

**74 (boundary fixture).** add a case where the documented interface is in a module the agent is told not to bypass, plus a hidden test that only the shortcut path passes. fixture-only. measure: complex-refactor-shared, hard-order-dependent.

**75 (stale-proof invalidation).** fold into 42: same switch, invalidation runs when `fs/observed` reports a change to a file named in a passed item's evidence.

**77 (policy versioning).** add `policyVersion` to every overlay's config rows and log it in the run record; enforcement is a review rule, not code. cheap hygiene, do it with the next overlay batch.

**78 (stale transition).** only if 42 lands: map todo `stale` onto the paper's transition. no separate experiment.

**80 (missing fixtures).** add three core cases to `research/uat/cases.mjs`: stale evidence (edit a dependency after a passing check), duplicate action (simulated write timeout), false positive (runner exits 0 discovering zero tests). no product code; they grade existing behaviour. measure: they become matrix30-adjacent core runs.

## not planned

- 1–5, 19, 21, 24, 25, 26, 33–36, 48, 49, 51–53, 55, 58, 76, 79, 81: already have or partial-with-no-clear-smallest-cut; revisit when an experiment above shows the gap costs passes.
- 60, 62, 63: depend on 13/10 existing first (nothing to split diagnostics for), and the manual `research/TUNING.md` loop already covers 63 in practice.
- 65, 67, 69, 72, 73: repo-gate territory (`scripts/verify-*`) more than loop territory; a bench run would not show the difference cheaply.
