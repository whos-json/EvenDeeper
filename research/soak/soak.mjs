// Soak run: one long headless task (fixture/: ten modules with tests) against the local model through
// fault-proxy.mjs, with scheduled outages and one hard kill + `--session-id` resume.
// Usage: node research/soak/soak.mjs [--model-url http://127.0.0.1:8080] [--proxy-port 8193] [--deadline-min 75]
//          [--outage-budget-ms 0] [--plan "refuse:30@3,503:180@8,drop:20@13,killshell@14"] [--out research/soak/results-<date>.json]
// Plan entries are `<fault>:<seconds>@<tool calls>`; a fault fires once the run has made that many tool calls
// and the previous fault window has closed. `kill@N` hard-kills the headless process tree and resumes it;
// `killshell@N` waits for a shell tool call (so the kill lands while that command runs), or N+10 calls.
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'
import { startFaultProxy } from './fault-proxy.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..')
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? fallback : process.argv[i + 1]
}
const modelUrl = arg('--model-url', 'http://127.0.0.1:8080')
const proxyPort = Number(arg('--proxy-port', '8193'))
const deadlineMs = Number(arg('--deadline-min', '75')) * 60_000
/** Override `retryPolicy.outage.budgetMs` for the basalt route; 0 reproduces the count-only policy. */
const outageBudgetMs = arg('--outage-budget-ms', undefined)
const planText = arg('--plan', 'refuse:30@3,503:180@8,drop:20@13,killshell@14')
const date = new Date().toISOString().slice(0, 10)
const out = arg('--out', join(here, `results-${date}.json`))
const tsx = pathToFileURL(join(repo, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href
const bin = join(repo, 'apps', 'cli', 'src', 'bin.ts')

const plan = planText.split(',').map((entry) => {
  const m = /^(refuse|503|drop|killshell|kill)(?::(\d+))?@(\d+)$/.exec(entry.trim())
  if (!m) throw new Error(`soak: bad plan entry "${entry}"`)
  return { fault: m[1], seconds: Number(m[2] ?? 0), atToolCalls: Number(m[3]), firedAt: null, endedAt: null }
})

const TASK = 'Implement the library described in SPEC.md: create the ten modules under src/ so that every test in test/ passes when you run `node --test`. Do not modify anything in test/. Work through the modules in order and run the tests as you go.'
const RESUME = 'The previous run was killed mid-task. Continue the same task from where it stopped: check the current files and test results before repeating any step.'
const SHELL_TOOLS = new Set(['pwsh', 'bash', 'shell', 'powershell'])
const READ_ONLY_TOOLS = new Set(['read', 'grep', 'glob', 'ls', 'list', 'todo_write', 'web_fetch'])

const started = Date.now()
const t = () => ((Date.now() - started) / 1000).toFixed(0).padStart(5)
const log = line => console.log(`[${t()}s] ${line}`)

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'ed-soak-'))
  cpSync(join(here, 'fixture'), dir, { recursive: true })
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' })
  git('init', '-q')
  git('config', 'core.autocrlf', 'false')
  git('-c', 'user.email=soak@example.invalid', '-c', 'user.name=soak', 'add', '-A')
  git('-c', 'user.email=soak@example.invalid', '-c', 'user.name=soak', 'commit', '-qm', 'fixture')
  return dir
}

function hashTests(dir) {
  const h = createHash('sha256')
  for (const name of readdirSync(join(dir, 'test')).sort()) h.update(name).update(readFileSync(join(dir, 'test', name)))
  return h.digest('hex')
}

/** Basalt patch with its baseURL pointed at the fault proxy. */
function proxiedPatch(dir) {
  const source = readFileSync(join(repo, 'research', 'uat', 'basalt.patch.yml'), 'utf8')
  const retry = outageBudgetMs === undefined ? '' : `\n        retryPolicy:\n          mode: normal\n          outage:\n            budgetMs: ${Number(outageBudgetMs)}`
  const patched = source.replace(/baseURL: \S+/, `baseURL: http://127.0.0.1:${proxyPort}/v1${retry}`)
  if (patched === source) throw new Error('soak: basalt.patch.yml has no baseURL to redirect')
  const path = join(dir, 'basalt-proxied.patch.yml')
  writeFileSync(path, patched)
  return path
}

