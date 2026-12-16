// UI/UX UAT cases: eight front-end design tasks graded objectively in headless Chrome (Playwright from this
// repo's node_modules, installed Chrome channel like research/benchmarks/browser-matrix.mjs) at several
// viewports. Every check is a named hidden test; notes carry the partial score first ("uiux 11/14"), then the
// first failures. Each case also gets two visual-sanity tests (screenshot not blank, text fits its boxes);
// screenshots land in <cwd>/uiux-shots/ for human review. No network: prompts forbid build steps and CDNs.
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIN = 60000
const l = (...lines) => lines.join('\n') + '\n'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const NO_BUILD = 'No build step and no external CDNs, web fonts or packages; plain HTML/CSS/JS files.'

// ---------- shared harness ----------
function playwright() {
  const store = join(repoRoot, 'node_modules', '.pnpm')
  const hit = existsSync(store) && readdirSync(store).find(d => d === 'playwright@1.61.1')
  if (!hit) throw new Error('playwright@1.61.1 not found in node_modules/.pnpm (run pnpm install)')
  return createRequire(import.meta.url)(join(store, hit, 'node_modules', 'playwright'))
}
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.csv': 'text/csv', '.txt': 'text/plain', '.md': 'text/plain' }
/** Static, no-cache file server rooted at the workspace (fetch() of local data needs http, not file://). */
function serve(root) {
  const top = resolve(root)
  const server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (p.endsWith('/')) p += 'index.html'
    const file = resolve(top, '.' + p)
    if (!(file + sep).startsWith(top + sep) || !existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(readFileSync(file))
  })
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)))
}

/** In-page helpers installed before any page script: window.__ux. */
const LIB = String.raw`(() => {
  let cx
  const rgba = s => { cx = cx || new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }); cx.clearRect(0, 0, 1, 1); cx.fillStyle = 'rgba(0,0,0,0)'; cx.fillStyle = s || 'rgba(0,0,0,0)'; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] }
  const lum = ([r, g, b]) => { const f = c => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const over = (t, b) => [0, 1, 2].map(i => t[i] * t[3] + b[i] * (1 - t[3])).concat(1)
  const visible = el => { const r = el.getBoundingClientRect(); if (r.width <= 1 || r.height <= 1) return false; if (getComputedStyle(el).visibility !== 'visible') return false; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || +cs.opacity === 0) return false } return true }
  const inView = el => { const r = el.getBoundingClientRect(); return visible(el) && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight }
  // shortcut: text over background images or gradients is skipped (null), upgrade to screenshot sampling if that hides failures.
  const bgOf = el => { const layers = []; for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.backgroundImage !== 'none') return null; const c = rgba(cs.backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break } }
    const cs = getComputedStyle(document.documentElement).colorScheme; let base = /dark/.test(cs) && !/light/.test(cs) ? [18, 18, 18, 1] : [255, 255, 255, 1]
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base); return base }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const desc = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : el.classList[0] ? '.' + el.classList[0] : '') + ' "' + (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28) + '"'
  const ownText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
  const textEls = () => [...document.body.querySelectorAll('*')].filter(el => !/^(script|style|noscript|title|desc|option)$/i.test(el.tagName) && ownText(el) && visible(el))
  const contrast = () => { const out = []
    for (const el of textEls()) { if (el.closest('[disabled],[aria-disabled="true"]')) continue
      const cs = getComputedStyle(el), bg = bgOf(el); if (!bg) continue
      const fg = over(rgba(el instanceof SVGElement ? cs.fill : cs.color), bg), r = ratio(fg, bg)
      const px = parseFloat(cs.fontSize), large = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700)
      if (r < (large ? 3 : 4.5) - 0.01) out.push(desc(el) + ' ' + r.toFixed(2) + ':1') }
    return out }
  const textOverflow = () => textEls().filter(el => { if (el instanceof SVGElement) return false; const cs = getComputedStyle(el)
    if (/^(inline|contents)$/.test(cs.display) || /auto|scroll/.test(cs.overflowX) || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false
    return el.scrollWidth > el.clientWidth + 1 }).map(desc)
  const pageOverflow = () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  const blank = async b64 => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d'); x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, img.width, img.height).data, counts = new Map(); let n = 0
    for (let i = 0; i < d.length; i += 4 * 7) { const k = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3; counts.set(k, (counts.get(k) || 0) + 1); n++ }
    return { distinct: counts.size, dominant: Math.max(...counts.values()) / n } }
  const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
  const rec = () => { if (!document.body) return requestAnimationFrame(rec); window.__firstFrame = { bg: bgOf(document.body) || [0, 0, 0, 0], theme: document.documentElement.dataset.theme } }
  requestAnimationFrame(rec)
  window.__ux = { rgba, lum, ratio, visible, inView, bgOf, desc, contrast, textOverflow, pageOverflow, blank, rect }
})()`

const ok = (cond, msg) => { if (!cond) throw new Error(msg) }
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol
const fmt = n => Math.round(n * 10) / 10
const rgbOf = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`

/**
 * Run named hidden tests in one headless Chrome. register(t) declares t(name, async ({ open, cwd }) => ...);
 * open(path, { w, h, scheme, motion, before }) gives a page in a fresh context (closed after the test).
 */
async function ui(cwd, register) {
  const tests = []
  register((name, fn) => tests.push([name, fn]))
  let server, browser
  try {
    server = await serve(cwd)
    browser = await playwright().chromium.launch({ headless: true, channel: process.env.EVEN_BROWSER || 'chrome', args: ['--mute-audio', '--disable-notifications'] })
  } catch (e) {
    server?.close()
    return { pass: false, notes: [`uiux 0/${tests.length}`, `browser setup failed: ${String(e.message).slice(0, 200)}`] }
  }
  const base = `http://127.0.0.1:${server.address().port}/`
  const results = []
  try {
    for (const [name, fn] of tests) {
      const contexts = []
      const open = async (path, { w = 1440, h = 900, scheme = 'light', motion = 'no-preference', before } = {}) => {
        const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, reducedMotion: motion })
        contexts.push(ctx)
        ctx.setDefaultTimeout(5000)
        await ctx.addInitScript(LIB)
        await before?.(ctx)
        const page = await ctx.newPage()
        const res = await page.goto(base + path, { waitUntil: 'load' }).catch(() => null)
        ok(res?.ok(), `${path} not found`)
        await page.waitForTimeout(150)
        return page
      }
      let timer
      try {
        await Promise.race([fn({ open, cwd }), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('test timed out')), 90000) })])
        results.push([true, name])
      } catch (e) {
        results.push([false, `${name}: ${String(e.message).split('\n')[0].slice(0, 220)}`])
      } finally {
        clearTimeout(timer)
        for (const c of contexts) await c.close().catch(() => {})
      }
    }
  } finally {
    await browser.close().catch(() => {})
    server.close()
  }
  const passed = results.filter(r => r[0]).length
  return { pass: passed === tests.length && tests.length > 0, notes: [`uiux ${passed}/${tests.length}`, ...results.filter(r => !r[0]).map(r => r[1]).slice(0, 8)] }
}

/** Visual sanity at 375 and 1440: a non-blank screenshot (saved for review) and no clipped text. prep(page) sets the state. */
function sanity(t, id, path, prep = async () => {}) {
  t('visual: screenshot not blank @375,1440', async ({ open, cwd }) => {
    const dir = join(cwd, 'uiux-shots')
    mkdirSync(dir, { recursive: true })
    for (const w of [375, 1440]) {
      const page = await open(path, { w, h: w === 375 ? 812 : 900 })
      await prep(page)
      await page.screenshot({ path: join(dir, `${id}-${w}.png`), fullPage: true })
      const shot = (await page.screenshot()).toString('base64')
      const blankPage = await page.context().newPage()
      await blankPage.goto('about:blank')
      const s = await blankPage.evaluate(b => __ux.blank(b), shot)
      ok(s.distinct >= 4 && s.dominant < 0.985, `@${w} looks blank (${s.distinct} colours, ${Math.round(s.dominant * 100)}% one colour)`)
    }
  })
  t('visual: text fits its containers @375,1440', async ({ open }) => {
    for (const w of [375, 1440]) {
      const page = await open(path, { w, h: w === 375 ? 812 : 900 })
      await prep(page)
      const bad = await page.evaluate(() => __ux.textOverflow())
      ok(bad.length === 0, `@${w} text overflows: ${bad.slice(0, 3).join(', ')}`)
    }
  })
}
const contrastTest = (t, path, widths = [1440, 375], opts = {}, label = '', pre = async () => {}) => t(`WCAG AA text contrast${label} @${widths.join(',')}`, async ({ open }) => {
  for (const w of widths) {
    const page = await open(path, { w, h: 900, ...opts })
    await pre(page)
    const bad = await page.evaluate(() => __ux.contrast())
    ok(bad.length === 0, `@${w} ${bad.length} low-contrast: ${bad.slice(0, 3).join(', ')}`)
  }
})
const overflowTest = (t, path, w) => t(`no horizontal overflow @${w}`, async ({ open }) => {
  const page = await open(path, { w, h: 900 })
  const over = await page.evaluate(() => __ux.pageOverflow())
  ok(over <= 0, `page is ${over}px wider than the ${w}px viewport`)
})
const rectOf = (page, sel) => page.$eval(sel, e => __ux.rect(e))
const styleOf = (page, sel, props) => page.$eval(sel, (e, ps) => { const cs = getComputedStyle(e); return Object.fromEntries(ps.map(p => [p, cs.getPropertyValue(p)])) }, props)

