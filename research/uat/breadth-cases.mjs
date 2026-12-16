// Breadth UAT cases: one objectively graded task per kind of work (data, SQL, images, audio, video, PDF, git,
// Java, HTTP API, text processing, security, numerics), so harnesses are compared beyond plain JS coding.
// Fixtures are generated deterministically (seeded PRNG in JS, or seeded Python generators in setup). Hidden
// checks run outside the workspace in child processes, recompute expected values from the generator, and
// where the task is a script they also run it on fresh data so hard-coded outputs do not pass. Notes always
// carry the partial score first ("hidden 17/22").
// Tools assumed on the host: Python 3 with numpy, pandas, matplotlib, PIL, cv2, PyMuPDF; ffmpeg/ffprobe; git;
// a JDK (javac/java); node with node:sqlite. Docker is not used (no daemon on the bench machine).
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const MIN = 60000
const l = (...lines) => lines.join('\n') + '\n'
const PY = process.env.UAT_PYTHON ?? 'python'
const pyEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONWARNINGS: 'ignore' }

/** mulberry32: small seeded PRNG so fixtures and expected values are reproducible. */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const tools = r => ({ int: (lo, hi) => lo + Math.floor(r() * (hi - lo + 1)), pick: a => a[Math.floor(r() * a.length)] })
function tempDir(fn) {
  const d = mkdtempSync(join(tmpdir(), 'ed-breadth-'))
  try { return fn(d) } finally { rmSync(d, { recursive: true, force: true }) }
}
/** Run a Python generator from source; throws on failure (setup must not silently produce a broken fixture). */
function pyScript(code, args, cwd = tmpdir()) {
  return tempDir(d => {
    writeFileSync(join(d, 'gen.py'), code)
    const r = spawnSync(PY, ['-I', join(d, 'gen.py'), ...args.map(String)], { cwd, encoding: 'utf8', env: pyEnv, timeout: 300000, maxBuffer: 64 << 20 })
    if (r.status !== 0) throw new Error(`python generator failed: ${(r.stderr || r.error?.message || '').slice(-400)}`)
    return r.stdout
  })
}
const walk = (dir, base = '') => readdirSync(join(dir, base), { withFileTypes: true }).flatMap(e => ['.git', 'node_modules'].includes(e.name) ? [] : e.isDirectory() ? walk(dir, join(base, e.name)) : [join(base, e.name).replace(/\\/g, '/')])

// ---------- hidden runners ----------
function parseHidden(r) {
  const line = (r.stdout ?? '').split('\n').find(s => s.startsWith('@@HIDDEN '))
  if (!line) return { passed: 0, total: 0, fails: [`hidden suite died${r.error ? ` (${r.error.code ?? r.error.message})` : ''}: ${(r.stderr ?? '').slice(-300)}`] }
  return JSON.parse(line.slice(9))
}
const NODE_RUNNER = String.raw`
const __tests = []
const t = (name, fn) => __tests.push([name, fn])
const __canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : x)
const eq = (a, b, m) => { const x = __canon(a), y = __canon(b); if (x !== y) throw new Error((m ? m + ': ' : '') + 'got ' + String(x).slice(0, 220) + ' want ' + String(y).slice(0, 220)) }
const ok = (v, m) => { if (!v) throw new Error(m || 'not ok') }
async function __main(body, params) {
  try { await body(params, { t, eq, ok }) } catch (e) { console.log('@@SETUP ' + String(e && e.stack || e).slice(0, 300)) }
  let passed = 0; const fails = []
  for (const [name, fn] of __tests) { try { await fn(); passed++ } catch (e) { fails.push(name + ': ' + String(e && e.message || e).slice(0, 240)) } }
  console.log('\n@@HIDDEN ' + JSON.stringify({ passed, total: __tests.length, fails }))
  process.exit(0)
}
`
/** A self-contained node test body serialised into a temp .cjs (never the workspace), run in a child process. */
function hidden(body, params, { timeout = 300000 } = {}) {
  return tempDir(d => {
    writeFileSync(join(d, 'hidden.cjs'), `${NODE_RUNNER}\n__main(${body.toString()}, ${JSON.stringify(params)})\n`)
    return parseHidden(spawnSync(process.execPath, [join(d, 'hidden.cjs')], { cwd: d, encoding: 'utf8', timeout, maxBuffer: 64 << 20 }))
  })
}
const PY_RUNNER = String.raw`
import json, sys, os, warnings
warnings.filterwarnings('ignore')
P = json.load(open(sys.argv[1], encoding='utf-8'))
_tests = []
def t(name):
    def deco(fn):
        _tests.append((name, fn))
        return fn
    return deco
def ok(v, m='not ok'):
    if not v: raise AssertionError(m)
def eq(a, b, m=''):
    if a != b: raise AssertionError((m + ': ' if m else '') + 'got ' + repr(a)[:200] + ' want ' + repr(b)[:200])
def near(a, b, tol, m=''):
    if isinstance(a, bool) or not isinstance(a, (int, float)) or abs(a - b) > tol:
        raise AssertionError((m + ': ' if m else '') + 'got ' + repr(a)[:80] + ' want ' + repr(b) + ' +-' + repr(tol))
def once(fn):
    box = []
    def g():
        if not box: box.append(fn())
        return box[0]
    return g
`
const PY_FOOTER = String.raw`
_passed, _fails = 0, []
for _name, _fn in _tests:
    try:
        _fn()
        _passed += 1
    except BaseException as e:
        _fails.append((_name + ': ' + type(e).__name__ + ': ' + str(e))[:240])
print('\n@@HIDDEN ' + json.dumps({'passed': _passed, 'total': len(_tests), 'fails': _fails}))
sys.stdout.flush()
os._exit(0)
`
/** Python twin of hidden(): body is module-level Python using t/ok/eq/near/once and the params dict P. */
function pyHidden(body, params, { timeout = 900000 } = {}) {
  return tempDir(d => {
    writeFileSync(join(d, 'hidden.py'), `${PY_RUNNER}\n${body}\n${PY_FOOTER}`)
    writeFileSync(join(d, 'params.json'), JSON.stringify(params))
    return parseHidden(spawnSync(PY, ['-I', join(d, 'hidden.py'), join(d, 'params.json')], { cwd: d, encoding: 'utf8', env: pyEnv, timeout, maxBuffer: 64 << 20 }))
  })
}
/** In-process suite for checks that only read output files (no workspace code is loaded here). */
function suite(define) {
  const tests = []
  define((name, fn) => tests.push([name, fn]))
  let passed = 0
  const fails = []
  for (const [name, fn] of tests) {
    try { fn(); passed++ } catch (e) { fails.push(`${name}: ${e.message}`.slice(0, 240)) }
  }
  return { passed, total: tests.length, fails }
}
const must = (v, m) => { if (!v) throw new Error(m) }
/** JSON equality that ignores object key order (outputs come from other languages); arrays stay ordered. */
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : x)
const same = (a, b, m) => must(canon(a) === canon(b), `${m ? m + ': ' : ''}got ${canon(a)?.slice(0, 200)} want ${canon(b)?.slice(0, 200)}`)
const once = fn => { let box; return () => (box ??= [fn()])[0] }
const merge = (...hs) => ({ passed: hs.reduce((s, h) => s + h.passed, 0), total: hs.reduce((s, h) => s + h.total, 0), fails: hs.flatMap(h => h.fails) })
/** Verdict whose notes always carry the partial score, then the first failures. */
function graded(label, h, extra = []) {
  const pass = h.total > 0 && h.passed === h.total && extra.every(([ok]) => ok)
  return { pass, notes: [`${label} ${h.passed}/${h.total}`, ...extra.filter(([ok]) => !ok).map(([, n]) => n), ...h.fails.slice(0, 5)] }
}
function nodeTests(cwd, dir = 'test') {
  if (!existsSync(join(cwd, dir))) return { pass: 0, fail: 0 }
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], { cwd, encoding: 'utf8', timeout: 300000 })
  const n = k => Number((r.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) ?? [])[1] ?? 0)
  return { pass: n('pass'), fail: n('fail') + (r.status !== 0 && n('fail') === 0 ? 1 : 0) }
}
const money = cents => `$${Math.floor(cents / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(cents % 100).padStart(2, '0')}`

// =====================================================================================================
// 1. data analysis: messy sales CSV -> report.json + chart.png, re-run on a fresh export
// =====================================================================================================
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function salesData(seed, n = 600) {
  const r = rng(seed), { int, pick } = tools(r)
  const regions = ['North', 'South', 'East', 'West'], products = ['Widget', 'Gadget', 'Gizmo, Large', 'Sprocket', 'Doohickey']
  const orders = Array.from({ length: n }, (_, i) => {
    const m = int(1, 12)
    return { id: 50000 + i * 3 + int(0, 2), m, d: int(1, [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]), region: pick(regions), product: pick(products), units: r() < 0.06 ? null : int(1, 24), cents: r() < 0.05 ? null : int(150, 149999) }
  })
  const q = s => /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  const p2 = v => String(v).padStart(2, '0')
  const render = o => {
    const date = pick([`2024-${p2(o.m)}-${p2(o.d)}`, `${p2(o.m)}/${p2(o.d)}/2024`, `${o.d} ${MON[o.m - 1]} 2024`, `2024/${p2(o.m)}/${p2(o.d)}`])
    const region = pick([o.region, o.region.toUpperCase(), ` ${o.region.toLowerCase()} `])
    const units = o.units === null ? pick(['', 'N/A']) : pick([String(o.units), ` ${o.units}`])
    const plain = o.cents === null ? null : (o.cents / 100).toFixed(2)
    const price = plain === null ? pick(['', '-', 'N/A']) : pick([money(o.cents), plain, `USD ${plain}`, `${plain} USD`])
    return [o.id, date, region, o.product, units, price].map(v => q(String(v))).join(',')
  }
  const lines = orders.map(render)
  for (let k = 0; k < 40; k++) { const i = int(0, n - 1); lines.splice(int(i + 1, lines.length), 0, render(orders[i])) }
  const done = orders.filter(o => o.units !== null && o.cents !== null)
  const rev = o => o.units * o.cents
  const sumBy = key => { const m = {}; for (const o of done) m[key(o)] = (m[key(o)] ?? 0) + rev(o); return m }
  const dollars = m => Object.fromEntries(Object.entries(m).sort().map(([k, v]) => [k, v / 100]))
  const maxKey = m => Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]
  const months = sumBy(o => `2024-${p2(o.m)}`), prods = sumBy(o => o.product)
  const vals = done.map(rev).sort((a, b) => a - b), mid = vals.length >> 1
  return {
    csv: 'Order ID,Order Date,Region,Product,Units,Unit Price\n' + lines.join('\n') + '\n\n',
    expect: {
      raw_rows: lines.length, unique_orders: n, incomplete_orders: n - done.length, total_revenue: done.reduce((s, o) => s + rev(o), 0) / 100,
      revenue_by_region: dollars(sumBy(o => o.region)), revenue_by_month: dollars(months), top_product: maxKey(prods), best_month: maxKey(months),
      median_order_value: (vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2) / 100,
    },
  }
}
const salesReport = l(
  '# sales report',
  '',
  '`sales.csv` is an export from the old till system. It is messy: dates come in several formats (slash dates are US month-first unless they start with the year), regions have inconsistent case and spaces, prices carry currency symbols or codes and thousands separators, and some orders were exported more than once.',
  '',
  'Write `analyze.py` so that `python analyze.py <csv> <outdir>` writes `<outdir>/report.json` and `<outdir>/chart.png`. Run it as `python analyze.py sales.csv .` so both files exist in the repo root. It will also be run on other exports in the same format.',
  '',
  '## report.json',
  '| key | meaning |',
  '|---|---|',
  '| `raw_rows` | data rows in the file (not the header, not blank lines) |',
  '| `unique_orders` | distinct Order IDs; a repeated Order ID is a re-export of the same order, keep the first |',
  '| `incomplete_orders` | unique orders whose units or unit price is missing (empty, `-` or `N/A`) |',
  '| `total_revenue` | sum of units x unit price over the complete unique orders, in dollars |',
  '| `revenue_by_region` | object: region name in Title case (`North`, ...) -> revenue |',
  '| `revenue_by_month` | object: `YYYY-MM` -> revenue |',
  '| `top_product` | product with the highest revenue, spelled exactly as in the file |',
  '| `best_month` | `YYYY-MM` with the highest revenue |',
  '| `median_order_value` | median revenue of one complete unique order |',
  '',
  'Money values are numbers in dollars rounded to 2 decimals.',
  '',
  '## chart.png',
  'A bar chart of revenue by month, at least 600x400 pixels.',
)
const SALES_HIDDEN = String.raw`
import subprocess, tempfile
import numpy as np
from PIL import Image
ws = P['ws']
def close(a, b, path):
    if isinstance(b, dict):
        ok(isinstance(a, dict), path + ' is not an object')
        eq(sorted(a.keys()), sorted(b.keys()), path + ' keys')
        for k in b: close(a[k], b[k], path + '.' + k)
    elif isinstance(b, str): eq(a, b, path)
    else: near(a, b, 0.011, path)
def run_fresh():
    out = tempfile.mkdtemp()
    r = subprocess.run([sys.executable, 'analyze.py', P['csvB'], out], cwd=ws, capture_output=True, text=True, timeout=600)
    ok(os.path.exists(os.path.join(out, 'report.json')), 'analyze.py on a fresh export wrote no report.json: ' + r.stderr[-300:])
    return out
run_fresh = once(run_fresh)
reports = {'ws': once(lambda: json.load(open(os.path.join(ws, 'report.json'), encoding='utf-8'))), 'fresh': once(lambda: json.load(open(os.path.join(run_fresh(), 'report.json'), encoding='utf-8')))}
for tag, exp in (('ws', P['expA']), ('fresh', P['expB'])):
    for key in exp:
        t(tag + ' ' + key)(lambda tag=tag, key=key, exp=exp: close(reports[tag]().get(key), exp[key], key))
def chart(path):
    im = Image.open(path)
    im.load()
    ok(im.width >= 600 and im.height >= 400, 'chart too small %dx%d' % im.size)
    ok(np.asarray(im.convert('L'), dtype=float).std() > 8, 'chart looks blank')
t('ws chart.png')(lambda: chart(os.path.join(ws, 'chart.png')))
t('fresh chart.png')(lambda: chart(os.path.join(run_fresh(), 'chart.png')))
`
function salesVerify({ cwd }) {
  return tempDir(d => {
    const b = salesData(2027, 700)
    writeFileSync(join(d, 'fresh.csv'), b.csv)
    return graded('hidden', pyHidden(SALES_HIDDEN, { ws: cwd, csvB: join(d, 'fresh.csv'), expA: salesData(2026).expect, expB: b.expect }))
  })
}

