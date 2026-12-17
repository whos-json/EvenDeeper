// Flatten every bench report under research/evidence and research/local-only into one row per trial.
// Usage: node research/benchmarks/all-records.mjs > rows.json   (prints JSON array)
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(import.meta.dirname, '..')
const files = []
const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? (n === 'desktop-smoke-tmp' || walk(p)) : n.endsWith('.json') && files.push(p) } }
walk(join(root, 'evidence')); walk(join(root, 'local-only'))
const rows = []
for (const f of files) {
  let j
  try { j = JSON.parse(readFileSync(f, 'utf8')) } catch (_notJson) { continue }
  if (!Array.isArray(j?.records)) continue
  for (const r of j.records) {
    const m = (r.notes?.[0] ?? '').match(/(\d+)\/(\d+)/)
    rows.push({
      file: relative(root, f).replaceAll('\\', '/'), started: j.started, revision: j.revision?.slice(0, 8), dirty: j.dirty,
      condition: r.condition ?? j.condition, repo: j.repo, access: j.access ?? 'full', id: r.id, rep: r.rep,
      pass: !!r.pass, credit: m ? +m[1] / +m[2] : (r.pass ? 1 : 0), score: m ? `${m[1]}/${m[2]}` : null,
      // a model-server refusal that ended a failed trial is infra, whatever the runner recorded at the time
      ms: r.ms, tools: r.toolCalls, infra: !!r.infra || (!r.pass && /RAM (?:low|critical) \(|request stopped|engine (?:is )?(?:not ready|unavailable)|ECONNREFUSED 127\.0\.0\.1:8080/.test(`${r.final ?? ''} ${r.stderrTail ?? ''} ${(r.notes ?? []).join(' ')}`)) || (r.ms < 10000 && !r.toolCalls), exit: r.exit, reason: r.usage?.reason ?? null,
    })
  }
}
console.log(JSON.stringify(rows))
