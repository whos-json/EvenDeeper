// Grader self-check without a model: put each benchmark's reference solution into a fresh case workspace and run the
// case's own verify (expect pass), then an untouched workspace (expect fail). Usage: node research/benchmarks/std/gold-check.mjs [id-prefix ...]
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { freemem } from 'node:os'
import { stdCases, reclaim } from '../../uat/std-cases.mjs'

const STD = process.env.STD_ROOT ?? 'C:/ed-std'
const prefixes = process.argv.slice(2)
const py = code => execFileSync(join(STD, 'venv', 'Scripts', 'python.exe'), ['-I', '-c', code], { encoding: 'utf8', maxBuffer: 1 << 28 })

function workspace(c) {
  mkdirSync('C:/ed-uat', { recursive: true })
  const dir = mkdtempSync('C:/ed-uat/gold-')
  for (const [p, t] of Object.entries(c.files ?? {})) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t) }
  c.setup?.(dir)
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' })
  git('init', '-q'); git('config', 'core.autocrlf', 'false')
  git('-c', 'user.email=g@x', '-c', 'user.name=g', 'add', '-A'); git('-c', 'user.email=g@x', '-c', 'user.name=g', 'commit', '-qm', 'fixture', '--allow-empty')
  return dir
}

function gold(c, dir) {
  if (c.bench === 'humaneval-plus' || c.bench === 'mbpp-plus') {
    const fn = c.bench === 'humaneval-plus' ? 'get_human_eval_plus' : 'get_mbpp_plus'
    writeFileSync(join(dir, 'solution.py'), py(`import sys; from evalplus.data import ${fn} as g; p=g()['${c.task}']; sys.stdout.buffer.write((p['prompt']+p['canonical_solution']).encode())`))
  } else if (c.bench === 'bigcodebench-hard') {
    writeFileSync(join(dir, 'solution.py'), py(`import sys, pandas as pd; b=pd.read_parquet('${STD}/data/hf/bigcodebench-hard/data/v0.1.4-00000-of-00001.parquet').set_index('task_id').loc['${c.task}']; sys.stdout.buffer.write((b.code_prompt+b.canonical_solution).encode())`))
  } else if (c.bench === 'polyglot') {
    const [lang, ex] = c.task.split('/')
    const src = join(STD, 'data', 'polyglot', lang, 'exercises', 'practice', ex)
    const cfg = JSON.parse(readFileSync(join(src, '.meta', 'config.json'), 'utf8')).files
    // the reference solution files map onto the solution files in order (java's live under .meta/src/reference)
    cfg.example.forEach((e, i) => cpSync(join(src, e), join(dir, cfg.solution[i] ?? cfg.solution[0])))
  } else if (c.bench === 'swe-verified' || c.bench === 'swe-pro') {
    const patch = c.bench === 'swe-pro'
      ? readFileSync(join(STD, 'data', 'swepro-repo', 'v2', 'tasks', c.task, 'solution', 'gold_patch.diff'), 'utf8')
      : py(`import sys, pandas as pd; v=pd.read_parquet('${STD}/data/hf/SWE-bench_Verified/data/test-00000-of-00001.parquet').set_index('instance_id'); sys.stdout.buffer.write((v.loc['${c.task}'].patch).encode())`)
    writeFileSync(join(dir, '..', 'gold.patch'), patch)
    const r = spawnSync('git', ['apply', join(dir, '..', 'gold.patch')], { cwd: dir, encoding: 'utf8' })
    if (r.status) throw Error(`gold patch did not apply: ${r.stderr}`)
  } else return false
  return true
}

/** Docker work runs beside the model-backed matrix: keep well above basalt's 6 GB guard. */
async function roomForDocker(gb = Number(process.env.STD_DOCKER_MIN_FREE_GB ?? 10)) {
  while (freemem() / 2 ** 30 < gb) { reclaim(); await new Promise(r => setTimeout(r, 30_000)) }
}

for (const c of stdCases.filter(c => c.bench !== 'terminal-bench' && (!prefixes.length || prefixes.some(p => c.id.startsWith(p))))) {
  const runs = c.bench.startsWith('swe') ? [true] : [true, false]
  for (const withGold of runs) {
    let v
    await roomForDocker()
    try {
      const dir = workspace(c)
      if (withGold && !gold(c, dir)) continue
      v = await c.verify({ cwd: dir })
    } catch (e) { v = { pass: false, notes: [`threw: ${e.message.slice(0, 300)}`] } }
    const ok = v.pass === withGold && !v.infra
    console.log(`${ok ? 'OK ' : 'BAD'} ${withGold ? 'gold ' : 'empty'} ${c.id} ${JSON.stringify(v.notes ?? []).slice(0, 300)}`)
  }
}
