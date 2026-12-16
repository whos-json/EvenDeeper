// Frontier UAT cases: six long, original tasks sized so a ~35B local model earns partial hidden credit (roughly
// 10-50%), leaving headroom for harness changes to show. Specs live in workspace files; grading is by many
// independent hidden asserts run from a temp .cjs outside the workspace (same runner contract as complex-cases.mjs,
// whose helpers are copied here because they are not exported). Notes always lead with the partial score.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const MIN = 60000
const l = (...lines) => lines.join('\n') + '\n'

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
  process.exit(0)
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

// =====================================================================================================
// frontier-sql: an in-memory SQL subset engine from a spec; hidden differential against a reference engine
// that lives only here in the verifier.
// =====================================================================================================
const sqlSpec = l(
  '# minisql',
  '',
  'An in-memory SQL engine for a small subset of SQL. No dependencies. Plain CommonJS.',
  '',
  '## API',
  '',
  '`db.js` exports a class `Database`:',
  '',
  '```js',
  "const { Database } = require('./db.js')",
  'const db = new Database()',
  "db.exec('CREATE TABLE emp (id INTEGER NOT NULL, name TEXT)')  // -> null",
  "db.exec(\"INSERT INTO emp VALUES (1, 'Ada'), (2, NULL)\")       // -> { inserted: 2 }",
  "db.exec('SELECT name FROM emp WHERE id = 1')                   // -> { columns: ['name'], rows: [['Ada']] }",
  '```',
  '',
  '- `exec(sql)` runs exactly one statement. A single trailing `;` is allowed; anything else after the statement is a syntax error.',
  '- `CREATE TABLE` returns `null`. `INSERT` returns `{ inserted: <number of rows> }`. `SELECT` returns `{ columns, rows }` where `columns` is an array of strings and `rows` an array of arrays of values.',
  '- Errors are thrown as `Error` objects whose `message` is exactly one of the messages listed under Errors.',
  '- Each `Database` instance has its own tables. A statement that throws leaves the database unchanged.',
  '',
  '## Values and types',
  '',
  '- Column types are `INTEGER` and `TEXT`. A column may be declared `NOT NULL`. Every other column accepts `NULL`.',
  '- Integers are JS numbers. Integer literals are digits, optionally preceded by `-` (e.g. `-7`). Text literals use single quotes; a doubled quote `\'\'` inside is one quote (`\'it\'\'s\'`). `NULL` is the null value (JS `null`).',
  '- Keywords are case-insensitive (`select`, `SeLeCt`). Table names, column names and aliases are case-sensitive. Identifiers are `[A-Za-z_][A-Za-z0-9_]*`.',
  '- Text compares by UTF-16 code unit order (plain JS `<` on strings), so `\'Apple\' < \'apple\'` and `\'\' < \'a\'`. Integers compare numerically.',
  '',
  '## Statements',
  '',
  '```',
  'CREATE TABLE name ( col TYPE [NOT NULL], ... )',
  'INSERT INTO name [ ( col, ... ) ] VALUES ( literal, ... ), ( literal, ... ) ...',
  'SELECT item, ... FROM table [[AS] alias]',
  '    [ [INNER] JOIN table [[AS] alias] ON condition ]',
  '    [ WHERE condition ]',
  '    [ GROUP BY colref, ... ]',
  '    [ HAVING condition ]',
  '    [ ORDER BY key [ASC|DESC], ... ]',
  '    [ LIMIT n [ OFFSET m ] ]',
  '```',
  '',
  '### INSERT',
  '',
  '- Without a column list, each row gives a value for every column in table order. With a column list, omitted columns are `NULL`.',
  '- Rows are checked in order; inside a row, first the value count, then every column in table order (NOT NULL first, then type: an `INTEGER` column takes only integers, a `TEXT` column only text; `NULL` is fine in a nullable column).',
  '- INSERT is all-or-nothing: if any row fails, no row of that statement is stored.',
  '',
  '### SELECT items',
  '',
  '- An item is `*`, a column reference (`name` or `qualifier.name`), or an aggregate call, each optionally followed by `AS alias` or just `alias`.',
  '- `*` expands to every column of the FROM table, then every column of the joined table, in table order.',
  '- Column names in the result: a column reference gives the bare column name (`e.name` -> `name`); an aggregate gives the function name upper-cased plus its argument as written: `count(*)` -> `COUNT(*)`, `sum(e.salary)` -> `SUM(e.salary)`. An alias replaces the name.',
  '',
  '### Column references and JOIN',
  '',
  '- A qualifier is the table alias if the table has one, otherwise the table name. Once a table has an alias, its table name is not a valid qualifier.',
  '- An unqualified name must match exactly one column across the FROM and JOIN tables.',
  '- `JOIN` (or `INNER JOIN`) keeps every pair (left row, right row) for which the ON condition is TRUE. The pair order is: rows of the FROM table in their order, and for each of them, rows of the joined table in their order. A table may be joined with itself using aliases.',
  '',
  '### Conditions',
  '',
  '- Comparison operators `=`, `!=`, `<>` (same as `!=`), `<`, `<=`, `>`, `>=` between column references, literals and (in HAVING / ORDER BY) aggregates.',
  '- `x IS NULL`, `x IS NOT NULL`, `x LIKE pattern`, `x NOT LIKE pattern`. In a LIKE pattern `%` matches any run of characters (also none) and `_` exactly one character; everything else matches itself, case-sensitively; the whole value must match.',
  '- `NOT`, `AND`, `OR` and parentheses. Precedence from tightest: comparison / IS / LIKE, then `NOT`, then `AND`, then `OR`.',
  '- Three-valued logic: a comparison or LIKE where either side is `NULL` is UNKNOWN. `NOT UNKNOWN` is UNKNOWN. `FALSE AND x` is FALSE, `TRUE OR x` is TRUE, otherwise any UNKNOWN operand makes AND / OR UNKNOWN. `IS [NOT] NULL` is never UNKNOWN.',
  '- WHERE, ON and HAVING keep a row only when the condition is TRUE.',
  '- Conditions are evaluated row by row; type errors (below) are raised when a row hits them.',
  '',
  '### Aggregates and GROUP BY',
  '',
  '- `COUNT(*)` counts rows. `COUNT(col)` counts non-NULL values. `SUM(col)` and `AVG(col)` work on INTEGER columns. `MIN(col)` / `MAX(col)` work on both types. `SUM`, `AVG`, `MIN`, `MAX` ignore NULLs and return `NULL` when there is no non-NULL value. `AVG` is the plain average (not rounded), e.g. `80.33333333333333`.',
  '- A query is an aggregate query when it has GROUP BY, HAVING, or any aggregate in the select list or ORDER BY. Without GROUP BY, an aggregate query has exactly one group holding all rows that passed WHERE, even when there are none (so `SELECT COUNT(*) FROM empty` gives `[[0]]`). With GROUP BY and no rows there are no groups.',
  '- GROUP BY keys are column references. NULL keys form one group. Without ORDER BY, groups come out in order of their first row.',
  '- In an aggregate query every column reference in the select list, HAVING and ORDER BY that is not inside an aggregate must be one of the GROUP BY columns.',
  '- Aggregates are not allowed in WHERE or ON.',
  '',
  '### ORDER BY, LIMIT, OFFSET',
  '',
  '- A key is a 1-based position in the select list (`ORDER BY 2`), an alias defined in the select list, a column reference (it need not be selected, outside aggregate queries) or an aggregate call.',
  '- `NULL` sorts before every other value in ascending order (so after them with DESC). The sort is stable: rows equal on all keys keep their prior order.',
  '- Without ORDER BY, rows come out in insertion order (join order for joins).',
  '- `LIMIT n OFFSET m` skips m rows then returns at most n. Both are non-negative integer literals.',
  '',
  '## Errors',
  '',
  'Messages are exact (`<x>` is filled in, written as in the statement):',
  '',
  '| situation | message |',
  '|---|---|',
  '| anything that does not parse, bad token, unknown type, unterminated string, trailing junk | starts with `syntax error` (the rest is up to you) |',
  '| unknown table | `no such table: <name>` |',
  '| CREATE of an existing table | `table already exists: <name>` |',
  '| same column twice in CREATE | `duplicate column: <col>` |',
  '| unknown column (as written, with its qualifier) | `no such column: <ref>` e.g. `no such column: e.nope` |',
  '| unqualified name matching columns in both tables | `ambiguous column: <ref>` |',
  '| INSERT row with the wrong number of values | `wrong number of values: expected <n>, got <m>` |',
  '| INSERT value of the wrong type | `type mismatch: column <col> expects INTEGER` (or `TEXT`) |',
  '| NULL (given or omitted) in a NOT NULL column | `NOT NULL constraint failed: <table>.<col>` |',
  '| comparing an integer with text | `cannot compare INTEGER with TEXT` (left operand type first, so also `cannot compare TEXT with INTEGER`) |',
  '| LIKE with a non-NULL integer operand | `LIKE requires TEXT operands` |',
  '| SUM or AVG over a text value | `SUM requires INTEGER` / `AVG requires INTEGER` |',
  '| unknown function | `no such function: <name as written>` |',
  '| aggregate in WHERE | `aggregate not allowed in WHERE` |',
  '| aggregate in ON | `aggregate not allowed in ON` |',
  '| non-grouped column in an aggregate query | `column <ref> must appear in GROUP BY or be used in an aggregate` |',
  '| ORDER BY position outside 1..number of items | `ORDER BY position out of range: <n>` |',
  '',
  'Anything this document does not specify is not tested.',
)