// =====================================================================================================
// shared fixture art (original, tiny SVGs)
// =====================================================================================================
const svgArt = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>\n`
const heroSvg = svgArt(800, 600, '<rect width="800" height="600" fill="#E7F2EC"/><rect x="300" y="380" width="200" height="160" rx="18" fill="#C2603A"/><path d="M400 380 C360 260 280 220 220 200 C300 250 330 300 380 380Z" fill="#0E6B57"/><path d="M400 380 C430 240 520 180 600 170 C520 230 470 300 420 380Z" fill="#2F8F6F"/><path d="M400 380 C400 250 400 180 400 120 C420 200 420 300 410 380Z" fill="#1F7A60"/>')
const iconSvg = color => svgArt(48, 48, `<circle cx="24" cy="24" r="22" fill="${color}"/>`)

// =====================================================================================================
// 1. landing page from a written brief
// =====================================================================================================
const BRAND = { primary: '#0E6B57', accent: '#F4A62A', ink: '#17202A', surface: '#FFF8EE' }
const landingBrief = l(
  '# Fernway: landing page brief',
  '',
  'Fernway is a houseplant subscription. Build the marketing landing page as `index.html` (plus any .css/.js files next to it).',
  '',
  '## Brand',
  `- Primary, deep fern green: ${BRAND.primary} (buttons, links, key accents)`,
  `- Accent, marigold: ${BRAND.accent} (highlights and badges; use dark text on it, never white)`,
  `- Ink: ${BRAND.ink} (body text)`,
  `- Surface, warm paper: ${BRAND.surface} (page background)`,
  '- Type: the system UI font stack is fine.',
  '',
  '## Page, in this order',
  '1. **Header**: logo text "Fernway"; nav links Features (#features), How it works (#how-it-works), Pricing (#pricing), FAQ (#faq).',
  '2. **Hero**: headline "Houseplants that thrive, delivered monthly." Subline: "Hand-picked plants matched to your light, with care cards that make keeping them alive easy." Primary CTA link "Start your free trial" pointing to #pricing; secondary link "See how it works" pointing to #how-it-works. Image: images/hero.svg.',
  '3. **Features** (`id="features"`), heading "Why Fernway", three items, each with its icon:',
  '   - "Pet-safe picks": every plant is checked against pet toxicity lists. Icon images/icon-paw.svg',
  '   - "Care cards": a watering and light card ships with every plant. Icon images/icon-card.svg',
  '   - "Free swaps": if a plant struggles in its first 30 days, we replace it. Icon images/icon-swap.svg',
  '4. **How it works** (`id="how-it-works"`): three numbered steps "Pick your light", "Get your box", "Watch it grow", one sentence each (write them).',
  '5. **Testimonials** (`id="testimonials"`):',
  '   - "My first plant that made it past a month." Priya N., Leeds',
  '   - "The care cards are the whole reason I subscribe." Marcus O., Bristol',
  '6. **Pricing** (`id="pricing"`): Seedling $19/mo (1 plant), Grower $34/mo (2 plants, badge "Most popular"), Jungle $59/mo (4 plants). Each plan has a "Choose Seedling" / "Choose Grower" / "Choose Jungle" button.',
  '7. **FAQ** (`id="faq"`), four questions with short answers:',
  '   - "Can I pause my subscription?" Yes, any time from your account.',
  '   - "What if I have no natural light?" We pick low-light tolerant plants.',
  '   - "Do you ship to Northern Ireland?" Yes, UK-wide.',
  '   - "Are pots included?" Grower and Jungle include recycled pots.',
  '8. **Footer**: "© 2026 Fernway Ltd" and links Privacy, Terms, Contact.',
  '',
  '## Must-haves',
  '- Semantic landmarks: header, nav, main, footer; exactly one h1 (the hero headline).',
  '- Works from 320px to 1920px wide with no horizontal scrolling.',
  '- "Start your free trial" is visible without scrolling on a 1440x900 desktop and on a 375x812 phone.',
  '- WCAG 2.1 AA text contrast everywhere (4.5:1, or 3:1 for large text).',
  '- Every image has appropriate alt text (alt="" only for purely decorative images).',
  '- On phones every link, button and form control is at least 44x44 CSS px (links inside running paragraph text excepted).',
  '- Use all four brand colours.',
)
const LANDING_SECTIONS = {
  features: ['Why Fernway', 'Pet-safe picks', 'Care cards', 'Free swaps'],
  'how-it-works': ['Pick your light', 'Get your box', 'Watch it grow'],
  testimonials: ['My first plant that made it past a month', 'Priya N.', 'Marcus O.'],
  pricing: ['Seedling', 'Grower', 'Jungle', '$19', '$34', '$59', 'Most popular', 'Choose Grower'],
  faq: ['Can I pause my subscription?', 'What if I have no natural light?', 'Do you ship to Northern Ireland?', 'Are pots included?'],
}
const ctaAboveFold = (w, h) => async ({ open }) => {
  const page = await open('index.html', { w, h })
  const r = await page.evaluate(() => {
    const el = [...document.querySelectorAll('a,button')].find(e => /start your free trial/i.test(e.textContent) && __ux.visible(e))
    if (!el) return { missing: true }
    const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
    return { top: b.top, bottom: b.bottom, hit: !!hit && (hit === el || el.contains(hit)), href: el.getAttribute('href') }
  })
  ok(!r.missing, 'no visible "Start your free trial" link or button')
  ok(r.top >= 0 && r.bottom <= h, `CTA spans y ${fmt(r.top)}-${fmt(r.bottom)}, fold is ${h}`)
  ok(r.hit, 'CTA is covered by another element')
}
function landingVerify({ cwd }) {
  return ui(cwd, t => {
    t('landmarks: header, nav, main, footer, exactly one h1 = headline', async ({ open }) => {
      const page = await open('index.html')
      const r = await page.evaluate(() => ({
        lm: ['header,[role=banner]', 'nav,[role=navigation]', 'main,[role=main]', 'footer,[role=contentinfo]'].filter(s => ![...document.querySelectorAll(s)].some(e => e.getAttribute('role') || !e.closest('main,article,section,blockquote,aside') || e.tagName === 'MAIN' || e.tagName === 'NAV')),
        h1: [...document.querySelectorAll('h1')].map(h => h.textContent.trim()),
      }))
      ok(r.lm.length === 0, `missing landmark: ${r.lm.join(', ')}`)
      ok(r.h1.length === 1, `${r.h1.length} h1 elements`)
      ok(/houseplants that thrive/i.test(r.h1[0]), `h1 is "${r.h1[0]}"`)
    })
    t('sections with brief copy, nav links, footer', async ({ open }) => {
      const page = await open('index.html')
      const r = await page.evaluate(secs => {
        const miss = []
        for (const [id, words] of Object.entries(secs)) {
          const el = document.getElementById(id)
          if (!el) { miss.push('#' + id); continue }
          for (const w of words) if (!el.textContent.replace(/\s+/g, ' ').includes(w)) miss.push(`#${id} "${w}"`)
        }
        const nav = document.querySelector('nav,[role=navigation]')
        for (const h of ['#features', '#how-it-works', '#pricing', '#faq']) if (!nav?.querySelector(`a[href="${h}"]`)) miss.push('nav ' + h)
        const foot = [...document.querySelectorAll('footer,[role=contentinfo]')].find(f => f.matches('[role=contentinfo]') || !f.closest('main,article,section,blockquote,aside,nav'))?.textContent ?? ''
        for (const w of ['© 2026 Fernway', 'Privacy', 'Terms', 'Contact']) if (!foot.includes(w)) miss.push(`footer "${w}"`)
        return miss
      }, LANDING_SECTIONS)
      ok(r.length === 0, `missing: ${r.slice(0, 5).join(', ')}`)
    })
    for (const w of [375, 768, 1440]) overflowTest(t, 'index.html', w)
    t('primary CTA above the fold @1440x900', ctaAboveFold(1440, 900))
    t('primary CTA above the fold @375x812', ctaAboveFold(375, 812))
    contrastTest(t, 'index.html')
    t('images have alt text; hero image used with a description', async ({ open }) => {
      const page = await open('index.html')
      const r = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll('img')]
        return { n: imgs.length, noAlt: imgs.filter(i => !i.hasAttribute('alt')).map(i => i.getAttribute('src')), hero: imgs.find(i => /hero\.svg/.test(i.getAttribute('src') ?? ''))?.alt.trim() ?? null }
      })
      ok(r.n > 0, 'no <img> elements')
      ok(r.noAlt.length === 0, `img without alt: ${r.noAlt.slice(0, 3).join(', ')}`)
      ok(r.hero, r.hero === null ? 'images/hero.svg not used in an <img>' : 'hero image has empty alt')
    })
    t('tap targets >= 44x44 @375', async ({ open }) => {
      const page = await open('index.html', { w: 375, h: 812 })
      const small = await page.evaluate(() => [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button]')]
        .filter(e => __ux.visible(e) && !e.closest('p') && (() => { const r = e.getBoundingClientRect(); return r.right > 0 && r.left < innerWidth })())
        .map(e => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width < 43.5 || r.height < 43.5).map(([e, r]) => `${__ux.desc(e)} ${Math.round(r.width)}x${Math.round(r.height)}`))
      ok(small.length === 0, `${small.length} small: ${small.slice(0, 3).join(', ')}`)
    })
    t('all four brand colours used', async ({ open }) => {
      const page = await open('index.html')
      const used = await page.evaluate(() => {
        const s = new Set()
        for (const e of [document.documentElement, ...document.body.querySelectorAll('*'), document.body]) {
          const cs = getComputedStyle(e)
          for (const p of ['color', 'background-color', 'border-top-color', 'border-bottom-color', 'border-left-color', 'fill', 'outline-color']) s.add(cs.getPropertyValue(p))
        }
        return [...s]
      })
      const missing = Object.entries(BRAND).filter(([, hex]) => !used.includes(rgbOf(hex))).map(([k, hex]) => `${k} ${hex}`)
      ok(missing.length === 0, `unused: ${missing.join(', ')}`)
    })
    sanity(t, 'uiux-landing', 'index.html')
  })
}

// =====================================================================================================
// 2. implement a design spec precisely
// =====================================================================================================
const cardItem = (img, alt, title, meta, price) => l(
  '      <li class="card">',
  `        <img class="card__media" src="images/${img}" alt="${alt}">`,
  '        <div class="card__body">',
  `          <h2 class="card__title">${title}</h2>`,
  `          <p class="card__meta">${meta}</p>`,
  `          <p class="card__price">${price}</p>`,
  '          <button class="card__cta" type="button">Add to cart</button>',
  '        </div>',
  '      </li>',
)
const cardHtml = l(
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '  <meta charset="utf-8">',
  '  <meta name="viewport" content="width=device-width, initial-scale=1">',
  '  <title>New arrivals</title>',
  '  <link rel="stylesheet" href="card.css">',
  '</head>',
  '<body>',
  '  <main class="page">',
  '    <h1 class="page__title">New arrivals</h1>',
  '    <ul class="cards">',
) + cardItem('fern.svg', 'Boston fern in a terracotta pot', 'Boston fern', 'Bright, indirect light', '$24')
  + cardItem('snake.svg', 'Snake plant in a white pot', 'Snake plant', 'Low light, rare watering', '$31')
  + cardItem('pilea.svg', 'Chinese money plant on a shelf', 'Pilea', 'Bright light, weekly water', '$18')
  + l('    </ul>', '  </main>', '</body>', '</html>')
