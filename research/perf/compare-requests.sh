#!/usr/bin/env sh
# byte-compare the model request bodies of the working tree against HEAD for the given files.
# usage: sh research/perf/compare-requests.sh <scratch-root> <file>...   (files: repo-relative paths you changed)
# runs the bench twice into the same root path (so cwd strings match), once with HEAD's copy of the files.
set -e
root=$1; shift
repo=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo"
mkdir -p "$root/mine"
for f in "$@"; do mkdir -p "$root/mine/$(dirname "$f")"; cp "$f" "$root/mine/$f"; done
restore() { for f in "$@"; do cp "$root/mine/$f" "$f"; done; }
trap 'restore "$@"' EXIT
rm -rf "$root/run" "$root/after" "$root/before"
node research/perf/bench.mjs --runs 2 --root "$root/run" > /dev/null
mv "$root/run" "$root/after"
for f in "$@"; do git show "HEAD:$f" > "$f"; done
node research/perf/bench.mjs --runs 2 --root "$root/run" > /dev/null
mv "$root/run" "$root/before"
restore "$@"
status=0
for b in "$root"/before/*/requests/*.jsonl; do
  rel=${b#"$root/before/"}
  if cmp -s "$b" "$root/after/$rel"; then echo "identical $rel ($(wc -l < "$b") requests, $(wc -c < "$b") bytes)"; else echo "DIFFERENT $rel"; status=1; fi
done
exit $status