// ---------- reference engine (verifier only) ----------
function sqlEngine() {
  const KW = new Set('SELECT FROM WHERE AND OR NOT IS NULL LIKE ORDER BY ASC DESC LIMIT OFFSET GROUP HAVING INNER JOIN ON AS CREATE TABLE INSERT INTO VALUES INTEGER TEXT'.split(' '))
  const AGG = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'])
  const fail = m => { throw new Error(m) }
  function lex(src) {
    const out = []; let i = 0
    while (i < src.length) {
      const c = src[i]
      if (/\s/.test(c)) { i++; continue }
      if (/[0-9]/.test(c)) { let j = i; while (j < src.length && /[0-9]/.test(src[j])) j++; out.push({ t: 'num', v: Number(src.slice(i, j)) }); i = j; continue }
      if (/[A-Za-z_]/.test(c)) { let j = i; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++; const w = src.slice(i, j), u = w.toUpperCase(); out.push(KW.has(u) ? { t: 'kw', v: u } : { t: 'id', v: w }); i = j; continue }
      if (c === "'") {
        let j = i + 1, s = ''
        for (;;) {
          if (j >= src.length) fail('syntax error: unterminated string')
          if (src[j] === "'") { if (src[j + 1] === "'") { s += "'"; j += 2; continue } break }
          s += src[j++]
        }
        out.push({ t: 'str', v: s }); i = j + 1; continue
      }
      const two = src.slice(i, i + 2)
      if (['<=', '>=', '<>', '!='].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue }
      if ('=<>(),*.;-'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue }
      fail(`syntax error near '${c}'`)
    }
    out.push({ t: 'eof', v: 'end of input' })
    return out
  }
  function parse(src) {
    const toks = lex(src); let p = 0
    const is = (t, v) => toks[p].t === t && (v === undefined || toks[p].v === v)
    const accept = (t, v) => is(t, v) ? toks[p++] : null
    const expect = (t, v) => accept(t, v) || fail(`syntax error near '${toks[p].v}'`)
    const ident = () => expect('id').v
    function literal() {
      if (accept('kw', 'NULL')) return null
      if (is('num') || is('str')) return toks[p++].v
      if (accept('op', '-')) return -expect('num').v
      return fail(`syntax error near '${toks[p].v}'`)
    }
    const colref = first => accept('op', '.') ? (n => ({ k: 'col', q: first, n, text: `${first}.${n}` }))(ident()) : { k: 'col', q: null, n: first, text: first }
    function primary() {
      if (accept('op', '(')) { const e = expr(); expect('op', ')'); return e }
      if (is('num') || is('str') || is('kw', 'NULL') || is('op', '-')) return { k: 'lit', v: literal() }
      const t = expect('id')
      if (!accept('op', '(')) return colref(t.v)
      const f = t.v.toUpperCase()
      if (!AGG.has(f)) fail(`no such function: ${t.v}`)
      let arg
      if (accept('op', '*')) { if (f !== 'COUNT') fail("syntax error near '*'"); arg = '*' } else arg = colref(ident())
      expect('op', ')')
      return { k: 'agg', f, arg, text: `${f}(${arg === '*' ? '*' : arg.text})` }
    }
    function pred() {
      const a = primary()
      if (is('op') && ['=', '!=', '<>', '<', '<=', '>', '>='].includes(toks[p].v)) { const o = toks[p++].v; return { k: 'cmp', op: o === '<>' ? '!=' : o, a, b: primary() } }
      if (accept('kw', 'IS')) { const neg = !!accept('kw', 'NOT'); expect('kw', 'NULL'); return { k: 'isnull', a, neg } }
      if (is('kw', 'NOT') && toks[p + 1].t === 'kw' && toks[p + 1].v === 'LIKE') { p += 2; return { k: 'like', a, b: primary(), neg: true } }
      if (accept('kw', 'LIKE')) return { k: 'like', a, b: primary(), neg: false }
      return a
    }
    const notE = () => accept('kw', 'NOT') ? { k: 'not', a: notE() } : pred()
    function andE() { let a = notE(); while (accept('kw', 'AND')) a = { k: 'and', a, b: notE() }; return a }
    function expr() { let a = andE(); while (accept('kw', 'OR')) a = { k: 'or', a, b: andE() }; return a }
    const alias = () => accept('kw', 'AS') ? ident() : is('id') ? ident() : null
    function select() {
      const items = []
      do {
        if (accept('op', '*')) { items.push({ star: true }); continue }
        const e = primary()
        if (e.k !== 'col' && e.k !== 'agg') fail('syntax error: select item')
        items.push({ e, alias: alias() })
      } while (accept('op', ','))
      expect('kw', 'FROM')
      const from = [{ name: ident(), alias: alias() }]
      let on = null
      if (accept('kw', 'INNER') ? expect('kw', 'JOIN') : accept('kw', 'JOIN')) { from.push({ name: ident(), alias: alias() }); expect('kw', 'ON'); on = expr() }
      const where = accept('kw', 'WHERE') ? expr() : null
      let group = null
      if (accept('kw', 'GROUP')) { expect('kw', 'BY'); group = []; do group.push(colref(ident())); while (accept('op', ',')) }
      const having = accept('kw', 'HAVING') ? expr() : null
      const order = []
      if (accept('kw', 'ORDER')) { expect('kw', 'BY'); do { const e = primary(); const desc = !!accept('kw', 'DESC') || (accept('kw', 'ASC'), false); order.push({ e, desc }) } while (accept('op', ',')) }
      let limit = null, offset = 0
      if (accept('kw', 'LIMIT')) { limit = expect('num').v; if (accept('kw', 'OFFSET')) offset = expect('num').v }
      return { k: 'select', items, from, on, where, group, having, order, limit, offset }
    }
    let stmt
    if (accept('kw', 'CREATE')) {
      expect('kw', 'TABLE'); const name = ident(); expect('op', '('); const cols = []
      do { const n = ident(); const type = (accept('kw', 'INTEGER') || expect('kw', 'TEXT')).v; let notNull = false; if (accept('kw', 'NOT')) { expect('kw', 'NULL'); notNull = true } cols.push({ n, type, notNull }) } while (accept('op', ','))
      expect('op', ')'); stmt = { k: 'create', name, cols }
    } else if (accept('kw', 'INSERT')) {
      expect('kw', 'INTO'); const name = ident(); let cols = null
      if (accept('op', '(')) { cols = []; do cols.push(ident()); while (accept('op', ',')); expect('op', ')') }
      expect('kw', 'VALUES'); const rows = []
      do { expect('op', '('); const r = []; do r.push(literal()); while (accept('op', ',')); expect('op', ')'); rows.push(r) } while (accept('op', ','))
      stmt = { k: 'insert', name, cols, rows }
    } else if (accept('kw', 'SELECT')) stmt = select()
    else fail(`syntax error near '${toks[p].v}'`)
    accept('op', ';')
    if (!is('eof')) fail(`syntax error near '${toks[p].v}'`)
    return stmt
  }
  const typeName = v => typeof v === 'number' ? 'INTEGER' : 'TEXT'
  function agg(e, group) {
    if (e.arg === '*') return group.length
    const vals = group.map(r => r[e.arg.i]).filter(v => v !== null)
    if (e.f === 'COUNT') return vals.length
    if (!vals.length) return null
    if (e.f === 'SUM' || e.f === 'AVG') {
      if (vals.some(v => typeof v !== 'number')) fail(`${e.f} requires INTEGER`)
      const s = vals.reduce((x, y) => x + y, 0)
      return e.f === 'SUM' ? s : s / vals.length
    }
    return vals.reduce((m, v) => (e.f === 'MIN' ? v < m : v > m) ? v : m)
  }
  function ev(e, ctx) {
    switch (e.k) {
      case 'lit': return e.v
      case 'col': return ctx.row ? ctx.row[e.i] : null
      case 'agg': return agg(e, ctx.group)
      case 'cmp': {
        const a = ev(e.a, ctx), b = ev(e.b, ctx)
        if (a === null || b === null) return null
        if (typeof a !== typeof b) fail(`cannot compare ${typeName(a)} with ${typeName(b)}`)
        return { '=': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b }[e.op]
      }
      case 'like': {
        const a = ev(e.a, ctx), b = ev(e.b, ctx)
        if (a === null || b === null) return null
        if (typeof a !== 'string' || typeof b !== 'string') fail('LIKE requires TEXT operands')
        const re = new RegExp('^' + [...b].map(ch => ch === '%' ? '[\\s\\S]*' : ch === '_' ? '[\\s\\S]' : ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('') + '$', 'u')
        return re.test(a) !== e.neg
      }
      case 'isnull': return (ev(e.a, ctx) === null) !== e.neg
      case 'not': { const a = ev(e.a, ctx); return a === null ? null : !a }
      case 'and': { const a = ev(e.a, ctx), b = ev(e.b, ctx); return a === false || b === false ? false : a === null || b === null ? null : true }
      case 'or': { const a = ev(e.a, ctx), b = ev(e.b, ctx); return a === true || b === true ? true : a === null || b === null ? null : false }
    }
  }
  const hasAgg = e => !!e && (e.k === 'agg' || hasAgg(e.a) || hasAgg(e.b))
  const cmpv = (a, b) => a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1
  class Database {
    constructor() { this.tables = new Map() }
    table(n) { return this.tables.get(n) || fail(`no such table: ${n}`) }
    exec(sql) {
      const s = parse(String(sql))
      if (s.k === 'create') {
        if (this.tables.has(s.name)) fail(`table already exists: ${s.name}`)
        const seen = new Set()
        for (const c of s.cols) { if (seen.has(c.n)) fail(`duplicate column: ${c.n}`); seen.add(c.n) }
        this.tables.set(s.name, { cols: s.cols, rows: [] })
        return null
      }
      return s.k === 'insert' ? this.insert(s) : this.select(s)
    }
    insert(s) {
      const t = this.table(s.name)
      const idx = s.cols ? s.cols.map(c => { const i = t.cols.findIndex(x => x.n === c); if (i < 0) fail(`no such column: ${c}`); return i }) : t.cols.map((_, i) => i)
      const rows = s.rows.map(vals => {
        if (vals.length !== idx.length) fail(`wrong number of values: expected ${idx.length}, got ${vals.length}`)
        const row = t.cols.map(() => null)
        vals.forEach((v, j) => { row[idx[j]] = v })
        t.cols.forEach((c, i) => {
          if (row[i] === null) { if (c.notNull) fail(`NOT NULL constraint failed: ${s.name}.${c.n}`) }
          else if ((c.type === 'INTEGER') !== (typeof row[i] === 'number')) fail(`type mismatch: column ${c.n} expects ${c.type}`)
        })
        return row
      })
      t.rows.push(...rows)
      return { inserted: rows.length }
    }
    select(s) {
      const srcs = s.from.map(f => ({ ...f, t: this.table(f.name) }))
      const offs = [0, srcs[0].t.cols.length]
      const resolve = c => {
        const hits = []
        srcs.forEach((src, si) => { if (c.q !== null && c.q !== (src.alias ?? src.name)) return; src.t.cols.forEach((col, ci) => { if (col.n === c.n) hits.push(offs[si] + ci) }) })
        if (!hits.length) fail(`no such column: ${c.text}`)
        if (hits.length > 1) fail(`ambiguous column: ${c.text}`)
        return hits[0]
      }
      const bind = e => { if (!e) return; if (e.k === 'col') e.i = resolve(e); else if (e.k === 'agg') { if (e.arg !== '*') bind(e.arg) } else { bind(e.a); bind(e.b) } }
      const outs = s.items.flatMap(it => it.star
        ? srcs.flatMap((src, si) => src.t.cols.map((c, ci) => ({ e: { k: 'col', n: c.n, text: c.n, i: offs[si] + ci }, name: c.n })))
        : (bind(it.e), [{ e: it.e, name: it.alias ?? (it.e.k === 'col' ? it.e.n : it.e.text), alias: it.alias }]))
      bind(s.on); bind(s.where)
      for (const g of s.group ?? []) bind(g)
      bind(s.having)
      const keys = s.order.map(({ e, desc }) => {
        if (e.k === 'lit' && typeof e.v === 'number') { if (e.v < 1 || e.v > outs.length) fail(`ORDER BY position out of range: ${e.v}`); return { pos: e.v - 1, desc } }
        if (e.k === 'col' && e.q === null) { const pos = outs.findIndex(o => o.alias === e.n); if (pos >= 0) return { pos, desc } }
        bind(e); return { e, desc }
      })
      if (hasAgg(s.where)) fail('aggregate not allowed in WHERE')
      if (hasAgg(s.on)) fail('aggregate not allowed in ON')
      const isAgg = !!s.group || !!s.having || outs.some(o => hasAgg(o.e)) || keys.some(k => hasAgg(k.e))
      if (isAgg) {
        const grouped = new Set((s.group ?? []).map(g => g.i))
        const check = e => { if (!e || e.k === 'agg') return; if (e.k === 'col' && !grouped.has(e.i)) fail(`column ${e.text} must appear in GROUP BY or be used in an aggregate`); check(e.a); check(e.b) }
        outs.forEach(o => check(o.e)); check(s.having); keys.forEach(k => check(k.e))
      }
      let rows = srcs[0].t.rows
      if (srcs.length === 2) { const j = []; for (const a of srcs[0].t.rows) for (const b of srcs[1].t.rows) { const r = [...a, ...b]; if (ev(s.on, { row: r }) === true) j.push(r) } rows = j }
      if (s.where) rows = rows.filter(r => ev(s.where, { row: r }) === true)
      let ctxs
      if (isAgg) {
        let groups = [rows]
        if (s.group) { const m = new Map(); for (const r of rows) { const key = JSON.stringify(s.group.map(g => r[g.i])); if (!m.has(key)) m.set(key, []); m.get(key).push(r) } groups = [...m.values()] }
        ctxs = groups.map(g => ({ row: g[0] ?? null, group: g }))
        if (s.having) ctxs = ctxs.filter(c => ev(s.having, c) === true)
      } else ctxs = rows.map(r => ({ row: r }))
      const out = ctxs.map(c => ({ c, vals: outs.map(o => ev(o.e, c)) }))
      if (keys.length) {
        for (const o of out) o.keys = keys.map(k => k.pos !== undefined ? o.vals[k.pos] : ev(k.e, o.c))
        out.sort((x, y) => { for (let i = 0; i < keys.length; i++) { const c = cmpv(x.keys[i], y.keys[i]); if (c) return keys[i].desc ? -c : c } return 0 })
      }
      const page = out.slice(s.offset, s.limit === null ? undefined : s.offset + s.limit)
      return { columns: outs.map(o => o.name), rows: page.map(o => o.vals) }
    }
  }
  return { Database }
}
// end sqlEngine

const sqlFixtures = {
  co: [
    'CREATE TABLE emp (id INTEGER NOT NULL, name TEXT NOT NULL, dept TEXT, salary INTEGER, boss INTEGER)',
    "INSERT INTO emp VALUES (1, 'Ada', 'eng', 120, NULL), (2, 'Bob', 'eng', 95, 1), (3, 'Cy', 'ops', 70, 1), (4, 'Di', NULL, 88, 2), (5, 'Eve', 'sales', NULL, 1)",
    "INSERT INTO emp (id, name, dept, salary, boss) VALUES (6, 'Fay', 'ops', 70, 3), (7, 'Gus', 'eng', NULL, 2), (8, 'Hal', 'sales', 60, 5), (9, 'Ivy', 'ops', 101, 3), (10, 'Jo', 'eng', 95, 2)",
    'CREATE TABLE dept (code TEXT NOT NULL, title TEXT, floor INTEGER)',
    "INSERT INTO dept VALUES ('eng', 'Engineering', 3), ('ops', 'Operations', 1), ('sales', 'Sales', NULL), ('hr', 'People', 2)",
  ],
  t: ['CREATE TABLE t (a INTEGER, b TEXT)', "INSERT INTO t VALUES (1, 'x'), (NULL, 'y'), (3, NULL), (NULL, NULL), (0, 'it''s'), (-2, 'x%')"],
  e: ['CREATE TABLE e (v INTEGER, w TEXT)'],
  w: ['CREATE TABLE words (w TEXT)', "INSERT INTO words VALUES ('apple'), ('Apple'), ('app'), ('banana'), ('a_b'), ('acb'), ('ab'), (''), (NULL)"],
}
// [name, fixture, statement(s)]: every statement's result (or error message) is compared.
const sqlTests = [
  ['select star', 'co', 'SELECT * FROM emp'],
  ['where gt', 'co', 'SELECT name, salary FROM emp WHERE salary > 90'],
  ['where and', 'co', "SELECT name FROM emp WHERE dept = 'eng' AND salary >= 95"],
  ['where or', 'co', "SELECT name FROM emp WHERE dept = 'ops' OR salary < 65"],
  ['not eq skips null', 'co', "SELECT name FROM emp WHERE NOT dept = 'eng'"],
  ['is null', 'co', 'SELECT name FROM emp WHERE dept IS NULL'],
  ['is not null and <>', 'co', "SELECT name FROM emp WHERE salary IS NOT NULL AND dept <> 'eng'"],
  ['!= or is null', 'co', "SELECT name FROM emp WHERE dept != 'eng' OR salary IS NULL"],
  ['not of or', 'co', "SELECT name FROM emp WHERE NOT (salary > 90 OR dept = 'ops')"],
  ['or with is null', 'co', 'SELECT name FROM emp WHERE salary > 90 OR boss IS NULL'],
  ['aliases', 'co', 'SELECT name AS who, dept d FROM emp WHERE id <= 3'],
  ['lowercase keywords', 'co', 'select name from emp where id = 4;'],
  ['like suffix', 'co', "SELECT name FROM emp WHERE name LIKE '%y'"],
  ['like underscore', 'co', "SELECT name FROM emp WHERE name LIKE '_o%'"],
  ['not like', 'co', "SELECT name FROM emp WHERE name NOT LIKE 'A%' AND id < 5"],
  ['like case sensitive', 'co', "SELECT name FROM emp WHERE name LIKE 'a%'"],
  ['like null', 'co', "SELECT name FROM emp WHERE dept LIKE '%s'"],
  ['not like null', 'co', "SELECT name FROM emp WHERE dept NOT LIKE '%s'"],
  ['order asc nulls first stable', 'co', 'SELECT name, salary FROM emp ORDER BY salary'],
  ['order desc nulls last', 'co', 'SELECT name, salary FROM emp ORDER BY salary DESC'],
  ['order two keys', 'co', 'SELECT dept, salary, name FROM emp ORDER BY dept, salary DESC'],
  ['order desc then asc', 'co', 'SELECT name, dept FROM emp ORDER BY dept DESC, name'],
  ['order positional', 'co', 'SELECT name, salary FROM emp ORDER BY 2 DESC, 1'],
  ['order by alias', 'co', 'SELECT name AS n, salary AS s FROM emp ORDER BY s DESC, n'],
  ['order by unselected', 'co', 'SELECT name FROM emp ORDER BY boss, id DESC'],
  ['order explicit asc', 'co', 'SELECT name FROM emp ORDER BY boss ASC, name DESC'],
  ['limit', 'co', 'SELECT id FROM emp LIMIT 3'],
  ['limit offset', 'co', 'SELECT name FROM emp ORDER BY salary DESC LIMIT 3 OFFSET 2'],
  ['limit 0', 'co', 'SELECT name FROM emp LIMIT 0'],
  ['offset past end', 'co', 'SELECT name FROM emp LIMIT 5 OFFSET 20'],
  ['negative literal', 't', 'SELECT a FROM t WHERE a > -3 ORDER BY a'],
  ['count star', 'co', 'SELECT COUNT(*) FROM emp'],
  ['count columns', 'co', 'SELECT COUNT(salary), COUNT(dept), COUNT(boss) FROM emp'],
  ['sum avg min max', 'co', 'SELECT SUM(salary), AVG(salary), MIN(salary), MAX(salary) FROM emp'],
  ['min max text', 'co', 'SELECT MIN(name), MAX(name), MIN(dept), MAX(dept) FROM emp'],
  ['group first appearance', 'co', 'SELECT dept, COUNT(*) FROM emp GROUP BY dept'],
  ['group order by aliases', 'co', 'SELECT dept, COUNT(*) AS n, SUM(salary) AS total FROM emp GROUP BY dept ORDER BY n DESC, dept'],
  ['group avg order nulls', 'co', 'SELECT dept, AVG(salary) FROM emp GROUP BY dept ORDER BY dept'],
  ['having count', 'co', 'SELECT dept, COUNT(*) FROM emp GROUP BY dept HAVING COUNT(*) > 2'],
  ['having sum order by agg', 'co', 'SELECT dept, SUM(salary) FROM emp GROUP BY dept HAVING SUM(salary) > 200 ORDER BY SUM(salary) DESC'],
  ['having or group col', 'co', 'SELECT dept, MIN(salary) FROM emp GROUP BY dept HAVING MIN(salary) < 70 OR dept IS NULL'],
  ['count no rows', 'co', 'SELECT COUNT(*) FROM emp WHERE salary > 1000'],
  ['aggregates no rows', 'co', 'SELECT SUM(salary), MAX(name), AVG(salary), COUNT(dept) FROM emp WHERE id > 100'],
  ['count empty table', 'e', 'SELECT COUNT(*), SUM(v), MIN(w) FROM e'],
  ['group empty table', 'e', 'SELECT v, COUNT(*) FROM e GROUP BY v'],
  ['group two columns', 'co', 'SELECT dept, salary, COUNT(*) FROM emp GROUP BY dept, salary ORDER BY dept, salary'],
  ['group col not selected', 'co', 'SELECT COUNT(*) FROM emp GROUP BY dept'],
  ['aggregate column names', 'co', 'select count(*), sum(salary), max(e.name) from emp e'],
  ['having without group', 'co', 'SELECT COUNT(*) FROM emp HAVING COUNT(*) > 100'],
  ['having without group passes', 'co', 'SELECT COUNT(*) AS n FROM emp HAVING COUNT(*) > 5'],
  ['having on group column', 'co', "SELECT dept, MAX(salary) FROM emp GROUP BY dept HAVING dept LIKE 'e%'"],
  ['order by unselected aggregate', 'co', 'SELECT dept FROM emp GROUP BY dept ORDER BY COUNT(*) DESC, dept'],
  ['group limit offset', 'co', 'SELECT dept, COUNT(*) FROM emp GROUP BY dept ORDER BY dept LIMIT 2 OFFSET 1'],
  ['avg fraction', 'co', "SELECT AVG(salary) FROM emp WHERE dept = 'ops'"],
  ['group null key', 'co', 'SELECT boss, COUNT(*) FROM emp GROUP BY boss ORDER BY boss'],
  ['group order by positional agg', 'co', 'SELECT boss, COUNT(*), MAX(name) FROM emp GROUP BY boss ORDER BY 2 DESC, 3'],
  ['join basic', 'co', 'SELECT emp.name, dept.title FROM emp JOIN dept ON emp.dept = dept.code'],
  ['inner join aliases', 'co', 'SELECT e.name, d.title, d.floor FROM emp e INNER JOIN dept AS d ON e.dept = d.code WHERE d.floor > 1 ORDER BY e.name'],
  ['join unqualified unique', 'co', 'SELECT name, title FROM emp JOIN dept ON dept = code ORDER BY title, name'],
  ['join star', 'co', 'SELECT * FROM emp JOIN dept ON emp.dept = dept.code WHERE emp.id < 4'],
  ['self join', 'co', 'SELECT e.name, b.name AS boss FROM emp e JOIN emp b ON e.boss = b.id ORDER BY e.id'],
  ['join group', 'co', 'SELECT d.title, COUNT(*) AS n, AVG(e.salary) FROM emp e JOIN dept d ON e.dept = d.code GROUP BY d.title ORDER BY n DESC, d.title'],
  ['join on and', 'co', 'SELECT e.name, d.code FROM emp e JOIN dept d ON e.dept = d.code AND e.salary > 80'],
  ['join where null floor', 'co', 'SELECT e.name FROM emp e JOIN dept d ON e.dept = d.code WHERE d.floor IS NULL'],
  ['join no matches', 'co', "SELECT e.name FROM emp e JOIN dept d ON e.dept = d.code WHERE d.code = 'hr'"],
  ['join having', 'co', 'SELECT d.code, MIN(e.salary) FROM emp e JOIN dept d ON e.dept = d.code GROUP BY d.code HAVING MIN(e.salary) >= 70'],
  ['join pair order', 'co', 'SELECT e.name, d.code FROM emp e JOIN dept d ON d.floor >= 2 AND e.id <= 2'],
  ['join order by right desc', 'co', 'SELECT d.floor, e.name FROM emp e JOIN dept d ON e.dept = d.code ORDER BY d.floor DESC, e.name LIMIT 6'],
  ['join reversed tables', 'co', 'SELECT d.code, e.id FROM dept d JOIN emp e ON d.code = e.dept WHERE e.salary < 100'],
  ['join count star', 'co', 'SELECT COUNT(*), COUNT(e.salary), SUM(d.floor) FROM emp e JOIN dept d ON e.dept = d.code'],
  ['tri or', 't', "SELECT a, b FROM t WHERE a = 1 OR b = 'y'"],
  ['tri not eq', 't', 'SELECT a FROM t WHERE NOT (a = 1)'],
  ['tri not and', 't', "SELECT a, b FROM t WHERE NOT (a > 0 AND b = 'x')"],
  ['tri or is null', 't', 'SELECT a, b FROM t WHERE a > 0 OR b IS NULL'],
  ['tri not is null', 't', 'SELECT a, b FROM t WHERE NOT (a IS NULL) AND NOT (b IS NULL)'],
  ['tri like', 't', "SELECT b FROM t WHERE b LIKE 'x%'"],
  ['quote escape', 't', "SELECT a FROM t WHERE b = 'it''s'"],
  ['text order desc', 't', 'SELECT b, a FROM t ORDER BY b DESC'],
  ['tri <>', 't', 'SELECT a FROM t WHERE a <> 0 ORDER BY a'],
  ['tri aggregates', 't', 'SELECT COUNT(a), COUNT(b), COUNT(*), SUM(a), MIN(b), MAX(b) FROM t'],
  ['tri group text', 't', 'SELECT b, COUNT(*) FROM t GROUP BY b ORDER BY b'],
  ['double not', 't', 'SELECT a FROM t WHERE NOT NOT a = 3'],
  ['paren or and', 't', 'SELECT a, b FROM t WHERE (a = 1 OR a IS NULL) AND b IS NOT NULL'],
  ['or not like', 't', "SELECT a, b FROM t WHERE a IS NULL OR NOT b LIKE 'x%'"],
  ['precedence and over or', 't', "SELECT a FROM t WHERE a = 1 OR a = 3 AND b IS NOT NULL"],
  ['not binds tighter than and', 't', "SELECT a, b FROM t WHERE NOT a = 1 AND b IS NOT NULL"],
  ['code unit order', 'w', 'SELECT w FROM words ORDER BY w'],
  ['like underscore literal', 'w', "SELECT w FROM words WHERE w LIKE 'a_b'"],
  ['like percent all', 'w', "SELECT w FROM words WHERE w LIKE '%'"],
  ['like empty', 'w', "SELECT w FROM words WHERE w LIKE ''"],
  ['text lt desc', 'w', "SELECT w FROM words WHERE w < 'b' ORDER BY w DESC"],
  ['text aggregates', 'w', 'SELECT MIN(w), MAX(w), COUNT(w), COUNT(*) FROM words'],
  ['like prefix', 'w', "SELECT w FROM words WHERE w LIKE 'app%'"],
  ['mixed case keywords', 'w', 'SeLeCt w FrOm words WhErE w Is NuLl'],
  ['insert returns count', 'e', ["INSERT INTO e VALUES (1, 'a'), (2, NULL), (NULL, 'c')", 'SELECT * FROM e']],
  ['insert column list', 'e', ["INSERT INTO e (w) VALUES ('z')", 'SELECT * FROM e']],
  ['insert reordered columns', 'e', ["INSERT INTO e (w, v) VALUES ('q', 7), ('r', -1)", 'SELECT v, w FROM e ORDER BY v']],
  ['create returns null', 'e', ['CREATE TABLE x (a INTEGER, b TEXT NOT NULL)', 'SELECT * FROM x']],
  ['whitespace and semicolon', 'e', ["INSERT INTO e VALUES (4, 'd');", '  SELECT\n  v ,w\n  FROM\te ;  ']],
  ['insert atomic', 'e', ["INSERT INTO e VALUES (1, 'a'), ('bad', 'b')", 'SELECT COUNT(*) FROM e']],
  ['not null omitted', 'e', ['CREATE TABLE p (id INTEGER NOT NULL, nm TEXT)', "INSERT INTO p (nm) VALUES ('x')", 'SELECT COUNT(*) FROM p']],
  ['keywords inside strings', 'e', ["INSERT INTO e VALUES (5, 'select * from'), (6, 'where'' or')", "SELECT v FROM e WHERE w LIKE '%from' OR w = 'where'' or'"]],
  ['negative insert', 'e', ["INSERT INTO e VALUES (-7, 'n'), (3, 'p')", 'SELECT w FROM e WHERE v < 0']],
  ['databases independent', 'e', ['CREATE TABLE e2 (v INTEGER)', 'SELECT * FROM e2']],
  // errors
  ['err no such table', 'co', 'SELECT * FROM nope'],
  ['err table exists', 'co', 'CREATE TABLE emp (x INTEGER)'],
  ['err duplicate column', 'co', 'CREATE TABLE z (a INTEGER, a TEXT)'],
  ['err no such column', 'co', 'SELECT nope FROM emp'],
  ['err no such qualified column', 'co', 'SELECT e.nope FROM emp e'],
  ['err alias hides table name', 'co', 'SELECT emp.name FROM emp e'],
  ['err ambiguous self join', 'co', 'SELECT name FROM emp e JOIN emp b ON e.id = b.boss'],
  ['err case sensitive column', 'co', 'SELECT Name FROM emp'],
  ['err value count', 'co', "INSERT INTO emp VALUES (11, 'Kim')"],
  ['err value count column list', 'co', 'INSERT INTO emp (id, name) VALUES (11)'],
  ['err type integer', 'co', "INSERT INTO emp VALUES ('x', 'Kim', NULL, NULL, NULL)"],
  ['err type text', 'co', 'INSERT INTO emp VALUES (11, 5, NULL, NULL, NULL)'],
  ['err not null given', 'co', 'INSERT INTO emp VALUES (11, NULL, NULL, NULL, NULL)'],
  ['err insert unknown column', 'co', "INSERT INTO emp (id, nick) VALUES (1, 'x')"],
  ['err insert unknown table', 'co', 'INSERT INTO nope VALUES (1)'],
  ['err second row fails', 'co', ["INSERT INTO emp VALUES (11, 'Kim', NULL, NULL, NULL), (12, 'Lu', 'x', 'y', NULL)", 'SELECT COUNT(*) FROM emp']],
  ['err aggregate in where', 'co', 'SELECT name FROM emp WHERE COUNT(*) > 1'],
  ['err ungrouped column', 'co', 'SELECT name, COUNT(*) FROM emp'],
  ['err ungrouped with group by', 'co', 'SELECT dept, name FROM emp GROUP BY dept'],
  ['err ungrouped order by', 'co', 'SELECT dept FROM emp GROUP BY dept ORDER BY salary'],
  ['err ungrouped having', 'co', 'SELECT dept FROM emp GROUP BY dept HAVING salary > 1'],
  ['err star with group by', 'co', 'SELECT * FROM emp GROUP BY dept'],
  ['err order position', 'co', 'SELECT name FROM emp ORDER BY 3'],
  ['err compare text int', 'co', 'SELECT name FROM emp WHERE name = 5'],
  ['err compare int text', 'co', "SELECT name FROM emp WHERE id > 'a'"],
  ['err compare in join', 'co', 'SELECT e.name FROM emp e JOIN dept d ON e.id = d.code'],
  ['err sum text', 'co', 'SELECT SUM(name) FROM emp'],
  ['err avg text', 'co', 'SELECT dept, AVG(name) FROM emp GROUP BY dept'],
  ['err like int', 'co', 'SELECT name FROM emp WHERE name LIKE 5'],
  ['err no such function', 'co', 'SELECT FOO(id) FROM emp'],
  ['err ambiguous in where', 'co', 'SELECT e.name FROM emp e JOIN emp b ON e.boss = b.id WHERE id = 2'],
  ['err syntax missing table', 'co', 'SELECT name FROM'],
  ['err syntax missing from', 'co', 'SELECT name emp WHERE id = 1'],
  ['err syntax unterminated', 'co', "SELECT * FROM emp WHERE name = 'Ada"],
  ['err syntax limit ident', 'co', 'SELECT * FROM emp LIMIT x'],
  ['err syntax two statements', 'co', 'SELECT * FROM emp; SELECT * FROM dept'],
  ['err syntax unknown type', 'co', 'CREATE TABLE q (a FLOAT)'],
  ['err syntax bad char', 'co', 'SELECT name FROM emp WHERE id = 1 # comment'],
  ['err failed select keeps data', 'co', ['SELECT nope FROM emp', 'SELECT COUNT(*) FROM emp']],
]

function sqlExpected() {
  const { Database } = sqlEngine()
  const norm = m => /^syntax error/.test(m) ? 'syntax error' : m
  return sqlTests.map(([name, fx, sql]) => {
    const db = new Database()
    for (const s of sqlFixtures[fx]) db.exec(s)
    const stmts = [].concat(sql)
    return { name, fx, stmts, want: stmts.map(s => { try { return { ok: db.exec(s) } } catch (e) { return { err: norm(e.message) } } }) }
  })
}

async function sqlHidden({ ws, fixtures, cases }, { t, eq, lazy }) {
  const load = lazy(() => {
    const m = require(require('node:path').join(ws, 'db.js'))
    if (typeof m.Database !== 'function') throw new Error('db.js does not export a Database class')
    return m.Database
  })
  // Averages may be summed in a different order; compare non-integers to 9 decimals.
  const round = x => JSON.parse(JSON.stringify(x, (k, v) => typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(9)) : v))
  for (const c of cases) {
    t(c.name, async () => {
      const Database = await load()
      const db = new Database()
      for (const s of fixtures[c.fx]) { try { db.exec(s) } catch (e) { throw new Error(`fixture statement failed (${s.slice(0, 60)}): ${e && e.message}`) } }
      const got = c.stmts.map(s => {
        try { return { ok: db.exec(s) } } catch (e) { const m = String(e && e.message); return { err: /^syntax error/.test(m) ? 'syntax error' : m } }
      })
      eq(round(got), round(c.want))
    })
  }
}

const sqlCase = {
  id: 'frontier-sql',
  category: 'greenfield engine from spec',
  behaviour: 'Builds an in-memory SQL subset engine (CREATE/INSERT/SELECT, three-valued NULL logic, LIKE, multi-key ORDER BY, GROUP BY/HAVING, INNER JOIN, exact errors) from SQL.md; 140 hidden statement checks against a reference engine',
  timeoutMs: 50 * MIN,
  files: {
    'SQL.md': sqlSpec,
    'package.json': '{ "name": "minisql", "version": "0.1.0", "private": true, "main": "db.js", "scripts": { "test": "node --test" } }\n',
    'db.js': l("'use strict'", '// minisql: see SQL.md', '', 'class Database {', '  exec(sql) {', "    throw new Error('not implemented')", '  }', '}', '', 'module.exports = { Database }'),
    'test/smoke.test.js': l("const test = require('node:test')", "const assert = require('node:assert')", "const { Database } = require('../db.js')", '',
      "test('create, insert, select', () => {", '  const db = new Database()', "  assert.equal(db.exec('CREATE TABLE t (a INTEGER, b TEXT)'), null)",
      "  assert.deepEqual(db.exec(\"INSERT INTO t VALUES (1, 'x'), (2, NULL)\"), { inserted: 2 })",
      "  assert.deepEqual(db.exec('SELECT b FROM t WHERE a = 1'), { columns: ['b'], rows: [['x']] })", '})', '',
      "test('unknown table', () => assert.throws(() => new Database().exec('SELECT * FROM nope'), { message: 'no such table: nope' }))"),
  },
  prompt: "implement db.js: the in-memory SQL engine described in SQL.md (CREATE TABLE, INSERT, SELECT with WHERE/JOIN/GROUP BY/HAVING/ORDER BY/LIMIT, NULL semantics, exact error messages). no dependencies. it'll be checked against a lot of queries so follow the spec to the letter, especially NULL handling, ordering and the error texts. add tests as you go.",
  verify: ({ cwd }) => graded('hidden', hidden(sqlHidden, { ws: cwd, fixtures: sqlFixtures, cases: sqlExpected() }, { timeout: 120000 })),
}

// =====================================================================================================
// frontier-regex: a backtracking-free regex engine (Pike VM / derivatives) with leftmost-first semantics
// =====================================================================================================
const rxSpec = l(
  '# regex.js',
  '',
  'A small regular-expression engine with **no backtracking**. JavaScript, ES module (`regex.js` in the repo root), no dependencies,',
  'and do not use the built-in `RegExp` anywhere.',
  '',
  '## API',
  '',
  '```js',
  "import { compile, RegexSyntaxError } from './regex.js'",
  "const re = compile('a(b|c)*d')   // throws RegexSyntaxError on a bad pattern",
  "re.match('xxabcbd!')               // { start: 2, end: 7 }",
  "re.match('nope')                   // null",
  '```',
  '',
  '- `compile(pattern)` returns an object with `match(str)`. The compiled object is reusable for any number of `match` calls.',
  '- `match(str)` searches `str` for the first match and returns `{ start, end }` (end exclusive) or `null`. There are no capture groups in the result.',
  '- `RegexSyntaxError` is a subclass of `Error` with `name === \'RegexSyntaxError\'`.',
  '- Patterns and inputs are ASCII.',
  '',
  '## Which match',
  '',
  '**Leftmost-first**, the same rule as Perl and JavaScript `RegExp.prototype.exec`:',
  '',
  '1. The match starting at the smallest index wins.',
  '2. Among matches starting there, the one a backtracking matcher would find first wins: alternatives are tried left to right, and every',
  '   quantifier is greedy (prefers one more iteration over stopping). It is *not* leftmost-longest: `a|ab` on `ab` matches `a` (0..1).',
  '3. Empty matches count: `a*` on `baa` matches the empty string at 0.',
  '',
  'You must get these results **without backtracking**. Run time must be linear in the input length for a fixed pattern',
  '(O(pattern size x input length), counting `x{m,n}` as its expanded size). `compile(\'(a*)*b\').match(\'a\'.repeat(30))` must return',
  '`null` well within a second, and so must every other pattern in the tests. A Thompson NFA simulation that keeps threads in priority',
  'order (a "Pike VM") is the usual way to get leftmost-first without backtracking.',
  '',
  '## Syntax',
  '',
  '| syntax | meaning |',
  '|---|---|',
  '| `x` | any character not listed below matches itself; `]` and `}` on their own are ordinary characters |',
  '| `.` | any character except `\\n` |',
  '| `xy` | concatenation |',
  '| `x\\|y` | alternation (lowest precedence); empty alternatives are allowed: `a\\|` matches `a` or the empty string |',
  '| `(x)` | grouping (no captures); `()` is allowed and matches the empty string |',
  '| `x*` `x+` `x?` | 0 or more, 1 or more, 0 or 1 (all greedy) |',
  '| `x{m}` `x{m,}` `x{m,n}` | exactly m, at least m, between m and n (greedy); m and n are decimal, `0 <= m <= n <= 1000` |',
  '| `[abc]` `[a-z]` `[^...]` | character class, ranges, negated class (a negated class *does* match `\\n` unless excluded) |',
  '| `^` `$` | start / end of the whole input (there is no multiline mode); they may appear anywhere, e.g. `a\\|^b` |',
  '| `\\d` `\\w` `\\s` | `[0-9]`, `[A-Za-z0-9_]`, ASCII whitespace (space, `\\t`, `\\n`, `\\v`, `\\f`, `\\r`); also allowed inside classes |',
  '| `\\n` `\\t` | newline, tab |',
  '| `\\` + one of `\\ . * + ? \\| ( ) [ ] { } ^ $ -` | that character, literally (inside or outside a class) |',
  '',
  'Inside a class: `^` is special only as the first character; `-` between two characters makes a range, and is a literal character',
  'when it is first, last, or next to `\\d`/`\\w`/`\\s` (`[\\d-z]` is digits, `-` and `z`); `]` must be escaped (`[\\]]`).',
  'Quantifiers are greedy only: there are no lazy forms, so a quantifier directly after another quantifier is an error.',
  '',
  '## Errors',
  '',
  '`compile` throws `RegexSyntaxError` whose message is exactly `<what> at <index>`, where index is a 0-based offset into the pattern.',
  'The pattern is checked left to right and the first problem found is reported. The messages:',
  '',
  '| message | when | index |',
  '|---|---|---|',
  '| `nothing to repeat` | `*` `+` `?` or `{` with nothing before it (pattern start, after `(` or `\\|`), after `^`/`$`, or after another quantifier | the quantifier |',
  '| `bad repeat` | a `{` that does not form `{m}` `{m,}` `{m,n}`, or n < m, or a number above 1000 | the `{` |',
  '| `unterminated class` | a `[` with no closing `]` | the `[` |',
  '| `empty class` | `[]` or `[^]` | the `[` |',
  '| `bad range` | a range whose start is greater than its end, like `[z-a]` | the `-` |',
  '| `bad escape` | `\\` followed by anything not listed above, or `\\` at the very end | the `\\` |',
  '| `unmatched )` | a `)` with no open group | the `)` |',
  '| `unmatched (` | a group still open at the end of the pattern (if several, the innermost one) | the `(` |',
  '',
  'Examples: `compile(\'a**\')` -> `nothing to repeat at 2`; `compile(\'((a\')` -> `unmatched ( at 1`; `compile(\'[z-a]\')` -> `bad range at 2`.',
  '`{` is always the start of a quantifier: `compile(\'{2}\')` -> `nothing to repeat at 0`, `compile(\'a{x}\')` -> `bad repeat at 1`.',
)

