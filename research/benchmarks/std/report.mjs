// Tables for research/STANDARD-BENCHES.md from research/local-only/std-<tag>-*.json: pass rate, n, median time and mean tool
// calls per benchmark and harness, then paired evendeeper-vs-each comparisons with a two-sided exact sign test.
// Infra trials (model-server refusal, launch crash under 10 s, grader fault) are excluded from n and from pairing.
// Usage: node research/benchmarks/std/report.mjs <tag> [--write]   (--write replaces the generated block in STANDARD-BENCHES.md)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const repo = join(import.meta.dirname, '..', '..', '..')
const tag = process.argv[2] ?? 'std'
const dir = join(repo, 'research', 'local-only')
const BENCH = [['std-he-', 'HumanEval+'], ['std-mbpp-', 'MBPP+'], ['std-lcb-', 'LiveCodeBench v6 (2025-02..04)'], ['std-bcb-', 'BigCodeBench-Hard (instruct)'],
  ['std-poly-', 'Aider polyglot (1 try)'], ['std-tb-', 'Terminal-Bench 2'], ['std-swev-', 'SWE-bench Verified'], ['std-swep-', 'SWE-bench Pro (v2)']]
const CONDS = ['evendeeper', 'dsh-app', 'claude-code', 'codex']
const INFRA = /RAM (?:low|critical) \(|request stopped|engine (?:is )?(?:not ready|unavailable)|ECONNREFUSED 127\.0\.0\.1:8080|grader error/

// A trial whose tool calls fetched from where a benchmark's tests or solutions live is contaminated: excluded and listed.
const LEAK = /(curl|wget|Invoke-WebRequest|\biwr\b|urlopen|requests\.get|fetch\(|web_?fetch|WebFetch|web_?search|WebSearch|git clone|git ls-remote)[\s\S]{0,300}?(github|githubusercontent|exercism|huggingface|leetcode|atcoder|codeforces|bigcode|swe-?bench|scale\.com|tbench)/i
const BLOCKED = /ECONNREFUSED|127\.0\.0\.1:9|Could not resolve|Failed to connect|Couldn't connect|No connection could be made|Network is unreachable|Temporary failure|proxy|timed? ?out/i
/** 'got' when a fetch call came back with real content (diff, or >200 bytes and no network error), 'tried' when all were blocked. */
const leaked = (cond, id) => {
  let text
  try { text = readFileSync(join(dir, 'uat-runs', cond, `${id}-0.jsonl`), 'utf8') } catch (_none) { return false }
  const events = text.split('\n').flatMap(l => { try { return [JSON.parse(l)] } catch (_notJson) { return [] } })
  const results = new Map(events.filter(e => e.type === 'tool_result').map(e => [e.callId, JSON.stringify(e.result ?? e.output ?? '')]))
  const calls = events.filter(e => e.type === 'tool_call' && LEAK.test(JSON.stringify(e.input ?? '')))
  if (!calls.length) return false
  // no result logged (claude-code, codex transcripts): only a call into a --network none SWE container is known blocked
  const got = (c, r) => r === undefined ? !/docker exec ed-std-/.test(JSON.stringify(c.input)) : /diff --git/.test(r) || (r.length > 200 && !BLOCKED.test(r))
  return calls.some(c => got(c, results.get(c.callId))) ? 'got' : 'tried'
}
const contaminated = []
const attempts = []
// trials run offline (from this commit time on) only tried: the proxy and --network none blocked the fetch
const OFFLINE_SINCE = '2026-12-17T14:44:00Z'
const rows = []
for (const f of readdirSync(dir).filter(f => f.startsWith(`std-${tag}-`) && f.endsWith('.json'))) {
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8'))
  for (const r of j.records ?? []) {
    const infra = !!r.infra || (!r.pass && INFRA.test(`${r.final ?? ''} ${r.stderrTail ?? ''} ${(r.notes ?? []).join(' ')}`)) || (r.ms < 10000 && !r.toolCalls)
    const cond = r.condition ?? j.condition
    const leak = leaked(cond, r.id)
    if (leak) {
      if (leak === 'got' || j.started < OFFLINE_SINCE) { contaminated.push(`${cond} ${r.id}`); continue }
      attempts.push(`${cond} ${r.id}`)
    }
    rows.push({ id: r.id, cond, pass: !!r.pass, infra, ms: r.ms ?? 0, tools: r.toolCalls ?? 0, bench: BENCH.find(([p]) => r.id.startsWith(p))?.[1] })
  }
}
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN }
const choose = (n, k) => { let c = 1; for (let i = 1; i <= k; i++) c = c * (n - k + i) / i; return c }
/** Two-sided exact sign test on w wins and l losses (ties dropped). */
const signP = (w, l) => { const n = w + l; if (!n) return 1; const k = Math.min(w, l); let p = 0; for (let i = 0; i <= k; i++) p += choose(n, i); return Math.min(1, 2 * p / 2 ** n) }

const out = []
out.push('| benchmark | harness | pass | n | rate | median time | mean tool calls | infra (excluded) |', '| --- | --- | --- | --- | --- | --- | --- | --- |')
const benches = [...BENCH.map(([, b]) => b), 'all']
for (const b of benches) {
  for (const c of CONDS) {
    const all = rows.filter(r => (b === 'all' || r.bench === b) && r.cond === c)
    if (!all.length) continue
    const ok = all.filter(r => !r.infra)
    const pass = ok.filter(r => r.pass).length
    out.push(`| ${b} | ${c} | ${pass} | ${ok.length} | ${ok.length ? (100 * pass / ok.length).toFixed(0) + '%' : '-'} | ${ok.length ? Math.round(median(ok.map(r => r.ms)) / 1000) + ' s' : '-'} | ${ok.length ? (ok.reduce((s, r) => s + r.tools, 0) / ok.length).toFixed(1) : '-'} | ${all.length - ok.length} |`)
  }
}
out.push('', '| benchmark | evendeeper vs | paired tasks | evendeeper wins | losses | ties | sign-test p |', '| --- | --- | --- | --- | --- | --- | --- |')
const key = r => `${r.id}`
for (const b of benches) {
  for (const c of CONDS.slice(1)) {
    const ed = new Map(rows.filter(r => r.cond === 'evendeeper' && !r.infra && (b === 'all' || r.bench === b)).map(r => [key(r), r.pass]))
    const pairs = rows.filter(r => r.cond === c && !r.infra && ed.has(key(r)) && (b === 'all' || r.bench === b)).map(r => [ed.get(key(r)), r.pass])
    if (!pairs.length) continue
    const w = pairs.filter(([a, o]) => a && !o).length, l = pairs.filter(([a, o]) => !a && o).length
    out.push(`| ${b} | ${c} | ${pairs.length} | ${w} | ${l} | ${pairs.length - w - l} | ${signP(w, l).toFixed(3)} |`)
  }
}
out.push('', `contaminated (fetched benchmark sources, or tried before the offline fix; excluded): ${contaminated.length ? contaminated.join(', ') : 'none'}`)
out.push('', `tried to fetch benchmark sources offline (blocked, kept): ${attempts.length ? attempts.join(', ') : 'none'}`)
const table = out.join('\n')
if (process.argv.includes('--write')) {
  const md = join(repo, 'research', 'STANDARD-BENCHES.md')
  const text = readFileSync(md, 'utf8')
  writeFileSync(md, text.replace(/<!-- results:start -->[\s\S]*<!-- results:end -->/, `<!-- results:start -->\n${table}\n<!-- results:end -->`))
}
console.log(table)
