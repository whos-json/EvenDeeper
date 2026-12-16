/**
 * Playwright-driven Chrome for the browser tools: one shared browser per provider (an isolated persistent
 * profile, or the user's Chrome attached over CDP) and one tab set per live Agent, with the safety rules
 * applied before each action.
 * @module
 */

import { basename, join } from 'node:path'
import { chromium, type BrowserContext, type Download, type Locator, type Page } from 'playwright-core'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { fieldRefusal, needsConfirmation, parseNavigableUrl, wrapUntrusted, type FieldFacts } from './safety.ts'

/**
 * Every {@link BrowserToolError} code:
 * - `BROWSER_REFUSED_FIELD` — the target is a password, card or bank field; ask the user to type it.
 * - `BROWSER_NOT_APPROVED` — the user did not approve the site, click or download; stop and report.
 * - `BROWSER_TARGET_NOT_FOUND` — the ref, tab or text is not on the current page; read the page again.
 * - `BROWSER_LAUNCH_FAILED` — Chrome could not be started or attached; the message names the fix.
 */
export type BrowserToolErrorCode = 'BROWSER_REFUSED_FIELD' | 'BROWSER_NOT_APPROVED' | 'BROWSER_TARGET_NOT_FOUND' | 'BROWSER_LAUNCH_FAILED'

/** Expected browser tool failure carrying a stable {@link BrowserToolErrorCode}. */
export class BrowserToolError extends HarnessError {
  override readonly code: BrowserToolErrorCode

  /**
   * @param message - what was refused or missing and the next step.
   * @param code - machine-routable failure class.
   * @param options - optional cause.
   */
  constructor(message: string, code: BrowserToolErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.code = code
  }
}

/** How the shared browser is obtained. */
export type BrowserBackendConfig =
  | {
    /** A Playwright-launched Chrome with its own persistent profile. */
    backend: 'isolated'
    /** Profile directory; sign-ins made there persist across runs. */
    profileDir: string
    /** Hide the browser window. */
    headless: boolean
    /** Playwright browser channel used when `executablePath` is absent, such as `chrome` or `msedge`. */
    channel: string
    /** Chrome or Chromium executable overriding `channel`. */
    executablePath?: string | undefined
  }
  | {
    /** The user's Chrome, started with remote debugging on a dedicated profile. */
    backend: 'attach'
    /** CDP HTTP or WebSocket endpoint. */
    cdpEndpoint: string
  }

/** Per-call hooks a session action needs from the tool execution. */
export interface BrowserGate {
  /**
   * Ask the person for an explicit yes.
   * @param reason - the exact action, shown to the person and logged.
   * @returns whether the action may proceed.
   */
  confirm(reason: string): Promise<boolean>
  /** Cancellation of the tool call. */
  signal: AbortSignal
}

/** Result of one session action: model text and an optional JPEG screenshot. */
export interface BrowserActionResult {
  /** Model-visible text. */
  text: string
  /** Base64 JPEG for `browser_screenshot`. */
  image?: string
}

/** Limits shared by every session of one provider. */
export interface BrowserLimits {
  /** Deadline in milliseconds for one Playwright action. */
  actionTimeoutMs: number
  /** Maximum characters of page text returned by `browser_read_page`. */
  maxPageChars: number
  /** Directory approved downloads are saved to; absent cancels every download. */
  downloadsDir?: string | undefined
}

/**
 * Run a promise but stop waiting when the tool call is cancelled.
 * @param work - Playwright operation.
 * @param signal - tool-call cancellation.
 * @returns the operation's value.
 */
async function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  return Promise.race([work, new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => { reject(signal.reason instanceof Error ? signal.reason : new Error('browser operation canceled')) }, { once: true })
  })])
}

/** One shared browser context per provider, opened on first use and reopened after the user closes it. */
export class BrowserHost {
  private opened: Promise<BrowserContext> | undefined

