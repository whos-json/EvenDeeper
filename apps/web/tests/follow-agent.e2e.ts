/**
 * Follow the agent: with the header crosshair on, the right Sidebar pane draws a scripted model's streaming `write`
 * and then its streaming `edit` live, each held mid-stream, shows the change on disk once the tools ran, stops
 * following on a wheel turn in the code, resumes from its header, and toggles off from the shortcut.
 *
 * Set `DSH_FOLLOW_SHOTS` to a directory to keep screenshots before, during, and after the stream.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ReplayEntry } from '@deepseek-ai/dsh-llm-replay'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage } from './support.ts'

const SHOTS = process.env.DSH_FOLLOW_SHOTS
const FILE = 'notes.md'
const CONTENT = Array.from({ length: 30 }, (_, index) => `line ${String(index + 1).padStart(2, '0')}: the agent writes this line`).join('\n') + '\n'
const OLD_LINE = 'line 15: the agent writes this line'
const NEW_TEXT = 'line 15: the agent rewrote this line while you watched\nline 15b: and added one more'
const DONE = 'Wrote and edited notes.md.'

/** One tool call streamed in small argument deltas, so the pane sees many partial states. */
function toolCall(callId: string, name: string, args: object, size: number): ReplayEntry {
  const id = brandString<ToolCallId>(callId)
  const text = JSON.stringify(args)
  const deltas: StreamChunk[] = []
  for (let at = 0; at < text.length; at += size) {
    deltas.push({ type: 'tool-call-delta', index: 0, id, ...(at === 0 ? { name } : {}), argumentsDelta: text.slice(at, at + size) })
  }
  return {
    kind: 'chunks',
    chunks: [
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      ...deltas,
      { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: text } },
      { type: 'usage', usage: { inputTokens: 256, outputTokens: Math.ceil(text.length / 4) } },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ],
  }
}

const REPLAY: ReplayEntry[] = [
  // The 14th delta, where the stream holds, lands in the write's content and in the edit's new_string.
  toolCall('follow-write', 'write', { file_path: FILE, content: CONTENT }, 24),
  toolCall('follow-edit', 'edit', { file_path: FILE, old_string: OLD_LINE, new_string: NEW_TEXT }, 8),
  {
    kind: 'chunks',
    chunks: [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'text-delta', index: 0, text: DONE },
      { type: 'block-end', index: 0, block: { type: 'text', text: DONE } },
      { type: 'usage', usage: { inputTokens: 256, outputTokens: 8 } },
      { type: 'finish', reason: { kind: 'stop' } },
    ],
  },
]

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