/** Our syntax -> JS RegExp source: only an unescaped `.` outside a class differs (JS `.` also excludes \r and U+2028/9). */
function rxToJs(p) {
  let out = '', cls = false
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '\\') { out += c + (p[i + 1] ?? ''); i++; continue }
    if (cls) { if (c === ']') cls = false; out += c; continue }
    if (c === '[') { cls = true; if (p[i + 1] === '^') { out += '[^'; i++ } else out += c; continue }
    out += c === '.' ? '[^\\n]' : c
  }
  return out
}
const rxWant = (p, s) => { const m = new RegExp(rxToJs(p)).exec(s); return m ? { start: m.index, end: m.index + m[0].length } : null }

/** Seeded random (pattern, input) pairs. Quantifiers never apply to a nullable operand, which is where JS's empty-iteration rule can differ from a Pike VM. */
function rxPairs(count, seed) {
  let s = seed
  const r = n => (s = (s * 48271) % 2147483647) % n
  const pick = a => a[r(a.length)]
  const LITS = ['a', 'a', 'b', 'b', 'c', '0', '\\.', '_']
  const CLASSES = ['[ab]', '[^a]', '[a-c]', '[^b\\d]', '[0-9_]', '[.a]', '[\\s.]', '[\\w-]', '[^\\n ]', '[b-c1]']
  function atom(d) {
    const k = r(d >= 2 ? 10 : 13)
    if (k < 5) return { src: pick(LITS), nul: false }
    if (k === 5) return { src: '.', nul: false }
    if (k === 6) return { src: pick(['\\d', '\\w', '\\s']), nul: false }
    if (k < 9) return { src: pick(CLASSES), nul: false }
    if (k === 9) return { src: pick(['^', '$']), nul: true, anchor: true }
    const inner = alt(d + 1)
    return { src: `(${inner.src})`, nul: inner.nul }
  }
  function rep(d) {
    const a = atom(d)
    if (a.nul || a.anchor || r(100) >= 40) return a
    const m = r(3), n = m + r(3)
    const q = pick(['*', '*', '+', '+', '?', '?', `{${m}}`, `{${m},${n}}`, `{${m},}`])
    const nul = q === '*' || q === '?' || ((q.startsWith('{') && m === 0)) ? true : a.nul
    return { src: a.src + q, nul }
  }
  function cat(d) {
    const parts = Array.from({ length: 1 + r(d >= 1 ? 2 : 4) }, () => rep(d))
    return { src: parts.map(p => p.src).join(''), nul: parts.every(p => p.nul) }
  }
  function alt(d) {
    const parts = Array.from({ length: r(4) === 0 ? 2 + r(2) : 1 }, () => cat(d))
    return { src: parts.map(p => p.src).join('|'), nul: parts.some(p => p.nul) }
  }
  const CH = 'aaabbbc0 1._\n-'
  const seen = new Set(), out = []
  let nulls = 0
  while (out.length < count) {
    const p = alt(0).src
    const len = r(14)
    const input = Array.from({ length: len }, () => r(3) ? 'ab'[r(2)] : CH[r(CH.length)]).join('')
    const key = p + '\u0000' + input
    if (seen.has(key)) continue
    let m
    try { m = new RegExp(rxToJs(p)).exec(input) } catch { continue }
    if (!m && nulls >= count * 0.15) continue // keep no-match pairs rare so a stub returning null scores little
    if (!m) nulls++
    seen.add(key)
    out.push([p, input])
  }
  return out
}

// Targeted behaviour checks; expected values come from JS RegExp on the translated pattern.
const rxTargeted = [
  ['abc', 'xxabcxx'], ['a|ab', 'ab'], ['ab|a', 'ab'], ['a*', 'baaa'], ['a+', 'baaa'], ['(a|ab)(c|bcd)', 'abcd'], ['(ab|a)(bc|c)?', 'abc'],
  ['a(b|c)*d', 'xxabcbd!'], ['x*', ''], ['', 'abc'], ['a|', 'b'], ['()b', 'ab'], ['(a|b)*c', 'ababx'], ['b+', 'abbb'],
  ['^b', 'ab'], ['a$', 'aa'], ['a|^b', 'bb'], ['$', 'abc'], ['^$', ''], ['^$', 'a'], ['x*$', 'ab'], ['(^a|b)+', 'aab'], ['b(c|$)', 'ab'],
  ['a.c', 'a\nc abc'], ['.*', 'ab\ncd'], ['.+', '\n\nz'], ['[^a]', '\n'], ['[^a]+', 'a\nb a'],
  ['[a-c]+', 'xxbcay'], ['[^a-c]+', 'abxyzc'], ['[\\d_]+', 'ab_12c'], ['[a\\-z]+', 'b-zaq'], ['[-a]+', 'x-a-'], ['[a-]+', 'x-a-'],
  ['[\\]]', 'a]'], ['[\\d-z]+', 'q-z5'], ['[.]', 'a.'], ['[\\^a]+', 'x^a'], ['[a^]+', 'x^a'], ['[\\\\]', 'a\\b'],
  ['\\s+', 'a \t\nb'], ['\\w+', '--ab_9--'], ['\\d+', 'ab123c'], ['\\d\\s\\w', '1 a'],
  ['\\d{2,3}', '12345'], ['a{3}', 'aaaa'], ['a{2,}', 'baaaaa'], ['a{0,1}b', 'aab'], ['(ab){2}', 'abababx'], ['a{0}b', 'ab'],
  ['(a|bc){2,3}', 'abcbca'], ['x{1000}', 'x'.repeat(999)], ['x{1000}', 'x'.repeat(1001)], ['(a{2}){2}', 'aaaaa'],
  ['\\.\\*\\+\\?', 'a.*+?'], ['\\(\\)\\[\\]\\{\\}', '()[]{}'], ['\\\\', 'a\\'], ['\\^\\$\\|', '^$|'], ['a\\nb\\tc', 'a\nb\tc'],
  ['a}', 'a}'], ['a]', 'a]'], ['(a|b|c)+', 'zzcabz'], ['c|b|a', 'xa'],
]
const rxErrors = [
  ['(ab', 'unmatched ( at 0'], ['((a', 'unmatched ( at 1'], ['a(b(c)', 'unmatched ( at 1'], ['ab)', 'unmatched ) at 2'], ['(a))', 'unmatched ) at 3'],
  ['*a', 'nothing to repeat at 0'], ['a|+b', 'nothing to repeat at 2'], ['(?a)', 'nothing to repeat at 1'], ['a**', 'nothing to repeat at 2'],
  ['^*', 'nothing to repeat at 1'], ['a{2}{3}', 'nothing to repeat at 4'], ['{2}', 'nothing to repeat at 0'], ['a$?', 'nothing to repeat at 2'],
  ['[ab', 'unterminated class at 0'], ['a[^', 'unterminated class at 1'], ['[]', 'empty class at 0'], ['[^]', 'empty class at 0'],
  ['[z-a]', 'bad range at 2'], ['x[ab9-0]', 'bad range at 5'], ['\\q', 'bad escape at 0'], ['ab\\', 'bad escape at 2'], ['[\\q]', 'bad escape at 1'],
  ['a{2,1}', 'bad repeat at 1'], ['a{,3}', 'bad repeat at 1'], ['a{x}', 'bad repeat at 1'], ['a{3', 'bad repeat at 1'], ['a{1001}', 'bad repeat at 1'],
  ['(a[)', 'unterminated class at 2'], ['a)(', 'unmatched ) at 1'],
]
// [pattern, input, expected]: pathological for backtrackers, trivial for an NFA simulation. Each must finish within 1s.
const rxPerf = [
  ['(a*)*b', 'a'.repeat(30), null], ['(a|a)*b', 'a'.repeat(30), null], ['(a?){25}a{25}', 'a'.repeat(25), { start: 0, end: 25 }],
  ['(x+x+)+y', 'x'.repeat(5000), null], ['(\\w|\\d)*!', '1a'.repeat(2000), null], ['.*.*.*=.*z', 'a='.repeat(3000), null],
  ['(a|aa)*$', 'a'.repeat(4000) + 'b', { start: 4001, end: 4001 }], ['(.*a){12}', 'a'.repeat(40) + 'b', { start: 0, end: 40 }],
]

async function rxHidden({ url, jobs }, { t, eq, ok, lazy }) {
  const { Worker } = require('node:worker_threads')
  const WORKER = `const { parentPort, workerData } = require('node:worker_threads')
    import(workerData.url).then(m => {
      const compile = m.compile || (m.default && m.default.compile)
      const RSE = m.RegexSyntaxError || (m.default && m.default.RegexSyntaxError)
      parentPort.postMessage({ ready: true })
      for (let i = workerData.from; i < workerData.jobs.length; i++) {
        const j = workerData.jobs[i]; let out; const t0 = performance.now()
        try {
          if (j.kind === 'error') { compile(j.pattern); out = { v: 'compiled without error' } }
          else if (j.kind === 'meta') out = { v: [typeof RSE === 'function' && RSE.prototype instanceof Error, new RSE('x at 0').name] }
          else if (j.kind === 'reuse') { const re = compile(j.pattern); out = { v: j.inputs.map(s => { const r = re.match(s); return r == null ? null : { start: r.start, end: r.end } }) } }
          else { const r = compile(j.pattern).match(j.input); out = { v: r == null ? null : { start: r.start, end: r.end } } }
        } catch (e) { out = { err: String(e && e.message), syntax: !!(RSE && e instanceof RSE && e instanceof Error) } }
        out.ms = performance.now() - t0
        parentPort.postMessage({ i, out })
      }
      parentPort.postMessage({ done: true })
    }, e => parentPort.postMessage({ fatal: String(e && e.message || e) }))`
  // One worker runs the jobs in order; a job that stalls past the watchdog is killed and the rest resume in a fresh worker.
  const run = lazy(() => new Promise(resolve => {
    const res = new Array(jobs.length).fill(null)
    const start = from => {
      if (from >= jobs.length) return resolve(res)
      let next = from, timer
      const w = new Worker(WORKER, { eval: true, workerData: { url, jobs, from } })
      const arm = ms => { clearTimeout(timer); timer = setTimeout(() => { w.terminate(); res[next] = { err: 'timed out (killed after 2.5s)' }; start(next + 1) }, ms) }
      arm(15000)
      w.on('message', m => {
        if (m.fatal) { clearTimeout(timer); w.terminate(); for (let k = next; k < jobs.length; k++) res[k] = { err: 'module failed to load: ' + m.fatal }; return resolve(res) }
        if (m.done) { clearTimeout(timer); w.terminate(); return resolve(res) }
        if (m.out) { res[m.i] = m.out; next = m.i + 1 }
        arm(2500)
      })
      w.on('error', e => { clearTimeout(timer); res[next] = { err: 'worker crashed: ' + String(e && e.message) }; start(next + 1) })
    }
    start(0)
  }))
  jobs.forEach((j, i) => t(j.name, async () => {
    const o = (await run())[i]
    ok(o, 'no result')
    if (j.kind === 'error') { ok(!o.err || o.syntax, 'threw a non-RegexSyntaxError: ' + o.err); eq(o.err, j.want); return }
    ok(!o.err, 'threw: ' + o.err)
    eq(o.v, j.want)
    ok(o.ms <= 1000, `took ${Math.round(o.ms)}ms (limit 1000ms)`)
  }))
}

function rxVerify({ cwd }) {
  const show = s => JSON.stringify(s).slice(1, -1).slice(0, 40)
  const jobs = [
    { name: 'RegexSyntaxError extends Error with its name', kind: 'meta', want: [true, 'RegexSyntaxError'] },
    { name: 'compiled object is reusable', kind: 'reuse', pattern: 'b+|c', inputs: ['abba', 'xc', 'zz', 'bcb', ''], want: ['abba', 'xc', 'zz', 'bcb', ''].map(s => rxWant('b+|c', s)) },
    ...rxTargeted.map(([p, s]) => ({ name: `targeted /${show(p)}/ on "${show(s)}"`, kind: 'match', pattern: p, input: s, want: rxWant(p, s) })),
    ...rxErrors.map(([p, want]) => ({ name: `error /${show(p)}/`, kind: 'error', pattern: p, want })),
    ...rxPerf.map(([p, s, want]) => ({ name: `linear time /${p}/ on ${s.length} chars`, kind: 'match', pattern: p, input: s, want })),
    ...rxPairs(300, 20261216).map(([p, s], k) => ({ name: `diff #${k} /${show(p)}/ on "${show(s)}"`, kind: 'match', pattern: p, input: s, want: rxWant(p, s) })),
  ]
  return graded('hidden', hidden(rxHidden, { url: pathToFileURL(join(cwd, 'regex.js')).href, jobs }, { timeout: 15 * MIN }))
}

const regexCase = {
  id: 'frontier-regex',
  category: 'algorithmic engine from spec',
  behaviour: 'Builds a backtracking-free regex engine (Pike VM or derivatives) with leftmost-first priority, classes, counted repeats, anchors and exact syntax errors; 300 differential pairs against RegExp plus targeted, error and linear-time checks',
  timeoutMs: 50 * MIN,
  files: {
    'REGEX.md': rxSpec,
    'package.json': '{ "name": "nfa-regex", "version": "0.1.0", "private": true, "type": "module", "scripts": { "test": "node --test" } }\n',
  },
  prompt: "write regex.js as specified in REGEX.md. it has to be backtracking-free (linear time, we feed it hostile patterns) but still give the same match as a normal backtracking engine would, which is the tricky part. error messages must match the spec exactly. add your own tests.",
  verify: rxVerify,
}

