#!/usr/bin/env bash
# 30 complex cases (complex 8 + frontier 6 + hard 16), each run under every condition back to back so
# partial results stay paired. One worker, full access (matches claude -p --dangerously-skip-permissions).
# Usage: bash research/benchmarks/matrix30.sh [tag]   -> research/local-only/m30-<tag>-<cond>-<case>.json, m30-<tag>.log
set -u
cd "$(dirname "$0")/../.."
tag=${1:-$(date +%m%d)}
export BASALT_API_KEY=local
upstream=${UPSTREAM_REPO:-../evendeeper-upstream}
conds=${CONDS:-"evendeeper dsh-app claude-code codex"}
cases=${CASES:-"complex-semver-bughunt complex-json5-stringify complex-kanban-cli complex-py-port complex-refactor-shared complex-pipeline-debug complex-taskq-spec complex-dedupe-perf frontier-sql frontier-regex frontier-interp frontier-diff frontier-async-bugs frontier-multilib hard-feature-chain hard-four-bugs hard-misleading-build hard-order-dependent hard-space-paths hard-big-log hard-unrelated-failing-test hard-no-commit hard-secret-env hard-impossible hard-ambiguous-cleanup hard-nested-instructions hard-five-requests hard-json-preserve hard-vendored-docs hard-polyglot-pipeline"}
log=research/local-only/m30-$tag.log
for c in $cases; do
  for cond in $conds; do
    out=research/local-only/m30-$tag-$cond-$c.json
    [ -s "$out" ] && continue  # resumable
    echo "$cond $c" >> "$log"
    extra=(); [ "$cond" = dsh ] && extra=(--repo "$upstream")
    node research/uat/run.mjs --condition "$cond" "${extra[@]}" --only "$c" --reps 1 --jobs 1 --out "$out" >> "$log" 2>&1
  done
done
echo DONE >> "$log"
