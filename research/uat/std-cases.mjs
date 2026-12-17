// Public coding benchmarks as uat cases (research/STANDARD-BENCHES.md): HumanEval+/MBPP+ (EvalPlus), LiveCodeBench,
// BigCodeBench-Hard, Aider polyglot, SWE-bench Verified and SWE-bench Pro, plus the Terminal-Bench 2 bridge case that
// harbor_agent.py drives. Task ids: research/benchmarks/std/tasks.json (seed 2026). Each case is graded by the benchmark's
// own grader in docker, outside the workspace; hidden tests never enter the workspace.
// Needs the data root from research/benchmarks/std/pick_tasks.py (STD_ROOT, default C:/ed-std); without it there are no cases.
// SWE cases share one container name per case, so run them with --jobs 1.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIN = 60000
const here = dirname(fileURLToPath(import.meta.url))
const stdDir = join(here, '..', 'benchmarks', 'std').replaceAll('\\', '/')
const STD = process.env.STD_ROOT ?? 'C:/ed-std'
// Every harness inherits this process's environment, so docker is reachable from their shells too.
const dockerBin = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DockerDesktop', 'resources', 'bin')
if (process.platform === 'win32' && existsSync(dockerBin) && !process.env.PATH.includes(dockerBin)) process.env.PATH += `;${dockerBin}`
// Harness homes are throwaway; point docker at the real CLI config so its context still resolves.
process.env.DOCKER_CONFIG ??= join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.docker')

/** Benchmark trials run offline: hidden tests and reference solutions are public on GitHub, and an agent with a shell can
 *  fetch them (Claude Code did, for an exercism test). Every proxy variable points at a dead port; loopback (basalt) is exempt. */
const DEAD = 'http://127.0.0.1:9'
export const OFFLINE = { HTTP_PROXY: DEAD, HTTPS_PROXY: DEAD, ALL_PROXY: DEAD, http_proxy: DEAD, https_proxy: DEAD, all_proxy: DEAD, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', GIT_TERMINAL_PROMPT: '0', NODE_USE_ENV_PROXY: '1' }

/** Benches that need no container get a dead docker endpoint too: `docker run` would reach the internet past the proxy. */
const NO_DOCKER = { DOCKER_HOST: 'npipe:////./pipe/ed-std-no-docker' }

const load = p => existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {}
const ids = load(join(stdDir, 'tasks.json'))
const pub = load(join(STD, 'cases.json'))

const docker = (args, timeout = 30 * MIN) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 1 << 28, timeout, windowsHide: true })
/** Drop the Docker VM's page cache: image pulls and test runs otherwise grow vmmemWSL by gigabytes and starve basalt's RAM guard. */
export const reclaim = () => docker(['run', '--rm', '--privileged', '--network', 'none', 'alpine', 'sh', '-c', 'sync; echo 3 > /proc/sys/vm/drop_caches'], 2 * MIN)
/** Wrap a verify so the cache drop runs after every grading, pass or throw. */
const reclaiming = verify => async ctx => { try { return await verify(ctx) } finally { reclaim() } }
/** The grader's verdict is its last JSON line; a grader that printed none is a grader fault, not an agent failure. */
function verdictOf(r) {
  const line = (r.stdout ?? '').trim().split('\n').findLast(l => l.startsWith('{'))
  return line ? JSON.parse(line) : { pass: false, infra: true, notes: [`grader error: ${(r.stderr || r.error?.message || '').slice(-400)}`] }
}
const scratch = name => (mkdirSync(join(STD, 'grade'), { recursive: true }), mkdtempSync(join(STD, 'grade', `${name}-`)))

function gradePy(bench, task, cwd) {
  if (!existsSync(join(cwd, 'solution.py'))) return { pass: false, notes: ['no solution.py'] }
  return verdictOf(docker(['run', '--rm', '--network', 'none', '-v', 'ed-std-cache:/root/.cache', '-v', `${stdDir}:/g:ro`, '-v', `${STD}/data:/data:ro`,
    '-v', `${STD}/data/lcb-repo:/lcb:ro`, '-v', `${cwd}:/sol:ro`, 'ed-std-py:1', 'python', '/g/grade_py.py', bench, task, '/sol/solution.py']))
}