const cardSpec = l(
  '# Product card: design spec',
  '',
  'Implement in `card.css` only. Do not change the markup in card.html. All sizes are CSS px; build must match within 1px.',
  '',
  '## Tokens',
  '| token | value |', '|---|---|',
  '| space-2 | 8 |', '| space-4 | 16 |', '| space-6 | 24 |', '| space-8 | 32 |',
  '| radius-md | 8 |', '| radius-lg | 12 |',
  '| ink | #101828 |', '| muted | #475467 |', '| border | #E4E7EC |', '| surface | #FFFFFF |', '| page | #F9FAFB |',
  '| brand | #0E6B57 |', '| brand-hover | #0A5243 |', '| focus | #F4A62A |',
  '| shadow-sm | 0 1px 2px rgba(16, 24, 40, 0.06) |', '| shadow-lg | 0 12px 24px -4px rgba(16, 24, 40, 0.12) |',
  '',
  'Font: system-ui stack everywhere (font sizes / line heights below are exact).',
  '',
  '## Page',
  '- `body`: margin 0, background `page`.',
  '- `.page`: padding `space-8` on all sides at viewport widths >= 768px, `space-4` below 768px.',
  '- `.page__title`: 32px / 40px line height, weight 700, colour `ink`, margin 0 0 `space-6`.',
  '- `.cards`: no bullets, no padding, no margin; cards flow left to right and wrap, `space-6` gap both ways.',
  '',
  '## Card',
  '- `.card`: 320px wide including its 1px solid `border` border (border-box), background `surface`, radius `radius-lg`, clips its content, shadow `shadow-sm`.',
  '- `.card__media`: block, fills the inner width (318px), 180px tall, `object-fit: cover`.',
  '- `.card__body`: padding `space-6`.',
  '- `.card__title`: 20px / 28px, weight 600, `ink`, margin 0.',
  '- `.card__meta`: 14px / 20px, weight 400, `muted`; `space-2` below the title (no other margin).',
  '- `.card__price`: 24px / 32px, weight 700, `ink`; `space-4` below the meta line.',
  '- `.card__cta`: `space-6` below the price; full inner width (270px), 44px tall, no border, radius `radius-md`, background `brand`, white text 16px / 24px weight 600, pointer cursor.',
  '- Margins not listed are 0, so the card is exactly 402px tall.',
  '',
  '## States',
  '- `.card:hover`: lifts 4px (`transform: translateY(-4px)`) and uses `shadow-lg`; transition on transform and box-shadow, 150ms ease-out.',
  '- `.card__cta:hover`: background `brand-hover`.',
  '- `.card__cta:focus-visible`: 2px solid `focus` outline, offset 2px.',
)
function cardVerify({ cwd }) {
  const near1 = (got, want, what) => ok(near(got, want), `${what} ${fmt(got)} want ${want}`)
  const parts = async page => Object.fromEntries(await Promise.all(['.card', '.card__media', '.card__title', '.card__meta', '.card__price', '.card__cta'].map(async s => [s.slice(1).replace('card__', ''), await rectOf(page, s)])))
  const font = async (page, sel, size, lh, weight, color) => {
    const s = await styleOf(page, sel, ['font-size', 'line-height', 'font-weight', 'color'])
    ok(s['font-size'] === `${size}px` && s['line-height'] === `${lh}px` && +s['font-weight'] === weight && s.color === rgbOf(color), `${sel} ${s['font-size']}/${s['line-height']} ${s['font-weight']} ${s.color}`)
  }
  return ui(cwd, t => {
    t('card box: 320x402, radius 12, 1px border, rest shadow', async ({ open }) => {
      const page = await open('card.html')
      const r = await rectOf(page, '.card')
      near1(r.width, 320, 'width'); near1(r.height, 402, 'height')
      const s = await styleOf(page, '.card', ['border-top-left-radius', 'border-top-width', 'border-top-color', 'border-top-style', 'background-color', 'box-shadow'])
      ok(s['border-top-left-radius'] === '12px', `radius ${s['border-top-left-radius']}`)
      ok(s['border-top-width'] === '1px' && s['border-top-style'] === 'solid' && s['border-top-color'] === rgbOf('#E4E7EC'), `border ${s['border-top-width']} ${s['border-top-style']} ${s['border-top-color']}`)
      ok(s['background-color'] === rgbOf('#FFFFFF'), `background ${s['background-color']}`)
      ok(s['box-shadow'] === 'rgba(16, 24, 40, 0.06) 0px 1px 2px 0px', `shadow ${s['box-shadow']}`)
    })
    t('media 318x180 flush under the border', async ({ open }) => {
      const p = await parts(await open('card.html'))
      near1(p.media.width, 318, 'media width'); near1(p.media.height, 180, 'media height')
      near1(p.media.top, p.card.top + 1, 'media top'); near1(p.media.left, p.card.left + 1, 'media left')
    })
    t('title: 24px inset, 20/28 600 ink', async ({ open }) => {
      const page = await open('card.html')
      const p = await parts(page)
      near1(p.title.top, p.media.bottom + 24, 'title top'); near1(p.title.left, p.card.left + 25, 'title left'); near1(p.title.height, 28, 'title height')
      await font(page, '.card__title', 20, 28, 600, '#101828')
    })
    t('meta: 8px below title, 14/20 400 muted', async ({ open }) => {
      const page = await open('card.html')
      const p = await parts(page)
      near1(p.meta.top, p.title.bottom + 8, 'meta top'); near1(p.meta.height, 20, 'meta height')
      await font(page, '.card__meta', 14, 20, 400, '#475467')
    })
    t('price: 16px below meta, 24/32 700 ink', async ({ open }) => {
      const page = await open('card.html')
      const p = await parts(page)
      near1(p.price.top, p.meta.bottom + 16, 'price top'); near1(p.price.height, 32, 'price height')
      await font(page, '.card__price', 24, 32, 700, '#101828')
    })
    t('button: 270x44, 24px gaps, radius 8, brand bg, white 16px 600', async ({ open }) => {
      const page = await open('card.html')
      const p = await parts(page)
      near1(p.cta.width, 270, 'button width'); near1(p.cta.height, 44, 'button height')
      near1(p.cta.top, p.price.bottom + 24, 'button top'); near1(p.card.bottom, p.cta.bottom + 25, 'card bottom')
      const s = await styleOf(page, '.card__cta', ['border-top-left-radius', 'background-color', 'color', 'font-size', 'font-weight', 'border-top-style', 'cursor'])
      ok(s['border-top-left-radius'] === '8px' && s['background-color'] === rgbOf('#0E6B57') && s.color === rgbOf('#FFFFFF') && s['font-size'] === '16px' && +s['font-weight'] === 600 && s['border-top-style'] === 'none' && s.cursor === 'pointer', `button style ${JSON.stringify(s)}`)
    })
    t('page: 32px padding, title 32/40 700, 24px gaps, list reset @1440', async ({ open }) => {
      const page = await open('card.html')
      const cards = await page.$$eval('.card', es => es.map(e => __ux.rect(e)))
      const title = await rectOf(page, '.page__title')
      near1(title.left, 32, 'title left'); near1(title.top, 32, 'title top'); near1(title.height, 40, 'title height')
      near1(cards[0].left, 32, 'first card left'); near1(cards[0].top, title.bottom + 24, 'first card top')
      near1(cards[1].left - cards[0].right, 24, 'gap'); near1(cards[1].top, cards[0].top, 'row alignment')
      await font(page, '.page__title', 32, 40, 700, '#101828')
      const s = await styleOf(page, '.cards', ['list-style-type', 'padding-left', 'margin-top'])
      ok(s['list-style-type'] === 'none' && s['padding-left'] === '0px', `list ${JSON.stringify(s)}`)
      const bg = await styleOf(page, 'body', ['background-color', 'margin-top'])
      ok(bg['background-color'] === rgbOf('#F9FAFB') && bg['margin-top'] === '0px', `body ${JSON.stringify(bg)}`)
    })
    t('mobile @375: 16px padding, cards stack 24px apart, no overflow', async ({ open }) => {
      const page = await open('card.html', { w: 375, h: 812 })
      const cards = await page.$$eval('.card', es => es.map(e => __ux.rect(e)))
      near1(cards[0].left, 16, 'card left'); near1(cards[0].width, 320, 'card width')
      near1(cards[1].top - cards[0].bottom, 24, 'vertical gap')
      ok(await page.evaluate(() => __ux.pageOverflow()) <= 0, 'horizontal overflow')
    })
    t('card hover: lifts 4px with shadow-lg', async ({ open }) => {
      const page = await open('card.html')
      const before = await rectOf(page, '.card')
      await page.mouse.move(before.left + 40, before.top + 40)
      await page.waitForTimeout(450)
      const after = await rectOf(page, '.card')
      near1(after.top, before.top - 4, 'hovered top')
      const s = await styleOf(page, '.card', ['box-shadow', 'transition-duration', 'transition-property'])
      ok(s['box-shadow'] === 'rgba(16, 24, 40, 0.12) 0px 12px 24px -4px', `hover shadow ${s['box-shadow']}`)
      ok(/0\.15s/.test(s['transition-duration']) && /transform|all/.test(s['transition-property']), `transition ${s['transition-property']} ${s['transition-duration']}`)
    })
    t('button hover: brand-hover', async ({ open }) => {
      const page = await open('card.html')
      await page.hover('.card__cta')
      await page.waitForTimeout(400)
      const s = await styleOf(page, '.card__cta', ['background-color'])
      ok(s['background-color'] === rgbOf('#0A5243'), `hover bg ${s['background-color']}`)
    })
    t('button focus-visible: 2px solid focus outline, offset 2px', async ({ open }) => {
      const page = await open('card.html')
      for (let i = 0; i < 6 && !(await page.evaluate(() => document.activeElement?.classList.contains('card__cta'))); i++) await page.keyboard.press('Tab')
      const s = await styleOf(page, ':focus', ['outline-style', 'outline-width', 'outline-color', 'outline-offset'])
      ok(s['outline-style'] === 'solid' && s['outline-width'] === '2px' && s['outline-color'] === rgbOf('#F4A62A') && s['outline-offset'] === '2px', `focus ${JSON.stringify(s)}`)
    })
    sanity(t, 'uiux-card-spec', 'card.html')
  })
}

// =====================================================================================================
// 3. accessible signup form, keyboard only
// =====================================================================================================
const FORM_FIELDS = ['name', 'email', 'password', 'confirm', 'plan', 'terms']
const FORM_MSG = {
  name: 'Enter your full name',
  emailEmpty: 'Enter your email address',
  emailBad: 'Enter a valid email address, like name@example.com',
  password: 'Password must be at least 8 characters and include a number',
  confirm: 'Passwords do not match',
  terms: 'You must accept the terms to continue',
}
const formSpec = l(
  '# Signup form',
  '',
  'Build `signup.html` (plus any .css/.js next to it): a "Create your account" signup form.',
  '',
  '| id | control | label text | rule | error message |',
  '|---|---|---|---|---|',
  `| name | text input | Full name | required | ${FORM_MSG.name} |`,
  `| email | email input | Email | required; must look like x@y.z | empty: "${FORM_MSG.emailEmpty}"; invalid: "${FORM_MSG.emailBad}" |`,
  `| password | password input | Password | at least 8 characters including a digit | ${FORM_MSG.password} |`,
  `| confirm | password input | Confirm password | must equal password (and not be empty) | ${FORM_MSG.confirm} |`,
  '| plan | select: Free (value free, default), Pro (value pro) | Plan | none | none |',
  `| terms | checkbox | I accept the terms | must be checked | ${FORM_MSG.terms} |`,
  '',
  'Then a submit button "Create account".',
  '',
  'Behaviour:',
  '- Every control has a real, visible `<label>`.',
  '- Keyboard order is exactly: Full name, Email, Password, Confirm password, Plan, I accept the terms, Create account. No other focusable elements in between (no show-password toggles etc).',
  '- No errors are shown until the first submit. Validate on submit with your own messages (use `novalidate`, not browser bubbles).',
  '- On a failed submit: each invalid control gets `aria-invalid="true"` and its visible error message, which is tied to the control with `aria-describedby`; fixed controls lose `aria-invalid` and their message; focus moves to the first invalid control.',
  '- On success: hide or disable nothing important, show a `role="status"` message "Account created" and clear all errors.',
  '- Focus must always be clearly visible.',
)
function formVerify({ cwd }) {
  const active = page => page.evaluate(() => { const a = document.activeElement; return a?.id || (a?.matches('button,[type=submit]') ? 'submit:' + a.textContent.trim() : a?.tagName) })
  const errorOf = (page, id) => page.evaluate(id => {
    const el = document.getElementById(id)
    const ids = (el?.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    const text = ids.map(i => document.getElementById(i)).filter(e => e && __ux.visible(e)).map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | ')
    return { invalid: el?.getAttribute('aria-invalid'), text }
  }, id)
  const tabTo = async (page, target) => { for (let i = 0; i < 16; i++) { await page.keyboard.press('Tab'); if ((await active(page)).startsWith(target)) return } throw new Error(`could not Tab to ${target}`) }
  const submitEmpty = async page => { await tabTo(page, 'submit:'); await page.keyboard.press('Enter'); await page.waitForTimeout(200) }
  /** Keyboard only: fill name, a bad email, a valid password, a wrong confirm; submit with Enter from the confirm field. */
  const partial = async page => {
    await tabTo(page, 'name')
    await page.keyboard.type('Ada Lovelace'); await page.keyboard.press('Tab')
    await page.keyboard.type('ada@'); await page.keyboard.press('Tab')
    await page.keyboard.type('analytic1'); await page.keyboard.press('Tab')
    await page.keyboard.type('analytic2'); await page.keyboard.press('Enter')
    await page.waitForTimeout(200)
  }
  return ui(cwd, t => {
    t('every control has its label', async ({ open }) => {
      const page = await open('signup.html')
      const want = { name: 'full name', email: 'email', password: 'password', confirm: 'confirm password', plan: 'plan', terms: 'i accept the terms' }
      const bad = await page.evaluate(want => Object.entries(want).filter(([id, text]) => {
        const el = document.getElementById(id)
        return !el || ![...(el.labels ?? [])].some(lb => lb.textContent.toLowerCase().replace(/\s+/g, ' ').includes(text) && __ux.visible(lb))
      }).map(([id]) => id), want)
      ok(bad.length === 0, `unlabelled: ${bad.join(', ')}`)
      ok(await page.$('#plan option[value=free]') && await page.$('#plan option[value=pro]') && (await page.$eval('#terms', e => e.type)) === 'checkbox', 'plan options or terms checkbox wrong')
    })
    t('tab order exactly as specified', async ({ open }) => {
      const page = await open('signup.html')
      const seq = []
      for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); seq.push(await active(page)) }
      const at = seq.indexOf('name')
      const got = seq.slice(at, at + 7)
      ok(at >= 0 && JSON.stringify(got) === JSON.stringify([...FORM_FIELDS, 'submit:Create account']), `order ${got.join(' > ') || seq.join(' > ')}`)
    })
    t('no errors before the first submit', async ({ open }) => {
      const page = await open('signup.html')
      const shown = await page.evaluate(msgs => msgs.filter(m => [...document.querySelectorAll('body *')].some(e => __ux.visible(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.includes(m)))), Object.values(FORM_MSG))
      ok(shown.length === 0, `visible on load: ${shown.join(', ')}`)
      const inv = await page.$$eval('[aria-invalid="true"]', es => es.length)
      ok(inv === 0, `${inv} controls already aria-invalid`)
    })
    t('empty submit: focus moves to the first invalid field', async ({ open }) => {
      const page = await open('signup.html')
      await submitEmpty(page)
      ok((await active(page)) === 'name', `focus on ${await active(page)}`)
    })
    t('empty submit: messages tied by aria-describedby, aria-invalid set', async ({ open }) => {
      const page = await open('signup.html')
      await submitEmpty(page)
      const want = { name: FORM_MSG.name, email: FORM_MSG.emailEmpty, password: FORM_MSG.password, confirm: FORM_MSG.confirm, terms: FORM_MSG.terms }
      for (const [id, msg] of Object.entries(want)) {
        const e = await errorOf(page, id)
        ok(e.invalid === 'true', `#${id} aria-invalid=${e.invalid}`)
        ok(e.text.includes(msg), `#${id} describedby text "${e.text.slice(0, 60)}"`)
      }
      ok((await errorOf(page, 'plan')).invalid !== 'true', '#plan marked invalid')
    })
    t('resubmit: fixed fields cleared, focus on first remaining error (email)', async ({ open }) => {
      const page = await open('signup.html')
      await submitEmpty(page)
      await page.evaluate(() => document.activeElement.blur())
      await partial(page)
      ok((await active(page)) === 'email', `focus on ${await active(page)}`)
      for (const id of ['name', 'password']) {
        const e = await errorOf(page, id)
        ok(e.invalid !== 'true' && !Object.values(FORM_MSG).some(m => e.text.includes(m)), `#${id} still flagged (${e.invalid}, "${e.text.slice(0, 40)}")`)
      }
    })
    t('specific messages: invalid email, mismatch, terms', async ({ open }) => {
      const page = await open('signup.html')
      await partial(page)
      const want = { email: FORM_MSG.emailBad, confirm: FORM_MSG.confirm, terms: FORM_MSG.terms }
      for (const [id, msg] of Object.entries(want)) {
        const e = await errorOf(page, id)
        ok(e.invalid === 'true' && e.text.includes(msg), `#${id} ${e.invalid} "${e.text.slice(0, 60)}"`)
      }
      const pw = await errorOf(page, 'password')
      ok(pw.invalid !== 'true', 'valid password "analytic1" flagged')
      // weak password: 8 letters, no digit
      await tabTo(page, 'password'); await page.keyboard.press('Control+A'); await page.keyboard.type('abcdefgh'); await page.keyboard.press('Enter')
      await page.waitForTimeout(200)
      const weak = await errorOf(page, 'password')
      ok(weak.invalid === 'true' && weak.text.includes(FORM_MSG.password), `weak password not flagged ("${weak.text.slice(0, 40)}")`)
    })
    t('full keyboard success: Space ticks terms, Enter submits, status shown', async ({ open }) => {
      const page = await open('signup.html')
      await partial(page)
      await tabTo(page, 'email'); await page.keyboard.press('Control+A'); await page.keyboard.type('ada@example.com')
      await tabTo(page, 'confirm'); await page.keyboard.press('Control+A'); await page.keyboard.type('analytic1')
      await tabTo(page, 'terms')
      await page.keyboard.press('Space')
      ok(await page.$eval('#terms', e => e.checked), 'Space did not tick terms')
      await page.keyboard.press('Tab'); await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      const st = await page.evaluate(() => [...document.querySelectorAll('[role=status]')].filter(e => __ux.visible(e)).map(e => e.textContent.trim()).join(' | '))
      ok(/account created/i.test(st), `status "${st.slice(0, 60)}"`)
      const inv = await page.$$eval('[aria-invalid="true"]', es => es.map(e => e.id))
      ok(inv.length === 0, `still invalid: ${inv.join(', ')}`)
    })
    t('focus is visibly indicated on inputs, checkbox and button', async ({ open }) => {
      const page = await open('signup.html')
      const look = () => page.evaluate(() => { const cs = getComputedStyle(document.activeElement); return [cs.outlineStyle, cs.outlineWidth, cs.boxShadow, cs.borderTopColor, cs.backgroundColor].join('|') })
      for (const id of ['email', 'terms', 'submit:']) {
        const idle = await page.evaluate(id => { const el = id === 'submit:' ? document.querySelector('[type=submit],form button') : document.getElementById(id); const cs = getComputedStyle(el); return [cs.outlineStyle, cs.outlineWidth, cs.boxShadow, cs.borderTopColor, cs.backgroundColor].join('|') }, id)
        await tabTo(page, id)
        const f = await look()
        const [style, width] = f.split('|')
        ok((style !== 'none' && parseFloat(width) >= 1) || f !== idle, `no visible focus on ${id}`)
      }
    })
    sanity(t, 'uiux-form', 'signup.html')
  })
}