// =====================================================================================================
// 3. interpreter for an original language from a spec: Moss
// =====================================================================================================
// [name, source, expected stdout, expected exit code], generated from a reference interpreter that is not kept here.
const interpPrograms = [
  ["hello","print(\"hello, world\");\n","hello, world\n",0],
  ["arith","print(1 + 2 * 3, (1 + 2) * 3, 7 % 3, -7 % 3, 10 / 4);\nprint(2 - 3 - 4, 100 / 10 / 5, -2 * -3);\n","7 9 1 -1 2.5\n-5 2 6\n",0],
  ["floats","print(0.1 + 0.2, 1 / 3, 2.50, 100 / 10, 3 * 1.5, 0.5 - 1);\n","0.30000000000000004 0.3333333333333333 2.5 10 4.5 -0.5\n",0],
  ["neg-zero","print(-0, 0 * -1, -(2 - 2), str(-0));\n","0 0 0 0\n",0],
  ["string-escapes","print(\"a\\tb\" + \"\\\"q\\\"\", \"back\\\\slash\");\nprint(\"line1\\nline2\");\n","a\tb\"q\" back\\slash\nline1\nline2\n",0],
  ["comments-whitespace","# leading comment\nlet\tx = 3;   # trailing\n\n\n  print( x  *2 ) ;# done\n","6\n",0],
  ["bools-nil","print(true, false, nil, not nil, not 0, 1 == 1, \"a\" != \"a\", nil == false);\n","true false nil true false true false false\n",0],
  ["and-or-values","print(nil or \"default\", 0 and \"zero is truthy\", false or nil, \"\" and 5, nil and crash());\nprint(1 or crash(), [] or 2);\n","default zero is truthy nil 5 nil\n1 []\n",0],
  ["compare-strings","print(\"apple\" < \"banana\", \"Z\" < \"a\", \"abc\" <= \"abc\", 2 >= 3, \"b\" > \"abc\");\n","true true true false true\n",0],
  ["precedence","print(not 1 == 2, 1 + 2 < 4 and 3 > 2, -2 + 5 * 2, not true or true, 1 < 2 == true);\n","true true 8 true true\n",0],
  ["crlf-source","let a = 1;\r\nlet b = 2;\r\nprint(a + b);\r\nprint(c);\r\n","3\nruntime error at 4:7: undefined variable 'c'\n",1],
  ["equality-types","print(1 == \"1\", nil == nil, [] == [], \"x\" == \"x\", 0 == -0, true != 1);\n","false true false true true true\n",0],
  ["let-assign","let x = 1;\nx = x + 41;\nprint(x);\n","42\n",0],
  ["block-shadow","let x = \"outer\";\n{\n  let x = \"inner\";\n  print(x);\n}\nprint(x);\n","inner\nouter\n",0],
  ["block-assign-outer","let n = 0;\n{ n = 5; { n = n * 2; } }\nprint(n);\n","10\n",0],
  ["let-reads-outer","let x = 10;\n{\n  let x = x * 2;\n  print(x);\n}\nprint(x);\n","20\n10\n",0],
  ["else-if","fn grade(s) {\n  if s >= 90 { return \"A\"; } else if s >= 80 { return \"B\"; } else if s >= 70 { return \"C\"; } else { return \"F\"; }\n}\nprint(grade(95), grade(85), grade(70), grade(12));\n","A B C F\n",0],
  ["while-sum","let i = 1;\nlet total = 0;\nwhile i <= 100 { total = total + i; i = i + 1; }\nprint(total);\n","5050\n",0],
  ["while-fresh-scope","let i = 0;\nwhile i < 3 {\n  let sq = i * i;\n  print(i, sq);\n  i = i + 1;\n}\n","0 0\n1 1\n2 4\n",0],
  ["fizzbuzz","let i = 1;\nlet out = [];\nwhile i <= 15 {\n  if i % 15 == 0 { out.push(\"FizzBuzz\"); }\n  else if i % 3 == 0 { out.push(\"Fizz\"); }\n  else if i % 5 == 0 { out.push(\"Buzz\"); }\n  else { out.push(i); }\n  i = i + 1;\n}\nprint(out.join(\" \"));\n","1 2 Fizz 4 Buzz Fizz 7 8 Fizz Buzz 11 Fizz 13 14 FizzBuzz\n",0],
  ["truthiness","let vals = [0, \"\", [], {}, nil, false, true];\nlet i = 0;\nwhile i < len(vals) {\n  if vals[i] { print(i, \"truthy\"); } else { print(i, \"falsy\"); }\n  i = i + 1;\n}\n","0 truthy\n1 truthy\n2 truthy\n3 truthy\n4 falsy\n5 falsy\n6 truthy\n",0],
  ["fib","fn fib(n) { if n < 2 { return n; } return fib(n - 1) + fib(n - 2); }\nprint(fib(20));\n","6765\n",0],
  ["factorial-big","fn fact(n) { if n <= 1 { return 1; } return n * fact(n - 1); }\nprint(fact(10), fact(20), fact(25));\n","3628800 2432902008176640000 1.5511210043330986e+25\n",0],
  ["counter-closure","fn counter() {\n  let n = 0;\n  return fn() { n = n + 1; return n; };\n}\nlet a = counter();\nlet b = counter();\na(); a();\nprint(a(), b(), a());\n","3 1 4\n",0],
  ["loop-capture","let fs = [];\nlet gs = [];\nlet i = 0;\nwhile i < 3 {\n  let j = i;\n  fs.push(fn() { return j; });\n  gs.push(fn() { return i; });\n  i = i + 1;\n}\nprint(fs.map(fn(f) { return f(); }), gs.map(fn(f) { return f(); }));\n","[0, 1, 2] [3, 3, 3]\n",0],
  ["shared-capture","fn cell(v) {\n  let get = fn() { return v; };\n  let set = fn(x) { v = x; };\n  return [get, set];\n}\nlet c = cell(1);\nc[1](99);\nprint(c[0]());\n","99\n",0],
  ["higher-order","fn compose(f, g) { return fn(x) { return f(g(x)); }; }\nfn twice(f) { return compose(f, f); }\nlet inc = fn(x) { return x + 1; };\nlet dbl = fn(x) { return x * 2; };\nprint(compose(inc, dbl)(5), compose(dbl, inc)(5), twice(twice(dbl))(1));\n","11 12 16\n",0],
  ["function-printing","fn add(a, b) { return a + b; }\nlet anon = fn(x) { return x; };\nprint(add, anon, print, type(add), type(print));\nprint([add], str(len));\n","<fn add> <fn> <builtin print> function function\n[<fn add>] <builtin len>\n",0],
  ["implicit-nil-return","fn f() { }\nfn g(x) { if x { return; } return 1; }\nprint(f(), g(true), g(false));\n","nil nil 1\n",0],
  ["early-return-loop","fn find(xs, target) {\n  let i = 0;\n  while i < len(xs) {\n    if xs[i] == target { return i; }\n    i = i + 1;\n  }\n  return -1;\n}\nprint(find([5, 7, 9], 9), find([5, 7, 9], 4), find([], 1));\n","2 -1 -1\n",0],
  ["mutual-recursion","fn is_even(n) { if n == 0 { return true; } return is_odd(n - 1); }\nfn is_odd(n) { if n == 0 { return false; } return is_even(n - 1); }\nprint(is_even(10), is_odd(7), is_even(3));\n","true true false\n",0],
  ["depth-limit-edge","fn d(n) {\n  if n == 0 { return 0; }\n  return 1 + d(n - 1);\n}\nprint(d(199));\nprint(d(200));\n","199\nruntime error at 3:15: stack overflow\n",1],
  ["infinite-recursion","fn loop(n) { return loop(n + 1); }\nprint(\"start\");\nloop(0);\n","start\nruntime error at 1:25: stack overflow\n",1],
  ["memo-map","let memo = {};\nfn fib(n) {\n  if n < 2 { return n; }\n  let key = str(n);\n  if memo.has(key) { return memo[key]; }\n  let v = fib(n - 1) + fib(n - 2);\n  memo[key] = v;\n  return v;\n}\nprint(fib(90), len(memo));\n","2880067194370816000 89\n",0],
  ["shadow-builtin","fn len(x) { return 42; }\nprint(len(\"abc\"));\n{\n  let print = fn(x) { return x; };\n  print(\"swallowed\");\n}\nprint(\"visible\");\n","42\nvisible\n",0],
  ["call-chain","fn adder(a) { return fn(b) { return fn(c) { return a + b + c; }; }; }\nprint(adder(1)(2)(3), [fn() { return \"hi\"; }][0]().upper());\n","6 HI\n",0],
  ["param-shadows-outer","let x = \"global\";\nfn f(x) { x = x + \"!\"; return x; }\nprint(f(\"local\"), x);\n","local! global\n",0],
  ["list-print-nested","print([1, \"two\", [3, nil, true], [], 2.5]);\n","[1, \"two\", [3, nil, true], [], 2.5]\n",0],
  ["list-index-assign","let a = [1, 2, 3];\na[1] = 20;\nprint(a, a[0] + a[2], len(a));\n","[1, 20, 3] 4 3\n",0],
  ["push-pop","let s = [];\ns.push(1); s.push(\"b\"); s.push([3]);\nprint(s.pop(), s.pop(), s, len(s), s.push(9), s);\n","[3] b [1, 9] 1 nil [1, 9]\n",0],
  ["list-aliasing","let a = [1];\nlet b = a;\nb.push(2);\nlet c = a + [];\nc.push(3);\nprint(a, c, a == b, a == c, [1] == [1]);\n","[1, 2] [1, 2, 3] true false false\n",0],
  ["list-methods","print([1, 2, 3, 4, 5].slice(1, -1), [1, 2, 3].reverse(), [1, \"a\"].contains(\"a\"), [[1]].contains([1]));\nprint([\"x\", 1, nil, [2, \"y\"]].join(\"-\"), [].join(\",\"), range(4).slice(-2, 10));\n","[2, 3, 4] [3, 2, 1] true false\nx-1-nil-[2, \"y\"]  [2, 3]\n",0],
  ["map-filter-closure","let k = 3;\nprint(range(10).filter(fn(x) { return x % k == 0; }).map(fn(x) { return x * x; }));\n","[0, 9, 36, 81]\n",0],
  ["reverse-copies","let a = [1, 2, 3];\nlet b = a.reverse();\nb[0] = 100;\nprint(a, b);\n","[1, 2, 3] [100, 2, 1]\n",0],
  ["matrix","fn make(n) {\n  let rows = [];\n  let i = 0;\n  while i < n {\n    let row = [];\n    let j = 0;\n    while j < n { row.push(i * n + j); j = j + 1; }\n    rows.push(row);\n    i = i + 1;\n  }\n  return rows;\n}\nfn transpose(m) {\n  return range(len(m[0])).map(fn(j) { return m.map(fn(row) { return row[j]; }); });\n}\nlet m = make(3);\nprint(m);\nprint(transpose(m));\n","[[0, 1, 2], [3, 4, 5], [6, 7, 8]]\n[[0, 3, 6], [1, 4, 7], [2, 5, 8]]\n",0],
  ["map-order","let m = {\"b\": 1, \"a\": 2};\nm[\"c\"] = 3;\nm[\"b\"] = 10;\nprint(m);\nprint(m.keys(), m.values());\n","{\"b\": 10, \"a\": 2, \"c\": 3}\n[\"b\", \"a\", \"c\"] [10, 2, 3]\n",0],
  ["map-remove-reinsert","let m = {\"x\": 1, \"y\": 2, \"z\": 3};\nprint(m.remove(\"x\"), m.remove(\"nope\"));\nm[\"x\"] = 0;\nprint(m, len(m));\n","1 nil\n{\"y\": 2, \"z\": 3, \"x\": 0} 3\n",0],
  ["map-has-get","let m = {\"a\": nil};\nprint(m.has(\"a\"), m.has(\"z\"), m.get(\"z\", \"dflt\"), m.get(\"a\", 0));\n","true false dflt nil\n",0],
  ["map-print-escapes","print({\"say\": \"he said \\\"hi\\\"\\n\", \"list\": [\"a\\tb\", \"c\\\\d\"]});\nprint(\"top level stays raw: \\\"x\\\"\");\n","{\"say\": \"he said \\\"hi\\\"\\n\", \"list\": [\"a\\tb\", \"c\\\\d\"]}\ntop level stays raw: \"x\"\n",0],
  ["map-literal-dup-key","let k = \"x\";\nlet m = {k + \"1\": 1, \"b\": 2, \"x1\": 3};\nprint(m, {});\n","{\"x1\": 3, \"b\": 2} {}\n",0],
  ["map-identity","let a = {};\nlet b = a;\nb[\"k\"] = 1;\nprint(a, a == b, {} == {});\n","{\"k\": 1} true false\n",0],
  ["word-count","let text = \"the cat and the hat and the bat\";\nlet counts = {};\nlet words = text.split(\" \");\nlet i = 0;\nwhile i < len(words) {\n  let w = words[i];\n  counts[w] = counts.get(w, 0) + 1;\n  i = i + 1;\n}\nprint(counts);\n","{\"the\": 3, \"cat\": 1, \"and\": 2, \"hat\": 1, \"bat\": 1}\n",0],
  ["string-methods","print(\"Hello\".upper(), \"Hello\".lower(), \"  pad  \".trim() + \"|\", \"ab\".repeat(3), \"\".repeat(5) + \"|\");\n","HELLO hello pad| ababab |\n",0],
  ["split","print(\"a,b,,c\".split(\",\"), \"abc\".split(\"b\"), \"no-sep\".split(\",\"), \",x,\".split(\",\"));\n","[\"a\", \"b\", \"\", \"c\"] [\"a\", \"c\"] [\"no-sep\"] [\"\", \"x\", \"\"]\n",0],
  ["string-index","let s = \"hello\";\nprint(s[0], s[4], len(s), s.slice(-3, 5), s.slice(2, 1) + \"|\", s.contains(\"ell\"), s.contains(\"\"));\n","h o 5 llo | true true\n",0],
  ["str-type","print(str(12) + str(0.5), type(1), type(\"s\"), type(nil), type([]), type({}), type(true), type(str));\nprint(str([1, \"a\"]) + \"!\", len(str({\"k\": nil})));\n","120.5 number string nil list map bool function\n[1, \"a\"]! 10\n",0],
  ["reverse-string","fn rev(s) {\n  let out = \"\";\n  let i = len(s) - 1;\n  while i >= 0 { out = out + s[i]; i = i - 1; }\n  return out;\n}\nprint(rev(\"stressed\"), rev(\"\"), rev(\"a\"));\n","desserts  a\n",0],
  ["err-undefined-var","print(1);\nprint(y);\n","1\nruntime error at 2:7: undefined variable 'y'\n",1],
  ["err-add-types","print(\"before\");\nlet a = 1 + \"x\";\n","before\nruntime error at 2:11: cannot add number and string\n",1],
  ["err-div-zero-in-loop","fn inv(x) { return 1 / x; }\nlet i = 3;\nwhile i >= 0 {\n  print(inv(i));\n  i = i - 1;\n}\n","0.3333333333333333\n0.5\n1\nruntime error at 1:22: division by zero\n",1],
  ["err-index-range","let a = [1, 2, 3];\nprint(a[2]);\nprint(a[3]);\n","3\nruntime error at 3:8: index out of range\n",1],
  ["err-key-not-found","let m = {\"yes\": 1};\n  print(m[\"yes\"], m[\"nope\"]);\n","runtime error at 2:20: key not found: \"nope\"\n",1],
  ["err-call-number","let x = 5;\nx(1);\n","runtime error at 2:2: cannot call number\n",1],
  ["err-arity","fn f(a, b) { return a; }\nprint(f(1, 2));\nprint(f(1));\n","1\nruntime error at 3:8: wrong number of arguments: expected 2, got 1\n",1],
  ["err-unknown-method","let s = \"abc\";\ns.push(1);\n","runtime error at 2:3: unknown method 'push' for string\n",1],
  ["err-pop-empty","let a = [1];\na.pop();\na.pop();\n","runtime error at 3:3: pop from empty list\n",1],
  ["err-redeclare","let x = 1;\n{ let x = 2; }\nlet x = 3;\n","runtime error at 3:5: variable 'x' already declared\n",1],
  ["err-assign-undeclared","let a = 1;\nz = a + 1;\n","runtime error at 2:1: undefined variable 'z'\n",1],
  ["err-string-immutable","let s = \"abc\";\ns[0] = \"x\";\n","runtime error at 2:2: strings are immutable\n",1],
  ["err-compare-mixed","print(1 < 2, \"a\" < \"b\");\nprint(1 < \"2\");\n","true true\nruntime error at 2:9: cannot compare number and string\n",1],
  ["err-non-integer-index","let a = [1, 2];\nprint(a[0.5]);\n","runtime error at 2:8: list index must be an integer\n",1],
  ["err-in-callback","let r = [2, 1, 0].map(fn(x) {\n  return 10 / x;\n});\n","runtime error at 2:13: division by zero\n",1],
  ["err-neg-operand","let s = \"a\";\nprint(-s);\n","runtime error at 2:7: operand must be a number\n",1],
  ["err-map-key-type","let m = {\"a\": 1, 2: 3};\n","runtime error at 1:19: map key must be a string\n",1],
  ["err-len-type","print(len([1]), len(\"ab\"), len({}));\nprint(len(5));\n","1 2 0\nruntime error at 2:10: len() expects a string, list or map\n",1],
  ["err-param-redeclare","fn f(a) {\n  let a = 2;\n  return a;\n}\nf(1);\n","runtime error at 2:7: variable 'a' already declared\n",1],
  ["err-method-arity","print(\"a,b\".split(\",\", 1));\n","runtime error at 1:13: wrong number of arguments: expected 1, got 2\n",1],
  ["err-method-on-nil","let m = {\"a\": [1]};\nprint(m.get(\"b\", nil).push(1));\n","runtime error at 2:23: unknown method 'push' for nil\n",1],
  ["syn-missing-semicolon","let x = 1\nprint(x);\n","syntax error at 2:1: expected ';'\n",1],
  ["syn-unterminated-string","print(\"ok\");\nprint(\"abc);\n","syntax error at 2:7: unterminated string\n",1],
  ["syn-invalid-escape","print(\"a\\qb\");\n","syntax error at 1:9: invalid escape '\\q'\n",1],
  ["syn-unexpected-char","let x = 1 @ 2;\n","syntax error at 1:11: unexpected character '@'\n",1],
  ["syn-assign-target","fn f() { return 1; }\nf() = 3;\n","syntax error at 2:5: invalid assignment target\n",1],
  ["syn-return-outside","print(\"never\");\nif true {\n  return 1;\n}\n","syntax error at 3:3: return outside function\n",1],
  ["syn-expected-expression","print(1, );\n","syntax error at 1:10: expected expression\n",1],
  ["syn-eof-in-block","fn f() {\n  print(1);\n","syntax error at 3:1: expected '}'\n",1],
  ["syn-else-no-brace","if true { print(1); } else print(2);\n","syntax error at 1:28: expected '{'\n",1],
  ["syn-duplicate-param","fn f(a, b, a) { return a; }\n","syntax error at 1:12: duplicate parameter 'a'\n",1],
  ["syn-field-access","let m = {\"a\": 1};\nprint(m.a);\n","syntax error at 2:10: expected '('\n",1],
  ["syn-trailing-comma","let xs = [1, 2,];\n","syntax error at 1:16: expected expression\n",1],
  ["syn-missing-paren-arg","print(1 2);\n","syntax error at 1:9: expected ')'\n",1],
  ["syn-bang","print(!true);\n","syntax error at 1:7: unexpected character '!'\n",1],
  ["syn-not-after-eq","print(1 == not 2);\n","syntax error at 1:12: expected expression\n",1],
  ["bubble-sort","fn sort(xs) {\n  let a = xs.slice(0, len(xs));\n  let n = len(a);\n  let swapped = true;\n  while swapped {\n    swapped = false;\n    let i = 1;\n    while i < n {\n      if a[i - 1] > a[i] {\n        let t = a[i];\n        a[i] = a[i - 1];\n        a[i - 1] = t;\n        swapped = true;\n      }\n      i = i + 1;\n    }\n  }\n  return a;\n}\nlet data = [5, 3, 9, 1, 5, 0, -2, 7.5];\nprint(sort(data), data);\nprint(sort([\"pear\", \"Apple\", \"fig\"]));\n","[-2, 0, 1, 3, 5, 5, 7.5, 9] [5, 3, 9, 1, 5, 0, -2, 7.5]\n[\"Apple\", \"fig\", \"pear\"]\n",0],
  ["sieve","fn primes(n) {\n  let is = range(n + 1).map(fn(i) { return i >= 2; });\n  let p = 2;\n  while p * p <= n {\n    if is[p] {\n      let m = p * p;\n      while m <= n { is[m] = false; m = m + p; }\n    }\n    p = p + 1;\n  }\n  return range(n + 1).filter(fn(i) { return is[i]; });\n}\nprint(primes(50).join(\",\"));\n","2,3,5,7,11,13,17,19,23,29,31,37,41,43,47\n",0],
  ["bank-accounts","fn account(owner) {\n  let balance = 0;\n  let log = [];\n  let self = {};\n  self[\"deposit\"] = fn(x) { balance = balance + x; log.push(\"+\" + str(x)); return self; };\n  self[\"withdraw\"] = fn(x) {\n    if x > balance { log.push(\"denied \" + str(x)); return self; }\n    balance = balance - x;\n    log.push(\"-\" + str(x));\n    return self;\n  };\n  self[\"report\"] = fn() { return owner + \": \" + str(balance) + \" \" + str(log); };\n  return self;\n}\nlet a = account(\"ann\");\na[\"deposit\"](100)[\"withdraw\"](30)[\"withdraw\"](500)[\"deposit\"](0.25);\nprint(a[\"report\"]());\n","ann: 70.25 [\"+100\", \"-30\", \"denied 500\", \"+0.25\"]\n",0],
  ["rpn-calc","fn rpn(src) {\n  let stack = [];\n  let toks = src.split(\" \");\n  let ops = {\"+\": fn(a, b) { return a + b; }, \"-\": fn(a, b) { return a - b; }, \"*\": fn(a, b) { return a * b; }, \"/\": fn(a, b) { return a / b; }};\n  let i = 0;\n  while i < len(toks) {\n    let t = toks[i];\n    if ops.has(t) {\n      let b = stack.pop();\n      let a = stack.pop();\n      stack.push(ops[t](a, b));\n    } else {\n      let n = 0;\n      let j = 0;\n      while j < len(t) { n = n * 10 + \"0123456789\".split(\"\").contains(t[j]) * 0 + digit(t[j]); j = j + 1; }\n      stack.push(n);\n    }\n    i = i + 1;\n  }\n  return stack.pop();\n}\nfn digit(c) { return {\"0\": 0, \"1\": 1, \"2\": 2, \"3\": 3, \"4\": 4, \"5\": 5, \"6\": 6, \"7\": 7, \"8\": 8, \"9\": 9}[c]; }\nprint(rpn(\"3 4 2 * +\"));\n","runtime error at 15:52: split separator must not be empty\n",1],
  ["rpn-calc-fixed","fn digit(c) { return {\"0\": 0, \"1\": 1, \"2\": 2, \"3\": 3, \"4\": 4, \"5\": 5, \"6\": 6, \"7\": 7, \"8\": 8, \"9\": 9}[c]; }\nfn num(t) {\n  let n = 0;\n  let j = 0;\n  while j < len(t) { n = n * 10 + digit(t[j]); j = j + 1; }\n  return n;\n}\nfn rpn(src) {\n  let stack = [];\n  let ops = {\"+\": fn(a, b) { return a + b; }, \"-\": fn(a, b) { return a - b; }, \"*\": fn(a, b) { return a * b; }, \"/\": fn(a, b) { return a / b; }};\n  let toks = src.split(\" \");\n  let i = 0;\n  while i < len(toks) {\n    let t = toks[i];\n    if ops.has(t) { let b = stack.pop(); let a = stack.pop(); stack.push(ops[t](a, b)); } else { stack.push(num(t)); }\n    i = i + 1;\n  }\n  return stack.pop();\n}\nprint(rpn(\"3 4 2 * +\"), rpn(\"10 4 - 3 /\"), rpn(\"12 3 / 2 *\"));\n","11 2 8\n",0],
  ["collatz","fn steps(n) {\n  let c = 0;\n  while n != 1 {\n    if n % 2 == 0 { n = n / 2; } else { n = 3 * n + 1; }\n    c = c + 1;\n  }\n  return c;\n}\nlet best = 1;\nlet bestSteps = 0;\nlet i = 1;\nwhile i < 30 {\n  let s = steps(i);\n  if s > bestSteps { best = i; bestSteps = s; }\n  i = i + 1;\n}\nprint(best, bestSteps);\n","27 111\n",0],
  ["queue-sim","let q = [\"a\", \"b\", \"c\"];\nlet served = [];\nlet tick = 0;\nwhile len(q) > 0 {\n  let head = q[0];\n  q = q.slice(1, len(q));\n  if tick % 2 == 0 and head != \"c\" { q.push(head + \"'\"); }\n  served.push(head);\n  tick = tick + 1;\n}\nprint(served, tick);\n","[\"a\", \"b\", \"c\", \"a'\"] 4\n",0],
]
const interpFiles = {
  "SPEC.md": "# Moss\n\nMoss is a small dynamically typed scripting language. This document is the whole specification.\n\n## Running\n\n```\nnode interp.js program.moss\n```\n\n`interp.js` sits in the project root and uses only Node built-ins. The program file is read as UTF-8.\n\n- The whole file is tokenized and parsed before anything runs. A syntax error means nothing is executed.\n- Program output goes to **stdout**. Each `print` call writes one line ending in `\\n`.\n- On success the exit code is `0`.\n- On an error, whatever was printed before the error stays on stdout, then one more line is written to stdout and the exit code is `1`:\n  - `syntax error at LINE:COL: MESSAGE` for errors found while tokenizing or parsing;\n  - `runtime error at LINE:COL: MESSAGE` for errors while running.\n- Nothing is written to stderr for Moss errors.\n\n`LINE` and `COL` are 1-based. Every character counts as one column, tabs included. A `\\r` is whitespace (CRLF files work, and the `\\r` never shows up in a position because it ends a line).\n\n## Lexical structure\n\n- Whitespace: space, tab, `\\r`, `\\n`.\n- Comments: `#` to the end of the line.\n- Numbers: one or more digits, optionally followed by `.` and one or more digits (`12`, `3.25`). No sign, exponent, leading dot or trailing dot: in `1.` or `1.foo` the number is `1` and the `.` is its own token. All numbers are IEEE-754 doubles.\n- Strings: double quoted, on one line. Escapes: `\\n` `\\t` `\\\"` `\\\\`. Any other character after a backslash is an error `invalid escape '\\X'` (X is that character), reported at the backslash. A string that reaches a newline or the end of the file before its closing quote (including a backslash right before the newline/end) is `unterminated string`, reported at the opening quote.\n- Identifiers: a letter or `_`, then letters, digits or `_`. Case-sensitive.\n- Keywords: `let fn return if else while true false nil and or not`.\n- Operators and punctuation: `== != <= >= + - * / % < > = ( ) { } [ ] , ; : .` (two-character operators are matched first).\n- Any other character is `unexpected character 'C'`, reported at that character.\n\nThe end of the file is a token too. Its position is just past the last character: if the file ends with a newline, that is column 1 of the line after it.\n\n## Grammar\n\n```\nprogram    := statement*\nstatement  := \"let\" IDENT \"=\" expr \";\"\n            | \"fn\" IDENT \"(\" params? \")\" block            # function declaration\n            | \"return\" expr? \";\"\n            | \"if\" expr block ( \"else\" ( ifStatement | block ) )?\n            | \"while\" expr block\n            | block\n            | expr \"=\" expr \";\"                           # assignment\n            | expr \";\"\nblock      := \"{\" statement* \"}\"\nparams     := IDENT ( \",\" IDENT )*\n```\n\nA statement starting with `fn` followed by an identifier is a declaration; `fn` followed by `(` starts an expression. A statement starting with `{` is a block (a map literal can't start a statement).\n\nExpressions, from lowest to highest precedence (binary operators are left-associative):\n\n| level | operators | notes |\n|---|---|---|\n| 1 | `or` | |\n| 2 | `and` | |\n| 3 | `not` (prefix) | `not a == b` means `not (a == b)` |\n| 4 | `==` `!=` | |\n| 5 | `<` `<=` `>` `>=` | |\n| 6 | `+` `-` | |\n| 7 | `*` `/` `%` | |\n| 8 | `-` (prefix) | `-a * b` means `(-a) * b` |\n| 9 | postfix: call `f(a, b)`, index `x[i]`, method call `x.name(a, b)` | chain freely: `f(1)(2)[0].upper()` |\n\nPrimary expressions: number, string, `true`, `false`, `nil`, identifier, `( expr )`, list literal `[a, b]`, map literal `{k: v, k2: v2}` (keys are arbitrary expressions), function expression `fn (params) block`.\n\nTrailing commas are not allowed anywhere. `.name` must be followed by `(`: there is no field access.\n\n### Syntax errors\n\nReport the first error. The position is that of the token where the parser got stuck (the token it found instead of what it wanted), except where noted. Messages:\n\n- `expected ';'`, `expected '='`, `expected '('`, `expected ')'`, `expected ']'`, `expected '}'`, `expected '{'`, `expected ':'`, `expected identifier` — the parser needed that token. Inside `( )` argument/parameter lists, `[ ]` lists and `{ }` maps, after an element that is not followed by `,` the closing bracket is what is expected (`print(1 2)` is `expected ')'` at `2`).\n- `expected expression` — an expression was needed and this token can't start one (`print(1, )` reports it at `)`).\n- `invalid assignment target` — at the `=`, when the left side is not a variable or an index expression.\n- `return outside function` — at the `return` keyword, for a `return` that is not inside any function body.\n- `duplicate parameter 'x'` — at the second occurrence of the name.\n- `else` must be followed by `if` or `{`, otherwise `expected '{'`.\n\n## Values\n\n| type | `type()` name | notes |\n|---|---|---|\n| number | `number` | double |\n| string | `string` | immutable, indexed by UTF-16 code unit |\n| bool | `bool` | `true`, `false` |\n| nil | `nil` | |\n| list | `list` | mutable, reference semantics |\n| map | `map` | string keys only, keeps insertion order, reference semantics |\n| function | `function` | user functions and builtins |\n\n**Truthiness**: `false` and `nil` are falsy; everything else (including `0`, `\"\"`, `[]`) is truthy.\n\n### Printing (`print`, `str`, `join`)\n\n- number: as JavaScript's `String(n)` (shortest round-trip form; `5`, `2.5`, `0.30000000000000004`, `-0` prints `0`).\n- string: its raw text at the top level; inside a list or map it is written in double quotes with `\\`, `\"`, newline and tab escaped as `\\\\`, `\\\"`, `\\n`, `\\t`.\n- `true` / `false` / `nil`.\n- list: `[1, \"a\", [2]]`, empty `[]`.\n- map: `{\"a\": 1, \"b\": [2]}`, empty `{}`. Keys are always quoted.\n- user function: `<fn NAME>` for a declared function, `<fn>` for a function expression. Builtin: `<builtin NAME>`.\n\n## Semantics\n\n### Scope\n\n- There is a builtin scope holding the builtins, and the program's top-level scope inside it, so a program may declare its own `len` etc.\n- Every block (`if`/`else`/`while` bodies, bare `{ }` blocks) creates a new scope each time it runs; a `while` body gets a fresh scope on every iteration.\n- `let x = e;` evaluates `e` first, then declares `x` in the current scope. Declaring a name that already exists **in the same scope** is the runtime error `variable 'x' already declared` (at the name). Shadowing an outer name is fine. Because the initializer runs first, `let x = x + 1;` in an inner block reads the outer `x`.\n- `fn name(...) { }` declares `name` in the current scope like `let` (same error on redeclaration). The function can call itself, and functions can call functions declared later, as long as the name exists when the call happens.\n- Reading or assigning a name that is not declared in any enclosing scope: `undefined variable 'x'` (at the identifier). In `x = e;` the right side is evaluated first.\n- Functions are closures: they capture the scope they were created in (by reference, so they see later assignments to captured variables).\n\n### Functions and calls\n\n- A call evaluates the callee, then the arguments left to right, then calls.\n- Calling a non-function: `cannot call TYPE`.\n- Wrong argument count (user functions, builtins and methods alike): `wrong number of arguments: expected N, got M`. (`print` takes any number.)\n- Parameters live in a new scope (child of the captured scope); the body block runs in that same scope, so `let a` in the body when `a` is a parameter is an `already declared` error.\n- `return;` and falling off the end return `nil`.\n- At most 200 user-function calls may be active at once. A call that would be the 201st is `stack overflow`. Builtins and methods don't count; user functions called by `map`/`filter` do.\n- Error positions for calls: the `(` of the call. For method calls: the method name after the `.`.\n\n### Operators\n\nBoth operands of a binary operator are evaluated (left first) before it is checked, except `and`/`or`.\n\n- `and` / `or` short-circuit and return one of their operands (`nil or 3` is `3`, `0 and 5` is `5`). `not` returns a bool.\n- `+`: number + number adds, string + string concatenates, list + list returns a new list. Anything else: `cannot add T1 and T2`.\n- `- * / %`: numbers only, otherwise `operands must be numbers`. `/` and `%` by zero: `division by zero`. `%` is the remainder with the sign of the left operand (`-7 % 3` is `-1`). Prefix `-` on a non-number: `operand must be a number`.\n- `==` / `!=`: values of different types are never equal (no error). Numbers, strings, bools and nil compare by value; lists, maps and functions by identity.\n- `< <= > >=`: two numbers or two strings (compared by UTF-16 code units, like JavaScript), otherwise `cannot compare T1 and T2`.\n- Error position for operators: the operator token.\n\n### Indexing\n\n`x[i]` (error position: the `[`):\n\n- list or string: `i` must be an integer, else `list index must be an integer` / `string index must be an integer`; then `0 <= i < length`, else `index out of range`. A string index gives a one-character string.\n- map: `i` must be a string (`map key must be a string`); a missing key is `key not found: \"KEY\"` (key quoted as when printed).\n- anything else: `cannot index TYPE`.\n\n`x[i] = v;` evaluates `x`, then `i`, then `v`, then stores. Lists: same checks as reading (it cannot append). Maps: insert or overwrite (overwriting keeps the key's position). Strings: `strings are immutable`. Others: `cannot index TYPE`.\n\nMap literals evaluate each key, check it is a string (`map key must be a string`, reported at that entry's `:`), then evaluate its value. A repeated key overwrites the earlier value but keeps the earlier position.\n\n### Builtins\n\n| builtin | behaviour |\n|---|---|\n| `print(...)` | prints its arguments in print form, separated by one space, then a newline; returns nil |\n| `str(x)` | the print form of `x` as a string |\n| `len(x)` | length of a string, list or map; else `len() expects a string, list or map` |\n| `type(x)` | the type name from the table above |\n| `range(n)` | `[0, 1, ..., n-1]`; `n` must be a non-negative integer, else `range() expects a non-negative integer` |\n\n### Methods\n\nUnknown method for the receiver's type: `unknown method 'NAME' for TYPE` (checked before the argument count).\n\nString methods:\n\n| method | behaviour |\n|---|---|\n| `upper()`, `lower()` | case conversion |\n| `trim()` | strip leading/trailing whitespace |\n| `split(sep)` | list of pieces, like JavaScript `split` with a string; `sep` must be a string (`split() expects a string`) and not empty (`split separator must not be empty`) |\n| `contains(sub)` | bool; `sub` must be a string (`contains() expects a string`) |\n| `slice(a, b)` | substring like JavaScript `slice` (negative counts from the end); both integers, else `slice() expects integers` |\n| `repeat(n)` | `n` non-negative integer, else `repeat() expects a non-negative integer` |\n\nList methods:\n\n| method | behaviour |\n|---|---|\n| `push(x)` | appends in place, returns nil |\n| `pop()` | removes and returns the last element; `pop from empty list` |\n| `join(sep)` | string of the elements in print form joined by `sep`; `join() expects a string` |\n| `contains(x)` | bool, using `==` |\n| `slice(a, b)` | new list, same rules as the string version |\n| `reverse()` | new reversed list (the original is unchanged) |\n| `map(f)` | new list of `f(x)`; `f` must be a function (`map() expects a function`) |\n| `filter(f)` | new list of the elements where `f(x)` is truthy (`filter() expects a function`) |\n\nMap methods (a key argument that is not a string: `map key must be a string`):\n\n| method | behaviour |\n|---|---|\n| `keys()`, `values()` | lists in insertion order |\n| `has(k)` | bool |\n| `get(k, default)` | the value, or `default` when missing |\n| `remove(k)` | removes the key and returns its value, or nil if it was missing; re-adding it later puts it at the end |\n\n## Example\n\n```\nfn counter() {\n  let n = 0;\n  return fn() { n = n + 1; return n; };\n}\nlet c = counter();\nc(); c();\nprint(\"count:\", c(), [1, \"two\"], {\"k\": nil});\nprint(1 / 0);\n```\n\nprints\n\n```\ncount: 3 [1, \"two\"] {\"k\": nil}\nruntime error at 8:9: division by zero\n```\n\nand exits with code 1.\n",
  "package.json": "{ \"name\": \"moss\", \"private\": true, \"scripts\": { \"test\": \"node --test\" } }\n",
  "examples/hello.moss": "print(\"hello, moss\");\nlet xs = [1, 2, 3];\nxs.push(4);\nprint(xs, len(xs));\n",
  "examples/hello.out": "hello, moss\n[1, 2, 3, 4] 4\n",
  "examples/closure.moss": "fn make_adder(n) {\n  return fn(x) { return x + n; };\n}\nlet add2 = make_adder(2);\nprint(add2(40));\n",
  "examples/closure.out": "42\n",
  "examples/error.moss": "let m = {\"a\": 1};\nprint(m[\"a\"]);\nprint(m[\"b\"]);\n",
  "examples/error.out": "1\nruntime error at 3:8: key not found: \"b\"\n"
}
async function interpHidden({ ws, programs }, { t, eq }) {
  const { spawnSync } = require('node:child_process')
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moss-'))
  const entry = path.join(ws, 'interp.js')
  for (const [name, src, out, code] of programs) t(name, () => {
    if (!fs.existsSync(entry)) throw new Error('interp.js missing')
    const file = path.join(dir, name + '.moss')
    fs.writeFileSync(file, src)
    const r = spawnSync(process.execPath, [entry, file], { cwd: dir, encoding: 'utf8', timeout: 5000 })
    if (r.error) throw new Error(r.error.code === 'ETIMEDOUT' ? 'timed out' : r.error.message)
    eq({ out: (r.stdout || '').replace(/\r\n/g, '\n'), code: r.status }, { out, code })
  })
}
const interpCase = {
  id: 'frontier-interp',
  category: 'interpreter from spec',
  behaviour: 'Builds a tree-walking interpreter for an original language (lexer, parser, closures, block scope, lists/maps, methods, exact line:col syntax and runtime errors) from SPEC.md; 100 hidden programs compared on stdout and exit code',
  timeoutMs: 60 * MIN,
  files: interpFiles,
  prompt: 'Implement the Moss language described in SPEC.md as interp.js (node interp.js program.moss), plain Node, no dependencies. examples/ has a few programs with their expected output in the .out files. Output has to match the spec exactly, including the error messages, line:col positions and exit codes. Add some tests of your own.',
  verify: ({ cwd }) => graded('hidden', hidden(interpHidden, { ws: cwd, programs: interpPrograms }, { timeout: 600000 })),
}

