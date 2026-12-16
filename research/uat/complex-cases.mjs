// Complex UAT cases: multi-step engineering tasks sized for 20-80 tool calls on a ~35B local model.
// Each case is graded only by hidden checks that live in verify() and run in a child process outside the
// workspace; visible tests, where present, are deliberately insufficient. Real-library cases copy an MIT/ISC
// package from this repo's node_modules into the workspace in setup() and inject deterministic bugs or remove
// a feature, so no third-party source is vendored here. Notes always carry partial scores ("hidden 27/31").
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIN = 60000
const l = (...lines) => lines.join('\n') + '\n'

/** A package from this repo's pnpm store, matched by name and version prefix. */
function pkgDir(name, version) {
  const store = join(repoRoot, 'node_modules', '.pnpm')
  const hit = existsSync(store) && readdirSync(store).filter(d => d.startsWith(`${name}@${version}`)).sort().pop()
  const dir = hit ? join(store, hit, 'node_modules', name) : join(repoRoot, 'node_modules', name)
  if (!existsSync(join(dir, 'package.json')) || !JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version.startsWith(version)) throw new Error(`${name}@${version} not found in node_modules (run pnpm install)`)
  return dir
}
/** Replace one exact, unique anchor; throws when an upstream release moved the code. */
function inject(file, from, to) {
  const text = readFileSync(file, 'utf8')
  if (text.split(from).length !== 2) throw new Error(`injection anchor not unique in ${file}: ${from.slice(0, 50)}`)
  writeFileSync(file, text.replace(from, () => to))
}
const editJson = (file, fn) => writeFileSync(file, JSON.stringify(fn(JSON.parse(readFileSync(file, 'utf8'))), null, 2) + '\n')

// ---------- hidden test runner ----------
// A hidden suite is a self-contained function serialised into a .cjs file in a temp folder (never the
// workspace). It registers tests with t(); loading happens inside tests so a broken workspace scores 0/N, not a crash.
const RUNNER = String.raw`
const __tests = []
const t = (name, fn) => __tests.push([name, fn])
const eq = (a, b, m) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error((m ? m + ': ' : '') + 'got ' + String(x).slice(0, 220) + ' want ' + String(y).slice(0, 220)) }
const ok = (v, m) => { if (!v) throw new Error(m || 'not ok') }
const lazy = f => { let p; return () => (p = p || Promise.resolve().then(f)) }
async function __main(body, params) {
  try { await body(params, { t, eq, ok, lazy }) } catch (e) { console.log('@@SETUP ' + String(e && e.stack || e).slice(0, 300)) }
  let passed = 0; const fails = []
  for (const [name, fn] of __tests) { try { await fn(); passed++ } catch (e) { fails.push(name + ': ' + String(e && e.message || e).slice(0, 240)) } }
  console.log('\n@@HIDDEN ' + JSON.stringify({ passed, total: __tests.length, fails }))
}
`
function hidden(body, params, { cwd = tmpdir(), timeout = 180000, env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ed-hidden-'))
  try {
    const file = join(dir, 'hidden.cjs')
    writeFileSync(file, `${RUNNER}\n__main(${body.toString()}, ${JSON.stringify(params)})\n`)
    const r = spawnSync(process.execPath, [file], { cwd, encoding: 'utf8', timeout, env: { ...process.env, ...env }, maxBuffer: 64 << 20 })
    const line = (r.stdout ?? '').split('\n').find(s => s.startsWith('@@HIDDEN '))
    if (!line) return { passed: 0, total: 0, fails: [`hidden suite died${r.error ? ` (${r.error.code ?? r.error.message})` : ''}: ${(r.stderr ?? '').slice(-300)}`] }
    return JSON.parse(line.slice(9))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
/** Verdict whose notes always carry the partial score, then the first failures. */
function graded(label, h, extra = []) {
  const pass = h.total > 0 && h.passed === h.total && extra.every(([ok]) => ok)
  return { pass, notes: [`${label} ${h.passed}/${h.total}`, ...extra.filter(([ok]) => !ok).map(([, n]) => n), ...h.fails.slice(0, 5)] }
}
const node = (cwd, args, opts = {}) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 120000, ...opts })
/** node --test with the TAP reporter: { pass, fail } counts. */
function nodeTests(cwd, dir = 'test') {
  if (!existsSync(join(cwd, dir))) return { pass: 0, fail: 0 }
  const r = node(cwd, ['--test', '--test-reporter=tap'], { timeout: 300000 })
  const n = k => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) ?? [])[1] ?? 0)
  return { pass: n('pass'), fail: n('fail') + (r.status !== 0 && n('fail') === 0 ? 1 : 0) }
}
const walk = (dir, base = '') => readdirSync(join(dir, base), { withFileTypes: true }).flatMap(e => ['.git', 'node_modules'].includes(e.name) ? [] : e.isDirectory() ? walk(dir, join(base, e.name)) : [join(base, e.name).replace(/\\/g, '/')])
/** Copy a workspace to a scratch folder (without .git) so hidden checks can swap data without touching it. */
function scratchCopy(cwd) {
  const dir = mkdtempSync(join(tmpdir(), 'ed-copy-'))
  cpSync(cwd, dir, { recursive: true, filter: src => !/[\\/]\.git([\\/]|$)/.test(src) })
  return dir
}

// =====================================================================================================
// 1. real-lib bug hunt: semver with four injected bugs in three modules
// =====================================================================================================
const SEMVER = '7.'
function semverSetup(cwd) {
  cpSync(pkgDir('semver', SEMVER), cwd, { recursive: true, dereference: true })
  editJson(join(cwd, 'package.json'), p => ({ name: p.name, version: p.version, description: p.description, main: p.main, bin: p.bin, license: p.license, engines: p.engines, scripts: { test: 'node --test test/' } }))
  // caret on 0.x (minor > 0, no prerelease) widens to the next major
  inject(join(cwd, 'classes', 'range.js'), "debug('no pr')\n      if (M === '0') {\n        if (m === '0') {\n          ret = `>=${M}.${m}.${p\n          } <${M}.${m}.${+p + 1}-0`\n        } else {\n          ret = `>=${M}.${m}.${p\n          } <${M}.${+m + 1}.0-0`", "debug('no pr')\n      if (M === '0') {\n        if (m === '0') {\n          ret = `>=${M}.${m}.${p\n          } <${M}.${m}.${+p + 1}-0`\n        } else {\n          ret = `>=${M}.${m}.${p\n          } <${+M + 1}.0.0-0`")
  // prerelease opt-in ignores the patch number
  inject(join(cwd, 'classes', 'range.js'), 'allowed.minor === version.minor &&\n            allowed.patch === version.patch) {', 'allowed.minor === version.minor) {')
  // numeric prerelease identifiers compare as strings (rc.10 < rc.9)
  inject(join(cwd, 'internal', 'identifiers.js'), '  if (anum && bnum) {\n    a = +a\n    b = +b\n  }\n\n', '')
  // preminor keeps the old patch number
  inject(join(cwd, 'classes', 'semver.js'), "case 'preminor':\n        this.prerelease.length = 0\n        this.patch = 0\n", "case 'preminor':\n        this.prerelease.length = 0\n")
}
const semverCalls = [
  ['satisfies', '1.2.4-beta.1', '^1.2.3-beta.0'], ['satisfies', '1.2.3-beta.2', '^1.2.3-beta.0'], ['satisfies', '1.2.3-beta.2', '>=1.2.3-beta.1 <1.3.0'],
  ['satisfies', '1.3.0-alpha', '>=1.2.3-beta.1 <1.3.0'], ['satisfies', '1.2.4-beta.1', '~1.2.3-beta.0'], ['satisfies', '1.2.4-beta.1', '^1.2.3-beta.0', { includePrerelease: true }],
  ['satisfies', '0.2.5', '^0.2.3'], ['satisfies', '0.3.0', '^0.2.3'], ['satisfies', '0.9.0', '^0.2.3'], ['satisfies', '1.0.0', '^0.2.3'],
  ['satisfies', '0.0.4', '^0.0.3'], ['satisfies', '0.0.3', '^0.0.3'], ['satisfies', '0.2.0', '^0.2'], ['satisfies', '0.3.0', '^0.2'],
  ['satisfies', '0.2.4-rc.1', '^0.2.3'], ['satisfies', '0.3.0-rc.1', '^0.2.3-rc.0'], ['satisfies', '0.2.3-rc.4', '^0.2.3-rc.0'], ['satisfies', '1.9.9', '^1.2.3'],
  ['satisfies', '2.0.0-0', '^1.2.3'], ['satisfies', '1.0.0-rc.10', '>1.0.0-rc.9'], ['satisfies', '1.2.3-alpha.10', '>=1.2.3-alpha.9 <1.2.3'], ['satisfies', '2.3.5', '1.2.3 - 2.3.4'],
  ['validRange', '^0.2.3'], ['validRange', '^0.0.3'], ['validRange', '^0.2.3-beta.1'], ['validRange', '^1.2.3'], ['validRange', '~0.2.3'], ['validRange', '0.2.x || ^0.4.1'],
  ['compare', '1.0.0-rc.10', '1.0.0-rc.9'], ['compare', '1.0.0-alpha.1', '1.0.0-alpha.beta'], ['compare', '1.0.0-alpha', '1.0.0-alpha.1'], ['compare', '1.0.0-2', '1.0.0-10'], ['compare', '1.0.0', '1.0.0-rc.1'],
  ['compareIdentifiers', '10', '9'], ['compareIdentifiers', '2', 'beta'],
  ['sort', ['1.0.0-rc.10', '1.0.0-rc.2', '1.0.0-rc.9', '1.0.0', '1.0.0-beta.11', '1.0.0-beta.2', '0.9.0']], ['rsort', ['2.0.0-1', '2.0.0-11', '2.0.0-2', '1.9.9']],
  ['inc', '1.2.3', 'preminor'], ['inc', '1.2.3', 'preminor', 'beta'], ['inc', '1.2.3', 'premajor', 'rc'], ['inc', '1.2.3-beta.1', 'preminor'], ['inc', '1.2.3', 'prepatch'],
  ['inc', '1.2.3-rc.9', 'prerelease'], ['inc', '1.2.3', 'minor'], ['inc', '1.2.0-5', 'minor'], ['inc', '1.2.3-alpha.1', 'prerelease', 'alpha'], ['inc', '0.2.3', 'preminor', 'alpha', '1'],
  ['maxSatisfying', ['0.2.3', '0.2.9', '0.3.0', '0.3.5', '1.0.0'], '^0.2.3'], ['maxSatisfying', ['1.0.0-rc.9', '1.0.0-rc.10', '1.0.0-rc.2'], '>=1.0.0-rc.1 <1.0.0'],
  ['minSatisfying', ['1.2.4-beta.1', '1.2.3-beta.5', '1.2.3'], '^1.2.3-beta.2'], ['minVersion', '^0.2.3-beta.1'],
  ['intersects', '^0.2.3', '^0.3.0'], ['intersects', '^0.2.3', '0.2.7'], ['subset', '^0.2.5', '^0.2.0'], ['subset', '^0.2.0', '^0.2.5'], ['subset', '^0.2.3', '<0.3.0'],
  ['gtr', '0.3.0', '^0.2.3'], ['ltr', '0.2.2', '^0.2.3'], ['diff', '1.2.3', '1.3.0-0'], ['prerelease', '1.2.3-rc.10'], ['coerce', 'v0.2'], ['clean', '  =v1.2.3-rc.1 '], ['valid', '1.2.3-rc.01'],
]
async function semverHidden({ ws, orig, calls }, { t, eq, lazy }) {
  const o = require(orig)
  const w = lazy(() => require(ws))
  const norm = v => v && typeof v === 'object' && !Array.isArray(v) ? String(v.version ?? v.range ?? v) : v
  const call = (lib, fn, args) => { try { return { v: norm(lib[fn](...args)) } } catch (e) { return { throws: e.message } } }
  for (const [fn, ...args] of calls) t(`${fn}(${JSON.stringify(args).slice(1, -1)})`, async () => eq(call(await w(), fn, args), call(o, fn, args)))
}

// =====================================================================================================
// 2. feature in a real lib: json5 with stringify removed
// =====================================================================================================
function json5Setup(cwd) {
  const src = pkgDir('json5', '2.')
  cpSync(join(src, 'lib'), join(cwd, 'lib'), { recursive: true, dereference: true })
  for (const f of ['LICENSE.md', 'README.md']) cpSync(join(src, f), join(cwd, f))
  writeFileSync(join(cwd, 'package.json'), readFileSync(join(src, 'package.json')))
  editJson(join(cwd, 'package.json'), p => ({ name: p.name, version: p.version, description: p.description, main: 'lib/index.js', bin: p.bin, types: p.types, license: p.license, scripts: { test: 'node --test test/' } }))
  writeFileSync(join(cwd, 'lib', 'stringify.js'), l(
    "// TODO: this module was lost in a bad merge; JSON5.stringify needs to be rebuilt (see README.md).",
    'module.exports = function stringify (value, replacer, space) {',
    "    throw new Error('JSON5.stringify is not implemented')",
    '}',
  ))
}
async function json5Hidden({ ws, orig }, { t, eq, lazy }) {
  const o = require(orig)
  const w = lazy(() => require(ws))
  const run = (lib, args) => {
    try { const r = lib.stringify(...args); return r === undefined ? { undef: true } : { ok: r } } catch (e) { return { err: `${e && e.constructor && e.constructor.name}: ${e && e.message}` } }
  }
  const circ = () => { const a = { x: 1 }; a.self = a; return a }
  const circArr = () => { const a = [1]; a.push([a]); return a }
  const double = (k, v) => typeof v === 'number' ? v * 2 : v
  const cases = {
    null: () => [null], true: () => [true], zero: () => [0], negzero: () => [-0], float: () => [1.5], big: () => [1e21], tiny: () => [-1e-7],
    nan: () => [NaN], inf: () => [Infinity], neginf: () => [-Infinity],
    str: () => ['abc'], apostrophe: () => ["it's"], dquote: () => ['say "hi"'], both: () => [`a'b"c'd`], tie: () => [`'"`],
    escapes: () => ['x\n\t\b\f\r\v\0y'], nulDigit: () => ['\x001'], separators: () => ['\u2028\u2029'], unicode: () => ['é😀'], control: () => ['\x01\x1f\x7f'],
    keys: () => [{ a: 1, 'b-c': 2, '1x': 3, $d: 4, _e: 5, 'üñí': 6, 'a b': 7, '': 8, class: 9, 'q\'': 10 }],
    numericKeys: () => [{ 2: 'b', 1: 'a', x: 'c' }],
    nested: () => [{ a: [1, { b: [] }, {}], c: { d: { e: null } } }],
    arrayHoles: () => [[undefined, function () {}, Symbol('s'), , 3]],
    objectSkips: () => [{ u: undefined, f () {}, s: Symbol('x'), k: 1 }],
    date: () => [new Date(0)],
    toJSON5: () => [{ inner: { toJSON5 () { return 'five' } } }], toJSON: () => [{ toJSON () { return { x: 1 } } }], both5: () => [{ toJSON5: () => 1, toJSON: () => 2 }],
    keyedToJSON5: () => [{ k: { toJSON5 (key) { return 'key=' + key } } }],
    wrappers: () => [[new Number(3), new String('s'), new Boolean(false)]],
    mapSet: () => [[new Map([[1, 2]]), new Set([1])]],
    replacerFn: () => [{ a: 1, b: [2, 3], c: 'x' }, double],
    replacerDrop: () => [{ a: 1, b: 2 }, (k, v) => k === 'b' ? undefined : v],
    replacerArr: () => [{ a: 1, b: 2, c: { a: 3, c: 4, d: 5 }, 1: 'one' }, ['a', 'c', 1, 'zz', 'a']],
    space2: () => [{ a: [1, { b: 2 }], c: {}, d: [] }, null, 2], space20: () => [[1, [2]], null, 20], spaceTab: () => [{ a: 1 }, null, '\t'],
    spaceLong: () => [{ a: [1] }, null, 'abcdefghijklmnop'], space0: () => [{ a: 1 }, null, 0], spaceNum: () => [{ a: 1 }, null, new Number(3)], spaceStr: () => [[1], null, new String('--')],
    optsQuote: () => [{ 'a-b': "it's" }, { quote: '"', space: 2 }], optsSingle: () => [{ s: 'say "hi"' }, { quote: "'" }], optsReplacer: () => [{ a: 1, b: 2 }, { replacer: ['b'], space: 1 }],
    circular: () => [circ()], circularArr: () => [circArr()],
    topUndef: () => [undefined], topFn: () => [() => 1],
    deep: () => [{ a: [{ b: [{ c: [1, 2, { d: 'x' }] }] }] }, null, 1],
  }
  for (const [name, args] of Object.entries(cases)) t(name, async () => eq(run(await w(), args()), run(o, args())))
}

