#!/bin/bash
# A/B queue for the paper techniques (research/harness-engineering-ab.md): each switch vs its baseline, same cases, 3 reps.
# Resumable (skips outputs that exist). One run at a time; the runner holds the shared model lock.
# usage: bash research/benchmarks/ab-techniques.sh <tag>
cd "$(dirname "$0")/../.."
tag=${1:?tag}; out=research/local-only; log=$out/ab-$tag.log
# "<switch>|<baseline>|<case> <case>..."
plan=(
  "group-errors|evendeeper|hard-big-log"
  "check-artifacts|evendeeper|hard-misleading-build complex-json5-stringify"
  "pin-exclusions|evendeeper|hard-five-requests hard-ambiguous-cleanup"
  "scope-guard|claude-mode|hard-five-requests complex-taskq-spec"
  "route-uncertainty|claude-mode|complex-pipeline-debug frontier-async-bugs"
  "rrf-web|evendeeper-web|web-release-research-20"
)
for row in "${plan[@]}"; do
  IFS='|' read -r sw base cases <<< "$row"
  for c in $cases; do
    for cond in "$base" "$sw"; do
      f="$out/ab-$tag-$cond-$c.json"; [ -s "$f" ] && continue
      echo "$cond $c" >> "$log"
      node research/uat/run.mjs --condition "$cond" --only "$c" --reps 3 --jobs "${JOBS:-1}" --out "$f" >> "$log" 2>&1
    done
  done
done
echo DONE >> "$log"