describe('web e2e: follow the agent', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let replayDir: string
  const gates = new Map<string, PromiseWithResolvers<undefined>>()
  const held = new Map<string, PromiseWithResolvers<undefined>>()

  beforeAll(async () => {
    replayDir = await mkdtemp(join(tmpdir(), 'dsh-follow-agent-replay-'))
    const replayOverride = join(replayDir, 'replay.override.json')
    await writeFile(replayOverride, JSON.stringify(REPLAY))
    scaffold = await launchWebScaffold({ replayFixture: join(replayDir, 'override-only.jsonl'), replayOverride, paceMs: 15 })
    for (const id of ['follow-write', 'follow-edit']) {
      gates.set(id, Promise.withResolvers())
      held.set(id, Promise.withResolvers())
    }
    // Hold each tool call halfway through its argument deltas until the test has looked at the pane.
    scaffold.ctx.on('llm/stream', async function* (_options, next) {
      let deltas = 0
      for await (const chunk of next()) {
        yield chunk
        if (chunk.type !== 'tool-call-delta' || ++deltas !== 14) continue
        held.get(chunk.id)?.resolve(undefined)
        await gates.get(chunk.id)?.promise
      }
    }, { prepend: true })
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await newEnglishPage(browser, 900)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
  })

  afterAll(async () => {
    for (const gate of gates.values()) gate.resolve(undefined)
    try {
      await browser?.close()
    } finally {
      try {
        await scaffold?.close()
      } finally {
        await rm(replayDir, { recursive: true, force: true })
      }
    }
  })

  it('draws the streaming write and edit live, then the change on disk', async () => {
    const tripwire = watchConsole(page)
    const settled = scaffold.whenTurnSettled(60_000)
    const composer = page.locator('[data-composer-input][contenteditable="true"]').last()
    await composer.fill('Write notes.md, then rewrite line 15.')
    await page.getByRole('button', { name: 'Send message', exact: true }).click()

    // A blank Session has no header; once the turn starts the crosshair is there, off by default.
    await held.get('follow-write')!.promise
    const toggle = page.locator('[data-follow-agent-toggle]')
    await toggle.waitFor({ timeout: 15_000 })
    expect(await toggle.getAttribute('aria-pressed')).toBe('false')
    const pane = page.locator('[data-follow-agent-pane]')
    expect(await pane.count()).toBe(0)
    await shot(page, '1-before')

    // Turning following on mid-write opens the pane on the call in flight, drawn as it is typed with the caret.
    await toggle.click()
    await expect.poll(() => toggle.getAttribute('aria-pressed')).toBe('true')
    await pane.waitFor({ timeout: 10_000 })
    expect(await pane.getAttribute('data-following')).toBe('')
    await pane.getByText(FILE, { exact: true }).waitFor({ timeout: 10_000 })
    await pane.getByText('Writing', { exact: true }).waitFor()
    await expect.poll(() => pane.locator('[class*="added"]').count()).toBeGreaterThan(1)
    // Only part of the content has arrived.
    expect(await pane.locator('[class*="added"]').count()).toBeLessThan(30)
    expect(await pane.locator('[class*="caret"]').count()).toBe(1)
    // The Sidebar column animates open; shoot once it has its width.
    await expect.poll(async () => {
      const box = await pane.boundingBox()
      return box !== null && box.width > 300 && box.x + box.width <= page.viewportSize()!.width + 1
    }).toBe(true)
    await shot(page, '2-mid-write')
    gates.get('follow-write')!.resolve(undefined)

    // Mid-edit: the pane moved to the edit and strikes the replaced line through while the new text streams.
    await held.get('follow-edit')!.promise
    await expect.poll(() => pane.locator('[class*="removed"]').allTextContents(), { timeout: 10_000 }).toEqual([OLD_LINE])
    expect(await pane.locator('[class*="caret"]').count()).toBe(1)
    await shot(page, '3-mid-edit')
    gates.get('follow-edit')!.resolve(undefined)

    // After: the file on disk, with the change marked as settled.
    await settled
    await pane.getByText('Applied', { exact: true }).waitFor({ timeout: 10_000 })
    await expect.poll(() => pane.locator('[class*="settled"]').allTextContents()).toEqual(NEW_TEXT.split('\n'))
    expect(await pane.locator('[class*="removed"]').count()).toBe(0)
    const session = scaffold.ctx.agents.get(await settled)?.session
    expect(await readFile(join(session!.header.cwd!, FILE), 'utf8')).toBe(CONTENT.replace(OLD_LINE, NEW_TEXT))
    await shot(page, '4-after')

    // A wheel turn in the code stops following; the header resumes it; the shortcut toggles it off.
    await pane.getByRole('region', { name: 'File the agent is working on' }).hover()
    await page.mouse.wheel(0, 200)
    await expect.poll(() => toggle.getAttribute('aria-pressed')).toBe('false')
    const resume = pane.getByRole('button', { name: 'Resume following' })
    await resume.waitFor()
    await shot(page, '5-paused')
    await resume.click()
    await expect.poll(() => toggle.getAttribute('aria-pressed')).toBe('true')
    await composer.click()
    await page.keyboard.press('ControlOrMeta+Alt+KeyL')
    await expect.poll(() => toggle.getAttribute('aria-pressed')).toBe('false')
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 180_000)
})