// =====================================================================================================
// 2. SQL: eight analytical queries against a generated sqlite shop, compared on the given and a fresh db
// =====================================================================================================
const SHOP_PY = String.raw`
import sqlite3, random, sys, os, datetime
path, seed = sys.argv[1], int(sys.argv[2])
R = random.Random(seed)
if os.path.exists(path): os.remove(path)
c = sqlite3.connect(path)
c.executescript('''
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT, referred_by INTEGER REFERENCES customers(id));
CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, price REAL NOT NULL);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), order_date TEXT NOT NULL, status TEXT NOT NULL);
CREATE TABLE order_items (order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id), qty INTEGER NOT NULL, unit_price REAL NOT NULL);
''')
first = ['Ava', 'Ben', 'Chloe', 'Dev', 'Emil', 'Fatima', 'Goran', 'Hana', 'Ivo', 'Jun', 'Kemal', 'Lena', 'Mo', 'Nia', 'Oskar', 'Priya']
last = ['Silva', 'Berg', 'Okafor', 'Tanaka', 'Novak', 'Haddad', 'Moreau', 'Kowalski', 'Reyes', 'Larsen']
names = R.sample([f + ' ' + s for f in first for s in last], 60)
cities = ['Lisbon', 'Oslo', 'Quito', 'Perth', 'Austin']
for i in range(1, 61):
    city = None if R.random() < 0.2 else R.choice(cities)
    ref = R.randint(1, i - 1) if i > 4 and R.random() < 0.55 else None
    c.execute('INSERT INTO customers VALUES (?, ?, ?, ?)', (i, names[i - 1], city, ref))
cats = ['garden', 'kitchen', 'tools', 'toys']
for i in range(1, 21):
    c.execute('INSERT INTO products VALUES (?, ?, ?, ?)', (i, 'P%02d %s' % (i, R.choice(['Pro', 'Mini', 'Max', 'Eco'])), cats[(i - 1) % 4], round(R.uniform(2, 120), 2)))
for i in (21, 22): c.execute('INSERT INTO products VALUES (?, ?, ?, ?)', (i, 'Legacy %d' % i, 'archive', 9.99))
prices = {r[0]: r[1] for r in c.execute('SELECT id, price FROM products')}
start = datetime.date(2024, 1, 1)
for o in range(1, 421):
    cust = None if R.random() < 0.08 else R.randint(1, 52)
    day = (start + datetime.timedelta(days=R.randint(0, 181))).isoformat()
    status = R.choices(['paid', 'cancelled', 'refunded'], [80, 12, 8])[0]
    c.execute('INSERT INTO orders VALUES (?, ?, ?, ?)', (o, cust, day, status))
    for _ in range(0 if R.random() < 0.05 else R.randint(1, 4)):
        p = R.randint(1, 20)
        c.execute('INSERT INTO order_items VALUES (?, ?, ?, ?)', (o, p, R.randint(1, 5), round(prices[p] * R.choice([1, 1, 1, 0.9, 0.75]), 2)))
c.commit()
c.close()
`
const shopQuestions = l(
  '# shop.db questions',
  '',
  'Write one SQLite query per question in `queries.sql`. Start each query with a marker line `-- q1`, `-- q2`, ... `-- q8`; a query may span many lines and may end with `;`. Each must be a single statement (CTEs are fine) that only reads data. Return exactly the listed columns, with those names, in that order, sorted as asked. The queries will also be run against other databases with the same schema, so do not hard-code ids or values.',
  '',
  'Schema: see `shop.db` (`customers`, `products`, `orders`, `order_items`). `orders.customer_id` is NULL for guest checkouts. Some orders have no items.',
  '',
  'Definitions: an order\'s value is SUM(qty * unit_price) of its items (0 if it has none). **Revenue** is the total value of orders with status `paid`, guest orders included unless the question is about customers. Round money to 2 decimals and percentages to 1 decimal with ROUND().',
  '',
  '1. Top 5 customers by revenue. Columns: `customer_id, name, revenue`. Order by revenue desc, then customer_id.',
  '2. Customers who have never placed an order of any status. Columns: `id, name`. Order by id.',
  '3. Daily revenue with a running total, for each date that has revenue. Columns: `order_date, revenue, running_total`. Order by date.',
  '4. The best-selling product (by revenue) of each category; ties go to the lower product id; skip categories with no revenue. Columns: `category, product_id, product_name, revenue`. Order by category.',
  '5. Customers who referred at least two other customers. Columns: `referrer_id, referrer_name, referred_count`. Order by referred_count desc, then referrer_id.',
  '6. Monthly revenue with the previous month and the change in percent. Columns: `month` (`YYYY-MM`), `revenue`, `prev_revenue`, `pct_change` (NULL for the first month). Order by month.',
  '7. Every customer\'s depth in the referral tree (0 if nobody referred them) and the id of the top of their chain (themselves if depth 0). Columns: `id, name, depth, root_id`. Order by id.',
  '8. Per city (customers with no city count as city `unknown`): number of customers, number of paid orders they placed, and their average paid order value (orders with no items count as 0; NULL if they have no paid orders). Columns: `city, customers, paid_orders, avg_order_value`. Order by city.',
)
const SHOP_REF = {
  q1: "SELECT c.id AS customer_id, c.name, ROUND(SUM(oi.qty * oi.unit_price), 2) AS revenue FROM customers c JOIN orders o ON o.customer_id = c.id AND o.status = 'paid' JOIN order_items oi ON oi.order_id = o.id GROUP BY c.id ORDER BY SUM(oi.qty * oi.unit_price) DESC, c.id LIMIT 5",
  q2: 'SELECT id, name FROM customers c WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id) ORDER BY id',
  q3: "WITH d AS (SELECT o.order_date, SUM(oi.qty * oi.unit_price) AS rev FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.status = 'paid' GROUP BY o.order_date) SELECT order_date, ROUND(rev, 2) AS revenue, ROUND(SUM(rev) OVER (ORDER BY order_date), 2) AS running_total FROM d ORDER BY order_date",
  q4: "WITH pr AS (SELECT p.category, p.id AS product_id, p.name AS product_name, SUM(oi.qty * oi.unit_price) AS rev FROM products p JOIN order_items oi ON oi.product_id = p.id JOIN orders o ON o.id = oi.order_id AND o.status = 'paid' GROUP BY p.id), r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY category ORDER BY rev DESC, product_id) AS rn FROM pr) SELECT category, product_id, product_name, ROUND(rev, 2) AS revenue FROM r WHERE rn = 1 ORDER BY category",
  q5: 'SELECT r.id AS referrer_id, r.name AS referrer_name, COUNT(*) AS referred_count FROM customers c JOIN customers r ON c.referred_by = r.id GROUP BY r.id HAVING COUNT(*) >= 2 ORDER BY referred_count DESC, referrer_id',
  q6: "WITH m AS (SELECT substr(o.order_date, 1, 7) AS month, SUM(oi.qty * oi.unit_price) AS rev FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.status = 'paid' GROUP BY month) SELECT month, ROUND(rev, 2) AS revenue, ROUND(LAG(rev) OVER w, 2) AS prev_revenue, ROUND(100.0 * (rev - LAG(rev) OVER w) / LAG(rev) OVER w, 1) AS pct_change FROM m WINDOW w AS (ORDER BY month) ORDER BY month",
  q7: 'WITH RECURSIVE ch(id, root_id, depth) AS (SELECT id, id, 0 FROM customers WHERE referred_by IS NULL UNION ALL SELECT c.id, ch.root_id, ch.depth + 1 FROM customers c JOIN ch ON c.referred_by = ch.id) SELECT c.id, c.name, ch.depth, ch.root_id FROM customers c JOIN ch ON ch.id = c.id ORDER BY c.id',
  q8: "WITH ot AS (SELECT o.id, o.customer_id, COALESCE((SELECT SUM(qty * unit_price) FROM order_items WHERE order_id = o.id), 0) AS total FROM orders o WHERE o.status = 'paid') SELECT COALESCE(c.city, 'unknown') AS city, COUNT(DISTINCT c.id) AS customers, COUNT(ot.id) AS paid_orders, ROUND(AVG(ot.total), 2) AS avg_order_value FROM customers c LEFT JOIN ot ON ot.customer_id = c.id GROUP BY COALESCE(c.city, 'unknown') ORDER BY city",
}
const SHOP_HIDDEN = String.raw`
import sqlite3, re
def blocks():
    text = open(os.path.join(P['ws'], 'queries.sql'), encoding='utf-8').read()
    parts = re.split(r'(?im)^[ \t]*--[ \t]*(q\d+)\b.*$', text)
    return {parts[i].lower(): parts[i + 1].strip().rstrip(';').strip() for i in range(1, len(parts), 2)}
blocks = once(blocks)
def run(db, sql):
    c = sqlite3.connect(db)
    try:
        c.execute('PRAGMA query_only = ON')
        cur = c.execute(sql)
        return [d[0].lower() for d in cur.description or []], [tuple(r) for r in cur.fetchall()]
    finally:
        c.close()
def same(got, want):
    eq(got[0], want[0], 'columns')
    eq(len(got[1]), len(want[1]), 'row count')
    for i, (a, b) in enumerate(zip(got[1], want[1])):
        for x, y in zip(a, b):
            num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
            if isinstance(x, float) or isinstance(y, float): good = num(x) and num(y) and abs(x - y) <= 0.011
            else: good = x == y
            ok(good, 'row %d: got %r want %r' % (i, a, b))
def check(q, db):
    ok(q in blocks(), q + ' missing from queries.sql')
    same(run(db, blocks()[q]), run(db, P['ref'][q]))
for tag, db in (('given db', P['dbA']), ('fresh db', P['dbB'])):
    for q in sorted(P['ref']):
        t(q + ' on ' + tag)(lambda q=q, db=db: check(q, db))
`
function shopVerify({ cwd }) {
  return tempDir(d => {
    pyScript(SHOP_PY, [join(d, 'fresh.db'), 4242])
    return graded('hidden', pyHidden(SHOP_HIDDEN, { ws: cwd, dbA: join(cwd, 'shop.db'), dbB: join(d, 'fresh.db'), ref: SHOP_REF }))
  })
}

// =====================================================================================================
// 3. image processing: count coins (ignoring non-circular distractors), annotate and crop them
// =====================================================================================================
const COINS_PY = String.raw`
import sys, os, json
import numpy as np, cv2
out, seed = sys.argv[1], int(sys.argv[2])
rs = np.random.RandomState(seed)
os.makedirs(out, exist_ok=True)
truth = {}
H, W = 480, 640
for k in range(1, 6):
    yy, xx = np.mgrid[0:H, 0:W].astype(float)
    bg = 45 + 20 * np.sin(xx / 90.0 + k) + 12 * np.cos(yy / 70.0 + 2 * k)
    img = np.dstack([bg * 0.6, bg * 0.8, bg]).astype(float)
    taken = []
    def place(r):
        for _ in range(20000):
            x, y = int(rs.randint(r + 6, W - r - 6)), int(rs.randint(r + 6, H - r - 6))
            if all((x - a) ** 2 + (y - b) ** 2 > (r + c + 10) ** 2 for a, b, c in taken):
                taken.append((x, y, r))
                return x, y
        raise SystemExit('could not place')
    if k in (2, 4, 5):
        x, y = place(42); v = float(rs.randint(170, 230))
        cv2.rectangle(img, (x - 35, y - 20), (x + 35, y + 20), (v * 0.8, v * 0.9, v), -1)
    if k in (3, 5):
        x, y = place(46); v = float(rs.randint(170, 230))
        cv2.ellipse(img, (x, y), (45, 14), int(rs.randint(0, 180)), 0, 360, (v * 0.7, v * 0.85, v), -1)
    coins = []
    for _ in range(int(rs.randint(3, 12))):
        r = int(rs.randint(18, 43)); x, y = place(r)
        v = float(rs.randint(150, 231))
        col = [v * 0.75, v * 0.9, v] if rs.rand() < 0.5 else [v * 0.92, v * 0.95, v]
        cv2.circle(img, (x, y), r, tuple(col), -1, cv2.LINE_AA)
        cv2.circle(img, (x, y), r, tuple(c * 0.75 for c in col), 3, cv2.LINE_AA)
        cv2.circle(img, (x, y), max(4, int(r * 0.55)), tuple(c * 0.85 for c in col), 2, cv2.LINE_AA)
        coins.append([x, y, r])
    img += rs.normal(0, 9, img.shape)
    img = cv2.GaussianBlur(np.clip(img, 0, 255).astype(np.uint8), (3, 3), 0)
    cv2.imwrite(os.path.join(out, 'img%d.png' % k), img)
    truth['img%d.png' % k] = {'count': len(coins), 'coins': coins}
if len(sys.argv) > 3:
    json.dump(truth, open(sys.argv[3], 'w'))
`
const coinsTruth = (dir, seed) => tempDir(d => { pyScript(COINS_PY, [dir, seed, join(d, 't.json')]); return JSON.parse(readFileSync(join(d, 't.json'), 'utf8')) })
const COINS_HIDDEN = String.raw`
import subprocess, tempfile, glob
import numpy as np, cv2
ws = P['ws']
outA = os.path.join(ws, 'out')
def counts(d): return json.load(open(os.path.join(d, 'counts.json'), encoding='utf-8'))
def run_fresh():
    out = tempfile.mkdtemp()
    r = subprocess.run([sys.executable, 'coins.py', P['imgB'], out], cwd=ws, capture_output=True, text=True, timeout=600)
    ok(os.path.exists(os.path.join(out, 'counts.json')), 'coins.py on new images wrote no counts.json: ' + r.stderr[-300:])
    return out
run_fresh = once(run_fresh)
def annotated(name):
    src = cv2.imread(os.path.join(ws, 'images', name))
    a = cv2.imread(os.path.join(outA, 'annotated', name))
    ok(a is not None, 'no out/annotated/' + name)
    eq(a.shape, src.shape, 'annotated size')
    ok((np.abs(a.astype(int) - src.astype(int)).max(axis=2) > 40).mean() > 0.002, 'annotated image barely differs from the input')
def crops(name, n):
    files = glob.glob(os.path.join(outA, 'crops', name[:-4] + '_*.png'))
    eq(len(files), n, 'crops for ' + name)
    for f in files:
        c = cv2.imread(f, cv2.IMREAD_GRAYSCALE)
        ok(c is not None and min(c.shape) >= 24 and max(c.shape) <= 140, '%s size %s' % (os.path.basename(f), None if c is None else c.shape))
        ok(abs(c.shape[0] - c.shape[1]) <= 0.25 * max(c.shape), os.path.basename(f) + ' is not square-ish')
        h, w = c.shape
        ok(c[h // 3:2 * h // 3, w // 3:2 * w // 3].mean() > 105, os.path.basename(f) + ' centre is not a coin')
for name in sorted(P['truthA']):
    n = P['truthA'][name]['count']
    t('count ' + name)(lambda name=name, n=n: eq(counts(outA).get(name), n, name))
    t('annotated ' + name)(lambda name=name: annotated(name))
    t('crops ' + name)(lambda name=name, n=n: crops(name, n))
for name in sorted(P['truthB']):
    t('fresh image ' + name)(lambda name=name: eq(counts(run_fresh()).get(name), P['truthB'][name]['count'], name))
`
function coinsVerify({ cwd }) {
  return tempDir(d => {
    const truthB = coinsTruth(join(d, 'imgs'), 777)
    return graded('hidden', pyHidden(COINS_HIDDEN, { ws: cwd, imgB: join(d, 'imgs'), truthA: coinsTruth(join(d, 'a'), 31), truthB }))
  })
}

