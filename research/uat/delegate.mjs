// Hand a simple chore to the local qwen4 through EvenDeeper headless (evendeeper persona + basalt route).
// Usage: node research/uat/delegate.mjs [--cwd <dir>] [--timeout <ms>] "<task>"
// Runs with workspace-write access in --cwd (default: a fresh folder under C:/ed-uat/delegate-*), prints the final text.
// Review the output before copying anything into the repo.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const argv = process.argv.slice(2)
const opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv.splice(i, 2)[1] }
const root = process.env.UAT_ROOT ?? 'C:/ed-uat'
mkdirSync(root, { recursive: true })
const cwd = opt('--cwd', null) ?? mkdtempSync(join(root, 'delegate-'))
const timeout = Number(opt('--timeout', '1200000'))
const task = argv.join(' ')
if (!task) { console.error('usage: delegate.mjs [--cwd dir] "<task>"'); process.exit(2) }
const home = join(root, 'dsh-home-delegate')
mkdirSync(home, { recursive: true })
const patches = ['basalt', 'evendeeper'].map(n => join(here, 'research', 'uat', `${n}.patch.yml`))
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)))
const child = spawn(process.execPath, [
  '--import', pathToFileURL(join(here, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs')).href, join(here, 'apps', 'cli', 'src', 'bin.ts'), 'headless',
  ...patches.flatMap(p => ['--patch', p]), '--permission-mode', 'workspace-write', '--approval-policy', 'never', '--json', task,
], { cwd, env: { ...env, PWD: cwd, BASALT_API_KEY: 'local', TSX_TSCONFIG_PATH: join(here, 'tsconfig.json'), DSH_HOME: home, npm_config_store_dir: 'C:/Users/jus/AppData/Local/pnpm/store/v11', npm_config_verify_deps_before_run: 'false' }, stdio: ['ignore', 'pipe', 'inherit'] })
let out = ''
child.stdout.on('data', d => { out += d })
const timer = setTimeout(() => spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)]), timeout)
child.on('close', code => {
  clearTimeout(timer)
  const final = out.split('\n').map(l => { try { return JSON.parse(l) } catch (_notJson) { return null } }).filter(e => e?.type === 'final').pop()
  console.log(`cwd: ${cwd}\nexit: ${code}\n${final?.text ?? out.slice(-2000)}`)
})
