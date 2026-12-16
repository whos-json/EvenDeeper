import { describe, expect, it } from 'vitest'
import type { WebFetchResult } from '@deepseek-ai/dsh-web'
import { formatFetchOutput, pageFetchResult, parseFetchArgs } from '@deepseek-ai/dsh-tool-web'

const paging = { defaultMaxLength: 1000, maxLength: 5000 }
const filler = 'Paragraph text about the topic that is long enough to count as content. '.repeat(8)

const ARTICLE = `<!doctype html><html><head><title>T</title></head><body>
<header><a href="/">Home</a> <a href="/about">About</a></header>
<nav><ul><li><a href="/a">Nav A</a></li><li><a href="/b">Nav B</a></li></ul></nav>
<main><h1>Real title</h1><p>${filler}</p><div class="share-buttons">Share on everything</div><p>Second paragraph.</p></main>
<aside>Sidebar promo</aside><footer>Copyright footer</footer></body></html>`

/** A provider result for an HTML or text body. */
function result(content: string, kind: 'html' | 'text' = 'html', truncated = false): WebFetchResult {
  return { url: 'https://docs.test/page', statusCode: 200, body: { kind, content }, truncated }
}

describe('web_fetch paging and formats', () => {
  it('renders main content without navigation, chrome or boilerplate', () => {
    const page = pageFetchResult(result(ARTICLE), parseFetchArgs({ url: 'u' }, paging), 1_000_000)
    expect(page.page?.format).toBe('main')
    expect(page.body.content).toContain('# Real title')
    expect(page.body.content).toContain('Second paragraph.')
    for (const chrome of ['Nav A', 'Home', 'Sidebar promo', 'Copyright footer', 'Share on everything']) {
      expect(page.body.content).not.toContain(chrome)
    }
  })

  it('keeps the whole page in full format and the source in raw format', () => {
    const full = pageFetchResult(result(ARTICLE), parseFetchArgs({ url: 'u', format: 'full', max_length: 5000 }, paging), 1_000_000)
    expect(full.body.content).toContain('Nav A')
    expect(full.body.content).toContain('Copyright footer')
    const raw = pageFetchResult(result(ARTICLE), parseFetchArgs({ url: 'u', format: 'raw', max_length: 5000 }, paging), 1_000_000)
    expect(raw.body.content.startsWith('<!doctype html>')).toBe(true)
    expect(raw.page?.format).toBe('raw')
  })

  it('falls back to the full page and says so when no main content is found', () => {
    const value = pageFetchResult(result('<html><body><nav>Only nav</nav><p>Short.</p></body></html>'), parseFetchArgs({ url: 'u' }, paging), 1_000_000)
    expect(value.page?.format).toBe('full')
    expect(formatFetchOutput(value, 200_000)).toContain('No main content was detected; showing the full page.')
  })

  it('pages through a long document and names the next start_index', () => {
    const text = `${'a'.repeat(1500)}${'b'.repeat(1500)}`
    const first = pageFetchResult(result(text, 'text'), parseFetchArgs({ url: 'u' }, paging), 1_000_000)
    expect(first).toMatchObject({ truncated: true, page: { startIndex: 0, endIndex: 1000, totalChars: 3000 } })
    expect(formatFetchOutput(first, 200_000)).toContain('Content truncated at 1000 of 3000 characters. Call web_fetch with start_index=1000 to continue.')
    const last = pageFetchResult(result(text, 'text'), parseFetchArgs({ url: 'u', start_index: 2000 }, paging), 1_000_000)
    expect(last).toMatchObject({ truncated: false, page: { startIndex: 2000, endIndex: 3000 } })
    const lastText = formatFetchOutput(last, 200_000)
    expect(lastText).toContain('(Characters 2000–3000 of 3000.)')
    expect(lastText).not.toContain('Content truncated')
  })

  it('answers a start_index past the end with a no-more-content note instead of an error', () => {
    const value = pageFetchResult(result('short text', 'text'), parseFetchArgs({ url: 'u', start_index: 50 }, paging), 1_000_000)
    expect(value.body.content).toBe('')
    expect(formatFetchOutput(value, 200_000)).toContain('No more content: start_index 50 is at or past the end of the 10-character document.')
  })

  it('never splits a surrogate pair at a page boundary', () => {
    const text = `${'x'.repeat(999)}😀tail`
    const value = pageFetchResult(result(text, 'text'), parseFetchArgs({ url: 'u' }, paging), 1_000_000)
    expect(value.page?.endIndex).toBe(999)
    expect(formatFetchOutput(value, 200_000)).toContain('start_index=999')
  })

  it('reports a provider-capped document once the last page is read', () => {
    const value = pageFetchResult(result('tail', 'text', true), parseFetchArgs({ url: 'u' }, paging), 1_000_000)
    expect(value.truncated).toBe(true)
    expect(formatFetchOutput(value, 200_000)).toContain('The page exceeded the fetch size limit')
  })
})

describe('conversion depth with implied end tags', () => {
  it('converts long lists and tables whose li, p, td and tr end tags are omitted', () => {
    const items = Array.from({ length: 2000 }, (_, i) => `<li><a href="/p${i}">Item ${i}</a>`).join('\n')
    const rows = Array.from({ length: 600 }, (_, i) => `<tr><td>r${i}<td>v${i}`).join('')
    const html = `<html><body><main><h1>Docs</h1><p>${filler}<p>More<ul>${items}</ul><table>${rows}</table></main></body></html>`
    const value = pageFetchResult(result(html), parseFetchArgs({ url: 'u', max_length: 5000 }, paging), 1_000_000)
    expect(value.body.content).toContain('# Docs')
    expect(value.body.content).not.toContain('HTML content omitted')
  })

  it('still omits genuinely deep nesting', () => {
    const html = `<html><body>${'<div>'.repeat(600)}deep${'</div>'.repeat(600)}</body></html>`
    const value = pageFetchResult(result(html), parseFetchArgs({ url: 'u' }, paging), 1_000_000)
    expect(value.body.content).toBe('[HTML content omitted: unable to convert safely.]')
    expect(formatFetchOutput(value, 200_000)).not.toContain('No main content was detected')
  })
})
