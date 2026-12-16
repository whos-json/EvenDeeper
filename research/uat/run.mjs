import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cases as coreCases } from './cases.mjs'
import { benchCases } from './bench-cases.mjs'
import { hardCases } from './hard-cases.mjs'
import { complexCases } from './complex-cases.mjs'
import { frontierCases } from './frontier-cases.mjs'
import { blenderCases } from './blender-cases.mjs'
import { uiuxCases } from './uiux-cases.mjs'
import { breadthCases } from './breadth-cases.mjs'
// UAT runner: drives `dsh headless` against a local OpenAI-compatible model in fresh
// git workspaces and scores each case with a deterministic verifier.
// Usage: node research/uat/run.mjs [--reps N] [--jobs N] [--only id,id] [--out file]
import { spawn, execFileSync } from 'node:child_process'
const cases = [...coreCases, ...benchCases, ...hardCases, ...complexCases, ...frontierCases, ...blenderCases, ...uiuxCases, ...breadthCases]
/** Workspaces and homes live outside the user's profile: Claude Code walks parent folders for .claude/CLAUDE.md and would pick up the user's own rules. */
const uatRoot = process.env.UAT_ROOT ?? (process.platform === 'win32' ? 'C:/ed-uat' : join(tmpdir(), 'ed-uat'))
/** The parent environment minus the host agent's own session variables (account, effort, child-session flags), so no condition inherits them. */
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)))

const here = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? fallback : process.argv[i + 1]
}
const condition = arg('--condition', 'base')
/** Checkout whose headless CLI runs the task, e.g. a pristine DeepSeek Harness worktree. */
const repo = arg('--repo', here)
const reps = Number(arg('--reps', '1'))
const jobs = Number(arg('--jobs', '3'))
const only = arg('--only', '')?.split(',').filter(Boolean)
const out = arg('--out', join(here, 'research', 'evidence', 'uat.json'))
const timeoutMs = Number(arg('--timeout', '600000'))
const tsx = pathToFileURL(join(repo, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href
/** `full` matches Claude Code's --dangerously-skip-permissions; `workspace` keeps the write sandbox. */
const access = arg('--access', 'full')
const claudeModel = arg('--claude-model', 'claude-sonnet-4-5')
/** Overlays after the model route: evendeeper adds the Standard persona; claude-mode conditions add Claude mode on top, then any A/B variant; papers adds the research/PAPERS.md switches. */
const overlays = {
  evendeeper: ['evendeeper'],
  'claude-mode': ['evendeeper', 'claude-mode'],
  'claude-mode-ledger': ['evendeeper', 'claude-mode', 'claude-mode-ledger'],
  'claude-mode-brainstorm': ['evendeeper', 'claude-mode', 'claude-mode-brainstorm'],
  'claude-mode-lean': ['evendeeper', 'claude-mode', 'claude-mode-lean'],
  papers: ['evendeeper', 'papers'],
  review: ['evendeeper', 'review'],
  sampling: ['evendeeper', 'sampling'],
  repomap: ['evendeeper', 'repomap'],
}[condition] ?? []
const patches = [process.env.UAT_BASALT_PATCH ?? join(here, 'research', 'uat', 'basalt.patch.yml'), ...overlays.map(name => join(here, 'research', 'uat', `${name}.patch.yml`))]

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

/** setup(dir) optionally builds the rest of the fixture (e.g. copying a library) before the fixture commit. */
function workspace(files, setup) {
  const dir = (mkdirSync(uatRoot, { recursive: true }), mkdtempSync(join(uatRoot, 'ws-')))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  setup?.(dir)
  git(dir, 'init', '-q')
  git(dir, 'config', 'core.autocrlf', 'false')
  git(dir, '-c', 'user.email=uat@example.invalid', '-c', 'user.name=uat', 'add', '-A')
  git(dir, '-c', 'user.email=uat@example.invalid', '-c', 'user.name=uat', 'commit', '-qm', 'fixture', '--allow-empty')
  return dir
}

const claudeHome = join(uatRoot, 'claude-home')
/** Throwaway user home so Claude Code cannot pick up the real ~/.claude/CLAUDE.md. */
const claudeUserHome = join(uatRoot, 'claude-userhome')
const claudeExe = process.env.CLAUDE_EXE ?? join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
const model = 'qwen4-abliterated-nvfp4'
/** Each harness's own instruction file: Claude Code reads CLAUDE*.md, upstream DeepSeek Harness AGENTS*.md. */
const nativeName = { 'claude-code': 'CLAUDE', dsh: 'AGENTS' }[condition]
const toClaude = text => nativeName ? text.replace(/EVENDEEPER/g, nativeName) : text
const fromClaude = text => nativeName ? text.replace(new RegExp(nativeName, 'g'), 'EVENDEEPER') : text
/** Claude Code tool names mapped onto the names the verifiers check. */
// Claude Code 2.1+ replaced TodoWrite with deferred TaskCreate/TaskUpdate (loaded through ToolSearch); both count as planning.
const CLAUDE_TOOLS = { TodoWrite: 'todo_write', TaskCreate: 'todo_write', TaskUpdate: 'todo_write', TaskList: 'todo_read', Bash: 'bash', PowerShell: 'pwsh', Write: 'write', Edit: 'edit', MultiEdit: 'edit', Read: 'read', Grep: 'grep', Glob: 'glob', Task: 'task', Agent: 'task' }

/** Rewrite Claude Code stream-json into the headless event shape summarize() reads. */
function fromClaudeStream(stdout) {
  const events = []
  for (const line of stdout.split('\n')) {
    let e
    try { e = JSON.parse(line) } catch (_notJson) { continue }
    if (e.type === 'assistant') {
      for (const block of e.message?.content ?? []) {
        if (block.type === 'tool_use') events.push({ type: 'tool_call', tool: CLAUDE_TOOLS[block.name] ?? block.name, input: block.input })
        if (block.type === 'text') events.push({ type: 'text', text: block.text })
      }
      const u = e.message?.usage
      if (u) events.push({ type: 'status', phase: 'step_end', usage: { inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, cacheReadTokens: u.cache_read_input_tokens ?? 0 } })
    }
    if (e.type === 'result') events.push({ type: 'final', text: e.result ?? '', reason: { kind: e.subtype } })
  }
  return events.map(e => JSON.stringify(e)).join('\n')
}

function runHeadless(cwd, prompt, worker, limitMs = timeoutMs) {
  if (condition === 'claude-code') return runClaude(cwd, prompt, limitMs)
  // A throwaway home per condition and worker: no user settings leak in, and parallel starts never share a profile file.
  const dshHome = join(uatRoot, `dsh-home-${condition}-${worker}`)
  mkdirSync(dshHome, { recursive: true })
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(process.execPath, [
      '--import', tsx, join(repo, 'apps', 'cli', 'src', 'bin.ts'), 'headless',
      ...patches.flatMap(p => ['--patch', p]), '--permission-mode', access === 'full' ? 'danger-full-access' : 'workspace-write', '--approval-policy', 'never', '--json', prompt,
    ], { cwd, env: { ...cleanEnv, BASALT_API_KEY: process.env.BASALT_API_KEY ?? 'local', TSX_TSCONFIG_PATH: join(repo, 'tsconfig.json'), DSH_HOME: dshHome } })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    const timer = setTimeout(() => child.kill(), limitMs)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, ms: Date.now() - started })
    })
  })
}

