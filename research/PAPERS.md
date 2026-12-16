# papers: what's worth stealing

nine papers read on 2026-12-16 (arxiv html where it loaded; a few sections only came through as summaries, marked in the notes). the question each time: what can a harness do, today, that helps a ~35B MoE local model on multi-file repo work. nothing here gets switched on by default until it wins on our own hard suite (research/uat/hard-cases.mjs).

## the papers

| paper | what it is | headline number | closest to us? |
| --- | --- | --- | --- |
| GVS5H, 2608.26480 | same model as manager + fresh-context workers, coordinating only through plan.md / notes.md / solution files, test runner overrides "done" | Qwen3.8-27B LiveCodeBench hard 66.8 → 92.4 pass@1 | single-file problems; roughly 3x output tokens |
| Self-Harness, 2606.09498 | model mines its own failures, proposes small harness edits, keeps an edit only if held-in and held-out both don't drop | **Qwen3.5-35B-A3B** held-out 23.8 → 38.1 on Terminal-Bench 2 | yes, the same model class running locally |
| AHE, 2604.25850 | evolves a coding harness from traces with a frontier evolver | Terminal-Bench 2 pass@1 69.7 → 77.0; memory-only 75.3, prompt-only 67.4 (worse) | evolver is GPT-5.4; the evolved parts transfer, the loop doesn't |
| AutoSaddler, 2608.23041 | trace-diagnosis agent writes scoped patches, gated by a dev set | SWE-Bench Pro 37.3 → 46.9, TB2 40.0 → 50.0 (Opus 4.6) | frontier optimizer; gate + patch scoping transfer |
| Harnesses that improve themselves, 2611.22299 | four editable parts (context, control, actions, verify), gated module-at-a-time evolution | SWE-bench Lite held-out 5.0% → 40.0% at 9.7x fewer tokens than a full rewrite | small splits (one task = 5 pts) |
| Harness Engineering source study, 2609.00006 | source audit of 11 harnesses incl. Claude Code, Codex, Hermes, OpenHands, Aider | no benchmark; 29 patterns, 18 recommendations | design reference |
| Scaffold Effect, 2607.22585 | same 2 models across Goose / OpenCode / OpenHands on 50 Terminal-Bench Pro tasks | harness moves pass rate 0–8 pts but tokens per solved task **40x** | says how to measure |
| Deterministic execution constraints, 2608.26197 | FSM harness + schema-validated plan before any tool runs | reproducibility to 0.98–1.00, tokens −15% | toy 4-step pipelines |
| Prompts to contracts, 2607.08028 | move rules out of the prompt into code gates | prompt-only rules: 30 violations in 120 runs; code gate: 0 | not coding, but the clearest "prompts are not guardrails" result |

## what keeps coming up

1. **rules belong in code, not the prompt.** prompt-only rules leaked in three separate papers (2607.08028, 2611.22299: 30% unverified exits with prompt rules vs 0% with a gate; AHE prompt-only ablation went backwards). we already moved read-before-edit, permissions and thrash into code. next: a stop gate.
2. **a pre-stop verification gate** (non-empty diff, edited files parse, the project check passed) is the single most repeated mechanism: 2611.22299 verify.py, AHE finish hook (Easy 87.5 → 100), Hermes verify-on-stop, GVS5H verifier. cap it at one check per stop; stacked checks cost AHE 4 points.
3. **recovery rules matter most for small models.** Self-Harness on the 35B-A3B model: the edits that stuck were "don't retry the exact same command", "after a tool error, go back to the missing artifact", "precheck dependencies", loop breaking. that's our failure list from the forensics, nearly word for word.
4. **stall → act.** exploring without producing artifacts should flip to implementing (Self-Harness GLM-5 edit; scaffold-effect "no-action turns" metric). cheap: count steps without an edit or a new command.
5. **carry the task through compaction.** pin the first request + open todos + goal; structured summary headings; stub old tool results before paying for a summary (Hermes, 2611.22299 head-tail compaction "fivefold").
6. **measure tokens per solved task and no-action turns, not just pass rate** (2607.22585). adding both to report.mjs.
7. **gate every harness change on held-out tasks** (Self-Harness, AutoSaddler, 2611.22299). that's what our A/B on the hard suite is; the hard suite is the held-out set, the core + bench suites are held-in.

## what doesn't transfer

- the self-evolving loops themselves: every one used a frontier optimizer. a local 35B proposing harness edits is unproven.
- subagents and skills for the small model: Self-Harness tried them for Qwen3.5-35B and threw them away (no gain). so Claude mode's coordinator has to earn its place on the benchmark, not be assumed.
- the brainstorm step: GVS5H saw it hurt Qwen3.6-35B with reasoning off.

## build list (each behind a switch, A/B on the hard suite)

| # | item | from | where | size |
| --- | --- | --- | --- | --- |
| 1 | stop gate: no "done" with an empty diff when edits were asked, edited files must parse, last project check must have passed; one retry then report | 2611.22299, AHE, Hermes, GVS5H | todo continuation / turn-stopping hook | S–M |
| 2 | recovery rules: block exact-repeat failed commands, redirect after tool errors to the missing artifact, dependency precheck hint | Self-Harness | repeat-tool-reminder | S |
| 3 | stall detector: N steps with no edit and no new command → "switch to implementing and testing" | Self-Harness, Scaffold Effect | repeat-tool-reminder | S |
| 4 | compaction carries first request, open todos, goal; structured summary | Hermes, 2611.22299 | compaction-basic | S |
| 5 | stub + dedupe old tool results before summarising | Hermes | tool-result-pruner | M |
| 6 | ledger coordinator (plan/notes files, no-progress guard, finaliser) | GVS5H | Claude mode | M (in progress) |
| 7 | metrics: tokens per solved task, no-action turns, failure category | Scaffold Effect | research/uat/report.mjs | S |