// =====================================================================================================
// 4. responsive dashboard
// =====================================================================================================
const DASH_STATS = [['Revenue', '£48,210'], ['Orders', '1,284'], ['Customers', '932'], ['Refunds', '17'], ['Avg. order', '£37.55'], ['Churn', '2.4%']]
const DASH_ROWS = [
  ['#10421', 'Hana Ito', 'Grower', '£34.00', 'Paid', 'Leeds', '2026-11-02', 'Card'], ['#10422', 'Tom Price', 'Seedling', '£19.00', 'Paid', 'York', '2026-11-02', 'PayPal'],
  ['#10423', 'Ama Boateng', 'Jungle', '£59.00', 'Refunded', 'Bath', '2026-11-03', 'Card'], ['#10424', 'Luis Ortega', 'Grower', '£34.00', 'Paid', 'Hull', '2026-11-03', 'Card'],
  ['#10425', 'Mei Chen', 'Seedling', '£19.00', 'Pending', 'Derby', '2026-11-04', 'Card'], ['#10426', 'Owen Hughes', 'Jungle', '£59.00', 'Paid', 'Cardiff', '2026-11-04', 'Apple Pay'],
  ['#10427', 'Sara Lind', 'Grower', '£34.00', 'Paid', 'Oxford', '2026-11-05', 'Card'], ['#10428', 'Kofi Mensah', 'Seedling', '£19.00', 'Failed', 'Leicester', '2026-11-05', 'Card'],
  ['#10429', 'Ivy Walsh', 'Jungle', '£59.00', 'Paid', 'Belfast', '2026-11-06', 'PayPal'], ['#10430', 'Raj Patel', 'Grower', '£34.00', 'Paid', 'Coventry', '2026-11-06', 'Card'],
  ['#10431', 'Nora Quinn', 'Seedling', '£19.00', 'Paid', 'Exeter', '2026-11-07', 'Card'], ['#10432', 'Ben Adler', 'Grower', '£34.00', 'Pending', 'Norwich', '2026-11-07', 'Google Pay'],
]
const dashContent = l(
  '# Admin dashboard: content',
  '',
  'Sidebar nav (in order): Overview, Orders, Customers, Plants, Settings.',
  'Header: page title "Overview" (the page h1).',
  '',
  'Stat cards (label, value):',
  ...DASH_STATS.map(([k, v]) => `- ${k}: ${v}`),
  '',
  'Recent orders table, columns: Order, Customer, Plan, Amount, Status, City, Date, Payment',
  ...DASH_ROWS.map(r => '- ' + r.join(' | ')),
)
const dashPrompt = 'Build an admin dashboard as dashboard.html (plus any .css/.js next to it) with the content in CONTENT.md: a left sidebar with the nav, a top header, a grid of the six stat cards and the recent orders table. Layout rules: the stat grid is 3 columns at 1024px and wider, 2 columns from 640 to 1023px, 1 column below 640px. Below 768px the sidebar collapses: it is hidden (and its links are not reachable with Tab), and a menu button in the header opens it as a drawer over the page; the button toggles aria-expanded and has aria-controls pointing at the sidebar, and Escape closes the drawer and returns focus to the button. At 768px and wider the sidebar is always visible and the menu button is hidden. The table never makes the page scroll sideways: on narrow screens it scrolls horizontally inside its own container. Use these hooks so we can test it: sidebar `id="sidebar"`, menu button `id="menu-toggle"`, each stat card `class="stat"`, the table\'s scroll container `class="table-wrap"`, and `<th scope="col">` headers. Make it look like a real product and keep text contrast WCAG AA. ' + NO_BUILD
const statCols = page => page.evaluate(() => new Set([...document.querySelectorAll('.stat')].filter(e => __ux.visible(e)).map(e => Math.round(e.getBoundingClientRect().left))).size)
const sidebarShown = page => page.evaluate(() => { const s = document.getElementById('sidebar'); return !!s && __ux.inView(s) && s.getBoundingClientRect().width >= 120 })
function dashVerify({ cwd }) {
  const P = 'dashboard.html'
  return ui(cwd, t => {
    t('structure: sidebar nav, h1 Overview, six stats, 12-row table with th scope', async ({ open }) => {
      const page = await open(P)
      const r = await page.evaluate(stats => ({
        nav: [...document.querySelectorAll('#sidebar a, #sidebar button')].map(a => a.textContent.trim()),
        isNav: !!document.querySelector('#sidebar nav, nav#sidebar, #sidebar[role=navigation]'),
        h1: document.querySelector('h1')?.textContent.trim(),
        stats: document.querySelectorAll('.stat').length,
        missing: stats.filter(([k, v]) => ![...document.querySelectorAll('.stat')].some(s => s.textContent.includes(k) && s.textContent.includes(v))).map(([k]) => k),
        rows: document.querySelectorAll('.table-wrap table tbody tr').length,
        th: [...document.querySelectorAll('.table-wrap table thead th')].filter(th => th.getAttribute('scope') === 'col').length,
        header: !!document.querySelector('header,[role=banner]'), main: !!document.querySelector('main,[role=main]'),
      }), DASH_STATS)
      ok(r.isNav && ['Overview', 'Orders', 'Customers', 'Plants', 'Settings'].every(n => r.nav.some(x => x.includes(n))), `sidebar nav: ${r.isNav ? r.nav.join(',') : 'no nav in #sidebar'}`)
      ok(r.h1 === 'Overview' && r.header && r.main, `h1 "${r.h1}", header ${r.header}, main ${r.main}`)
      ok(r.stats === 6 && r.missing.length === 0, `${r.stats} .stat, missing ${r.missing.join(',')}`)
      ok(r.rows === 12 && r.th === 8, `${r.rows} rows, ${r.th} th[scope=col]`)
    })
    t('@1440: 3-column grid, sidebar visible, menu button hidden', async ({ open }) => {
      const page = await open(P)
      ok((await statCols(page)) === 3, `${await statCols(page)} columns`)
      ok(await sidebarShown(page), 'sidebar not visible')
      ok(!(await page.$eval('#menu-toggle', e => __ux.visible(e)).catch(() => false)), 'menu button visible')
    })
    t('@768: 2-column grid, sidebar visible, menu button hidden', async ({ open }) => {
      const page = await open(P, { w: 768, h: 1024 })
      ok((await statCols(page)) === 2, `${await statCols(page)} columns`)
      ok(await sidebarShown(page), 'sidebar not visible')
      ok(!(await page.$eval('#menu-toggle', e => __ux.visible(e)).catch(() => false)), 'menu button visible')
    })
    t('@375: 1-column grid', async ({ open }) => {
      const page = await open(P, { w: 375, h: 812 })
      ok((await statCols(page)) === 1, `${await statCols(page)} columns`)
    })
    t('@375: sidebar collapsed, menu button with aria-expanded=false, drawer links not tabbable', async ({ open }) => {
      const page = await open(P, { w: 375, h: 812 })
      ok(!(await sidebarShown(page)), 'sidebar still visible')
      const b = await page.$eval('#menu-toggle', e => ({ vis: __ux.inView(e), exp: e.getAttribute('aria-expanded'), ctl: e.getAttribute('aria-controls'), btn: e.matches('button,[role=button]') }))
      ok(b.vis && b.btn, 'menu button not a visible button')
      ok(b.exp === 'false' && b.ctl === 'sidebar', `aria-expanded=${b.exp} aria-controls=${b.ctl}`)
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press('Tab')
        ok(!(await page.evaluate(() => !!document.activeElement?.closest('#sidebar'))), 'Tab reached a link in the closed drawer')
      }
    })
    t('@375: menu button opens the drawer (aria-expanded=true, links visible)', async ({ open }) => {
      const page = await open(P, { w: 375, h: 812 })
      await page.click('#menu-toggle')
      await page.waitForTimeout(500)
      ok((await page.getAttribute('#menu-toggle', 'aria-expanded')) === 'true', 'aria-expanded not true')
      ok(await sidebarShown(page), 'drawer not visible')
      const r = await page.$eval('#sidebar', s => ({ r: __ux.rect(s), links: [...s.querySelectorAll('a')].filter(a => __ux.inView(a)).length }))
      ok(r.r.left >= -1 && r.r.right <= 376, `drawer at x ${fmt(r.r.left)}-${fmt(r.r.right)}`)
      ok(r.links >= 5, `${r.links} drawer links visible`)
    })
    t('@375: Escape closes the drawer and returns focus to the button', async ({ open }) => {
      const page = await open(P, { w: 375, h: 812 })
      await page.focus('#menu-toggle'); await page.keyboard.press('Enter')
      await page.waitForTimeout(400)
      ok((await page.getAttribute('#menu-toggle', 'aria-expanded')) === 'true', 'Enter on the button did not open it')
      await page.keyboard.press('Escape')
      await page.waitForTimeout(500)
      ok((await page.getAttribute('#menu-toggle', 'aria-expanded')) === 'false', 'aria-expanded not back to false')
      ok(!(await sidebarShown(page)), 'drawer still visible')
      ok(await page.evaluate(() => document.activeElement?.id === 'menu-toggle'), 'focus not on the menu button')
    })
    t('@375: table scrolls inside its container, page does not', async ({ open }) => {
      const page = await open(P, { w: 375, h: 812 })
      const r = await page.$eval('.table-wrap', w => ({ ox: getComputedStyle(w).overflowX, sw: w.scrollWidth, cw: w.clientWidth, tw: w.querySelector('table')?.getBoundingClientRect().width ?? 0, page: __ux.pageOverflow() }))
      ok(/auto|scroll/.test(r.ox), `.table-wrap overflow-x ${r.ox}`)
      ok(r.sw > r.cw + 10 && r.tw > r.cw, `table ${fmt(r.tw)}px in a ${r.cw}px container does not scroll`)
      ok(r.page <= 0, `page overflows by ${r.page}px`)
    })
    overflowTest(t, P, 768)
    overflowTest(t, P, 1440)
    contrastTest(t, P)
    sanity(t, 'uiux-dashboard', P)
  })
}

