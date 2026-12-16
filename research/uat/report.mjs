// Summarize UAT result files into markdown tables with intervals.
// Usage: node research/uat/report.mjs research/evidence/uat-base.json research/evidence/uat-evendeeper.json
import { readFileSync } from 'node:fs'

const files = process.argv.slice(2)
// A run the local model server refused (low RAM) measures the PC, not the harness: drop it unless it still passed.
const INFRA = /RAM low \(|engine (?:is )?(?:not ready|unavailable)|ECONNREFUSED 127\.0\.0\.1:8080/
const lostToServer = x => !x.pass && (x.infra || INFRA.test(`${x.final ?? ''} ${x.stderrTail ?? ''}`))
const reports = files.map(file => JSON.parse(readFileSync(file, 'utf8'))).map(r => ({ ...r, lost: r.records.filter(lostToServer).length, records: r.records.filter(x => !lostToServer(x)) }))
const conditions = reports.map(r => r.condition ?? 'base')

/** Wilson score interval for k successes in n trials at 95%. */
function wilson(k, n) {
  if (n === 0) return [0, 0]
  const z = 1.96
  const p = k / n
  const d = 1 + z * z / n
  const centre = (p + z * z / (2 * n)) / d
  const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
  return [Math.max(0, centre - half), Math.min(1, centre + half)]
}
const median = (xs) => {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
/** Partial credit from the first "a/b" in a run's notes (complex cases put "hidden 27/31" first); pass/fail when absent. */
const credit = x => {
  const m = (x.notes ?? []).join(' ').match(/(\d+)\/(\d+)/)
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : (x.pass ? 1 : 0)
}
/** All tokens a condition spent (fresh input + output; cache reads excluded) divided by the runs it solved. */
const tokensPerSolved = records => {
  const solved = records.filter(x => x.pass).length
  const spent = records.reduce((a, x) => a + (x.usage?.inputTokens ?? 0) + (x.usage?.outputTokens ?? 0), 0)
  return solved ? Math.round(spent / solved) : Infinity
}
const pct = x => `${Math.round(x * 100)}%`
const ci = ([lo, hi]) => `${pct(lo)}–${pct(hi)}`

const ids = [...new Set(reports.flatMap(r => r.records.map(x => x.id)))]
const by = (report, id) => report.records.filter(x => x.id === id)

console.log(`Model: ${reports[0].model} · revision ${reports[0].revision.slice(0, 8)}${reports[0].dirty ? ' + working tree' : ''} · ${reports[0].reps} reps per case\n`)
console.log(`| Case | Behaviour | ${conditions.map(c => `${c} pass`).join(' | ')} | ${conditions.map(c => `${c} credit`).join(' | ')} | ${conditions.map(c => `${c} median s / tools`).join(' | ')} |`)
console.log(`| --- | --- | ${conditions.map(() => '---:').join(' | ')} | ${conditions.map(() => '---:').join(' | ')} | ${conditions.map(() => '---:').join(' | ')} |`)
for (const id of ids) {
  const rows = reports.map(r => by(r, id))
  const behaviour = rows.find(r => r.length)?.[0].behaviour ?? ''
  const passes = rows.map(r => `${r.filter(x => x.pass).length}/${r.length}`)
  const cost = rows.map(r => `${Math.round(median(r.map(x => x.ms)) / 1000)} / ${median(r.map(x => x.toolCalls))}`)
  const credits = rows.map(r => r.length ? pct(r.reduce((a, x) => a + credit(x), 0) / r.length) : '—')
  console.log(`| ${id} | ${behaviour} | ${passes.join(' | ')} | ${credits.join(' | ')} | ${cost.join(' | ')} |`)
}

console.log('\n| Condition | Runs | Pass rate (95% Wilson) | Mean credit | Tokens per solved | Median s | Median tool calls | Median output tokens | Timeouts | Mean steps |')
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
for (const [i, r] of reports.entries()) {
  const k = r.records.filter(x => x.pass).length
  const n = r.records.length
  console.log(`| ${conditions[i]} | ${n} | ${pct(k / n)} (${ci(wilson(k, n))}) | ${pct(r.records.reduce((a, x) => a + credit(x), 0) / n)} | ${tokensPerSolved(r.records).toLocaleString('en')} | ${Math.round(median(r.records.map(x => x.ms)) / 1000)} | ${median(r.records.map(x => x.toolCalls))} | ${median(r.records.map(x => x.usage?.outputTokens ?? 0))} | ${r.records.filter(x => x.exit === null).length} | ${(r.records.reduce((a, x) => a + (x.usage?.steps ?? 0), 0) / n).toFixed(1)} |`)
}

if (reports.length === 2) {
  // Case-level bootstrap of the pass-rate difference: resample cases, keep each case's runs.
  const rate = (report, sample) => {
    const runs = sample.flatMap(id => by(report, id))
    return runs.filter(x => x.pass).length / runs.length
  }
  const observed = rate(reports[1], ids) - rate(reports[0], ids)
  let seed = 7
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const diffs = []
  for (let b = 0; b < 5000; b++) {
    const sample = ids.map(() => ids[Math.floor(random() * ids.length)])
    diffs.push(rate(reports[1], sample) - rate(reports[0], sample))
  }
  diffs.sort((a, b) => a - b)
  const lo = diffs[Math.floor(0.025 * diffs.length)]
  const hi = diffs[Math.floor(0.975 * diffs.length)]
  console.log(`\nDifference ${conditions[1]} − ${conditions[0]}: ${observed >= 0 ? '+' : ''}${(observed * 100).toFixed(1)} points (case bootstrap 95%: ${(lo * 100).toFixed(1)} to ${(hi * 100).toFixed(1)}).`)
  const improved = ids.filter(id => {
    const a = by(reports[0], id); const b = by(reports[1], id)
    return b.filter(x => x.pass).length / b.length > a.filter(x => x.pass).length / a.length
  })
  const worse = ids.filter(id => {
    const a = by(reports[0], id); const b = by(reports[1], id)
    return b.filter(x => x.pass).length / b.length < a.filter(x => x.pass).length / a.length
  })
  console.log(`Cases better under ${conditions[1]}: ${improved.join(', ') || 'none'}. Worse: ${worse.join(', ') || 'none'}.`)
}

console.log('\nFailure reasons:')
for (const [i, r] of reports.entries()) {
  const counts = new Map()
  for (const x of r.records.filter(x => !x.pass)) {
    for (const note of x.notes.length ? x.notes : [x.exit === null ? 'timeout' : 'unknown']) {
      const key = `${x.id}: ${note.replace(/: .*/, '')}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  console.log(`- ${conditions[i]}: ${[...counts].map(([k, v]) => `${k} ×${v}`).join('; ') || 'none'}`)
}
