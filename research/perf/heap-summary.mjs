// summarise a .heapprofile (sampling heap profiler, live at exit) by area and by function.
// usage: node research/perf/heap-summary.mjs <file.heapprofile> [top=25]
import { readFileSync } from 'node:fs'
const [file, topArg = '25'] = process.argv.slice(2)
const p = JSON.parse(readFileSync(file, 'utf8'))
const area = (u) => {
  if (!u) return '(native)'
  u = decodeURIComponent(u).replace(/\\/g, '/')
  let m = u.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/)
  if (m) return 'dep:' + m[1]
  m = u.match(/evendeeper\/((?:packages\/[^/]+\/[^/]+)|(?:apps\/[^/]+)|(?:vendor\/[^/]+))/)
  return m ? m[1] : u.startsWith('node:') ? 'node-internal' : u.slice(-50)
}
const byArea = new Map(); const byFn = new Map(); let total = 0
const walk = (n) => {
  const self = n.selfSize ?? 0
  total += self
  const a = area(n.callFrame.url)
  byArea.set(a, (byArea.get(a) ?? 0) + self)
  const k = `${n.callFrame.functionName || '(anon)'} ${a}:${n.callFrame.lineNumber + 1}`
  byFn.set(k, (byFn.get(k) ?? 0) + self)
  for (const c of n.children ?? []) walk(c)
}
walk(p.head)
const show = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, Number(topArg)).forEach(([k, v]) => console.log((v / 1048576).toFixed(1).padStart(7), 'MB', k))
console.log(`sampled live heap ${(total / 1048576).toFixed(1)} MB`)
console.log('--- by area'); show(byArea)
console.log('--- by function'); show(byFn)