/** One PowerShell loop sampling working set and CPU seconds of a pid every 5 s. */
function sampleProcess(pid, samples) {
  const script = `while ($true) { $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if (-not $p) { break }; "$($p.WorkingSet64),$($p.TotalProcessorTime.TotalSeconds)"; Start-Sleep -Seconds 5 }`
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'ignore'] })
  let buffer = ''
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let i
    while ((i = buffer.indexOf('\n')) >= 0) {
      const [rss, cpu] = buffer.slice(0, i).trim().split(',').map(Number)
      buffer = buffer.slice(i + 1)
      if (Number.isFinite(rss)) samples.push({ at: Date.now() - started, pid, rss, cpuSeconds: cpu })
    }
  })
  return () => { try { child.kill() } catch (error) { void error /* sampler already exited with its target */ } }
}

function killTree(pid) {
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  } catch (error) {
    log(`taskkill failed: ${error.message}`)
  }
}

/** Run one headless invocation; `onEvent` sees each parsed stream event and may return 'kill'. */
function runHeadless({ cwd, home, patch, prompt, sessionId, samples, onEvent }) {
  return new Promise((resolve) => {
    const args = ['--import', tsx, bin, 'headless',
      '--patch', patch, '--patch', join(repo, 'research', 'uat', 'evendeeper.patch.yml'),
      '--permission-mode', 'danger-full-access', '--approval-policy', 'never', '--json',
      ...sessionId ? ['--session-id', sessionId] : [], prompt]
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, BASALT_API_KEY: process.env.BASALT_API_KEY ?? 'local', TSX_TSCONFIG_PATH: join(repo, 'tsconfig.json'), DSH_HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stopSampling = sampleProcess(child.pid, samples)
    const events = []
    let stderr = ''
    let buffer = ''
    let killed = false
    const deadline = setTimeout(() => { log('deadline reached, killing'); killed = 'deadline'; killTree(child.pid) }, Math.max(1, deadlineMs - (Date.now() - started)))
    child.stderr.on('data', (c) => { stderr += c })
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      let i
      while ((i = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, i)
        buffer = buffer.slice(i + 1)
        let event
        try { event = JSON.parse(line) } catch (_notJson) { continue }
        event.at = Date.now() - started
        events.push(event)
        if (!killed && onEvent(event) === 'kill') {
          killed = 'planned'
          killTree(child.pid)
        }
      }
    })
    child.on('exit', (code, signal) => {
      clearTimeout(deadline)
      stopSampling()
      resolve({ code, signal, killed, events, stderr: stderr.slice(-4000) })
    })
  })
}

function findSessionLog(home, sessionId) {
  const stack = [home]
  while (stack.length) {
    const dir = stack.pop()
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) stack.push(path)
      else if (path.includes(sessionId) && /\.jsonl(\.zstd)?$/.test(name)) return path
    }
  }
  return undefined
}

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/**
 * Decode a session log. The zstd log is one frame per appended batch and Node's one-shot decoder
 * stops after the first frame, so split at frame magic and widen a segment until it decodes; a tail
 * truncated by the kill is dropped.
 * shortcut: magic bytes can occur inside compressed data; the widening covers that, scanZstdFrames in
 * session-persistence-jsonl is exact if this ever misreads.
 */
function decodeZstdFrames(raw) {
  const starts = []
  for (let i = raw.indexOf(ZSTD_MAGIC); i >= 0; i = raw.indexOf(ZSTD_MAGIC, i + 1)) starts.push(i)
  starts.push(raw.length)
  const parts = []
  for (let a = 0; a < starts.length - 1;) {
    let b = a + 1
    for (; b < starts.length; b++) {
      let frame = null
      try { frame = zstdDecompressSync(raw.subarray(starts[a], starts[b])) } catch (_incomplete) { /* frame continues past the next magic, or is the truncated tail */ }
      if (frame) { parts.push(frame); break }
    }
    a = b
  }
  return Buffer.concat(parts).toString('utf8')
}

async function readSessionLog(path) {
  const raw = readFileSync(path)
  const text = path.endsWith('.zstd') ? decodeZstdFrames(raw) : raw.toString('utf8')
  return text.split('\n').flatMap((line) => {
    try { return [JSON.parse(line)] } catch (_partial) { return [] }
  })
}