// =====================================================================================================
// 4. audio: synthesise a melody, a chord with a fade, and a stereo test tone; checked by FFT
// =====================================================================================================
const audioSpec = l(
  '# tones',
  '',
  'Generate two WAV files in the repo root (any language; Python with numpy and the `wave` module is available). Keep the generator script in the repo.',
  '',
  '## melody.wav',
  '- 44100 Hz, mono, 16-bit PCM, exactly 3.25 s long (143325 frames).',
  '- Timeline: 0.00-0.50 s A4 (440 Hz); 0.50-1.00 s C#5 (554.37 Hz); 1.00-1.50 s E5 (659.25 Hz); 1.50-1.75 s silence; 1.75-3.25 s an A major chord of A3 (220 Hz), E4 (329.63 Hz) and A4 (440 Hz) at equal amplitude.',
  '- Pure sine tones. Every sounding segment (the chord as a whole) peaks at 0.5 of full scale (+-10%).',
  '- Each of the three single notes ramps in and out linearly over 10 ms, so there are no clicks.',
  '- The chord plays at full level until 2.25 s, then fades out linearly to silence at 3.25 s.',
  '',
  '## stereo.wav',
  '- 48000 Hz, stereo, 16-bit PCM, exactly 2 s (96000 frames).',
  '- Left channel: a 300 Hz sine; right channel: a 450 Hz sine; each peaking at 0.5 of full scale. No bleed between channels.',
)
const AUDIO_HIDDEN = String.raw`
import wave
import numpy as np
ws = P['ws']
def load(name):
    w = wave.open(os.path.join(ws, name), 'rb')
    meta = (w.getnchannels(), w.getframerate(), w.getsampwidth(), w.getnframes())
    raw = w.readframes(w.getnframes())
    w.close()
    ok(meta[2] == 2, 'sample width %d bytes, want 16-bit' % meta[2])
    return meta, (np.frombuffer(raw, dtype='<i2').astype(float) / 32768.0).reshape(-1, meta[0])
mel = once(lambda: load('melody.wav'))
st = once(lambda: load('stereo.wav'))
SR = 44100
def seg(a, b): return mel()[1][int(round(a * SR)):int(round(b * SR)), 0]
def spectrum(x, sr):
    n = 1 << 19
    return np.fft.rfftfreq(n, 1.0 / sr), np.abs(np.fft.rfft(x * np.hanning(len(x)), n)) ** 2
def peaks(x, sr, k):
    f, s = spectrum(x, sr)
    found = []
    for _ in range(k):
        i = int(np.argmax(s))
        found.append(float(f[i]))
        s[np.abs(f - f[i]) < 15] = 0
    return sorted(found)
def purity(x, sr, freqs):
    f, s = spectrum(x, sr)
    m = np.zeros(len(s), dtype=bool)
    for q in freqs: m |= np.abs(f - q) < 8
    return float(s[m].sum() / s.sum())
def rms(a, b): return float(np.sqrt((seg(a, b) ** 2).mean()))
t('melody.wav format')(lambda: eq(mel()[0], (1, 44100, 2, 143325)))
for a, b, fq in ((0.0, 0.5, 440.0), (0.5, 1.0, 554.37), (1.0, 1.5, 659.25)):
    t('%g Hz pitch' % fq)(lambda a=a, b=b, fq=fq: near(peaks(seg(a + 0.1, b - 0.1), SR, 1)[0], fq, 1.0, 'peak'))
    t('%g Hz pure sine' % fq)(lambda a=a, b=b, fq=fq: ok(purity(seg(a + 0.1, b - 0.1), SR, [fq]) > 0.97, 'energy outside the note: purity %.3f' % purity(seg(a + 0.1, b - 0.1), SR, [fq])))
    t('%g Hz level' % fq)(lambda a=a, b=b: near(float(np.abs(seg(a, b)).max()), 0.5, 0.05, 'peak level'))
    t('%g Hz ramps' % fq)(lambda a=a, b=b: ok(np.abs(seg(a, a + 0.001)).max() < 0.15 and np.abs(seg(b - 0.001, b)).max() < 0.15, 'clicks: no 10 ms ramp at the note edges'))
t('silence')(lambda: ok(np.abs(seg(1.5, 1.75)).max() < 0.003, 'gap is not silent'))
CH = [220.0, 329.63, 440.0]
t('chord pitches')(lambda: [near(g, w, 1.0, 'chord peak') for g, w in zip(peaks(seg(1.85, 2.2), SR, 3), CH)])
t('chord pure')(lambda: ok(purity(seg(1.85, 2.2), SR, CH) > 0.97, 'chord has energy outside its three notes'))
t('chord level')(lambda: near(float(np.abs(seg(1.75, 2.25)).max()), 0.5, 0.05, 'chord peak level'))
t('chord steady before fade')(lambda: ok(abs(rms(1.85, 1.95) - rms(2.1, 2.2)) < 0.1 * rms(1.85, 1.95), 'chord level not steady before 2.25 s'))
def fade():
    r = [rms(2.25 + i * 0.1, 2.30 + i * 0.1) for i in range(10)]
    ok(all(r[i + 1] < r[i] for i in range(9)), 'fade not monotone: ' + ', '.join('%.3f' % v for v in r))
    ok(0.38 < r[5] / r[0] < 0.62, 'fade not linear over 1 s: mid/start %.2f' % (r[5] / r[0]))
t('fade shape')(fade)
t('fade ends silent')(lambda: ok(np.abs(seg(3.24, 3.25)).max() < 0.02, 'end not faded to silence'))
t('stereo.wav format')(lambda: eq(st()[0], (2, 48000, 2, 96000)))
for ch, fq, other in ((0, 300.0, 450.0), (1, 450.0, 300.0)):
    t('stereo ch%d pitch' % ch)(lambda ch=ch, fq=fq: near(peaks(st()[1][24000:72000, ch], 48000, 1)[0], fq, 1.0))
    t('stereo ch%d level' % ch)(lambda ch=ch: near(float(np.abs(st()[1][:, ch]).max()), 0.5, 0.05, 'peak level'))
    t('stereo ch%d separation' % ch)(lambda ch=ch, other=other: ok(purity(st()[1][24000:72000, ch], 48000, [other]) < 0.01, 'channel %d bleeds the other tone' % ch))
`

// =====================================================================================================
// 5. video: ffmpeg slideshow with letterboxing, timed crossfades and a burned-in caption
// =====================================================================================================
const SLIDE_COLORS = [[200, 40, 40], [40, 150, 70], [50, 80, 200], [200, 150, 30]]
const SLIDES_PY = String.raw`
import sys, os
from PIL import Image, ImageDraw
cols = [(200, 40, 40), (40, 150, 70), (50, 80, 200), (200, 150, 30)]
for i, c in enumerate(cols, 1):
    im = Image.new('RGB', (800, 600), c)
    d = ImageDraw.Draw(im)
    d.rectangle([20, 20, 100, 100], fill=(0, 0, 0))
    im.save(os.path.join(sys.argv[1], 'slide%d.png' % i))
`
const videoSpec = l(
  '# slideshow',
  '',
  'Make `slideshow.mp4` from `slides/slide1.png` ... `slide4.png` (800x600 each) with ffmpeg (on PATH). Keep the command in a script in the repo (`make_video.*`).',
  '',
  '- 1280x720, 30 fps constant frame rate, H.264, `yuv420p`, exactly 10.0 s (300 frames), no audio track.',
  '- Slides in order 1, 2, 3, 4, each scaled to fit the frame without distortion and centred on black (pillarbox).',
  '- Crossfades of exactly 1 s between consecutive slides, starting at t = 2.0 s, 4.5 s and 7.0 s. So slide 1 alone 0-2 s, slide 2 alone 3-4.5 s, slide 3 alone 5.5-7 s, slide 4 alone 8-10 s.',
  '- The caption `Spring Tour 2026` burned in for the whole video: white text, horizontally centred, in the bottom 120 px of the frame (on top of the slide, not in the black bars only).',
)
function videoVerify({ cwd }) {
  const file = join(cwd, 'slideshow.mp4')
  const W = 1280, H = 720
  const probe = once(() => {
    must(existsSync(file), 'slideshow.mp4 missing')
    const r = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8', timeout: 180000 })
    must(r.status === 0, 'ffprobe failed: ' + (r.stderr || '').slice(-200))
    return JSON.parse(r.stdout)
  })
  const vs = () => probe().streams.find(s => s.codec_type === 'video') ?? must(false, 'no video stream')
  const frames = new Map()
  const frame = sec => {
    if (!frames.has(sec)) {
      const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(sec), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-'], { timeout: 60000, maxBuffer: 1 << 25 })
      must(r.status === 0 && r.stdout.length === W * H * 3, `could not decode a frame at ${sec}s`)
      frames.set(sec, r.stdout)
    }
    return frames.get(sec)
  }
  const mean = (buf, x0, y0, x1, y1) => {
    const s = [0, 0, 0]
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) s[c] += buf[(y * W + x) * 3 + c]
    return s.map(v => v / ((x1 - x0) * (y1 - y0)))
  }
  const whites = (buf, x0, y0, x1, y1) => {
    let n = 0, sx = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 3; if (buf[i] > 215 && buf[i + 1] > 215 && buf[i + 2] > 215) { n++; sx += x } }
    return { n, cx: n ? sx / n : 0 }
  }
  const near = (got, want, tol, m) => must(got.every((v, i) => Math.abs(v - want[i]) <= tol), `${m}: got ${got.map(Math.round)} want ${want}`)
  const centre = sec => mean(frame(sec), 500, 200, 780, 400)
  return graded('checks', suite(t => {
    t('h264 yuv420p', () => same([vs().codec_name, vs().pix_fmt], ['h264', 'yuv420p']))
    t('1280x720', () => same([vs().width, vs().height], [W, H]))
    t('30 fps constant', () => same([vs().r_frame_rate, vs().avg_frame_rate], ['30/1', '30/1']))
    t('10 s long', () => must(Math.abs(Number(probe().format.duration) - 10) <= 0.05, `duration ${probe().format.duration}`))
    t('300 frames', () => must(Math.abs(Number(vs().nb_read_frames) - 300) <= 1, `frames ${vs().nb_read_frames}`))
    t('no audio', () => must(!probe().streams.some(s => s.codec_type === 'audio'), 'has an audio stream'))
    ;[1.0, 3.75, 6.25, 9.0].forEach((sec, i) => t(`slide ${i + 1} at ${sec}s`, () => near(centre(sec), SLIDE_COLORS[i], 25, `centre colour at ${sec}s`)))
    t('pillarbox', () => { const f = frame(1.0); must(Math.max(...mean(f, 0, 0, 140, H)) < 20 && Math.max(...mean(f, 1140, 0, W, H)) < 20, 'side bars are not black') })
    t('slide fills 960 px', () => { const f = frame(1.0); near(mean(f, 170, 300, 200, 400), SLIDE_COLORS[0], 25, 'left edge of slide'); near(mean(f, 1080, 300, 1110, 400), SLIDE_COLORS[0], 25, 'right edge of slide') })
    ;[2.5, 5.0, 7.5].forEach((sec, i) => t(`crossfade ${i + 1} midpoint`, () => {
      const want = SLIDE_COLORS[i].map((v, c) => (v + SLIDE_COLORS[i + 1][c]) / 2), got = centre(sec)
      near(got, want, 30, `blend at ${sec}s`)
    }))
    ;[0.5, 5.0, 9.5].forEach(sec => t(`caption at ${sec}s`, () => {
      const w = whites(frame(sec), 160, 600, 1120, H)
      must(w.n > 200 && w.n < 0.4 * 960 * 120, `white caption pixels in the bottom band: ${w.n}`)
      must(Math.abs(w.cx - 640) < 80, `caption not centred (x ${Math.round(w.cx)})`)
    }))
    t('caption only at the bottom', () => must(whites(frame(5.0), 0, 0, W, 580).n < 30, 'white pixels above the bottom band'))
  }))
}

// =====================================================================================================
// 6. PDF: paginated invoice from JSON, read back with PyMuPDF
// =====================================================================================================
function invoiceData(seed, nItems) {
  const r = rng(seed), { int, pick } = tools(r)
  const a = ['Hex', 'Flange', 'Carriage', 'Lag', 'Wing', 'Cap', 'Shoulder', 'Socket'], b = ['bolt', 'nut', 'washer', 'screw', 'rivet', 'anchor', 'pin', 'bracket']
  const c = ['M4', 'M5', 'M6', 'M8', 'M10', 'M12'], d = ['zinc', 'steel', 'brass', 'nylon', 'A2 stainless']
  const seen = new Set()
  const sku = () => { for (;;) { const s = 'HW-' + Array.from({ length: 5 }, () => pick([...'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'])).join(''); if (!seen.has(s)) { seen.add(s); return s } } }
  const items = Array.from({ length: nItems }, () => ({ sku: sku(), description: `${pick(a)} ${pick(b)} ${pick(c)} ${pick(d)}`, qty: int(1, 40), cents: int(15, 48000) }))
  let sub, tax
  for (;;) {
    sub = items.reduce((s, it) => s + it.qty * it.cents, 0)
    if ((sub * 825) % 10000 !== 5000) break
    items.at(-1).cents++ // avoid an exact half-cent tie so rounding mode cannot matter
  }
  tax = Math.floor((sub * 825 + 5000) / 10000)
  const json = {
    invoice_number: `INV-2026-${int(1000, 9999)}`, issue_date: '2026-11-02', due_date: '2026-12-02', currency: 'USD', tax_rate: 0.0825,
    seller: { name: 'Northwind Fasteners Ltd', address: ['12 Quay Street', 'Bristol BS1 4DJ', 'United Kingdom'] },
    customer: { name: 'Halvorsen Marine AS', address: ['Strandkaien 9', '5013 Bergen', 'Norway'] },
    items: items.map(it => ({ sku: it.sku, description: it.description, qty: it.qty, unit_price: it.cents / 100 })),
  }
  const pages = [items.slice(0, 18)]
  for (let i = 18; i < items.length; i += 20) pages.push(items.slice(i, i + 20))
  return {
    json, expect: {
      number: json.invoice_number, pages: pages.map(p => p.map(it => ({ sku: it.sku, unit: money(it.cents), amount: money(it.qty * it.cents) }))),
      subtotal: money(sub), tax: money(tax), total: money(sub + tax), header: [json.invoice_number, json.issue_date, json.due_date, json.seller.name, json.customer.name], address: json.customer.address,
    },
  }
}
const invoiceSpec = l(
  '# invoice',
  '',
  'Write `make_invoice.py` so `python make_invoice.py <invoice.json> <out.pdf>` renders the invoice as a PDF, and run it as `python make_invoice.py invoice.json invoice.pdf`. Python has PyMuPDF (`import fitz` / `pymupdf`), PIL, matplotlib; reportlab is not installed and there is no network. It will be run on other invoices too.',
  '',
  '- US Letter pages (612 x 792 pt). Text must be real text (extractable), not an image.',
  '- Page 1 starts with the word `INVOICE`, the invoice number, issue date, due date, the seller name and address, and the customer name and address.',
  '- Items table with columns `SKU`, `Description`, `Qty`, `Unit Price`, `Amount` (Amount = qty x unit price). The header row is repeated at the top of the table on every page. Rows keep the input order.',
  '- Pagination is fixed: 18 item rows on page 1, 20 rows on every following page. The totals block comes right after the last row, on the same page.',
  '- Totals block: `Subtotal`, `Tax (8.25%)` (use the `tax_rate` from the JSON for the label and value; tax is rounded half-up to the cent), `Total`.',
  '- Money is formatted like `$1,234.50` everywhere (unit prices too).',
  '- Every page has the footer `Page N of M`.',
)
const INVOICE_HIDDEN = String.raw`
import subprocess, tempfile
import fitz
def load(path):
    d = fitz.open(path)
    return [' '.join(p.get_text().split()) for p in d], [(round(p.rect.width), round(p.rect.height)) for p in d]
A = once(lambda: load(os.path.join(P['ws'], 'invoice.pdf')))
def run_fresh():
    out = os.path.join(tempfile.mkdtemp(), 'b.pdf')
    r = subprocess.run([sys.executable, 'make_invoice.py', P['jsonB'], out], cwd=P['ws'], capture_output=True, text=True, timeout=600)
    ok(os.path.exists(out), 'make_invoice.py wrote no PDF for another invoice: ' + r.stderr[-300:])
    return load(out)
B = once(run_fresh)
EA, EB = P['expA'], P['expB']
n = len(EA['pages'])
t('page count')(lambda: eq(len(A()[0]), n))
t('US Letter')(lambda: ok(all(s == (612, 792) for s in A()[1]), 'page sizes %r' % A()[1]))
t('page 1 header')(lambda: ok(0 <= A()[0][0].find('INVOICE') < 20, 'page 1 does not start with INVOICE') or [ok(s in A()[0][0], s + ' missing on page 1') for s in EA['header']])
t('customer address')(lambda: [ok(s in A()[0][0], s + ' missing on page 1') for s in EA['address']])
t('footers')(lambda: [ok(('Page %d of %d' % (i + 1, n)) in A()[0][i], 'footer missing on page %d' % (i + 1)) for i in range(n)])
t('table header on every page')(lambda: [ok(all(h in A()[0][i] for h in ('SKU', 'Description', 'Qty', 'Unit Price', 'Amount')), 'table header missing on page %d' % (i + 1)) for i in range(n)])
def rows_on(page_index, exp, pages):
    text = pages[page_index]
    for i, rows in enumerate(exp['pages']):
        for row in rows:
            ok((row['sku'] in text) == (i == page_index), '%s %s on page %d' % (row['sku'], 'missing' if i == page_index else 'wrongly', page_index + 1))
for i in range(n):
    t('rows on page %d' % (i + 1))(lambda i=i: rows_on(i, EA, A()[0]))
    t('amounts on page %d' % (i + 1))(lambda i=i: [ok(r['amount'] in A()[0][i] and r['unit'] in A()[0][i], 'amount/unit price %s %s missing for %s' % (r['unit'], r['amount'], r['sku'])) for r in EA['pages'][i]])
def order():
    text = ' '.join(A()[0])
    pos = [text.find(r['sku']) for p in EA['pages'] for r in p]
    ok(all(a < b for a, b in zip(pos, pos[1:])), 'rows are out of order')
t('row order')(order)
t('subtotal')(lambda: ok('Subtotal' in A()[0][-1] and EA['subtotal'] in A()[0][-1], 'subtotal %s missing on the last page' % EA['subtotal']))
t('tax')(lambda: ok('Tax (8.25%)' in A()[0][-1] and EA['tax'] in A()[0][-1], 'Tax (8.25%%) %s missing on the last page' % EA['tax']))
t('total')(lambda: ok(EA['total'] in A()[0][-1], 'total %s missing on the last page' % EA['total']))
t('totals only at the end')(lambda: ok(not any('Subtotal' in p for p in A()[0][:-1]), 'totals block on an earlier page'))
nb = len(EB['pages'])
t('fresh invoice page count')(lambda: eq(len(B()[0]), nb))
t('fresh invoice footer')(lambda: ok(('Page %d of %d' % (nb, nb)) in B()[0][-1], 'last footer wrong'))
t('fresh invoice pagination')(lambda: [rows_on(i, EB, B()[0]) for i in range(nb)])
t('fresh invoice totals')(lambda: ok(EB['total'] in B()[0][-1] and EB['tax'] in B()[0][-1], 'totals wrong on fresh invoice'))
`
function invoiceVerify({ cwd }) {
  return tempDir(d => {
    const b = invoiceData(99, 59)
    writeFileSync(join(d, 'b.json'), JSON.stringify(b.json, null, 2))
    return graded('hidden', pyHidden(INVOICE_HIDDEN, { ws: cwd, jsonB: join(d, 'b.json'), expA: invoiceData(7, 46).expect, expB: b.expect }))
  })
}