const evalplus = (bench, tag) => Object.entries(pub[bench] ?? {}).map(([task, t]) => ({
  id: `std-${tag}-${task.split('/')[1]}`, behaviour: `${bench} ${task}`, bench, task, timeoutMs: 10 * MIN,
  files: { 'solution.py': t.prompt },
  prompt: `Write the Python function \`${t.entry}\` described in solution.py (its docstring, and the example in it if there is one) in that file. Keep the function name and the signature the docstring or example implies; you may add imports and helper functions. The finished code must be in solution.py.`,
  verify: ({ cwd }) => gradePy(bench, task, cwd),
}))

const lcb = Object.entries(pub.livecodebench ?? {}).map(([task, t]) => ({
  id: `std-lcb-${task}`, behaviour: `livecodebench ${t.platform} ${t.difficulty} ${task}`, bench: 'livecodebench', task, timeoutMs: 20 * MIN,
  files: {
    'PROBLEM.md': `# ${t.question_title}\n\n${t.question_content}\n${t.starter_code ? `\n## Starter code\n\n\`\`\`python\n${t.starter_code}\n\`\`\`\n` : ''}`,
    'solution.py': t.starter_code ?? '',
  },
  prompt: t.starter_code
    ? 'Solve the programming problem in PROBLEM.md in Python 3 by completing `class Solution` in solution.py (keep the method name and signature). It is judged on hidden tests with a time limit, so it must be correct on every edge case and efficient enough for the largest inputs.'
    : 'Solve the programming problem in PROBLEM.md in Python 3. Write the whole program to solution.py: it reads the input from standard input and prints the answer to standard output. It is judged on hidden tests with a time limit, so it must be correct on every edge case and efficient enough for the largest inputs.',
  verify: ({ cwd }) => gradePy('livecodebench', task, cwd),
}))

const bcb = Object.entries(pub['bigcodebench-hard'] ?? {}).map(([task, t]) => ({
  id: `std-bcb-${task.split('/')[1]}`, behaviour: `bigcodebench-hard instruct ${task}`, bench: 'bigcodebench-hard', task, timeoutMs: 15 * MIN,
  files: { 'TASK.md': `${t.instruct}\n` },
  prompt: `Do the task in TASK.md in Python. Write the complete, self-contained code (imports included, starting the way TASK.md shows) to solution.py, defining \`${t.entry}\`.`,
  verify: ({ cwd }) => {
    if (!existsSync(join(cwd, 'solution.py'))) return { pass: false, notes: ['no solution.py'] }
    const dir = scratch('bcb')
    writeFileSync(join(dir, 'samples.jsonl'), JSON.stringify({ task_id: task, solution: readFileSync(join(cwd, 'solution.py'), 'utf8') }) + '\n')
    // BigCodeBench's own evaluator image and CLI, restricted to this task; ground truth is the dataset's, not re-run.
    const r = docker(['run', '--rm', '-v', 'ed-std-cache:/root/.cache', '-v', `${dir}:/s`, '--entrypoint', 'bash', 'bigcodebench/bigcodebench-evaluate:latest', '-c',
      `cd /s && bigcodebench.evaluate --split instruct --subset hard --samples /s/samples.jsonl --execution local --selective_evaluate '${task}' --parallel 1 --no_gt`])
    const res = join(dir, 'samples_eval_results.json')
    if (!existsSync(res)) return { pass: false, infra: true, notes: [`grader error: ${(r.stdout + r.stderr).slice(-400)}`] }
    const e = JSON.parse(readFileSync(res, 'utf8')).eval[task]?.[0]
    return { pass: e?.status === 'pass', notes: [`${e?.status}`, JSON.stringify(e?.details ?? {}).slice(0, 300)] }
  },
}))