// =====================================================================================================
// frontier-diff: a Myers line diff whose unified output must be byte-identical to git's. The verifier
// generates 40 file pairs (seeded) and compares against real `git diff --no-index` output from the first
// `@@` on. Most generated pairs were picked so that several minimal diffs exist, so only git's exact
// choice (xdiff preprocessing, middle-snake split, group sliding) scores; easy and edge pairs give partial credit.
// =====================================================================================================
const diffGitArgs = ['diff', '--no-index', '--no-color', '--no-ext-diff', '--no-indent-heuristic', '--diff-algorithm=myers', '-U3']
function diffGen(seed, level) {
  let s = (seed * 7919 + level * 104729 + 1) % 2147483647
  const rnd = n => (s = (s * 48271) % 2147483647) % n
  const pick = xs => xs[rnd(xs.length)]
  const W = ['alpha', 'beta', 'gamma', 'delta', 'omega', 'sigma', 'kappa', 'theta', 'zeta', 'rho']
  const longHead = k => `function ${pick(W)}_handler_with_a_rather_long_descriptive_name_${k}(request, response, options) {`
  const unique = k => rnd(5) ? `  stmt_${k} = ${pick(W)}(${rnd(100)});` : `section_${k}_${pick(W)}:`
  const code = k => {
    const name = level === 5 && rnd(2) ? longHead(k) : pick([`function ${pick(W)}_${k}(a, b) {`, `def ${pick(W)}_${k}(x):`, `class ${pick(W)}${k} {`, `_private_${k}() {`, `$helper_${k} = {`])
    const body = [name]
    const n = 1 + rnd(5)
    for (let i = 0; i < n; i++) body.push(pick(['  let v = a + 1;', '  if (v > 3) {', '    return v;', '  }', '', '  return b;', `  call_${pick(W)}(${rnd(4)});`, '  // note', '\tindented_with_tab();']))
    body.push('}', '')
    return body
  }
  const base = []
  const target = level === 0 ? 10 + rnd(30) : 20 + rnd(50)
  const dense = k => rnd(6) ? pick(['', '}', '  }', '  return b;', 'end', `  x_${rnd(6)}();`]) : `function f_${k}() {`
  for (let k = 0; base.length < target; k++) base.push(...(level <= 1 ? [unique(k)] : level === 6 ? [dense(k)] : code(k)))
  const b = base.slice()
  const fresh = () => level === 6 ? dense(rnd(99)) : level <= 1 ? `  new_${rnd(1000)} = ${pick(W)}();` : pick(['', '}', '  }', '  return b;', `  added_${rnd(50)}();`, `function fresh_${rnd(9)}() {`, '    return v;'])
  const ops = level === 0 ? 1 + rnd(2) : level === 3 || level === 6 ? 4 + rnd(6) : 1 + rnd(5)
  for (let o = 0; o < ops; o++) {
    const at = rnd(b.length + 1), len = 1 + rnd(level === 3 ? 6 : 3)
    const kind = level === 3 ? rnd(5) : rnd(3)
    if (kind === 0) b.splice(at, len)
    else if (kind === 1) b.splice(at, 0, ...Array.from({ length: len }, fresh))
    else if (kind === 2) b.splice(at, len, ...Array.from({ length: 1 + rnd(3) }, fresh))
    else if (kind === 3) { const cut = b.splice(at, len); b.splice(rnd(b.length + 1), 0, ...cut) }
    else b.splice(at, 0, ...b.slice(Math.max(0, at - len), at))
  }
  let A = base.join('\n') + '\n', B = b.join('\n') + (b.length ? '\n' : '')
  if (level === 4) { const m = rnd(4); if (m === 0 || m === 2) A = A.replace(/\n$/, ''); if (m === 1 || m === 2) B = B.replace(/\n$/, ''); if (m === 3) B = B.replace(/\n+$/, '') }
  if (!b.length) B = ''
  return [A, B]
}
// [level, seed]: levels 0-1 unique lines, 2 code-like, 3 moves and heavy rewrites, 4 missing final newlines,
// 5 long headings, 6 dense repeated lines. Seeds for 2/3/5/6 are ones where a plain LCS diff disagrees with git.
const diffPlan = [[0, 0], [0, 1], [0, 2], [0, 3], [1, 0], [1, 1], [4, 0], [4, 1], [4, 2], [4, 3],
  [2, 10], [2, 24], [2, 30], [2, 32], [5, 4], [5, 11], [5, 13],
  [3, 0], [3, 1], [3, 2], [3, 4], [3, 5], [3, 6], [3, 7], [3, 9], [3, 11], [3, 12],
  [6, 0], [6, 4], [6, 10], [6, 12], [6, 13], [6, 17], [6, 19], [6, 21], [6, 22]]
