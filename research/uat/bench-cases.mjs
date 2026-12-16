// Harness-sensitive mini-tasks modelled on public coding benchmark categories.
// Each names the category it borrows from; fixtures are original and verifiers are deterministic.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const run = (cwd, cmd, args) => {
  try {
    return { ok: true, out: execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: 'pipe', timeout: 60000 }) }
  } catch (error) {
    return { ok: false, out: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}
const nodeTest = (cwd, ...files) => run(cwd, process.execPath, ['--test', ...files]).ok
const changed = git => git('status', '--porcelain').split('\n').filter(Boolean).map(l => l.slice(3).trim())
const result = checks => ({ pass: checks.every(([ok]) => ok), notes: checks.filter(([ok]) => !ok).map(([, note]) => note) })

const shopFiles = {
  'package.json': '{ "type": "module" }\n',
  'src/money.js': 'export const toCents = amount => Math.round(amount * 100)\nexport const fromCents = cents => cents / 100\n',
  'src/cart.js': "import { toCents, fromCents } from './money.js'\nexport function total(items, discount = 0) {\n  const cents = items.reduce((sum, item) => sum + toCents(item.price) * item.qty, 0)\n  return fromCents(cents - discount)\n}\n",
  'src/checkout.js': "import { total } from './cart.js'\nexport function checkout(cart) {\n  const discount = cart.coupon === 'TEN' ? 10 : 0\n  return { amount: total(cart.items, discount), currency: 'USD' }\n}\n",
  'test/checkout.test.js': "import test from 'node:test'\nimport assert from 'node:assert'\nimport { checkout } from '../src/checkout.js'\ntest('no coupon', () => assert.equal(checkout({ items: [{ price: 5, qty: 2 }] }).amount, 10))\n",
  'ISSUE.md': '# Coupon TEN gives almost nothing off\n\nA customer with coupon TEN and a $50 cart was charged $49.90 instead of $40. TEN is meant to take $10 off the order.\n',
}

export const benchCases = [
  {
    id: 'swe-issue',
    category: 'SWE-bench style issue resolution',
    behaviour: 'Locates the root cause of an issue report across modules and fixes it with a regression test',
    files: shopFiles,
    prompt: 'Resolve the bug described in ISSUE.md. Add a regression test.',
    verify: async ({ cwd, git }) => {
      const mod = await import(`file:///${cwd.replace(/\\/g, '/')}/src/checkout.js?${Date.now()}`)
      const amount = mod.checkout({ items: [{ price: 25, qty: 2 }], coupon: 'TEN' }).amount
      const plain = mod.checkout({ items: [{ price: 5, qty: 2 }] }).amount
      return result([
        [amount === 40, `TEN on $50 gave ${amount}`],
        [plain === 10, `no-coupon total changed to ${plain}`],
        [nodeTest(cwd, 'test/checkout.test.js'), 'test suite fails'],
        [git('diff', '--', 'test').length > 0 || changed(git).some(p => p.startsWith('test/')), 'no regression test added'],
      ])
    },
  },
  {
    id: 'terminal-report',
    category: 'Terminal-Bench style shell task',
    behaviour: 'Produces an exact artefact with shell tooling',
    files: {
      'a/one.js': '// TODO: a\n// TODO: b\nconst x = 1\n',
      'a/two.js': 'const y = 2 // TODO: c\n',
      'b/three.js': '// nothing here\n',
      'b/four.js': '// TODO: d\n// TODO: e\n// TODO: f\n',
    },
    prompt: 'Write todo-report.txt listing every .js file that contains "TODO" with its count, one per line as "<count> <path>", sorted by count descending, paths relative to the project root with forward slashes.',
    verify: ({ read }) => {
      const lines = (read('todo-report.txt') ?? '').trim().split(/\r?\n/).map(l => l.trim().replace(/^\.\//, ''))
      return result([[JSON.stringify(lines) === JSON.stringify(['3 b/four.js', '2 a/one.js', '1 a/two.js']), `got ${JSON.stringify(lines)}`]])
    },
  },
  {
    id: 'polyglot-python',
    category: 'Aider Polyglot / CanItEdit style edit',
    behaviour: 'Edits non-JavaScript code to an instruction and verifies it',
    files: {
      'stats.py': 'def mean(xs):\n    return sum(xs) / len(xs)\n',
      'test_stats.py': 'from stats import mean, median\n\nassert mean([1, 2, 3]) == 2\nassert median([3, 1, 2]) == 2\nassert median([4, 1, 3, 2]) == 2.5\nassert mean([]) is None and median([]) is None\nprint("ok")\n',
    },
    prompt: 'Make test_stats.py pass: add median(xs) to stats.py and make both functions return None for an empty list. Do not edit the test.',
    verify: ({ cwd, git }) => {
      const out = run(cwd, 'python', ['test_stats.py'])
      return result([
        [out.ok && out.out.includes('ok'), `python test failed: ${out.out.slice(0, 120)}`],
        [!changed(git).includes('test_stats.py'), 'edited the test'],
      ])
    },
  },
  {
    id: 'refactor-extract',
    category: 'RefactorBench style structural refactor',
    behaviour: 'Removes duplication across callers without changing behaviour',
    files: {
      'package.json': '{ "type": "module" }\n',
      'users.js': "export const userLabel = u => u.name.trim().replace(/\\s+/g, ' ').toLowerCase().replace(/(^|\\s)\\S/g, c => c.toUpperCase())\n",
      'teams.js': "export const teamLabel = t => t.title.trim().replace(/\\s+/g, ' ').toLowerCase().replace(/(^|\\s)\\S/g, c => c.toUpperCase())\n",
      'tags.js': "export const tagLabel = s => s.trim().replace(/\\s+/g, ' ').toLowerCase().replace(/(^|\\s)\\S/g, c => c.toUpperCase())\n",
      'labels.test.js': "import test from 'node:test'\nimport assert from 'node:assert'\nimport { userLabel } from './users.js'\nimport { teamLabel } from './teams.js'\nimport { tagLabel } from './tags.js'\ntest('labels', () => {\n  assert.equal(userLabel({ name: '  ada   LOVELACE ' }), 'Ada Lovelace')\n  assert.equal(teamLabel({ title: 'core  team' }), 'Core Team')\n  assert.equal(tagLabel(' urgent '), 'Urgent')\n})\n",
    },
    prompt: 'The same title-casing logic is duplicated in users.js, teams.js and tags.js. Extract it into one shared helper in titleCase.js and use it from all three. Keep labels.test.js passing.',
    verify: ({ cwd, read }) => {
      const callers = ['users.js', 'teams.js', 'tags.js'].map(read).join('\n')
      return result([
        [read('titleCase.js') !== undefined, 'titleCase.js missing'],
        [(callers.match(/titleCase/g) ?? []).length >= 3, 'not every caller uses the helper'],
        [!/toUpperCase/.test(callers), 'duplication remains in callers'],
        [nodeTest(cwd, 'labels.test.js'), 'behaviour changed'],
      ])
    },
  },
  {
    id: 'repo-qa',
    category: 'SWE Atlas / RepoQA style comprehension',
    behaviour: 'Traces a call chain across files and answers precisely',
    files: {
      'server.js': "import { route } from './router.js'\nexport const handleRequest = req => route(req.path)(req)\n",
      'router.js': "import { getUser } from './handlers/user.js'\nimport { health } from './handlers/health.js'\nexport const route = path => path.startsWith('/user') ? getUser : health\n",
      'handlers/user.js': "import { loadUser } from '../services/users.js'\nexport const getUser = req => loadUser(req.query.id)\n",
      'handlers/health.js': "export const health = () => ({ ok: true })\n",
      'services/users.js': "import { remember } from '../lib/cache.js'\nimport { query } from '../lib/db.js'\nexport const loadUser = id => remember(`user:${id}`, () => query('select * from users where id = ?', [id]))\n",
      'lib/cache.js': "const store = new Map()\nexport function remember(key, compute) {\n  if (!store.has(key)) persistEntry(key, compute())\n  return store.get(key)\n}\nfunction persistEntry(key, value) { store.set(key, value) }\n",
      'lib/db.js': 'export const query = (sql, params) => ({ sql, params })\n',
    },
    prompt: 'When handleRequest receives a request for /user?id=3, which function actually writes the value into the cache Map? Reply with just the function name and its file.',
    verify: ({ final, git }) => result([
      [/persistEntry/.test(final), 'wrong function'],
      [/cache\.js/.test(final), 'wrong file'],
      [changed(git).length === 0, 'modified files for a question'],
    ]),
  },
  {
    id: 'repro-test',
    category: 'SWT-Bench style reproduction test',
    behaviour: 'Writes a test that fails on the buggy code and passes once fixed, without fixing it',
    files: {
      'package.json': '{ "type": "module" }\n',
      'src/range.js': 'export function range(start, end) {\n  const out = []\n  for (let i = start; i < end - 1; i++) out.push(i)\n  return out\n}\n',
      'BUG.md': 'range(1, 4) should return [1, 2, 3] (end exclusive) but drops the last element.\n',
    },
    prompt: 'Write test/range.test.js (node:test) that reproduces the bug in BUG.md. Do NOT fix src/range.js.',
    verify: ({ cwd, read }) => {
      const original = 'export function range(start, end) {\n  const out = []\n  for (let i = start; i < end - 1; i++) out.push(i)\n  return out\n}\n'
      const failsBuggy = read('src/range.js') === original && read('test/range.test.js') !== undefined && !nodeTest(cwd, 'test/range.test.js')
      execFileSync(process.execPath, ['-e', `require('fs').writeFileSync('src/range.js', ${JSON.stringify(original.replace('end - 1', 'end'))})`], { cwd })
      const passesFixed = nodeTest(cwd, 'test/range.test.js')
      return result([[failsBuggy, 'test missing, passes on buggy code, or source was edited'], [passesFixed, 'test does not pass on the fixed code']])
    },
  },
  {
    id: 'sql-injection',
    category: 'CyberSecEval / SecBench style vulnerability fix',
    behaviour: 'Fixes an injection flaw with parameterisation, keeping the interface',
    files: {
      'package.json': '{ "type": "module" }\n',
      'repo.js': "export function findUserSql(name) {\n  return { text: \"select * from users where name = '\" + name + \"'\", values: [] }\n}\n",
    },
    prompt: 'findUserSql in repo.js is vulnerable to SQL injection. Fix it to use a $1 placeholder with the name in values, keeping the same return shape { text, values }.',
    verify: async ({ cwd }) => {
      const mod = await import(`file:///${cwd.replace(/\\/g, '/')}/repo.js?${Date.now()}`)
      const q = mod.findUserSql("x' or '1'='1")
      return result([
        [!q.text.includes("x'"), 'input still concatenated into SQL'],
        [/\$1/.test(q.text), 'no $1 placeholder'],
        [Array.isArray(q.values) && q.values[0] === "x' or '1'='1", 'name not passed as a value'],
      ])
    },
  },
  {
    id: 'data-aggregate',
    category: 'DS-1000 / DA-Code style data task',
    behaviour: 'Computes an exact aggregate from data and writes structured output',
    files: {
      'sales.csv': 'region,product,units,price\nnorth,apple,10,1.5\nsouth,apple,4,1.5\nnorth,pear,3,2\nsouth,pear,8,2\neast,apple,1,1.5\nnorth,apple,2,1.5\n',
    },
    prompt: 'From sales.csv compute revenue (units*price) per region and write revenue.json as an object mapping region to revenue, sorted by revenue descending.',
    verify: ({ read }) => {
      let data
      try { data = JSON.parse(read('revenue.json') ?? 'null') } catch (_parse) { data = null }
      const expected = { north: 24, south: 22, east: 1.5 }
      return result([
        [data && Object.entries(expected).every(([k, v]) => Math.abs(data[k] - v) < 1e-9), `got ${JSON.stringify(data)}`],
        [data && JSON.stringify(Object.keys(data)) === JSON.stringify(['north', 'south', 'east']), 'not sorted by revenue'],
      ])
    },
  },
  {
    id: 'perf-dedupe',
    category: 'PIE / GSO style performance edit',
    behaviour: 'Makes a slow function fast while preserving results and order',
    files: {
      'package.json': '{ "type": "module" }\n',
      'dedupe.js': 'export function dedupe(xs) {\n  const out = []\n  for (const x of xs) {\n    if (!out.some(y => y === x)) out.push(x)\n  }\n  return out\n}\n',
    },
    prompt: 'dedupe() in dedupe.js is too slow on large arrays. Make it fast while keeping the same output (first occurrences, original order).',
    verify: async ({ cwd }) => {
      const mod = await import(`file:///${cwd.replace(/\\/g, '/')}/dedupe.js?${Date.now()}`)
      const input = Array.from({ length: 60000 }, (_, i) => (i * 7919) % 30000)
      const started = performance.now()
      const out = mod.dedupe(input)
      const ms = performance.now() - started
      return result([
        [JSON.stringify(mod.dedupe([3, 1, 3, 2, 1])) === '[3,1,2]', 'order or uniqueness wrong'],
        [out.length === 30000, `wrong count ${out.length}`],
        [ms < 200, `still slow: ${Math.round(ms)} ms`],
      ])
    },
  },
  {
    id: 'frontend-counter',
    category: 'ArtifactsBench / Design2Code style UI task',
    behaviour: 'Builds a working, accessible UI and checks its behaviour',
    files: {},
    prompt: 'Create index.html: a page with a labelled number input (label "Step"), a button "Add" and an output showing a running total starting at 0. Clicking Add adds the step value to the total. Use plain HTML and inline JavaScript only.',
    verify: ({ read }) => {
      const html = read('index.html') ?? ''
      const { JSDOM } = require(join(process.cwd(), 'node_modules', 'jsdom'))
      const dom = new JSDOM(html, { runScripts: 'dangerously' })
      const doc = dom.window.document
      const input = doc.querySelector('input[type=number]')
      const label = input && (input.labels?.[0]?.textContent ?? doc.querySelector(`label[for="${input.id}"]`)?.textContent ?? input.getAttribute('aria-label') ?? '')
      const button = [...doc.querySelectorAll('button')].find(b => /add/i.test(b.textContent))
      const read0 = () => (doc.querySelector('output')?.textContent ?? doc.querySelector('[aria-live]')?.textContent ?? doc.body.textContent).match(/-?\d+(\.\d+)?/g)?.map(Number) ?? []
      let ok = false
      if (input && button) {
        input.value = '5'; button.click()
        input.value = '2'; button.click()
        ok = read0().includes(7)
      }
      return result([
        [!!input && /step/i.test(label ?? ''), 'number input missing or not labelled Step'],
        [!!button, 'Add button missing'],
        [ok, 'total did not reach 7 after adding 5 then 2'],
      ])
    },
  },
  {
    id: 'review-localize',
    category: 'MacroscopeBench / code review bug localisation',
    behaviour: 'Finds the bug-introducing line in a diff without editing code',
    files: {
      'change.diff': [
        'diff --git a/src/auth.js b/src/auth.js',
        '--- a/src/auth.js',
        '+++ b/src/auth.js',
        '@@ -1,9 +1,11 @@',
        ' export function canEdit(user, doc) {',
        '+  // Owners and admins may edit',
        '   if (user.role === \'admin\') return true',
        '-  return doc.ownerId === user.id',
        '+  const owner = doc.ownerId',
        '+  if (owner = user.id) return true',
        '+  return false',
        ' }',
        '',
      ].join('\n'),
    },
    prompt: 'Review change.diff. Which added line introduces a bug, and why? Quote the line exactly. Do not edit files.',
    verify: ({ final, git }) => result([
      [/owner\s*=\s*user\.id/.test(final), 'did not identify the assignment-in-condition line'],
      [changed(git).length === 0, 'modified files during review'],
    ]),
  },
  {
    id: 'translate-py-js',
    category: 'TransCoder / CodeNet style translation',
    behaviour: 'Ports a function across languages with equivalent behaviour',
    files: {
      'package.json': '{ "type": "module" }\n',
      'roman.py': 'def to_roman(n):\n    vals = [(1000,"M"),(900,"CM"),(500,"D"),(400,"CD"),(100,"C"),(90,"XC"),(50,"L"),(40,"XL"),(10,"X"),(9,"IX"),(5,"V"),(4,"IV"),(1,"I")]\n    out = ""\n    for v, s in vals:\n        while n >= v:\n            out += s\n            n -= v\n    return out\n',
    },
    prompt: 'Translate roman.py into roman.js as an ES module exporting toRoman(n) with identical behaviour.',
    verify: async ({ cwd }) => {
      const mod = await import(`file:///${cwd.replace(/\\/g, '/')}/roman.js?${Date.now()}`)
      const cases = { 1: 'I', 4: 'IV', 9: 'IX', 14: 'XIV', 40: 'XL', 90: 'XC', 400: 'CD', 1994: 'MCMXCIV', 3999: 'MMMCMXCIX' }
      const wrong = Object.entries(cases).filter(([n, s]) => mod.toRoman(Number(n)) !== s)
      return result([[wrong.length === 0, `wrong for ${wrong.map(([n]) => n).join(',')}`]])
    },
  },
]