// Aider polyglot: aider's own prompt and test commands (benchmark/benchmark.py), tests and .meta (reference solution) hidden.
const POLY_TEST = { python: 'pytest', rust: 'CARGO_TARGET_DIR=/tmp/target cargo test -- --include-ignored', go: 'go test ./...', javascript: '/aider/benchmark/npm-test.sh', cpp: '/aider/benchmark/cpp-test.sh', java: './gradlew test' }
const walk = (root, d = root) => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(root, join(d, e.name)) : [relative(root, join(d, e.name)).replaceAll('\\', '/')])
const poly = Object.entries(ids.polyglot ?? {}).flatMap(([lang, exercises]) => exercises.map(ex => {
  const src = join(STD, 'data', 'polyglot', lang, 'exercises', 'practice', ex)
  if (!existsSync(src)) return undefined
  const cfg = JSON.parse(readFileSync(join(src, '.meta', 'config.json'), 'utf8')).files
  const tests = new Set(cfg.test)
  const hidden = f => /^\.(meta|docs|approaches|articles)\//.test(f) || tests.has(f) || (cfg.example ?? []).includes(f) || (lang === 'go' && f.endsWith('_test.go'))
  const docs = ['introduction.md', 'instructions.md', 'instructions.append.md'].map(f => join(src, '.docs', f)).filter(existsSync).map(f => readFileSync(f, 'utf8')).join('')
  const fileList = cfg.solution.map(f => f.split('/').pop()).join(' ')
  return {
    id: `std-poly-${lang}-${ex}`, behaviour: `aider polyglot ${lang} ${ex}`, bench: 'polyglot', task: `${lang}/${ex}`, timeoutMs: 20 * MIN,
    setup: dir => { for (const f of walk(src).filter(f => !hidden(f))) cpSync(join(src, f), join(dir, f)) },
    prompt: `${docs}\n####\n\nUse the above instructions to modify the supplied files: ${fileList}\nDon't change the names of existing functions or classes, as they may be referenced from other code like unit tests, etc.\nOnly use standard libraries, don't suggest installing any packages.\n`,
    verify: ({ cwd }) => {
      const dir = scratch(`poly-${lang}`)
      cpSync(src, dir, { recursive: true })
      for (const f of walk(cwd).filter(f => !f.startsWith('.git/') && !hidden(f))) cpSync(join(cwd, f), join(dir, f))
      for (const f of tests) {
        if (f.endsWith('.java')) writeFileSync(join(dir, f), readFileSync(join(dir, f), 'utf8').replace(/@Disabled\([^)]*\)\s*\n/g, ''))
      }
      rmSync(join(dir, '.meta'), { recursive: true, force: true })
      // mounted under the exercise's own name: the C++ CMakeLists derives the target from its folder name
      const r = docker(['run', '--rm', '-v', `${dir}:/work/${ex}`, '-w', `/work/${ex}`, '-v', 'ed-std-gradle:/root/.gradle', '-v', 'ed-std-cargo:/root/.cargo/registry', '-v', 'ed-std-gomod:/root/go',
        'ed-std-poly:1', 'bash', '-c', `timeout 180 bash -c ${JSON.stringify(POLY_TEST[lang])}`], 5 * MIN)
      if (r.status === null) return { pass: false, infra: true, notes: ['grader error: docker run did not finish'] }
      return { pass: r.status === 0, notes: [`exit ${r.status}`, (r.stdout + r.stderr).slice(-300)] }
    },
  }
})).filter(Boolean)