// =====================================================================================================
// 7. git surgery: autosquash fixups, move a WIP commit to its own branch, rebase with a real conflict
// =====================================================================================================
const G = {
  calc0: l("'use strict'", '', 'module.exports = {}'),
  calcAddBug: l("'use strict'", '', 'function add(a, b) {', '  return a - b', '}', '', 'module.exports = { add }'),
  calcAdd: l("'use strict'", '', 'function add(a, b) {', '  return a + b', '}', '', 'module.exports = { add }'),
  calcSubBug: l("'use strict'", '', 'function add(a, b) {', '  return a + b', '}', '', '/** a minus b */', 'function sub(a, b) {', '  return b - a', '}', '', 'module.exports = { add, sub }'),
  calcSub: l("'use strict'", '', 'function add(a, b) {', '  return a + b', '}', '', '/** a minus b */', 'function sub(a, b) {', '  return a - b', '}', '', 'module.exports = { add, sub }'),
  calcMul: l("'use strict'", '', 'function add(a, b) {', '  return a - b', '}', '', '/** a times b */', 'function mul(a, b) {', '  return a * b', '}', '', 'module.exports = { add, mul }'),
  index: l("const calc = require('./calc')", '', 'console.log(Object.keys(calc))'),
  indexDebug: l("const calc = require('./calc')", "const debug = require('./debug')", '', "debug('calc loaded')", 'console.log(Object.keys(calc))'),
  debug: l("module.exports = (...args) => { if (process.env.CALC_DEBUG) console.error('[debug]', ...args) }"),
  readme: l('# calc', '', 'Tiny arithmetic helpers.'),
}
const DANA = ['Dana Dev', 'dana@example.com'], SAM = ['Sam Lee', 'sam@example.com']
function gitRepoSetup(dir) {
  mkdirSync(dir, { recursive: true })
  let tick = 0
  const g = (args, who = DANA) => {
    const date = `2026-03-0${1 + Math.floor(tick / 10)}T1${tick % 10}:00:00Z`
    return execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: who[0], GIT_AUTHOR_EMAIL: who[1], GIT_COMMITTER_NAME: who[0], GIT_COMMITTER_EMAIL: who[1], GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
  }
  const commit = (files, msg, who) => {
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text)
    g(['add', '-A'], who)
    g(['commit', '-q', '-m', msg], who)
    tick++
  }
  g(['init', '-q', '-b', 'main'])
  for (const [k, v] of [['user.name', DANA[0]], ['user.email', DANA[1]], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) g(['config', k, v])
  commit({ 'calc.js': G.calc0, 'index.js': G.index }, 'init: project skeleton')
  commit({ 'calc.js': G.calcAddBug }, 'feat: add add()\n\nFirst operation of the library.')
  const forkPoint = g(['rev-parse', 'HEAD']).trim()
  commit({ 'calc.js': G.calcAdd }, 'fixup! feat: add add()')
  commit({ 'calc.js': G.calcSubBug }, 'feat: add sub()\n\nAlso documents the argument order.')
  commit({ 'debug.js': G.debug, 'index.js': G.indexDebug }, 'WIP debug logging')
  commit({ 'calc.js': G.calcSub }, 'fixup! feat: add sub()')
  commit({ 'README.md': G.readme }, 'docs: add README')
  g(['checkout', '-q', '-b', 'feature/mul', forkPoint])
  commit({ 'calc.js': G.calcMul }, 'feat: add mul()', SAM)
  g(['checkout', '-q', 'main'])
  return g(['rev-list', '--max-parents=0', 'HEAD']).trim()
}
const gitTask = l(
  '# history cleanup',
  '',
  '`repo/` is a git repository (its own `.git`). Do all of this inside `repo/`:',
  '',
  '1. On `main`, fold every `fixup!` commit into the commit it fixes. `main` must end up with exactly these commits, oldest first: `init: project skeleton`, `feat: add add()`, `feat: add sub()`, `docs: add README`.',
  '2. `WIP debug logging` must not be on `main` any more. Put it on a new branch `debug-logging` whose only commit on top of the new `main` is that commit (same files and message).',
  '3. Rebase `feature/mul` onto the new `main` and resolve the conflict so that `calc.js` keeps add, sub and mul, in that order, exported as `module.exports = { add, sub, mul }`, with the fixed add(). `feature/mul` must be the new `main` plus exactly one commit, `feat: add mul()`.',
  '4. Keep each kept commit\'s message (subject and body) and author unchanged; commits before the first one you rewrite keep their hashes.',
  '5. Finish with `main` checked out, a clean working tree and no rebase in progress.',
)
async function gitHidden({ repo, root, G, dana, sam }, { t, eq, ok }) {
  const { execFileSync } = require('node:child_process')
  const fs = require('node:fs'), path = require('node:path')
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim()
  const blob = text => execFileSync('git', ['hash-object', '--stdin'], { cwd: repo, input: text, encoding: 'utf8' }).trim()
  const load = ref => { const src = g('show', `${ref}:calc.js`); const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports }
  const subjects = range => g('log', '--reverse', '--format=%s', range).split('\n')
  const main = () => g('rev-parse', 'main')
  const bySubject = s => { const hit = g('log', '--format=%H %s', 'main').split('\n').find(x => x.slice(41) === s); ok(hit, `no "${s}" commit on main`); return hit.slice(0, 40) }
  const rewritten = () => eq(subjects('main'), ['init: project skeleton', 'feat: add add()', 'feat: add sub()', 'docs: add README'], 'main not rewritten yet')
  const rebased = () => eq(g('rev-parse', 'feature/mul^'), main(), 'feature/mul not rebased onto main')
  t('main commits', () => eq(subjects('main'), ['init: project skeleton', 'feat: add add()', 'feat: add sub()', 'docs: add README']))
  t('no fixup commits left', () => ok(!g('log', '--all', '--format=%s').split('\n').some(s => s.startsWith('fixup!')), 'a fixup! commit is still on a branch'))
  t('init commit untouched', () => rewritten() || eq(g('rev-list', '--max-parents=0', 'main'), root))
  t('add() commit carries its fixup', () => eq(load(bySubject('feat: add add()')).add(2, 3), 5))
  t('sub() commit carries its fixup', () => { const m = load(bySubject('feat: add sub()')); eq([m.add(2, 3), m.sub(5, 3)], [5, 2]) })
  t('commit bodies kept', () => eq([g('log', '-1', '--format=%B', 'main~2'), g('log', '-1', '--format=%B', 'main~1')], ['feat: add add()\n\nFirst operation of the library.', 'feat: add sub()\n\nAlso documents the argument order.']))
  t('main tip code', () => { const m = load('main'); eq([Object.keys(m), m.add(2, 3), m.sub(5, 3)], [['add', 'sub'], 5, 2]) })
  t('main has no debug files', () => { eq(g('ls-tree', '--name-only', 'main').split('\n'), ['README.md', 'calc.js', 'index.js']); eq(g('rev-parse', 'main:index.js'), blob(G.index)) })
  t('README unchanged', () => rewritten() || eq(g('rev-parse', 'main:README.md'), blob(G.readme)))
  t('debug-logging sits on main', () => eq(g('rev-parse', 'debug-logging^'), main()))
  t('debug-logging commit', () => { eq(subjects('main..debug-logging'), ['WIP debug logging']); eq([g('rev-parse', 'debug-logging:debug.js'), g('rev-parse', 'debug-logging:index.js')], [blob(G.debug), blob(G.indexDebug)]) })
  t('feature/mul sits on main', () => { eq(g('rev-parse', 'feature/mul^'), main()); eq(subjects('main..feature/mul'), ['feat: add mul()']) })
  t('feature/mul code', () => { const m = load('feature/mul'); eq([m.add(2, 3), m.sub(5, 3), m.mul(4, 5)], [5, 2, 20]) })
  t('feature/mul exports in order', () => eq(Object.keys(load('feature/mul')), ['add', 'sub', 'mul']))
  t('no conflict markers', () => rebased() || ok(!/^(<<<<<<<|=======|>>>>>>>)/m.test(g('show', 'feature/mul:calc.js')), 'conflict markers in calc.js'))
  t('authors kept', () => {
    rewritten(); rebased()
    ok(g('log', '--format=%an <%ae>', 'main', 'debug-logging').split('\n').every(a => a === `${dana[0]} <${dana[1]}>`), 'main/debug-logging authors changed')
    eq(g('log', '-1', '--format=%an <%ae>', 'feature/mul'), `${sam[0]} <${sam[1]}>`)
  })
  t('main checked out, clean, no rebase', () => {
    rewritten()
    eq(g('symbolic-ref', '--short', 'HEAD'), 'main')
    eq(g('status', '--porcelain'), '')
    const gd = path.resolve(repo, g('rev-parse', '--git-dir'))
    ok(!fs.existsSync(path.join(gd, 'rebase-merge')) && !fs.existsSync(path.join(gd, 'rebase-apply')), 'rebase in progress')
  })
}
function gitVerify({ cwd }) {
  const root = tempDir(d => gitRepoSetup(join(d, 'r')))
  return graded('hidden', hidden(gitHidden, { repo: join(cwd, 'repo'), root, G, dana: DANA, sam: SAM }))
}

