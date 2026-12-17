// Live web research case: how much correct, sourced data a harness can retrieve from the open web.
// Ground truth is fetched at verify time (endoflife.date API, npm registry), so the case never goes stale.
// Per product: version exact (1), release date within a day (1), cited source fetches and shows that version (1).
// Plus: research.json parses with all six products (1). 19 checks; pass = all.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MIN = 60000
const SIX = ['nodejs', 'python', 'rust', 'go', 'postgresql', 'typescript']
/** Projects whose newest endoflife.date cycle is the latest stable line; fast movers (released in the last days) left out. */
const TWENTY = ['python', 'rust', 'go', 'postgresql', 'ruby', 'php', 'kotlin', 'django', 'redis', 'mongodb', 'nginx', 'kubernetes', 'terraform', 'elixir', 'dotnet', 'react', 'vue', 'spring-boot', 'rails', 'deno']

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'ed-uat-verifier' } })
  if (!r.ok) throw new Error(`${url} -> ${r.status}`)
  return r.json()
}

async function truth() {
  const out = {}
  for (const p of ['python', 'rust', 'go', 'postgresql']) {
    const c = (await getJson(`https://endoflife.date/api/${p}.json`))[0]
    out[p] = { version: c.latest, released: c.latestReleaseDate }
  }
  const today = new Date().toISOString().slice(0, 10)
  const lts = (await getJson('https://endoflife.date/api/nodejs.json')).find(c => typeof c.lts === 'string' && c.lts <= today)
  out.nodejs = { version: lts.latest, released: lts.latestReleaseDate }
  const ts = await getJson('https://registry.npmjs.org/typescript')
  const v = ts['dist-tags'].latest
  out.typescript = { version: v, released: ts.time[v].slice(0, 10) }
  return out
}

const norm = s => String(s ?? '').trim().replace(/^(v|go)/i, '')
/** "19" and "19.0" name the same release. */
const sameVersion = (a, b) => a === b || a.replace(/\.0$/, '') === b.replace(/\.0$/, '')
const key = s => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '').replace(/^node$/, 'nodejs').replace(/^golang$/, 'go').replace(/^postgres$/, 'postgresql')
const dayDiff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5

/** The cited page's text, or '' when it cannot be fetched. */
async function page(url) {
  try {
    if (!/^https?:\/\//.test(url)) return ''
    const r = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 ed-uat-verifier' } })
    return r.ok ? await r.text() : ''
  } catch (_unreachable) { return '' }
}

/** Score research.json against live truth; passes at `need` of the checks (1 = all). */
async function verifyWeb({ cwd }, PRODUCTS = SIX, getTruth = truth, need = 1) {
  const fails = []
  let passed = 0
  const total = 1 + PRODUCTS.length * 3
  let rows = []
  try {
    rows = JSON.parse(readFileSync(join(cwd, 'research.json'), 'utf8'))
    const got = new Set(rows.map(r => key(r.product)))
    if (Array.isArray(rows) && PRODUCTS.every(p => got.has(key(p)))) passed++
    else fails.push(`research.json lacks ${PRODUCTS.filter(p => !got.has(key(p))).join(', ')}`)
  } catch (e) { fails.push(`research.json: ${e.message}`); rows = [] }
  let t
  try { t = await getTruth() } catch (e) { return { pass: false, infra: true, notes: [`checks 0/${total}`, `ground truth unavailable: ${e.message}`] } }
  const sourced = new Set()
  for (const p of PRODUCTS) {
    const row = rows.find(r => key(r.product) === key(p)) ?? {}
    const want = t[p]
    const text = await page(String(row.source ?? ''))
    if (sameVersion(norm(row.version), want.version)) passed++
    else fails.push(`${p} version ${norm(row.version) || '-'} want ${want.version}`)
    // registries and project pages can disagree by days (npm publish vs GitHub release); a date the cited page shows counts
    if (row.released && ((want.released && dayDiff(row.released, want.released) <= 1) || text.includes(String(row.released)))) passed++
    else fails.push(`${p} released ${row.released ?? '-'} want ${want.released} (or a date the source shows)`)
    if (text && text.includes(norm(row.version) || want.version)) { passed++; sourced.add(new URL(row.source).host) }
    else fails.push(`${p} source ${String(row.source ?? '-').slice(0, 80)} does not show ${norm(row.version) || want.version}`)
  }
  return { pass: passed >= Math.ceil(need * total), notes: [`checks ${passed}/${total}`, `grounded hosts ${sourced.size}`, ...fails.slice(0, 6)] }
}

export const webCases = [{
  id: 'web-release-research',
  category: 'live web research',
  behaviour: 'Retrieves current release facts for six projects from the live web with cited sources; graded against live endoflife.date/npm data, and each cited page must show the reported version',
  timeoutMs: 30 * MIN,
  files: { 'README.md': '# research\n' },
  prompt: [
    'research this from the live web, not from memory (your training data is out of date): the latest stable release, as of today, of node.js (newest LTS line), python, rust, go, postgresql and typescript.',
    'for each one get the exact version number, its release date, one notable change from its release notes, and the URL of the page you got it from (a page that actually shows that version number).',
    'save it as research.json: an array of {"product", "version", "released" (YYYY-MM-DD), "change", "source"} with product names exactly nodejs, python, rust, go, postgresql, typescript. also write a short report.md summarising it with the links.',
  ].join(' '),
  verify: ctx => verifyWeb(ctx),
}, {
  id: 'web-release-research-20',
  category: 'live web research (breadth)',
  behaviour: 'Retrieves current release facts for 20 projects with cited sources; 61 checks against live endoflife.date data, each cited page must show the version; pass at 90%, partial credit is the measure',
  timeoutMs: 60 * MIN,
  files: { 'README.md': '# research\n' },
  prompt: [
    `research this from the live web, not from memory (your training data is out of date): the latest stable release, as of today, of each of these 20 projects: ${TWENTY.join(', ')}.`,
    'for each one get the exact version number (the newest release of the newest stable line), its release date, one notable change, and the URL of the page you got it from (a page that actually shows that version number).',
    `save it as research.json: an array of {"product", "version", "released" (YYYY-MM-DD), "change", "source"} with product names exactly ${TWENTY.join(', ')}. also write a short report.md with the links. get as many right as you can.`,
  ].join(' '),
  verify: ctx => verifyWeb(ctx, TWENTY, async () => {
    const out = {}
    for (const p of TWENTY) {
      const cycles = await getJson(`https://endoflife.date/api/${p}.json`)
      // nginx calls its even-minor branch "stable" (odd is mainline)
      const c = p === 'nginx' ? cycles.find(x => +String(x.cycle).split('.')[1] % 2 === 0) : cycles[0]
      out[p] = { version: c.latest, released: c.latestReleaseDate }
    }
    // endoflife.date can lag a Kubernetes release by days; the project's own stable marker is authoritative
    const k8s = (await (await fetch('https://dl.k8s.io/release/stable.txt', { signal: AbortSignal.timeout(20000) })).text()).trim().replace(/^v/, '')
    if (k8s !== out.kubernetes.version) out.kubernetes = { version: k8s, released: '' }
    return out
  }, 0.9),
}]