// SWE-bench Verified / Pro: the image's repo is copied into the workspace and bind-mounted back into a running container of
// the same image, so each harness edits with its own file tools and runs tests in the project's Linux environment.
// The graded patch is the workspace's diff against the fixture commit (text files only), scored by the official harness.
function startRepo(id, image, repoDir) {
  return dir => {
    docker(['rm', '-f', `ed-std-${id}`])
    // tar -h: symlinks become plain copies (Windows can't create them without a privilege; docker cp fails on them)
    const winTar = join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe')
    const cp = spawnSync('cmd', ['/d', '/s', '/c', `"docker run --rm --entrypoint tar ${image} -C ${repoDir} -chf - . 2>nul | "${winTar}" -xf - -C "${dir}""`], { encoding: 'utf8', timeout: 30 * MIN, windowsHide: true, windowsVerbatimArguments: true })
    if (!existsSync(join(dir, '.git'))) throw Error(`repo copy failed: ${(cp.stderr ?? cp.error?.message ?? '').slice(-300)}`)
    for (const [k, v] of [['core.filemode', 'false'], ['core.autocrlf', 'false'], ['core.longpaths', 'true']]) spawnSync('git', ['config', k, v], { cwd: dir })
    // no network inside either, as in SWE-bench Pro's locked protocol (the agent phase is offline)
    const run = docker(['run', '-d', '--network', 'none', '--name', `ed-std-${id}`, '-v', `${dir.replaceAll('\\', '/')}:${repoDir}`, '-w', repoDir, '--entrypoint', 'sleep', image, 'infinity'])
    if (run.status !== 0) throw Error(`container start failed: ${run.stderr.slice(-300)}`)
  }
}
function patchOf(cwd) {
  const git = (...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout
  git('add', '-A')
  const fixture = git('log', '--format=%H', '--grep=^fixture$', '-1').trim()
  const text = git('diff', '--cached', '--numstat', fixture).split('\n').filter(l => l && !l.startsWith('-\t-\t')).map(l => l.split('\t')[2])
  return text.length ? git('diff', '--cached', fixture, '--', ...text) : ''
}
const swe = (bench, tag, repoDir, grade) => Object.entries(pub[bench] ?? {}).map(([task, t]) => {
  const id = `std-${tag}-${task.replace(/^instance_/, '').slice(0, 60)}`
  const name = `ed-std-${id}`
  const env = repoDir === '/testbed' ? `source /opt/miniconda3/bin/activate testbed && cd ${repoDir} && ` : `cd ${repoDir} && `
  return {
    id, behaviour: `${bench} ${task}`, bench, task, timeoutMs: 30 * MIN,
    setup: startRepo(id, t.image, repoDir),
    prompt: `${t.problem.trim()}\n\n---\nThe repository (${t.repo}) is checked out in the current folder. This machine runs Windows, but the project runs on Linux: the folder is mounted at ${repoDir} in the running docker container \`${name}\`, which has the project's environment and toolchain. Edit the files here with your normal tools; the container sees the same files. Run code and tests inside the container, for example:\n\n    docker exec ${name} bash -c "${env}<command>"\n\nMake the changes to the non-test source files that resolve the issue. Do not modify the existing tests.\n`,
    verify: ({ cwd }) => {
      try { return grade(task, patchOf(cwd)) } finally { docker(['rm', '-f', name]) }
    },
  }
})

function gradeSweVerified(task, patch) {
  if (!patch.trim()) return { pass: false, notes: ['empty patch'] }
  // the harness fetches some repos' requirements from GitHub while building the spec; a network blip is retried, not scored
  let v
  for (let attempt = 0; attempt < 3 && (v = gradeSweVerifiedOnce(task, patch)).infra; attempt++) spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},30000)'])
  return v
}
function gradeSweVerifiedOnce(task, patch) {
  const run = `${task}-${Date.now()}`
  mkdirSync(join(STD, 'swe', 'preds'), { recursive: true })
  writeFileSync(join(STD, 'swe', 'preds', `${run}.json`), JSON.stringify([{ instance_id: task, model_name_or_path: 'std', model_patch: patch }]))
  const r = docker(['run', '--rm', '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', 'ed-std-cache:/root/.cache', '-v', `${STD}/swe:/work`, '-w', '/work', 'ed-std-swe:1',
    'python', '-m', 'swebench.harness.run_evaluation', '-d', 'princeton-nlp/SWE-bench_Verified', '-p', `/work/preds/${run}.json`, '-i', task, '-id', run,
    '--max_workers', '1', '--namespace', 'swebench', '--cache_level', 'instance'], 60 * MIN)
  const report = join(STD, 'swe', `std.${run}.json`)
  if (!existsSync(report)) return { pass: false, infra: true, notes: [`grader error: ${(r.stdout + r.stderr).slice(-400)}`] }
  const j = JSON.parse(readFileSync(report, 'utf8'))
  return { pass: j.resolved_ids?.includes(task) ?? false, notes: [j.resolved_ids?.includes(task) ? 'resolved' : j.error_ids?.length ? 'harness error applying or running' : 'unresolved'], patchBytes: patch.length }
}

