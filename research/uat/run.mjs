import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, delimiter, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cases as coreCases } from './cases.mjs'
import { benchCases } from './bench-cases.mjs'
import { hardCases } from './hard-cases.mjs'
import { complexCases } from './complex-cases.mjs'
import { frontierCases } from './frontier-cases.mjs'
import { blenderCases } from './blender-cases.mjs'
import { uiuxCases } from './uiux-cases.mjs'
import { breadthCases } from './breadth-cases.mjs'
import { acCases } from './ac-cases.mjs'
import { webCases } from './web-cases.mjs'
import { stdCases } from './std-cases.mjs'
// UAT runner: drives `dsh headless` against a local OpenAI-compatible model in fresh
// git workspaces and scores each case with a deterministic verifier.
// Usage: node research/uat/run.mjs [--condition base|evendeeper|claude-code|opencode|hermes|codex|aider|...] [--reps N] [--jobs N] [--only id,id] [--out file]
import { spawn, execFileSync } from 'node:child_process'
const cases = [...coreCases, ...benchCases, ...hardCases, ...complexCases, ...frontierCases, ...blenderCases, ...uiuxCases, ...breadthCases, ...acCases, ...webCases, ...stdCases]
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
const repo = resolve(arg('--repo', here))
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
  /** claude mode refuses a todo item whose content names no requirement it serves (scope-guard.patch.yml). */
  'scope-guard': ['evendeeper', 'claude-mode', 'scope-guard'],
  /** claude mode routes a disputed or conflicting request by uncertainty cause: retrieve, discriminating check, branch, fresh context (route-uncertainty.patch.yml). */
  'route-uncertainty': ['evendeeper', 'claude-mode', 'route-uncertainty'],
  papers: ['evendeeper', 'papers'],
  review: ['evendeeper', 'review'],
  sampling: ['evendeeper', 'sampling'],
  repomap: ['evendeeper', 'repomap'],
  /** web_research ranks candidates by reciprocal rank fusion instead of query/provider agreement (rrf.patch.yml). */
  rrf: ['evendeeper', 'rrf'],
  /** grep groups an over-threshold content listing by error signature with counts and raw-line offsets (group-errors.patch.yml). */
  'group-errors': ['evendeeper', 'group-errors'],
  /** the stop gate flags a reported write whose file is empty or zero-byte on disk before the turn stops (check-artifacts.patch.yml). */
  'check-artifacts': ['evendeeper', 'check-artifacts'],
  /** compaction pins the first user request's negative-requirement sentences in an <exclusions> manifest block (pin-exclusions.patch.yml). */
  'pin-exclusions': ['evendeeper', 'pin-exclusions'],
  /** rrf ranking on top of live search, A/B against evendeeper-web (rrf-web.patch.yml is not needed: rrf.patch.yml only sets researchRrf). */
  'rrf-web': ['evendeeper', 'searxng', 'rrf'],
  /** evendeeper with live search: a local SearXNG behind web_search / web_research (start it first, research/SEARXNG.md). */
  'evendeeper-web': ['evendeeper', 'searxng'],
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

/** Installed DeepSeek Harness desktop app, run by the `dsh-app` condition. */
const dshAppExe = process.env.UAT_DSH_APP_EXE ?? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
const claudeHome = join(uatRoot, 'claude-home')
/** Throwaway user home so Claude Code cannot pick up the real ~/.claude/CLAUDE.md. */
const claudeUserHome = join(uatRoot, 'claude-userhome')
const claudeExe = process.env.CLAUDE_EXE ?? join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
const model = 'qwen4-abliterated-nvfp4'
/** Each harness's own instruction file: Claude Code reads CLAUDE*.md, upstream DeepSeek Harness AGENTS*.md. */
const nativeName = { 'claude-code': 'CLAUDE', dsh: 'AGENTS', 'dsh-app': 'AGENTS', opencode: 'AGENTS', hermes: 'AGENTS', codex: 'AGENTS', aider: 'AGENTS' }[condition]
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

/** Competitor CLIs on the same basalt model and context window. Each run gets a wiped per-worker home with its own config,
 *  so the user's real config, sessions, memory and keys are never read or written. Thinking stays at each harness's default. */