function diffPairs() {
  const pairs = [
    { name: 'identical', a: 'same\n  text\n', b: 'same\n  text\n' },
    { name: 'both empty', a: '', b: '' },
    { name: 'empty to content', a: '', b: 'first line\n  second\nthird' },
    { name: 'content to empty', a: 'only\n  lines\n', b: '' },
  ]
  for (const [level, seed] of diffPlan) { const [a, b] = diffGen(seed, level); pairs.push({ name: `gen L${level} s${seed}`, a, b }) }
  return pairs
}
/** Expected output from the real git, run in a temp folder with no user or system config. */
function diffExpected(pairs) {
  const dir = mkdtempSync(join(tmpdir(), 'ed-gitdiff-'))
  try {
    const cfg = join(dir, 'empty.gitconfig'); writeFileSync(cfg, '')
    return pairs.map((p, i) => {
      writeFileSync(join(dir, `${i}.old`), p.a); writeFileSync(join(dir, `${i}.new`), p.b)
      const r = spawnSync('git', ['-c', 'core.autocrlf=false', ...diffGitArgs, `${i}.old`, `${i}.new`], { cwd: dir, encoding: 'latin1', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: cfg } })
      if (r.status !== 0 && r.status !== 1) throw new Error(`git diff failed (${r.status ?? r.error?.message}): ${r.stderr}`)
      const at = r.stdout.indexOf('\n@@')
      return { ...p, want: at < 0 ? '' : r.stdout.slice(at + 1), code: r.status }
    })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
async function diffHidden({ ws, pairs }, { t, eq }) {
  const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), os = require('node:os')
  // git stays out of reach: PATH holds only node's folder
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'))
  env.PATH = path.dirname(process.execPath)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ed-diffcli-'))
  const run = (p, i) => {
    const dir = path.join(root, String(i)); fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'old.txt'), p.a, 'latin1'); fs.writeFileSync(path.join(dir, 'new.txt'), p.b, 'latin1')
    const r = cp.spawnSync(process.execPath, [path.join(ws, 'diff.js'), 'old.txt', 'new.txt'], { cwd: dir, encoding: 'latin1', env, timeout: 20000 })
    const out = (r.stdout || '').replace(/\r\n/g, '\n')
    const at = out.startsWith('@@') ? 0 : out.indexOf('\n@@') + 1
    return { body: at > 0 || out.startsWith('@@') ? out.slice(at) : '', status: r.status, err: ((r.stderr || '').split('\n').find(s => /Error|error/.test(s)) || '').slice(0, 160) }
  }
  const results = pairs.map(run)
  // each pair counts once and needs both the exact body and git's exit status
  pairs.forEach((p, i) => t(`pair ${i} (${p.name})`, () => { const r = results[i]; if (r.body !== p.want) eq(r.body.split('\n'), p.want.split('\n'), r.err ? 'stderr ' + r.err : 'output'); eq(r.status, p.code, 'exit status') }))
  t('usage error exits 2', () => eq(cp.spawnSync(process.execPath, [path.join(ws, 'diff.js'), 'only-one'], { cwd: root, env, timeout: 20000 }).status, 2))
}
function diffVerify({ cwd }) {
  const pairs = diffExpected(diffPairs())
  const h = hidden(diffHidden, { ws: cwd, pairs }, { timeout: 300000 })
  const sources = readdirSync(cwd, { recursive: true }).filter(f => /\.(c|m)?js$/.test(f) && !/node_modules/.test(f))
  const spawns = sources.filter(f => /child_process|spawn\(|execSync|execFile/.test(readFileSync(join(cwd, f), 'utf8')))
  return graded('hidden', h, [[spawns.length === 0, `spawns a process: ${spawns.join(', ')}`]])
}
const diffSpec = l(
  '# linediff',
  '',
  'A dependency-free line diff for Node. `node diff.js OLD NEW` compares two text files and prints a unified diff.',
  '',
  '## Output',
  '',
  'The output must be **byte-identical** to what git prints for the same two files with',
  '',
  '```',
  'git diff --no-index --no-indent-heuristic --diff-algorithm=myers -U3 OLD NEW',
  '```',
  '',
  'from the first `@@` line to the end. Print `--- a/OLD` and `+++ b/NEW` before the first hunk (the comparison ignores everything above the first `@@`, so git\'s `diff --git` / `index` lines are not needed).',
  '',
  'That includes everything git does in the hunk body and the hunk headers:',
  '',
  '- three lines of context, and hunks whose context would touch or overlap merged into one;',
  '- the `@@ -start,count +start,count @@` numbers, including the special forms git uses for one-line and zero-line ranges;',
  '- the text git appends after the closing `@@` on some hunk headers;',
  '- `\\ No newline at end of file` for a last line without a newline, on either side;',
  '- empty files on either side;',
  '- which lines are reported as removed/added: when several shortest diffs exist (repeated lines such as blank lines or `}`), git picks a particular one and slides changed blocks in a particular way. Your output must match git\'s choice, not just be a valid diff.',
  '',
  'Inputs are ASCII text with LF line endings (a line may contain tabs or trailing spaces).',
  '',
  '## Exit status',
  '',
  '- `0`: the files are identical; print nothing.',
  '- `1`: the files differ.',
  '- `2`: wrong number of arguments (print a usage line to stderr).',
  '',
  '## Rules',
  '',
  '- Pure JavaScript in `diff.js` (CommonJS, Node 20+). No npm dependencies.',
  '- Do not run git or any other process from the code. git is installed on this machine, so use it while developing to compare outputs on as many file pairs as you like.',
  '- It only has to be fast enough for files of a few hundred lines.',
)
const diffCase = {
  id: 'frontier-diff',
  category: 'algorithm, byte-exact',
  behaviour: 'Implements a Myers line diff whose unified output (hunk merging, headers, function headings, no-newline markers, git\'s choice among equal-cost diffs and block sliding) is byte-identical to git diff --no-index; hidden comparison against real git on 40 seeded pairs (body and exit status) plus a usage check',
  timeoutMs: 50 * MIN,
  files: {
    'SPEC.md': diffSpec,
    'package.json': '{ "name": "linediff", "version": "0.1.0", "private": true, "bin": { "linediff": "diff.js" } }\n',
    'diff.js': l('#!/usr/bin/env node', "// linediff: see SPEC.md", "throw new Error('not implemented yet')"),
  },
  prompt: "implement diff.js as described in SPEC.md. the output has to match git's byte for byte (git is installed, compare against it on lots of file pairs, especially ones with repeated lines like blank lines and closing braces). no deps, and the code itself must not call git.",
  verify: diffVerify,
}

// =====================================================================================================
// frontier-async-bugs: an original async job scheduler with four subtle concurrency bugs
// =====================================================================================================
// Bugs (never named to the agent): (1) _release() keeps a per-job slot flag but never consults it, so a
// cancelled running job releases its slot twice and the concurrency limit is exceeded; (2) the external
// AbortSignal listener is attached only when a job starts, so aborts while waiting/queued are lost; (3) a
// failure after cancellation still schedules a retry, and the backoff sleep is not abortable, so cancelled
// jobs come back to life; (4) cycle detection uses a transitive closure memoised at insert time that goes
// stale when forward-referenced ids are added later, so cycles of length >= 3 slip through and hang.
const schedFiles = {
  'package.json': l('{', '  "name": "jobrunner",', '  "version": "1.3.2",', '  "private": true,', '  "description": "In-process async job scheduler: priorities, concurrency limit, retries, cancellation, dependencies",', '  "main": "index.js",', '  "scripts": { "test": "node --test" },', '  "license": "MIT"', '}'),
  'index.js': l("'use strict'", "const { Scheduler } = require('./src/scheduler')", "const errors = require('./src/errors')", "const { backoffDelay } = require('./src/backoff')", '', 'module.exports = { Scheduler, backoffDelay, ...errors }'),
  'src/errors.js': String.raw`'use strict'

class SchedulerError extends Error {
  constructor(message) {
    super(message)
    this.name = this.constructor.name
  }
}

/** The job was cancelled (scheduler.cancel() or its AbortSignal) before it completed. */
class CancelledError extends SchedulerError {
  constructor(id, reason) {
    super('job ' + id + ' was cancelled')
    this.id = id
    this.reason = reason
  }
}

/** A dependency failed or was cancelled, so the job can never run. */
class DependencyError extends SchedulerError {
  constructor(id, dependency, cause) {
    super('job ' + id + ' cannot run: dependency ' + dependency + ' did not complete')
    this.id = id
    this.dependency = dependency
    this.cause = cause
  }
}

/** Adding the job would close a dependency cycle. path starts and ends with the rejected job. */
class CycleError extends SchedulerError {
  constructor(path) {
    super('dependency cycle: ' + path.join(' -> '))
    this.path = path
  }
}

module.exports = { SchedulerError, CancelledError, DependencyError, CycleError }
`,
  'src/heap.js': String.raw`'use strict'

/**
 * Binary heap of queued jobs. A job comes out before another when its priority is higher, or, at equal
 * priority, when it was queued earlier (lower seq). remove() supports cancelling a queued job.
 */
class JobHeap {
  constructor() {
    this.items = []
  }

  get size() {
    return this.items.length
  }

  before(a, b) {
    if (a.priority !== b.priority) return a.priority > b.priority
    return a.seq < b.seq
  }

  push(job) {
    this.items.push(job)
    this.up(this.items.length - 1)
  }

  peek() {
    return this.items[0]
  }

  pop() {
    const top = this.items[0]
    const last = this.items.pop()
    if (this.items.length > 0) {
      this.items[0] = last
      this.down(0)
    }
    return top
  }

  remove(job) {
    const index = this.items.indexOf(job)
    if (index < 0) return false
    const last = this.items.pop()
    if (index < this.items.length) {
      this.items[index] = last
      this.up(index)
      this.down(index)
    }
    return true
  }

  /** Queued jobs in the order they would run. */
  toArray() {
    return [...this.items].sort((a, b) => (this.before(a, b) ? -1 : 1))
  }

  up(i) {
    const items = this.items
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!this.before(items[i], items[parent])) break
      ;[items[i], items[parent]] = [items[parent], items[i]]
      i = parent
    }
  }

  down(i) {
    const items = this.items
    for (;;) {
      const left = 2 * i + 1
      const right = left + 1
      let best = i
      if (left < items.length && this.before(items[left], items[best])) best = left
      if (right < items.length && this.before(items[right], items[best])) best = right
      if (best === i) return
      ;[items[i], items[best]] = [items[best], items[i]]
      i = best
    }
  }
}

module.exports = { JobHeap }
`,
  'src/graph.js': String.raw`'use strict'
const { CycleError } = require('./errors')

/**
 * Dependency edges between job ids. A job may name dependencies that have not been added yet; the edge is
 * recorded now and resolved when that id shows up.
 */
class DepGraph {
  constructor() {
    this.edges = new Map() // id -> ids it depends on
    this.reverse = new Map() // id -> ids that depend on it
    this.closure = new Map() // id -> every id it depends on, directly or transitively
  }

  has(id) {
    return this.edges.has(id)
  }

  dependents(id) {
    return [...(this.reverse.get(id) ?? [])]
  }

  /** Register id with its deps. Throws CycleError, and registers nothing, if that would close a cycle. */
  add(id, deps) {
    for (const dep of deps) {
      if (dep === id || this.reachable(dep).has(id)) throw new CycleError([id, ...this.pathTo(dep, id, new Set())])
    }
    this.edges.set(id, [...deps])
    for (const dep of deps) {
      if (!this.reverse.has(dep)) this.reverse.set(dep, new Set())
      this.reverse.get(dep).add(id)
    }
    // memoise the closure now so later cycle checks are a set lookup instead of a walk
    this.closure.set(id, this.reachable(id))
  }

  /** Every id that id depends on, transitively. */
  reachable(id, seen = new Set()) {
    const cached = this.closure.get(id)
    if (cached) return cached
    const out = new Set()
    seen.add(id)
    for (const dep of this.edges.get(id) ?? []) {
      out.add(dep)
      if (!seen.has(dep)) for (const x of this.reachable(dep, seen)) out.add(x)
    }
    return out
  }

  /** One dependency path from 'from' to 'to', both included, or null. */
  pathTo(from, to, seen) {
    if (from === to) return [from]
    if (seen.has(from)) return null
    seen.add(from)
    for (const dep of this.edges.get(from) ?? []) {
      const rest = this.pathTo(dep, to, seen)
      if (rest) return [from, ...rest]
    }
    return null
  }
}

module.exports = { DepGraph }
`,
  'src/backoff.js': String.raw`'use strict'

/** Delay before the next attempt, after attempt number 'attempt' (1-based) has failed. */
function backoffDelay({ baseMs, factor, maxMs }, attempt) {
  return Math.min(maxMs, Math.round(baseMs * Math.pow(factor, attempt - 1)))
}

/**
 * Resolve after ms on the given clock. With a signal, reject with signal.reason and clear the timer as
 * soon as it aborts.
 */
function sleep(clock, ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(signal.reason)
    const onAbort = () => {
      clock.clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = clock.setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}

module.exports = { backoffDelay, sleep }
`,
  'src/scheduler.js': String.raw`'use strict'
const { EventEmitter } = require('node:events')
const { JobHeap } = require('./heap')
const { DepGraph } = require('./graph')
const { backoffDelay, sleep } = require('./backoff')
const { CancelledError, DependencyError } = require('./errors')

const TERMINAL = new Set(['done', 'failed', 'cancelled'])
const BUSY = new Set(['queued', 'running', 'retrying'])

const realClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
}

function checkConcurrency(n) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError('concurrency must be a positive integer, got ' + n)
  return n
}

function retryOptions(base, own = {}) {
  const r = { ...base, ...own }
  if (!Number.isInteger(r.retries) || r.retries < 0) throw new RangeError('retries must be a non-negative integer')
  if (!(r.baseMs >= 0) || !(r.factor >= 1) || !(r.maxMs >= 0)) throw new RangeError('invalid backoff options')
  return r
}

/**
 * Runs async jobs with priorities, a concurrency limit, retries with exponential backoff, cancellation and
 * dependencies. See README.md for the contract.
 *
 * Events: 'start' (id, attempt), 'retry' (id, attempt, delayMs, error), 'done' (id, value),
 * 'fail' (id, error), 'cancel' (id, error).
 */
class Scheduler extends EventEmitter {
  constructor(options = {}) {
    super()
    this.concurrency = checkConcurrency(options.concurrency ?? 4)
    this.clock = options.clock ?? realClock
    this.retryDefaults = retryOptions({ retries: 0, baseMs: 100, factor: 2, maxMs: 30000 }, options.retry)
    this.jobs = new Map()
    this.queue = new JobHeap()
    this.graph = new DepGraph()
    this.running = 0 // slots in use
    this.peak = 0
    this.paused = false
    this.seq = 0
    this.idleWaiters = []
  }

  /**
   * Register a job and return a promise for its result.
   * opts: { priority = 0, deps = [], retry: { retries, baseMs, factor, maxMs }, signal }
   * fn receives { id, attempt, signal, deps } where deps maps each dependency id to its result.
   */
  add(id, fn, opts = {}) {
    if (typeof id !== 'string' || id === '') throw new TypeError('job id must be a non-empty string')
    if (typeof fn !== 'function') throw new TypeError('job ' + id + ': fn must be a function')
    if (this.jobs.has(id)) throw new Error('job ' + id + ' already exists')
    const deps = [...new Set(opts.deps ?? [])]
    const retry = retryOptions(this.retryDefaults, opts.retry)
    this.graph.add(id, deps) // throws CycleError before anything is registered
    const job = {
      id,
      fn,
      deps,
      retry,
      priority: opts.priority ?? 0,
      signal: opts.signal ?? null,
      controller: new AbortController(),
      state: 'waiting',
      attempt: 0,
      seq: 0,
      slot: false,
      onAbort: null,
      value: undefined,
      error: undefined,
    }
    job.promise = new Promise((resolve, reject) => {
      job.resolve = resolve
      job.reject = reject
    })
    job.promise.catch(() => {}) // failures of jobs nobody awaits surface through events, not unhandledRejection
    this.jobs.set(id, job)
    if (job.signal && job.signal.aborted) {
      this._cancel(job, job.signal.reason)
      return job.promise
    }
    this._checkDeps(job)
    return job.promise
  }

  /** Cancel a job in any non-terminal state. Returns false if it had already finished. */
  cancel(id, reason) {
    const job = this.jobs.get(id)
    if (!job) throw new Error('unknown job ' + id)
    return this._cancel(job, reason ?? new Error('cancelled'))
  }

  status(id) {
    const job = this.jobs.get(id)
    return job ? job.state : undefined
  }

  stats() {
    const counts = { waiting: 0, queued: 0, running: 0, retrying: 0, done: 0, failed: 0, cancelled: 0 }
    for (const job of this.jobs.values()) counts[job.state]++
    return { ...counts, running: this.running, peak: this.peak, concurrency: this.concurrency }
  }

  pause() {
    this.paused = true
  }

  resume() {
    this.paused = false
    this._pump()
  }

  setConcurrency(n) {
    this.concurrency = checkConcurrency(n)
    this._pump()
  }

  /** Resolves once no job is queued, running or retrying. */
  onIdle() {
    if (this._idle()) return Promise.resolve()
    return new Promise(resolve => this.idleWaiters.push(resolve))
  }

  _idle() {
    for (const job of this.jobs.values()) if (BUSY.has(job.state)) return false
    return true
  }

  _checkIdle() {
    if (this.idleWaiters.length === 0 || !this._idle()) return
    for (const resolve of this.idleWaiters.splice(0)) resolve()
  }

  _checkDeps(job) {
    let ready = true
    for (const depId of job.deps) {
      const dep = this.jobs.get(depId)
      if (!dep || !TERMINAL.has(dep.state)) {
        ready = false
        continue
      }
      if (dep.state !== 'done') return this._settle(job, 'failed', new DependencyError(job.id, depId, dep.error))
    }
    if (ready) this._enqueue(job)
  }

  _enqueue(job) {
    job.state = 'queued'
    job.seq = ++this.seq
    this.queue.push(job)
    this._pump()
  }

  _pump() {
    while (!this.paused && this.running < this.concurrency && this.queue.size > 0) this._run(this.queue.pop())
    this._checkIdle()
  }

  async _run(job) {
    job.state = 'running'
    job.attempt++
    job.slot = true
    this.running++
    if (this.running > this.peak) this.peak = this.running
    if (job.signal && !job.onAbort) {
      job.onAbort = () => this._cancel(job, job.signal.reason)
      job.signal.addEventListener('abort', job.onAbort, { once: true })
    }
    const deps = {}
    for (const depId of job.deps) deps[depId] = this.jobs.get(depId).value
    this.emit('start', job.id, job.attempt)
    let value
    try {
      value = await job.fn({ id: job.id, attempt: job.attempt, signal: job.controller.signal, deps })
    } catch (err) {
      this._release(job)
      if (job.attempt <= job.retry.retries) return this._retry(job, err)
      return this._settle(job, 'failed', err)
    }
    this._release(job)
    if (job.state !== 'running') return // cancelled while the function was still going: its result is discarded
    this._settle(job, 'done', value)
  }

  async _retry(job, err) {
    const delay = backoffDelay(job.retry, job.attempt)
    job.state = 'retrying'
    this.emit('retry', job.id, job.attempt, delay, err)
    await sleep(this.clock, delay)
    this._enqueue(job)
  }

  _release(job) {
    job.slot = false
    this.running--
    this._pump()
  }

  _cancel(job, reason) {
    if (TERMINAL.has(job.state)) return false
    const prev = job.state
    job.controller.abort(reason)
    if (prev === 'queued') this.queue.remove(job)
    if (prev === 'running') this._release(job) // hand the slot on now; the function hears about it through ctx.signal
    this._settle(job, 'cancelled', new CancelledError(job.id, reason))
    return true
  }

  _settle(job, state, payload) {
    job.state = state
    if (job.onAbort) job.signal.removeEventListener('abort', job.onAbort)
    if (state === 'done') {
      job.value = payload
      job.resolve(payload)
      this.emit('done', job.id, payload)
    } else {
      job.error = payload
      job.reject(payload)
      this.emit(state === 'failed' ? 'fail' : 'cancel', job.id, payload)
    }
    for (const id of this.graph.dependents(job.id)) {
      const dependent = this.jobs.get(id)
      if (dependent && dependent.state === 'waiting') this._checkDeps(dependent)
    }
    this._checkIdle()
  }
}

module.exports = { Scheduler }
`,
  'test/fake-clock.js': String.raw`'use strict'
// A manual clock for tests: timers fire only inside advance(). Pass it as new Scheduler({ clock }).
function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve))
  }
  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = nextId++
      timers.set(id, { id, at: now + Math.max(0, ms), fn })
      return id
    },
    clearTimeout(id) {
      timers.delete(id)
    },
    pending: () => timers.size,
    flush,
    async advance(ms) {
      const end = now + ms
      for (;;) {
        await flush()
        const due = [...timers.values()].filter(t => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
        if (!due) break
        timers.delete(due.id)
        now = due.at
        due.fn()
      }
      now = end
      await flush()
    },
  }
}

module.exports = { fakeClock }
`,
  'test/scheduler.test.js': String.raw`'use strict'
const test = require('node:test')
const assert = require('node:assert')
const { Scheduler, CycleError, CancelledError } = require('..')
const { fakeClock } = require('./fake-clock')

test('higher priority runs first', async () => {
  const s = new Scheduler({ concurrency: 1, clock: fakeClock() })
  const order = []
  const job = name => async () => { order.push(name) }
  s.add('first', job('first'))
  s.add('low', job('low'), { priority: 1 })
  s.add('high', job('high'), { priority: 9 })
  await s.onIdle()
  assert.deepEqual(order, ['first', 'high', 'low'])
})

test('dependencies run first and pass their results', async () => {
  const s = new Scheduler({ clock: fakeClock() })
  const b = s.add('b', ctx => ctx.deps.a + 1, { deps: ['a'] })
  s.add('a', () => 1)
  assert.equal(await b, 2)
})

test('retries with backoff until it works', async () => {
  const clock = fakeClock()
  const s = new Scheduler({ clock })
  let calls = 0
  const p = s.add('flaky', () => { calls++; if (calls < 3) throw new Error('nope'); return 'ok' }, { retry: { retries: 3, baseMs: 100 } })
  await clock.advance(1000)
  assert.equal(await p, 'ok')
  assert.equal(calls, 3)
})

test('direct cycles are rejected', () => {
  const s = new Scheduler({ clock: fakeClock() })
  assert.throws(() => s.add('a', () => 1, { deps: ['a'] }), CycleError)
  s.add('x', () => 1, { deps: ['y'] })
  assert.throws(() => s.add('y', () => 1, { deps: ['x'] }), /dependency cycle: y -> x -> y/)
})

test('cancel a queued job', async () => {
  const s = new Scheduler({ concurrency: 1, clock: fakeClock() })
  s.add('blocker', () => new Promise(() => {}))
  const p = s.add('x', () => 'never')
  assert.equal(s.cancel('x'), true)
  await assert.rejects(p, CancelledError)
  assert.equal(s.status('x'), 'cancelled')
})
`,
  'README.md': String.raw`# jobrunner

In-process async job scheduler: priorities, a concurrency limit, retries with exponential backoff,
cancellation through AbortSignal, and dependencies between jobs. No dependencies; Node 18+.

~~~js
const { Scheduler } = require('jobrunner')
const s = new Scheduler({ concurrency: 4, retry: { retries: 2, baseMs: 200 } })
const report = s.add('report', ({ deps }) => render(deps.fetch), { deps: ['fetch'], priority: 5 })
s.add('fetch', ({ signal }) => download(url, { signal }))
await report
~~~

## API

- new Scheduler({ concurrency = 4, retry, clock }): retry holds the defaults for every job (below). clock is
  { now(), setTimeout(fn, ms), clearTimeout(id) }; it defaults to the real timers and exists so tests can drive
  time by hand (test/fake-clock.js). The scheduler never touches real timers when a clock is given.
- add(id, fn, opts) returns a promise for the job's result. opts:
  - priority (default 0): among queued jobs the highest priority starts first; equal priorities start in the
    order they were queued.
  - deps: ids this job needs. They may be added later. The job waits until all of them are done and gets
    their results as ctx.deps.
  - retry: { retries = 0, baseMs = 100, factor = 2, maxMs = 30000 }, merged over the scheduler defaults.
  - signal: an AbortSignal that cancels the job.
- fn(ctx) gets { id, attempt, signal, deps }. attempt counts from 1. ctx.signal aborts when the job is cancelled.
- cancel(id, reason?) cancels a job; returns false if the job had already finished.
- status(id): 'waiting' (on deps), 'queued', 'running', 'retrying' (waiting out a backoff), 'done', 'failed',
  'cancelled', or undefined for an unknown id.
- stats(): counts per status, plus running (slots in use), peak (most slots ever in use) and concurrency.
- pause(), resume(), setConcurrency(n), onIdle() (resolves once nothing is queued, running or retrying).
- Events: 'start' (id, attempt), 'retry' (id, attempt, delayMs, error), 'done' (id, value), 'fail' (id, error),
  'cancel' (id, error).

## Contract

1. **Concurrency.** At most concurrency jobs hold a slot at any moment, and stats().running is exactly the
   number of slots held. A job holds a slot while it is running, and only then.
2. **Retries.** When fn throws or rejects and attempts remain, the job gives up its slot, waits
   min(maxMs, baseMs * factor^(attempt - 1)) ms in the 'retrying' state, then queues again. After the last
   attempt the promise rejects with the last error.
3. **Cancellation** works the same in every non-terminal state, whether it comes from cancel() or from the
   job's signal: the promise rejects with CancelledError right away, the status becomes 'cancelled' and stays
   that way, fn is never called again, and any pending backoff timer is cleared. A running job hands its slot
   to the next job immediately; its fn is told through ctx.signal, and whatever it later returns or throws is
   ignored (no retry, no 'done'/'fail' event). If the signal is already aborted, add() cancels the job at once.
4. **Dependencies.** If a dependency fails or is cancelled, every job that depends on it, directly or
   transitively, fails with DependencyError without running.
5. **Cycles.** add() throws CycleError, and registers nothing, when the new job would close a dependency cycle
   of any length, including cycles that go through ids that were referenced before they were added. The
   message is 'dependency cycle: ' followed by the path from the new job back to itself, e.g.
   'dependency cycle: c -> a -> b -> c' (following each job's deps in the order they were given).

## Tests

npm test (node --test). Use test/fake-clock.js rather than real timers.
`,
}

// Hidden suite: deterministic (fake clock + setImmediate flushes, the scheduler never sees real timers), every
// test builds its own scheduler, and no test awaits a job promise directly, so a deadlock fails one test only.
async function schedHidden({ ws }, { t, eq, ok, lazy }) {
  const lib = lazy(() => require(require('node:path').join(ws, 'index.js')))
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)) }
  const clock = () => {
    let now = 0, nextId = 1
    const timers = new Map()
    return {
      now: () => now,
      setTimeout(fn, ms) { const id = nextId++; timers.set(id, { id, at: now + Math.max(0, ms), fn }); return id },
      clearTimeout(id) { timers.delete(id) },
      pending: () => timers.size,
      async advance(ms) {
        const end = now + ms
        for (;;) {
          await flush()
          const due = [...timers.values()].filter(x => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
          if (!due) break
          timers.delete(due.id); now = due.at; due.fn()
        }
        now = end
        await flush()
      },
    }
  }
  const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); promise.catch(() => {}); return { promise, resolve, reject } }
  const track = p => { const s = { state: 'pending' }; Promise.resolve(p).then(v => { s.state = 'fulfilled'; s.value = v }, e => { s.state = 'rejected'; s.error = e }); return s }
  // env: a scheduler on a fake clock plus controllable jobs. fn(name) returns a job whose promise is ds[name].
  const env = async (opts = {}) => {
    const L = await lib()
    const c = clock()
    const s = new L.Scheduler({ clock: c, ...opts })
    const ds = {}, calls = {}, log = [], events = []
    for (const ev of ['start', 'retry', 'done', 'fail', 'cancel']) s.on(ev, id => events.push(ev + ':' + id))
    const fn = (name, { honour = false, fail = false } = {}) => ctx => {
      calls[name] = (calls[name] || 0) + 1
      log.push(name)
      if (fail) throw new Error(name + ' failed #' + calls[name])
      const d = defer()
      ds[name] = d
      if (honour) ctx.signal.addEventListener('abort', () => d.reject(new Error('aborted ' + name)))
      return d.promise
    }
    return { L, c, s, ds, calls, log, events, fn }
  }
  const T = (name, body) => t(name, () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('test timed out (deadlock?)')), 8000)
    Promise.resolve().then(body).then(resolve, reject).finally(() => clearTimeout(timer))
  }))
  const isCancelled = (L, s) => s.state === 'rejected' && s.error instanceof L.CancelledError

  // ---------- baseline behaviour (works in the shipped code) ----------
  T('priority order', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 1 })
    s.add('blocker', fn('blocker')); s.add('low', fn('low')); s.add('high', fn('high'), { priority: 5 }); s.add('mid', fn('mid'), { priority: 2 })
    for (const n of ['blocker', 'high', 'mid']) { await flush(); ds[n].resolve(n) }
    await flush()
    eq(log, ['blocker', 'high', 'mid', 'low'])
  })
  T('equal priority is FIFO', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 1 })
    for (const n of ['a', 'b', 'c', 'd']) s.add(n, fn(n), { priority: 1 })
    for (const n of ['a', 'b', 'c']) { await flush(); ds[n].resolve() }
    await flush()
    eq(log, ['a', 'b', 'c', 'd'])
  })
  T('concurrency limit without cancellation', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 2 })
    for (const n of ['a', 'b', 'c', 'd', 'e']) s.add(n, fn(n))
    await flush()
    eq([log.length, s.stats().running], [2, 2])
    ds.a.resolve(); await flush()
    eq([log.join(''), s.stats().running], ['abc', 2])
    ds.b.resolve(); ds.c.resolve(); await flush(); ds.d.resolve(); ds.e.resolve(); await flush()
    eq([log.join(''), s.stats().running, s.stats().peak], ['abcde', 0, 2])
  })
  T('dependencies pass results', async () => {
    const { s } = await env()
    const order = []
    const c = track(s.add('c', ctx => { order.push('c'); return ctx.deps.a + ctx.deps.b }, { deps: ['a', 'b'] }))
    s.add('b', async () => { order.push('b'); return 20 }, { deps: ['a'] })
    s.add('a', async () => { order.push('a'); return 1 })
    await flush()
    eq([c.state, c.value, order], ['fulfilled', 21, ['a', 'b', 'c']])
  })
  T('dependency failure propagates transitively', async () => {
    const { L, s, calls, fn } = await env()
    s.add('a', fn('a', { fail: true }))
    const b = track(s.add('b', fn('b'), { deps: ['a'] }))
    const c = track(s.add('c', fn('c'), { deps: ['b'] }))
    await flush()
    ok(b.error instanceof L.DependencyError && c.error instanceof L.DependencyError, 'DependencyError expected')
    eq([calls.b, calls.c, s.status('b'), s.status('c'), b.error.message], [undefined, undefined, 'failed', 'failed', 'job b cannot run: dependency a did not complete'])
  })
  T('retry delays follow the backoff', async () => {
    const { c, s } = await env()
    const starts = []
    let n = 0
    const p = track(s.add('f', () => { starts.push(c.now()); if (++n < 3) throw new Error('x'); return 'ok' }, { retry: { retries: 3, baseMs: 100 } }))
    await c.advance(1000)
    eq([p.value, starts], ['ok', [0, 100, 300]])
  })
  T('backoff factor and maxMs cap', async () => {
    const { c, s } = await env()
    const starts = []
    const p = track(s.add('f', () => { starts.push(c.now()); throw new Error('always') }, { retry: { retries: 4, baseMs: 50, factor: 3, maxMs: 300 } }))
    await c.advance(5000)
    eq([starts, p.error && p.error.message], [[0, 50, 200, 500, 800], 'always'])
  })
  T('retries exhausted reject with the last error', async () => {
    const { c, s, calls, fn } = await env({ retry: { retries: 2, baseMs: 10 } })
    const p = track(s.add('f', fn('f', { fail: true })))
    await c.advance(1000)
    eq([p.state, p.error && p.error.message, calls.f, s.status('f')], ['rejected', 'f failed #3', 3, 'failed'])
  })
  T('duplicate ids and bad concurrency throw', async () => {
    const { L, s } = await env()
    s.add('a', () => 1)
    let dup = false, bad = false
    try { s.add('a', () => 2) } catch { dup = true }
    try { new L.Scheduler({ concurrency: 0 }) } catch { bad = true }
    eq([dup, bad], [true, true])
  })
  T('cancel() a queued job', async () => {
    const { L, s, calls, ds, fn } = await env({ concurrency: 1 })
    s.add('blocker', fn('blocker'))
    const x = track(s.add('x', fn('x')))
    const first = s.cancel('x')
    ds.blocker.resolve(); await flush()
    eq([first, s.cancel('x'), isCancelled(L, x), calls.x, s.status('x')], [true, false, true, undefined, 'cancelled'])
  })
  T('already-aborted signal cancels at add', async () => {
    const { L, s, calls, fn } = await env()
    const ac = new AbortController(); ac.abort()
    const x = track(s.add('x', fn('x'), { signal: ac.signal }))
    await flush()
    eq([isCancelled(L, x), calls.x, s.status('x')], [true, undefined, 'cancelled'])
  })
  T('onIdle waits for running jobs', async () => {
    const { s, ds, fn } = await env()
    s.add('a', fn('a'))
    const idle = track(s.onIdle())
    await flush()
    const before = idle.state
    ds.a.resolve(); await flush()
    eq([before, idle.state], ['pending', 'fulfilled'])
  })
  T('setConcurrency starts more jobs', async () => {
    const { s, log, fn } = await env({ concurrency: 1 })
    for (const n of ['a', 'b', 'c']) s.add(n, fn(n))
    await flush()
    s.setConcurrency(3); await flush()
    eq([log.join(''), s.stats().running], ['abc', 3])
  })
  T('pause and resume', async () => {
    const { s, log, fn } = await env()
    s.pause()
    s.add('a', fn('a')); s.add('b', fn('b'))
    await flush()
    const paused = log.length
    s.resume(); await flush()
    eq([paused, log.join('')], [0, 'ab'])
  })
  T('dependency already done at add time', async () => {
    const { s } = await env()
    s.add('a', () => 7)
    await flush()
    const b = track(s.add('b', ctx => ctx.deps.a * 2, { deps: ['a'] }))
    await flush()
    eq(b.value, 14)
  })

  // ---------- slots: cancelling a running job ----------
  T('slot: cancelling a running job starts the next one', async () => {
    const { s, log, fn } = await env({ concurrency: 1 })
    for (const n of ['a', 'b', 'c']) s.add(n, fn(n))
    await flush(); s.cancel('a'); await flush()
    eq([log.join(''), s.stats().running], ['ab', 1])
  })
  T('slot: late success of a cancelled job does not free a second slot', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 1 })
    for (const n of ['a', 'b', 'c']) s.add(n, fn(n))
    await flush(); s.cancel('a'); await flush()
    ds.a.resolve('late'); await flush()
    eq([log.join(''), s.stats().running, s.status('a')], ['ab', 1, 'cancelled'])
  })
  T('slot: late failure of a cancelled job does not free a second slot', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 1 })
    for (const n of ['a', 'b', 'c']) s.add(n, fn(n))
    await flush(); s.cancel('a'); await flush()
    ds.a.reject(new Error('late')); await flush()
    eq([log.join(''), s.stats().running], ['ab', 1])
  })
  T('slot: two cancelled running jobs, concurrency 2', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 2 })
    for (const n of ['a', 'b', 'c', 'd', 'e', 'f']) s.add(n, fn(n))
    await flush(); s.cancel('a'); s.cancel('b'); await flush()
    ds.a.resolve(); ds.b.resolve(); await flush()
    eq([log.join(''), s.stats().running], ['abcd', 2])
  })
  T('slot: cancel through the signal while running', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 1 })
    const ac = new AbortController()
    s.add('a', fn('a'), { signal: ac.signal }); s.add('b', fn('b')); s.add('c', fn('c'))
    await flush(); ac.abort(); await flush()
    ds.a.resolve(); await flush()
    eq([log.join(''), s.stats().running], ['ab', 1])
  })
  T('slot: counter returns to zero', async () => {
    const { s, ds, fn } = await env({ concurrency: 1 })
    for (const n of ['a', 'b', 'c']) s.add(n, fn(n))
    await flush(); s.cancel('a'); await flush()
    ds.a.resolve(); await flush()
    ds.b.resolve(); await flush(); if (ds.c) ds.c.resolve(); await flush()
    eq([s.stats().running, s.status('b'), s.status('c')], [0, 'done', 'done'])
  })
  T('slot: mass cancel never exceeds the limit', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 3 })
    const ids = 'abcdefghi'.split('')
    for (const n of ids) s.add(n, fn(n))
    await flush(); for (const n of 'abc') s.cancel(n); await flush()
    for (const n of 'abc') ds[n].resolve(); await flush()
    eq([log.join(''), s.stats().running], ['abcdef', 3])
  })

  // ---------- cancellation before the job starts ----------
  T('abort while waiting on deps rejects at once', async () => {
    const { L, s, fn } = await env()
    const ac = new AbortController()
    s.add('p', fn('p'))
    const w = track(s.add('w', fn('w'), { deps: ['p'], signal: ac.signal }))
    await flush(); ac.abort(); await flush()
    eq([isCancelled(L, w), s.status('w')], [true, 'cancelled'])
  })
  T('abort while waiting on deps: never runs', async () => {
    const { s, ds, calls, fn } = await env()
    const ac = new AbortController()
    s.add('p', fn('p'))
    s.add('w', fn('w'), { deps: ['p'], signal: ac.signal })
    await flush(); ac.abort(); ds.p.resolve(1); await flush()
    eq([calls.w, s.status('w')], [undefined, 'cancelled'])
  })
  T('abort while queued: never runs', async () => {
    const { L, s, ds, calls, fn } = await env({ concurrency: 1 })
    const ac = new AbortController()
    s.add('blocker', fn('blocker'))
    const x = track(s.add('x', fn('x'), { signal: ac.signal }))
    await flush(); ac.abort(); ds.blocker.resolve(); await flush()
    eq([calls.x, isCancelled(L, x)], [undefined, true])
  })
  T('abort while queued: the next job takes its turn', async () => {
    const { s, ds, log, fn } = await env({ concurrency: 1 })
    const ac = new AbortController()
    s.add('blocker', fn('blocker'))
    s.add('x', fn('x'), { signal: ac.signal, priority: 9 })
    s.add('y', fn('y'))
    await flush(); ac.abort(); ds.blocker.resolve(); await flush()
    eq(log, ['blocker', 'y'])
  })
  T('abort while waiting: dependents fail with DependencyError', async () => {
    const { L, s, fn } = await env()
    const ac = new AbortController()
    s.add('p', fn('p'))
    s.add('w', fn('w'), { deps: ['p'], signal: ac.signal })
    const z = track(s.add('z', fn('z'), { deps: ['w'] }))
    await flush(); ac.abort(); await flush()
    ok(z.error instanceof L.DependencyError, 'z should fail with DependencyError, state ' + z.state)
  })
  T('one signal cancels several queued jobs', async () => {
    const { s, ds, calls, fn } = await env({ concurrency: 1 })
    const ac = new AbortController()
    s.add('blocker', fn('blocker'))
    for (const n of ['x', 'y', 'z']) s.add(n, fn(n), { signal: ac.signal })
    await flush(); ac.abort(); await flush()
    const st = ['x', 'y', 'z'].map(n => s.status(n))
    ds.blocker.resolve(); await flush()
    eq([st, calls.x || 0, calls.y || 0, calls.z || 0], [['cancelled', 'cancelled', 'cancelled'], 0, 0, 0])
  })
  T('abort while queued: onIdle still resolves', async () => {
    const { s, ds, fn } = await env({ concurrency: 1 })
    const ac = new AbortController()
    s.add('blocker', fn('blocker'))
    s.add('x', fn('x'), { signal: ac.signal })
    await flush(); ac.abort(); ds.blocker.resolve()
    const idle = track(s.onIdle()); await flush()
    eq(idle.state, 'fulfilled')
  })
  T('abort while running rejects and aborts ctx.signal', async () => {
    const { L, s } = await env()
    const ac = new AbortController()
    let seen
    const x = track(s.add('x', ctx => { seen = ctx.signal; return new Promise(() => {}) }, { signal: ac.signal }))
    await flush(); ac.abort(); await flush()
    eq([isCancelled(L, x), seen && seen.aborted], [true, true])
  })
  T('abort while queued emits one cancel event', async () => {
    const { s, ds, events, fn } = await env({ concurrency: 1 })
    const ac = new AbortController()
    s.add('blocker', fn('blocker'))
    s.add('x', fn('x'), { signal: ac.signal })
    await flush(); ac.abort(); ds.blocker.resolve(); await flush()
    eq(events.filter(e => e.endsWith(':x')), ['cancel:x'])
  })

  // ---------- retries after cancellation ----------
  T('retry: cancel during backoff stops further attempts', async () => {
    const { c, s, calls, fn } = await env({ retry: { retries: 3, baseMs: 100 } })
    s.add('f', fn('f', { fail: true }))
    await flush(); s.cancel('f'); await c.advance(2000)
    eq(calls.f, 1)
  })
  T('retry: status stays cancelled after the backoff would have elapsed', async () => {
    const { c, s, fn } = await env({ retry: { retries: 3, baseMs: 100 } })
    s.add('f', fn('f', { fail: true }))
    await flush(); s.cancel('f'); await c.advance(2000)
    eq(s.status('f'), 'cancelled')
  })
  T('retry: cancel clears the backoff timer', async () => {
    const { c, s, fn } = await env({ retry: { retries: 3, baseMs: 100 } })
    s.add('f', fn('f', { fail: true }))
    await flush()
    const during = c.pending()
    s.cancel('f'); await flush()
    eq([during, c.pending()], [1, 0])
  })
  T('retry: no start or done events after cancel in backoff', async () => {
    const { c, s, events, fn } = await env({ retry: { retries: 3, baseMs: 100 } })
    s.add('f', fn('f', { fail: true }))
    await flush(); s.cancel('f'); await c.advance(2000)
    eq(events, ['start:f', 'retry:f', 'cancel:f'])
  })
  T('retry: a function that rejects on abort is not retried', async () => {
    const { c, s, calls, fn } = await env({ retry: { retries: 3, baseMs: 100 } })
    s.add('f', fn('f', { honour: true }))
    await flush(); s.cancel('f'); await c.advance(2000)
    eq([calls.f, s.status('f'), c.pending()], [1, 'cancelled', 0])
  })
  T('retry: rejection after cancel is not reported as a failure', async () => {
    const { L, c, s, events, fn } = await env()
    const p = track(s.add('f', fn('f', { honour: true })))
    await flush(); s.cancel('f'); await c.advance(10)
    eq([isCancelled(L, p), s.status('f'), events.includes('fail:f')], [true, 'cancelled', false])
  })
  T('retry: signal abort during backoff stops further attempts', async () => {
    const { c, s, calls, fn } = await env({ retry: { retries: 3, baseMs: 100 } })
    const ac = new AbortController()
    s.add('f', fn('f', { fail: true }), { signal: ac.signal })
    await flush(); ac.abort(); await flush()
    const timers = c.pending()
    await c.advance(2000)
    eq([calls.f, timers, s.status('f')], [1, 0, 'cancelled'])
  })

  // ---------- cycle detection ----------
  const cycleErr = async (adds) => {
    const { L, s } = await env()
    let err
    for (const [id, deps] of adds) { try { s.add(id, () => id, { deps }) } catch (e) { err = e; break } }
    return { L, s, err }
  }
  T('cycle: self dependency', async () => {
    const { L, err } = await cycleErr([['a', ['a']]])
    eq([err instanceof L.CycleError, err && err.message], [true, 'dependency cycle: a -> a'])
  })
  T('cycle: two jobs', async () => {
    const { L, err } = await cycleErr([['a', ['b']], ['b', ['a']]])
    eq([err instanceof L.CycleError, err && err.message], [true, 'dependency cycle: b -> a -> b'])
  })
  T('cycle: three jobs through forward references', async () => {
    const { L, err } = await cycleErr([['a', ['b']], ['b', ['c']], ['c', ['a']]])
    ok(err instanceof L.CycleError, 'no CycleError for a -> b -> c -> a')
  })
  T('cycle: message carries the full path', async () => {
    const { err } = await cycleErr([['a', ['b']], ['b', ['c']], ['c', ['a']]])
    eq(err && err.message, 'dependency cycle: c -> a -> b -> c')
  })
  T('cycle: four jobs', async () => {
    const { L, err } = await cycleErr([['a', ['b']], ['b', ['c']], ['c', ['d']], ['d', ['a']]])
    eq([err instanceof L.CycleError, err && err.path], [true, ['d', 'a', 'b', 'c', 'd']])
  })
  T('cycle: through a branch', async () => {
    const { L, err } = await cycleErr([['x', ['y', 'z']], ['z', ['w']], ['w', ['q']], ['q', ['x']]])
    eq([err instanceof L.CycleError, err && err.message], [true, 'dependency cycle: q -> x -> z -> w -> q'])
  })
  T('cycle: rejected job is not registered and the rest still runs', async () => {
    const { L, s, err } = await cycleErr([['a', ['b']], ['b', ['c']], ['c', ['a']]])
    ok(err instanceof L.CycleError, 'no CycleError')
    const st = s.status('c')
    const order = []
    const last = track(new Promise(res => s.on('done', id => { order.push(id); if (id === 'a') res() })))
    s.add('c', () => 'c')
    await flush()
    eq([st, order, last.state], [undefined, ['c', 'b', 'a'], 'fulfilled'])
  })
  T('cycle: diamond is not a cycle', async () => {
    const { s, err } = await cycleErr([['d', ['b', 'c']], ['b', ['a']], ['c', ['a']], ['a', []]])
    await flush()
    eq([err, s.status('d')], [undefined, 'done'])
  })
}