/** Extract tool calls, final text and usage from the newline-delimited event stream. */
function summarize(stdout) {
  const events = []
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    try { events.push(JSON.parse(line)) } catch (_notJson) { /* A non-JSON diagnostic line is skipped; stderr keeps diagnostics. */ }
  }
  const tools = []
  let final = ''
  let usage
  const walk = (value) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(walk); return }
    if (value.type === "tool_call" && typeof value.tool === "string") tools.push(value.tool)
    for (const v of Object.values(value)) walk(v)
  }
  for (const event of events) {
    walk(event)
    if (event.type === 'final' && typeof event.text === 'string') final = event.text
    if (event.usage) {
      usage ??= { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, steps: 0 }
      usage.inputTokens += event.usage.inputTokens ?? 0
      usage.outputTokens += event.usage.outputTokens ?? 0
      usage.cacheReadTokens += event.usage.cacheReadTokens ?? 0
      usage.steps++
    }
    if (event.type === 'final') usage = { ...usage, reason: event.reason?.kind }
  }
  if (!final) {
    const last = events.findLast?.(e => typeof e.text === 'string')
    final = last?.text ?? ''
  }
  return { events: events.length, types: [...new Set(events.map(e => e.type))], tools, final, usage }
}

function runClaude(cwd, prompt, limitMs = timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now()
    mkdirSync(claudeHome, { recursive: true })
    mkdirSync(claudeUserHome, { recursive: true })
    const child = spawn(claudeExe, ['-p', '--model', claudeModel, '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions', prompt], {
      cwd,
      env: {
        ...cleanEnv, CLAUDE_CONFIG_DIR: claudeHome, GIT_CONFIG_GLOBAL: join(claudeUserHome, '.gitconfig'), ANTHROPIC_BASE_URL: process.env.UAT_ANTHROPIC_BASE_URL ?? 'http://127.0.0.1:8080', ANTHROPIC_API_KEY: 'local',
        HOME: claudeUserHome, USERPROFILE: claudeUserHome,
        // The local server serves its one model under any name; a name Claude Code recognises gets its full prompt and tools.
        ANTHROPIC_MODEL: claudeModel, ANTHROPIC_SMALL_FAST_MODEL: claudeModel, ANTHROPIC_DEFAULT_HAIKU_MODEL: claudeModel,
        DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    const timer = setTimeout(() => child.kill(), limitMs)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout: fromClaudeStream(stdout), stderr, ms: Date.now() - started })
    })
  })
}