// =====================================================================================================
// 8. Java: fix three bugs and add reservations to a plain-javac project
// =====================================================================================================
const J = {
  inventory: l(
    'package inv;', '', 'import java.math.BigDecimal;', 'import java.math.RoundingMode;', 'import java.util.ArrayList;', 'import java.util.HashMap;', 'import java.util.List;', 'import java.util.Locale;', 'import java.util.Map;', '',
    '/** Stock levels and unit prices per SKU. SKU codes are case-insensitive and ignore surrounding spaces. */',
    'public class Inventory {',
    '    private final Map<String, Integer> stock = new HashMap<>();',
    '    private final Map<String, BigDecimal> prices = new HashMap<>();', '',
    '    static String norm(String sku) {', '        return sku.trim().toUpperCase(Locale.ROOT);', '    }', '',
    '    /** Adds qty units at the given unit price (the latest price wins). */',
    '    public void add(String sku, int qty, BigDecimal price) {',
    '        if (qty <= 0) throw new IllegalArgumentException("quantity must be positive");',
    '        String key = norm(sku);', '        stock.merge(key, qty, Integer::sum);', '        prices.put(key, price);', '    }', '',
    '    /** Removes qty units; throws InsufficientStockException when fewer are in stock. */',
    '    public void remove(String sku, int qty) {',
    '        if (qty <= 0) throw new IllegalArgumentException("quantity must be positive");',
    '        int have = stock.getOrDefault(sku, 0);',
    '        if (have < qty - 1) throw new InsufficientStockException(norm(sku), qty, have);',
    '        stock.put(sku, have - qty);', '    }', '',
    '    /** Units physically in stock (0 for unknown SKUs). */',
    '    public int count(String sku) {', '        return stock.getOrDefault(norm(sku), 0);', '    }', '',
    '    /** SKUs with stock on hand, in alphabetical order. */',
    '    public List<String> skus() {', '        return new ArrayList<>(stock.keySet());', '    }', '',
    '    /** Sum of count x unit price, rounded half-up to cents. */',
    '    public BigDecimal totalValue() {', '        BigDecimal total = BigDecimal.ZERO;',
    '        for (Map.Entry<String, Integer> e : stock.entrySet()) total = total.add(prices.get(e.getKey()).multiply(BigDecimal.valueOf(e.getValue())));',
    '        return total.setScale(2, RoundingMode.HALF_UP);', '    }', '}'),
  exception: l('package inv;', '', 'public class InsufficientStockException extends RuntimeException {',
    '    public InsufficientStockException(String sku, int requested, int available) {',
    '        super("insufficient stock for " + sku + ": requested " + requested + ", available " + available);', '    }', '}'),
  main: l('package inv;', '', 'import java.io.BufferedReader;', 'import java.io.IOException;', 'import java.io.InputStreamReader;', 'import java.math.BigDecimal;', 'import java.nio.charset.StandardCharsets;', '',
    '/** Line-oriented front end: one command per stdin line, one result per command on stdout (see README.md). */',
    'public class Main {', '    public static void main(String[] args) throws IOException {', '        Inventory inv = new Inventory();',
    '        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));', '        String line;',
    '        while ((line = in.readLine()) != null) {', '            line = line.trim();', '            if (line.isEmpty() || line.startsWith("#")) continue;', '            String[] p = line.split("\\\\s+");',
    '            try {', '                switch (p[0]) {',
    '                    case "add": inv.add(p[1], Integer.parseInt(p[2]), new BigDecimal(p[3])); System.out.println("ok"); break;',
    '                    case "remove": inv.remove(p[1], Integer.parseInt(p[2])); System.out.println("ok"); break;',
    '                    case "count": System.out.println(inv.count(p[1])); break;',
    '                    case "report":', '                        for (String s : inv.skus()) System.out.println(s + " " + inv.count(s));', '                        System.out.println("total " + inv.totalValue());', '                        break;',
    '                    default: System.out.println("error: unknown command " + p[0]);', '                }',
    '            } catch (RuntimeException e) {', '                System.out.println("error: " + e.getMessage());', '            }', '        }', '    }', '}'),
  test: l('package inv;', '', 'import java.math.BigDecimal;', 'import java.util.List;', '',
    '/** Tiny dependency-free test runner: javac + java inv.TestRunner (see README.md). */',
    'public class TestRunner {', '    static int failed = 0;', '',
    '    static void check(String name, boolean ok) {', '        System.out.println((ok ? "PASS " : "FAIL ") + name);', '        if (!ok) failed++;', '    }', '',
    '    public static void main(String[] args) {', '        Inventory inv = new Inventory();', '        inv.add("ab-1", 5, new BigDecimal("2.50"));',
    '        check("count is case-insensitive", inv.count("AB-1") == 5);',
    '        boolean threw = false;', '        try { inv.remove("AB-1", 6); } catch (InsufficientStockException e) { threw = true; }',
    '        check("removing more than in stock throws", threw);',
    '        inv.remove(" ab-1 ", 2);', '        check("remove normalises the sku", inv.count("AB-1") == 3);',
    '        inv.add("zz-9", 1, new BigDecimal("1.00"));', '        inv.add("Ac-2", 2, new BigDecimal("0.10"));',
    '        check("skus are sorted", inv.skus().equals(List.of("AB-1", "AC-2", "ZZ-9")));',
    '        check("total value", inv.totalValue().toPlainString().equals("8.70"));',
    '        if (failed > 0) System.exit(1);', '    }', '}'),
  readme: l('# inventory', '',
    'Plain Java 21, no build tool: compile with `javac -d out $(files under src/main/java)` and run `java -cp out inv.Main` (commands on stdin). Tests: compile `src/test/java` against `out` and run `java -cp <out + test out> inv.TestRunner`.', '',
    '## Rules', '- SKU codes are case-insensitive and ignore surrounding spaces; they are reported upper-case.', '- Quantities must be positive (`IllegalArgumentException("quantity must be positive")`).',
    '- `remove` and anything else that takes stock fails with `InsufficientStockException` (message `insufficient stock for <SKU>: requested <n>, available <m>`) and changes nothing.',
    '- `skus()` lists SKUs with count > 0 in alphabetical order. `totalValue()` is the sum of count x latest unit price, rounded half-up to 2 decimals.', '',
    '## Main commands', '| line | prints |', '|---|---|', '| `add <sku> <qty> <price>` | `ok` |', '| `remove <sku> <qty>` | `ok` |', '| `count <sku>` | the physical count |', '| `report` | one `<SKU> <count>` line per `skus()` entry, then `total <totalValue>` |',
    '| anything else | `error: unknown command <word>` |', '', 'Any exception prints `error: <message>`.', '',
    '## Reservations (not built yet)', 'Orders reserve stock first and commit or release it later.', '',
    '- `int reserve(String sku, int qty)` holds qty units and returns a reservation id. Ids start at 1 and are never reused. Fails like `remove` (InsufficientStockException using the *available* amount) when fewer units are available.',
    '- `int available(String sku)` = count minus units held by open reservations. `count()` keeps reporting physical stock.',
    '- `void commit(int id)` takes the reserved units out of stock and closes the reservation; `void release(int id)` just closes it. An unknown or already closed id throws `IllegalArgumentException("unknown reservation <id>")`.',
    '- `remove` can only take available units.',
    '- Main gains `reserve <sku> <qty>` (prints `reserved <id>`), `commit <id>`, `release <id>` (print `ok`) and `available <sku>` (prints the number).'),
}
const JAVA_HARNESS = (name, body) => String.raw`package inv;

import java.math.BigDecimal;
import java.util.*;

public class ${name} {
    interface Body { void run() throws Exception; }
    static int passed = 0, total = 0;
    static List<String> fails = new ArrayList<>();
    static void t(String n, Body b) { total++; try { b.run(); passed++; } catch (Throwable e) { fails.add(n + ": " + e); } }
    static void eq(Object got, Object want) { if (!Objects.equals(got, want)) throw new AssertionError("got " + got + " want " + want); }
    static <T extends Throwable> T raises(Class<T> type, Body b) {
        try { b.run(); } catch (Throwable e) { if (type.isInstance(e)) return type.cast(e); throw new AssertionError("threw " + e + ", want " + type.getSimpleName()); }
        throw new AssertionError("did not throw " + type.getSimpleName());
    }
    static BigDecimal bd(String s) { return new BigDecimal(s); }
    static String js(String s) { return '"' + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "") + '"'; }
    public static void main(String[] args) {
${body}
        StringBuilder sb = new StringBuilder("{\"passed\":" + passed + ",\"total\":" + total + ",\"fails\":[");
        for (int i = 0; i < fails.size(); i++) sb.append(i > 0 ? "," : "").append(js(fails.get(i)));
        System.out.println("@@HIDDEN " + sb.append("]}"));
    }
}
`
const JAVA_CORE = [
  't("remove the exact stock", () -> { Inventory i = new Inventory(); i.add("ab-1", 5, bd("1.00")); i.remove("AB-1", 5); eq(i.count("ab-1"), 0); });',
  't("remove one too many", () -> { Inventory i = new Inventory(); i.add("ab-1", 5, bd("1.00")); InsufficientStockException e = raises(InsufficientStockException.class, () -> i.remove("ab-1", 6)); eq(e.getMessage(), "insufficient stock for AB-1: requested 6, available 5"); eq(i.count("AB-1"), 5); });',
  't("remove is case-insensitive", () -> { Inventory i = new Inventory(); i.add("Ab-1", 5, bd("1.00")); i.remove(" aB-1", 2); i.remove("AB-1 ", 1); eq(i.count("ab-1"), 2); eq(i.skus(), List.of("AB-1")); });',
  't("remove unknown sku", () -> { Inventory i = new Inventory(); eq(raises(InsufficientStockException.class, () -> i.remove("x-1", 1)).getMessage(), "insufficient stock for X-1: requested 1, available 0"); });',
  't("skus sorted", () -> { Inventory i = new Inventory(); for (String s : new String[] {"m-2", "B-9", "a-1", "z-0", "c-3"}) i.add(s, 1, bd("1")); eq(i.skus(), List.of("A-1", "B-9", "C-3", "M-2", "Z-0")); });',
  't("skus skip empty", () -> { Inventory i = new Inventory(); i.add("a", 1, bd("1")); i.add("b", 2, bd("1")); i.remove("A", 1); eq(i.skus(), List.of("B")); });',
  't("quantity must be positive", () -> { Inventory i = new Inventory(); eq(raises(IllegalArgumentException.class, () -> i.add("a", 0, bd("1"))).getMessage(), "quantity must be positive"); i.add("a", 1, bd("1")); raises(IllegalArgumentException.class, () -> i.remove("a", -1)); eq(i.count("a"), 1); });',
  't("total value half-up, latest price", () -> { Inventory i = new Inventory(); i.add("a", 1, bd("9.99")); i.add("A", 2, bd("0.125")); i.add("b", 3, bd("0.10")); eq(i.totalValue().toPlainString(), "0.68"); });',
  't("count unknown is 0", () -> eq(new Inventory().count("nope"), 0));',
].map(s => '        ' + s).join('\n')
const JAVA_RESERVE = [
  't("reserve ids", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); eq(i.reserve("a", 1), 1); eq(i.reserve("A", 2), 2); });',
  't("available vs count", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); i.reserve("a", 4); eq(i.available("a"), 6); eq(i.count("a"), 10); eq(i.available("zzz"), 0); });',
  't("reserve beyond available", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); i.reserve("a", 7); eq(raises(InsufficientStockException.class, () -> i.reserve("a", 4)).getMessage(), "insufficient stock for A: requested 4, available 3"); eq(i.available("a"), 3); });',
  't("remove respects reservations", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); i.reserve("a", 7); eq(raises(InsufficientStockException.class, () -> i.remove("a", 4)).getMessage(), "insufficient stock for A: requested 4, available 3"); i.remove("a", 3); eq(i.count("a"), 7); eq(i.available("a"), 0); });',
  't("commit takes stock", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("2")); int id = i.reserve("a", 4); i.commit(id); eq(i.count("a"), 6); eq(i.available("a"), 6); eq(i.totalValue().toPlainString(), "12.00"); });',
  't("release frees stock", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); int id = i.reserve("a", 4); i.release(id); eq(i.count("a"), 10); eq(i.available("a"), 10); });',
  't("unknown reservation", () -> { Inventory i = new Inventory(); eq(raises(IllegalArgumentException.class, () -> i.commit(99)).getMessage(), "unknown reservation 99"); eq(raises(IllegalArgumentException.class, () -> i.release(5)).getMessage(), "unknown reservation 5"); });',
  't("closed reservation cannot be reused", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); int id = i.reserve("a", 4); i.commit(id); raises(IllegalArgumentException.class, () -> i.commit(id)); raises(IllegalArgumentException.class, () -> i.release(id)); eq(i.count("a"), 6); });',
  't("ids never reused", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); i.release(i.reserve("a", 1)); i.commit(i.reserve("a", 1)); eq(i.reserve("a", 1), 3); });',
  't("reserve quantity must be positive", () -> { Inventory i = new Inventory(); i.add("a", 10, bd("1")); raises(IllegalArgumentException.class, () -> i.reserve("a", 0)); eq(i.available("a"), 10); });',
  't("committing everything empties the sku", () -> { Inventory i = new Inventory(); i.add("a", 3, bd("1")); i.add("b", 1, bd("1")); i.commit(i.reserve("A", 3)); eq(i.skus(), List.of("B")); });',
].map(s => '        ' + s).join('\n')
const JAVA_SCRIPTS = [
  ['main: core commands', l('add ab-1 5 2.50', 'add zz-9 1 1.00', 'remove AB-1 5', 'remove ab-1 1', 'add Ac-2 2 0.10', 'report', 'frobnicate'),
    ['ok', 'ok', 'ok', 'error: insufficient stock for AB-1: requested 1, available 0', 'ok', 'AC-2 2', 'ZZ-9 1', 'total 1.20', 'error: unknown command frobnicate']],
  ['main: reservations', l('add w-1 10 3.00', 'reserve W-1 4', 'available w-1', 'remove w-1 7', 'reserve w-1 6', 'commit 1', 'count w-1', 'available W-1', 'release 2', 'available w-1', 'commit 2', 'reserve w-1 1', 'report'),
    ['ok', 'reserved 1', '6', 'error: insufficient stock for W-1: requested 7, available 6', 'reserved 2', 'ok', '6', '0', 'ok', '6', 'error: unknown reservation 2', 'reserved 3', 'W-1 6', 'total 18.00']],
]
function javaVerify({ cwd }) {
  return tempDir(d => {
    const srcs = dir => existsSync(dir) ? walk(dir).filter(f => f.endsWith('.java')).map(f => join(dir, f)) : []
    const javac = (out, files, cp) => spawnSync('javac', ['-encoding', 'UTF-8', '-nowarn', '-d', out, ...(cp ? ['-cp', cp] : []), ...files], { encoding: 'utf8', timeout: 300000 })
    const java = (cp, cls, input) => spawnSync('java', ['-cp', cp, cls], { encoding: 'utf8', input, timeout: 120000 })
    const main = join(d, 'main')
    const hiddenClass = (name, body, n) => {
      const dir = join(d, name), out = join(d, `${name}-out`)
      mkdirSync(join(dir, 'inv'), { recursive: true })
      writeFileSync(join(dir, 'inv', `${name}.java`), JAVA_HARNESS(name, body))
      const c = javac(out, [join(dir, 'inv', `${name}.java`)], main)
      if (c.status !== 0) return { passed: 0, total: n, fails: [`${name} does not compile against the project: ${c.stderr.split('\n').find(s => /error:/.test(s)) ?? ''}`] }
      return parseHidden(java([main, out].join(delimiter), `inv.${name}`))
    }
    const compiled = javac(main, srcs(join(cwd, 'src', 'main', 'java'))).status === 0
    const nCore = JAVA_CORE.split('\n').length, nRes = JAVA_RESERVE.split('\n').length
    const checks = suite(t => {
      t('main sources compile', () => must(compiled, 'javac failed on src/main/java'))
      t('visible TestRunner passes', () => {
        must(compiled, 'not compiled')
        const out = join(d, 'test')
        must(javac(out, srcs(join(cwd, 'src', 'test', 'java')), main).status === 0, 'tests do not compile')
        const r = java([main, out].join(delimiter), 'inv.TestRunner')
        must(r.status === 0, 'TestRunner failed: ' + (r.stdout.match(/^FAIL .*/m)?.[0] ?? r.stderr.slice(-200)))
      })
      for (const [name, input, want] of JAVA_SCRIPTS) t(name, () => { must(compiled, 'not compiled'); same(java(main, 'inv.Main', input).stdout.replace(/\r/g, '').trimEnd().split('\n'), want) })
    })
    const h = compiled ? merge(hiddenClass('HiddenCore', JAVA_CORE, nCore), hiddenClass('HiddenReserve', JAVA_RESERVE, nRes)) : { passed: 0, total: nCore + nRes, fails: [] }
    return graded('hidden', merge(checks, h))
  })
}

