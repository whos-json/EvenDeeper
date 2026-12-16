// Builds progress.json for the progress-tracker artifact: hand-kept task rows (tasks.json) plus benchmark rows read live from the matrix logs.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const M = join(here, '..', 'evidence', 'matrix')
const ids = JSON.parse(readFileSync('C:/ed-bench/ids.json', 'utf8'))
const hc = ids.hard.length + ids.complex.length
const plan = [
  ['evendeeper', 'hc', hc * 2, 'EvenDeeper default, hard + complex, 2 reps'],
  ['review', 'hc', hc * 2, 'T1 requirements re-check, hard + complex, 2 reps'],
  ['evendeeper', 'frontier', ids.frontier.length, 'EvenDeeper, frontier (held out)'],
  ['review', 'frontier', ids.frontier.length, 'T1 re-check, frontier'],
  ['dsh', 'frontier', ids.frontier.length, 'original DSH, frontier'],
  ['claude-code', 'frontier', ids.frontier.length, 'Claude Code, frontier'],
  ['dsh', 'hc', hc, 'original DSH, hard + complex'],
  ['papers', 'hc', hc, 'paper switches, hard + complex'],
  ['claude-mode', 'hc', hc, 'Claude mode, hard + complex'],
  ['evendeeper', 'design', ids.design.length, 'EvenDeeper, Blender + UI/UX + breadth'],
  ['dsh', 'design', ids.design.length, 'original DSH, Blender + UI/UX + breadth'],
  ['claude-code', 'design', ids.design.length, 'Claude Code, Blender + UI/UX + breadth'],
]
// Measured pace from finished runs (seconds per task at 4 parallel jobs); a guess for the slower suites.
const pace = { hc: 24, frontier: 300, design: 240 }
const now = Date.now()
const rows = []
let queueSecs = 0
for (const [cond, suite, total, label] of plan) {
  const log = join(M, `${cond}-${suite}.log`)
  const text = existsSync(log) ? readFileSync(log, 'utf8') : ''
  const pass = (text.match(/^PASS/gm) ?? []).length
  const fail = (text.match(/^FAIL/gm) ?? []).length
  const ram = (text.match(/RAM low/g) ?? []).length
  const done = pass + fail
  const finished = /passed ->/.test(text)
  const status = finished ? 'done' : text ? 'running' : 'queued'
  const left = finished ? 0 : Math.max(total - done, 0)
  queueSecs += left * pace[suite]
  const failNames = [...text.matchAll(/^FAIL (\S+)/gm)].map(m => m[1]).slice(0, 6).join(', ')
  rows.push({
    id: `bench-${cond}-${suite}`, area: 'Benchmarks', task: label, status,
    pct: finished ? 100 : Math.round((done / total) * 100),
    progress: `${done}/${total}`, passed: done ? `${pass}/${done}` : '',
    eta: finished ? '' : new Date(now + queueSecs * 1000).toISOString(),
    detail: [done ? `${pass} pass, ${fail} fail` : '', ram ? `${ram} hit the RAM guard (re-run)` : '', failNames ? `fails: ${failNames}` : ''].filter(Boolean).join(' · '),
  })
}
const tasks = JSON.parse(readFileSync(join(here, 'tasks.json'), 'utf8'))
const all = [...tasks, ...rows]
writeFileSync(join(here, 'progress.json'), JSON.stringify({ rows: all, meta: [{ label: 'Built', value: new Date().toISOString() }, { label: 'build.mjs', value: readFileSync(fileURLToPath(import.meta.url), 'utf8'), type: 'code', lang: 'javascript' }] }, null, 1) + '\n')
console.log(all.length, 'rows; queue ends', new Date(now + queueSecs * 1000).toLocaleString())
