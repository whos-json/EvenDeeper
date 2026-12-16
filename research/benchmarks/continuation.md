# Does continuation reduce repeat prompts?

Continuation raised first-prompt success from one to three of seven scripted cases. Both gains came from scripts with accurate, unfinished checklists.

| Script | First turn, off | First turn, on | First-turn calls off / on | Repeat prompts off / on |
| --- | --- | --- | --- | --- |
| Uninterrupted | Verified | Verified | 5 / 5 | 0 / 0 |
| Early stop | Incomplete | Verified | 2 / 6 | 1 / 0 |
| Partial progress | Incomplete | Verified | 2 / 8 | 2 / 0 |
| Omitted read | Incomplete | Incomplete | 3 / 3 | 1 / 1 |
| No checklist | Incomplete | Incomplete | 1 / 1 | 1 / 1 |
| Falsely closed | Incomplete | Incomplete | 3 / 3 | 1 / 1 |
| Stalled | Incomplete | Blocked | 2 / 6 | Excluded |
| **Total** | **1 verified** | **3 verified** | **18 / 32** | **6 / 3** |

Across the six recoverable scripts, both settings needed 35 calls to finish. Continuation moved work into the first turn. The stalled script cost four extra calls to reach a blocked status. The model explicitly reported that it could not proceed even though the controller recorded completion with continuation off.

## Method

The [test](../../packages/todo/tool-todo/tests/continuation-bench.spec.ts) runs the real agent loop, session log and checklist plugin with a fresh context per run. Only `continueUntilDone` varies. Each pair receives the same deterministic response sequence, independent of reminder text. Calls count mock adapter requests. No hosted model or credentials are involved.

The prompt asks to save Ada and read it back. Independent fixture tools record writes and reads of an in-memory value. Verification requires the exact sequence `save=Ada`, `verify=Ada`. Checklist edits and prose earn no credit. Incomplete means the turn ended with `completed` while observed effects failed verification. The raw `falseCompletion` field measures this status mismatch even when the assistant acknowledged a blocker.

For each recoverable script the driver sends up to two identical follow-ups after incomplete turns. The stalled script has no recovery actions and receives no follow-up. In the [raw evidence](../evidence/continuation.json), each turn records a zero-based prompt index and cumulative calls and effects. These seven diagnostic cases cannot estimate production success, latency, token cost or live model responses to steering.

## Reproduce

Run from the checkout with workspace dependencies installed. The first command compares all recorded turns. The remaining commands deliberately replace the evidence after a controller change.

```powershell
pnpm exec vitest run packages/todo/tool-todo/tests/continuation-bench.spec.ts
$env:EVENDEEPER_RECORD_CONTINUATION = '1'
try { pnpm exec vitest run packages/todo/tool-todo/tests/continuation-bench.spec.ts } finally { Remove-Item Env:EVENDEEPER_RECORD_CONTINUATION }
```