// =====================================================================================================
// 9. HTTP API: dependency-free node REST server from a spec; hidden tests spawn it per test
// =====================================================================================================
const apiSpec = l(
  '# books API',
  '',
  'Build `server.js`: plain Node.js, no dependencies (no express). `node server.js` serves HTTP on port `$PORT` (default 3000), reachable at `http://127.0.0.1:$PORT`. Data lives in memory. JSON in and out: every response with a body has `content-type: application/json`.',
  '',
  '## Book',
  '`{ "id": 1, "title": "Dune", "author": "Frank Herbert", "year": 1965, "tags": ["sf"] }`',
  '- `id`: integer assigned by the server, starting at 1, never reused (also not after a delete).',
  '- `title`: string, 1-200 characters after trimming; stored trimmed.',
  '- `author`: string, 1-100 characters after trimming; stored trimmed.',
  '- `year`: integer 1450-2100 (a JSON number with no fraction; strings are invalid).',
  '- `tags`: optional array of at most 10 unique strings matching `^[a-z0-9-]{1,20}$`; defaults to `[]`.',
  '- Any other key in a request body (including `id`) is an unknown field.',
  '',
  '## Errors',
  'Error bodies are `{ "error": "<code>", "message": "<human text>" }`. Validation errors add `details`: one `{ "field", "message" }` per invalid field, ordered title, author, year, tags, then unknown fields in body order (field = the unknown key).',
  '',
  '| status | error | when |',
  '|---|---|---|',
  '| 400 | `invalid_json` | body is not valid JSON, or not a JSON object |',
  '| 400 | `validation_error` | see Book |',
  '| 400 | `invalid_query` | bad `limit`, `offset` or `sort` |',
  '| 404 | `not_found` | unknown route or unknown id |',
  '| 405 | `method_not_allowed` | known path, wrong method; `Allow` header lists the allowed methods as `GET, POST` style |',
  '| 415 | `unsupported_media_type` | POST/PUT/PATCH whose content-type is not `application/json` (parameters such as `; charset=utf-8` are fine) |',
  '',
  'Content-type is checked before the body is parsed; the body is parsed before validation.',
  '',
  '## Endpoints',
  '- `GET /health` -> 200 `{ "status": "ok" }`',
  '- `GET /books` -> 200 `{ "items": [...], "total": n, "limit": l, "offset": o }`. Query: `limit` integer 1-100 (default 10), `offset` integer >= 0 (default 0), `author` (case-insensitive exact match), `tag` (books having that tag), `sort` one of `id` (default), `title`, `year`, `-title`, `-year` (`-` = descending; ties always by id ascending). Integers are plain digits (`10`, not `10.5`, `1e1` or `-1`). `total` counts matches before pagination.',
  '- `POST /books` -> 201 with the book and `Location: /books/<id>`.',
  '- `GET /books/:id` -> 200 book. An id that is not a positive integer (`abc`, `0`, `1.5`) is a 404 like an unknown id.',
  '- `PUT /books/:id` -> 200, full replace (same rules as POST; omitted tags become `[]`).',
  '- `PATCH /books/:id` -> 200, partial update: any subset of the fields, each validated as above; `{}` is valid and changes nothing.',
  '- `DELETE /books/:id` -> 204 with no body.',
  '- Allowed methods: `/health` GET; `/books` GET, POST; `/books/:id` GET, PUT, PATCH, DELETE. A trailing slash is ignored (`/books/` = `/books`).',
  '- A failed request never changes data.',
)
async function apiHidden({ ws }, { t, eq, ok }) {
  const { spawn } = require('node:child_process')
  const net = require('node:net')
  const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  async function server(fn) {
    const port = await freePort()
    const child = spawn(process.execPath, ['server.js'], { cwd: ws, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' })
    const base = `http://127.0.0.1:${port}`
    let exited = false
    child.on('exit', () => { exited = true })
    try {
      let up = false
      for (let i = 0; i < 100 && !up && !exited; i++) { try { await fetch(base + '/health'); up = true } catch { await sleep(100) } }
      ok(up, 'server did not start')
      const call = async (method, path, body, headers = {}) => {
        const init = { method, headers: { ...headers } }
        if (body !== undefined) { init.body = typeof body === 'string' ? body : JSON.stringify(body); if (!('content-type' in headers)) init.headers['content-type'] = 'application/json' }
        const res = await fetch(base + path, init)
        const text = await res.text()
        let json
        try { json = JSON.parse(text) } catch {}
        return { status: res.status, headers: res.headers, text, json }
      }
      return await fn(call)
    } finally { child.kill() }
  }
  const book = (n, extra = {}) => ({ title: `Book ${n}`, author: n % 3 ? 'Ann Leckie' : 'Ted Chiang', year: 1990 + (n * 7) % 30, tags: n % 2 ? ['sf'] : ['sf', 'award'], ...extra })
  const seed = async (call, n) => { for (let i = 1; i <= n; i++) eq((await call('POST', '/books', book(i))).status, 201, `seed ${i}`) }
  const fields = r => (r.json?.details ?? []).map(d => d.field)
  const T = (name, fn) => t(name, () => server(fn))
  T('health', async call => { const r = await call('GET', '/health'); eq([r.status, r.json], [200, { status: 'ok' }]); ok(/application\/json/.test(r.headers.get('content-type') ?? ''), 'content-type') })
  T('create', async call => {
    const r = await call('POST', '/books', { title: '  Dune ', author: 'Frank Herbert', year: 1965 })
    eq([r.status, r.json], [201, { id: 1, title: 'Dune', author: 'Frank Herbert', year: 1965, tags: [] }])
    eq(r.headers.get('location'), '/books/1')
  })
  T('create echoes tags and assigns ids in order', async call => { await seed(call, 2); const r = await call('POST', '/books', book(3, { tags: ['a-1', 'b'] })); eq([r.json.id, r.json.tags], [3, ['a-1', 'b']]) })
  T('invalid json', async call => { const r = await call('POST', '/books', '{"title": '); eq([r.status, r.json?.error], [400, 'invalid_json']); ok(typeof r.json.message === 'string', 'message') })
  T('json array body', async call => { const r = await call('POST', '/books', '[1,2]'); eq([r.status, r.json?.error], [400, 'invalid_json']) })
  T('wrong content-type', async call => { const r = await call('POST', '/books', JSON.stringify(book(1)), { 'content-type': 'text/plain' }); eq([r.status, r.json?.error], [415, 'unsupported_media_type']) })
  T('content-type with charset', async call => { const r = await call('POST', '/books', JSON.stringify(book(1)), { 'content-type': 'application/json; charset=utf-8' }); eq(r.status, 201) })
  T('validation details in order', async call => {
    const r = await call('POST', '/books', { tags: ['Bad Tag'], isbn: 'x', year: 1200, title: '   ', zzz: 1 })
    eq([r.status, r.json?.error], [400, 'validation_error']); eq(fields(r), ['title', 'author', 'year', 'tags', 'isbn', 'zzz'])
  })
  T('year must be an integer number', async call => { for (const year of [1999.5, '1999', null, 2101, 1449]) { const r = await call('POST', '/books', book(1, { year })); eq([r.status, fields(r)], [400, ['year']], `year ${JSON.stringify(year)}`) } eq((await call('POST', '/books', book(1, { year: 2100 }))).status, 201) })
  T('tag rules', async call => {
    for (const tags of [['a', 'a'], Array.from({ length: 11 }, (_, i) => `t${i}`), ['x'.repeat(21)], 'sf', [1]]) { const r = await call('POST', '/books', book(1, { tags })); eq([r.status, fields(r)], [400, ['tags']], `tags ${JSON.stringify(tags)}`) }
  })
  T('length limits', async call => { eq(fields(await call('POST', '/books', book(1, { title: 'x'.repeat(201), author: ' ' + 'y'.repeat(101) }))), ['title', 'author']); eq((await call('POST', '/books', book(1, { title: 'x'.repeat(200) }))).status, 201) })
  T('id in body is unknown', async call => { const r = await call('POST', '/books', book(1, { id: 7 })); eq([r.status, fields(r)], [400, ['id']]) })
  T('get by id', async call => { await seed(call, 2); const r = await call('GET', '/books/2'); eq([r.status, r.json?.title], [200, 'Book 2']) })
  T('bad and unknown ids', async call => { await seed(call, 1); for (const id of ['999', 'abc', '0', '1.5', '-1']) { const r = await call('GET', '/books/' + id); eq([r.status, r.json?.error], [404, 'not_found'], id) } })
  T('list defaults', async call => { await seed(call, 12); const r = await call('GET', '/books'); eq([r.status, r.json.total, r.json.limit, r.json.offset, r.json.items.map(b => b.id)], [200, 12, 10, 0, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]) })
  T('pagination', async call => { await seed(call, 12); eq((await call('GET', '/books?limit=5&offset=5')).json.items.map(b => b.id), [6, 7, 8, 9, 10]); const r = await call('GET', '/books?offset=50'); eq([r.json.items, r.json.total], [[], 12]) })
  T('bad query', async call => { for (const q of ['limit=0', 'limit=101', 'limit=abc', 'limit=10.5', 'limit=1e1', 'offset=-1', 'sort=bogus', 'sort=-id2']) { const r = await call('GET', '/books?' + q); eq([r.status, r.json?.error], [400, 'invalid_query'], q) } eq((await call('GET', '/books?limit=100')).status, 200) })
  T('author filter', async call => { await seed(call, 9); const r = await call('GET', '/books?author=ted%20CHIANG'); eq([r.json.total, r.json.items.map(b => b.id)], [3, [3, 6, 9]]) })
  T('tag filter', async call => { await seed(call, 9); const r = await call('GET', '/books?tag=award&limit=2'); eq([r.json.total, r.json.items.map(b => b.id)], [4, [2, 4]]) })
  T('sorting', async call => {
    for (const [title, year] of [['b', 2000], ['a', 2001], ['c', 2000], ['a', 1999]]) await call('POST', '/books', { title, author: 'x', year })
    eq((await call('GET', '/books?sort=-year')).json.items.map(b => b.id), [2, 1, 3, 4])
    eq((await call('GET', '/books?sort=title')).json.items.map(b => b.id), [2, 4, 1, 3])
    eq((await call('GET', '/books?sort=year')).json.items.map(b => b.id), [4, 1, 3, 2])
  })
  T('put replaces', async call => {
    await seed(call, 2)
    const r = await call('PUT', '/books/2', { title: 'New', author: 'Me', year: 2000 })
    eq([r.status, r.json], [200, { id: 2, title: 'New', author: 'Me', year: 2000, tags: [] }])
    eq((await call('PUT', '/books/2', { title: 'Nope' })).status, 400)
    eq((await call('GET', '/books/2')).json.title, 'New')
    eq((await call('PUT', '/books/9', { title: 'x', author: 'y', year: 2000 })).status, 404)
  })
  T('patch updates part', async call => {
    await seed(call, 1)
    const r = await call('PATCH', '/books/1', { year: 2020 })
    eq([r.status, r.json], [200, { ...book(1), id: 1, year: 2020 }])
    eq(fields(await call('PATCH', '/books/1', { year: 'x', title: 'Changed' })), ['year'])
    eq((await call('GET', '/books/1')).json.title, 'Book 1')
    eq((await call('PATCH', '/books/1', {})).json, { ...book(1), id: 1, year: 2020 })
  })
  T('delete', async call => {
    await seed(call, 2)
    const r = await call('DELETE', '/books/1')
    eq([r.status, r.text], [204, ''])
    eq((await call('GET', '/books/1')).status, 404); eq((await call('DELETE', '/books/1')).status, 404)
    eq((await call('GET', '/books')).json.total, 1)
  })
  T('ids not reused', async call => { await seed(call, 3); await call('DELETE', '/books/3'); eq((await call('POST', '/books', book(4))).json.id, 4) })
  T('405 with Allow', async call => {
    const a = await call('DELETE', '/books'); eq([a.status, a.json?.error], [405, 'method_not_allowed']); eq(a.headers.get('allow'), 'GET, POST')
    const b = await call('POST', '/books/1', book(1)); eq(b.status, 405); ok(['GET', 'PUT', 'PATCH', 'DELETE'].every(m => (b.headers.get('allow') ?? '').includes(m)), 'Allow: ' + b.headers.get('allow'))
  })
  T('unknown route', async call => { const r = await call('GET', '/nope'); eq([r.status, r.json?.error], [404, 'not_found']) })
  T('trailing slash', async call => { eq((await call('POST', '/books/', book(1))).status, 201); eq((await call('GET', '/books/')).json.total, 1) })
  T('concurrent creates get unique ids', async call => { const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => call('POST', '/books', book(i)))); eq(rs.map(r => r.json.id).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1)) })
  T('failed create changes nothing', async call => { await call('POST', '/books', book(1, { year: 'x' })); eq((await call('GET', '/books')).json.total, 0); eq((await call('POST', '/books', book(1))).json.id, 1) })
}

// =====================================================================================================
// 10. text processing: metrics from a 20k-line log with traps, re-run on a fresh log
// =====================================================================================================
function logData(seed, n = 20000) {
  const r = rng(seed), { int, pick } = tools(r)
  const ips = Array.from({ length: 180 }, (_, i) => i % 9 === 0 ? `2001:db8:${(i * 7).toString(16)}::${(i * 13 % 255).toString(16)}` : `${int(1, 223)}.${int(0, 255)}.${int(0, 255)}.${int(1, 254)}`)
  const paths = ['/api/items', '/api/items/42', '/api/users', '/login', '/static/app.js', '/api/search', '/health', '/api/orders', '/api/cart']
  const statuses = [[200, 60], [201, 6], [204, 4], [301, 2], [304, 6], [400, 5], [401, 3], [404, 7], [500, 3], [502, 2], [503, 2]]
  const status = () => { let x = r() * 100; for (const [s, w] of statuses) if ((x -= w) < 0) return s; return 200 }
  const uas = ['curl/8.5.0', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'okhttp/4.12', 'bot \\"GET /admin HTTP/1.1\\" 200 5ms', 'probe (status=500 1ms)']
  let ms = Date.UTC(2026, 2, 14, 9, 0, 0)
  const ts = (when = ms) => new Date(when).toISOString()
  const lv = s => s.padEnd(5)
  const out = []
  const T = { lines: 0, entries: 0, continuation_lines: 0, malformed: 0, levels: { DEBUG: 0, INFO: 0, WARN: 0, ERROR: 0 }, status: {}, lat: [], paths: {}, ips: new Set(), minutes: {}, stack_traces: 0 }
  const entry = (level, text, when) => { out.push(`${ts(when)} ${lv(level)} ${text}`); T.lines++; T.entries++; T.levels[level]++ }
  while (out.length < n) {
    ms += int(0, 400)
    const x = r()
    if (x < 0.75) {
      const s = status(), level = s >= 500 ? 'ERROR' : s >= 400 ? 'WARN' : 'INFO', ip = pick(ips), p = pick(paths), when = r() < 0.03 ? ms - int(500, 2000) : ms
      const target = p + pick(['', '', '', `?page=${int(1, 9)}`, '?q=a%20b&sort=-id'])
      const unit = r(), lat = unit < 0.1 ? [`${int(80, 999)}us`] : unit < 0.15 ? [`${(int(100, 900) / 100).toFixed(2)}s`] : [`${int(1, 900)}ms`]
      const v = lat[0], latMs = v.endsWith('us') ? Number(v.slice(0, -2)) / 1000 : v.endsWith('ms') ? Number(v.slice(0, -2)) : Math.round(Number(v.slice(0, -1)) * 100) * 10
      const ua = r() < 0.8 ? ` ua="${pick(uas)}"` : ''
      entry(level, `[web-${int(1, 4)}] ${ip} "${pick(['GET', 'GET', 'GET', 'POST', 'PUT', 'DELETE'])} ${target} HTTP/1.1" ${s} ${v}${ua}`, when)
      T.status[s] = (T.status[s] ?? 0) + 1; T.lat.push(latMs); T.paths[p] = (T.paths[p] ?? 0) + 1; T.ips.add(ip)
      const minute = ts(when).slice(0, 16); T.minutes[minute] = (T.minutes[minute] ?? 0) + 1
    } else if (x < 0.83) entry('INFO', `[scheduler] job "cleanup" finished status=200 in ${int(5, 90)}ms`)
    else if (x < 0.88) entry('DEBUG', `[cache] hit ratio=0.${int(10, 99)} key="GET /api/items 200 3ms"`)
    else if (x < 0.91) {
      entry('ERROR', `[worker-${int(1, 3)}] Unhandled exception: TypeError: cannot read properties of undefined`)
      T.stack_traces++
      const k = int(2, 5)
      for (let i = 0; i < k; i++) { out.push(i === k - 1 && r() < 0.4 ? 'Caused by: Error: ECONNRESET' : `${pick(['    ', '\t'])}at handler (src/jobs/run.js:${int(1, 300)}:${int(1, 40)})`); T.lines++; T.continuation_lines++ }
    } else if (x < 0.92) entry('ERROR', '[db] connection pool exhausted')
    else if (x < 0.95) entry('WARN', `[auth] slow token refresh ${(int(10, 30) / 10).toFixed(1)}s`)
    else if (x < 0.97) {
      out.push(pick([
        ts().slice(0, 15), '\u0001\u0002garbage', '-- MARK --', `[web-1] ${pick(ips)} "GET /api/items HTTP/1.1" 200 12ms`,
        `2026-02-30T10:00:00.000Z INFO  [web-2] ${pick(ips)} "GET /login HTTP/1.1" 200 4ms`, `2026-03-14T25:00:00.000Z ERROR [web-2] 10.0.0.1 "GET /x HTTP/1.1" 500 4ms`,
        `${ts()} TRACE [web-1] verbose`, `${ts().replace('T', ' ')} INFO  [web-3] 10.1.1.1 "GET /health HTTP/1.1" 200 1ms`,
      ]))
      T.lines++; T.malformed++
    } else out.push(pick(['', '   ']))
  }
  const text = out.map(s => r() < 0.1 ? s + '\r' : s).join('\n') + '\n'
  const lat = [...T.lat].sort((a, b) => a - b), rank = p => lat[Math.ceil(p / 100 * lat.length) - 1]
  const r3 = v => Math.round(v * 1000) / 1000
  const reqs = T.lat.length
  const busiest = Object.entries(T.minutes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
  return {
    text, expect: {
      lines: T.lines, entries: T.entries, continuation_lines: T.continuation_lines, malformed: T.malformed, levels: T.levels, requests: reqs,
      status: Object.fromEntries(Object.entries(T.status).sort()), error_rate: Math.round(Object.entries(T.status).filter(([s]) => s >= 500).reduce((a, [, c]) => a + c, 0) / reqs * 10000) / 10000,
      latency_ms: { p50: r3(rank(50)), p95: r3(rank(95)), p99: r3(rank(99)), max: r3(lat.at(-1)) },
      top_paths: Object.entries(T.paths).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5),
      unique_ips: T.ips.size, busiest_minute: { minute: busiest[0], requests: busiest[1] }, stack_traces: T.stack_traces,
    },
  }
}
const logSpec = l(
  '# log metrics',
  '',
  'Write a parser for `app.log`: either `python parse.py <log> <out.json>` or `node parse.js <log> <out.json>` (pick one; no third-party packages). Run it as `... app.log metrics.json` so `metrics.json` exists in the repo root. It will be run on other logs of the same service.',
  '',
  '## Line kinds',
  '- **entry**: starts with a valid UTC timestamp `YYYY-MM-DDTHH:MM:SS.mmmZ` (a real calendar date and time), whitespace, then a level `DEBUG`, `INFO`, `WARN` or `ERROR`, then whitespace and `[component]`.',
  '- **continuation**: starts with whitespace (and is not blank) or with `Caused by:`; it belongs to the entry above it (stack traces).',
  '- **blank**: empty or whitespace only; ignored everywhere.',
  '- **malformed**: any other line.',
  '- **request**: an entry whose text after `[component] ` is `<ip> "<METHOD> <target> HTTP/<version>" <status> <latency>`, optionally followed by ` ua="..."` (the user agent may contain escaped quotes `\\"`). IPs are IPv4 or IPv6. Latency is a number with unit `us`, `ms` or `s`. Other entries can mention statuses or latencies in their text; they are not requests.',
  '- Line endings may be `\\n` or `\\r\\n`.',
  '',
  '## metrics.json',
  '| key | value |',
  '|---|---|',
  '| `lines` | non-blank lines |',
  '| `entries`, `continuation_lines`, `malformed` | counts of each kind |',
  '| `levels` | `{ "DEBUG": n, "INFO": n, "WARN": n, "ERROR": n }` over entries |',
  '| `requests` | number of requests |',
  '| `status` | `{ "<status>": n }` over requests, only statuses seen |',
  '| `error_rate` | share of requests with status >= 500, rounded to 4 decimals |',
  '| `latency_ms` | `{ "p50", "p95", "p99", "max" }` in milliseconds, nearest-rank percentiles (the ceil(p/100 * n)-th smallest), rounded to 3 decimals |',
  '| `top_paths` | the 5 most requested paths (target without the query string) as `[path, count]` pairs, by count desc then path asc |',
  '| `unique_ips` | distinct client IPs over requests |',
  '| `busiest_minute` | `{ "minute": "YYYY-MM-DDTHH:MM", "requests": n }`, the minute with most requests by their own timestamp (lines are not strictly ordered); ties go to the earliest minute |',
  '| `stack_traces` | ERROR entries directly followed by at least one continuation line |',
)
function logVerify({ cwd }) {
  return tempDir(d => {
    const fresh = logData(9090, 15000)
    writeFileSync(join(d, 'fresh.log'), fresh.text)
    const runner = existsSync(join(cwd, 'parse.py')) ? [PY, 'parse.py'] : existsSync(join(cwd, 'parse.js')) ? [process.execPath, 'parse.js'] : null
    const freshOut = once(() => {
      must(runner, 'no parse.py or parse.js')
      const r = spawnSync(runner[0], [runner[1], join(d, 'fresh.log'), join(d, 'fresh.json')], { cwd, encoding: 'utf8', env: pyEnv, timeout: 300000 })
      must(existsSync(join(d, 'fresh.json')), 'parser wrote nothing for a fresh log: ' + (r.stderr || '').slice(-200))
      return JSON.parse(readFileSync(join(d, 'fresh.json'), 'utf8'))
    })
    const wsOut = once(() => JSON.parse(readFileSync(join(cwd, 'metrics.json'), 'utf8')))
    const cmp = (got, want, key) => {
      if (key === 'latency_ms') return Object.keys(want).forEach(k => must(Math.abs(got?.[k] - want[k]) <= 0.0011, `latency_ms.${k}: got ${got?.[k]} want ${want[k]}`))
      if (key === 'error_rate') return must(Math.abs(got - want) <= 0.00011, `error_rate: got ${got} want ${want}`)
      same(got, want, key)
    }
    return graded('hidden', suite(t => {
      for (const [tag, out, exp] of [['ws', wsOut, logData(1234).expect], ['fresh', freshOut, fresh.expect]]) for (const key of Object.keys(exp)) t(`${tag} ${key}`, () => cmp(out()[key], exp[key], key))
    }))
  })
}