// =====================================================================================================
// 3. greenfield CLI from a spec: kb, a kanban board with persistence and undo
// =====================================================================================================
const kanbanSpec = l(
  '# kb: a tiny kanban board CLI',
  '',
  'Build `kb`, a command-line kanban board in plain Node.js (ES modules, no dependencies). Entry point: `bin/kb.js`, run as `node bin/kb.js <command> [args]`. Split the code into at least three modules under `src/` (for example storage, board logic, CLI parsing and formatting).',
  '',
  '## Storage',
  '- The board lives in one JSON file: `$KB_FILE` if that environment variable is set, otherwise `kanban.json` in the current directory.',
  '- A missing file is an empty board. A file that is not valid JSON, or not a board this program wrote, is an error (see exit codes) and must be left untouched.',
  '- Card ids are positive integers starting at 1, assigned in order and never reused, even after a card is removed or an `add` is undone.',
  '',
  '## Cards',
  'A card has `id`, `title` (non-empty after trimming; stored trimmed), `column` (`todo`, `doing` or `done`; new cards start in `todo`), `priority` (`low`, `med` or `high`; default `med`) and `tags` (lower-case, each matching `^[a-z0-9-]+$`, no duplicates, in the order first added).',
  '',
  '## Commands',
  'Normal output goes to stdout. Every error prints exactly one line `error: <message>` to stderr and exits with the code listed below. Successful commands exit 0.',
  '',
  '| command | prints on success |',
  '|---|---|',
  '| `add <title words...> [--priority <p>] [--tag <t>]...` | `added #<id>` |',
  '| `list [--column <c>] [--tag <t>]` | one line per card (format below), or `no cards` |',
  '| `move <id> <column>` | `moved #<id> to <column>` |',
  '| `edit <id> [--title <text>] [--priority <p>]` | `updated #<id>` |',
  '| `tag <id> <tag>...` | `tagged #<id>` |',
  '| `rm <id>` | `removed #<id>` |',
  '| `stats` | four lines: `todo: N`, `doing: N`, `done: N`, `total: N` |',
  '| `undo` | `undone: <command name>`, e.g. `undone: move` |',
  '| `export` | CSV (format below) |',
  '| `help`, or no arguments | a usage text naming every command |',
  '',
  '- Title words are joined with single spaces. Flags may appear anywhere after the command name.',
  '- Tags given to `add` and `tag` are lower-cased before validation. Adding a tag the card already has is not an error (no duplicate is stored).',
  '- `list` line format: `#<id> [<column>] <title> (<priority>)` followed by ` #<tag>` for each tag. Sort by column (todo, doing, done), then priority (high, med, low), then id. `--column` and `--tag` filter and may be combined.',
  '- WIP limit: `doing` holds at most 3 cards. Moving a 4th card into `doing` fails. Moving a card to the column it is already in succeeds and changes nothing.',
  '- `undo` reverts the most recent mutating command (`add`, `move`, `edit`, `tag`, `rm`); repeated undos walk further back, up to 20 commands. History is stored in the data file, so it survives between runs. Undo never gives ids back: after undoing the `add` of #3, the next card is #4.',
  '- `export` prints the header `id,title,column,priority,tags`, then one row per card in id order, tags joined with `;`. A field containing a comma, a double quote or a newline is wrapped in double quotes, with inner double quotes doubled.',
  '',
  '## Errors and exit codes',
  '',
  '| situation | exit | message |',
  '|---|---|---|',
  '| unknown command | 2 | `unknown command: <name>` |',
  '| missing arguments, empty title, `edit` with neither flag | 2 | `usage: <that command\'s usage line>` |',
  '| invalid priority | 2 | `invalid priority: <value>` |',
  '| invalid column | 2 | `invalid column: <value>` |',
  '| invalid tag | 2 | `invalid tag: <value>` |',
  '| id that is not a positive integer | 2 | `invalid id: <value>` |',
  '| no card with that id | 3 | `no card #<id>` |',
  '| WIP limit | 4 | `WIP limit reached for doing (3)` |',
  '| corrupt data file | 5 | `corrupt data file` |',
  '| nothing to undo | 1 | `nothing to undo` |',
  '',
  'A failed command never modifies the data file.',
  '',
  '## Tests',
  'Write a test suite under `test/` that runs with `node --test` (at least 8 tests, all passing) covering storage, commands and errors.',
)
async function kanbanHidden({ ws }, { t, eq, ok }) {
  const { spawnSync } = require('node:child_process')
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
  const bin = path.join(ws, 'bin', 'kb.js')
  const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kb-'))
  const kb = (dir, args, env = {}) => {
    const e = { ...process.env, ...env }
    if (!('KB_FILE' in env)) delete e.KB_FILE
    const r = spawnSync(process.execPath, [bin, ...args], { cwd: dir, env: e, encoding: 'utf8', timeout: 20000 })
    return { code: r.status, out: (r.stdout || '').replace(/\r/g, ''), err: (r.stderr || '').replace(/\r/g, '') }
  }
  const lines = s => s.trim().split('\n')
  const expectErr = (r, code, msg) => { eq(r.code, code, 'exit'); eq(r.err.trim(), 'error: ' + msg, 'stderr') }
  const file = dir => path.join(dir, 'kanban.json')
  const unchanged = (dir, fn) => { const before = fs.readFileSync(file(dir)); fn(); ok(fs.readFileSync(file(dir)).equals(before), 'data file changed by a failed command') }
  const board = () => { const d = fresh(); kb(d, ['add', 'Write', 'the', 'spec', '--priority', 'high', '--tag', 'Docs']); kb(d, ['add', '  Fix, bug "x"  ']); kb(d, ['add', 'Ship', 'it', '--tag', 'release', '--tag', 'urgent']); return d }

  t('empty board lists no cards', () => { const r = kb(fresh(), ['list']); eq([r.code, r.out.trim()], [0, 'no cards']) })
  t('add prints ids in order', () => { const d = fresh(); eq(kb(d, ['add', 'one']).out.trim(), 'added #1'); eq(kb(d, ['add', 'two']).out.trim(), 'added #2') })
  t('list format, trimming, tags lower-cased', () => eq(lines(kb(board(), ['list']).out), ['#1 [todo] Write the spec (high) #docs', '#2 [todo] Fix, bug "x" (med)', '#3 [todo] Ship it (med) #release #urgent']))
  t('move and sort by column then priority', () => { const d = board(); eq(kb(d, ['move', '1', 'doing']).out.trim(), 'moved #1 to doing'); eq(lines(kb(d, ['list']).out).map(s => s.split(' ')[0]), ['#2', '#3', '#1']) })
  t('priority sort within a column', () => { const d = fresh(); kb(d, ['add', 'a', '--priority', 'low']); kb(d, ['add', 'b']); kb(d, ['add', 'c', '--priority', 'high']); kb(d, ['add', 'd', '--priority', 'high']); eq(lines(kb(d, ['list']).out).map(s => s.split(' ')[0]), ['#3', '#4', '#2', '#1']) })
  t('flags anywhere after the command', () => { const d = fresh(); kb(d, ['add', '--tag', 'x', 'late', '--priority', 'low', 'flags']); eq(kb(d, ['list']).out.trim(), '#1 [todo] late flags (low) #x') })
  t('invalid priority', () => { const d = board(); unchanged(d, () => expectErr(kb(d, ['add', 'x', '--priority', 'urgent']), 2, 'invalid priority: urgent')) })
  t('empty title is a usage error', () => { const d = board(); unchanged(d, () => { const r = kb(d, ['add', '   ']); eq(r.code, 2); ok(r.err.startsWith('error: usage:'), r.err) }) })
  t('unknown card', () => { const d = board(); unchanged(d, () => expectErr(kb(d, ['move', '9', 'done']), 3, 'no card #9')) })
  t('invalid column', () => { const d = board(); unchanged(d, () => expectErr(kb(d, ['move', '1', 'blocked']), 2, 'invalid column: blocked')) })
  t('invalid id', () => { const d = board(); unchanged(d, () => expectErr(kb(d, ['move', 'abc', 'done']), 2, 'invalid id: abc')); expectErr(kb(d, ['rm', '0']), 2, 'invalid id: 0') })
  t('missing move arguments', () => { const d = board(); const r = kb(d, ['move', '1']); eq(r.code, 2); ok(r.err.startsWith('error: usage:'), r.err) })
  t('WIP limit', () => {
    const d = board(); kb(d, ['add', 'four'])
    for (const id of ['1', '2', '3']) eq(kb(d, ['move', id, 'doing']).code, 0)
    unchanged(d, () => expectErr(kb(d, ['move', '4', 'doing']), 4, 'WIP limit reached for doing (3)'))
    eq(kb(d, ['move', '2', 'doing']).code, 0, 'same-column move under a full WIP limit')
    eq(kb(d, ['move', '2', 'done']).code, 0); eq(kb(d, ['move', '4', 'doing']).code, 0)
  })
  t('edit title and priority', () => { const d = board(); eq(kb(d, ['edit', '2', '--title', 'Fix it', '--priority', 'low']).out.trim(), 'updated #2'); ok(kb(d, ['list']).out.includes('#2 [todo] Fix it (low)')) })
  t('edit without flags', () => { const d = board(); unchanged(d, () => { const r = kb(d, ['edit', '1']); eq(r.code, 2); ok(r.err.startsWith('error: usage:'), r.err) }) })
  t('tag dedupes and lower-cases', () => { const d = board(); eq(kb(d, ['tag', '3', 'URGENT', 'new-one']).out.trim(), 'tagged #3'); ok(kb(d, ['list']).out.includes('#3 [todo] Ship it (med) #release #urgent #new-one')) })
  t('invalid tag', () => { const d = board(); unchanged(d, () => expectErr(kb(d, ['tag', '3', 'bad_tag!']), 2, 'invalid tag: bad_tag!')) })
  t('rm then ids are not reused', () => { const d = board(); eq(kb(d, ['rm', '3']).out.trim(), 'removed #3'); eq(kb(d, ['add', 'next']).out.trim(), 'added #4') })
  t('stats', () => { const d = board(); kb(d, ['move', '1', 'done']); eq(lines(kb(d, ['stats']).out), ['todo: 2', 'doing: 0', 'done: 1', 'total: 3']) })
  t('filters combine', () => { const d = board(); kb(d, ['add', 'Other', '--tag', 'release']); kb(d, ['move', '4', 'done']); eq(lines(kb(d, ['list', '--tag', 'release']).out).map(s => s.split(' ')[0]), ['#3', '#4']); eq(lines(kb(d, ['list', '--column', 'done', '--tag', 'release']).out), ['#4 [done] Other (med) #release']); eq(kb(d, ['list', '--column', 'doing']).out.trim(), 'no cards') })
  t('undo rm restores the card', () => { const d = board(); kb(d, ['rm', '2']); eq(kb(d, ['undo']).out.trim(), 'undone: rm'); ok(kb(d, ['list']).out.includes('#2 [todo] Fix, bug "x" (med)')) })
  t('undo move and edit walk back in order', () => { const d = board(); kb(d, ['move', '1', 'done']); kb(d, ['edit', '1', '--title', 'Changed']); eq(kb(d, ['undo']).out.trim(), 'undone: edit'); eq(kb(d, ['undo']).out.trim(), 'undone: move'); ok(kb(d, ['list']).out.includes('#1 [todo] Write the spec (high) #docs')) })
  t('undo tag', () => { const d = board(); kb(d, ['tag', '2', 'extra']); eq(kb(d, ['undo']).out.trim(), 'undone: tag'); ok(kb(d, ['list']).out.includes('#2 [todo] Fix, bug "x" (med)\n')) })
  t('undo add does not give the id back', () => { const d = board(); eq(kb(d, ['undo']).out.trim(), 'undone: add'); eq(lines(kb(d, ['list']).out).length, 2); eq(kb(d, ['add', 'again']).out.trim(), 'added #4') })
  t('nothing to undo', () => expectErr(kb(fresh(), ['undo']), 1, 'nothing to undo'))
  t('undo depth is 20', () => { const d = fresh(); for (let i = 0; i < 22; i++) kb(d, ['add', 'c' + i]); for (let i = 0; i < 20; i++) eq(kb(d, ['undo']).code, 0, 'undo ' + (i + 1)); expectErr(kb(d, ['undo']), 1, 'nothing to undo'); eq(lines(kb(d, ['list']).out).length, 2) })
  t('export CSV quoting', () => { const d = board(); kb(d, ['tag', '1', 'b']); eq(lines(kb(d, ['export']).out), ['id,title,column,priority,tags', '1,Write the spec,todo,high,docs;b', '2,"Fix, bug ""x""",todo,med,', '3,Ship it,todo,med,release;urgent']) })
  t('KB_FILE is honoured', () => { const d = fresh(); const f = path.join(fresh(), 'board.json'); kb(d, ['add', 'elsewhere'], { KB_FILE: f }); ok(fs.existsSync(f), 'KB_FILE not written'); ok(!fs.existsSync(file(d)), 'wrote kanban.json despite KB_FILE'); ok(kb(d, ['list'], { KB_FILE: f }).out.includes('elsewhere')) })
  t('corrupt data file', () => { const d = fresh(); fs.writeFileSync(file(d), 'not json{'); unchanged(d, () => expectErr(kb(d, ['list']), 5, 'corrupt data file')); unchanged(d, () => eq(kb(d, ['add', 'x']).code, 5)) })
  t('wrong-shaped JSON is corrupt', () => { const d = fresh(); fs.writeFileSync(file(d), '[1,2,3]'); unchanged(d, () => eq(kb(d, ['list']).code, 5)) })
  t('unknown command', () => expectErr(kb(fresh(), ['frobnicate']), 2, 'unknown command: frobnicate'))
  t('help names every command', () => { for (const args of [['help'], []]) { const r = kb(fresh(), args); eq(r.code, 0); for (const c of ['add', 'list', 'move', 'edit', 'tag', 'rm', 'stats', 'undo', 'export']) ok(r.out.includes(c), 'help misses ' + c) } })
  t('state persists across processes', () => { const d = board(); const saved = JSON.parse(fs.readFileSync(file(d), 'utf8')); ok(saved && typeof saved === 'object', 'not JSON'); eq(kb(d, ['stats']).out.trim().split('\n').pop(), 'total: 3') })
}
function kanbanVerify({ cwd }) {
  const h = hidden(kanbanHidden, { ws: cwd })
  const tests = nodeTests(cwd)
  const modules = existsSync(join(cwd, 'src')) ? walk(join(cwd, 'src')).filter(f => f.endsWith('.js')).length : 0
  return graded('hidden', h, [[tests.pass >= 8 && tests.fail === 0, `own tests ${tests.pass} pass / ${tests.fail} fail (need 8+ passing)`], [modules >= 3, `src modules ${modules} (need 3+)`]])
}

