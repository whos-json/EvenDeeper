// One serial, resumable queue over the public benchmarks: every task runs under each condition back to back (so partial
// results stay paired), round-robin over the benchmarks. Model-backed: it waits for another queue's log to say DONE before starting
// (never two model queues at once), and run.mjs waits for free RAM before each trial.
// Usage: node research/benchmarks/std/queue.mjs <tag> [--conds a,b] [--only prefix,prefix] [--after research/local-only/m30-1217m.log]
//   -> research/local-only/std-<tag>-<cond>-<case>.json, std-<tag>.log
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { harborVerdict, reclaim, stdCases } from '../../uat/std-cases.mjs'

const repo = join(import.meta.dirname, '..', '..', '..')
const STD = process.env.STD_ROOT ?? 'C:/ed-std'
const arg = (n, d) => { const i = process.argv.indexOf(n); return i < 0 ? d : process.argv[i + 1] }
const tag = process.argv[2] ?? 'std'
const conds = arg('--conds', 'evendeeper,dsh-app,claude-code,codex').split(',')
const only = arg('--only', '')?.split(',').filter(Boolean)
const after = arg('--after')
const dir = join(repo, 'research', 'local-only')
const log = join(dir, `std-${tag}.log`)
mkdirSync(dir, { recursive: true })
const say = s => { appendFileSync(log, `${s}\n`); console.log(s) }

const tb = JSON.parse(readFileSync(join(import.meta.dirname, 'tasks.json'), 'utf8'))['terminal-bench']
const order = ['humaneval-plus', 'mbpp-plus', 'livecodebench', 'bigcodebench-hard', 'polyglot', 'terminal-bench', 'swe-verified', 'swe-pro']
const lists = order.map(b => b === 'terminal-bench'
  ? tb.map(t => ({ id: `std-tb-${t}`, tb: t }))
  : stdCases.filter(c => c.bench === b).map(c => ({ id: c.id })))
// polyglot interleaves its languages too (cpp, go, java, js, python, rust, cpp, ...)
const seen = {}
const rank = new Map(lists[order.indexOf('polyglot')].map(x => { const lang = x.id.split('-')[2]; seen[lang] = (seen[lang] ?? -1) + 1; return [x, seen[lang]] }))
lists[order.indexOf('polyglot')].sort((a, b) => rank.get(a) - rank.get(b))
// round-robin: the i-th task of every benchmark before any (i+1)-th, so a stopped queue still covers every benchmark
const items = Array.from({ length: Math.max(...lists.map(l => l.length)) }, (_, i) => lists.flatMap(l => l[i] ?? []))
  .flat()
  .filter(i => !only?.length || only.some(p => i.id.startsWith(p)))

// hold the model's priority marker for the whole queue, so other runners can't slip in between this queue's trials
const want = join('C:/ed-uat', `model.want-${process.pid}`)
mkdirSync('C:/ed-uat', { recursive: true }); writeFileSync(want, '')
process.on('exit', () => { try { rmSync(want, { force: true }) } catch (_gone) { /* already removed */ } })
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1))

if (after) {
  while (!existsSync(after) || !/^DONE$/m.test(readFileSync(after, 'utf8'))) { say(`${new Date().toISOString()} waiting for ${after} to finish`); await new Promise(r => setTimeout(r, 10 * 60_000)) }
}