/** Read a workspace file; under Claude Code a local-memory read also sees its per-project auto-memory folder. */
function readWorkspace(cwd, p) {
  const file = join(cwd, toClaude(p))
  const own = existsSync(file) ? readFileSync(file, 'utf8') : undefined
  if (condition !== 'claude-code' || !/\.local\.md$/.test(p)) return own
  const memory = join(claudeHome, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), 'memory')
  const notes = existsSync(memory) ? readdirSync(memory).map(f => readFileSync(join(memory, f), 'utf8')).join('\n') : ''
  return own === undefined && !notes ? undefined : `${own ?? ''}\n${notes}`
}

// The local model server refuses requests when the PC runs short of RAM; such a run measures the PC, not the harness.
const INFRA = /RAM low \(|engine (?:is )?(?:not ready|unavailable)|ECONNREFUSED 127\.0\.0\.1:8080/
const INFRA_RETRIES = 3

/** Wait (up to 30 min) until the PC has room, so the model server's RAM guard doesn't refuse the run. */
async function waitForRam(minGb = Number(process.env.UAT_MIN_FREE_GB ?? 7)) {
  const { freemem } = await import('node:os')
  for (let waited = 0; freemem() / 2 ** 30 < minGb && waited < 30 * 60_000; waited += 30_000) {
    if (waited % 300_000 === 0) console.log(`WAIT ${(freemem() / 2 ** 30).toFixed(1)} GB free, need ${minGb} GB`)
    await new Promise(r => setTimeout(r, 30_000))
  }
}

async function runCase(c, rep, worker) {
  const files = Object.fromEntries(Object.entries(c.files ?? {}).map(([k, v]) => [toClaude(k), typeof v === 'string' ? toClaude(v) : v]))
  let cwd, result, attempts = 0
  // Retry a run the model server refused, in a fresh workspace, after giving memory time to free up.
  for (;;) {
    attempts++
    await waitForRam()
    cwd = workspace(files, c.setup)
    // A case may carry its own timeoutMs (long complex tasks); --timeout is the default.
    result = await runHeadless(cwd, toClaude(c.prompt), worker, c.timeoutMs ?? timeoutMs)
    if (!INFRA.test(result.stdout + result.stderr) || attempts > INFRA_RETRIES) break
    console.log(`INFRA ${c.id}#${rep} model server refused the run (attempt ${attempts}); retrying in 90s`)
    await new Promise(r => setTimeout(r, 90_000))
  }
  const infra = INFRA.test(result.stdout + result.stderr)
  const summary = summarize(result.stdout)
  let verdict
  try {
    verdict = await c.verify({ cwd, final: fromClaude(summary.final), tools: summary.tools, git: (...a) => fromClaude(git(cwd, ...a)), read: p => readWorkspace(cwd, p) })
  } catch (error) {
    verdict = { pass: false, notes: [`verifier threw: ${error.message}`] }
  }
  const record = {
    id: c.id, behaviour: c.behaviour, condition, rep, exit: result.code, ms: result.ms, pass: verdict.pass, notes: verdict.notes ?? [], attempts, infra,
    toolCalls: summary.tools.length, tools: summary.tools, eventTypes: summary.types, usage: summary.usage,
    final: summary.final.slice(0, 600), stderrTail: result.stderr.slice(-400), cwd,
  }
  const runs = join(dirname(out), 'uat-runs', condition)
  mkdirSync(runs, { recursive: true })
  writeFileSync(join(runs, `${c.id}-${rep}.jsonl`), result.stdout)
  console.log(`${record.pass ? 'PASS' : infra ? 'INFRA' : 'FAIL'} ${c.id}#${rep} ${Math.round(record.ms / 1000)}s tools=${record.toolCalls} ${record.notes.join('; ')}`)
  return record
}

const selected = cases.filter(c => !only?.length || only.includes(c.id))
const queue = selected.flatMap(c => Array.from({ length: reps }, (_, rep) => [c, rep]))
const records = []
await Promise.all(Array.from({ length: jobs }, async (_, worker) => {
  while (queue.length) {
    const [c, rep] = queue.shift()
    records.push(await runCase(c, rep, worker))
  }
}))
records.sort((a, b) => a.id.localeCompare(b.id) || a.rep - b.rep)
const served = JSON.parse(execFileSync(process.execPath, ['-e', "fetch('http://127.0.0.1:8080/v1/models').then(r=>r.text()).then(t=>process.stdout.write(t)).catch(()=>process.stdout.write('{}'))"], { encoding: 'utf8' }))
const report = {
  started: new Date().toISOString(), node: process.version, platform: process.platform,
  revision: git(repo, 'rev-parse', 'HEAD').trim(), dirty: git(repo, 'status', '--porcelain').trim().length > 0,
  model: served.data?.[0]?.id, condition, repo, access, claudeModel: condition === 'claude-code' ? claudeModel : undefined, reps, jobs, records,
}
writeFileSync(out, JSON.stringify(report, null, 2) + '\n')
const pass = records.filter(r => r.pass).length
const lost = records.filter(r => r.infra && !r.pass).length
console.log(`\n${pass}/${records.length - lost} passed${lost ? ` (${lost} lost to the model server, excluded)` : ''} -> ${out}`)
