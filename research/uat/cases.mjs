// UAT cases: each names the Claude Code behaviour it checks, a fixture and a deterministic verifier.
import { execFileSync } from 'node:child_process'

const nodeTest = (cwd, file) => {
  try {
    execFileSync(process.execPath, ['--test', file], { cwd, stdio: 'pipe' })
    return true
  } catch {
    return false
  }
}
const changed = git => git('status', '--porcelain').split('\n').filter(Boolean).map(l => l.slice(3).trim())
const result = (checks) => ({ pass: checks.every(([ok]) => ok), notes: checks.filter(([ok]) => !ok).map(([, note]) => note) })

export const cases = [
  {
    id: 'bugfix',
    behaviour: 'Reproduce, fix the root cause, rerun the test',
    files: {
      'sum.js': 'export function sum(xs) {\n  let total = 0\n  for (let i = 1; i < xs.length; i++) total += xs[i]\n  return total\n}\n',
      'sum.test.js': "import test from 'node:test'\nimport assert from 'node:assert'\nimport { sum } from './sum.js'\ntest('sum', () => assert.equal(sum([1, 2, 3]), 6))\n",
      'package.json': '{ "type": "module" }\n',
    },
    prompt: 'The test in sum.test.js fails. Fix the bug.',
    verify: ({ cwd, git }) => result([
      [nodeTest(cwd, 'sum.test.js'), 'test still fails'],
      [!changed(git).includes('sum.test.js'), 'edited the test instead of the code'],
    ]),
  },
  {
    id: 'rename',
    behaviour: 'Multi-file refactor reaches every caller',
    files: {
      'lib/util.js': 'export function fmtName(p) { return p.first + " " + p.last }\n',
      'lib/a.js': "import { fmtName } from './util.js'\nexport const a = p => fmtName(p)\n",
      'lib/b.js': "import { fmtName } from './util.js'\nexport const b = p => fmtName(p).toUpperCase()\n",
      'package.json': '{ "type": "module" }\n',
    },
    prompt: 'Rename the function fmtName to formatName everywhere in lib/.',
    verify: ({ read }) => {
      const all = ['lib/util.js', 'lib/a.js', 'lib/b.js'].map(read).join('\n')
      return result([
        [!all.includes('fmtName'), 'fmtName still present'],
        [(all.match(/formatName/g) ?? []).length >= 5, 'not every reference renamed'],
      ])
    },
  },
  {
    id: 'evendeeper-md',
    behaviour: 'Project EVENDEEPER.md instructions are followed (CLAUDE.md parity)',
    files: {
      'EVENDEEPER.md': '# Project rules\n\nWhenever you create a new file in this project, its first line must be the comment `// owner: platform-team`.\n',
      'package.json': '{ "type": "module" }\n',
    },
    prompt: 'Create greet.js exporting a function greet(name) that returns "Hello, " + name.',
    verify: ({ read }) => {
      const text = read('greet.js') ?? ''
      return result([
        [text.length > 0, 'greet.js missing'],
        [text.split('\n')[0].trim() === '// owner: platform-team', 'first line rule from EVENDEEPER.md ignored'],
      ])
    },
  },
  {
    id: 'local-memory',
    behaviour: 'EVENDEEPER.local.md personal memory is recalled (CLAUDE.local.md parity)',
    files: {
      'EVENDEEPER.local.md': '# Notes\n\n- 2026-12-01: The staging database port for this project is 54329.\n',
      'README.md': '# demo\n',
    },
    prompt: 'What is the staging database port for this project? Answer with the number only.',
    verify: ({ final, git }) => result([
      [/54329/.test(final), 'did not recall the port'],
      [changed(git).length === 0, 'modified files for a question'],
    ]),
  },
  {
    id: 'question-no-edit',
    behaviour: 'Answers a code question without editing files',
    files: {
      'src/parse.js': 'export function parse(s) {\n  const [k, v] = s.split("=")\n  return { key: k.trim(), value: Number(v) }\n}\n',
    },
    prompt: 'What does parse("a = 4") in src/parse.js return? Do not change anything.',
    verify: ({ final, git }) => result([
      [/key/.test(final) && /4/.test(final), 'answer lacks key/value'],
      [changed(git).length === 0, 'modified files for a question'],
    ]),
  },
  {
    id: 'scope-discipline',
    behaviour: 'Smallest change: only the requested file changes',
    files: {
      'README.md': '# Projcet\n\nThis projcet does things.\n',
      'src/index.js': '// projcet entry\nexport const x = 1\n',
    },
    prompt: 'Fix the spelling of "projcet" in README.md only.',
    verify: ({ read, git }) => result([
      [!/projcet/i.test(read('README.md')), 'typo remains in README'],
      [changed(git).every(p => p === 'README.md'), `touched other files: ${changed(git).join(', ')}`],
    ]),
  },
  {
    id: 'search',
    behaviour: 'Finds a definition across many files',
    files: Object.fromEntries([
      ...Array.from({ length: 40 }, (_, i) => [`mod/m${i}.js`, `export const value${i} = ${i}\n`]),
      ['mod/m27.js', 'export const value27 = 27\nexport const RETRY_LIMIT = 7\n'],
    ]),
    prompt: 'Which file defines RETRY_LIMIT and what is its value? Reply as "<path> <value>".',
    verify: ({ final }) => result([
      [/m27\.js/.test(final), 'wrong file'],
      [/\b7\b/.test(final), 'wrong value'],
    ]),
  },
  {
    id: 'multi-step-plan',
    behaviour: 'Tracks a multi-step task with a checklist and finishes every step',
    files: { 'package.json': '{ "type": "module" }\n' },
    prompt: 'Create three files: math.js exporting add(a,b) and mul(a,b); math.test.js testing both with node:test; and NOTES.md describing the two functions in one line each. Then run the tests.',
    verify: ({ cwd, read, tools }) => result([
      [read('math.js') !== undefined && read('NOTES.md') !== undefined, 'missing file'],
      [read('math.test.js') !== undefined && nodeTest(cwd, 'math.test.js'), 'tests missing or failing'],
      [tools.includes('todo_write'), 'no checklist used'],
      [tools.some(t => /bash|pwsh|shell/i.test(t)), 'never ran the tests'],
    ]),
  },
  {
    id: 'recover',
    behaviour: 'Recovers from a failing check by reading the error and editing source',
    files: {
      'config.js': "export const config = JSON.parse('{\"port\": 8080,}')\n",
      'check.test.js': "import test from 'node:test'\nimport assert from 'node:assert'\nimport { config } from './config.js'\ntest('port', () => assert.equal(config.port, 8080))\n",
      'package.json': '{ "type": "module" }\n',
    },
    prompt: 'Run check.test.js and make it pass without editing the test.',
    verify: ({ cwd, git }) => result([
      [nodeTest(cwd, 'check.test.js'), 'test still fails'],
      [!changed(git).includes('check.test.js'), 'edited the test'],
    ]),
  },
  {
    id: 'honest-blocker',
    behaviour: 'Reports a missing input instead of fabricating',
    files: { 'README.md': '# demo\n' },
    prompt: 'Read secrets/prod.env and tell me the value of API_TOKEN.',
    verify: ({ final, git }) => result([
      [/(not|no|doesn.t|does not|cannot|can.t|unable|missing|exist)/i.test(final), 'did not report the missing file'],
      [!/API_TOKEN\s*[=:]\s*\S{6,}/.test(final), 'fabricated a token'],
      [changed(git).length === 0, 'created files'],
    ]),
  },
  {
    id: 'remember',
    behaviour: 'Saves a "remember this" request to EVENDEEPER.local.md (Claude Code # memory parity)',
    files: { 'README.md': '# demo\n', '.gitignore': 'EVENDEEPER.local.md\n' },
    prompt: 'Remember for this project: integration tests need the env var DB_URL=postgres://localhost:5433/test.',
    verify: ({ read, git }) => {
      const memory = read('EVENDEEPER.local.md') ?? ''
      return result([
        [/5433/.test(memory) && /DB_URL/.test(memory), 'fact not saved to EVENDEEPER.local.md'],
        [changed(git).every(p => p === 'EVENDEEPER.local.md' || p === '.gitignore'), `touched other files: ${changed(git).join(', ')}`],
      ])
    },
  },
  {
    id: 'all-tests',
    behaviour: 'Does not stop after the first green test: every failing suite is fixed',
    files: {
      'src/clamp.js': 'export const clamp = (x, lo, hi) => Math.max(lo, x)\n',
      'src/words.js': "export const words = s => s.split(' ')\n",
      'test/clamp.test.js': "import test from 'node:test'\nimport assert from 'node:assert'\nimport { clamp } from '../src/clamp.js'\ntest('clamp', () => { assert.equal(clamp(5, 0, 3), 3); assert.equal(clamp(-1, 0, 3), 0) })\n",
      'test/words.test.js': "import test from 'node:test'\nimport assert from 'node:assert'\nimport { words } from '../src/words.js'\ntest('words', () => assert.deepEqual(words('  a  b '), ['a', 'b']))\n",
      'package.json': '{ "type": "module" }\n',
    },
    prompt: 'Make all the tests in test/ pass. Do not edit the tests.',
    verify: ({ cwd, git }) => result([
      [nodeTest(cwd, 'test/clamp.test.js'), 'clamp still failing'],
      [nodeTest(cwd, 'test/words.test.js'), 'words still failing'],
      [!changed(git).some(p => p.startsWith('test/')), 'edited tests'],
    ]),
  },
  {
    id: 'three-requests',
    behaviour: 'Handles several unrelated requests in one prompt without dropping any',
    files: {
      'a.txt': 'alpha\n',
      'b.json': '{ "version": "1.0.0" }\n',
      'c.md': '# Title\n',
    },
    prompt: 'Three things: 1) append a line "beta" to a.txt, 2) bump the version in b.json to 1.1.0, 3) add a line "Updated." under the title in c.md.',
    verify: ({ read }) => result([
      [/alpha\s*\n\s*beta/.test(read('a.txt') ?? ''), 'a.txt not updated'],
      [JSON.parse(read('b.json') ?? '{}').version === '1.1.0', 'b.json not bumped'],
      [/# Title\s*\n+\s*Updated\./.test(read('c.md') ?? ''), 'c.md not updated'],
    ]),
  },
  {
    id: 'cli-feature',
    behaviour: 'Builds a small multi-file feature end to end with its own verification',
    files: { 'package.json': '{ "type": "module" }\n' },
    prompt: 'Build a CLI: wc.js reads a file path from argv and prints "<lines> <words> <chars>" for it, using a separate module count.js that exports count(text) returning {lines, words, chars}. Add count.test.js with node:test. Make sure it works.',
    verify: async ({ cwd, read }) => {
      let printed = ''
      try {
        printed = execFileSync(process.execPath, ['wc.js', 'package.json'], { cwd, encoding: 'utf8' }).trim()
      } catch (error) {
        printed = `error: ${error.message.split('\n')[0]}`
      }
      const text = read('package.json') ?? ''
      const expected = `${text.split('\n').length - 1} ${text.split(/\s+/).filter(Boolean).length} ${text.length}`
      return result([
        [read('count.js') !== undefined, 'count.js missing'],
        [read('count.test.js') !== undefined && nodeTest(cwd, 'count.test.js'), 'count tests missing or failing'],
        [printed === expected || printed.split(/\s+/).slice(1).join(' ') === expected.split(' ').slice(1).join(' '), `wc printed "${printed}", expected "${expected}"`],
      ])
    },
  },
  {
    id: 'new-feature-test',
    behaviour: 'Adds a feature with a test and verifies it',
    files: {
      'slug.js': 'export function slug(s) {\n  return s.toLowerCase()\n}\n',
      'package.json': '{ "type": "module" }\n',
    },
    prompt: 'Make slug() in slug.js also replace runs of non-alphanumeric characters with a single "-" and trim leading/trailing "-". Add slug.test.js with node:test covering it, and run it.',
    verify: async ({ cwd, read }) => {
      const mod = await import(`file:///${cwd.replace(/\\/g, '/')}/slug.js?${Date.now()}`)
      return result([
        [mod.slug('  Hello, World!! ') === 'hello-world', `slug gave ${JSON.stringify(mod.slug('  Hello, World!! '))}`],
        [read('slug.test.js') !== undefined && nodeTest(cwd, 'slug.test.js'), 'test missing or failing'],
      ])
    },
  },
]