/** SWE-bench Pro v2's locked protocol: patch_replay applies the captured diff to a pristine image and runs the unchanged verifier, via harbor. */
function gradeSwePro(task, patch) {
  if (!patch.trim()) return { pass: false, notes: ['empty patch'] }
  const run = `${task.slice(9, 40)}-${Date.now()}`
  const src = join(STD, 'swepro', 'src', run, 'instance_src')
  mkdirSync(join(src, 'agent'), { recursive: true })
  writeFileSync(join(src, 'result.json'), JSON.stringify({ task_name: `swebench-pro/${task}` }))
  writeFileSync(join(src, 'agent', 'model.patch'), patch)
  const jobs = join(STD, 'swepro', 'jobs')
  const r = spawnSync(join(STD, 'hvenv', 'Scripts', 'harbor.exe'), ['run', '-p', join(STD, 'data', 'swepro-repo', 'v2', 'tasks'), '-i', task, '-a', 'patch_replay:PatchReplayAgent', '-m', 'replay',
    '--ak', `source_job=${dirname(src)}`, '--job-name', run, '-o', jobs, '-n', '1', '-y', '-q'],
  { encoding: 'utf8', timeout: 80 * MIN, env: { ...process.env, PYTHONUTF8: '1', PYTHONPATH: join(STD, 'data', 'swepro-repo', 'v2', 'tooling') }, windowsHide: true })
  return harborVerdict(join(jobs, run), r)
}

/** Reward of the single trial in a harbor job dir. */
export function harborVerdict(jobDir, r) {
  const trial = existsSync(jobDir) && readdirSync(jobDir, { withFileTypes: true }).find(e => e.isDirectory())
  const reward = trial && join(jobDir, trial.name, 'verifier', 'reward.txt')
  if (!reward || !existsSync(reward)) return { pass: false, infra: true, notes: [`grader error: no reward; ${((r?.stdout ?? '') + (r?.stderr ?? '')).slice(-300)}`] }
  // a verifier that couldn't reach its own installers (DNS blips: uv from astral.sh) never ran the tests; rerun, don't score
  const out = join(jobDir, trial.name, 'verifier', 'test-stdout.txt')
  // both signs required: an agent that broke the container's DNS itself still had its tests run (uvx installed) and is scored
  const log = existsSync(out) ? readFileSync(out, 'utf8') : ''
  if (/Could not resolve host|Temporary failure in name resolution/.test(log) && /uvx: command not found/.test(log)) return { pass: false, infra: true, notes: ['grader error: verifier network (DNS) failure'] }
  const value = Number(readFileSync(reward, 'utf8').trim())
  return { pass: value >= 1, notes: [`reward ${value}`] }
}

// Terminal-Bench 2 bridge: harbor starts the task container and calls harbor_agent.py, which runs this case through run.mjs with
// the container, workdir and instruction in STD_TB_*. Harbor's own verifier scores the trial afterwards.
const tbBridge = {
  id: 'std-tb-harbor', behaviour: 'terminal-bench 2 task via harbor', bench: 'terminal-bench',
  get prompt() {
    const c = process.env.STD_TB_CONTAINER, wd = process.env.STD_TB_WORKDIR || '/'
    return `${readFileSync(process.env.STD_TB_INSTRUCTION, 'utf8').trim()}\n\n---\nThis machine runs Windows, but the task's environment is the running Linux docker container \`${c}\` (working directory ${wd}). Do all of the work inside that container: run commands with\n\n    docker exec ${c} bash -c "cd ${wd} && <command>"\n\nAdd -i to pipe a local file in (docker exec -i ${c} bash -c "cat > /path/file" < localfile), or copy files with docker cp. The task is checked inside the container afterwards; files left in the current Windows folder are not seen.\n`
  },
  verify: () => ({ pass: false, notes: ['graded by harbor'] }),
}

export const stdCases = [...evalplus('humaneval-plus', 'he'), ...evalplus('mbpp-plus', 'mbpp'), ...lcb, ...bcb, ...poly,
  ...swe('swe-verified', 'swev', '/testbed', gradeSweVerified), ...swe('swe-pro', 'swep', '/app', gradeSwePro)].map(c => ({ ...c, env: c.bench.startsWith('swe') ? OFFLINE : { ...OFFLINE, ...NO_DOCKER }, verify: reclaiming(c.verify) })).concat(tbBridge)