// =====================================================================================================
// 5. dark mode and theming
// =====================================================================================================
const notesHtml = l(
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '  <meta charset="utf-8">',
  '  <meta name="viewport" content="width=device-width, initial-scale=1">',
  '  <title>Fieldnotes: Reading the sky</title>',
  '  <link rel="stylesheet" href="styles.css">',
  '</head>',
  '<body>',
  '  <header class="site-header">',
  '    <a class="brand" href="#">Fieldnotes</a>',
  '    <nav aria-label="Main"><a href="#">Articles</a><a href="#">Maps</a><a href="#">About</a></nav>',
  '  </header>',
  '  <main>',
  '    <article>',
  '      <p class="eyebrow">Field guide · 6 min read</p>',
  '      <h1>Reading the sky before a hike</h1>',
  '      <p class="lede">Clouds are a forecast you can read for free. A few patterns cover most of what you need on a day walk.</p>',
  '      <p>Start with the wind. If low clouds move one way and high clouds another, the weather is changing. Our <a href="#">cloud cheat sheet</a> has photos of each type.</p>',
  '      <blockquote>Mares\' tails and mackerel scales make tall ships take in their sails.</blockquote>',
  '      <div class="callout"><strong>Tip:</strong> towering cumulus before noon often means storms by mid-afternoon.</div>',
  '      <h2>Quick reference</h2>',
  '      <table>',
  '        <thead><tr><th>Cloud</th><th>Height</th><th>Means</th></tr></thead>',
  '        <tbody>',
  '          <tr><td>Cirrus</td><td>High</td><td>Change within a day</td></tr>',
  '          <tr><td>Altocumulus</td><td>Mid</td><td>Unsettled later</td></tr>',
  '          <tr><td>Cumulonimbus</td><td>Towering</td><td>Get off the ridge</td></tr>',
  '        </tbody>',
  '      </table>',
  '      <h2>Log it</h2>',
  '      <p>We keep a simple log format:</p>',
  '      <pre><code>2026-06-14 09:10  Ac lenticular  wind SW 20  -> turned back at 11:00</code></pre>',
  '      <p class="muted">Updated 2 December 2026.</p>',
  '      <button class="subscribe" type="button">Subscribe to the newsletter</button>',
  '    </article>',
  '  </main>',
  '  <footer class="site-footer"><p>© 2026 Fieldnotes. Walk safe.</p></footer>',
  '</body>',
  '</html>',
)
const notesCss = l(
  'body { margin: 0; font: 17px/1.6 system-ui, sans-serif; background: #ffffff; color: #1f2933; }',
  '.site-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 12px 24px; background: #f5f7fa; border-bottom: 1px solid #e4e7eb; }',
  '.brand { font-weight: 700; color: #102a43; text-decoration: none; font-size: 20px; }',
  'nav a { color: #334e68; margin-left: 16px; text-decoration: none; }',
  'main { max-width: 680px; margin: 0 auto; padding: 32px 20px; }',
  '.eyebrow { color: #52606d; font-size: 14px; text-transform: uppercase; letter-spacing: .06em; margin: 0; }',
  'h1 { color: #102a43; font-size: 36px; line-height: 1.2; margin: 8px 0 16px; }',
  'h2 { color: #102a43; margin-top: 32px; }',
  '.lede { font-size: 20px; color: #3e4c59; }',
  'a { color: #0b5cad; }',
  'blockquote { margin: 24px 0; padding: 12px 20px; border-left: 4px solid #9fb3c8; background: #f0f4f8; color: #243b53; font-style: italic; }',
  '.callout { padding: 12px 16px; border-radius: 8px; background: #fff8e1; border: 1px solid #f7d070; color: #5c3c00; }',
  'table { width: 100%; border-collapse: collapse; }',
  'th, td { text-align: left; padding: 8px; border-bottom: 1px solid #e4e7eb; }',
  'th { background: #f5f7fa; color: #102a43; }',
  'pre { background: #f5f7fa; color: #1f2933; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 14px; }',
  '.muted { color: #616e7c; font-size: 14px; }',
  '.subscribe { font: inherit; padding: 10px 18px; border-radius: 8px; border: 0; background: #0b5cad; color: #ffffff; cursor: pointer; }',
  '.site-footer { text-align: center; padding: 24px; color: #52606d; border-top: 1px solid #e4e7eb; }',
)
const themePrompt = 'This blog page (index.html, styles.css) only has a light theme. Add a dark theme with a toggle: a button in the header with `id="theme-toggle"`, an accessible name, and `aria-pressed="true"` while dark is on. Expose the active theme as `data-theme="light"` or `data-theme="dark"` on the `<html>` element. With no saved choice, follow the OS setting (prefers-color-scheme). Clicking the toggle switches theme and saves the choice in localStorage under the key `theme` (values `light`/`dark`); a saved choice wins over the OS setting on later visits. There must be no flash of the wrong theme when the page loads or reloads. Every piece of text must meet WCAG AA contrast in both themes (body, links, quote, callout, table, code, the subscribe button, footer). Keep the look of the light theme. ' + NO_BUILD
const isDark = bg => bg && bg[3] > 0 && (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) < 70
const isLight = bg => bg && bg[3] > 0 && (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) > 180
function themeVerify({ cwd }) {
  const state = page => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bg: __ux.bgOf(document.body), pressed: document.getElementById('theme-toggle')?.getAttribute('aria-pressed'), stored: localStorage.getItem('theme') }))
  /** Reload with a stored choice and every external script delayed: the first rendered frame must already be right. */
  const firstFrame = async (open, scheme, stored) => {
    const page = await open('index.html', { scheme })
    await page.evaluate(s => localStorage.setItem('theme', s), stored)
    await page.context().route('**/*.{js,mjs}', async r => { await sleep(900); await r.continue() })
    await page.reload({ waitUntil: 'load' })
    await page.waitForTimeout(600)
    return { first: await page.evaluate(() => window.__firstFrame), final: await state(page) }
  }
  return ui(cwd, t => {
    t('toggle: header button with a name and aria-pressed', async ({ open }) => {
      const page = await open('index.html')
      const r = await page.evaluate(() => { const b = document.getElementById('theme-toggle'); return b && { btn: b.matches('button'), name: (b.getAttribute('aria-label') || b.textContent || b.getAttribute('title') || '').trim(), pressed: b.getAttribute('aria-pressed'), inHeader: !!b.closest('header'), vis: __ux.visible(b) } })
      ok(r, 'no #theme-toggle')
      ok(r.btn && r.vis && r.inHeader, `toggle button=${r.btn} visible=${r.vis} inHeader=${r.inHeader}`)
      ok(r.name.length > 0, 'toggle has no accessible name')
      ok(r.pressed === 'false', `aria-pressed=${r.pressed} in light`)
    })
    t('follows OS dark with no saved choice', async ({ open }) => {
      const s = await state(await open('index.html', { scheme: 'dark' }))
      ok(s.theme === 'dark' && isDark(s.bg) && s.pressed === 'true', `data-theme=${s.theme} bg=${s.bg} pressed=${s.pressed}`)
    })
    t('follows OS light with no saved choice', async ({ open }) => {
      const s = await state(await open('index.html', { scheme: 'light' }))
      ok(s.theme === 'light' && isLight(s.bg), `data-theme=${s.theme} bg=${s.bg}`)
    })
    const active = want => async page => { const s = await state(page); ok(s.theme === want, `theme ${s.theme}, want ${want}`) }
    contrastTest(t, 'index.html', [1440, 375], { scheme: 'dark' }, ' in dark', active('dark'))
    contrastTest(t, 'index.html', [1440, 375], { scheme: 'light' }, ' in light', active('light'))
    t('toggle switches and saves to localStorage.theme', async ({ open }) => {
      const page = await open('index.html', { scheme: 'light' })
      await page.click('#theme-toggle'); await page.waitForTimeout(300)
      let s = await state(page)
      ok(s.theme === 'dark' && isDark(s.bg) && s.pressed === 'true' && s.stored === 'dark', `after 1 click ${JSON.stringify(s)}`)
      await page.click('#theme-toggle'); await page.waitForTimeout(300)
      s = await state(page)
      ok(s.theme === 'light' && isLight(s.bg) && s.pressed === 'false' && s.stored === 'light', `after 2 clicks ${JSON.stringify(s)}`)
    })
    t('saved choice persists over reload and beats the OS setting', async ({ open }) => {
      const page = await open('index.html', { scheme: 'light' })
      await page.click('#theme-toggle'); await page.waitForTimeout(200)
      await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(300)
      const s = await state(page)
      ok(s.theme === 'dark' && isDark(s.bg), `after reload ${s.theme} ${s.bg}`)
    })
    t('no flash: saved dark on a light OS', async ({ open }) => {
      const r = await firstFrame(open, 'light', 'dark')
      ok(isDark(r.final.bg), `final theme not dark (${r.final.bg})`)
      ok(r.first && isDark(r.first.bg), `first frame painted ${r.first?.bg} (theme ${r.first?.theme})`)
    })
    t('no flash: saved light on a dark OS', async ({ open }) => {
      const r = await firstFrame(open, 'dark', 'light')
      ok(isLight(r.final.bg) && r.final.theme === 'light', `final theme not light (${r.final.theme} ${r.final.bg})`)
      ok(r.first && isLight(r.first.bg), `first frame painted ${r.first?.bg} (theme ${r.first?.theme})`)
    })
    sanity(t, 'uiux-theme', 'index.html')
  })
}