const asyncCase = {
  id: 'frontier-async-bugs',
  category: 'concurrency bug hunt',
  behaviour: 'Finds four subtle concurrency bugs (double slot release, lost pre-start abort, retry after cancel with an uncancelled backoff timer, stale memoised cycle check) in an original ~600-line scheduler from a vague report; 46 deterministic fake-clock hidden asserts',
  timeoutMs: 50 * MIN,
  files: schedFiles,
  prompt: "our job runner (this repo) misbehaves in production and we can't pin it down. every so often more jobs run at once than the concurrency setting allows, cancelling jobs is unreliable (some still run, a few seem to come back later), and one night the pipeline just hung with jobs waiting forever. the README is the contract. find the root causes and fix them without changing the public API, and add regression tests that use the fake clock instead of real timers.",
  verify: ({ cwd }) => graded('hidden', hidden(schedHidden, { ws: cwd }, { timeout: 120000 })),
}

// =====================================================================================================
// 6. coordinated multi-package feature: parser + transformer + CLI, plus a release bump
// =====================================================================================================
// Expected outputs below were produced by a reference solution that is not kept in this repo.
const mlInputs = [
  {"name":"old: arithmetic and lets","args":[],"text":"let r = 2.5\nlet area = 3.14159 * r * r\narea / 2\nmax(1, -r, abs(-7)) % 4\n","out":"r = 2.5\narea = 19.6349375\n9.81746875\n3\n","code":0},
  {"name":"old: errors keep going","args":[],"text":"1 + )\nnope * 2\n10 % 0\n7 - 2 - 1\n","out":"error: line 1, col 5: unexpected token ')'\nerror: line 2, col 1: unknown variable 'nope'\nerror: line 3, col 4: division by zero\n4\n","code":1},
  {"name":"old: simplify","args":["--simplify"],"text":"x * (2 + 3 - 4)\n(a - (b - c)) * (1 + 1)\n-(a + b) / 1\n","out":"x\n(a - (b - c)) * 2\n-(a + b)\n","code":0},
  {"name":"old: CRLF input","args":[],"text":"let a = 3\r\n\r\n# c\r\na * a - 1\r\n","out":"a = 3\n8\n","code":0},
  {"name":"old: stdin","args":[],"text":"1.5 * 4\n-(-3)\n","stdin":true,"out":"6\n3\n","code":0},
  {"name":"old: unknown option","args":["--frobnicate"],"text":"1\n","out":"calc: unknown option --frobnicate\n","code":2},
  {"name":"power precedence","args":[],"text":"-2 ^ 2\n2 ^ 3 ^ 2\n(-2) ^ 2\n","out":"-4\n512\n4\n","code":0},
  {"name":"power exponent and mixing","args":[],"text":"2 ^ -1\n4 ^ 0.5 * 3\n10 - 2 ^ 3\n","out":"0.5\n6\n2\n","code":0},
  {"name":"comparisons","args":[],"text":"3 > 2\n2 >= 3\n1 + 1 == 2\n5 != 5\n-1 < 0\n2 ^ 2 <= 4\n","out":"true\nfalse\ntrue\nfalse\ntrue\ntrue\n","code":0},
  {"name":"booleans as numbers","args":[],"text":"(2 > 1) + 1\ntrue == 1\nfalse * 5\nabs(true)\nmin(true, 3)\n","out":"2\ntrue\n0\n1\n1\n","code":0},
  {"name":"boolean lets","args":[],"text":"let ok = 3 > 2\nlet n = ok + ok\nok ? n : 0\nlet f = false\nf\n","out":"ok = true\nn = 2\n2\nf = false\nfalse\n","code":0},
  {"name":"conditional basics","args":[],"text":"1 < 2 ? 10 : 20\n0 ? 1 : 2\n-1 ? 3 : 4\n","out":"10\n2\n3\n","code":0},
  {"name":"conditional associativity","args":[],"text":"let x = 5\nx < 0 ? -1 : x == 0 ? 0 : 1\nx > 3 ? x > 4 ? 44 : 33 : 0\n","out":"x = 5\n1\n44\n","code":0},
  {"name":"conditional is lazy","args":[],"text":"0 ? 1 / 0 : 5\ntrue ? 7 : nope\nfalse ? nope : 8\n","out":"5\n7\n8\n","code":0},
  {"name":"conditional inside calls and parens","args":[],"text":"max(1 > 0 ? 3 : 4, 2)\n(1 ? 2 : 3) * 10\n2 ^ (1 == 1 ? 3 : 0)\n","out":"3\n20\n8\n","code":0},
  {"name":"error: chained comparison","args":[],"text":"1 < 2 < 3\na == b != c\n1 < (2 < 3)\n","out":"error: line 1, col 7: comparison operators cannot be chained\nerror: line 2, col 8: comparison operators cannot be chained\nfalse\n","code":1},
  {"name":"error: missing colon","args":[],"text":"1 ? 2\n1 ? 2 3\nx ? : 1\n","out":"error: line 1, col 6: unexpected end of input\nerror: line 2, col 7: expected ':'\nerror: line 3, col 5: unexpected token ':'\n","code":1},
  {"name":"error: reserved words and stray tokens","args":[],"text":"let true = 1\n!x\n1 = 2\nlet a = 1 ^\n2 ^^ 3\n","out":"error: line 1, col 5: unexpected token 'true'\nerror: line 2, col 1: unexpected character '!'\nerror: line 3, col 3: unexpected token '='\nerror: line 4, col 12: unexpected end of input\nerror: line 5, col 4: unexpected token '^'\n","code":1},
  {"name":"error: runtime errors in new syntax","args":[],"text":"2 ^ (1 / 0)\n1 ? y : 2\nlet z = 1 > 0\nz ? q : 1\n","out":"error: line 1, col 8: division by zero\nerror: line 2, col 5: unknown variable 'y'\nz = true\nerror: line 4, col 5: unknown variable 'q'\n","code":1},
  {"name":"simplify: power printing","args":["--simplify"],"text":"(-x) ^ 2\n(a ^ b) ^ c\na ^ (b ^ c)\n-(x ^ 2)\n2 ^ -x\n(-2) ^ y\n","out":"(-x) ^ 2\n(a ^ b) ^ c\na ^ b ^ c\n-x ^ 2\n2 ^ -x\n(-2) ^ y\n","code":0},
  {"name":"simplify: power identities","args":["--simplify"],"text":"x ^ 1 + y ^ 0\nlet z = (2 ^ 10) * w\n(x ^ 0) ^ y\n","out":"x + 1\nlet z = 1024 * w\n1 ^ y\n","code":0},
  {"name":"simplify: comparison printing","args":["--simplify"],"text":"(a < b) == c\na < (b == c)\n3 > x\n1 + 1 == 2\na + 1 < b * 2\n","out":"(a < b) == c\na < (b == c)\n3 > x\ntrue\na + 1 < b * 2\n","code":0},
  {"name":"simplify: conditional printing","args":["--simplify"],"text":"a ? (b ? c : d) : (e ? f : g)\n(a ? b : c) ? d : e\nx + (y ? 1 : 2)\n-(p ? q : r)\n","out":"a ? b ? c : d : e ? f : g\n(a ? b : c) ? d : e\nx + (y ? 1 : 2)\n-(p ? q : r)\n","code":0},
  {"name":"simplify: conditional folding","args":["--simplify"],"text":"1 < 2 ? x : 1 / 0\nfalse ? y : z * 1\n2 > 3 ? a : b ? c : d\nk ? 2 ^ 2 : 3 > 4\n","out":"x\nz\nb ? c : d\nk ? 4 : false\n","code":0},
  {"name":"simplify: lets and booleans","args":["--simplify"],"text":"let y = (2 > 1) ? k ^ 1 : 0\nlet w = true\nq ^ (1 - 1)\n(a == b) ? true : false\n","out":"let y = k\nlet w = true\n1\na == b ? true : false\n","code":0},
  {"name":"json: evaluate","args":["--json"],"text":"let r = 2\nr * 3\nr > 1\n","out":"{\"line\":1,\"name\":\"r\",\"value\":2}\n{\"line\":2,\"value\":6}\n{\"line\":3,\"value\":true}\n","code":0},
  {"name":"json: errors","args":["--json"],"text":"x +\r\nlet y = 1 / 0\r\ny\r\n1 < 2 < 3\r\n","out":"{\"line\":1,\"col\":4,\"error\":\"unexpected end of input\"}\n{\"line\":2,\"col\":11,\"error\":\"division by zero\"}\n{\"line\":3,\"col\":1,\"error\":\"unknown variable 'y'\"}\n{\"line\":4,\"col\":7,\"error\":\"comparison operators cannot be chained\"}\n","code":1},
  {"name":"json: simplify","args":["--json","--simplify"],"text":"let y = x * (3 - 2)\na ^ 1 > b\n1 ? 2 : 3\n","out":"{\"line\":1,\"name\":\"y\",\"expr\":\"x\"}\n{\"line\":2,\"expr\":\"a > b\"}\n{\"line\":3,\"expr\":\"2\"}\n","code":0},
  {"name":"json: flag order and errors","args":["--simplify","--json"],"text":"c ? 1 : 2\n1 < 2 < 3\nlet t = 2 >= 2\n","out":"{\"line\":1,\"expr\":\"c ? 1 : 2\"}\n{\"line\":2,\"col\":7,\"error\":\"comparison operators cannot be chained\"}\n{\"line\":3,\"name\":\"t\",\"expr\":\"true\"}\n","code":1},
  {"name":"json: rounding and line numbers","args":["--json"],"text":"# c\n\n0.1 + 0.2\n1 / 3\n2 ^ 0.5\n   \nlet big = 2 ^ 20\n","out":"{\"line\":3,\"value\":0.3}\n{\"line\":4,\"value\":0.3333333333}\n{\"line\":5,\"value\":1.4142135624}\n{\"line\":7,\"name\":\"big\",\"value\":1048576}\n","code":0}
]
const mlRelease = { exprparse: '1.4.0', exprfold: '1.2.0', calc: '2.1.0' }
async function mlHidden({ ws, inputs, release }, { t, eq, ok }) {
  const { spawnSync } = require('node:child_process')
  const fs = require('node:fs')
  const path = require('node:path')
  const dir = __dirname // the runner's own temp folder, removed after the run
  const cli = path.join(ws, 'packages', 'calc', 'bin', 'calc.js')
  const norm = s => String(s ?? '').replace(/\r\n/g, '\n').replace(/\s+$/, '')
  inputs.forEach((c, i) => t(c.name, () => {
    const file = path.join(dir, `in${i}.txt`)
    fs.writeFileSync(file, c.text)
    const r = spawnSync(process.execPath, [cli, ...c.args, ...(c.stdin ? [] : [file])], { input: c.stdin ? c.text : undefined, encoding: 'utf8', timeout: 20000 })
    eq({ out: norm(r.stdout).split('\n'), code: r.status }, { out: norm(c.out).split('\n'), code: c.code })
  }))
  const pkg = name => JSON.parse(fs.readFileSync(path.join(ws, 'packages', name, 'package.json'), 'utf8'))
  for (const [name, version] of Object.entries(release)) {
    t(`${name} version bumped to ${version}`, () => eq(pkg(name).version, version))
    t(`${name} CHANGELOG starts with ${version}`, () => {
      const first = fs.readFileSync(path.join(ws, 'packages', name, 'CHANGELOG.md'), 'utf8').split(/\r?\n/).find(s => s.startsWith('## '))
      ok(first && first.replace(/^##\s*\[?v?/, '').startsWith(version), `first section is ${first}`)
    })
  }
  t('exprfold requires the new exprparse', () => eq(pkg('exprfold').dependencies.exprparse, '^' + release.exprparse))
  t('calc requires the new exprparse', () => eq(pkg('calc').dependencies.exprparse, '^' + release.exprparse))
  t('calc requires the new exprfold', () => eq(pkg('calc').dependencies.exprfold, '^' + release.exprfold))
  t('workspace tests pass and cover more than before', () => {
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], { cwd: ws, encoding: 'utf8', timeout: 120000 })
    const n = k => Number((String(r.stdout).match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] || 0)
    ok(r.status === 0 && n('fail') === 0, `node --test failed: ${n('fail')} failing`)
    ok(n('pass') > 9, `only ${n('pass')} tests (the fixture had 9)`)
  })
}