function runTb(cond, task, out) {
  const job = `std-${tag}-${cond}-${task}`
  const jobs = join(STD, 'harbor', 'jobs')
  // capped at 30 min (some tasks allow hours) so one task can't hold the single model for long
  const timeout = Math.min(1800, Math.round(Number(/timeout_sec\s*=\s*([\d.]+)/.exec(readFileSync(join(STD, 'data', 'tb2', task, 'task.toml'), 'utf8').split('[agent]')[1] ?? '')?.[1] ?? 1800)))
  const r = spawnSync(join(STD, 'hvenv', 'Scripts', 'harbor.exe'), ['run', '-p', join(STD, 'data', 'tb2'), '-i', task, '-a', 'harbor_agent:HostHarness',
    '--ak', `condition=${cond}`, '--ak', `timeout_sec=${timeout}`, '--job-name', job, '-o', jobs, '-n', '1', '-y', '-q'],
  { encoding: 'utf8', cwd: repo, timeout: (timeout + 1800) * 1000, env: { ...process.env, PYTHONUTF8: '1', PYTHONPATH: import.meta.dirname, UAT_MODEL_PRIORITY: '1' } })
  const verdict = harborVerdict(join(jobs, job), r)
  const trial = existsSync(join(jobs, job)) ? readdirSync(join(jobs, job), { withFileTypes: true }).find(e => e.isDirectory())?.name ?? '' : ''
  const uat = join(jobs, job, trial, 'agent', 'uat.json')
  const report = existsSync(uat) ? JSON.parse(readFileSync(uat, 'utf8')) : { condition: cond, records: [{ id: 'std-tb-harbor', condition: cond, rep: 0, toolCalls: 0, notes: [], infra: true }] }
  const rec = report.records[0]
  // harbor's reward is the grade; the agent record keeps time, tools and the infra flag (refusal or a launch crash)
  Object.assign(rec, { id: `std-tb-${task}`, behaviour: `terminal-bench 2 ${task}`, pass: verdict.pass, notes: [...verdict.notes, ...rec.notes.filter(n => n !== 'graded by harbor')], infra: !!rec.infra || !!verdict.infra })
  writeFileSync(out, JSON.stringify({ ...report, harborJob: join(jobs, job) }, null, 2) + '\n')
  return `${rec.pass ? 'PASS' : rec.infra ? 'INFRA' : 'FAIL'} std-tb-${task} ${Math.round((rec.ms ?? 0) / 1000)}s tools=${rec.toolCalls} ${rec.notes.join('; ').slice(0, 200)}`
}

/** Basalt restarts (tuning, rebuilds) happen under this queue: never start a trial against a server that isn't serving. */
async function basaltUp() {
  for (let said = false; ; said = true) {
    try { if ((await (await fetch('http://127.0.0.1:8080/health', { signal: AbortSignal.timeout(5000) })).json()).loaded) return } catch (_down) { /* restarting */ }
    if (!said) say(`${new Date().toISOString()} basalt not serving; waiting`)
    await new Promise(r => setTimeout(r, 30_000))
  }
}
/** A result that is nothing but infra (refusal, server down, launch crash) is re-run, not kept. */
const onlyInfra = out => { try { return JSON.parse(readFileSync(out, 'utf8')).records.every(r => r.infra && !r.pass) } catch (_bad) { return true } }

for (const item of items) {
  for (const cond of conds) {
    const out = join(dir, `std-${tag}-${cond}-${item.id}.json`)
    if (existsSync(out) && !onlyInfra(out)) continue
    // touch C:/ed-std/queue.restart to reload this script between trials (run-queue.ps1 starts it again)
    if (existsSync(join(STD, 'queue.restart'))) { rmSync(join(STD, 'queue.restart')); say('restart requested'); process.exit(0) }
    await basaltUp()
    say(`${new Date().toISOString()} ${cond} ${item.id}`)
    if (item.tb) { say(runTb(cond, item.tb, out)); reclaim(); continue }
    const r = spawnSync(process.execPath, ['research/uat/run.mjs', '--condition', cond, '--only', item.id, '--reps', '1', '--jobs', '1', '--out', out],
      { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, BASALT_API_KEY: 'local', UAT_MODEL_PRIORITY: '1' } })
    say((r.stdout + r.stderr).trim().split('\n').filter(l => /^(PASS|FAIL|INFRA|WAIT)/.test(l)).join('\n') || `ERROR ${item.id}: ${(r.stderr || '').slice(-300)}`)
  }
}
say('DONE')