  /**
   * @param config - isolated launch or CDP attachment.
   * @param actionTimeoutMs - default Playwright action deadline.
   */
  constructor(private readonly config: BrowserBackendConfig, private readonly actionTimeoutMs: number) {}

  /**
   * Obtain the browser context, launching or attaching on first use.
   * @returns the shared context.
   */
  context(): Promise<BrowserContext> {
    this.opened ??= this.open().catch((error: unknown) => {
      this.opened = undefined
      throw error
    })
    return this.opened
  }

  private async open(): Promise<BrowserContext> {
    const config = this.config
    let context: BrowserContext
    try {
      if (config.backend === 'isolated') {
        context = await chromium.launchPersistentContext(config.profileDir, {
          ...config.executablePath === undefined ? { channel: config.channel } : { executablePath: config.executablePath },
          headless: config.headless,
          viewport: { width: 1280, height: 800 },
          acceptDownloads: true,
        })
      } else {
        const browser = await chromium.connectOverCDP(config.cdpEndpoint)
        browser.on('disconnected', () => { this.opened = undefined })
        context = browser.contexts()[0] ?? await browser.newContext()
      }
    } catch (error) {
      const hint = config.backend === 'isolated'
        ? `Chrome did not start with profile ${config.profileDir}. Install Chrome, set executablePath, or close another EvenDeeper window using this profile.`
        : `No Chrome answered at ${config.cdpEndpoint}. Start it with: chrome --remote-debugging-port=9222 --user-data-dir=<dedicated folder>.`
      throw new BrowserToolError(`${hint} (${error instanceof Error ? error.message : String(error)})`, 'BROWSER_LAUNCH_FAILED', { cause: error })
    }
    context.setDefaultTimeout(this.actionTimeoutMs)
    context.on('close', () => { this.opened = undefined })
    return context
  }

  /**
   * Close an owned browser, or disconnect from an attached one and leave it running.
   * @returns when the browser is closed or disconnected.
   */
  async close(): Promise<void> {
    const opened = this.opened
    this.opened = undefined
    const context = await opened?.catch(() => undefined)
    if (context === undefined) return
    if (this.config.backend === 'isolated') await context.close()
    // `Browser.close()` on a CDP connection only disconnects; the user's Chrome keeps running.
    else await context.browser()?.close()
  }
}

/** Read the safety-relevant facts of an element in the page. */
function elementFacts(element: Element | null): (FieldFacts & { name: string; role: string }) | null {
  if (element === null) return null
  const control = element.closest('button,a,input,select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox]')
  const target = control ?? element
  // A bound method, not an arrow: bundlers may wrap named arrows in helpers the page does not define.
  const get = target.getAttribute.bind(target)
  const input = target as HTMLInputElement
  const inputName = target.tagName === 'INPUT' && /^(?:submit|button|reset)$/iu.test(input.type) ? input.value || input.type : ''
  const labelled = (get('aria-labelledby') ?? '').split(/\s+/u).map(id => document.getElementById(id)?.textContent ?? '').join(' ').trim()
  // Only a control is named by its text; a container's text would name everything inside it.
  const text = control === null ? '' : (target as HTMLElement).innerText
  const name = ((get('aria-label') ?? '') || labelled || inputName || text || (get('title') ?? '') || (get('alt') ?? '') || '').trim().slice(0, 200)
  return {
    tag: target.tagName.toLowerCase(),
    type: (target.tagName === 'INPUT' ? input.type : (get('type') ?? '')).toLowerCase(),
    autocomplete: (get('autocomplete') ?? '').toLowerCase(),
    label: [(get('name') ?? ''), (get('id') ?? ''), (get('aria-label') ?? ''), (get('placeholder') ?? ''), labelled].join(' '),
    name,
    role: (get('role') ?? '') || target.tagName.toLowerCase(),
  }
}

const REF = /^[a-z]*\d*e\d+$/iu
let nextTabId = 1

