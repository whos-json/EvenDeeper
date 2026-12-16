/**
 * Main-content selection for `web_fetch format: "main"`: parses fetched HTML with turndown's DOM
 * (domino, no script execution), picks the page's primary content element, and strips navigation,
 * page chrome and other boilerplate inside it. The result feeds the same Markdown conversion as the
 * full page.
 * @module @deepseek-ai/dsh-tool-web/extract
 */

import { createDocument } from '@mixmark-io/domino'

/** Elements that carry page chrome rather than content. */
const CHROME_SELECTOR = [
  'nav', 'aside', 'footer', 'form', 'dialog', 'menu', 'noscript', 'script', 'style', 'template', 'iframe', 'svg', 'button',
  '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '[role="complementary"]', '[role="search"]', '[role="dialog"]',
  '[aria-hidden="true"]', '[hidden]',
].join(',')

/** Class or id fragments that mark boilerplate blocks. */
const BOILERPLATE_PATTERN = /(^|[\s_-])(nav|navbar|menu|sidebar|breadcrumbs?|footer|cookie|consent|banner|advert|ads?|promo|share|social|related|newsletter|subscribe|skip-link|toc-mobile|comments?)($|[\s_-])/iu

/** Visible text below which a selection is treated as a miss and the full page is used. */
const MIN_MAIN_TEXT_CHARS = 200

/**
 * Select the main content of an HTML page.
 * @param html - decoded HTML source.
 * @returns the cleaned primary content element, or `undefined` when no element holds enough text,
 *   in which case callers render the full page.
 */
export function extractMainContent(html: string): HTMLElement | undefined {
  const document = createDocument(html)
  const root = pickRoot(document)
  if (root === undefined) return undefined
  for (const element of Array.from(root.querySelectorAll(CHROME_SELECTOR))) element.remove()
  for (const element of Array.from(root.querySelectorAll('[class],[id]'))) {
    const marker = `${element.getAttribute('class') ?? ''} ${element.getAttribute('id') ?? ''}`
    if (BOILERPLATE_PATTERN.test(marker) && element.getElementsByTagName('h1').length === 0) element.remove()
  }
  if (root.nodeName === 'BODY') {
    for (const element of Array.from(root.querySelectorAll('header'))) element.remove()
  }
  return textLength(root) >= MIN_MAIN_TEXT_CHARS ? root : undefined
}

/**
 * The primary content element: `<main>` or `[role=main]`, else the `<article>` with the most text,
 * else `<body>`.
 */
function pickRoot(document: Document): HTMLElement | undefined {
  // domino answers a missed querySelector with undefined rather than null.
  const main = document.querySelector('main, [role="main"]') ?? undefined
  if (main !== undefined && textLength(main) >= MIN_MAIN_TEXT_CHARS) return main as HTMLElement
  const articles = Array.from(document.querySelectorAll('article'))
  const article = articles.sort((a, b) => textLength(b) - textLength(a))[0]
  if (article !== undefined && textLength(article) >= MIN_MAIN_TEXT_CHARS) return article as HTMLElement
  return document.body ?? undefined
}

/** Whitespace-collapsed text length of an element. */
function textLength(element: Element): number {
  return (element.textContent ?? '').replace(/\s+/gu, ' ').trim().length
}
