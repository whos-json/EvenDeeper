// repeatable perf harness for headless dsh against the instant mock model. see README.md.
// usage: node research/perf/bench.mjs [--runs 5] [--root <dir>] [--only cold|steps] [--prof <dir>] [--built]
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { startMock } from './mock-openai.mjs'

const REPO = resolve(import.meta.dirname, '..', '..')
const { values: args } = parseArgs({ options: {
  runs: { type: 'string', default: '5' }, root: { type: 'string', default: join(tmpdir(), 'dsh-perf') },
  only: { type: 'string' }, prof: { type: 'string' }, built: { type: 'boolean', default: false },
  port: { type: 'string', default: '18089' },
} })
const PORT = Number(args.port)
const RUNS = Number(args.runs)
const STEPS = 30
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

function seedRepo(dir) {
  mkdirSync(join(dir, 'src'), { recursive: true })
  // a real checkout root, so project-root walks stop here like they do in a normal repo.
  execFileSync('git', ['init', '-q', dir])
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i} of the perf fixture`)
  writeFileSync(join(dir, 'src', 'a.txt'), ['marker 0', ...lines].join('\n') + '\n')
  writeFileSync(join(dir, 'src', 'b.txt'), lines.join('\n') + '\n')
}

function runDsh({ home, cwd, probeOut, prompt, profDir }) {
  const entry = args.built
    ? [join(REPO, 'apps', 'cli', 'lib', 'bin.js')]
    : ['--import', pathToFileURL(join(REPO, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href, join(REPO, 'apps', 'cli', 'src', 'bin.ts')]
  const prof = profDir ? ['--cpu-prof', '--cpu-prof-dir', profDir, '--heap-prof', '--heap-prof-dir', profDir] : []
  const argv = [...prof, '--import', pathToFileURL(join(import.meta.dirname, 'probe.mjs')).href, ...entry,
    'headless', '--patch', join(import.meta.dirname, 'mock.patch.yml'),
    '--permission-mode', 'danger-full-access', '--approval-policy', 'never', '--json', prompt]
  const env = { ...process.env, TSX_TSCONFIG_PATH: join(REPO, 'tsconfig.json'), DSH_HOME: home, DSH_AGENTS_HOME: join(home, 'agents'), PERFMOCK_API_KEY: 'mock', PERF_PROBE_OUT: probeOut }
  return new Promise((res, rej) => {
    const start = performance.now()
    const child = spawn(process.execPath, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''; let err = ''
    child.stdout.on('data', (d) => { out += d }); child.stderr.on('data', (d) => { err += d })
    child.on('exit', (code) => code === 0 ? res({ start, end: performance.now(), out }) : rej(new Error(`dsh exited ${code}\n${err}\n${out}`)))
  })
}

async function one(mock, scenario, i) {
  const dir = join(args.root, `${scenario}-${i}`)
  rmSync(dir, { recursive: true, force: true })
  const home = join(dir, 'home'); const cwd = join(dir, 'repo')
  mkdirSync(home, { recursive: true }); seedRepo(cwd)
  const steps = scenario === 'cold' ? 1 : STEPS
  mock.reset(join(dir, 'requests'), steps)
  const prompt = scenario === 'cold' ? 'say done' : 'cycle read, grep and edit on src/a.txt'
  const probeOut = join(dir, 'probe.json')
  const profDir = args.prof ? join(resolve(args.prof), `${scenario}-${i}`) : undefined
  const { start, end, out } = await runDsh({ home, cwd, probeOut, prompt, profDir })
  if (!out.includes('"type":"final"')) throw new Error('no final event:\n' + out)
  const main = mock.log.filter((e) => e.main)
  if (main.length !== steps) throw new Error(`expected ${steps} model requests, got ${main.length}`)
  const gaps = main.slice(1).map((e, k) => e.arrived - main[k].responded)
  writeFileSync(join(dir, 'gaps.json'), JSON.stringify(gaps.map((g) => Math.round(g))))
  const probe = JSON.parse(readFileSync(probeOut, 'utf8'))
  return {
    coldStartMs: main[0].arrived - start, wallMs: end - start,
    stepGapMedianMs: gaps.length ? median(gaps) : undefined, stepGapTotalMs: gaps.reduce((a, b) => a + b, 0),
    peakRssMb: probe.maxRssKb / 1024,
    sessionAppends: probe.appends, sessionAppendMs: probe.appendMs, sessionCompressMs: probe.compressMs, sessionBytes: probe.appendBytes,
  }
}

const mock = await startMock({ port: PORT, steps: 1 })
const results = {}
for (const scenario of ['cold', 'steps']) {
  if (args.only && args.only !== scenario) continue
  const runs = []
  for (let i = 1; i <= RUNS; i++) {
    const r = await one(mock, scenario, i)
    runs.push(r)
    process.stderr.write(`${scenario} #${i} ${JSON.stringify(r, (k, v) => typeof v === 'number' ? Math.round(v * 10) / 10 : v)}\n`)
  }
  results[scenario] = Object.fromEntries(Object.keys(runs[0]).filter((k) => runs[0][k] !== undefined).map((k) => [k, Math.round(median(runs.map((r) => r[k])) * 10) / 10]))
}
mock.server.close()
console.log(JSON.stringify(results, null, 2))