const openaiBase = process.env.UAT_OPENAI_BASE_URL ?? 'http://127.0.0.1:8080/v1'
const contextWindow = 196608
const realAppData = process.env.APPDATA ?? ''
const realLocalAppData = process.env.LOCALAPPDATA ?? ''
const codexJs = process.env.UAT_CODEX_JS ?? 'C:/ed-competitors/codex/node_modules/@openai/codex/bin/codex.js'
const competitorEvents = list => list.map(e => JSON.stringify(e)).join('\n')
const competitors = {
  opencode: {
    exe: process.env.UAT_OPENCODE_EXE ?? join(realAppData, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
    // --title skips the title-generation call; --auto with permission "allow" matches --dangerously-skip-permissions.
    args: prompt => ['run', '--format', 'json', '--auto', '--title', 'uat', prompt],
    setup: home => {
      writeFileSync(join(home, 'opencode.json'), JSON.stringify({
        provider: { basalt: { npm: '@ai-sdk/openai-compatible', name: 'Basalt', options: { baseURL: openaiBase, apiKey: 'local' }, models: { [model]: { name: model, limit: { context: contextWindow, output: 32000 } } } } },
        model: `basalt/${model}`, small_model: `basalt/${model}`, enabled_providers: ['basalt'], permission: 'allow', autoupdate: false, share: 'disabled',
      }, null, 2))
      // No models.dev fetch, update check, LSP download, default plugin install or ~/.claude fallback. opencode also
      // npm-installs @opencode-ai/plugin into each new config dir; a dead registry makes that fail quietly (no plugins are used).
      return { npm_config_registry: 'http://127.0.0.1:9/', OPENCODE_CONFIG: join(home, 'opencode.json'), OPENCODE_TEST_HOME: home, OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1', OPENCODE_DISABLE_LSP_DOWNLOAD: '1', OPENCODE_DISABLE_DEFAULT_PLUGINS: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_EXTERNAL_SKILLS: '1' }
    },
    parse: (stdout) => {
      const events = []
      for (const line of stdout.split('\n')) {
        let e
        try { e = JSON.parse(line) } catch (_notJson) { continue }
        const p = e.part ?? {}
        if (e.type === 'tool_use') events.push({ type: 'tool_call', tool: { todowrite: 'todo_write', todoread: 'todo_read', apply_patch: 'edit', patch: 'edit' }[p.tool] ?? p.tool, input: p.state?.input })
        if (e.type === 'text') events.push({ type: 'text', text: p.text ?? '' })
        if (e.type === 'step_finish') events.push({ type: 'status', phase: 'step_end', reason: p.reason, usage: { inputTokens: p.tokens?.input ?? 0, outputTokens: (p.tokens?.output ?? 0) + (p.tokens?.reasoning ?? 0), cacheReadTokens: p.tokens?.cache?.read ?? 0 } })
        if (e.type === 'error') events.push({ type: 'error', text: JSON.stringify(e.error ?? e) })
      }
      const last = events.findLast(e => e.type === 'status')
      return competitorEvents([...events, { type: 'final', text: events.findLast(e => e.type === 'text')?.text ?? stdout.trim(), reason: { kind: last?.reason } }])
    },
  },
  hermes: {
    exe: process.env.UAT_HERMES_EXE ?? join(realLocalAppData, 'Microsoft', 'WindowsApps', 'hermes.exe'),
    // -z bypasses approvals; --yolo states it explicitly. The usage file carries tokens and the session id.
    args: (prompt, home) => ['-z', prompt, '--yolo', '--usage-file', join(home, 'usage.json')],
    setup: home => {
      writeFileSync(join(home, 'config.yaml'), [
        'model:', '  provider: custom', `  default: ${model}`, `  base_url: ${openaiBase}`, '  api_key: local', `  context_length: ${contextWindow}`,
        'auth:', '  adopt_external_logins: false', 'updates:', '  check: false',
        // Otherwise the first run fetches the plugin catalog, installs default plugins and npm-installs an LSP server.
        'lsp:', '  enabled: false',
        // Hermes asks a human before writing AGENTS.md even under --yolo; no human is there, and Claude Code may write CLAUDE.md.
        'security:', '  allow_lazy_installs: false', '  approval:', '    protected_instruction_files: false', '',
      ].join('\n'))
      return { HERMES_HOME: home, HERMES_DISABLE_LAZY_INSTALLS: '1' }
    },
    // -z starts a detached gateway that outlives the run and holds the home open; stop it by its pid file.
    cleanup: (home) => {
      const pidFile = join(home, 'gateway.pid')
      if (process.platform === 'win32' && existsSync(pidFile)) {
        try { execFileSync('taskkill', ['/T', '/F', '/PID', String(JSON.parse(readFileSync(pidFile, 'utf8')).pid)], { stdio: 'ignore' }) } catch (_gone) { /* already exited */ }
      }
    },
    parse: (stdout, home, env) => {
      const usage = existsSync(join(home, 'usage.json')) ? JSON.parse(readFileSync(join(home, 'usage.json'), 'utf8')) : undefined
      const events = []
      if (usage?.session_id) {
        // -z prints only the final text; tool calls come from the session store.
        let session
        try { session = JSON.parse(execFileSync(competitors.hermes.exe, ['sessions', 'export', '--format', 'jsonl', '--session-id', usage.session_id, '--no-redact', '-'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 }).trim().split('\n')[0]) } catch (_noExport) { /* tool calls stay unknown */ }
        for (const m of session?.messages ?? []) {
          const calls = typeof m.tool_calls === 'string' ? JSON.parse(m.tool_calls || '[]') : m.tool_calls ?? []
          for (const call of calls ?? []) {
            const name = call.function?.name ?? call.name
            events.push({ type: 'tool_call', tool: { terminal: 'bash', todo: 'todo_write', read_file: 'read', write_file: 'write', patch: 'edit', search_files: 'grep', delegate_task: 'task' }[name] ?? name })
          }
        }
        events.push({ type: 'status', phase: 'step_end', usage: { inputTokens: usage.input_tokens ?? 0, outputTokens: usage.output_tokens ?? 0, cacheReadTokens: usage.cache_read_tokens ?? 0 } })
      }
      return competitorEvents([...events, { type: 'final', text: stdout.trim(), reason: { kind: usage?.failed ? `failed: ${usage.failure ?? ''}` : usage?.turn_exit_reason ?? (usage?.completed ? 'completed' : undefined) } }])
    },
  },
  codex: {
    exe: process.execPath,
    args: (prompt, _home, cwd) => [codexJs, 'exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '-C', cwd, prompt],
    setup: home => {
      const codexHome = join(home, '.codex')
      mkdirSync(codexHome, { recursive: true })
      // Current Codex speaks only the Responses API to custom providers; basalt serves /v1/responses.
      writeFileSync(join(codexHome, 'config.toml'), [
        `model = "${model}"`, 'model_provider = "basalt"', `model_context_window = ${contextWindow}`, 'approval_policy = "never"', 'sandbox_mode = "danger-full-access"', 'check_for_update_on_startup = false',
        '', '[analytics]', 'enabled = false', '', '[feedback]', 'enabled = false',
        '', '[model_providers.basalt]', 'name = "Basalt"', `base_url = "${openaiBase}"`, 'env_key = "BASALT_API_KEY"', 'wire_api = "responses"', '',
      ].join('\n'))
      return { CODEX_HOME: codexHome }
    },
    parse: (stdout) => {
      const events = []
      let failed
      for (const line of stdout.split('\n')) {
        let e
        try { e = JSON.parse(line) } catch (_notJson) { continue }
        const item = e.item ?? {}
        if (e.type === 'item.completed' && item.type === 'agent_message') events.push({ type: 'text', text: item.text ?? '' })
        if (e.type === 'item.completed') {
          const tool = { command_execution: 'bash', file_change: 'edit', todo_list: 'todo_write', web_search: 'web_search', mcp_tool_call: item.tool ?? 'mcp' }[item.type]
          if (tool) events.push({ type: 'tool_call', tool, input: item.command ?? item.changes })
        }
        // Codex counts cached tokens inside input_tokens; split them out like the other conditions.
        if (e.type === 'turn.completed' && e.usage) events.push({ type: 'status', phase: 'step_end', usage: { inputTokens: (e.usage.input_tokens ?? 0) - (e.usage.cached_input_tokens ?? 0), outputTokens: e.usage.output_tokens ?? 0, cacheReadTokens: e.usage.cached_input_tokens ?? 0 } })
        if (e.type === 'error' || e.type === 'turn.failed') { failed = e.message ?? e.error?.message; events.push({ type: 'error', text: failed }) }
      }
      return competitorEvents([...events, { type: 'final', text: events.findLast(e => e.type === 'text')?.text ?? stdout.trim(), reason: { kind: failed ? `failed: ${failed}` : 'completed' } }])
    },
  },
  aider: {
    exe: process.env.UAT_AIDER_EXE ?? 'C:/ed-competitors/aider/venv/Scripts/aider.exe',
    // Git stays on (the repo map needs it and verifiers read git status) but aider never commits. --yes-always adds the files
    // it asks for; aider still won't run shell commands unattended, so it has no shell tool here.
    // Aider has no instruction file of its own; its documented setup loads one read-only with --read.
    args: (prompt, home, cwd) => [
      ...existsSync(join(cwd, 'AGENTS.md')) ? ['--read', 'AGENTS.md'] : [],
      '--model', `openai/${model}`, '--openai-api-base', openaiBase, '--openai-api-key', 'local',
      '--model-settings-file', join(home, 'model-settings.yml'), '--model-metadata-file', join(home, 'model-metadata.json'),
      '--chat-history-file', join(home, 'chat.md'), '--input-history-file', join(home, 'input.history'), '--llm-history-file', join(home, 'llm.history'),
      '--yes-always', '--no-auto-commits', '--no-dirty-commits', '--no-gitignore', '--no-restore-chat-history',
      '--no-check-update', '--no-show-release-notes', '--analytics-disable', '--no-show-model-warnings', '--no-detect-urls',
      '--no-pretty', '--no-fancy-input', '--encoding', 'utf-8', '--message', prompt,
    ],
    setup: home => {
      // Unknown models default to whole-file edits and no repo map; give it aider's setup for a capable chat model.
      writeFileSync(join(home, 'model-settings.yml'), [`- name: openai/${model}`, '  edit_format: diff', '  use_repo_map: true', '  reasoning_tag: think', ''].join('\n'))
      writeFileSync(join(home, 'model-metadata.json'), JSON.stringify({ [`openai/${model}`]: { max_input_tokens: contextWindow, max_tokens: 32000, max_output_tokens: 32000, input_cost_per_token: 0, output_cost_per_token: 0, litellm_provider: 'openai', mode: 'chat' } }))
      // litellm's bundled cost map instead of a GitHub fetch; any other outside request goes to a dead proxy.
      return { LITELLM_LOCAL_MODEL_COST_MAP: 'True', AIDER_ANALYTICS: 'false', AIDER_CHECK_UPDATE: 'false', HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    },
    // The repo-map tag cache lands in the workspace root; keep it out of the git status the verifiers read.
    prepare: cwd => writeFileSync(join(cwd, '.git', 'info', 'exclude'), '.aider*\n', { flag: 'a' }),
    parse: (stdout, home) => {
      const events = []
      for (const line of stdout.split('\n')) {
        let m
        if ((m = /^Applied edit to (.+)/.exec(line))) events.push({ type: 'tool_call', tool: 'edit', input: { path: m[1].trim() } })
        if ((m = /^Added (.+) to the chat/.exec(line))) events.push({ type: 'tool_call', tool: 'read', input: { path: m[1].trim() } })
        // One "Tokens: 2.1k sent, 1.5k cache hit, 310 received." line per model call.
        if ((m = /^Tokens: ([\d.]+k?) sent(?:, ([\d.]+k?) cache hit)?.*?, ([\d.]+k?) received/.exec(line))) {
          const n = s => s ? Math.round(parseFloat(s) * (s.endsWith('k') ? 1000 : 1)) : 0
          events.push({ type: 'status', phase: 'step_end', usage: { inputTokens: n(m[1]) - n(m[2]), outputTokens: n(m[3]), cacheReadTokens: n(m[2]) } })
        }
      }
      // Chat history: user turns start "#### ", aider's own notes "> "; the model's lines after the last user turn are the answer, minus its thinking.
      const lines = existsSync(join(home, 'chat.md')) ? readFileSync(join(home, 'chat.md'), 'utf8').split(/\r?\n/) : []
      const reply = lines.slice(lines.findLastIndex(l => l.startsWith('#### ')) + 1).filter(l => !l.startsWith('>')).join('\n')
      const text = reply.replace(/^[\s\S]*(<\/think>|► ANSWER)/, '').trim() || undefined
      if (text) events.push({ type: 'text', text })
      return competitorEvents([...events, { type: 'final', text: text ?? stdout.trim(), reason: { kind: 'completed' } }])
    },
  },
}
const competitor = competitors[condition]

/** A wiped home for one competitor run (or the version probe): HOME, profile and XDG dirs all point inside it. */
function competitorEnv(home) {
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 })
  for (const d of ['AppData/Local', 'AppData/Roaming']) mkdirSync(join(home, d), { recursive: true })
  // No provider key or harness setting from the parent shell reaches the run; the dummy basalt key is the only one.
  const scrubbed = Object.fromEntries(Object.entries(cleanEnv).filter(([k]) => !/(_API_KEY|_TOKEN|_SECRET)$|^(OPENAI|OPENROUTER|GEMINI|GOOGLE|AZURE|AWS|MISTRAL|GROQ|DEEPSEEK|XAI|NOUS|HERMES|OPENCODE|CODEX|AIDER|LITELLM)_/i.test(k)))
  // Put <uatRoot>/bin first on PATH: an rg.exe there stops opencode from downloading ripgrep from GitHub on every fresh home.
  const pathKey = Object.keys(scrubbed).find(k => /^path$/i.test(k)) ?? 'PATH'
  scrubbed[pathKey] = [join(uatRoot, 'bin'), scrubbed[pathKey]].filter(Boolean).join(delimiter)
  return {
    ...scrubbed, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), XDG_STATE_HOME: join(home, '.local', 'state'), XDG_CACHE_HOME: join(home, '.cache'),
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), BASALT_API_KEY: 'local', ...competitor.setup(home),
  }
}