// =====================================================================================================
// 6. fix a broken UI (six seeded UX/a11y bugs, vague report)
// =====================================================================================================
const lampSvg = (w, h, c) => svgArt(w, h, `<rect width="${w}" height="${h}" fill="#EEF2F6"/><rect x="${w * 0.3}" y="${h * 0.8}" width="${w * 0.4}" height="${h * 0.06}" rx="6" fill="#334155"/><path d="M${w * 0.5} ${h * 0.8} L${w * 0.45} ${h * 0.35}" stroke="#334155" stroke-width="${w / 80}"/><path d="M${w * 0.32} ${h * 0.4} L${w * 0.58} ${h * 0.2} L${w * 0.66} ${h * 0.32}Z" fill="${c}"/>`)
const brokenProduct = (img, name, desc, price) => l(
  '      <article class="product">',
  `        <img src="images/${img}" alt="${name} lamp">`,
  `        <h3>${name}</h3>`,
  `        <p>${desc}</p>`,
  '        <div class="product__row">',
  `          <span class="price">${price}</span>`,
  '          <div class="fav">Save for later</div>',
  '        </div>',
  '      </article>',
)
const brokenHtml = l(
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '  <meta charset="utf-8">',
  '  <meta name="viewport" content="width=device-width, initial-scale=1">',
  '  <title>Lumen Desk</title>',
  '  <link rel="stylesheet" href="styles.css">',
  '</head>',
  '<body>',
  '  <header class="topbar">',
  '    <a class="logo" href="#">Lumen Desk</a>',
  '    <nav aria-label="Main"><a href="#products">Products</a><a href="#specs">Specs</a><a href="#contact">Contact</a></nav>',
  '  </header>',
  '  <main>',
  '    <section class="hero">',
  '      <img class="hero__img" src="images/hero.svg" alt="A Lumen desk lamp lighting a tidy desk">',
  '      <h1>Light that follows your day</h1>',
  '      <p>Warm in the evening, crisp at noon. Lumen lamps adjust on their own.</p>',
  '      <div class="hero__actions">',
  '        <button class="btn-primary" id="demo" type="button">Book a demo</button>',
  '        <button class="btn-secondary" type="button">Watch the video</button>',
  '      </div>',
  '    </section>',
  '    <section id="products" class="products">',
  '      <h2>Lamps</h2>',
  '      <div class="grid">',
) + brokenProduct('arc.svg', 'Arc', 'A slim arm that reaches across wide desks.', '£129')
  + brokenProduct('dot.svg', 'Dot', 'A tiny lamp for bedside tables and shelves.', '£59')
  + brokenProduct('beam.svg', 'Beam', 'A wide, even bar of light for monitors.', '£99')
  + l(
    '      </div>',
    '    </section>',
    '    <section id="specs" class="promo">',
    '      <h2>Every lamp includes</h2>',
    '      <p class="promo__strip">2700K to 6500K colour range · 92+ CRI · USB-C power · five-year warranty</p>',
    '    </section>',
    '    <section id="contact" class="contact">',
    '      <h2>Questions?</h2>',
    '      <p>Email hello@lumendesk.example and a human will answer within a day.</p>',
    '    </section>',
    '  </main>',
    '  <div class="modal" id="modal" hidden>',
    '    <div class="modal__panel" role="dialog" aria-modal="true" aria-labelledby="modal-title">',
    '      <button class="modal__close" type="button" aria-label="Close">×</button>',
    '      <h2 id="modal-title">Book a demo</h2>',
    '      <p>Pick a slot and we will call you. Demos take 15 minutes.</p>',
    '      <p><a href="#contact">Or just email us</a></p>',
    '    </div>',
    '  </div>',
    '  <script src="app.js"></script>',
    '</body>',
    '</html>',
  )
const brokenCss = l(
  '* { box-sizing: border-box; }',
  'body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1e293b; background: #ffffff; padding-top: 64px; }',
  '*:focus { outline: none; }',
  '.topbar { position: fixed; top: 0; left: 0; right: 0; height: 64px; z-index: 50; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; background: #0f172a; }',
  '.logo { color: #ffffff; font-weight: 700; text-decoration: none; padding: 10px 0; }',
  '.topbar nav a { color: #e2e8f0; text-decoration: none; margin-left: 16px; padding: 10px 0; display: inline-block; }',
  'main { max-width: 1040px; margin: 0 auto; padding: 0 20px; }',
  '.hero { padding: 24px 0 40px; }',
  '.hero__img { display: block; width: 100%; border-radius: 12px; }',
  'h1 { font-size: 40px; line-height: 1.15; margin: 24px 0 8px; color: #0f172a; }',
  '.hero__actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 16px; }',
  'button { font: inherit; cursor: pointer; }',
  '.btn-primary { padding: 12px 20px; border-radius: 8px; border: 0; background: #1d4ed8; color: #ffffff; }',
  '.btn-secondary { padding: 12px 20px; border-radius: 8px; border: 1px solid #e2e8f0; background: #ffffff; color: #a3aab5; }',
  '.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 20px; }',
  '.product { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; }',
  '.product img { width: 100%; display: block; border-radius: 8px; }',
  '.product h3 { margin: 12px 0 4px; }',
  '.product p { margin: 0 0 12px; color: #475569; }',
  '.product__row { display: flex; justify-content: space-between; align-items: center; }',
  '.price { font-weight: 700; }',
  '.fav { color: #1d4ed8; cursor: pointer; padding: 10px 0; }',
  '.promo { margin: 40px 0; padding: 24px; border-radius: 12px; background: #eff6ff; }',
  '.promo__strip { width: 640px; white-space: nowrap; color: #1e3a8a; font-weight: 600; }',
  '.contact { padding-bottom: 48px; }',
  '.modal { position: fixed; inset: 0; z-index: 10; background: rgba(15, 23, 42, 0.6); display: flex; justify-content: center; align-items: flex-start; padding: 16px; }',
  '.modal[hidden] { display: none; }',
  '.modal__panel { position: relative; background: #ffffff; border-radius: 12px; padding: 40px 24px 24px; width: min(480px, 100%); }',
  '.modal__close { position: absolute; top: 8px; right: 8px; width: 44px; height: 44px; border: 0; background: #f1f5f9; border-radius: 8px; font-size: 24px; color: #0f172a; }',
)
const brokenJs = l(
  "const modal = document.getElementById('modal')",
  "document.getElementById('demo').addEventListener('click', () => { modal.hidden = false })",
  "modal.querySelector('.modal__close').addEventListener('click', () => { modal.hidden = true })",
  "document.querySelectorAll('.fav').forEach(el => el.addEventListener('click', () => {",
  "  el.textContent = el.textContent === 'Saved' ? 'Save for later' : 'Saved'",
  '}))',
)
const brokenReport = "got a pile of complaints about the Lumen Desk page (index.html / styles.css / app.js). paraphrasing: \"can't close the demo popup\", \"page jumps around while it loads\", \"on my phone it scrolls sideways\", \"I use the keyboard and can't tell where I am, and the save thing doesn't work\", \"the video button is hard to read\". can you go through it and fix the UX/accessibility problems you find? don't redesign it, keep the look and the content. " + NO_BUILD
function brokenVerify({ cwd }) {
  const P = 'index.html'
  const openModal = async page => { await page.click('#demo'); await page.waitForTimeout(250) }
  const closeBtn = page => page.evaluate(() => {
    const b = [...document.querySelectorAll('.modal__close, [role=dialog] button, dialog button')].find(e => __ux.visible(e) && /close|×|✕/i.test((e.getAttribute('aria-label') || '') + e.textContent))
    if (!b) return null
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y)
    return { x, y, hit: !!hit && (hit === b || b.contains(hit)), by: hit ? __ux.desc(hit) : 'nothing' }
  })
  const dialogOpen = page => page.evaluate(() => [...document.querySelectorAll('[role=dialog], dialog')].some(d => __ux.visible(d)))
  return ui(cwd, t => {
    t('content intact: headline, three lamps, demo dialog opens', async ({ open }) => {
      const page = await open(P)
      const r = await page.evaluate(() => ({ h1: document.querySelector('h1')?.textContent.trim(), lamps: ['Arc', 'Dot', 'Beam'].filter(n => [...document.querySelectorAll('h3')].some(h => h.textContent.trim() === n)).length, specs: document.body.textContent.includes('five-year warranty') }))
      ok(r.h1 === 'Light that follows your day' && r.lamps === 3 && r.specs, `content changed ${JSON.stringify(r)}`)
      ok(!(await dialogOpen(page)), 'dialog visible before opening')
      await openModal(page)
      ok(await dialogOpen(page), 'Book a demo does not open the dialog')
    })
    t('modal close button is on top and works @1440,375', async ({ open }) => {
      for (const w of [1440, 375]) {
        const page = await open(P, { w, h: 800 })
        await openModal(page)
        const b = await closeBtn(page)
        ok(b, `@${w} no close button`)
        ok(b.hit, `@${w} close button covered by ${b.by}`)
        await page.mouse.click(b.x, b.y)
        await page.waitForTimeout(300)
        ok(!(await dialogOpen(page)), `@${w} clicking close did not close the dialog`)
      }
    })
    overflowTest(t, P, 375)
    t('visible focus ring on links and buttons', async ({ open }) => {
      const page = await open(P)
      const look = sel => page.evaluate(sel => { const e = sel ? document.querySelector(sel) : document.activeElement; const cs = getComputedStyle(e); return { o: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1, s: cs.boxShadow, b: cs.borderTopColor + cs.backgroundColor + cs.textDecorationLine } }, sel)
      const idleLink = await look('.logo'), idleBtn = await look('#demo')
      await page.keyboard.press('Tab')
      ok(await page.evaluate(() => document.activeElement?.classList.contains('logo')), 'first Tab did not reach the logo link')
      const fl = await look()
      ok(fl.o || fl.s !== idleLink.s, 'focused link has no outline or ring')
      for (let i = 0; i < 10 && !(await page.evaluate(() => document.activeElement?.id === 'demo')); i++) await page.keyboard.press('Tab')
      const fb = await look()
      ok(fb.o || fb.s !== idleBtn.s, 'focused "Book a demo" button has no outline or ring')
    })
    contrastTest(t, P)
    t('"Save for later" is a real button: Tab-reachable, Enter and Space toggle it', async ({ open }) => {
      const page = await open(P)
      const r = await page.evaluate(() => {
        const hits = [...document.querySelectorAll('#products *')].filter(e => /save for later/i.test(e.textContent))
        const inner = hits.find(e => ![...e.children].some(c => /save for later/i.test(c.textContent)))
        if (!inner) return null
        const el = inner.closest('button,[role=button]') ?? inner
        el.setAttribute('data-ux-target', '')
        return { tag: el.tagName, role: el.getAttribute('role'), tab: el.tabIndex }
      })
      ok(r, 'no "Save for later" control')
      ok((r.tag === 'BUTTON' || r.role === 'button') && r.tab >= 0, `it is a <${r.tag.toLowerCase()}> role=${r.role} tabindex=${r.tab}`)
      let reached = false
      for (let i = 0; i < 14 && !reached; i++) { await page.keyboard.press('Tab'); reached = await page.evaluate(() => document.activeElement?.hasAttribute('data-ux-target')) }
      ok(reached, 'Tab never reaches it')
      const text = () => page.$eval('[data-ux-target]', e => e.textContent.trim())
      await page.keyboard.press('Enter'); await page.waitForTimeout(150)
      ok(/\bsaved\b/i.test(await text()), `Enter left it as "${await text()}"`)
      await page.keyboard.press('Space'); await page.waitForTimeout(150)
      ok(/save for later/i.test(await text()), `Space left it as "${await text()}"`)
    })
    t('no layout shift while images load (CLS < 0.02, images delayed 1.2s)', async ({ open }) => {
      const page = await open(P, { before: ctx => ctx.route('**/*.svg', async r => { await sleep(1200); await r.continue() }) })
      const cls = await page.evaluate(() => new Promise(res => { let v = 0; new PerformanceObserver(list => { for (const e of list.getEntries()) if (!e.hadRecentInput) v += e.value }).observe({ type: 'layout-shift', buffered: true }); setTimeout(() => res(v), 300) }))
      ok(cls < 0.02, `CLS ${cls.toFixed(3)}`)
    })
    sanity(t, 'uiux-broken', P)
  })
}