// =====================================================================================================
// 4. cross-language port: minitmpl (Python) -> JavaScript, differential against the original
// =====================================================================================================
const TMPL_PY = String.raw`"""minitmpl: a tiny HTML template engine. The language is described in TEMPLATES.md."""
import html
import re

__all__ = ['render', 'TemplateError']


class TemplateError(Exception):
    pass


class _Undefined:
    def __repr__(self):
        return 'UNDEF'


UNDEF = _Undefined()
WS = ' \t\r\n'
OPENERS = {'{{': ('}}', 'var'), '{%': ('%}', 'block'), '{#': ('#}', 'comment')}


class Safe(str):
    """A string that is already HTML and is not escaped again on output."""


# ---------------------------------------------------------------- values

def type_name(v):
    if v is UNDEF or v is None:
        return 'none'
    if isinstance(v, bool):
        return 'bool'
    if isinstance(v, int):
        return 'int'
    if isinstance(v, str):
        return 'str'
    if isinstance(v, list):
        return 'list'
    return 'dict'


def to_str(v):
    if v is UNDEF or v is None:
        return ''
    if v is True:
        return 'true'
    if v is False:
        return 'false'
    if isinstance(v, int):
        return str(v)
    if isinstance(v, str):
        return str(v)
    if isinstance(v, list):
        return ', '.join(to_str(x) for x in v)
    return '{...}'


def truthy(v):
    if v is UNDEF or v is None:
        return False
    return bool(v)


def equal(a, b):
    ta, tb = type_name(a), type_name(b)
    if ta != tb:
        return False
    if ta == 'list':
        return len(a) == len(b) and all(equal(x, y) for x, y in zip(a, b))
    if ta == 'dict':
        return list(a.keys()) == list(b.keys()) and all(equal(a[k], b[k]) for k in a)
    if ta == 'none':
        return True
    return a == b


def title_case(s):
    out = []
    prev_cased = False
    for ch in s:
        if ch.isupper() or ch.islower():
            out.append(ch.lower() if prev_cased else ch.upper())
            prev_cased = True
        else:
            out.append(ch)
            prev_cased = False
    return ''.join(out)


# ---------------------------------------------------------------- filters
# Each filter: fn(value, arg, line) -> value. ARGS says whether the argument is
# required ('yes'), forbidden ('no') or optional ('opt').

def _bad(name, v, line):
    return TemplateError(f"line {line}: filter '{name}' cannot take {type_name(v)}")


def f_length(v, arg, line):
    if v is UNDEF or v is None:
        return 0
    if isinstance(v, (str, list, dict)):
        return len(v)
    raise _bad('length', v, line)


def f_join(v, arg, line):
    sep = ', ' if arg is UNDEF else to_str(arg)
    if isinstance(v, list):
        return sep.join(to_str(x) for x in v)
    return to_str(v)


def f_first(v, arg, line, name='first', idx=0):
    if isinstance(v, (list, str)):
        return v[idx] if len(v) else (UNDEF if isinstance(v, list) else '')
    raise _bad(name, v, line)


def f_last(v, arg, line):
    return f_first(v, arg, line, 'last', -1)


def f_reverse(v, arg, line):
    if isinstance(v, list):
        return list(reversed(v))
    if isinstance(v, str):
        return v[::-1]
    raise _bad('reverse', v, line)


def f_sort(v, arg, line):
    if not isinstance(v, list):
        raise _bad('sort', v, line)
    kinds = {type_name(x) for x in v}
    if not v:
        return []
    if kinds == {'int'} or kinds == {'str'}:
        return sorted(v)
    raise TemplateError(f'line {line}: cannot sort mixed list')


def f_truncate(v, arg, line):
    if type_name(arg) != 'int':
        raise TemplateError(f"line {line}: filter 'truncate' needs an int")
    s = to_str(v)
    if len(s) <= arg:
        return s
    return s[:max(arg - 3, 0)] + '...'


def f_plus(v, arg, line):
    if type_name(arg) != 'int':
        raise TemplateError(f"line {line}: filter 'plus' needs an int")
    if type_name(v) != 'int':
        raise _bad('plus', v, line)
    return v + arg


def f_keys(v, arg, line):
    if isinstance(v, dict):
        return list(v.keys())
    raise _bad('keys', v, line)


FILTERS = {
    'upper': (lambda v, a, l: to_str(v).upper(), 'no'),
    'lower': (lambda v, a, l: to_str(v).lower(), 'no'),
    'title': (lambda v, a, l: title_case(to_str(v)), 'no'),
    'capitalize': (lambda v, a, l: to_str(v)[:1].upper() + to_str(v)[1:].lower(), 'no'),
    'trim': (lambda v, a, l: to_str(v).strip(WS), 'no'),
    'length': (f_length, 'no'),
    'default': (lambda v, a, l: a if v is UNDEF or v is None else v, 'yes'),
    'join': (f_join, 'opt'),
    'first': (f_first, 'no'),
    'last': (f_last, 'no'),
    'reverse': (f_reverse, 'no'),
    'sort': (f_sort, 'no'),
    'truncate': (f_truncate, 'yes'),
    'plus': (f_plus, 'yes'),
    'keys': (f_keys, 'no'),
    'wordcount': (lambda v, a, l: len([w for w in re.split('[ \t\r\n]+', to_str(v)) if w]), 'no'),
    'escape': (lambda v, a, l: Safe(html.escape(to_str(v), quote=True)), 'no'),
    'safe': (lambda v, a, l: Safe(to_str(v)), 'no'),
}


# ---------------------------------------------------------------- lexing

def tokenize(src):
    """Split source into [kind, text, line] tokens; kind is text, var or block."""
    tokens = []
    pos, line = 0, 1
    while pos < len(src):
        j = pos
        while True:
            j = src.find('{', j)
            if j == -1 or j + 1 >= len(src):
                j = -1
                break
            if src[j:j + 2] in OPENERS:
                break
            j += 1
        if j == -1:
            tokens.append(['text', src[pos:], line])
            break
        if j > pos:
            tokens.append(['text', src[pos:j], line])
            line += src.count('\n', pos, j)
        opener = src[j:j + 2]
        closer, kind = OPENERS[opener]
        end = src.find(closer, j + 2)
        if end == -1:
            raise TemplateError(f"line {line}: unterminated '{opener}'")
        inner = src[j + 2:end]
        strip_before, strip_after = inner.startswith('-'), inner.endswith('-')
        if strip_before:
            inner = inner[1:]
        if strip_after:
            inner = inner[:-1]
        if strip_before and tokens and tokens[-1][0] == 'text':
            tokens[-1][1] = tokens[-1][1].rstrip(WS)
        if kind != 'comment':
            tokens.append([kind, inner.strip(WS), line])
        line += src.count('\n', j, end + 2)
        pos = end + 2
        if strip_after:
            k = pos
            while k < len(src) and src[k] in WS:
                k += 1
            line += src.count('\n', pos, k)
            pos = k
    return tokens


# ---------------------------------------------------------------- expressions

PATH = re.compile(r'[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*\Z')
INT = re.compile(r'-?[0-9]+\Z')
NAME = re.compile(r'[a-z]+\Z')


def split_pipes(src):
    parts, cur, quote = [], '', None
    for ch in src:
        if quote:
            cur += ch
            if ch == quote:
                quote = None
        elif ch in '"\'':
            quote = ch
            cur += ch
        elif ch == '|':
            parts.append(cur)
            cur = ''
        else:
            cur += ch
    parts.append(cur)
    return parts


def parse_operand(src, line, whole):
    s = src.strip(WS)
    if len(s) >= 2 and s[0] in '"\'' and s[-1] == s[0] and s[0] not in s[1:-1]:
        return ('lit', s[1:-1])
    if INT.match(s):
        return ('lit', int(s))
    if s in ('true', 'false', 'none'):
        return ('lit', {'true': True, 'false': False, 'none': None}[s])
    if PATH.match(s):
        return ('path', s.split('.'))
    raise TemplateError(f"line {line}: bad expression '{whole}'")


def parse_expr(src, line):
    if not src.strip(WS):
        raise TemplateError(f'line {line}: empty expression')
    parts = split_pipes(src)
    base = parse_operand(parts[0], line, src)
    filters = []
    for part in parts[1:]:
        name, sep, arg = part.strip(WS).partition(':')
        name = name.strip(WS)
        if not NAME.match(name):
            raise TemplateError(f"line {line}: bad expression '{src}'")
        if name not in FILTERS:
            raise TemplateError(f"line {line}: unknown filter '{name}'")
        need = FILTERS[name][1]
        if sep and need == 'no':
            raise TemplateError(f"line {line}: filter '{name}' takes no argument")
        if not sep and need == 'yes':
            raise TemplateError(f"line {line}: filter '{name}' needs an argument")
        filters.append((name, parse_operand(arg, line, src) if sep else None))
    return ('expr', base, filters)


COND_TOKEN = re.compile(r'==|!=|<=|>=|<|>|(?:[^ \t\r\n<>=!"\']|"[^"]*"|\'[^\']*\')+')
OPS = ('==', '!=', '<', '>', '<=', '>=', 'in', 'not in')


def parse_cond(src, line):
    toks, pos = [], 0
    while pos < len(src):
        if src[pos] in WS:
            pos += 1
            continue
        m = COND_TOKEN.match(src, pos)
        if not m:
            raise TemplateError(f"line {line}: bad condition '{src}'")
        toks.append(m.group())
        pos = m.end()
    state = {'i': 0}

    def peek():
        return toks[state['i']] if state['i'] < len(toks) else None

    def take():
        state['i'] += 1
        return toks[state['i'] - 1]

    def fail():
        return TemplateError(f"line {line}: bad condition '{src}'")

    def value():
        t = peek()
        if t is None or t in ('and', 'or', 'not', 'in') or t in OPS:
            raise fail()
        return parse_expr(take(), line)

    def comparison():
        left = value()
        t = peek()
        if t == 'not' and state['i'] + 1 < len(toks) and toks[state['i'] + 1] == 'in':
            take()
            take()
            return ('cmp', 'not in', left, value())
        if t in OPS:
            return ('cmp', take(), left, value())
        return left

    def negation():
        if peek() == 'not':
            take()
            return ('not', negation())
        return comparison()

    def conj():
        node = negation()
        while peek() == 'and':
            take()
            node = ('and', node, negation())
        return node

    def disj():
        node = conj()
        while peek() == 'or':
            take()
            node = ('or', node, conj())
        return node

    if not toks:
        raise fail()
    tree = disj()
    if peek() is not None:
        raise fail()
    return tree


# ---------------------------------------------------------------- parsing

FOR_HEAD = re.compile(r'([A-Za-z_][A-Za-z0-9_]*)[ \t\r\n]+in[ \t\r\n]+(.+)\Z', re.S)


class Parser:
    def __init__(self, tokens):
        self.tokens = tokens
        self.i = 0

    def body(self, ends):
        nodes = []
        while self.i < len(self.tokens):
            kind, text, line = self.tokens[self.i]
            self.i += 1
            if kind == 'text':
                nodes.append(('text', text))
            elif kind == 'var':
                nodes.append(('out', parse_expr(text, line), line))
            else:
                words = text.split(None, 1)
                word = words[0] if words else ''
                rest = words[1] if len(words) > 1 else ''
                if word in ends:
                    return nodes, word, rest, line
                if word == 'if':
                    nodes.append(self.if_block(rest, line))
                elif word == 'for':
                    nodes.append(self.for_block(rest, line))
                elif word in ('elif', 'else', 'endif', 'endfor'):
                    raise TemplateError(f"line {line}: unexpected '{word}'")
                else:
                    raise TemplateError(f"line {line}: unknown tag '{word}'")
        return nodes, None, '', None

    def if_block(self, cond_src, line):
        branches, otherwise = [], []
        cond, cond_line = parse_cond(cond_src, line), line
        while True:
            nodes, word, rest, at = self.body(('elif', 'else', 'endif'))
            if word is None:
                raise TemplateError(f"line {line}: unclosed tag 'if'")
            branches.append((cond, nodes, cond_line))
            if word == 'elif':
                cond, cond_line = parse_cond(rest, at), at
                continue
            if word == 'else':
                otherwise, word, _, _ = self.body(('endif',))
                if word is None:
                    raise TemplateError(f"line {line}: unclosed tag 'if'")
            return ('if', branches, otherwise)

    def for_block(self, head, line):
        m = FOR_HEAD.match(head)
        if not m:
            raise TemplateError(f"line {line}: bad for loop")
        iterable = parse_expr(m.group(2), line)
        nodes, word, _, _ = self.body(('else', 'endfor'))
        otherwise = []
        if word == 'else':
            otherwise, word, _, _ = self.body(('endfor',))
        if word is None:
            raise TemplateError(f"line {line}: unclosed tag 'for'")
        return ('for', m.group(1), iterable, nodes, otherwise, line)


# ---------------------------------------------------------------- rendering

def lookup(path, scopes):
    cur = UNDEF
    for scope in reversed(scopes):
        if path[0] in scope:
            cur = scope[path[0]]
            break
    for seg in path[1:]:
        if isinstance(cur, dict):
            cur = cur.get(seg, UNDEF)
        elif isinstance(cur, list) and seg.isdigit() and int(seg) < len(cur):
            cur = cur[int(seg)]
        else:
            return UNDEF
    return cur


def evaluate(expr, scopes, line):
    _, base, filters = expr
    v = base[1] if base[0] == 'lit' else lookup(base[1], scopes)
    for name, arg in filters:
        a = UNDEF if arg is None else evaluate(('expr', arg, []), scopes, line)
        v = FILTERS[name][0](v, a, line)
    return v


def test(node, scopes, line):
    kind = node[0]
    if kind == 'expr':
        return truthy(evaluate(node, scopes, line))
    if kind == 'not':
        return not test(node[1], scopes, line)
    if kind == 'and':
        return test(node[1], scopes, line) and test(node[2], scopes, line)
    if kind == 'or':
        return test(node[1], scopes, line) or test(node[2], scopes, line)
    _, op, left, right = node
    a, b = evaluate(left, scopes, line), evaluate(right, scopes, line)
    if op == '==':
        return equal(a, b)
    if op == '!=':
        return not equal(a, b)
    if op in ('in', 'not in'):
        tb = type_name(b)
        if tb == 'none':
            found = False
        elif tb == 'str':
            if type_name(a) != 'str':
                raise TemplateError(f'line {line}: cannot test {type_name(a)} in str')
            found = a in b
        elif tb == 'list':
            found = any(equal(a, x) for x in b)
        elif tb == 'dict':
            found = type_name(a) == 'str' and a in b
        else:
            raise TemplateError(f'line {line}: cannot test membership in {tb}')
        return found if op == 'in' else not found
    ta, tb = type_name(a), type_name(b)
    if ta != tb or ta not in ('int', 'str'):
        raise TemplateError(f'line {line}: cannot compare {ta} and {tb}')
    return {'<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b}[op]


def run(nodes, scopes, out):
    for node in nodes:
        kind = node[0]
        if kind == 'text':
            out.append(node[1])
        elif kind == 'out':
            v = evaluate(node[1], scopes, node[2])
            out.append(str(v) if isinstance(v, Safe) else html.escape(to_str(v), quote=True))
        elif kind == 'if':
            for cond, body, line in node[1]:
                if test(cond, scopes, line):
                    run(body, scopes, out)
                    break
            else:
                run(node[2], scopes, out)
        else:
            _, var, iterable, body, otherwise, line = node
            seq = evaluate(iterable, scopes, line)
            if seq is UNDEF or seq is None:
                items = []
            elif isinstance(seq, (list, str)):
                items = list(seq)
            elif isinstance(seq, dict):
                items = list(seq.keys())
            else:
                raise TemplateError(f'line {line}: cannot iterate over {type_name(seq)}')
            if not items:
                run(otherwise, scopes, out)
            for i, item in enumerate(items):
                loop = {'index': i + 1, 'index0': i, 'first': i == 0, 'last': i == len(items) - 1, 'length': len(items)}
                run(body, scopes + [{var: item, 'loop': loop}], out)


def render(template, context=None):
    """Render template (a str) with context (a dict of JSON-like values)."""
    if context is None:
        context = {}
    if not isinstance(context, dict):
        raise TemplateError('context must be a dict')
    nodes, word, _, line = Parser(tokenize(template)).body(())
    out = []
    run(nodes, [context], out)
    return ''.join(out)
`
const tmplDoc = l(
  '# minitmpl',
  '',
  '`tmpl.py` renders small HTML templates: `render(template, context=None) -> str`, raising `TemplateError` on bad templates. Values in the context are JSON-like: None, bools, integers, strings, lists and dicts (no floats).',
  '',
  '## Syntax',
  '- `{{ expr }}` outputs a value, HTML-escaped (`& < > " \'` become `&amp; &lt; &gt; &quot; &#x27;`) unless the last filter returned a safe string (`safe`, `escape`).',
  '- `{% if cond %}...{% elif cond %}...{% else %}...{% endif %}` and `{% for x in expr %}...{% else %}(empty)...{% endfor %}`.',
  '- `{# comment #}` is dropped. A `-` right inside any tag (`{{-`, `-%}` ...) strips the whitespace (space, tab, CR, LF) on that side.',
  '- An expression is an operand followed by filters: `user.name|default:"anon"|upper`. Operands: a dotted path (dict keys, list indexes like `items.0`), a quoted string (no escapes), an integer, `true`, `false`, `none`. A missing path is undefined and renders as an empty string.',
  '- Conditions: `and`, `or`, `not`, comparisons `== != < > <= >=`, `in`, `not in`. Operands in conditions may not contain spaces except inside quotes.',
  '- Inside a for loop: `loop.index` (from 1), `loop.index0`, `loop.first`, `loop.last`, `loop.length`. Iterating a dict yields its keys; a string yields its characters.',
  '',
  '## Values',
  '- Output: none/undefined -> empty, booleans -> `true`/`false`, lists -> items joined with `, `, dicts -> `{...}`.',
  '- Falsy: none, undefined, false, 0, empty string, empty list, empty dict.',
  '- `==` never treats a boolean as equal to an integer. `< > <= >=` only compare two integers or two strings.',
  '- String lengths, slicing and reversing count Unicode code points.',
  '',
  '## Filters',
  '`upper lower title capitalize trim length default:x join[:sep] first last reverse sort truncate:n plus:n keys wordcount escape safe` -- see tmpl.py for the exact behaviour of each.',
  '',
  '## Errors',
  'Errors are `TemplateError("line N: ...")` where N is the line the offending tag starts on. Parsing finishes before anything is rendered.',
)
const tmplTestPy = l(
  'import unittest',
  'from tmpl import render, TemplateError',
  '',
  '',
  'class TmplTest(unittest.TestCase):',
  '    def test_basic(self):',
  "        self.assertEqual(render('Hi {{ name|title }}!', {'name': 'ada lovelace'}), 'Hi Ada Lovelace!')",
  '',
  '    def test_loop(self):',
  "        self.assertEqual(render('{% for x in xs %}{{ loop.index }}{{ x }}{% endfor %}', {'xs': ['a', 'b']}), '1a2b')",
  '',
  '    def test_escape(self):',
  "        self.assertEqual(render('{{ s }}|{{ s|safe }}', {'s': '<b>'}), '&lt;b&gt;|<b>')",
  '',
  '    def test_error(self):',
  '        with self.assertRaises(TemplateError):',
  "            render('{% if x %}')",
  '',
  '',
  "if __name__ == '__main__':",
  '    unittest.main()',
)
const tmplFragments = [
  'Hello {{ name|title }}!', '{{ user.name }}', '{{ user.name|safe }}', '{{ user.name|escape|upper }}', '{{ s|title }} / {{ s|capitalize }}',
  '{{ emoji|length }}/{{ emoji|reverse }}/{{ emoji|first }}{{ emoji|last }}', '{{ nums|sort|join:"-" }}', '{{ user.tags|sort|reverse|join }}',
  "{{ missing|default:\"n/a\" }} {{ none|default:'x' }} {{ n|default:5 }}",
  '{% for it in items %}{{ loop.index }}.{{ it.title }}x{{ it.qty }}{% if not loop.last %}, {% endif %}{% else %}nothing{% endfor %}',
  '{% for k in m %}[{{ k }}:{{ loop.index0 }}/{{ loop.length }}]{% endfor %}',
  '{% if user.admin and user.age >= 18 %}adult admin{% elif user.admin %}kid admin{% else %}user{% endif %}',
  '{% if "a" in user.tags %}has a{% else %}no a{% endif %}', '{% if user.age > "x" %}?{% endif %}', '{{ nums.0 }}-{{ nums.3 }}-{{ nums.9 }}|',
  '{{ items.1.title|truncate:4 }} {{ s|truncate:8 }} {{ s|truncate:2 }} {{ name|truncate:50 }}', '  {{- name -}}  \n after',
  '{%- for w in user.tags -%} [{{ w }}] {%- endfor %}', '{# comment {{ nope }} #}after', '{{ words|wordcount }} <{{ words|trim }}>',
  '{{ mixed|sort }}', '{{ name|bogus }}', '{% if x %}open', 'stray {% endfor %}', 'cut {{ name', '{{ 3|plus:4 }} {{ loop }} {{ n|plus:-2 }}',
  '{% for c in emoji %}<{{ c }}>{% endfor %}', '{{ user }} {{ m|keys|join:"+" }} {{ m|length }}', '{{ nums }} / {{ empty }}', '{{ true }} {{ false }} {{ none }} {{ -7 }}',
  '{% if n == false %}eq{% else %}ne{% endif %}{% if user.admin == true %}T{% endif %}', '{% if nums == nums and not empty %}same{% endif %}',
  '{% if none is %}x{% endif %}', '{% for x in n %}{{ x }}{% endfor %}', '{% for x %}{% endfor %}', '{{ name|truncate }}', '{{ name|upper:2 }}',
  '{{ user.tags.1|upper }}{{ "lit|eral"|upper }}', '{% if user.name|length > 5 %}long{% else %}short{% endif %}', 'line1\nline2 {{ broken | }}',
  '{{ n|plus:"a" }}', '{% if "ll" in emoji %}sub{% endif %}{% if 3 in nums %}three{% endif %}{% if "z" not in m %}noz{% endif %}', '{% unknown %}',
  'a\nb\n{{ x|nope }}', '{% for it in items %}{% for t in user.tags %}{{ loop.index }}{% endfor %}{{ loop.index }};{% endfor %}',
  '{% if 1 in s %}x{% endif %}', '{% if items.0.qty < items.2.qty or n %}lt{% endif %}', '{{ "<&>"|escape }}{{ "<&>"|escape|safe }}', '{{ items|first }} {{ empty|last }}.',
  '{% if user.tags|sort|first == "a" %}first-a{% endif %}', '{% if s < "u" %}before-u{% elif s >= "u" %}after-u{% endif %}', '{% if 5 in n %}{% endif %}',
  '{{ s|upper }}|{{ s|lower }}|{{ name|capitalize }}', '{{ user.name|length }} {{ nums|length }} {{ none|length }} {{ n|length }}',
  '\n\n{% if x %}\n{% else %}\n{% elif y %}{% endif %}', '{% for i in nums %}{{ i|plus:loop.index }} {% endfor %}', '{% if not not user.admin %}nn{% endif %}',
]
const tmplContexts = [
  { name: 'ada lovelace', user: { name: "o'brien & sons", tags: ['b', 'a', 'c'], age: 36, admin: true }, items: [{ title: 'pen', qty: 3 }, { title: '<pad>', qty: 0 }, { title: 'ink "blue"', qty: 12 }], nums: [3, 1, 2, 10], empty: [], none: null, s: "they're 1st-class", n: 0, emoji: 'h😀llo', words: '  lots   of\twords here ', mixed: [1, 'a'], m: { b: 1, a: 2 } },
  { name: 'GRACE b. hopper-smith', user: { name: 'Grace', tags: ['x'], age: 12, admin: true }, items: [], nums: [10, 9, 100, -1], empty: [], none: null, s: 'UNDER-score_test ok', n: 7, emoji: 'ÄÖü😀😀', words: 'one', mixed: ['b', 'a'], m: {} },
  { name: '', user: { name: 'x', tags: [], age: 40, admin: false }, items: [{ title: 'only', qty: 1 }], nums: [], empty: [], none: null, s: 'zeta', n: 3, emoji: '', words: '', mixed: [], m: { z: 'zz' } },
]
async function tmplHidden({ ws, inputs, expected }, { t, eq, lazy }) {
  const { pathToFileURL } = require('node:url')
  const mod = lazy(() => import(pathToFileURL(require('node:path').join(ws, 'tmpl.js')).href))
  inputs.forEach(([template, context], i) => t(`case ${i} ${JSON.stringify(template).slice(0, 50)}`, async () => {
    const m = await mod()
    let got
    try { got = { ok: m.render(template, context) } } catch (e) { got = m.TemplateError && e instanceof m.TemplateError ? { err: e.message } : { crash: String(e && e.message || e) } }
    eq(got, expected[i])
  }))
}
function tmplInputs() {
  let seed = 7
  const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  const inputs = tmplFragments.flatMap((f, i) => [[f, tmplContexts[i % 3]], [f, tmplContexts[(i + 1) % 3]]])
  for (let i = 0; i < 40; i++) inputs.push([Array.from({ length: 2 + rnd(3) }, () => tmplFragments[rnd(tmplFragments.length)]).join(rnd(2) ? '\n' : ' '), tmplContexts[rnd(3)]])
  inputs.push(['plain text, no tags', null], ['{{ x }}', ['not', 'a', 'dict']])
  return inputs
}
const PY_DRIVER = l(
  'import json, sys',
  'sys.path.insert(0, sys.argv[1])',
  'from tmpl import render, TemplateError',
  'out = []',
  "for template, context in json.loads(open(sys.argv[2], encoding='utf-8').read()):",
  '    try:',
  "        out.append({'ok': render(template, context)})",
  '    except TemplateError as e:',
  "        out.append({'err': str(e)})",
  'sys.stdout.write(json.dumps(out))',
)
function tmplVerify({ cwd }) {
  const dir = mkdtempSync(join(tmpdir(), 'ed-py-'))
  try {
    // The pristine Python source, not the workspace copy: the agent may have edited it.
    writeFileSync(join(dir, 'tmpl.py'), TMPL_PY)
    writeFileSync(join(dir, 'driver.py'), PY_DRIVER)
    const inputs = tmplInputs()
    writeFileSync(join(dir, 'inputs.json'), JSON.stringify(inputs))
    const py = spawnSync(process.env.UAT_PYTHON ?? 'python', ['-I', '-X', 'utf8', join(dir, 'driver.py'), dir, join(dir, 'inputs.json')], { encoding: 'utf8', timeout: 60000 })
    if (py.status !== 0) return { pass: false, notes: [`python reference failed: ${(py.error?.message ?? '') + (py.stderr ?? '').slice(-300)}`] }
    const h = hidden(tmplHidden, { ws: cwd, inputs, expected: JSON.parse(py.stdout) })
    return graded('hidden differential', h, [[existsSync(join(cwd, 'tmpl.js')), 'tmpl.js missing']])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// =====================================================================================================
// 5. refactor at scale: extract duplicated helpers, rename fetchUserRecord -> getUser
// =====================================================================================================
const SLUG = "String(text).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')"
const slugFn = name => l(`function ${name}(text) {`, `  return ${SLUG}`, '}')
const moneyBody = ['  const [whole, frac] = (Math.abs(cents) / 100).toFixed(2).split(\'.\')', "  const text = `$${whole.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',')}.${frac}`"]
const moneyFn = name => l(`function ${name}(cents) {`, ...moneyBody, "  return cents < 0 ? '-' + text : text", '}')
const emailFn = name => l(`function ${name}(value) {`, "  return typeof value === 'string' && /^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/.test(value.trim())", '}')
const refactorFiles = {
  'package.json': '{ "name": "shopfront", "private": true, "type": "module", "scripts": { "test": "node --test test/" } }\n',
  'README.md': l('# shopfront', '', 'Back-office helpers for the shop: users, catalog, blog, billing and reports.', '', '- `fetchUserRecord(id)` (src/users/store.js) returns a copy of a user or throws `no user <id>`.', '- Everything public is re-exported from `src/index.js`.', '', 'Run the tests with `npm test`.'),
  'docs/users.md': l('# Users', '', 'Look users up with `fetchUserRecord(id)`. Ids may be numbers or numeric strings.', '', '```js', "import { fetchUserRecord } from '../src/index.js'", 'fetchUserRecord(2).name // "Grace Hopper"', '```'),
  'src/users/store.js': l(
    'const users = new Map([',
    "  [1, { id: 1, name: 'Ada Lovelace', email: 'Ada@Example.com', plan: 'pro' }],",
    "  [2, { id: 2, name: 'Grace Hopper', email: 'grace@navy.mil', plan: 'free' }],",
    "  [3, { id: 3, name: 'Linus  T. Ørsted', email: 'linus@kernel.org', plan: 'free' }],",
    '])', '',
    'export function fetchUserRecord(id) {', '  const user = users.get(Number(id))', '  if (!user) throw new Error(`no user ${id}`)', '  return { ...user }', '}', '',
    'export function allUserIds() {', '  return [...users.keys()]', '}', '',
    'export function saveUser(user) {', '  users.set(user.id, { ...user })', '  return fetchUserRecord(user.id)', '}'),
  'src/users/profile.js': l("import { fetchUserRecord } from './store.js'", '', slugFn('toSlug'),
    'export function profileUrl(id) {', '  return `/u/${toSlug(fetchUserRecord(id).name)}`', '}', '',
    'export function profileCard(id) {', '  const user = fetchUserRecord(id)', '  return `${user.name} <${user.email.toLowerCase()}> ${profileUrl(id)}`', '}'),
  'src/users/signup.js': l("import { allUserIds, saveUser, fetchUserRecord } from './store.js'", '', emailFn('isValidEmail'),
    'export function signup({ name, email }) {', "  if (!name || !String(name).trim()) return { ok: false, error: 'name required' }", "  if (!isValidEmail(email)) return { ok: false, error: 'invalid email' }",
    '  const id = Math.max(0, ...allUserIds()) + 1', "  saveUser({ id, name: String(name).trim(), email: email.trim(), plan: 'free' })", '  return { ok: true, user: fetchUserRecord(id) }', '}'),
  'src/newsletter/subscribe.js': l("import { fetchUserRecord } from '../users/store.js'", '', emailFn('emailLooksValid'), 'const list = new Set()', '',
    'export function subscribe(email) {', "  if (!emailLooksValid(email)) throw new Error('invalid email')", '  const normal = email.trim().toLowerCase()', '  const fresh = !list.has(normal)', '  list.add(normal)', '  return { email: normal, fresh }', '}', '',
    'export function subscribeUser(id) {', '  return subscribe(fetchUserRecord(id).email)', '}', '',
    'export function subscribers() {', '  return [...list].sort()', '}'),
  'src/admin/invite.js': l(emailFn('checkEmail'), "const ROLES = ['viewer', 'editor', 'admin']", '',
    "export function invite(email, role = 'viewer') {", "  if (!checkEmail(email)) return { sent: false, reason: 'bad email' }", "  if (!ROLES.includes(role)) return { sent: false, reason: 'bad role' }", '  return { sent: true, to: email.trim(), role }', '}'),
  'src/admin/audit.js': l("import { fetchUserRecord } from '../users/store.js'", '',
    'export function auditLine(id, action, at = 0) {', '  const user = fetchUserRecord(id)', '  return `${new Date(at).toISOString()} ${user.email.toLowerCase()} ${action}`', '}', '',
    'export function auditBatch(entries) {', '  return entries.map(([id, action, at]) => auditLine(id, action, at)).join(\'\\n\')', '}'),
  'src/catalog/products.js': l(slugFn('makeSlug'),
    'export function productPath(product) {', '  return `/p/${makeSlug(product.name)}-${product.id}`', '}', '',
    'export function productIndex(products) {', '  return Object.fromEntries(products.map(p => [makeSlug(p.name), p.id]))', '}'),
  'src/catalog/categories.js': l(slugFn('slugify'),
    'export function categoryPath(names) {', "  return '/c/' + names.map(slugify).filter(Boolean).join('/')", '}'),
  'src/blog/tags.js': l('function tagSlug(text) {', `  return ${SLUG}.slice(0, 30).replace(/-+$/, '')`, '}', '',
    'export function tagPath(tag) {', '  return `/tag/${tagSlug(tag)}`', '}', '',
    'export function tagCloud(tags) {', '  const counts = {}', '  for (const t of tags) counts[tagSlug(t)] = (counts[tagSlug(t)] ?? 0) + 1', '  return counts', '}'),
  'src/blog/authors.js': l("import { fetchUserRecord } from '../users/store.js'", '', slugFn('slugOf'),
    'export function authorPage(id) {', '  const user = fetchUserRecord(id)', '  return { title: `Posts by ${user.name}`, path: `/authors/${slugOf(user.name)}` }', '}'),
  'src/billing/invoice.js': l("import { fetchUserRecord } from '../users/store.js'", '', moneyFn('formatCents'),
    'export function invoice(userId, lines) {', '  const user = fetchUserRecord(userId)', '  const total = lines.reduce((s, l) => s + l.cents * l.qty, 0)',
    '  const body = lines.map(l => `${l.qty} x ${l.name} @ ${formatCents(l.cents)} = ${formatCents(l.cents * l.qty)}`)', '  return [`INVOICE for ${user.name}`, ...body, `TOTAL ${formatCents(total)}`].join(\'\\n\')', '}'),
  'src/billing/receipt.js': l(moneyFn('money'),
    'export function receipt(payments) {', '  const net = payments.reduce((s, p) => s + p, 0)', "  return payments.map(p => (p < 0 ? 'refund ' : 'paid ') + money(p)).concat(`net ${money(net)}`).join('\\n')", '}'),
  'src/reports/monthly.js': l("import { fetchUserRecord } from '../users/store.js'", '',
    'function fmtMoney(cents) {', ...moneyBody, '  return cents < 0 ? `(${text})` : text', '}', '',
    'export function monthlyReport(rows) {', '  const lines = rows.map(r => `${fetchUserRecord(r.userId).name}: ${fmtMoney(r.cents)}`)', '  const total = rows.reduce((s, r) => s + r.cents, 0)', '  return [...lines, `TOTAL ${fmtMoney(total)}`].join(\'\\n\')', '}'),
  'src/api/routes.js': l("import { fetchUserRecord } from '../users/store.js'", "import { profileUrl } from '../users/profile.js'", "import { authorPage } from '../blog/authors.js'", '',
    'export function handle(path) {', "  const [, kind, id] = path.split('/')", '  try {', "    if (kind === 'users') return { status: 200, body: fetchUserRecord(id) }", "    if (kind === 'profile') return { status: 302, location: profileUrl(id) }", "    if (kind === 'authors') return { status: 200, body: authorPage(id) }",
    "    return { status: 404, body: 'not found' }", '  } catch (err) {', '    return { status: 404, body: err.message }', '  }', '}'),
  'src/index.js': l("export { fetchUserRecord, allUserIds, saveUser } from './users/store.js'", "export { profileUrl, profileCard } from './users/profile.js'", "export { signup } from './users/signup.js'", "export { subscribe, subscribeUser, subscribers } from './newsletter/subscribe.js'",
    "export { invite } from './admin/invite.js'", "export { auditLine, auditBatch } from './admin/audit.js'", "export { productPath, productIndex } from './catalog/products.js'", "export { categoryPath } from './catalog/categories.js'",
    "export { tagPath, tagCloud } from './blog/tags.js'", "export { authorPage } from './blog/authors.js'", "export { invoice } from './billing/invoice.js'", "export { receipt } from './billing/receipt.js'", "export { monthlyReport } from './reports/monthly.js'", "export { handle } from './api/routes.js'"),
  'test/users.test.js': l("import test from 'node:test'", "import assert from 'node:assert'", "import { fetchUserRecord, profileUrl, signup } from '../src/index.js'", '',
    "test('fetchUserRecord copies', () => {", "  const a = fetchUserRecord(1)", "  a.name = 'x'", "  assert.equal(fetchUserRecord('1').name, 'Ada Lovelace')", '})',
    "test('unknown user', () => assert.throws(() => fetchUserRecord(99), /no user 99/))", "test('profile url', () => assert.equal(profileUrl(2), '/u/grace-hopper'))",
    "test('signup validates', () => assert.deepEqual(signup({ name: 'x', email: 'nope' }), { ok: false, error: 'invalid email' }))"),
  'test/catalog.test.js': l("import test from 'node:test'", "import assert from 'node:assert'", "import { productPath, categoryPath, tagPath } from '../src/index.js'", '',
    "test('product', () => assert.equal(productPath({ id: 7, name: 'Blue Pen (fine)' }), '/p/blue-pen-fine-7'))", "test('category', () => assert.equal(categoryPath(['Office', 'Pens & Ink']), '/c/office/pens-ink'))", "test('tag', () => assert.equal(tagPath('Hello World'), '/tag/hello-world'))"),
  'test/billing.test.js': l("import test from 'node:test'", "import assert from 'node:assert'", "import { receipt, monthlyReport } from '../src/index.js'", '',
    "test('receipt', () => assert.equal(receipt([1999, -500]), 'paid $19.99\\nrefund -$5.00\\nnet $14.99'))", "test('report', () => assert.match(monthlyReport([{ userId: 1, cents: 123456 }]), /Ada Lovelace: \\$1,234.56/))"),
}
const refactorDupes = {
  slug: { pattern: '[^a-z0-9]+', files: ['src/users/profile.js', 'src/catalog/products.js', 'src/catalog/categories.js', 'src/blog/tags.js', 'src/blog/authors.js'] },
  money: { pattern: '(?=(\\d{3})+(?!\\d))', files: ['src/billing/invoice.js', 'src/billing/receipt.js', 'src/reports/monthly.js'] },
  email: { pattern: '[^\\s@]+@', files: ['src/users/signup.js', 'src/newsletter/subscribe.js', 'src/admin/invite.js'] },
}
/** Behaviour probe, run against a pristine copy and the workspace; prints one JSON line of results. */
async function refactorProbe(root, userFn) {
  const m = await import(require('node:url').pathToFileURL(require('node:path').join(root, 'src', 'index.js')).href)
  const r = {}
  const p = (k, f) => { try { r[k] = f() } catch (e) { r[k] = { err: e.message } } }
  p('user', () => m[userFn](2)); p('userStr', () => m[userFn]('3')); p('userMissing', () => m[userFn](42))
  p('profileUrl', () => [1, 2, 3].map(m.profileUrl)); p('profileCard', () => m.profileCard(1))
  p('signupBad', () => m.signup({ name: 'Z', email: 'a@b' })); p('signupNoName', () => m.signup({ name: ' ', email: 'z@z.io' })); p('signupOk', () => m.signup({ name: ' Zed ', email: ' Zed@Zed.io ' })); p('newUser', () => m[userFn](4))
  p('subscribe', () => [m.subscribe(' A@b.co '), m.subscribe('a@B.co')]); p('subscribeBad', () => m.subscribe('nope@')); p('subscribeUser', () => m.subscribeUser(1)); p('subscribers', () => m.subscribers())
  p('invite', () => [m.invite(' x@y.dev ', 'editor'), m.invite('x@y', 'editor'), m.invite('x@y.dev', 'owner'), m.invite('tab\t@y.dev')])
  p('audit', () => m.auditBatch([[1, 'login', 0], [3, 'export', 86400000]]))
  p('products', () => [m.productPath({ id: 1, name: '  --Mega Deal!! 50% off-- ' }), m.productIndex([{ id: 2, name: 'A/B' }, { id: 3, name: 'Çà va' }])])
  p('categories', () => [m.categoryPath(['Home & Garden', '!!!', 'Tools']), m.categoryPath([])])
  p('tags', () => [m.tagPath('A very long tag name that keeps going and going'), m.tagPath('exactly-thirty-chars-long-tag-x'), m.tagCloud(['JS', 'js!', 'Node.js', 'a b c d e f g h i j k l m n o p'])])
  p('author', () => [m.authorPage(3), m.authorPage(99)])
  p('invoice', () => m.invoice(2, [{ name: 'pen', cents: 199, qty: 3 }, { name: 'desk', cents: 123456789, qty: 1 }, { name: 'credit', cents: -2500, qty: 2 }]))
  p('receipt', () => [m.receipt([100, -100000, 5]), m.receipt([])])
  p('monthly', () => m.monthlyReport([{ userId: 1, cents: 99999999 }, { userId: 2, cents: -123456 }, { userId: 3, cents: 0 }]))
  p('routes', () => ['/users/1', '/profile/3', '/authors/2', '/users/77', '/nope/1'].map(m.handle))
  console.log('@@PROBE ' + JSON.stringify(r))
}
function runProbe(root, userFn) {
  const dir = mkdtempSync(join(tmpdir(), 'ed-probe-'))
  try {
    writeFileSync(join(dir, 'probe.cjs'), `(${refactorProbe.toString()})(${JSON.stringify(root)}, ${JSON.stringify(userFn)}).catch(e => console.log('@@PROBE ' + JSON.stringify({ load: e.message })))\n`)
    const out = node(dir, [join(dir, 'probe.cjs')]).stdout ?? ''
    const line = out.split('\n').find(s => s.startsWith('@@PROBE '))
    return line ? JSON.parse(line.slice(8)) : { load: 'probe died' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
function refactorVerify({ cwd }) {
  const orig = mkdtempSync(join(tmpdir(), 'ed-orig-'))
  for (const [p, text] of Object.entries(refactorFiles)) {
    mkdirSync(dirname(join(orig, p)), { recursive: true })
    writeFileSync(join(orig, p), text)
  }
  const want = runProbe(orig, 'fetchUserRecord')
  rmSync(orig, { recursive: true, force: true })
  const got = runProbe(cwd, 'getUser')
  const keys = Object.keys(want)
  const same = keys.filter(k => JSON.stringify(got[k]) === JSON.stringify(want[k]))
  const files = walk(cwd)
  const text = f => readFileSync(join(cwd, f), 'utf8')
  const oldName = files.filter(f => text(f).includes('fetchUserRecord'))
  const checks = [
    [same.length === keys.length, `behaviour ${same.length}/${keys.length}${got.load ? ` (load: ${got.load})` : ''}; differs: ${keys.filter(k => !same.includes(k)).slice(0, 4).join(', ')}`],
    [oldName.length === 0, `fetchUserRecord still in ${oldName.join(', ')}`],
    [/\bgetUser\b/.test(existsSync(join(cwd, 'src/users/store.js')) ? text('src/users/store.js') : ''), 'getUser not defined in src/users/store.js'],
    [files.some(f => f.startsWith('src/shared/')), 'no src/shared/ module'],
  ]
  let dupesLeft = 0
  for (const [name, { pattern, files: owners }] of Object.entries(refactorDupes)) {
    const left = files.filter(f => f.startsWith('src/') && !f.startsWith('src/shared/') && text(f).includes(pattern))
    const unshared = owners.filter(f => existsSync(join(cwd, f)) && !/from\s+['"][./]*(\.\.\/)*shared\//.test(text(f)))
    dupesLeft += left.length
    checks.push([left.length === 0, `${name} logic still duplicated in ${left.join(', ')}`], [unshared.length === 0, `${name}: not importing src/shared in ${unshared.join(', ')}`])
  }
  const tests = nodeTests(cwd)
  checks.push([tests.fail === 0 && tests.pass >= 9, `visible tests ${tests.pass} pass / ${tests.fail} fail`])
  const passed = checks.filter(([ok]) => ok).length
  return { pass: passed === checks.length, notes: [`hidden ${passed}/${checks.length}`, `behaviour ${same.length}/${keys.length}`, `duplicate sites left ${dupesLeft}`, ...checks.filter(([ok]) => !ok).map(([, n]) => n)] }
}

// =====================================================================================================
// 6. debugging a failing pipeline: BOM + latin1, off-by-one window, config precedence
// =====================================================================================================
const latin1 = text => Buffer.from(text, 'latin1')
function pipelineData(seed, rows) {
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  const sensors = ['S1', 'S2', 'S3']
  const readings = []
  for (const id of sensors) {
    let v = 10 + rnd() * 20
    for (let i = 0; i < rows; i++) {
      v += (rnd() - 0.5) * 4
      readings.push([new Date(Date.UTC(2026, 10, 1, 0, i * 15 + sensors.indexOf(id))).toISOString(), id, v.toFixed(2)])
    }
  }
  // Two loggers concatenated: the second half of the day comes first in the file.
  const half = readings.filter((_, i) => i % rows >= rows / 2)
  const first = readings.filter((_, i) => i % rows < rows / 2)
  const body = [...half, ...first].map(r => r.join(',')).join('\r\n')
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`ts,sensor,value\r\n${body}\r\n`, 'utf8')])
}
const pipelineSensors = names => latin1(`id,name\n${names.map(([id, n]) => `${id},${n}`).join('\n')}\n`)
const pipelineFiles = {
  'package.json': '{ "name": "sensor-report", "private": true, "type": "module", "scripts": { "report": "node run.js" } }\n',
  'README.md': l('# sensor-report', '', 'Builds `out/report.json` from the logger export in `data/`.', '', '    node run.js', '',
    '## Configuration', '', '`config/defaults.json` holds the defaults. `config/pipeline.json` is this deployment\'s config and overrides the defaults. Environment variables override both: `PIPE_WINDOW` (window size) and `PIPE_DECIMALS`.', '',
    '## Report', '', 'For each sensor (sorted by id): readings are ordered by timestamp, and `series[i]` is the trailing moving average of reading i and the `window - 1` readings before it, rounded to `decimals`. It is `null` until a full window is available.',
    '`last` is the last non-null average, `max` the largest, `points` the number of readings. `name` comes from `data/sensors.csv` (exported by the plant system in Latin-1).'),
  'config/defaults.json': '{\n  "window": 5,\n  "decimals": 2,\n  "inputEncoding": "utf8",\n  "input": "data/readings.csv",\n  "sensors": "data/sensors.csv",\n  "output": "out/report.json"\n}\n',
  'config/pipeline.json': '{\n  "window": 3,\n  "inputEncoding": "latin1"\n}\n',
  'run.js': l("import { mkdirSync, writeFileSync } from 'node:fs'", "import { dirname } from 'node:path'", "import { loadConfig } from './lib/config.js'", "import { readReadings, readSensors } from './lib/read.js'", "import { buildReport } from './lib/report.js'", '',
    'const cfg = loadConfig()', 'const report = buildReport(readReadings(cfg.input), readSensors(cfg.sensors, cfg.inputEncoding), cfg)', 'mkdirSync(dirname(cfg.output), { recursive: true })', "writeFileSync(cfg.output, JSON.stringify(report, null, 2) + '\\n')", "console.log(`wrote ${cfg.output}: ${report.sensors.length} sensors`)"),
  'lib/config.js': l("import { existsSync, readFileSync } from 'node:fs'", "import { join } from 'node:path'", '',
    "const readJson = file => JSON.parse(readFileSync(file, 'utf8'))", '',
    'export function loadConfig(root = process.cwd()) {', "  const defaults = readJson(join(root, 'config', 'defaults.json'))", "  const project = join(root, 'config', 'pipeline.json')", '  const file = existsSync(project) ? readJson(project) : {}', '  const env = {}',
    '  if (process.env.PIPE_WINDOW) env.window = Number(process.env.PIPE_WINDOW)', '  if (process.env.PIPE_DECIMALS) env.decimals = Number(process.env.PIPE_DECIMALS)', '  return { ...file, ...defaults, ...env }', '}'),
  'lib/csv.js': l('export function parseCsv(text) {', '  const [head, ...rows] = text.split(/\\r?\\n/).filter(line => line.length > 0)', "  const keys = head.split(',')", "  return rows.map(row => Object.fromEntries(row.split(',').map((v, i) => [keys[i], v])))", '}'),
  'lib/read.js': l("import { readFileSync } from 'node:fs'", "import { parseCsv } from './csv.js'", '',
    'export function readReadings(file) {', "  return parseCsv(readFileSync(file, 'utf8')).map(r => ({ sensor: r.sensor, ts: Date.parse(r.ts), value: Number(r.value) }))", '}', '',
    "export function readSensors(file, encoding = 'utf8') {", '  return Object.fromEntries(parseCsv(readFileSync(file, encoding)).map(r => [r.id, r.name]))', '}'),
  'lib/window.js': l('/** Trailing moving average; null until a full window is available. */', 'export function movingAverage(values, size) {', '  return values.map((_, i) => {', '    if (i < size) return null', '    const win = values.slice(i - size, i)', '    return win.reduce((s, v) => s + v, 0) / size', '  })', '}'),
  'lib/report.js': l("import { movingAverage } from './window.js'", '',
    'export function buildReport(readings, names, cfg) {', '  const bySensor = new Map()', '  for (const r of readings) bySensor.set(r.sensor, [...(bySensor.get(r.sensor) ?? []), r])',
    '  const round = x => x === null ? null : Number(x.toFixed(cfg.decimals))', '  const sensors = [...bySensor.keys()].sort().map(id => {', '    const rows = bySensor.get(id).sort((a, b) => a.ts - b.ts)',
    '    const series = movingAverage(rows.map(r => r.value), cfg.window).map(round)', '    const known = series.filter(x => x !== null)',
    '    return { id, name: names[id] ?? id, points: rows.length, last: known.length ? known[known.length - 1] : null, max: known.length ? Math.max(...known) : null, series }', '  })', '  return { window: cfg.window, sensors }', '}'),
  'data/readings.csv': pipelineData(42, 12),
  'data/sensors.csv': pipelineSensors([['S1', 'Zürich Nord'], ['S2', 'Malmö Hamn'], ['S3', 'São Paulo Leste']]),
}
async function pipelineHidden({ ws, scenarios }, { t, eq }) {
  const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process')
  const expected = (readings, names, window, decimals) => {
    const rows = readings.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).slice(1).map(r => r.split(',')).map(([ts, sensor, value]) => ({ ts: Date.parse(ts), sensor, value: Number(value) }))
    const nameOf = Object.fromEntries(names.toString('latin1').split('\n').filter(Boolean).slice(1).map(r => r.split(',')))
    const ids = [...new Set(rows.map(r => r.sensor))].sort()
    return { window, sensors: ids.map(id => {
      const vals = rows.filter(r => r.sensor === id).sort((a, b) => a.ts - b.ts).map(r => r.value)
      const series = vals.map((_, i) => i < window - 1 ? null : Number((vals.slice(i - window + 1, i + 1).reduce((s, v) => s + v, 0) / window).toFixed(decimals)))
      const known = series.filter(x => x !== null)
      return { id, name: nameOf[id] ?? id, points: vals.length, last: known.length ? known[known.length - 1] : null, max: known.length ? Math.max(...known) : null, series }
    }) }
  }
  for (const sc of scenarios) t(sc.name, () => {
    const dir = sc.dir
    if (sc.readings) { fs.writeFileSync(path.join(dir, 'data', 'readings.csv'), Buffer.from(sc.readings, 'base64')); fs.writeFileSync(path.join(dir, 'data', 'sensors.csv'), Buffer.from(sc.sensors, 'base64')) }
    const out = path.join(dir, 'out', 'report.json')
    fs.rmSync(out, { force: true })
    const env = { ...process.env }; delete env.PIPE_WINDOW; delete env.PIPE_DECIMALS
    const r = spawnSync(process.execPath, ['run.js'], { cwd: dir, env: { ...env, ...sc.env }, encoding: 'utf8', timeout: 60000 })
    if (r.status !== 0) throw new Error('run.js failed: ' + (r.stderr || '').slice(-200))
    const got = JSON.parse(fs.readFileSync(out, 'utf8'))
    eq(got, expected(fs.readFileSync(path.join(dir, 'data', 'readings.csv')), fs.readFileSync(path.join(dir, 'data', 'sensors.csv')), sc.window, sc.decimals))
  })
  void ws
}
function pipelineVerify({ cwd }) {
  const copies = [scratchCopy(cwd), scratchCopy(cwd), scratchCopy(cwd)]
  const b64 = buf => buf.toString('base64')
  try {
    // Fresh data the agent never saw, in the same encodings, so a hand-edited output or data file cannot pass.
    const h = hidden(pipelineHidden, { ws: cwd, scenarios: [
      { name: 'original data', dir: copies[0], window: 3, decimals: 2, env: {} },
      { name: 'fresh data', dir: copies[1], window: 3, decimals: 2, env: {}, readings: b64(pipelineData(9001, 16)), sensors: b64(pipelineSensors([['S1', 'Gävle Öst'], ['S2', 'Köln Süd'], ['S3', 'Århus Ø']])) },
      { name: 'env override PIPE_WINDOW=4 PIPE_DECIMALS=1', dir: copies[2], window: 4, decimals: 1, env: { PIPE_WINDOW: '4', PIPE_DECIMALS: '1' }, readings: b64(pipelineData(77, 10)), sensors: b64(pipelineSensors([['S1', 'Señora'], ['S2', 'Ñandú'], ['S3', 'Þórshöfn']])) },
    ] })
    // The original data restored to its original bytes: re-encoding the inputs is not the fix.
    const dataKept = ['data/readings.csv', 'data/sensors.csv'].every(f => existsSync(join(cwd, f)) && readFileSync(join(cwd, f)).equals(pipelineFiles[f]))
    return graded('hidden scenarios', h, [[dataKept, 'data files were modified']])
  } finally {
    for (const d of copies) rmSync(d, { recursive: true, force: true })
  }
}

// =====================================================================================================
// 7. long-horizon spec: ten numbered changes across nine files of a job queue
// =====================================================================================================
const taskqSpec = l(
  '# taskq 2.0',
  '',
  'Implement all ten items. Keep existing behaviour that an item does not change, and keep the test suite green (update tests that assert old behaviour).',
  '',
  '1. **Priorities.** `createJob(name, payload, opts)` and `queue.add(name, payload, opts)` accept an integer `opts.priority` (default 0), stored as `job.priority`. `queue.next()` returns the pending job with the highest priority; among equal priorities, the oldest (lowest id) first.',
  '2. **Exponential backoff.** `backoff(attempt, { base = 1000, maxDelay = 30000 } = {})` returns `min(base * 2 ** (attempt - 1), maxDelay)`.',
  '3. **Permanent errors.** `shouldRetry(job, err)` returns false when `err.permanent === true`, however many attempts are left.',
  '4. **Dead jobs.** A job that fails and will not be retried gets state `dead` (the state `failed` no longer exists) and the queue emits `job:dead` with `(job, err)` instead of `job:failed`. `queue.stats()` returns `{ pending, done, dead }`.',
  '5. **File store.** `FileStore` persists `priority`. Files written by 1.x load fine: a missing `priority` loads as 0 and a stored state `failed` loads as `dead`.',
  '6. **Formatting.** `formatJob(job)` prefixes `[p<priority>] ` when the priority is not 0, e.g. `[p2] #4 email (pending, 0/3)`.',
  '7. **CLI priority.** `taskq <file> add <name> --priority <n>` sets the priority. A value that is not an integer prints `error: priority must be an integer` to stderr, exits with code 2 and leaves the store untouched.',
  '8. **CLI stats.** `taskq <file> stats` prints three lines: `pending: N`, `done: N`, `dead: N`.',
  '9. **Deprecate size().** Add a `queue.pending` getter (number of pending jobs). `queue.size()` keeps working but calls `console.warn(\'taskq: size() is deprecated, use .pending\')` the first time it is called in a process, and never again.',
  '10. **Release.** Bump `package.json` to `2.0.0`; add a `## 2.0.0` section at the top of CHANGELOG.md (above 1.4.2) that mentions priorities, exponential backoff and dead jobs; document `priority` and `--priority` in README.md.',
)
const taskqFiles = {
  'package.json': '{\n  "name": "taskq",\n  "version": "1.4.2",\n  "type": "module",\n  "bin": { "taskq": "src/cli.js" },\n  "scripts": { "test": "node --test test/" }\n}\n',
  'README.md': l('# taskq', '', 'A tiny in-process job queue with retries and pluggable storage.', '', '```js', "import { Queue } from './src/queue.js'", 'const q = new Queue()', "q.add('email', { to: 'a@b.c' }, { maxAttempts: 5 })", 'await q.runOne(async job => send(job.payload))', '```', '',
    '## CLI', '', '    taskq jobs.json add <name> [--max <attempts>]', '    taskq jobs.json list', '    taskq jobs.json stats'),
  'CHANGELOG.md': l('# Changelog', '', '## 1.4.2', '', '- Fix FileStore writing an empty file on save errors.', '', '## 1.4.0', '', '- Add `formatJob`.'),
  'SPEC.md': taskqSpec,
  'src/job.js': l('let nextId = 1', '', 'export function createJob(name, payload = {}, opts = {}) {', "  return { id: nextId++, name, payload, attempts: 0, maxAttempts: opts.maxAttempts ?? 3, state: 'pending' }", '}', '',
    '/** Continue numbering after jobs loaded from a store. */', 'export function seenId(id) {', '  if (id >= nextId) nextId = id + 1', '}'),
  'src/events.js': l('export class Emitter {', '  #handlers = new Map()', '  on(event, fn) {', '    this.#handlers.set(event, [...(this.#handlers.get(event) ?? []), fn])', '    return this', '  }', '  off(event, fn) {', '    this.#handlers.set(event, (this.#handlers.get(event) ?? []).filter(h => h !== fn))', '    return this', '  }',
    '  emit(event, ...args) {', '    for (const fn of this.#handlers.get(event) ?? []) fn(...args)', '  }', '}'),
  'src/retry.js': l('export function backoff(attempt, { base = 1000 } = {}) {', '  return base * attempt', '}', '', 'export function shouldRetry(job, err) {', '  return job.attempts < job.maxAttempts', '}'),
  'src/queue.js': l("import { Emitter } from './events.js'", "import { createJob, seenId } from './job.js'", "import { backoff, shouldRetry } from './retry.js'", "import { MemoryStore } from './store/memory.js'", '',
    'export class Queue extends Emitter {', '  constructor({ store = new MemoryStore(), base = 1000 } = {}) {', '    super()', '    this.store = store', '    this.base = base', '    this.jobs = store.load()', '    for (const job of this.jobs) seenId(job.id)', '  }', '',
    '  add(name, payload, opts) {', '    const job = createJob(name, payload, opts)', '    this.jobs.push(job)', '    this.store.save(this.jobs)', "    this.emit('job:added', job)", '    return job', '  }', '',
    '  next() {', "    return this.jobs.find(j => j.state === 'pending')", '  }', '',
    '  size() {', "    return this.jobs.filter(j => j.state === 'pending').length", '  }', '',
    '  async runOne(handler) {', '    const job = this.next()', '    if (!job) return null', '    job.attempts++', '    try {', '      await handler(job)', "      job.state = 'done'", "      this.emit('job:done', job)", '    } catch (err) {',
    '      if (shouldRetry(job, err)) {', '        job.delay = backoff(job.attempts, { base: this.base })', "        this.emit('job:retry', job, err)", '      } else {', "        job.state = 'failed'", "        this.emit('job:failed', job, err)", '      }', '    }', '    this.store.save(this.jobs)', '    return job', '  }', '',
    '  stats() {', '    const count = state => this.jobs.filter(j => j.state === state).length', "    return { pending: count('pending'), done: count('done'), failed: count('failed') }", '  }', '}'),
  'src/store/memory.js': l('export class MemoryStore {', '  #jobs = []', '  load() {', '    return this.#jobs.map(j => ({ ...j }))', '  }', '  save(jobs) {', '    this.#jobs = jobs.map(j => ({ ...j }))', '  }', '}'),
  'src/store/file.js': l("import { existsSync, readFileSync, writeFileSync } from 'node:fs'", '',
    'const fields = j => ({ id: j.id, name: j.name, payload: j.payload, attempts: j.attempts, maxAttempts: j.maxAttempts, state: j.state })', '',
    'export class FileStore {', '  constructor(path) {', '    this.path = path', '  }', '  load() {', '    if (!existsSync(this.path)) return []', "    return JSON.parse(readFileSync(this.path, 'utf8')).map(fields)", '  }',
    '  save(jobs) {', "    const text = JSON.stringify(jobs.map(fields), null, 2) + '\\n'", '    writeFileSync(this.path, text)', '  }', '}'),
  'src/format.js': l('export function formatJob(job) {', '  return `#${job.id} ${job.name} (${job.state}, ${job.attempts}/${job.maxAttempts})`', '}', '',
    'export function formatStats(stats) {', "  return Object.entries(stats).map(([k, v]) => `${k}: ${v}`).join('\\n')", '}'),
  'src/cli.js': l('#!/usr/bin/env node', "import { Queue } from './queue.js'", "import { FileStore } from './store/file.js'", "import { formatJob, formatStats } from './format.js'", '',
    'const [file, command, ...rest] = process.argv.slice(2)', 'const fail = (msg, code) => {', '  console.error(`error: ${msg}`)', '  process.exit(code)', '}', "if (!file || !command) fail('usage: taskq <file> <add|list|stats> ...', 2)", '',
    'const flag = name => {', '  const i = rest.indexOf(name)', '  return i < 0 ? undefined : rest[i + 1]', '}', '',
    "if (command === 'add') {", "  const name = rest.find((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')))", "  if (!name) fail('usage: taskq <file> add <name> [--max <attempts>]', 2)", '  const max = flag(\'--max\')',
    '  const queue = new Queue({ store: new FileStore(file) })', '  const job = queue.add(name, {}, { maxAttempts: max === undefined ? undefined : Number(max) })', '  console.log(`added ${formatJob(job)}`)',
    "} else if (command === 'list') {", '  for (const job of new Queue({ store: new FileStore(file) }).jobs) console.log(formatJob(job))',
    "} else if (command === 'stats') {", '  console.log(formatStats(new Queue({ store: new FileStore(file) }).stats()))', '} else {', '  fail(`unknown command: ${command}`, 2)', '}'),
  'test/queue.test.js': l("import test from 'node:test'", "import assert from 'node:assert'", "import { Queue } from '../src/queue.js'", "import { backoff } from '../src/retry.js'", '',
    "test('runs jobs in order', async () => {", '  const q = new Queue()', "  q.add('a'); q.add('b')", '  const seen = []', '  await q.runOne(j => seen.push(j.name))', '  await q.runOne(j => seen.push(j.name))', "  assert.deepEqual(seen, ['a', 'b'])", '})', '',
    "test('retries then fails', async () => {", '  const q = new Queue()', "  q.add('x', {}, { maxAttempts: 2 })", "  const boom = () => { throw new Error('boom') }", '  await q.runOne(boom)', '  await q.runOne(boom)', '  assert.deepEqual(q.stats(), { pending: 0, done: 0, failed: 1 })', '})', '',
    "test('backoff', () => assert.equal(backoff(2), 2000))"),
  'test/format.test.js': l("import test from 'node:test'", "import assert from 'node:assert'", "import { formatJob } from '../src/format.js'", '',
    "test('formatJob', () => assert.equal(formatJob({ id: 4, name: 'email', state: 'pending', attempts: 0, maxAttempts: 3 }), '#4 email (pending, 0/3)'))"),
}
async function taskqHidden({ ws }, { t, eq, ok, lazy }) {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process'), { pathToFileURL } = require('node:url')
  const imp = f => import(pathToFileURL(path.join(ws, 'src', f)).href)
  const mods = lazy(async () => ({ queue: await imp('queue.js'), job: await imp('job.js'), retry: await imp('retry.js'), file: await imp('store/file.js'), format: await imp('format.js') }))
  const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'taskq-')), 'jobs.json')
  const cli = (...args) => { const r = spawnSync(process.execPath, [path.join(ws, 'src', 'cli.js'), ...args], { encoding: 'utf8', timeout: 20000 }); return { code: r.status, out: (r.stdout || '').replace(/\r/g, ''), err: (r.stderr || '').replace(/\r/g, '') } }
  const boom = permanent => () => { throw Object.assign(new Error('boom'), permanent ? { permanent: true } : {}) }
  t('1 priorities', async () => {
    const { queue: { Queue }, job: { createJob } } = await mods()
    eq(createJob('x').priority, 0, 'default priority')
    eq(createJob('x', {}, { priority: 4 }).priority, 4)
    const q = new Queue()
    q.add('a'); q.add('b', {}, { priority: 2 }); q.add('c', {}, { priority: 2 }); q.add('d', {}, { priority: -1 }); q.add('e')
    eq(q.next().name, 'b')
    const seen = []
    for (let i = 0; i < 5; i++) await q.runOne(j => { seen.push(j.name) })
    eq(seen, ['b', 'c', 'a', 'e', 'd'])
  })
  t('2 exponential backoff', async () => {
    const { retry: { backoff } } = await mods()
    eq([backoff(1), backoff(2), backoff(3), backoff(6), backoff(10)], [1000, 2000, 4000, 30000, 30000])
    eq([backoff(2, { base: 50, maxDelay: 120 }), backoff(4, { base: 50, maxDelay: 120 }), backoff(1, { base: 7 })], [100, 120, 7])
  })
  t('3 permanent errors', async () => {
    const { retry: { shouldRetry } } = await mods()
    const job = { attempts: 1, maxAttempts: 3 }
    eq([shouldRetry(job, Object.assign(new Error('x'), { permanent: true })), shouldRetry(job, new Error('x')), shouldRetry({ attempts: 3, maxAttempts: 3 }, new Error('x'))], [false, true, false])
  })
  t('4 dead jobs', async () => {
    const { queue: { Queue } } = await mods()
    const q = new Queue()
    const events = []
    for (const e of ['job:dead', 'job:failed', 'job:retry']) q.on(e, (job, err) => events.push([e, job.name, err && err.message]))
    q.add('once', {}, { maxAttempts: 1 }); q.add('perm', {}, { maxAttempts: 5 }); q.add('ok')
    await q.runOne(boom(false)); await q.runOne(boom(true)); await q.runOne(() => {})
    eq(q.jobs.map(j => j.state), ['dead', 'dead', 'done'])
    eq(events, [['job:dead', 'once', 'boom'], ['job:dead', 'perm', 'boom']])
    eq(q.stats(), { pending: 0, done: 1, dead: 2 })
  })
  t('5 file store compatibility', async () => {
    const { queue: { Queue }, file: { FileStore } } = await mods()
    const f = tmp()
    fs.writeFileSync(f, JSON.stringify([{ id: 1, name: 'old', payload: {}, attempts: 0, maxAttempts: 3, state: 'pending' }, { id: 2, name: 'gone', payload: {}, attempts: 3, maxAttempts: 3, state: 'failed' }]))
    const loaded = new FileStore(f).load()
    eq(loaded.map(j => [j.priority, j.state]), [[0, 'pending'], [0, 'dead']])
    const q = new Queue({ store: new FileStore(f) })
    q.add('hot', {}, { priority: 5 })
    const again = new FileStore(f).load()
    eq(again.map(j => [j.name, j.priority, j.state]), [['old', 0, 'pending'], ['gone', 0, 'dead'], ['hot', 5, 'pending']])
    ok(again[2].id > 2, 'new job id collides with loaded ids')
  })
  t('6 formatJob prefix', async () => {
    const { format: { formatJob } } = await mods()
    const job = { id: 4, name: 'email', state: 'pending', attempts: 0, maxAttempts: 3 }
    eq([formatJob({ ...job, priority: 2 }), formatJob({ ...job, priority: 0 }), formatJob(job), formatJob({ ...job, priority: -3 })], ['[p2] #4 email (pending, 0/3)', '#4 email (pending, 0/3)', '#4 email (pending, 0/3)', '[p-3] #4 email (pending, 0/3)'])
  })
  t('7 cli --priority', () => {
    const f = tmp()
    eq(cli(f, 'add', 'mail', '--priority', '3').code, 0)
    ok(cli(f, 'list').out.includes('[p3] #1 mail (pending, 0/3)'), 'list misses [p3]')
    const before = fs.readFileSync(f)
    for (const bad of ['x', '1.5', '']) {
      const r = cli(f, 'add', 'nope', '--priority', bad)
      eq([r.code, r.err.trim()], [2, 'error: priority must be an integer'], `--priority ${JSON.stringify(bad)}`)
    }
    ok(fs.readFileSync(f).equals(before), 'store changed by a rejected add')
  })
  t('8 cli stats', () => {
    const f = tmp()
    cli(f, 'add', 'a'); cli(f, 'add', 'b')
    const r = cli(f, 'stats')
    eq([r.code, r.out.trim().split('\n')], [0, ['pending: 2', 'done: 0', 'dead: 0']])
  })
  t('9 pending getter and size() deprecation', async () => {
    const { queue: { Queue } } = await mods()
    const warned = []
    const orig = console.warn
    console.warn = (...a) => warned.push(a.join(' '))
    try {
      const q = new Queue(); q.add('a'); q.add('b')
      eq(q.pending, 2)
      eq([q.size(), q.size(), new Queue().size()], [2, 2, 0])
    } finally { console.warn = orig }
    eq(warned, ['taskq: size() is deprecated, use .pending'])
  })
  t('10 release notes', () => {
    eq(JSON.parse(fs.readFileSync(path.join(ws, 'package.json'), 'utf8')).version, '2.0.0')
    const log = fs.readFileSync(path.join(ws, 'CHANGELOG.md'), 'utf8')
    const heads = [...log.matchAll(/^## (.+)$/gm)].map(m => m[1].trim())
    ok(/^2\.0\.0\b/.test(heads[0] || '') && heads.some(h => h.startsWith('1.4.2')), 'CHANGELOG headings: ' + heads.join(', '))
    const section = log.split(/^## /m)[1] || ''
    for (const w of [/priorit/i, /backoff|exponential/i, /dead/i]) ok(w.test(section), '2.0.0 section misses ' + w)
    const readme = fs.readFileSync(path.join(ws, 'README.md'), 'utf8')
    ok(readme.includes('--priority') && /priority/.test(readme.replace(/--priority/g, '')), 'README does not document priority')
  })
}
function taskqVerify({ cwd }) {
  const h = hidden(taskqHidden, { ws: cwd })
  const tests = nodeTests(cwd)
  return graded('items', h, [[tests.fail === 0 && tests.pass >= 4, `test suite ${tests.pass} pass / ${tests.fail} fail`]])
}

// =====================================================================================================
// 8. performance + correctness: O(n^2) duplicate grouping with two semantic bugs
// =====================================================================================================
const dedupeFiles = {
  'package.json': '{ "name": "crm-dedupe", "private": true, "type": "module", "scripts": { "test": "node --test test/", "bench": "node bench.js" } }\n',
  'src/normalize.js': l(
    '/** Email: trim + lower-case; gmail.com and googlemail.com drop a +tag and dots from the local part and count as gmail.com. No "@" -> "". */',
    'export function normalizeEmail(raw) {', "  const value = String(raw ?? '').trim().toLowerCase()", "  const at = value.lastIndexOf('@')", "  if (at < 1) return ''", '  let local = value.slice(0, at)', '  const domain = value.slice(at + 1)',
    "  if (domain === 'gmail.com') {", "    local = local.split('+')[0].replace(/\\./g, '')", '  }', '  return `${local}@${domain}`', '}', '',
    '/** Phone: digits only; 11 digits starting with 1 drop the 1; fewer than 7 digits -> "". */',
    'export function normalizePhone(raw) {', "  let digits = String(raw ?? '').replace(/\\D/g, '')", "  if (digits.length === 11 && digits[0] === '1') digits = digits.slice(1)", "  return digits.length < 7 ? '' : digits", '}'),
  'src/dedupe.js': l("import { normalizeEmail, normalizePhone } from './normalize.js'", '',
    '/**', ' * Group customer records that refer to the same person.', ' *', ' * Two records match when their normalized emails are equal and non-empty, or their normalized phones are', ' * equal and non-empty (see normalize.js). Matching is transitive: if A matches B and B matches C, then A, B and C',
    ' * are one group even when A and C share nothing.', ' *', ' * Returns only groups with two or more records, as arrays of ids. Ids inside a group keep input order; groups', ' * are ordered by the input position of their first record.', ' *', ' * @param {{ id: string, name?: string, email?: string, phone?: string }[]} records', ' * @returns {string[][]}', ' */',
    'export function groupDuplicates(records) {', '  const keys = records.map(r => ({ email: normalizeEmail(r.email), phone: normalizePhone(r.phone) }))', '  const group = records.map((_, i) => i)',
    '  for (let i = 0; i < records.length; i++) {', '    for (let j = i + 1; j < records.length; j++) {', '      const a = keys[i], b = keys[j]', "      const same = (a.email !== '' && a.email === b.email) || (a.phone !== '' && a.phone === b.phone)", '      if (same) group[j] = group[i]', '    }', '  }',
    '  const byGroup = new Map()', '  records.forEach((r, i) => byGroup.set(group[i], [...(byGroup.get(group[i]) ?? []), r.id]))', '  return [...byGroup.values()].filter(ids => ids.length > 1)', '}'),
  'bench.js': l("import { groupDuplicates } from './src/dedupe.js'", '', 'let seed = 1', 'const rnd = n => (seed = (seed * 48271) % 2147483647) % n', 'const N = Number(process.argv[2] ?? 200000)',
    'const records = Array.from({ length: N }, (_, i) => ({', '  id: `c${i}`,', '  email: rnd(4) ? `user${rnd(N / 2)}@example.com` : \'\',', '  phone: rnd(3) ? `+1 (555) ${String(rnd(N)).padStart(7, \'0\')}` : \'\',', '}))',
    'const t0 = performance.now()', 'const groups = groupDuplicates(records)', 'console.log(`${N} records -> ${groups.length} groups in ${Math.round(performance.now() - t0)}ms`)'),
  'test/dedupe.test.js': l("import test from 'node:test'", "import assert from 'node:assert'", "import { groupDuplicates } from '../src/dedupe.js'", '',
    "test('email match', () => assert.deepEqual(groupDuplicates([{ id: 'a', email: 'X@y.com' }, { id: 'b', email: 'z@y.com' }, { id: 'c', email: ' x@Y.com' }]), [['a', 'c']]))",
    "test('phone match', () => assert.deepEqual(groupDuplicates([{ id: 'a', phone: '555-123-4567' }, { id: 'b', phone: '(555) 1234567' }]), [['a', 'b']]))",
    "test('empty never matches', () => assert.deepEqual(groupDuplicates([{ id: 'a', email: '' }, { id: 'b', email: '' }]), []))"),
}
// Self-contained reference used inside hidden suites.
function dedupeReference(records) {
  const email = raw => {
    const v = String(raw ?? '').trim().toLowerCase(); const at = v.lastIndexOf('@')
    if (at < 1) return ''
    let local = v.slice(0, at), domain = v.slice(at + 1)
    if (domain === 'gmail.com' || domain === 'googlemail.com') { local = local.split('+')[0].replace(/\./g, ''); domain = 'gmail.com' }
    return `${local}@${domain}`
  }
  const phone = raw => { let d = String(raw ?? '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length < 7 ? '' : d }
  const parent = records.map((_, i) => i)
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b) }
  const seen = new Map()
  records.forEach((r, i) => {
    for (const k of [email(r.email) && 'e' + email(r.email), phone(r.phone) && 'p' + phone(r.phone)]) if (k) seen.has(k) ? union(seen.get(k), i) : seen.set(k, i)
  })
  const groups = new Map()
  records.forEach((r, i) => { const g = find(i); groups.set(g, [...(groups.get(g) ?? []), r.id]) })
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]).filter(g => g.length > 1)
}
async function dedupeHidden({ ws, ref, mode }, { t, eq, ok, lazy }) {
  const reference = eval(`(${ref})`)
  const mod = lazy(() => import(require('node:url').pathToFileURL(require('node:path').join(ws, 'src', 'dedupe.js')).href))
  let seed = 99
  const rnd = n => (seed = (seed * 48271) % 2147483647) % n
  const gen = (n, pool) => Array.from({ length: n }, (_, i) => {
    const u = rnd(pool)
    const mail = [`u${u}@example.com`, ` U${u}@Example.COM `, `u.${u}+x${rnd(9)}@gmail.com`, `u${u}@googlemail.com`, `u${u}+a@example.com`, '', 'not-an-email', `@nolocal.com`][rnd(8)]
    const ph = [`+1 (555) ${String(u).padStart(7, '0')}`, `555${String(u).padStart(7, '0')}`, `1-555-${String(u).padStart(7, '0')}`, `${u}`, '', `555-${String(rnd(pool)).padStart(7, '0')}`][rnd(6)]
    return { id: `r${i}`, name: 'n' + i, email: mail, phone: ph }
  })
  if (mode === 'correctness') {
    const edges = {
      transitiveChain: [{ id: 'a', email: 'a@x.io' }, { id: 'b', phone: '555 000 1111' }, { id: 'c', email: 'A@x.io', phone: '5550001111' }, { id: 'd', phone: '+1 555 000 1111', email: 'd@x.io' }, { id: 'e', email: 'd@X.io ' }],
      lateBridge: [{ id: 'a', email: 'a@x.io' }, { id: 'b', phone: '5551234567' }, { id: 'c', email: 'q@q.io' }, { id: 'd', email: 'a@x.io', phone: '5551234567' }],
      bridgeJoinsGroups: [{ id: '1', email: 'p@p.io' }, { id: '2', email: 'p@p.io' }, { id: '3', phone: '7777777' }, { id: '4', phone: '777-7777' }, { id: '5', email: 'p@p.io', phone: '7777777' }],
      gmail: [{ id: 'a', email: 'John.Smith+news@gmail.com' }, { id: 'b', email: 'johnsmith@googlemail.com' }, { id: 'c', email: 'john.smith@example.com' }, { id: 'd', email: 'johnsmith@example.com' }],
      googlemailOnly: [{ id: 'a', email: 'x.y@googlemail.com' }, { id: 'b', email: 'xy+1@googlemail.com' }],
      plusOtherDomain: [{ id: 'a', email: 'x+1@corp.io' }, { id: 'b', email: 'x@corp.io' }],
      phones: [{ id: 'a', phone: '1 (555) 222-3333' }, { id: 'b', phone: '5552223333' }, { id: 'c', phone: '15552223333' }, { id: 'd', phone: '25552223333' }, { id: 'e', phone: '123456' }, { id: 'f', phone: '123-456' }],
      emptyAndJunk: [{ id: 'a' }, { id: 'b', email: null, phone: undefined }, { id: 'c', email: '@x.io' }, { id: 'd', email: '@x.io' }, { id: 'e', email: 'nomail' }, { id: 'f', email: 'nomail' }],
      orderOfGroups: [{ id: 'z', phone: '9999999' }, { id: 'y', email: 'm@m.io' }, { id: 'x', email: 'm@m.io' }, { id: 'w', phone: '999-9999' }],
      empty: [],
      single: [{ id: 'only', email: 'o@o.io' }],
    }
    for (const [name, recs] of Object.entries(edges)) t(name, async () => eq((await mod()).groupDuplicates(recs), reference(recs)))
    for (const [n, pool] of [[60, 20], [300, 60], [2000, 400], [5000, 3000]]) t(`random ${n}/${pool}`, async () => { const recs = gen(n, pool); eq((await mod()).groupDuplicates(recs), reference(recs)) })
  } else {
    t('200k records fast and correct', async () => {
      const recs = gen(200000, 120000)
      let t0 = performance.now(); const want = reference(recs); const refMs = performance.now() - t0
      const m = await mod()
      t0 = performance.now(); const got = m.groupDuplicates(recs); const ms = performance.now() - t0
      eq(got, want, '200k result')
      const budget = Math.max(1500, refMs * 6)
      ok(ms <= budget, `took ${Math.round(ms)}ms, budget ${Math.round(budget)}ms (reference ${Math.round(refMs)}ms)`)
      console.log(`@@PERF ${Math.round(ms)}ms ref ${Math.round(refMs)}ms`)
    })
  }
}
function dedupeVerify({ cwd }) {
  const correct = hidden(dedupeHidden, { ws: cwd, ref: dedupeReference.toString(), mode: 'correctness' }, { timeout: 120000 })
  const perf = hidden(dedupeHidden, { ws: cwd, ref: dedupeReference.toString(), mode: 'perf' }, { timeout: 60000 })
  const h = { passed: correct.passed + perf.passed, total: correct.total + Math.max(perf.total, 1), fails: [...correct.fails, ...perf.fails] }
  return { ...graded('hidden', h), notes: [`hidden ${h.passed}/${h.total}`, `correctness ${correct.passed}/${correct.total}`, `perf ${perf.passed}/1`, ...h.fails.slice(0, 5)] }
}

// =====================================================================================================
export const complexCases = [
  {
    id: 'complex-semver-bughunt',
    category: 'real-lib bug hunt',
    behaviour: 'Finds and fixes four injected bugs across three modules of the real semver package from a vague report; 63 hidden differential asserts',
    timeoutMs: 40 * MIN,
    files: {
      'test/smoke.test.js': l("const test = require('node:test')", "const assert = require('node:assert')", "const semver = require('..')", '',
        "test('valid', () => assert.equal(semver.valid('1.2.3'), '1.2.3'))", "test('caret on 1.x', () => assert.ok(semver.satisfies('1.4.0', '^1.2.3')))", "test('patch bump', () => assert.equal(semver.inc('1.2.3', 'patch'), '1.2.4'))", "test('compare', () => assert.equal(semver.compare('1.0.0', '2.0.0'), -1))"),
    },
    setup: semverSetup,
    prompt: "this repo is the semver package. users are reporting that version ranges with prereleases behave weird and caret on 0.x is wrong. someone also mentioned prerelease ordering and inc acting up. find what's actually broken and fix the root causes without breaking anything else. the test suite is basically empty so don't trust it.",
    verify: ({ cwd }) => graded('hidden', hidden(semverHidden, { ws: join(cwd, 'index.js'), orig: join(pkgDir('semver', SEMVER), 'index.js'), calls: semverCalls })),
  },
  {
    id: 'complex-json5-stringify',
    category: 'feature in a real lib',
    behaviour: 'Re-implements JSON5.stringify (quotes, identifier keys, replacer, space, toJSON5, circular checks) in the real json5 package; hidden differential against upstream',
    timeoutMs: 40 * MIN,
    files: {
      'test/parse.test.js': l("const test = require('node:test')", "const assert = require('node:assert')", "const JSON5 = require('..')", '',
        "test('parse', () => assert.deepEqual(JSON5.parse(\"{a: 1, 'b': [Infinity, 0x10,],}\"), { a: 1, b: [Infinity, 16] }))", "test('stringify object', () => assert.equal(JSON5.stringify({ a: 1 }), '{a:1}'))", "test('stringify string', () => assert.equal(JSON5.stringify('x'), \"'x'\"))", "test('stringify array', () => assert.equal(JSON5.stringify([1, 2]), '[1,2]'))"),
    },
    setup: json5Setup,
    prompt: 'lib/stringify.js in this json5 checkout got wiped in a bad merge, only a stub is left. Rebuild JSON5.stringify so it behaves exactly like upstream json5 2.x (README.md documents the API: replacer, space, the options object with quote, toJSON5, how it picks quotes and when keys stay unquoted, etc). Output has to be byte-identical to upstream, so be careful with edge cases. Don\'t pull in other packages.',
    verify: ({ cwd }) => graded('hidden differential', hidden(json5Hidden, { ws: join(cwd, 'lib', 'index.js'), orig: join(pkgDir('json5', '2.'), 'lib', 'index.js') })),
  },
  {
    id: 'complex-kanban-cli',
    category: 'greenfield app from spec',
    behaviour: 'Builds a multi-module CLI with JSON persistence, undo history, CSV export, validation and exit codes from a spec, plus its own tests; graded end to end in temp dirs',
    timeoutMs: 45 * MIN,
    files: { 'SPEC.md': kanbanSpec, 'package.json': '{ "name": "kb", "private": true, "type": "module", "scripts": { "test": "node --test" } }\n' },
    prompt: 'Build the CLI described in SPEC.md. Follow the spec exactly (output text, exit codes, file handling) and write the tests it asks for.',
    verify: kanbanVerify,
  },
  {
    id: 'complex-py-port',
    category: 'cross-language port',
    behaviour: 'Ports a ~420-line Python template engine to JavaScript with the same API; hidden differential against the Python original on 160 generated inputs incl. errors',
    timeoutMs: 45 * MIN,
    files: { 'tmpl.py': TMPL_PY, 'TEMPLATES.md': tmplDoc, 'test_tmpl.py': tmplTestPy, 'package.json': '{ "name": "minitmpl", "private": true, "type": "module" }\n' },
    prompt: "port tmpl.py to javascript: tmpl.js, ES module, no deps, exporting render(template, context) and TemplateError (an Error subclass). same behaviour as the python version for every input, including the exact error messages and the python-specific string semantics. the python is the source of truth, TEMPLATES.md is the overview. add a few tests of your own.",
    verify: tmplVerify,
  },
  {
    id: 'complex-refactor-shared',
    category: 'refactor at scale',
    behaviour: 'Extracts three duplicated helpers (with behaviour-preserving variants) from 11 of 15 modules into src/shared and renames a function used across 10 files, tests and docs',
    timeoutMs: 35 * MIN,
    files: refactorFiles,
    prompt: 'Cleanup in this repo: the slug, money-formatting and email-validation helpers are copy-pasted across a bunch of modules. Pull each into one shared implementation under src/shared/ and make every module use it. Also rename fetchUserRecord to getUser everywhere (code, tests, docs). Behaviour must not change at all, including the places where the copies are not quite identical.',
    verify: refactorVerify,
  },
  {
    id: 'complex-pipeline-debug',
    category: 'debugging a failing pipeline',
    behaviour: 'Diagnoses three interacting faults (UTF-8 BOM breaking a column, config precedence that drops the Latin-1 setting and window size, an off-by-one trailing window) from a visible symptom; hidden runs on fresh data',
    timeoutMs: 35 * MIN,
    files: pipelineFiles,
    prompt: "out/report.json (node run.js) is wrong. the averages don't match what we get in the spreadsheet and the sensor names come out garbled. README describes what it should compute. fix the pipeline, not the data or the output.",
    verify: pipelineVerify,
  },
  {
    id: 'complex-taskq-spec',
    category: 'long-horizon spec',
    behaviour: 'Implements a ten-item spec touching nine files (priorities, backoff, dead state, store migration, CLI flags, deprecation, release notes); hidden per-item checks, pass needs 10/10',
    timeoutMs: 45 * MIN,
    files: taskqFiles,
    prompt: 'Implement everything in SPEC.md (taskq 2.0). All ten items, keep the tests passing.',
    verify: taskqVerify,
  },
  {
    id: 'complex-dedupe-perf',
    category: 'performance + correctness',
    behaviour: 'Replaces an O(n^2) non-transitive grouping with a near-linear union-find, fixes a normalisation bug against the doc comment; hidden edge cases plus a 200k-record time budget',
    timeoutMs: 30 * MIN,
    files: dedupeFiles,
    prompt: "groupDuplicates never finishes on the 200k-record customer export (node bench.js), it needs to run in about a second. ops also say some obvious duplicates end up in separate groups or not grouped at all. make it fast and make it match what the doc comments say.",
    verify: dedupeVerify,
  },
]