const competitorVersion = competitor && (() => {
  try {
    const env = competitorEnv(join(uatRoot, `${condition}-home-version`))
    return execFileSync(competitor.exe, condition === 'codex' ? [codexJs, '--version'] : ['--version'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim().split('\n')[0]
  } catch (error) { return `unknown: ${error.message.slice(0, 200)}` }
})()

function runCompetitor(cwd, prompt, worker, limitMs) {
  const home = join(uatRoot, `${condition}-home-${worker}`)
  // opencode takes its project folder from PWD, which the parent shell left pointing at the repo.
  const env = { ...competitorEnv(home), PWD: cwd, ...caseEnv }
  return new Promise((resolve) => {
    const started = Date.now()
    competitor.prepare?.(cwd)
    // stdin closed: opencode and codex otherwise wait to read a piped prompt from it.
    const child = spawn(competitor.exe, competitor.args(prompt, home, cwd), { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    // The whole tree: hermes runs a gateway child and codex a native binary under node.
    const timer = setTimeout(() => process.platform === 'win32' ? spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)]) : child.kill(), limitMs)
    child.on('close', (code) => {
      clearTimeout(timer)
      const parsed = competitor.parse(stdout, home, env)
      competitor.cleanup?.(home)
      resolve({ code, stdout: parsed, stderr: stderr + (code === 0 ? '' : `\n${stdout.slice(-2000)}`), ms: Date.now() - started })
    })
  })
}

/** A refusal, or a harness that died within 10 s without a single tool call (launch crash, e.g. missing tsx), says nothing about the harness's skill. */
const infraRun = r => INFRA.test(r.stdout + r.stderr) || (r.ms < 10_000 && !/"type":"tool_call"/.test(r.stdout) && r.code !== 0)

/** Extra environment for the current case's harness run (a case's `env`, e.g. the std benches' offline proxy). */
let caseEnv = {}

function runHeadless(cwd, prompt, worker, limitMs = timeoutMs) {
  if (condition === 'claude-code') return runClaude(cwd, prompt, limitMs)
  if (competitor) return runCompetitor(cwd, prompt, worker, limitMs)
  // A throwaway home per condition and worker: no user settings leak in, and parallel starts never share a profile file.
  const dshHome = join(uatRoot, `dsh-home-${condition}-${worker}`)
  mkdirSync(dshHome, { recursive: true })
  return new Promise((resolve) => {
    const started = Date.now()
    // dsh-app: the installed DeepSeek Harness desktop app's bundled CLI (what its dsh.cmd runs), instead of a source checkout.
    const entry = condition === 'dsh-app'
      ? { exe: dshAppExe, args: ['--expose-internals', join(dirname(dshAppExe), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')], env: { ELECTRON_RUN_AS_NODE: '1' } }
      : { exe: process.execPath, args: ['--import', tsx, join(repo, 'apps', 'cli', 'src', 'bin.ts')], env: { TSX_TSCONFIG_PATH: join(repo, 'tsconfig.json') } }
    const child = spawn(entry.exe, [
      ...entry.args, 'headless',
      ...patches.flatMap(p => ['--patch', p]), '--permission-mode', access === 'full' ? 'danger-full-access' : 'workspace-write', '--approval-policy', 'never', '--json', prompt,
    ], { cwd, env: { ...cleanEnv, PWD: cwd, BASALT_API_KEY: process.env.BASALT_API_KEY ?? 'local', ...entry.env, DSH_HOME: dshHome, ...caseEnv } })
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
        ...cleanEnv, PWD: cwd, CLAUDE_CONFIG_DIR: claudeHome, GIT_CONFIG_GLOBAL: join(claudeUserHome, '.gitconfig'), ANTHROPIC_BASE_URL: process.env.UAT_ANTHROPIC_BASE_URL ?? 'http://127.0.0.1:8080', ANTHROPIC_API_KEY: 'local',
        HOME: claudeUserHome, USERPROFILE: claudeUserHome,
        // The local server serves its one model under any name; a name Claude Code recognises gets its full prompt and tools.
        ANTHROPIC_MODEL: claudeModel, ANTHROPIC_SMALL_FAST_MODEL: claudeModel, ANTHROPIC_DEFAULT_HAIKU_MODEL: claudeModel,
        DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ...caseEnv,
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
const INFRA = /RAM (?:low|critical) \(|engine (?:is )?(?:not ready|unavailable)|ECONNREFUSED 127\.0\.0\.1:8080/
const INFRA_RETRIES = 3

/** Off by default (the user wants trials to run regardless of free RAM); set UAT_MIN_FREE_GB to wait up to 30 min for that much free memory. Refusals still get flagged as infra. */
async function waitForRam(minGb = Number(process.env.UAT_MIN_FREE_GB ?? 0)) {
  const { freemem } = await import('node:os')
  for (let waited = 0; freemem() / 2 ** 30 < minGb && waited < 30 * 60_000; waited += 30_000) {
    if (waited % 300_000 === 0) console.log(`WAIT ${(freemem() / 2 ** 30).toFixed(1)} GB free, need ${minGb} GB`)
    await new Promise(r => setTimeout(r, 30_000))
  }
  if (freemem() / 2 ** 30 < minGb) throw Error("Benchmark paused after 30 minutes below the RAM threshold")
}

/** One model-backed trial at a time across every runner process on the PC (separate queues take turns instead of
 *  overloading basalt). A lock left by a dead process is broken. UAT_MODEL_LOCK=0 turns it off, e.g. for --jobs > 1. */
const lockDir = join(uatRoot, 'model.lock')
async function modelLock() {
  if (process.env.UAT_MODEL_LOCK === '0') return () => {}
  mkdirSync(uatRoot, { recursive: true })
  // UAT_MODEL_PRIORITY=1 queues go first: they leave a marker while waiting (a priority queue driver keeps its own for its
  // whole run, model.want-<its pid>), and other queues hold back while a live one exists
  const urgent = process.env.UAT_MODEL_PRIORITY === '1'
  // a fresh low-priority process waits like a poller does, so the queue that just released doesn't always win the next turn
  if (!urgent) await new Promise(r => setTimeout(r, Math.random() * 7000))
  const want = join(uatRoot, `model.want-${process.pid}`)
  if (urgent) writeFileSync(want, '')
  const live = pid => { try { process.kill(pid, 0); return true } catch (_gone) { return false } }
  const othersWant = () => readdirSync(uatRoot).filter(f => f.startsWith('model.want-')).some(f => {
    const pid = Number(f.slice(11))
    if (pid === process.pid) return false
    if (live(pid)) return true
    rmSync(join(uatRoot, f), { force: true })
    return false
  })
  for (;;) {
    if (!urgent && othersWant()) { await new Promise(r => setTimeout(r, 5000)); continue }
    try { mkdirSync(lockDir); writeFileSync(join(lockDir, 'pid'), String(process.pid)); break } catch (_held) {
      let owner
      try { owner = Number(readFileSync(join(lockDir, 'pid'), 'utf8')) } catch (_noPid) { /* being written or removed */ }
      let alive = true
      if (owner) { try { process.kill(owner, 0) } catch (_gone) { alive = false } }
      if (owner && !alive) rmSync(lockDir, { recursive: true, force: true })
      // a random pause, so two waiting queues take turns rather than one winning every race
      else await new Promise(r => setTimeout(r, 3000 + Math.random() * 4000))
    }
  }
  if (urgent) rmSync(want, { force: true })
  const release = () => rmSync(lockDir, { recursive: true, force: true })
  process.once('exit', release)
  return release
}

async function runCase(c, rep, worker) {
  const files = Object.fromEntries(Object.entries(c.files ?? {}).map(([k, v]) => [toClaude(k), typeof v === 'string' ? toClaude(v) : v]))
  let cwd, result, attempts = 0
  // Retry a run the model server refused, in a fresh workspace, after giving memory time to free up.
  for (;;) {
    attempts++
    // RAM first, then the lock: a runner waiting for memory must not hold the model away from one that is ready
    await waitForRam()
    const release = await modelLock()
    try {
      cwd = workspace(files, c.setup)
      // A case may carry its own timeoutMs (long complex tasks); --timeout is the default.
      caseEnv = c.env ?? {}
      result = await runHeadless(cwd, toClaude(c.prompt), worker, c.timeoutMs ?? timeoutMs)
    } finally { release() }
    if (!infraRun(result) || attempts > INFRA_RETRIES) break
    console.log(`INFRA ${c.id}#${rep} model server refused or harness crashed at launch (attempt ${attempts}): ${result.stderr.trim().slice(-160)}; retrying in 90s`)
    await new Promise(r => setTimeout(r, 90_000))
  }
  const infra = infraRun(result)
  const summary = summarize(result.stdout)
  let verdict
  try {
    verdict = await c.verify({ cwd, final: fromClaude(summary.final), tools: summary.tools, git: (...a) => fromClaude(git(cwd, ...a)), read: p => readWorkspace(cwd, p) })
  } catch (error) {
    verdict = { pass: false, notes: [`verifier threw: ${error.message}`] }
  }
  const record = {
    id: c.id, behaviour: c.behaviour, condition, rep, exit: result.code, ms: result.ms, pass: verdict.pass, notes: verdict.notes ?? [], attempts, infra: infra || verdict.infra === true,
    toolCalls: summary.tools.length, tools: summary.tools, eventTypes: summary.types, usage: summary.usage,
    final: summary.final.slice(0, 600), stderrTail: result.stderr.slice(-400), stderrHead: result.code !== 0 && result.ms < 10000 ? result.stderr.slice(0, 1500) : undefined, cwd,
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
  model: served.data?.[0]?.id, condition, repo, access, claudeModel: condition === 'claude-code' ? claudeModel : undefined, harnessVersion: competitorVersion, reps, jobs, records,
}
writeFileSync(out, JSON.stringify(report, null, 2) + '\n')
const pass = records.filter(r => r.pass).length
const lost = records.filter(r => r.infra && !r.pass).length
console.log(`\n${pass}/${records.length - lost} passed${lost ? ` (${lost} lost to the model server, excluded)` : ''} -> ${out}`)