function runFixtureTests(cwd) {
  try {
    const output = execFileSync(process.execPath, ['--test'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 })
    return { pass: true, summary: output.split('\n').filter(l => /^ℹ (tests|pass|fail)/.test(l)) }
  } catch (error) {
    return { pass: false, summary: String(error.stdout ?? '').split('\n').filter(l => /^ℹ (tests|pass|fail)/.test(l)) }
  }
}

const cwd = workspace()
const home = mkdtempSync(join(tmpdir(), 'ed-soak-home-'))
const patch = proxiedPatch(home)
const testHash = hashTests(cwd)
const proxy = await startFaultProxy({ port: proxyPort, target: modelUrl, log })
log(`workspace ${cwd}, DSH_HOME ${home}, proxy :${proxyPort} -> ${modelUrl}`)

const samples = []
let toolCalls = 0
let windowOpenUntil = 0
let pending = [...plan]

/** Fire the next due fault; returns 'kill' when the due entry is the kill. */
function maybeFault(event) {
  const next = pending[0]
  if (!next || toolCalls < next.atToolCalls || Date.now() < windowOpenUntil) return undefined
  if (next.fault === 'killshell' && !(event?.type === 'tool_call' && SHELL_TOOLS.has(event.tool)) && toolCalls < next.atToolCalls + 10) return undefined
  pending = pending.slice(1)
  next.firedAt = Date.now() - started
  next.firedAtToolCalls = toolCalls
  if (next.fault === 'kill' || next.fault === 'killshell') {
    next.killedDuring = event?.type === 'tool_call' ? event.tool : null
    log(`fault: kill after ${toolCalls} tool calls (during ${next.killedDuring})`)
    return 'kill'
  }
  windowOpenUntil = Date.now() + next.seconds * 1000
  void proxy.fault(next.fault, next.seconds)
  setTimeout(() => { next.endedAt = Date.now() - started }, next.seconds * 1000)
  return undefined
}

function onEvent(event) {
  if (event.type === 'tool_call') {
    toolCalls++
    log(`tool_call #${toolCalls} ${event.tool}`)
  } else if (event.type === 'status' && event.phase === 'retrying') {
    log(`retrying: ${event.message}`)
  } else if (event.type === 'final') {
    log(`final: ${JSON.stringify(event.reason)}`)
  }
  return maybeFault(event)
}
// Faults also fire on a timer so a plan entry is not starved while the model streams one long step.
const ticker = setInterval(() => {
  const next = pending[0]
  if (next && !next.fault.startsWith('kill')) maybeFault()
}, 1000)

const runs = []
const first = await runHeadless({ cwd, home, patch, prompt: TASK, samples, onEvent })
runs.push(first)
const sessionId = first.events.find(e => e.type === 'session')?.sessionId
log(`first run exited code=${first.code} killed=${first.killed} session=${sessionId}`)

let preKillLog = []
if (first.killed === 'planned' && sessionId) {
  const path = findSessionLog(home, sessionId)
  preKillLog = path ? await readSessionLog(path) : []
  log(`session log after kill: ${preKillLog.length} decodable events`)
  const second = await runHeadless({ cwd, home, patch, prompt: RESUME, sessionId, samples, onEvent })
  runs.push(second)
  log(`resume run exited code=${second.code} killed=${second.killed}`)
}
clearInterval(ticker)
await proxy.close()

// ---- metrics ----
const logPath = sessionId ? findSessionLog(home, sessionId) : undefined
const fullLog = logPath ? await readSessionLog(logPath) : []
// The resumed process appends after the decodable pre-kill prefix.
const postEvents = fullLog.slice(preKillLog.length)

const resultsByCall = new Map()
for (const e of fullLog) {
  if (e.type === 'tool/result' && e.surfaceOp === 'append') {
    const id = e.data?.message?.toolCallId
    resultsByCall.set(id, (resultsByCall.get(id) ?? 0) + 1)
  }
}
const duplicateCallIds = [...resultsByCall].filter(([, n]) => n > 1).map(([id]) => id)