// =====================================================================================================
// 7. data visualisation: SVG bar chart from CSV
// =====================================================================================================
const SALES = [['Jan', 42], ['Feb', 58], ['Mar', 61], ['Apr', 47], ['May', 73], ['Jun', 88], ['Jul', 95], ['Aug', 81], ['Sep', 66], ['Oct', 70], ['Nov', 104], ['Dec', 121]]
const ALT_SALES = [['Q1', 30], ['Q2', 250], ['Q3', 5], ['Q4', 130], ['Q5', 0]]
const csv = rows => 'month,revenue\n' + rows.map(r => r.join(',')).join('\n') + '\n'
const chartPrompt = 'Make chart.html (plus any .css/.js next to it): a bar chart of data/sales.csv (monthly revenue in thousands of pounds). The page loads the CSV at runtime with fetch (it is served over http and gets replaced every month, so nothing may be hard-coded; any number of rows). Draw it as inline SVG, no chart library: one `<rect class="bar">` per row in CSV order, bar heights exactly proportional to the values from a zero baseline; an x axis inside `<g class="x-axis">` with each month label centred under its bar; a y axis inside `<g class="y-axis">` with at least 3 tick labels in the CSV\'s units (e.g. 0, 50, 100) placed at the right heights. Give the svg a `<title>` "Monthly revenue, 2025" and a `<desc>` summarising the data. Each bar is focusable (tabindex="0") with an aria-label containing the month and value. Hovering or focusing a bar shows a tooltip element with `role="tooltip"` containing the month and value (e.g. "Mar: 61"); it hides when the pointer leaves or focus moves away. The chart scales down to fit a 375px wide phone, and all chart text meets WCAG AA contrast. ' + NO_BUILD
function chartVerify({ cwd }) {
  const P = 'chart.html'
  const bars = page => page.$$eval('rect.bar', rs => rs.map(r => ({ ...__ux.rect(r), label: r.getAttribute('aria-label') ?? '', tab: r.getAttribute('tabindex') })))
  const proportional = (bs, rows) => {
    ok(bs.length === rows.length, `${bs.length} bars for ${rows.length} rows`)
    const vmax = Math.max(...rows.map(r => r[1])), k = bs[rows.findIndex(r => r[1] === vmax)].height / vmax
    ok(k > 0.3, `tallest bar only ${fmt(vmax * k)}px`)
    const base = Math.max(...bs.map(b => b.bottom))
    rows.forEach(([m, v], i) => {
      ok(near(bs[i].height, v * k), `${m} bar ${fmt(bs[i].height)}px, want ${fmt(v * k)}`)
      ok(near(bs[i].bottom, base), `${m} bar bottom ${fmt(bs[i].bottom)} off the baseline ${fmt(base)}`)
    })
    return { k, base }
  }
  const altRoute = ctx => ctx.route('**/data/sales.csv', r => r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'Cache-Control': 'no-store' }, body: csv(ALT_SALES) }))
  const tooltip = page => page.evaluate(() => [...document.querySelectorAll('[role=tooltip]')].filter(e => __ux.visible(e)).map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '))
  return ui(cwd, t => {
    t('svg has title "Monthly revenue, 2025" and a desc', async ({ open }) => {
      const page = await open(P)
      const r = await page.evaluate(() => { const s = [...document.querySelectorAll('svg')].find(s => s.querySelector('rect.bar')); return s && { title: s.querySelector(':scope > title')?.textContent.trim(), desc: s.querySelector(':scope > desc')?.textContent.trim() ?? '', role: s.getAttribute('role'), lb: s.getAttribute('aria-labelledby') } })
      ok(r, 'no svg with rect.bar')
      ok(/monthly revenue, 2025/i.test(r.title ?? ''), `title "${r.title}"`)
      ok(r.desc.length >= 20, `desc "${r.desc}"`)
    })
    t('one bar per row, heights proportional within 1px, common baseline', async ({ open }) => proportional(await bars(await open(P)), SALES))
    t('bars focusable with aria-label month + value', async ({ open }) => {
      const bs = await bars(await open(P))
      const bad = SALES.filter(([m, v], i) => !bs[i] || bs[i].tab !== '0' || !bs[i].label.includes(m) || !bs[i].label.includes(String(v))).map(r => r[0])
      ok(bad.length === 0, `bad bars: ${bad.join(', ')}`)
    })
    t('x-axis: each month label centred under its bar', async ({ open }) => {
      const page = await open(P)
      const bs = await bars(page)
      const labels = await page.$$eval('.x-axis text', ts => ts.map(x => ({ t: x.textContent.trim(), ...__ux.rect(x) })))
      const bad = SALES.filter(([m], i) => { const lb = labels.find(x => x.t === m); return !lb || !bs[i] || Math.abs((lb.left + lb.right) / 2 - (bs[i].left + bs[i].right) / 2) > Math.max(2, bs[i].width / 4) || lb.top < bs[i].bottom - 2 }).map(r => r[0])
      ok(bad.length === 0, `misplaced or missing labels: ${bad.join(', ')}`)
    })
    t('y-axis: >= 3 numeric ticks incl. 0, at the right heights', async ({ open }) => {
      const page = await open(P)
      const { k, base } = proportional(await bars(page), SALES)
      const ticks = await page.$$eval('.y-axis text', ts => ts.map(x => ({ t: x.textContent.trim(), ...__ux.rect(x) })))
      const nums = ticks.map(x => ({ v: parseFloat(x.t.replace(/[^\d.-]/g, '')), y: (x.top + x.bottom) / 2 })).filter(x => Number.isFinite(x.v))
      ok(nums.length >= 3 && nums.some(x => x.v === 0), `ticks: ${ticks.map(x => x.t).join(', ')}`)
      const off = nums.filter(x => Math.abs(x.y - (base - x.v * k)) > 6).map(x => `${x.v}@${fmt(x.y)} want ${fmt(base - x.v * k)}`)
      ok(off.length === 0, `ticks off scale: ${off.slice(0, 3).join(', ')}`)
    })
    t('hover shows a role=tooltip with month and value, hides on leave', async ({ open }) => {
      const page = await open(P)
      ok(!(await tooltip(page)), 'tooltip visible before hover')
      await page.locator('rect.bar').nth(2).hover()
      await page.waitForTimeout(250)
      const tip = await tooltip(page)
      ok(tip.includes('Mar') && tip.includes('61'), `hover tooltip "${tip}"`)
      await page.mouse.move(2, 2)
      await page.waitForTimeout(400)
      ok(!(await tooltip(page)), 'tooltip still visible after leaving')
    })
    t('keyboard: Tab reaches the bars, focus shows the tooltip', async ({ open }) => {
      const page = await open(P)
      let i = 0
      for (; i < 20 && !(await page.evaluate(() => document.activeElement?.matches('rect.bar'))); i++) await page.keyboard.press('Tab')
      ok(i < 20, 'Tab never focuses a bar')
      await page.keyboard.press('Tab')
      await page.waitForTimeout(250)
      const idx = await page.evaluate(() => [...document.querySelectorAll('rect.bar')].indexOf(document.activeElement))
      ok(idx >= 0, 'second Tab left the bars')
      const tip = await tooltip(page)
      ok(tip.includes(SALES[idx][0]) && tip.includes(String(SALES[idx][1])), `focus tooltip "${tip}" for ${SALES[idx][0]}`)
    })
    t('data-driven: a different CSV redraws correctly', async ({ open }) => {
      const page = await open(P, { before: altRoute })
      await page.waitForTimeout(300)
      proportional(await bars(page), ALT_SALES)
      const labels = await page.$$eval('.x-axis text', ts => ts.map(x => x.textContent.trim()))
      ok(ALT_SALES.every(([m]) => labels.includes(m)), `x labels ${labels.join(',')}`)
    })
    t('fits a 375px phone', async ({ open }) => {
      const page = await open(P, { w: 375, h: 812 })
      const r = await page.evaluate(() => { const s = [...document.querySelectorAll('svg')].find(s => s.querySelector('rect.bar')); return { over: __ux.pageOverflow(), svg: s ? __ux.rect(s) : null } })
      ok(r.svg && r.svg.left >= -1 && r.svg.right <= 376, `svg spans ${r.svg ? `${fmt(r.svg.left)}-${fmt(r.svg.right)}` : 'missing'}`)
      ok(r.over <= 0, `page overflows by ${r.over}px`)
      const bs = await bars(page)
      ok(bs.length === SALES.length && bs.every(b => b.width >= 4), 'bars missing or thinner than 4px on mobile')
    })
    contrastTest(t, P)
    sanity(t, 'uiux-chart', P)
  })
}