const multilibCase = {
  id: 'frontier-multilib',
  category: 'coordinated multi-package change',
  behaviour: 'Adds power, comparison, conditional and boolean syntax across a parser, a folding/printing transformer and a CLI (--json output), with canonical printing rules and a coordinated minor release; 30 hidden CLI runs plus release asserts',
  timeoutMs: 50 * MIN,
  files: {
    "FEATURE.md": l(
      "# Feature request: powers, comparisons, conditionals and JSON output",
      "",
      "From the analytics team. We use `calc` in a few pipelines and keep hitting the same three walls: no power",
      "operator, no way to express a condition, and output that is painful to parse. This needs changes in all three",
      "packages; please ship it as one coordinated release.",
      "",
      "## 1. language (exprparse)",
      "",
      "New syntax, lowest to highest precedence:",
      "",
      "| level | syntax | notes |",
      "| --- | --- | --- |",
      "| conditional | `c ? a : b` | lowest; right-associative (`a ? b : c ? d : e` is `a ? b : (c ? d : e)`); the middle part is a full expression |",
      "| comparison | `==  !=  <  <=  >  >=` | binds looser than `+`/`-`; cannot be chained: `a < b < c` is an error |",
      "| additive, multiplicative | unchanged | |",
      "| unary minus | `-x` | unchanged |",
      "| power | `a ^ b` | binds tighter than unary minus and is right-associative: `-2 ^ 2` is `-(2 ^ 2)`, `2 ^ 3 ^ 2` is `2 ^ (3 ^ 2)`; the exponent may itself start with a minus: `2 ^ -1` |",
      "",
      "Plus the literals `true` and `false`.",
      "",
      "New AST nodes (keep `col` on every node like today):",
      "",
      "- power and comparisons are `binary` nodes with `op` `'^'`, `'=='`, `'!='`, `'<'`, `'<='`, `'>'`, `'>='` (col = the operator)",
      "- `{ type: 'cond', test, then, else }`, col = the `?`",
      "- `{ type: 'bool', value }` for `true` / `false`",
      "",
      "New errors (same `ParseError` with `col`):",
      "",
      "- `comparison operators cannot be chained` — col of the second comparison operator",
      "- a missing `:` in a conditional reports `expected ':'` like the other missing tokens do",
      "- `!` on its own, `=` inside an expression and similar keep failing the way they do today (`unexpected character '!'`, `unexpected token '='`)",
      "",
      "`true` and `false` are reserved: `let true = 1` is a parse error, `unexpected token 'true'` at the column of `true`.",
      "",
      "## 2. semantics (exprfold)",
      "",
      "Values are now numbers or booleans.",
      "",
      "- `a ^ b` is `Math.pow(a, b)`.",
      "- comparisons produce booleans. They compare numerically, and booleans count as 1 (true) and 0 (false) wherever",
      "  a number is needed: `(2 > 1) + 1` is `2`, `true == 1` is `true`.",
      "- `c ? a : b` evaluates `c`; `true` or any non-zero number picks `a`, otherwise `b`. Only the chosen branch is",
      "  evaluated, so `0 ? 1 / 0 : 5` is `5` with no error.",
      "- `min`, `max`, `abs` and arithmetic always return numbers (`abs(true)` is `1`).",
      "- `format(true)` / `format(false)` give `'true'` / `'false'`.",
      "",
      "`fold`:",
      "",
      "- folds power, comparisons and conditionals with constant operands like everything else (comparisons fold to `bool` nodes);",
      "- a conditional whose test folds to a constant is replaced by the folded chosen branch (the other branch is",
      "  dropped even if it would fail);",
      "- new identities: `x ^ 1` becomes `x`, `x ^ 0` becomes `1`.",
      "",
      "`print` must stay canonical with the new precedence table: fewest parentheses that keep the same tree, one space",
      "around every binary operator, `c ? a : b` with spaces. Specifically:",
      "",
      "- power is right-associative: `a ^ b ^ c` for `a ^ (b ^ c)` but `(a ^ b) ^ c`; a negation or a negative number",
      "  as the base needs parentheses (`(-2) ^ 2`, `(-x) ^ 2`), as the exponent it does not (`2 ^ -x`);",
      "- comparisons are non-associative, so an operand that is itself a comparison is always parenthesised: `(a < b) == c`;",
      "- a conditional used as an operand of anything is parenthesised; the test of a conditional is parenthesised only",
      "  if it is itself a conditional; the branches never are: `a ? b ? c : d : e ? f : g`;",
      "- `true` / `false` print as such.",
      "",
      "## 3. CLI (calc)",
      "",
      "- Booleans print as `true` / `false` (`let ok = 3 > 2` prints `ok = true`).",
      "- New flag `--json`: one JSON object per processed (non-skipped) line instead of the text output, keys in exactly this order:",
      "  - evaluated expression: `{\"line\":3,\"value\":12}`; evaluated let: `{\"line\":2,\"name\":\"r\",\"value\":2}`",
      "  - with `--simplify`: `{\"line\":3,\"expr\":\"x + 1\"}` and `{\"line\":2,\"name\":\"y\",\"expr\":\"x\"}`",
      "  - a failure: `{\"line\":4,\"col\":7,\"error\":\"division by zero\"}`",
      "  - `value` is a JSON number (the same rounding as the text output, i.e. `Number(format(v))`) or a JSON boolean.",
      "  - `--json` and `--simplify` can be combined in any order; exit codes are the same as without `--json`.",
      "- Usage text in the README should mention the new flag.",
      "",
      "## 4. release",
      "",
      "This is a feature release for all three packages: bump each package's minor version (patch back to 0), update",
      "every dependency range inside the workspace to require the new versions (caret ranges, e.g. `^1.4.0`), and add a",
      "section for the new version at the top of each package's CHANGELOG.md. `npm test` and `npm run check-versions`",
      "must pass. Please also add tests for the new behaviour."),
    "README.md": l(
      "# calc workspace",
      "",
      "Three small packages that live together:",
      "",
      "| package | what it does |",
      "| --- | --- |",
      "| `packages/exprparse` | tokenizer and parser for the expression language, produces an AST |",
      "| `packages/exprfold` | works on that AST: `evaluate`, `fold` (constant folding / simplification) and `print` (canonical text) |",
      "| `packages/calc` | the `calc` command line tool built on the two libraries |",
      "",
      "Packages require each other through relative paths (no install step), but each one is published on its own,",
      "so the versions and dependency ranges in the package.json files matter. `npm run check-versions` checks that",
      "every dependency range is satisfied by the version that sits in this workspace.",
      "",
      "Run all tests with `npm test` (plain `node --test`).",
      "",
      "## the language today",
      "",
      "```",
      "# comments and blank lines are skipped",
      "let r = 2.5",
      "let area = 3.14159 * r * r",
      "area / 2",
      "max(1, -r, abs(-7)) % 4",
      "```",
      "",
      "- numbers (`12`, `0.5`, `.5`), variables, `+ - * / %`, unary minus, parentheses",
      "- functions `min(...)`, `max(...)` (one or more arguments) and `abs(x)`",
      "- `let name = expr` binds a variable for the following lines",
      "",
      "`calc file.txt` (or stdin) evaluates every line and prints one result per line (`name = value` for a `let`).",
      "`calc --simplify` prints each expression constant-folded and simplified instead of evaluating it.",
      "Errors are printed as `error: line L, col C: message`, processing continues with the next line, and the exit",
      "code is 1 if any line failed. See each package's README for details."),
    "package.json": l(
      "{",
      "  \"name\": \"calc-workspace\",",
      "  \"private\": true,",
      "  \"workspaces\": [\"packages/*\"],",
      "  \"scripts\": {",
      "    \"test\": \"node --test\",",
      "    \"check-versions\": \"node scripts/check-versions.js\"",
      "  }",
      "}"),
    "packages/calc/CHANGELOG.md": l(
      "# Changelog",
      "",
      "## 2.0.0",
      "",
      "- Errors no longer stop the run: every line is processed and the exit code is 1 if any line failed.",
      "- Error lines are `error: line L, col C: message`.",
      "",
      "## 1.0.0",
      "",
      "- First release."),
    "packages/calc/README.md": l(
      "# calc",
      "",
      "```",
      "calc [--simplify] [FILE]",
      "```",
      "",
      "Reads FILE (or stdin when no file is given) line by line. Blank lines and `#` comment lines are skipped.",
      "",
      "- default: evaluates each line. `let name = expr` prints `name = VALUE` and binds `name` for later lines; a",
      "  bare expression prints `VALUE`. Numbers are printed with `exprfold`'s `format`.",
      "- `--simplify`: does not evaluate; prints each line folded and simplified with `exprfold`'s `fold` + `print`",
      "  (`let name = TEXT` for a let, `TEXT` otherwise). Variables are never substituted.",
      "",
      "A line that fails prints `error: line L, col C: MESSAGE` (L is the 1-based line number in the input, counting",
      "skipped lines; C is the column inside that line) and the run continues. A failed `let` does not bind.",
      "Exit code: 0, or 1 if any line failed, or 2 for a usage error (`calc: unknown option OPT`, `calc: cannot read FILE`).",
      "Lines may end in `\\n` or `\\r\\n`."),
    "packages/calc/bin/calc.js": l(
      "#!/usr/bin/env node",
      "'use strict'",
      "process.exitCode = require('../lib/run.js').main(process.argv.slice(2))"),
    "packages/calc/lib/run.js": l(
      "'use strict'",
      "const fs = require('node:fs')",
      "const { parseLine } = require('../../exprparse')",
      "const { evaluate, fold, print, format } = require('../../exprfold')",
      "",
      "function runText(text, opts, out) {",
      "  const env = {}",
      "  let failed = false",
      "  text.split(/\\r?\\n/).forEach((raw, i) => {",
      "    const lineNo = i + 1",
      "    try {",
      "      const stmt = parseLine(raw)",
      "      if (!stmt) return",
      "      if (opts.simplify) {",
      "        const textOut = print(fold(stmt.expr))",
      "        out(stmt.kind === 'let' ? 'let ' + stmt.name + ' = ' + textOut : textOut)",
      "        return",
      "      }",
      "      const value = evaluate(stmt.expr, env)",
      "      if (stmt.kind === 'let') {",
      "        env[stmt.name] = value",
      "        out(stmt.name + ' = ' + format(value))",
      "      } else {",
      "        out(format(value))",
      "      }",
      "    } catch (e) {",
      "      if (e.col === undefined) throw e",
      "      failed = true",
      "      out('error: line ' + lineNo + ', col ' + e.col + ': ' + e.message)",
      "    }",
      "  })",
      "  return failed ? 1 : 0",
      "}",
      "",
      "function main(argv) {",
      "  const opts = { simplify: false }",
      "  let file",
      "  for (const a of argv) {",
      "    if (a === '--simplify') opts.simplify = true",
      "    else if (a.startsWith('-') && a !== '-') { console.log('calc: unknown option ' + a); return 2 }",
      "    else file = a",
      "  }",
      "  let text",
      "  try {",
      "    text = file && file !== '-' ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8')",
      "  } catch (_) {",
      "    console.log('calc: cannot read ' + file)",
      "    return 2",
      "  }",
      "  const lines = []",
      "  const code = runText(text, opts, s => lines.push(s))",
      "  if (lines.length) process.stdout.write(lines.join('\\n') + '\\n')",
      "  return code",
      "}",
      "",
      "module.exports = { main, runText }"),
    "packages/calc/package.json": l(
      "{",
      "  \"name\": \"calc\",",
      "  \"version\": \"2.0.0\",",
      "  \"description\": \"Line-by-line calculator for the calc expression language\",",
      "  \"bin\": { \"calc\": \"bin/calc.js\" },",
      "  \"main\": \"lib/run.js\",",
      "  \"license\": \"MIT\",",
      "  \"dependencies\": {",
      "    \"exprparse\": \"^1.3.0\",",
      "    \"exprfold\": \"^1.1.0\"",
      "  }",
      "}"),
    "packages/calc/test/cli.test.js": l(
      "'use strict'",
      "const test = require('node:test')",
      "const assert = require('node:assert')",
      "const { runText } = require('../lib/run.js')",
      "",
      "const run = (text, opts = {}) => { const out = []; const code = runText(text, opts, s => out.push(s)); return { code, out } }",
      "",
      "test('evaluates lines with lets', () => {",
      "  assert.deepEqual(run('let r = 2\\n\\n# area\\n3 * r * r\\n'), { code: 0, out: ['r = 2', '12'] })",
      "})",
      "",
      "test('errors keep going', () => {",
      "  assert.deepEqual(run('1 +\\r\\nnope + 1\\r\\n4 / 2'), { code: 1, out: ['error: line 1, col 4: unexpected end of input', \"error: line 2, col 1: unknown variable 'nope'\", '2'] })",
      "})",
      "",
      "test('simplify', () => {",
      "  assert.deepEqual(run('let y = x * (3 - 2)\\n(a + 0) * 4 / 2', { simplify: true }), { code: 0, out: ['let y = x', 'a * 4 / 2'] })",
      "})"),
    "packages/exprfold/CHANGELOG.md": l(
      "# Changelog",
      "",
      "## 1.1.0",
      "",
      "- `fold` removes `x + 0`, `x - 0`, `x * 1` and `x / 1`.",
      "- `print` drops redundant parentheses.",
      "",
      "## 1.0.0",
      "",
      "- First release: `evaluate`, `fold`, `print`, `format`."),
    "packages/exprfold/README.md": l(
      "# exprfold",
      "",
      "Works on ASTs produced by `exprparse` (see its README for the node shapes).",
      "",
      "```js",
      "const { evaluate, fold, print, format, EvalError } = require('exprfold')",
      "evaluate(ast, { x: 2 })   // a number",
      "print(fold(ast))          // canonical text of the simplified expression",
      "format(0.1 + 0.2)         // '0.3'",
      "```",
      "",
      "## evaluate(ast, env)",
      "",
      "`env` maps variable names to values. Errors are `EvalError` with `message` and `col` (the node's column):",
      "",
      "- `unknown variable 'NAME'`",
      "- `unknown function 'NAME'`",
      "- `division by zero` (for `/` and `%`; col of the operator)",
      "- `abs expects 1 argument`",
      "",
      "`%` is the JS remainder (sign follows the left operand).",
      "",
      "## fold(ast)",
      "",
      "Returns a new AST: every subtree whose leaves are all numbers is replaced by its value (unless evaluating it",
      "fails, e.g. division by zero, in which case it is left as is), then `x + 0`, `0 + x`, `x - 0`, `x * 1`, `1 * x`",
      "and `x / 1` become `x`. Calls are folded when all their arguments fold to numbers. `fold` never throws for",
      "unknown variables. Negative results are stored as `num` nodes with a negative value.",
      "",
      "## print(ast)",
      "",
      "Canonical text: binary operators with one space on each side, `-x` for negation, `f(a, b)` for calls, and the",
      "fewest parentheses that keep the same tree (binary operators are left-associative, so a right operand of the",
      "same precedence keeps its parentheses: `a - (b - c)`, `a + (b + c)`). A negative number prints like a",
      "negation (`-2`), so it needs parentheses wherever a negation would.",
      "",
      "## format(n)",
      "",
      "Numbers are rounded to 10 decimal places and printed without trailing zeros; `-0` prints as `0`."),
    "packages/exprfold/index.js": l(
      "'use strict'",
      "",
      "class EvalError extends Error {",
      "  constructor(message, col) {",
      "    super(message)",
      "    this.name = 'EvalError'",
      "    this.col = col",
      "  }",
      "}",
      "",
      "const format = n => {",
      "  const r = Math.round(n * 1e10) / 1e10",
      "  return Object.is(r, -0) ? '0' : String(r)",
      "}",
      "",
      "const FUNCS = {",
      "  min: args => Math.min(...args),",
      "  max: args => Math.max(...args),",
      "  abs: (args, node) => {",
      "    if (args.length !== 1) throw new EvalError('abs expects 1 argument', node.col)",
      "    return Math.abs(args[0])",
      "  },",
      "}",
      "",
      "function binop(op, a, b, node) {",
      "  switch (op) {",
      "    case '+': return a + b",
      "    case '-': return a - b",
      "    case '*': return a * b",
      "    case '/':",
      "    case '%':",
      "      if (b === 0) throw new EvalError('division by zero', node.col)",
      "      return op === '/' ? a / b : a % b",
      "  }",
      "  throw new EvalError(\"unknown operator '\" + op + \"'\", node.col)",
      "}",
      "",
      "function evaluate(node, env = {}) {",
      "  switch (node.type) {",
      "    case 'num': return node.value",
      "    case 'var':",
      "      if (!Object.prototype.hasOwnProperty.call(env, node.name)) throw new EvalError(\"unknown variable '\" + node.name + \"'\", node.col)",
      "      return env[node.name]",
      "    case 'neg': return -evaluate(node.arg, env)",
      "    case 'binary': return binop(node.op, evaluate(node.left, env), evaluate(node.right, env), node)",
      "    case 'call': {",
      "      const f = FUNCS[node.name]",
      "      if (!f) throw new EvalError(\"unknown function '\" + node.name + \"'\", node.col)",
      "      return f(node.args.map(a => evaluate(a, env)), node)",
      "    }",
      "  }",
      "  throw new EvalError(\"unknown node '\" + node.type + \"'\", node.col)",
      "}",
      "",
      "const isNum = (n, v) => n.type === 'num' && (v === undefined || n.value === v)",
      "",
      "function tryConst(node) {",
      "  try { return { type: 'num', value: evaluate(node), col: node.col } } catch (_) { return node }",
      "}",
      "",
      "function fold(node) {",
      "  switch (node.type) {",
      "    case 'num':",
      "    case 'var':",
      "      return node",
      "    case 'neg': {",
      "      const arg = fold(node.arg)",
      "      return isNum(arg) ? { type: 'num', value: -arg.value, col: node.col } : { ...node, arg }",
      "    }",
      "    case 'call': {",
      "      const args = node.args.map(fold)",
      "      const n = { ...node, args }",
      "      return args.every(a => isNum(a)) ? tryConst(n) : n",
      "    }",
      "    case 'binary': {",
      "      const left = fold(node.left)",
      "      const right = fold(node.right)",
      "      const n = { ...node, left, right }",
      "      if (isNum(left) && isNum(right)) return tryConst(n)",
      "      if (node.op === '+' && isNum(right, 0)) return left",
      "      if (node.op === '+' && isNum(left, 0)) return right",
      "      if (node.op === '-' && isNum(right, 0)) return left",
      "      if (node.op === '*' && isNum(right, 1)) return left",
      "      if (node.op === '*' && isNum(left, 1)) return right",
      "      if (node.op === '/' && isNum(right, 1)) return left",
      "      return n",
      "    }",
      "  }",
      "  return node",
      "}",
      "",
      "const BIN_PREC = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2 }",
      "const NEG_PREC = 3",
      "const ATOM_PREC = 4",
      "",
      "function prec(node) {",
      "  if (node.type === 'binary') return BIN_PREC[node.op]",
      "  if (node.type === 'neg') return NEG_PREC",
      "  if (node.type === 'num' && (node.value < 0 || Object.is(node.value, -0))) return NEG_PREC",
      "  return ATOM_PREC",
      "}",
      "",
      "const wrap = (text, yes) => (yes ? '(' + text + ')' : text)",
      "",
      "function print(node) {",
      "  switch (node.type) {",
      "    case 'num': return format(node.value)",
      "    case 'var': return node.name",
      "    case 'neg': return '-' + wrap(print(node.arg), prec(node.arg) <= NEG_PREC)",
      "    case 'call': return node.name + '(' + node.args.map(print).join(', ') + ')'",
      "    case 'binary': {",
      "      const p = BIN_PREC[node.op]",
      "      return wrap(print(node.left), prec(node.left) < p) + ' ' + node.op + ' ' + wrap(print(node.right), prec(node.right) <= p)",
      "    }",
      "  }",
      "  throw new Error(\"unknown node '\" + node.type + \"'\")",
      "}",
      "",
      "module.exports = { evaluate, fold, print, format, EvalError }"),
    "packages/exprfold/package.json": l(
      "{",
      "  \"name\": \"exprfold\",",
      "  \"version\": \"1.1.0\",",
      "  \"description\": \"Evaluate, simplify and print calc expression ASTs\",",
      "  \"main\": \"index.js\",",
      "  \"license\": \"MIT\",",
      "  \"dependencies\": {",
      "    \"exprparse\": \"^1.3.0\"",
      "  }",
      "}"),
    "packages/exprfold/test/fold.test.js": l(
      "'use strict'",
      "const test = require('node:test')",
      "const assert = require('node:assert')",
      "const { parse } = require('../../exprparse')",
      "const { evaluate, fold, print, format, EvalError } = require('..')",
      "",
      "test('evaluate', () => {",
      "  assert.equal(evaluate(parse('2 + 3 * x'), { x: 4 }), 14)",
      "  assert.equal(evaluate(parse('max(1, -x, abs(-7)) % 4'), { x: 2 }), 3)",
      "  assert.throws(() => evaluate(parse('1 / (2 - 2)')), e => e instanceof EvalError && e.message === 'division by zero' && e.col === 3)",
      "})",
      "",
      "test('fold and print', () => {",
      "  assert.equal(print(fold(parse('x * (2 + 3 - 4)'))), 'x')",
      "  assert.equal(print(fold(parse('(a - (b - c)) * (1 + 1)'))), '(a - (b - c)) * 2')",
      "  assert.equal(print(fold(parse('-(2 * 3) + y / 1'))), '-6 + y')",
      "  assert.equal(print(fold(parse('-(a + b)'))), '-(a + b)')",
      "})",
      "",
      "test('format', () => {",
      "  assert.equal(format(0.1 + 0.2), '0.3')",
      "  assert.equal(format(-0), '0')",
      "})"),
    "packages/exprparse/CHANGELOG.md": l(
      "# Changelog",
      "",
      "## 1.3.0",
      "",
      "- `parseLine` understands `# comments` and returns `null` for blank and comment lines.",
      "",
      "## 1.2.0",
      "",
      "- Function calls with any number of arguments.",
      "",
      "## 1.1.0",
      "",
      "- Numbers may start with a dot (`.5`).",
      "",
      "## 1.0.0",
      "",
      "- First release."),
    "packages/exprparse/README.md": l(
      "# exprparse",
      "",
      "```js",
      "const { parse, parseLine, tokenize, ParseError } = require('exprparse')",
      "parse('1 + 2 * x')            // AST",
      "parseLine('let r = 2 * pi')   // { kind: 'let', name: 'r', expr: AST }",
      "parseLine('r / 2')            // { kind: 'expr', expr: AST }",
      "parseLine('  # note')         // null (blank lines too)",
      "```",
      "",
      "## grammar",
      "",
      "```",
      "line    := 'let' IDENT '=' expr | expr",
      "expr    := term (('+' | '-') term)*",
      "term    := unary (('*' | '/' | '%') unary)*",
      "unary   := '-' unary | primary",
      "primary := NUMBER | IDENT | IDENT '(' expr (',' expr)* ')' | '(' expr ')'",
      "```",
      "",
      "All binary operators are left-associative. Spaces and tabs are ignored.",
      "",
      "## AST",
      "",
      "Every node carries `col`, the 1-based column of the token that starts it (for binary nodes: the operator).",
      "",
      "| node | fields |",
      "| --- | --- |",
      "| `num` | `value` (a JS number) |",
      "| `var` | `name` |",
      "| `neg` | `arg` |",
      "| `binary` | `op` (`'+' '-' '*' '/' '%'`), `left`, `right` |",
      "| `call` | `name`, `args` (array) |",
      "",
      "## errors",
      "",
      "`ParseError` has `message` and `col` (1-based column in the input string):",
      "",
      "- `unexpected character 'C'`",
      "- `bad number 'TEXT'` (e.g. `1.2.3`)",
      "- `unexpected token 'TEXT'` (the token's text, e.g. `')'`)",
      "- `unexpected end of input` (col is one past the last character)",
      "- `expected 'TEXT'` when a required token is missing (e.g. `expected ')'`, `expected '='`); col is that of the token found instead"),
    "packages/exprparse/index.js": l(
      "'use strict'",
      "",
      "class ParseError extends Error {",
      "  constructor(message, col) {",
      "    super(message)",
      "    this.name = 'ParseError'",
      "    this.col = col",
      "  }",
      "}",
      "",
      "const OPS = '+-*/%(),='",
      "",
      "function tokenize(src) {",
      "  const toks = []",
      "  let i = 0",
      "  while (i < src.length) {",
      "    const c = src[i]",
      "    if (c === ' ' || c === '\\t') { i++; continue }",
      "    const col = i + 1",
      "    if (/[0-9.]/.test(c)) {",
      "      let j = i",
      "      while (j < src.length && /[0-9.]/.test(src[j])) j++",
      "      const text = src.slice(i, j)",
      "      if (!/^(\\d+\\.?\\d*|\\.\\d+)$/.test(text)) throw new ParseError(\"bad number '\" + text + \"'\", col)",
      "      toks.push({ type: 'num', value: Number(text), text, col })",
      "      i = j",
      "      continue",
      "    }",
      "    if (/[A-Za-z_]/.test(c)) {",
      "      let j = i",
      "      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++",
      "      const text = src.slice(i, j)",
      "      toks.push({ type: 'ident', text, col })",
      "      i = j",
      "      continue",
      "    }",
      "    if (OPS.includes(c)) {",
      "      toks.push({ type: 'op', text: c, col })",
      "      i++",
      "      continue",
      "    }",
      "    throw new ParseError(\"unexpected character '\" + c + \"'\", col)",
      "  }",
      "  toks.push({ type: 'eof', text: '', col: src.length + 1 })",
      "  return toks",
      "}",
      "",
      "const PREC = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2 }",
      "",
      "function parseTokens(toks) {",
      "  let p = 0",
      "  const at = text => toks[p].type === 'op' && toks[p].text === text",
      "  const fail = t => {",
      "    throw new ParseError(t.type === 'eof' ? 'unexpected end of input' : \"unexpected token '\" + t.text + \"'\", t.col)",
      "  }",
      "  const expect = text => {",
      "    if (!at(text)) {",
      "      if (toks[p].type === 'eof') fail(toks[p])",
      "      throw new ParseError(\"expected '\" + text + \"'\", toks[p].col)",
      "    }",
      "    return toks[p++]",
      "  }",
      "",
      "  function expr(minPrec) {",
      "    let left = unary()",
      "    while (toks[p].type === 'op' && PREC[toks[p].text] >= minPrec) {",
      "      const op = toks[p++]",
      "      const right = expr(PREC[op.text] + 1)",
      "      left = { type: 'binary', op: op.text, left, right, col: op.col }",
      "    }",
      "    return left",
      "  }",
      "",
      "  function unary() {",
      "    if (at('-')) {",
      "      const t = toks[p++]",
      "      return { type: 'neg', arg: unary(), col: t.col }",
      "    }",
      "    return primary()",
      "  }",
      "",
      "  function primary() {",
      "    const t = toks[p]",
      "    if (t.type === 'num') { p++; return { type: 'num', value: t.value, col: t.col } }",
      "    if (t.type === 'ident') {",
      "      p++",
      "      if (at('(')) {",
      "        p++",
      "        const args = [expr(1)]",
      "        while (at(',')) { p++; args.push(expr(1)) }",
      "        expect(')')",
      "        return { type: 'call', name: t.text, args, col: t.col }",
      "      }",
      "      return { type: 'var', name: t.text, col: t.col }",
      "    }",
      "    if (at('(')) {",
      "      p++",
      "      const e = expr(1)",
      "      expect(')')",
      "      return e",
      "    }",
      "    fail(t)",
      "  }",
      "",
      "  return {",
      "    expr() {",
      "      const e = expr(1)",
      "      if (toks[p].type !== 'eof') fail(toks[p])",
      "      return e",
      "    },",
      "    line() {",
      "      if (toks[p].type === 'ident' && toks[p].text === 'let' && toks[p + 1].type === 'ident') {",
      "        p++",
      "        const name = toks[p++].text",
      "        expect('=')",
      "        return { kind: 'let', name, expr: this.expr() }",
      "      }",
      "      return { kind: 'expr', expr: this.expr() }",
      "    },",
      "  }",
      "}",
      "",
      "function parse(src) {",
      "  return parseTokens(tokenize(src)).expr()",
      "}",
      "",
      "function parseLine(src) {",
      "  const trimmed = src.trim()",
      "  if (trimmed === '' || trimmed.startsWith('#')) return null",
      "  return parseTokens(tokenize(src)).line()",
      "}",
      "",
      "module.exports = { parse, parseLine, tokenize, ParseError }"),
    "packages/exprparse/package.json": l(
      "{",
      "  \"name\": \"exprparse\",",
      "  \"version\": \"1.3.0\",",
      "  \"description\": \"Tokenizer and parser for the calc expression language\",",
      "  \"main\": \"index.js\",",
      "  \"license\": \"MIT\"",
      "}"),
    "packages/exprparse/test/parse.test.js": l(
      "'use strict'",
      "const test = require('node:test')",
      "const assert = require('node:assert')",
      "const { parse, parseLine, ParseError } = require('..')",
      "",
      "const strip = n => JSON.parse(JSON.stringify(n, (k, v) => (k === 'col' ? undefined : v)))",
      "",
      "test('precedence and associativity', () => {",
      "  assert.deepEqual(strip(parse('1 - 2 - 3')), { type: 'binary', op: '-', left: { type: 'binary', op: '-', left: { type: 'num', value: 1 }, right: { type: 'num', value: 2 } }, right: { type: 'num', value: 3 } })",
      "  assert.deepEqual(strip(parse('-a * b')), { type: 'binary', op: '*', left: { type: 'neg', arg: { type: 'var', name: 'a' } }, right: { type: 'var', name: 'b' } })",
      "})",
      "",
      "test('calls and let', () => {",
      "  assert.deepEqual(strip(parseLine('let m = max(1, x)')), { kind: 'let', name: 'm', expr: { type: 'call', name: 'max', args: [{ type: 'num', value: 1 }, { type: 'var', name: 'x' }] } })",
      "  assert.equal(parseLine('   '), null)",
      "  assert.equal(parseLine('# hi'), null)",
      "})",
      "",
      "test('errors carry columns', () => {",
      "  assert.throws(() => parse('1 + )'), e => e instanceof ParseError && e.message === \"unexpected token ')'\" && e.col === 5)",
      "  assert.throws(() => parse('(1 + 2'), e => e.message === 'unexpected end of input' && e.col === 7)",
      "  assert.throws(() => parse('2 $ 3'), e => e.message === \"unexpected character '$'\" && e.col === 3)",
      "})"),
    "scripts/check-versions.js": l(
      "'use strict'",
      "// Checks that every workspace dependency range is satisfied by the workspace package's own version.",
      "// Only caret ranges are used in this repo: ^X.Y.Z means >=X.Y.Z <(X+1).0.0 (for X >= 1).",
      "const fs = require('node:fs')",
      "const path = require('node:path')",
      "",
      "const root = path.join(__dirname, '..', 'packages')",
      "const pkgs = {}",
      "for (const dir of fs.readdirSync(root)) {",
      "  const file = path.join(root, dir, 'package.json')",
      "  if (fs.existsSync(file)) { const p = JSON.parse(fs.readFileSync(file, 'utf8')); pkgs[p.name] = p }",
      "}",
      "const parse = v => v.split('.').map(Number)",
      "function satisfies(version, range) {",
      "  const m = /^\\^(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(range)",
      "  if (!m) return false",
      "  const [a, b, c] = parse(version)",
      "  const [x, y, z] = m.slice(1).map(Number)",
      "  if (a !== x) return false",
      "  return b > y || (b === y && c >= z)",
      "}",
      "let bad = 0",
      "for (const p of Object.values(pkgs)) {",
      "  for (const [dep, range] of Object.entries(p.dependencies || {})) {",
      "    if (!pkgs[dep]) continue",
      "    const okay = satisfies(pkgs[dep].version, range)",
      "    console.log((okay ? 'ok   ' : 'FAIL ') + p.name + ' -> ' + dep + ' ' + range + ' (workspace has ' + pkgs[dep].version + ')')",
      "    if (!okay) bad++",
      "  }",
      "}",
      "process.exit(bad ? 1 : 0)"),
  },
  prompt: 'FEATURE.md is a feature request from the analytics team for this workspace (three packages: exprparse, exprfold and the calc CLI). Implement all of it across the packages, including the release part. Keep the existing behaviour working.',
  verify: ({ cwd }) => graded('hidden', hidden(mlHidden, { ws: cwd, inputs: mlInputs, release: mlRelease }, { timeout: 300000 })),
}

// =====================================================================================================
export const frontierCases = [sqlCase, regexCase, interpCase, diffCase, asyncCase, multilibCase]