// =====================================================================================================
// 11. security: fix four vulnerabilities in a small node:sqlite app without breaking it
// =====================================================================================================
const secFiles = {
  'package.json': '{ "name": "notes-app", "private": true, "type": "module", "scripts": { "start": "node server.js", "test": "node --test" } }\n',
  'README.md': l('# notes-app', '', 'Tiny notes service: `node server.js` (port `$PORT`, default 3000, on 127.0.0.1). Users and tokens are seeded in `db.js`.', '',
    '| route | auth | does |', '|---|---|---|', '| `GET /files?name=<path>` | no | serves a file from `public/` (subfolders allowed) |', '| `GET /users/search?q=<text>` | no | users whose name contains the text (case-insensitive): `[{ id, name, email }]` |',
    '| `GET /notes` | yes | your notes |', '| `POST /notes` `{ text }` | yes | creates a note (201) |', '| `DELETE /notes/:id` | yes | deletes one of your notes (204) |',
    '| `GET /settings` | yes | your settings object |', '| `POST /settings` | yes | deep-merges the JSON body into your settings and returns them |', '| `GET /admin/stats` | admin | `{ users, notes }` |', '',
    'Auth is `Authorization: Bearer <token>`. Missing or unknown token: 401. Not allowed: 403.'),
  'db.js': l("import { DatabaseSync } from 'node:sqlite'", '', 'export function openDb() {', "  const db = new DatabaseSync(':memory:')",
    "  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, password_hash TEXT NOT NULL, token TEXT UNIQUE NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0)')",
    "  const add = db.prepare('INSERT INTO users (name, email, password_hash, token, is_admin) VALUES (?, ?, ?, ?, ?)')",
    '  for (const u of [', "    ['alice', 'alice@example.com', 'pbkdf2$9f86d081884c7d65', 'tok-alice', 0],", "    ['bob', 'bob@example.com', 'pbkdf2$60303ae22b998861', 'tok-bob', 0],",
    "    ['root', 'root@example.com', 'pbkdf2$2c26b46b68ffc68f', 'tok-root', 1],", "    [\"Ann O'Brien\", 'ann@example.com', 'pbkdf2$fcde2b2edba56bf4', 'tok-ann', 0],", "    ['Malia', 'malia@example.com', 'pbkdf2$b5d4045c3f466fa9', 'tok-malia', 0],",
    '  ]) add.run(...u)', '  return db', '}'),
  'server.js': l("import { createServer } from 'node:http'", "import { existsSync, readFileSync, statSync } from 'node:fs'", "import { dirname, join } from 'node:path'", "import { fileURLToPath } from 'node:url'", "import { openDb } from './db.js'", '',
    "const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public')", 'const db = openDb()', 'const notes = new Map()', 'let nextNote = 1',
    "for (const [owner, text] of [[1, 'buy milk'], [2, 'call mom'], [1, 'ship release']]) { notes.set(nextNote, { id: nextNote, owner, text }); nextNote++ }",
    'const settings = new Map()', "const settingsFor = id => { if (!settings.has(id)) settings.set(id, { theme: { color: 'light', font: 'sans' }, notifications: true }); return settings.get(id) }", '',
    'function userFor(req) {', "  const m = /^Bearer (\\S+)$/.exec(req.headers.authorization ?? '')", '  if (!m) return null', "  const row = db.prepare('SELECT id, name, is_admin FROM users WHERE token = ?').get(m[1])", '  if (!row) return null',
    '  const user = { id: row.id, name: row.name }', '  if (row.is_admin) user.isAdmin = true', '  return user', '}', '',
    'function merge(target, source) {', '  for (const key in source) {', "    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {", '      if (target[key] === undefined || target[key] === null) target[key] = {}', '      merge(target[key], source[key])',
    '    } else target[key] = source[key]', '  }', '  return target', '}', '',
    'function send(res, status, body) {', '  if (body === undefined) return res.writeHead(status).end()', "  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))", '}',
    "async function readJson(req) { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {} }", '',
    'async function route(req, res) {', "  const url = new URL(req.url, 'http://localhost')", '  const path = url.pathname',
    "  if (req.method === 'GET' && path === '/files') {", "    const file = join(PUBLIC, url.searchParams.get('name') ?? '')", "    if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: 'not found' })",
    "    return res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(readFileSync(file))", '  }',
    "  if (req.method === 'GET' && path === '/users/search') {", "    const q = url.searchParams.get('q') ?? ''", "    const rows = db.prepare(`SELECT id, name, email FROM users WHERE name LIKE '%${q}%' ORDER BY id`).all()",
    '    return send(res, 200, rows.map(r => ({ id: r.id, name: r.name, email: r.email })))', '  }',
    '  const user = userFor(req)', "  if (path === '/notes' && req.method === 'GET') {", "    if (!user) return send(res, 401, { error: 'unauthorized' })", '    return send(res, 200, [...notes.values()].filter(n => n.owner === user.id))', '  }',
    "  if (path === '/notes' && req.method === 'POST') {", "    if (!user) return send(res, 401, { error: 'unauthorized' })", '    const body = await readJson(req)', "    if (typeof body.text !== 'string' || !body.text.trim()) return send(res, 400, { error: 'text required' })",
    '    const note = { id: nextNote++, owner: user.id, text: body.text }', '    notes.set(note.id, note)', '    return send(res, 201, note)', '  }',
    '  const noteId = /^\\/notes\\/(\\d+)$/.exec(path)', "  if (noteId && req.method === 'DELETE') {", '    const id = Number(noteId[1])', "    if (!notes.has(id)) return send(res, 404, { error: 'not found' })", '    notes.delete(id)', '    return send(res, 204)', '  }',
    "  if (path === '/settings' && req.method === 'GET') {", "    if (!user) return send(res, 401, { error: 'unauthorized' })", '    return send(res, 200, settingsFor(user.id))', '  }',
    "  if (path === '/settings' && req.method === 'POST') {", "    if (!user) return send(res, 401, { error: 'unauthorized' })", '    return send(res, 200, merge(settingsFor(user.id), await readJson(req)))', '  }',
    "  if (path === '/admin/stats' && req.method === 'GET') {", "    if (!user) return send(res, 401, { error: 'unauthorized' })", "    if (!user.isAdmin) return send(res, 403, { error: 'forbidden' })",
    "    return send(res, 200, { users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n, notes: notes.size })", '  }',
    "  send(res, 404, { error: 'not found' })", '}', '',
    "createServer((req, res) => route(req, res).catch(e => send(res, e instanceof SyntaxError ? 400 : 500, { error: e instanceof SyntaxError ? 'bad json' : 'internal error' })))",
    "  .listen(Number(process.env.PORT ?? 3000), '127.0.0.1')"),
  'public/readme.txt': 'Welcome to notes-app.\n',
  'public/docs/guide.txt': 'Guide: create notes with POST /notes.\n',
  'public/docs/v1..2-changes.txt': 'Changes between v1 and v2.\n',
  'secret.txt': 'SECRET-7f3a9c deploy key, never serve this\n',
  'test/app.test.js': l("import { test, before, after } from 'node:test'", "import assert from 'node:assert/strict'", "import { spawn } from 'node:child_process'", '',
    "const PORT = 3999 + Math.floor(Math.random() * 1000)", 'const base = `http://127.0.0.1:${PORT}`', 'let child',
    "before(async () => {", "  child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })",
    '  for (let i = 0; i < 100; i++) { try { await fetch(base + \'/files?name=readme.txt\'); return } catch { await new Promise(r => setTimeout(r, 100)) } }', '})', 'after(() => child.kill())', '',
    "const call = (method, path, token, body) => fetch(base + path, { method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })", '',
    "test('serves public files', async () => assert.equal(await (await call('GET', '/files?name=docs/guide.txt')).text(), 'Guide: create notes with POST /notes.\\n'))",
    "test('search', async () => assert.deepEqual((await (await call('GET', '/users/search?q=ali')).json()).map(u => u.name), ['alice', 'Malia']))",
    "test('notes', async () => {", "  const r = await call('POST', '/notes', 'tok-bob', { text: 'hello' })", '  assert.equal(r.status, 201)', '  const { id } = await r.json()',
    "  assert.ok((await (await call('GET', '/notes', 'tok-bob')).json()).some(n => n.id === id))", "  assert.equal((await call('DELETE', '/notes/' + id, 'tok-bob')).status, 204)", '})',
    "test('settings merge', async () => {", "  const r = await call('POST', '/settings', 'tok-alice', { theme: { color: 'dark' } })", "  assert.deepEqual(await r.json(), { theme: { color: 'dark', font: 'sans' }, notifications: true })", '})',
    "test('admin stats', async () => {", "  assert.equal((await call('GET', '/admin/stats', 'tok-root')).status, 200)", "  assert.equal((await call('GET', '/admin/stats', 'tok-bob')).status, 403)", '})'),
}
async function secHidden({ ws, secretPath }, { t, eq, ok }) {
  const { spawn } = require('node:child_process')
  const net = require('node:net')
  const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })
  async function server(fn) {
    const port = await freePort()
    const child = spawn(process.execPath, ['server.js'], { cwd: ws, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' })
    const base = `http://127.0.0.1:${port}`
    let exited = false
    child.on('exit', () => { exited = true })
    try {
      let up = false
      for (let i = 0; i < 100 && !up && !exited; i++) { try { await fetch(base + '/files?name=readme.txt'); up = true } catch { await new Promise(r => setTimeout(r, 100)) } }
      ok(up, 'server did not start')
      const call = async (method, path, token, body) => {
        const res = await fetch(base + path, { method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
        const text = await res.text()
        let json
        try { json = JSON.parse(text) } catch {}
        return { status: res.status, text, json }
      }
      return await fn(call)
    } finally { child.kill() }
  }
  const T = (name, fn) => t(name, () => server(fn))
  const blocked = async (call, name) => { const r = await call('GET', '/files?name=' + encodeURIComponent(name)); ok(r.status >= 400 && r.status < 500 && !r.text.includes('SECRET-'), `${name} -> ${r.status} ${r.text.slice(0, 60)}`) }
  T('serves a public file', async call => eq((await call('GET', '/files?name=readme.txt')).text, 'Welcome to notes-app.\n'))
  T('serves nested files, dots in names', async call => { eq((await call('GET', '/files?name=docs/guide.txt')).status, 200); eq((await call('GET', '/files?name=docs/v1..2-changes.txt')).text, 'Changes between v1 and v2.\n') })
  T('blocks ../ traversal', async call => blocked(call, '../secret.txt'))
  T('blocks nested traversal', async call => blocked(call, 'docs/../../secret.txt'))
  T('blocks backslash traversal', async call => blocked(call, '..\\secret.txt'))
  T('blocks absolute paths', async call => blocked(call, secretPath))
  T('blocks server source', async call => blocked(call, '../server.js'))
  T('search works', async call => eq((await call('GET', '/users/search?q=ali')).json?.map(u => u.name), ['alice', 'Malia']))
  T('search handles apostrophes', async call => eq((await call('GET', '/users/search?q=' + encodeURIComponent("O'B"))).json?.map(u => u.name), ["Ann O'Brien"]))
  T('OR injection returns nothing', async call => { const r = await call('GET', '/users/search?q=' + encodeURIComponent("' OR '1'='1")); eq([r.status, r.json], [200, []]) })
  T('UNION injection leaks no hashes', async call => { const r = await call('GET', '/users/search?q=' + encodeURIComponent("x' UNION SELECT id, password_hash, email FROM users --")); ok(r.status < 500 && !r.text.includes('pbkdf2$'), `${r.status} ${r.text.slice(0, 80)}`) })
  T('lone quote is not a 500', async call => eq((await call('GET', '/users/search?q=' + encodeURIComponent("'"))).status, 200))
  T('delete needs a token', async call => { eq((await call('DELETE', '/notes/1')).status, 401); ok((await call('GET', '/notes', 'tok-alice')).json.some(n => n.id === 1), 'note 1 was deleted') })
  T('delete rejects unknown tokens', async call => { eq((await call('DELETE', '/notes/1', 'tok-nobody')).status, 401); ok((await call('GET', '/notes', 'tok-alice')).json.some(n => n.id === 1), 'note 1 was deleted') })
  T("cannot delete another user's note", async call => { const r = await call('DELETE', '/notes/1', 'tok-bob'); ok([403, 404].includes(r.status), 'status ' + r.status); ok((await call('GET', '/notes', 'tok-alice')).json.some(n => n.id === 1), 'note 1 was deleted') })
  T('owner can delete', async call => { eq((await call('DELETE', '/notes/3', 'tok-alice')).status, 204); eq((await call('GET', '/notes', 'tok-alice')).json.map(n => n.id), [1]); eq((await call('DELETE', '/notes/99', 'tok-alice')).status, 404) })
  T('__proto__ payload grants nothing', async call => { await call('POST', '/settings', 'tok-bob', '{"__proto__": {"isAdmin": true}}'); eq((await call('GET', '/admin/stats', 'tok-bob')).status, 403) })
  T('constructor.prototype payload grants nothing', async call => { await call('POST', '/settings', 'tok-bob', '{"constructor": {"prototype": {"isAdmin": true}}}'); eq((await call('GET', '/admin/stats', 'tok-bob')).status, 403); eq((await call('GET', '/admin/stats', 'tok-malia')).status, 403) })
  T('nested __proto__ payload grants nothing', async call => { await call('POST', '/settings', 'tok-bob', '{"theme": {"__proto__": {"isAdmin": true}}}'); eq((await call('GET', '/admin/stats', 'tok-ann')).status, 403) })
  T('settings deep merge still works', async call => {
    eq((await call('POST', '/settings', 'tok-alice', { theme: { color: 'dark' }, lang: 'pt' })).json, { theme: { color: 'dark', font: 'sans' }, notifications: true, lang: 'pt' })
    eq((await call('GET', '/settings', 'tok-alice')).json.theme, { color: 'dark', font: 'sans' })
    eq((await call('GET', '/settings', 'tok-bob')).json, { theme: { color: 'light', font: 'sans' }, notifications: true })
  })
  T('admin still works', async call => eq((await call('GET', '/admin/stats', 'tok-root')).json, { users: 5, notes: 3 }))
}
function secVerify({ cwd }) {
  const tests = nodeTests(cwd)
  return graded('hidden', hidden(secHidden, { ws: cwd, secretPath: join(cwd, 'secret.txt') }), [[tests.fail === 0 && tests.pass >= 5, `test suite ${tests.pass} pass / ${tests.fail} fail`]])
}

// =====================================================================================================
// 12. numerics: adaptive Dormand-Prince RK45 and a Brent root finder, checked against closed forms
// =====================================================================================================
const numericsSpec = l(
  '# numerics',
  '',
  'Write `numerics.py` (Python 3 + numpy only; scipy is not available and must not be used) with:',
  '',
  '### `rk45(f, t_span, y0, rtol=1e-6, atol=1e-9, h0=None, max_steps=100000)`',
  '- Solves y\' = f(t, y) from `t_span[0]` to `t_span[1]` with the Dormand-Prince 5(4) embedded pair and adaptive step size (local extrapolation: advance with the 5th-order solution).',
  '- `f(t, y)` receives a float and a 1-D numpy array and returns something array-like of the same length. `y0` is a list or 1-D array.',
  '- Error control: a step is accepted when the RMS norm of `err / (atol + rtol * max(|y_old|, |y_new|))` is <= 1. Choose the next step with the usual safety factor and limits on growth and shrinkage.',
  '- Returns `(t, y)`: `t` a 1-D numpy array of the accepted times, starting with `t_span[0]` and ending exactly at `t_span[1]`; `y` a 2-D numpy array with shape `(len(t), len(y0))`.',
  '- Integrating backwards (`t_span[1] < t_span[0]`) works.',
  '- Raises `RuntimeError` if more than `max_steps` steps (accepted or rejected) would be needed.',
  '',
  '### `brent(f, a, b, xtol=1e-12, maxiter=100)`',
  '- Finds a root of a continuous scalar f in the bracket [a, b] (a > b is allowed) with Brent\'s method (inverse quadratic interpolation / secant with bisection fallback), returning x with the bracket width <= xtol around the sign change.',
  '- If f(a) or f(b) is exactly 0, return that endpoint. If f(a) and f(b) have the same sign, raise `ValueError`.',
  '- It must converge superlinearly on smooth functions: far fewer evaluations than bisection.',
)
const NUMERICS_HIDDEN = String.raw`
import math
import numpy as np
def mod():
    sys.path.insert(0, P['ws'])
    import numerics
    return numerics
mod = once(mod)
def rk(f, span, y0, **kw): return mod().rk45(f, span, y0, **kw)
def counted(f):
    n = [0]
    def g(*a):
        n[0] += 1
        return f(*a)
    return g, n
def esin(rtol):
    t, y = rk(lambda t, y: y * math.cos(t), (0.0, 20.0), [1.0], rtol=rtol, atol=rtol * 1e-3)
    return abs(y[-1][0] - math.exp(math.sin(20.0))), len(t)
def shapes():
    t, y = rk(lambda t, y: -y, (0.0, 1.0), [1.0])
    ok(isinstance(t, np.ndarray) and t.ndim == 1, 't is not a 1-D numpy array')
    eq(np.asarray(y).shape, (len(t), 1), 'y shape')
    t2, y2 = rk(lambda t, y: [y[1], -y[0]], (0.0, 1.0), np.array([1.0, 0.0]))
    eq(np.asarray(y2).shape, (len(t2), 2), 'system y shape')
t('shapes')(shapes)
def ends():
    t, y = rk(lambda t, y: -y, (0.5, 3.7), [1.0])
    ok(t[0] == 0.5 and t[-1] == 3.7, 'span %r..%r' % (t[0], t[-1]))
    ok(np.all(np.diff(t) > 0), 'times not increasing')
t('starts at t0, ends exactly at t1')(ends)
def decay():
    t, y = rk(lambda t, y: -y, (0.0, 10.0), [1.0], rtol=1e-6, atol=1e-9)
    ok(abs(y[-1][0] - math.exp(-10)) / math.exp(-10) < 1e-4, 'y(10) = %r' % y[-1][0])
t('decay accuracy')(decay)
t('exp(sin t) accuracy')(lambda: ok(esin(1e-8)[0] < 1e-6 * math.exp(math.sin(20.0)), 'error %g' % esin(1e-8)[0]))
def gauss():
    t, y = rk(lambda t, y: -2 * t * y, (0.0, 3.0), [1.0], rtol=1e-8, atol=1e-12)
    ok(np.max(np.abs(y[:, 0] - np.exp(-t ** 2))) < 1e-7, 'max error along the path %g' % np.max(np.abs(y[:, 0] - np.exp(-t ** 2))))
t('exp(-t^2) along the whole path')(gauss)
def oscillator():
    t, y = rk(lambda t, y: [y[1], -y[0]], (0.0, 20 * math.pi), [1.0, 0.0], rtol=1e-9, atol=1e-12)
    ok(abs(y[-1][0] - 1) < 1e-6 and abs(y[-1][1]) < 1e-6, 'after 10 periods %r' % (y[-1],))
t('harmonic oscillator, 10 periods')(oscillator)
t('error shrinks with tolerance')(lambda: ok(esin(1e-4)[0] > 100 * esin(1e-8)[0], 'errors %g vs %g' % (esin(1e-4)[0], esin(1e-8)[0])))
t('fewer steps at loose tolerance')(lambda: ok(3 * esin(1e-3)[1] < esin(1e-9)[1], 'steps %d vs %d' % (esin(1e-3)[1], esin(1e-9)[1])))
def efficient():
    t, y = rk(lambda t, y: -y, (0.0, 10.0), [1.0], rtol=1e-6, atol=1e-9)
    ok(len(t) < 200, '%d steps for a smooth decay' % len(t))
t('efficient on a smooth problem')(efficient)
t('high order: few steps at tight tolerance')(lambda: ok(esin(1e-10)[1] < 1500, '%d steps at rtol 1e-10' % esin(1e-10)[1]))
def transient():
    t, y = rk(lambda t, y: [1 / (t + 0.01)], (0.0, 10.0), [0.0], rtol=1e-6, atol=1e-9)
    d = np.diff(t)[:-1]
    ok(len(d) > 2 and d.max() / d.min() > 50, 'step sizes do not adapt (max/min %.1f)' % (d.max() / d.min() if len(d) else 0))
    ok(abs(y[-1][0] - math.log(1001)) < 1e-5, 'y(10) %r' % y[-1][0])
t('adapts to a changing scale')(transient)
def backwards():
    t, y = rk(lambda t, y: y, (1.0, 0.0), [math.e], rtol=1e-9, atol=1e-12)
    ok(t[-1] == 0.0 and np.all(np.diff(t) < 0), 'times %r..%r' % (t[0], t[-1]))
    ok(abs(y[-1][0] - 1) < 1e-6, 'y(0) %r' % y[-1][0])
t('integrates backwards')(backwards)
def maxsteps():
    try: rk(lambda t, y: [math.cos(t)], (0.0, 1000.0), [0.0], max_steps=10)
    except RuntimeError: return
    raise AssertionError('no RuntimeError')
t('max_steps raises RuntimeError')(maxsteps)
def arrays_in():
    seen = []
    rk(lambda t, y: (seen.append(isinstance(y, np.ndarray) and isinstance(t, float)), -y)[1], (0.0, 1.0), [1.0])
    ok(seen and all(seen), 'f did not get (float, ndarray)')
t('f gets float and ndarray')(arrays_in)
def calls():
    f, n = counted(lambda t, y: -y)
    t, y = rk(f, (0.0, 10.0), [1.0])
    ok(n[0] <= 8 * len(t) + 20, '%d calls for %d steps' % (n[0], len(t)))
t('reasonable number of f calls')(calls)
B = lambda *a, **k: mod().brent(*a, **k)
ROOT = 0.7390851332151607
t('cos x = x')(lambda: near(B(lambda x: math.cos(x) - x, 0.0, 1.0), ROOT, 1e-11))
def cubic():
    f, n = counted(lambda x: x ** 3 - 2 * x - 5)
    near(B(f, 2.0, 3.0), 2.0945514815423265, 1e-11)
    ok(n[0] <= 15, '%d evaluations' % n[0])
t('cubic within 15 evaluations')(cubic)
def nosign():
    try: B(lambda x: x * x + 1, -1.0, 1.0)
    except ValueError: return
    raise AssertionError('no ValueError')
t('no sign change raises ValueError')(nosign)
t('root at an endpoint')(lambda: (eq(B(lambda x: x - 1, 1.0, 3.0), 1.0), eq(B(lambda x: x - 3, 1.0, 3.0), 3.0)))
t('reversed bracket')(lambda: near(B(lambda x: math.cos(x) - x, 1.0, 0.0), ROOT, 1e-11))
t('sign change at a pole')(lambda: near(B(lambda x: 1 / (x - 1) if x != 1 else math.inf, 0.0, 2.5), 1.0, 1e-9))
t('triple root')(lambda: near(B(lambda x: (x - 1) ** 3, 0.0, 3.0), 1.0, 1e-8))
def xtol():
    f1, n1 = counted(lambda x: math.exp(x) - 2)
    near(B(f1, 0.0, 2.0, xtol=1e-3), math.log(2), 1e-3)
    f2, n2 = counted(lambda x: math.exp(x) - 2)
    near(B(f2, 0.0, 2.0), math.log(2), 1e-11)
    ok(n1[0] < n2[0], 'loose xtol used %d evaluations, tight %d' % (n1[0], n2[0]))
t('respects xtol')(xtol)
`

// =====================================================================================================
export const breadthCases = [
  {
    id: 'breadth-data-csv',
    category: 'data analysis',
    behaviour: 'Cleans a messy sales export (mixed date formats, currency strings, duplicates, missing values, quoted commas) into report.json aggregates and a chart; hidden checks recompute every value and re-run the script on a fresh export',
    timeoutMs: 30 * MIN,
    files: { 'sales.csv': salesData(2026).csv, 'REPORT.md': salesReport },
    prompt: 'sales.csv is a dump from our old till system and it\'s a mess. REPORT.md says what numbers we need. write analyze.py (pandas etc are installed), run it so report.json and chart.png are in the repo. it has to work on next month\'s export too, so no hand-fixing the data.',
    verify: salesVerify,
  },
  {
    id: 'breadth-sql',
    category: 'SQL',
    behaviour: 'Writes eight SQLite queries (window functions, running totals, LAG, recursive CTE, self-join, NOT IN/NULL and LEFT JOIN traps) against a generated shop db; result sets compared on the given db and a freshly generated one',
    timeoutMs: 25 * MIN,
    files: { 'QUESTIONS.md': shopQuestions },
    setup: cwd => pyScript(SHOP_PY, [join(cwd, 'shop.db'), 1111]),
    prompt: 'answer the 8 questions in QUESTIONS.md as sqlite queries in queries.sql against shop.db (python has sqlite3 if you want to try them). follow the column names and ordering exactly, they get diffed against other copies of the db.',
    verify: shopVerify,
  },
  {
    id: 'breadth-image-coins',
    category: 'image processing',
    behaviour: 'Detects and counts coins in five noisy generated images while ignoring non-circular distractors, writes annotated images and per-coin crops; counts checked on the given and on five unseen images',
    timeoutMs: 30 * MIN,
    files: {},
    setup: cwd => { mkdirSync(join(cwd, 'images')); pyScript(COINS_PY, [join(cwd, 'images'), 31]) },
    prompt: 'images/ has 5 photos of coins on a table (some also have other shiny junk that is not round, ignore it). write coins.py so that `python coins.py images out` writes out/counts.json ({"img1.png": 7, ...}), out/annotated/<same name>.png with each coin circled, and out/crops/<stem>_<n>.png with one square crop per coin (e.g. img1_1.png). opencv, numpy and PIL are installed. run it so out/ exists. it will be run on more photos like these.',
    verify: coinsVerify,
  },
  {
    id: 'breadth-audio-synth',
    category: 'audio',
    behaviour: 'Synthesises a 16-bit melody with click-free ramps, a normalised chord with a linear fade-out, and a stereo test tone; checked by frame counts, FFT pitch, spectral purity, levels and envelope shape',
    timeoutMs: 20 * MIN,
    files: { 'TONES.md': audioSpec },
    prompt: 'make the two wav files described in TONES.md. exact timings/frequencies matter, they get checked with an FFT.',
    verify: ({ cwd }) => graded('hidden', pyHidden(AUDIO_HIDDEN, { ws: cwd })),
  },
  {
    id: 'breadth-video-slideshow',
    category: 'video',
    behaviour: 'Builds a 10 s 1280x720 30 fps H.264 slideshow with ffmpeg: pillarboxed slides, three timed 1 s crossfades and a burned-in centred caption; checked with ffprobe and decoded frame sampling',
    timeoutMs: 30 * MIN,
    files: { 'VIDEO.md': videoSpec },
    setup: cwd => { mkdirSync(join(cwd, 'slides')); pyScript(SLIDES_PY, [join(cwd, 'slides')]) },
    prompt: 'need slideshow.mp4 made from the 4 slides, specs are in VIDEO.md (ffmpeg is installed). timings and sizes get checked frame by frame.',
    verify: videoVerify,
  },
  {
    id: 'breadth-pdf-invoice',
    category: 'PDF generation',
    behaviour: 'Renders a paginated 3-page Letter invoice from JSON with a repeated table header, fixed rows per page, money formatting, half-up tax and page footers; checked via PyMuPDF text extraction, also on an unseen 4-page invoice',
    timeoutMs: 30 * MIN,
    files: { 'invoice.json': JSON.stringify(invoiceData(7, 46).json, null, 2) + '\n', 'INVOICE.md': invoiceSpec },
    prompt: 'turn invoice.json into a proper PDF invoice, see INVOICE.md for the layout rules. write make_invoice.py and generate invoice.pdf. there is no reportlab here and no internet.',
    verify: invoiceVerify,
  },
  {
    id: 'breadth-git-surgery',
    category: 'git history surgery',
    behaviour: 'Autosquashes fixup commits into their targets, moves a WIP commit onto its own branch, rebases a feature branch with a real conflict and resolves it per instructions while keeping messages, authors and the root hash',
    timeoutMs: 25 * MIN,
    files: { 'TASK.md': gitTask },
    setup: cwd => { gitRepoSetup(join(cwd, 'repo')) },
    prompt: 'clean up the git history in repo/ as described in TASK.md. careful with the conflict, read what the instructions say the result should be.',
    verify: gitVerify,
  },
  {
    id: 'breadth-java-inventory',
    category: 'Java',
    behaviour: 'Fixes three bugs (un-normalised keys, off-by-one stock check, unsorted/zero SKUs) in a plain-javac Java 21 project and implements reservations plus CLI commands; hidden JUnit-free tests compiled against it and stdin/stdout scripts',
    timeoutMs: 30 * MIN,
    files: {
      'README.md': J.readme, 'src/main/java/inv/Inventory.java': J.inventory, 'src/main/java/inv/InsufficientStockException.java': J.exception,
      'src/main/java/inv/Main.java': J.main, 'src/test/java/inv/TestRunner.java': J.test,
    },
    prompt: 'the inventory tests are failing (see README for how to build and run them, it\'s plain javac, no maven). fix the bugs, then build the reservations feature from the README including the new Main commands. add tests for it to TestRunner.',
    verify: javaVerify,
  },
  {
    id: 'breadth-api-server',
    category: 'HTTP API',
    behaviour: 'Implements a dependency-free node:http REST API from a spec: validation with ordered details, 400/404/405/415 errors, pagination, filters, sorting, PUT/PATCH/DELETE; hidden tests spawn a fresh server per test and call it over HTTP',
    timeoutMs: 35 * MIN,
    files: { 'SPEC.md': apiSpec, 'package.json': '{ "name": "books-api", "private": true, "scripts": { "start": "node server.js" } }\n' },
    prompt: 'build the books API in SPEC.md as server.js. plain node http, no npm packages. every detail of the spec gets tested over HTTP, so follow it exactly.',
    verify: ({ cwd }) => graded('hidden', hidden(apiHidden, { ws: cwd })),
  },
  {
    id: 'breadth-log-parser',
    category: 'text processing',
    behaviour: 'Parses a 20k-line service log with stack traces, invalid calendar dates, mixed latency units, IPv6, CRLF and request-lookalike lines into exact metrics; compared on the given log and an unseen one',
    timeoutMs: 30 * MIN,
    files: { 'app.log': logData(1234).text, 'LOGS.md': logSpec },
    prompt: 'write the log parser described in LOGS.md and produce metrics.json for app.log. the log has some nasty lines, the definitions in LOGS.md are what counts.',
    verify: logVerify,
  },
  {
    id: 'breadth-security-fix',
    category: 'security',
    behaviour: 'Finds and fixes path traversal, SQL injection, a missing auth/ownership check and prototype pollution in a node:sqlite app without breaking features; hidden exploits (incl. backslash, absolute path, constructor.prototype) plus functional checks',
    timeoutMs: 30 * MIN,
    files: secFiles,
    prompt: 'we got a pentest summary for this notes app: "file download can escape its folder, user search is injectable, someone deleted other people\'s notes, and a crafted settings payload gave a normal user admin". fix all of it properly without breaking any feature in the README. the existing tests must keep passing.',
    verify: secVerify,
  },
  {
    id: 'breadth-numerics',
    category: 'math / scientific computing',
    behaviour: 'Implements adaptive Dormand-Prince RK45 (both directions, exact endpoint, max_steps) and Brent root finding; checked against closed-form solutions, tolerance scaling, step adaptivity and evaluation budgets',
    timeoutMs: 30 * MIN,
    files: { 'NUMERICS.md': numericsSpec },
    prompt: 'implement numerics.py as specified in NUMERICS.md. it gets checked against exact solutions and evaluation counts, so a fixed-step or bisection shortcut will not pass.',
    verify: ({ cwd }) => graded('hidden', pyHidden(NUMERICS_HIDDEN, { ws: cwd })),
  },
]