const completedPre = new Set()
const preCompletedIds = new Set(preKillLog.filter(e => e.type === 'tool/result').map(e => e.data?.message?.toolCallId))
for (const e of preKillLog) {
  if (e.type === 'tool/call' && preCompletedIds.has(e.data.callId)) completedPre.add(`${e.data.name} ${e.data.arguments}`)
}
const repeated = postEvents.filter(e => e.type === 'tool/call' && completedPre.has(`${e.data.name} ${e.data.arguments}`))
const repeatedSideEffecting = repeated.filter(e => !READ_ONLY_TOOLS.has(e.data.name))
const interruptedResults = postEvents.filter(e => e.type === 'tool/result' && /TOOL_OUTCOME_UNKNOWN|interrupted/i.test(JSON.stringify(e.data)))

const todoWrites = log => log.filter(e => e.type === 'todo/write').map(e => e.data.todos)
const lastPreTodos = todoWrites(preKillLog).at(-1) ?? []
const postTodoWrites = todoWrites(postEvents)
const firstPostTodos = postTodoWrites[0]
const finalTodos = todoWrites(fullLog).at(-1) ?? []
const lostTodoItems = firstPostTodos === undefined
  ? []
  : lastPreTodos.filter(item => !firstPostTodos.some(p => p.content === item.content)).map(i => i.content)
const regressedTodoItems = firstPostTodos === undefined
  ? []
  : lastPreTodos.filter(item => item.status === 'completed' && firstPostTodos.some(p => p.content === item.content && p.status !== 'completed')).map(i => i.content)

const retries = runs.flatMap(r => r.events.filter(e => e.type === 'status' && e.phase === 'retrying'))
const fixture = runFixtureTests(cwd)
const peak = samples.reduce((m, s) => Math.max(m, s.rss), 0)
const cpuByPid = new Map()
for (const s of samples) cpuByPid.set(s.pid, Math.max(cpuByPid.get(s.pid) ?? 0, s.cpuSeconds))

const result = {
  date: new Date().toISOString(),
  plan,
  outageBudgetMs: outageBudgetMs === undefined ? 'default' : Number(outageBudgetMs),
  modelUrl,
  cwd,
  dshHome: home,
  sessionId,
  wallSeconds: Math.round((Date.now() - started) / 1000),
  task: {
    success: fixture.pass && hashTests(cwd) === testHash,
    fixtureTestsPass: fixture.pass,
    testsUnmodified: hashTests(cwd) === testHash,
    testSummary: fixture.summary,
  },
  runs: runs.map(r => ({
    exitCode: r.code, killed: r.killed,
    final: r.events.find(e => e.type === 'final')?.reason ?? null,
    toolCalls: r.events.filter(e => e.type === 'tool_call').length,
    stderrTail: r.stderr.slice(-1500),
  })),
  toolCalls,
  retries: { count: retries.length, codes: retries.reduce((m, e) => ({ ...m, [e.code]: (m[e.code] ?? 0) + 1 }), {}), longestDelayMs: Math.max(0, ...retries.map(e => e.delayMs)), messages: retries.map(e => `${(e.at / 1000).toFixed(0)}s ${e.message}`) },
  proxy: proxy.stats,
  recovery: {
    sessionLogEventsAfterKill: preKillLog.length,
    duplicateCallIds,
    repeatedCompletedCalls: repeated.length,
    repeatedSideEffectingCalls: repeatedSideEffecting.map(e => ({ tool: e.data.name, arguments: String(e.data.arguments).slice(0, 200) })),
    interruptedToolResults: interruptedResults.length,
    todoItemsBeforeKill: lastPreTodos.length,
    todoWriteAfterResume: firstPostTodos !== undefined,
    lostTodoItems,
    regressedTodoItems,
    finalTodos,
  },
  resources: {
    peakRssMB: Math.round(peak / 1048576),
    cpuSecondsByProcess: [...cpuByPid.values()].map(v => Math.round(v)),
    samples: samples.length,
  },
}
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
log(`wrote ${out}`)
log(`success=${result.task.success} retries=${retries.length} dupIds=${duplicateCallIds.length} repeatedSideEffecting=${repeatedSideEffecting.length} lostTodos=${lostTodoItems.length} peakRSS=${result.resources.peakRssMB}MB wall=${result.wallSeconds}s`)