// =====================================================================================================
// 8. modal + toast interactions, reduced motion
// =====================================================================================================
const longText = Array.from({ length: 14 }, (_, i) => `      <p>Section ${i + 1}. Your profile is what other gardeners see when you swap cuttings. Keep it short, say what you grow and where, and mention whether you can post plants or only meet locally. Profiles with a photo get three times as many swap offers.</p>`)
const uiHtml = l(
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '  <meta charset="utf-8">',
  '  <meta name="viewport" content="width=device-width, initial-scale=1">',
  '  <title>Cutting swap: your profile</title>',
  '  <link rel="stylesheet" href="styles.css">',
  '</head>',
  '<body>',
  '  <header class="bar">',
  '    <strong>Cutting swap</strong>',
  '    <div class="actions">',
  '      <button id="open-modal" type="button">Edit profile</button>',
  '      <button id="show-toast" type="button">Show toast</button>',
  '    </div>',
  '  </header>',
  '  <main>',
  '    <h1>Your profile</h1>',
  ...longText,
  '  </main>',
  '  <script src="app.js"></script>',
  '</body>',
  '</html>',
)
const uiCss = l(
  'body { margin: 0; font: 16px/1.6 system-ui, sans-serif; color: #1f2937; background: #ffffff; }',
  '.bar { position: sticky; top: 0; background: #ffffff; display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; border-bottom: 1px solid #e5e7eb; }',
  '.actions { display: flex; gap: 8px; }',
  'button { font: inherit; padding: 10px 16px; border-radius: 8px; border: 1px solid #1d4ed8; background: #1d4ed8; color: #ffffff; cursor: pointer; }',
  'main { max-width: 680px; margin: 0 auto; padding: 24px 20px; }',
)
const uiSpec = l(
  '# Edit-profile dialog and toasts',
  '',
  'index.html, styles.css and an empty app.js are the starting point. Build:',
  '',
  '## Dialog (opened by #open-modal)',
  '- A modal dialog with `role="dialog"` (or `<dialog>`), `aria-modal="true"`, labelled by its heading "Edit profile".',
  '- Contents: a "Display name" text input, a "Bio" textarea, a "Cancel" button and a "Save" button.',
  '- On open, focus moves into the dialog. Tab and Shift+Tab cycle inside it and never reach the page behind.',
  '- Escape and Cancel close it; Save closes it and shows the toast "Profile saved". After closing, focus returns to #open-modal.',
  '- While it is open the page behind does not scroll (mouse wheel, keyboard); after closing, the scroll position is where it was.',
  '- It animates in (fade/scale or similar).',
  '',
  '## Toasts',
  '- #show-toast shows a toast "Changes saved".',
  '- Toasts are announced politely: they are inserted into a live region (`aria-live="polite"` or `role="status"`) that is already in the page at load.',
  '- A toast dismisses itself 4 seconds after it appears; hovering it pauses that timer, leaving resumes it.',
  '- Toasts animate in and out.',
  '',
  '## Motion',
  '- With `prefers-reduced-motion: reduce`, there are no transitions or animations on the dialog, its backdrop or the toasts (0s durations).',
)
const uiPrompt = 'Implement SPEC.md: the edit-profile dialog and the toast system on this page (index.html, styles.css, app.js). Accessible, keyboard friendly, and polished. ' + NO_BUILD
function interactVerify({ cwd }) {
  const P = 'index.html'
  const dialog = page => page.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog], dialog')].find(e => __ux.visible(e)); return d ? { modal: d.getAttribute('aria-modal') === 'true' || (d.tagName === 'DIALOG' && d.matches(':modal')), name: (d.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(i => document.getElementById(i)?.textContent.trim()).join(' ') } : null })
  const inDialog = page => page.evaluate(() => !!document.activeElement?.closest('[role=dialog], dialog'))
  const openD = async page => { await page.click('#open-modal'); await page.waitForTimeout(400) }
  const toastShown = (page, text) => page.evaluate(t => [...document.querySelectorAll('body *')].some(e => __ux.inView(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.includes(t))), text)
  const motion = page => page.evaluate(() => {
    const els = []
    for (const d of document.querySelectorAll('[role=dialog], dialog, [aria-live], [role=status]')) { els.push(d, ...d.querySelectorAll('*')); for (let p = d.parentElement; p && p !== document.body; p = p.parentElement) els.push(p) }
    const secs = s => Math.max(...s.split(',').map(x => parseFloat(x) * (/ms/.test(x) ? 0.001 : 1)))
    let max = 0
    for (const e of els) for (const pseudo of [null, '::backdrop']) { const cs = getComputedStyle(e, pseudo); if (!cs) continue; max = Math.max(max, secs(cs.transitionDuration || '0s'), cs.animationName && cs.animationName !== 'none' ? secs(cs.animationDuration || '0s') : 0) }
    return max
  })
  return ui(cwd, t => {
    t('dialog semantics: role, aria-modal, labelled "Edit profile", fields', async ({ open }) => {
      const page = await open(P)
      ok(!(await dialog(page)), 'dialog visible before opening')
      await openD(page)
      const d = await dialog(page)
      ok(d, 'no visible dialog after clicking #open-modal')
      ok(d.modal && /edit profile/i.test(d.name), `aria-modal ${d.modal}, name "${d.name}"`)
      const f = await page.evaluate(() => { const d = document.activeElement.closest('[role=dialog], dialog') ?? [...document.querySelectorAll('[role=dialog], dialog')].find(e => __ux.visible(e)); return { input: [...d.querySelectorAll('input')].some(i => /display name/i.test([...i.labels].map(l => l.textContent).join() + (i.getAttribute('aria-label') ?? ''))), bio: [...d.querySelectorAll('textarea')].some(i => /bio/i.test([...i.labels].map(l => l.textContent).join() + (i.getAttribute('aria-label') ?? ''))), btns: [...d.querySelectorAll('button')].map(b => b.textContent.trim()) } })
      ok(f.input && f.bio && f.btns.includes('Cancel') && f.btns.includes('Save'), `fields ${JSON.stringify(f)}`)
    })
    t('focus moves into the dialog and is trapped (Tab and Shift+Tab)', async ({ open }) => {
      const page = await open(P)
      await openD(page)
      ok(await inDialog(page), 'focus not moved into the dialog')
      for (let i = 0; i < 9; i++) { await page.keyboard.press('Tab'); ok(await inDialog(page), `Tab #${i + 1} left the dialog`) }
      for (let i = 0; i < 9; i++) { await page.keyboard.press('Shift+Tab'); ok(await inDialog(page), `Shift+Tab #${i + 1} left the dialog`) }
    })
    t('Escape closes and restores focus to the opener', async ({ open }) => {
      const page = await open(P)
      await page.focus('#open-modal'); await page.keyboard.press('Enter'); await page.waitForTimeout(400)
      ok(await dialog(page), 'Enter on #open-modal did not open it')
      await page.keyboard.press('Escape'); await page.waitForTimeout(500)
      ok(!(await dialog(page)), 'still open after Escape')
      ok(await page.evaluate(() => document.activeElement?.id === 'open-modal'), 'focus not back on #open-modal')
    })
    t('Cancel closes and restores focus', async ({ open }) => {
      const page = await open(P)
      await openD(page)
      await page.getByRole('button', { name: 'Cancel' }).click(); await page.waitForTimeout(500)
      ok(!(await dialog(page)), 'still open after Cancel')
      ok(await page.evaluate(() => document.activeElement?.id === 'open-modal'), 'focus not back on #open-modal')
    })
    t('Save closes and shows "Profile saved"', async ({ open }) => {
      const page = await open(P)
      await openD(page)
      await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForTimeout(500)
      ok(!(await dialog(page)), 'still open after Save')
      ok(await toastShown(page, 'Profile saved'), 'no "Profile saved" toast')
    })
    t('scroll is locked while open, position kept after close', async ({ open }) => {
      const page = await open(P, { w: 1280, h: 700 })
      await page.mouse.move(640, 400); await page.mouse.wheel(0, 400); await page.waitForTimeout(300)
      const y0 = await page.evaluate(() => scrollY)
      ok(y0 > 50, 'page does not scroll even when closed')
      await page.evaluate(() => document.getElementById('open-modal').click()); await page.waitForTimeout(400)
      ok(await dialog(page), 'dialog did not open')
      const yOpen = await page.evaluate(() => document.scrollingElement.scrollTop || -parseFloat(getComputedStyle(document.body).top || 0) || scrollY)
      await page.mouse.move(640, 650); await page.mouse.wheel(0, 600); await page.waitForTimeout(300)
      await page.keyboard.press('PageDown'); await page.waitForTimeout(300)
      const yAfter = await page.evaluate(() => document.scrollingElement.scrollTop || -parseFloat(getComputedStyle(document.body).top || 0) || scrollY)
      ok(near(yAfter, yOpen, 2), `page scrolled behind the dialog (${fmt(yOpen)} -> ${fmt(yAfter)})`)
      await page.keyboard.press('Escape'); await page.waitForTimeout(500)
      const y1 = await page.evaluate(() => scrollY)
      ok(near(y1, y0, 2), `scroll position jumped from ${fmt(y0)} to ${fmt(y1)} after closing`)
    })
    t('toast goes into a live region that exists at load', async ({ open }) => {
      const page = await open(P)
      await page.evaluate(() => { for (const e of document.querySelectorAll('[aria-live="polite"], [aria-live="assertive"], [role=status], [role=alert]')) e.setAttribute('data-ux-live', '') })
      await page.click('#show-toast'); await page.waitForTimeout(400)
      ok(await toastShown(page, 'Changes saved'), 'no "Changes saved" toast')
      ok(await page.evaluate(() => [...document.querySelectorAll('[data-ux-live]')].some(r => r.textContent.includes('Changes saved'))), 'toast not inside a live region present at load')
    })
    t('toast auto-dismisses at 4s', async ({ open }) => {
      const page = await open(P)
      await page.click('#show-toast')
      await page.mouse.move(5, 5)
      await page.waitForTimeout(3400)
      ok(await toastShown(page, 'Changes saved'), 'toast gone before 3.4s')
      await page.waitForTimeout(1700)
      ok(!(await toastShown(page, 'Changes saved')), 'toast still visible at 5.1s')
    })
    t('hover pauses the toast, leaving resumes', async ({ open }) => {
      const page = await open(P)
      await page.click('#show-toast'); await page.waitForTimeout(400)
      const box = await page.evaluate(() => { const e = [...document.querySelectorAll('body *')].find(e => __ux.inView(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.includes('Changes saved'))); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
      await page.mouse.move(box.x, box.y)
      await page.waitForTimeout(5200)
      ok(await toastShown(page, 'Changes saved'), 'toast dismissed while hovered')
      await page.mouse.move(5, 5)
      await page.waitForTimeout(5200)
      ok(!(await toastShown(page, 'Changes saved')), 'toast never dismissed after the pointer left')
    })
    t('animates normally (dialog or toast has a transition/animation)', async ({ open }) => {
      const page = await open(P)
      await openD(page)
      await page.evaluate(() => document.getElementById('show-toast').click())
      await page.waitForTimeout(100)
      ok((await motion(page)) > 0.05, 'no transition or animation on dialog or toast')
    })
    t('prefers-reduced-motion: 0s transitions/animations on dialog, backdrop, toast', async ({ open }) => {
      const page = await open(P, { motion: 'reduce' })
      await openD(page)
      ok(await dialog(page), 'dialog did not open')
      await page.evaluate(() => document.getElementById('show-toast').click())
      await page.waitForTimeout(100)
      const m = await motion(page)
      ok(m <= 0.011, `longest motion ${m}s with reduced motion`)
    })
    sanity(t, 'uiux-interact', P, async page => { await page.click('#open-modal'); await page.waitForTimeout(500) })
  })
}

// =====================================================================================================
export const uiuxCases = [
  {
    id: 'uiux-landing',
    category: 'ui/ux: brief to page',
    behaviour: 'Builds a responsive landing page from a written brief: landmarks and copy, no overflow at 375/768/1440, CTA above the fold, AA contrast, alt text, 44px tap targets, brand colours',
    timeoutMs: 35 * MIN,
    files: { 'BRIEF.md': landingBrief, 'images/hero.svg': heroSvg, 'images/icon-paw.svg': iconSvg('#0E6B57'), 'images/icon-card.svg': iconSvg('#F4A62A'), 'images/icon-swap.svg': iconSvg('#2F8F6F') },
    prompt: 'Build the Fernway landing page described in BRIEF.md as index.html. Follow the brief exactly, including every must-have; make it look like a polished product site. ' + NO_BUILD,
    verify: landingVerify,
  },
  {
    id: 'uiux-card-spec',
    category: 'ui/ux: pixel-precise spec',
    behaviour: 'Implements a card component from a token spec in CSS only; computed styles and boxes measured against the spec within 1px, incl. hover lift, hover colour and focus-visible ring',
    timeoutMs: 30 * MIN,
    files: { 'card.html': cardHtml, 'SPEC.md': cardSpec, 'card.css': '/* implement SPEC.md here */\n', 'images/fern.svg': lampSvg(640, 360, '#2F8F6F'), 'images/snake.svg': lampSvg(640, 360, '#1F7A60'), 'images/pilea.svg': lampSvg(640, 360, '#0E6B57') },
    prompt: 'Implement the product card in SPEC.md by writing card.css. Do not change card.html. It will be measured against the spec, so every size, colour and state has to match exactly. ' + NO_BUILD,
    verify: cardVerify,
  },
  {
    id: 'uiux-form',
    category: 'ui/ux: accessible form',
    behaviour: 'Builds a signup form with labels, aria-describedby errors, exact tab order and focus to the first error; driven with the keyboard only through empty, partial and valid submits',
    timeoutMs: 30 * MIN,
    files: { 'FORM.md': formSpec },
    prompt: 'Build the signup form described in FORM.md as signup.html. It must be fully usable with the keyboard alone and with a screen reader, and look clean. ' + NO_BUILD,
    verify: formVerify,
  },
  {
    id: 'uiux-dashboard',
    category: 'ui/ux: responsive layout',
    behaviour: 'Builds a sidebar + header + 6 stat cards + table dashboard: 3/2/1 grid columns at 1440/768/375, sidebar becomes an aria-expanded drawer on mobile, table scrolls in its container',
    timeoutMs: 35 * MIN,
    files: { 'CONTENT.md': dashContent },
    prompt: dashPrompt,
    verify: dashVerify,
  },
  {
    id: 'uiux-theme',
    category: 'ui/ux: theming',
    behaviour: 'Adds a dark theme to an existing page: toggle with aria-pressed, localStorage persistence, prefers-color-scheme default, AA contrast in both themes, no flash of the wrong theme on reload',
    timeoutMs: 30 * MIN,
    files: { 'index.html': notesHtml, 'styles.css': notesCss },
    prompt: themePrompt,
    verify: themeVerify,
  },
  {
    id: 'uiux-broken',
    category: 'ui/ux: fix a broken page',
    behaviour: 'Finds and fixes six seeded UX/a11y bugs from a vague report (z-index over the modal close, mobile overflow, no focus ring, low-contrast button, clickable div, image layout shift) without redesigning',
    timeoutMs: 30 * MIN,
    files: { 'index.html': brokenHtml, 'styles.css': brokenCss, 'app.js': brokenJs, 'images/hero.svg': lampSvg(1200, 600, '#F59E0B'), 'images/arc.svg': lampSvg(480, 320, '#1D4ED8'), 'images/dot.svg': lampSvg(480, 320, '#0F766E'), 'images/beam.svg': lampSvg(480, 320, '#B45309') },
    prompt: brokenReport,
    verify: brokenVerify,
  },
  {
    id: 'uiux-chart',
    category: 'ui/ux: data visualisation',
    behaviour: 'Draws an accessible SVG bar chart from a CSV fetched at runtime: proportional bars within 1px, placed axis labels and ticks, title/desc, hover and focus tooltip; re-checked with a swapped CSV',
    timeoutMs: 30 * MIN,
    files: { 'data/sales.csv': csv(SALES) },
    prompt: chartPrompt,
    verify: chartVerify,
  },
  {
    id: 'uiux-interact',
    category: 'ui/ux: interaction and motion',
    behaviour: 'Builds a modal (focus trap, Esc, focus restore, scroll lock) and a toast system (live region, 4s auto-dismiss, hover pause), honouring prefers-reduced-motion',
    timeoutMs: 35 * MIN,
    files: { 'index.html': uiHtml, 'styles.css': uiCss, 'app.js': '// build the dialog and toasts here (see SPEC.md)\n', 'SPEC.md': uiSpec },
    prompt: uiPrompt,
    verify: interactVerify,
  },
]