/** One Agent's tabs, approved origins and pending downloads in the shared browser. */
export class BrowserSession {
  private readonly tabs = new Map<number, Page>()
  private readonly ids = new WeakMap<Page, number>()
  private current: Page | undefined
  private readonly origins = new Set<string>()
  private readonly downloads: Download[] = []

  /**
   * @param host - shared browser.
   * @param limits - provider limits.
   */
  constructor(private readonly host: BrowserHost, private readonly limits: BrowserLimits) {}

  /**
   * Close this Agent's tabs; the shared browser stays open.
   * @returns when the tabs are closed.
   */
  async close(): Promise<void> {
    await Promise.allSettled([...this.tabs.values()].map(page => page.close()))
    this.tabs.clear()
    this.current = undefined
  }

  private adopt(page: Page): Page {
    const id = nextTabId++
    this.tabs.set(id, page)
    this.ids.set(page, id)
    this.current = page
    page.on('popup', (popup) => { this.adopt(popup) })
    page.on('download', (download) => { this.downloads.push(download) })
    // An open alert or confirm blocks every later action; dismissing answers "cancel".
    page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => {}) })
    page.on('close', () => {
      this.tabs.delete(id)
      if (this.current === page) this.current = [...this.tabs.values()].at(-1)
    })
    return page
  }

  private async page(gate: BrowserGate): Promise<Page> {
    if (this.current !== undefined && !this.current.isClosed()) return this.current
    const context = await abortable(this.host.context(), gate.signal)
    return this.adopt(await context.newPage())
  }

  /** Ask once per Session before the first action on a new http(s) origin. */
  private async allowOrigin(url: string, gate: BrowserGate): Promise<void> {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
    if (this.origins.has(parsed.origin)) return
    if (!await gate.confirm(`Let the browser tools read and act on ${parsed.origin} for this session`)) {
      throw new BrowserToolError(`The user did not allow the browser tools on ${parsed.origin}. Stop and ask the user how to continue.`, 'BROWSER_NOT_APPROVED')
    }
    this.origins.add(parsed.origin)
  }

  private async ready(gate: BrowserGate): Promise<Page> {
    const page = await this.page(gate)
    await this.allowOrigin(page.url(), gate)
    return page
  }

  private locate(page: Page, ref: string): Locator {
    if (!REF.test(ref)) throw new BrowserToolError(`"${ref}" is not a ref from browser_read_page or browser_find, such as e12.`, 'BROWSER_TARGET_NOT_FOUND')
    return page.locator(`aria-ref=${ref}`)
  }

  private async facts(locator: Locator, ref: string, gate: BrowserGate): Promise<NonNullable<ReturnType<typeof elementFacts>>> {
    const facts = await abortable(locator.evaluate(elementFacts).catch((error: unknown) => {
      throw new BrowserToolError(`Ref ${ref} is not on the current page. Call browser_read_page again for fresh refs.`, 'BROWSER_TARGET_NOT_FOUND', { cause: error })
    }), gate.signal)
    if (facts === null) throw new BrowserToolError(`Ref ${ref} is not on the current page.`, 'BROWSER_TARGET_NOT_FOUND')
    return facts
  }

  /** Facts of the element at a viewport point, or of the focused element when `point` is absent. */
  private async factsAt(
    page: Page, point: { x: number; y: number } | undefined, gate: BrowserGate,
  ): Promise<ReturnType<typeof elementFacts>> {
    const pick = page.evaluateHandle(at => at === undefined ? document.activeElement : document.elementFromPoint(at.x, at.y), point)
    const handle = await abortable(pick, gate.signal)
    try {
      const element = handle.asElement()
      return element === null ? null : await abortable(element.evaluate(elementFacts), gate.signal)
    } finally {
      await handle.dispose()
    }
  }

  private refuseField(facts: FieldFacts): void {
    const reason = fieldRefusal(facts)
    if (reason !== undefined) {
      throw new BrowserToolError(`Refused to type here: ${reason}. Never enter passwords, card or bank details; ask the user to type them in the browser window.`, 'BROWSER_REFUSED_FIELD')
    }
  }

  private async confirmClick(name: string, role: string, gate: BrowserGate): Promise<void> {
    if (!needsConfirmation(name)) return
    if (!await gate.confirm(`Click the ${role} "${name}" in the browser`)) {
      throw new BrowserToolError(`The user did not approve clicking "${name}". Do not retry it; report what you were about to do.`, 'BROWSER_NOT_APPROVED')
    }
  }

  /** Save or cancel downloads the last action started, each after its own approval. */
  private async settleDownloads(gate: BrowserGate): Promise<string[]> {
    const notes: string[] = []
    for (const download of this.downloads.splice(0)) {
      const file = basename(download.suggestedFilename()) || 'download'
      const dir = this.limits.downloadsDir
      if (dir !== undefined && await gate.confirm(`Download "${file}" from ${new URL(download.url()).origin}`)) {
        const target = join(dir, file)
        await abortable(download.saveAs(target), gate.signal)
        notes.push(`Downloaded ${file} to ${target}.`)
      } else {
        await download.cancel()
        notes.push(`Download of ${file} was not approved and was cancelled.`)
      }
    }
    return notes
  }

  private async done(page: Page, text: string, gate: BrowserGate): Promise<BrowserActionResult> {
    const notes = await this.settleDownloads(gate)
    return { text: [text, `Tab ${this.ids.get(page) ?? '?'}: ${page.url()}`, ...notes].join('\n') }
  }

  /**
   * Open an address, or go back or forward, in the current tab.
   * @param url - http(s) address, `back`, or `forward`.
   * @param gate - approval and cancellation.
   * @returns the landing address.
   */
  async navigate(url: string, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.page(gate)
    if (url === 'back' || url === 'forward') {
      await abortable(url === 'back' ? page.goBack() : page.goForward(), gate.signal)
      await this.allowOrigin(page.url(), gate)
      return this.done(page, `Went ${url}.`, gate)
    }
    const target = parseNavigableUrl(url)
    await this.allowOrigin(target.href, gate)
    await abortable(page.goto(target.href, { waitUntil: 'domcontentloaded' }), gate.signal)
    // A redirect can land on another origin; that origin needs its own approval before reads.
    await this.allowOrigin(page.url(), gate)
    return this.done(page, `Opened ${target.href}.`, gate)
  }

  /**
   * Click an element by ref or a viewport point.
   * @param target - `ref`, or `x` and `y` in CSS pixels; optional double click and button.
   * @param gate - approval and cancellation.
   * @returns what was clicked.
   */
  async click(target: { ref?: string | undefined; x?: number | undefined; y?: number | undefined; double?: boolean | undefined; button?: 'left' | 'right' | 'middle' | undefined }, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    const clickCount = target.double === true ? 2 : 1
    const button = target.button ?? 'left'
    if (target.ref !== undefined) {
      const locator = this.locate(page, target.ref)
      const facts = await this.facts(locator, target.ref, gate)
      await this.confirmClick(facts.name, facts.role, gate)
      await abortable(locator.click({ clickCount, button }), gate.signal)
      return this.done(page, `Clicked ${facts.role} "${facts.name}" (${target.ref}).`, gate)
    }
    if (target.x === undefined || target.y === undefined) throw new BrowserToolError('browser_click needs a ref, or both x and y.', 'BROWSER_TARGET_NOT_FOUND')
    const point = { x: target.x, y: target.y }
    const facts = await this.factsAt(page, point, gate)
    if (facts !== null) await this.confirmClick(facts.name, facts.role, gate)
    await abortable(page.mouse.click(point.x, point.y, { clickCount, button }), gate.signal)
    return this.done(page, `Clicked at (${point.x}, ${point.y})${facts === null ? '' : ` on ${facts.role} "${facts.name}"`}.`, gate)
  }

  /**
   * Type text into a ref (replacing its value) or at the focused element.
   * @param text - text to type.
   * @param ref - optional target ref.
   * @param gate - approval and cancellation.
   * @returns where the text went.
   */
  async type(text: string, ref: string | undefined, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    if (ref !== undefined) {
      const locator = this.locate(page, ref)
      this.refuseField(await this.facts(locator, ref, gate))
      await abortable(locator.fill(text), gate.signal)
      return this.done(page, `Typed ${text.length} characters into ${ref}.`, gate)
    }
    await this.refuseFocused(page, gate)
    await abortable(page.keyboard.type(text), gate.signal)
    return this.done(page, `Typed ${text.length} characters at the focused element.`, gate)
  }

  private async refuseFocused(page: Page, gate: BrowserGate): Promise<void> {
    const facts = await this.factsAt(page, undefined, gate)
    if (facts !== null) this.refuseField(facts)
  }

  /**
   * Press a key or chord, such as `Enter` or `Control+A`.
   * @param key - Playwright key name.
   * @param gate - approval and cancellation.
   * @returns the pressed key.
   */
  async key(key: string, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    if (!/^(?:Tab|Shift\+Tab|Escape)$/u.test(key)) await this.refuseFocused(page, gate)
    await abortable(page.keyboard.press(key), gate.signal)
    return this.done(page, `Pressed ${key}.`, gate)
  }

  /**
   * Scroll the page, or bring a ref into view.
   * @param direction - scroll direction.
   * @param amount - wheel ticks of 100 CSS pixels.
   * @param ref - optional element to scroll into view instead.
   * @param gate - approval and cancellation.
   * @returns what scrolled.
   */
  async scroll(direction: 'up' | 'down' | 'left' | 'right', amount: number, ref: string | undefined, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    if (ref !== undefined) {
      await abortable(this.locate(page, ref).scrollIntoViewIfNeeded(), gate.signal)
      return this.done(page, `Scrolled ${ref} into view.`, gate)
    }
    const delta = amount * 100
    const viewport = page.viewportSize() ?? { width: 1280, height: 800 }
    await page.mouse.move(viewport.width / 2, viewport.height / 2)
    await abortable(page.mouse.wheel(direction === 'left' ? -delta : direction === 'right' ? delta : 0, direction === 'up' ? -delta : direction === 'down' ? delta : 0), gate.signal)
    return this.done(page, `Scrolled ${direction} ${amount}.`, gate)
  }

  /**
   * Capture the current tab's viewport.
   * @param gate - approval and cancellation.
   * @returns a JPEG of the viewport.
   */
  async screenshot(gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    const image = await abortable(page.screenshot({ type: 'jpeg', quality: 70 }), gate.signal)
    const viewport = page.viewportSize()
    return { text: `Screenshot of tab ${this.ids.get(page) ?? '?'} (${page.url()})${viewport === null ? '' : `, ${viewport.width}x${viewport.height} CSS pixels`}.`, image: image.toString('base64') }
  }

  private async snapshot(page: Page, gate: BrowserGate): Promise<string> {
    return abortable(page.ariaSnapshot({ mode: 'ai' }), gate.signal)
  }

  /**
   * Read the accessibility tree with refs.
   * @param gate - approval and cancellation.
   * @returns the labelled tree, truncated to `maxPageChars`.
   */
  async readPage(gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    const tree = await this.snapshot(page, gate)
    const max = this.limits.maxPageChars
    const body = tree.length > max ? `${tree.slice(0, max)}\n[truncated at ${max} of ${tree.length} characters; use browser_find to locate elements]` : tree
    return { text: wrapUntrusted(page.url(), `Title: ${await page.title()}\n\n${body}`) }
  }

  /**
   * Find accessibility-tree lines whose role, name or text contain every word of a query.
   * @param query - words to look for, case-insensitive.
   * @param gate - approval and cancellation.
   * @returns up to 20 matching lines with refs.
   */
  async find(query: string, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    const words = query.toLowerCase().split(/\s+/u).filter(word => word !== '')
    const lines = (await this.snapshot(page, gate)).split('\n')
      .filter(line => line.includes('[ref=') && words.every(word => line.toLowerCase().includes(word)))
      .map(line => line.trim())
    const shown = lines.slice(0, 20)
    const text = shown.length === 0 ? `No element matches "${query}".` : `${shown.join('\n')}${lines.length > 20 ? `\n[${lines.length - 20} more matches]` : ''}`
    return { text: wrapUntrusted(page.url(), text) }
  }

  /**
   * Set a form control: text value, select option, or checkbox state.
   * @param ref - control ref.
   * @param value - text or option, or a boolean for checkboxes and radios.
   * @param gate - approval and cancellation.
   * @returns the value set.
   */
  async formInput(ref: string, value: string | boolean, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    const locator = this.locate(page, ref)
    const facts = await this.facts(locator, ref, gate)
    if (facts.tag === 'select') await abortable(locator.selectOption(String(value)), gate.signal)
    else if (facts.type === 'checkbox' || facts.type === 'radio' || facts.role === 'checkbox') await abortable(locator.setChecked(value === true || value === 'true'), gate.signal)
    else {
      this.refuseField(facts)
      await abortable(locator.fill(String(value)), gate.signal)
    }
    return this.done(page, `Set ${ref} to ${JSON.stringify(value)}.`, gate)
  }

  /**
   * List, open, close or switch this Session's tabs.
   * @param action - tab operation.
   * @param tabId - tab for close and select.
   * @param url - optional address for create.
   * @param gate - approval and cancellation.
   * @returns the tab list after the operation.
   */
  async tabsAction(action: 'list' | 'create' | 'close' | 'select', tabId: number | undefined, url: string | undefined, gate: BrowserGate): Promise<BrowserActionResult> {
    if (action === 'create') {
      const context = await abortable(this.host.context(), gate.signal)
      this.adopt(await context.newPage())
      if (url !== undefined) await this.navigate(url, gate)
    } else if (action === 'close' || action === 'select') {
      const page = tabId === undefined ? undefined : this.tabs.get(tabId)
      if (page === undefined) throw new BrowserToolError(`Tab ${String(tabId)} is not one of this session's tabs; call browser_tabs with action "list".`, 'BROWSER_TARGET_NOT_FOUND')
      if (action === 'close') await page.close()
      else {
        this.current = page
        await page.bringToFront()
      }
    }
    const rows = [...this.tabs].map(([id, page]) => `${page === this.current ? '*' : ' '} ${id}: ${page.url()}`)
    return { text: rows.length === 0 ? 'No tabs are open in this session.' : `Tabs (* is current):\n${rows.join('\n')}` }
  }

  /**
   * Wait for text to appear, or for a number of seconds (at most 10).
   * @param seconds - fixed wait when `text` is absent.
   * @param text - visible text to wait for.
   * @param gate - approval and cancellation.
   * @returns what was waited for.
   */
  async wait(seconds: number | undefined, text: string | undefined, gate: BrowserGate): Promise<BrowserActionResult> {
    const page = await this.ready(gate)
    if (text !== undefined) {
      await abortable(page.getByText(text).first().waitFor({ state: 'visible' }), gate.signal).catch((error: unknown) => {
        if (gate.signal.aborted) throw error
        throw new BrowserToolError(`"${text}" did not appear within ${this.limits.actionTimeoutMs} ms.`, 'BROWSER_TARGET_NOT_FOUND', { cause: error })
      })
      return this.done(page, `"${text}" is visible.`, gate)
    }
    const ms = Math.min(Math.max(seconds ?? 1, 0), 10) * 1000
    await abortable(page.waitForTimeout(ms), gate.signal)
    return this.done(page, `Waited ${ms / 1000} s.`, gate)
  }
}
