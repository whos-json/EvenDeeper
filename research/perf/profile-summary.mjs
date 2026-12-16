// summarise a .cpuprofile: self time by function and by package/area, plus inclusive time for named functions.
// usage: node research/perf/profile-summary.mjs <file.cpuprofile> [top=30] [fromSec] [toSec]
import { readFileSync } from 'node:fs'

const [file, topArg = '30', fromArg, toArg] = process.argv.slice(2)
const p = JSON.parse(readFileSync(file, 'utf8'))
const byId = new Map(p.nodes.map((n) => [n.id, n]))
const parent = new Map()
for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
const self = new Map()
let t = p.startTime
const from = fromArg ? p.startTime + Number(fromArg) * 1e6 : -Infinity
const to = toArg ? p.startTime + Number(toArg) * 1e6 : Infinity
for (let i = 0; i < p.samples.length; i++) {
  t += p.timeDeltas[i]
  if (t < from || t > to) continue
  const dt = p.timeDeltas[i + 1] ?? 0
  self.set(p.samples[i], (self.get(p.samples[i]) ?? 0) + dt)
}
function area(url) {
  if (!url) return '(native/gc/idle)'
  const u = decodeURIComponent(url).replace(/\\/g, '/')
  let m = u.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/)
  if (m) return 'dep:' + m[1]
  m = u.match(/evendeeper\/((?:packages\/[^/]+\/[^/]+)|(?:apps\/[^/]+)|(?:vendor\/[^/]+))/)
  if (m) return m[1]
  if (u.startsWith('node:')) return 'node-internal'
  return u.slice(-60)
}
const fn = new Map(); const ar = new Map(); let total = 0
for (const [id, us] of self) {
  const n = byId.get(id); const cf = n.callFrame; total += us
  const key = `${cf.functionName || '(anon)'} ${area(cf.url)}:${cf.lineNumber + 1}`
  fn.set(key, (fn.get(key) ?? 0) + us)
  const a = cf.url ? area(cf.url) : cf.functionName
  ar.set(a, (ar.get(a) ?? 0) + us)
}
const top = Number(topArg)
const show = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, top).forEach(([k, v]) => console.log((v / 1000).toFixed(1).padStart(9), 'ms', k))
console.log(`total sampled ${(total / 1000).toFixed(0)} ms`)
console.log('--- self time by area'); show(ar)
console.log('--- self time by function'); show(fn)
// PERF_CALLERS=name1,name2 prints the nearest javascript caller chains (3 frames) of those native functions.
for (const name of (process.env.PERF_CALLERS ?? '').split(',').filter(Boolean)) {
  const chains = new Map()
  for (const [id, us] of self) {
    if (byId.get(id).callFrame.functionName !== name) continue
    const frames = []
    let cur = parent.get(id)
    while (cur !== undefined && frames.length < Number(process.env.PERF_DEPTH ?? 3)) {
      const cf = byId.get(cur).callFrame
      if (cf.url) frames.push(`${cf.functionName || '(anon)'}@${area(cf.url)}:${cf.lineNumber + 1}`)
      cur = parent.get(cur)
    }
    const k = frames.join(' < ')
    chains.set(k, (chains.get(k) ?? 0) + us)
  }
  console.log(`--- callers of ${name}`); show(chains)
}
// PERF_INCL=name1,name2 prints inclusive time (self + descendants) of javascript functions with those names.
for (const name of (process.env.PERF_INCL ?? '').split(',').filter(Boolean)) {
  let us = 0
  for (const [id, v] of self) {
    let cur = id
    while (cur !== undefined) { if (byId.get(cur).callFrame.functionName === name) { us += v; break } cur = parent.get(cur) }
  }
  console.log(`inclusive ${name}: ${(us / 1000).toFixed(1)} ms`)
}
// PERF_INCL_TOP=n prints the n functions from packages/ or vendor/ with the most inclusive time.
if (process.env.PERF_INCL_TOP) {
  const incl = new Map()
  for (const [id, v] of self) {
    const seen = new Set()
    for (let cur = id; cur !== undefined; cur = parent.get(cur)) {
      const cf = byId.get(cur).callFrame
      const a = area(cf.url)
      if (!/^(packages|vendor|apps)\//.test(a)) continue
      const k = `${cf.functionName || '(anon)'} ${a}:${cf.lineNumber + 1}`
      if (seen.has(k)) continue
      seen.add(k); incl.set(k, (incl.get(k) ?? 0) + v)
    }
  }
  console.log('--- inclusive (packages/vendor/apps)'); [...incl].sort((a, b) => b[1] - a[1]).slice(0, Number(process.env.PERF_INCL_TOP)).forEach(([k, v]) => console.log((v / 1000).toFixed(1).padStart(9), 'ms', k))
}
