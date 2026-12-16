/** Headless Chrome against a local fixture page: the browser session's actions and safety refusals. */
import { once } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BrowserHost, BrowserSession, BrowserToolError, type BrowserGate } from '../src/browser.ts'
import { UNTRUSTED_PAGE_NOTICE } from '../src/safety.ts'

const PAGE = `<!doctype html><meta charset="utf-8"><title>Fixture shop</title>
<h1>Fixture heading</h1>
<label>Display name <input id="name"></label>
<label>Password <input type="password" id="pw"></label>
<label>Card <input autocomplete="cc-number" id="card"></label>
<label>Plan <select id="plan"><option>Basic</option><option>Pro</option></select></label>
<button id="hello" onclick="document.querySelector('output').textContent='Hello ' + document.querySelector('#name').value">Say hello</button>
<button onclick="document.querySelector('output').textContent='Paid'">Pay now</button>
<a href="/file.txt" download>Get file</a>
<output></output>`

let server: Server
let origin: string
let dir: string
let host: BrowserHost
const asked: string[] = []
let answer = true
const gate: BrowserGate = {
  confirm: (reason) => { asked.push(reason); return Promise.resolve(answer) },
  signal: new AbortController().signal,
}

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/file.txt') res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename=file.txt' }).end('data')
    else res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  dir = await mkdtemp(join(tmpdir(), 'dsh-browser-tools-'))
  host = new BrowserHost({ backend: 'isolated', profileDir: join(dir, 'profile'), headless: true, channel: 'chrome' }, 10_000)
})

afterAll(async () => {
  await host.close()
  server.close()
  await rm(dir, { recursive: true, force: true })
})

describe('BrowserSession in headless Chrome', () => {
  it('navigates after asking for the new site once, reads, finds, types, clicks and captures', async () => {
    const session = new BrowserSession(host, { actionTimeoutMs: 10_000, maxPageChars: 20_000, downloadsDir: join(dir, 'downloads') })
    await session.navigate(`${origin}/`, gate)
    expect(asked).toEqual([`Let the browser tools read and act on ${origin} for this session`])

    const page = await session.readPage(gate)
    expect(page.text.startsWith(UNTRUSTED_PAGE_NOTICE)).toBe(true)
    expect(page.text).toContain('heading "Fixture heading"')

    const found = await session.find('textbox display', gate)
    const nameRef = /\[ref=(\w+)\]/u.exec(found.text)?.[1]
    expect(nameRef).toBeDefined()
    await session.type('Ada', nameRef, gate)

    const button = /\[ref=(\w+)\]/u.exec((await session.find('button hello', gate)).text)?.[1]
    await session.click({ ref: button }, gate)
    await session.wait(undefined, 'Hello Ada', gate)

    const plan = /\[ref=(\w+)\]/u.exec((await session.find('combobox plan', gate)).text)?.[1] as string
    await session.formInput(plan, 'Pro', gate)

    const shot = await session.screenshot(gate)
    expect(Buffer.from(shot.image as string, 'base64').subarray(0, 2)).toEqual(Buffer.from([0xFF, 0xD8]))
    expect(asked).toHaveLength(1)
    await session.close()
  })

  it('refuses password and card fields and asks before a pay button', async () => {
    const session = new BrowserSession(host, { actionTimeoutMs: 10_000, maxPageChars: 20_000 })
    asked.length = 0
    await session.navigate(`${origin}/`, gate)
    const tree = (await session.readPage(gate)).text
    const ref = (label: string): string => new RegExp(`${label}.*?\\[ref=(\\w+)\\]`, 'u').exec(tree)?.[1] as string
    await expect(session.type('hunter2', ref('textbox "Password"'), gate)).rejects.toMatchObject({ code: 'BROWSER_REFUSED_FIELD' })
    await expect(session.formInput(ref('textbox "Card"'), '4242424242424242', gate)).rejects.toBeInstanceOf(BrowserToolError)

    answer = false
    await expect(session.click({ ref: ref('button "Pay now"') }, gate)).rejects.toMatchObject({ code: 'BROWSER_NOT_APPROVED' })
    expect(asked.at(-1)).toBe('Click the button "Pay now" in the browser')
    expect((await session.find('Paid', gate)).text).toContain('No element matches')

    // A point on page text outside any control is not named by the page's text, so it does not ask.
    const before = asked.length
    await session.click({ x: 5, y: 5 }, gate)
    expect(asked).toHaveLength(before)

    answer = true
    await session.click({ ref: ref('button "Pay now"') }, gate)
    await session.wait(undefined, 'Paid', gate)
    await session.close()
  })

  it('saves a download only after approval', async () => {
    const downloads = join(dir, 'downloads')
    const session = new BrowserSession(host, { actionTimeoutMs: 10_000, maxPageChars: 20_000, downloadsDir: downloads })
    asked.length = 0
    answer = true
    await session.navigate(`${origin}/`, gate)
    const link = /link "Get file" \[ref=(\w+)\]/u.exec((await session.readPage(gate)).text)?.[1]
    // The download event settles with the click or, when it arrives later, with the next action.
    const text = (await session.click({ ref: link }, gate)).text + (await session.wait(1, undefined, gate)).text
    expect(asked.at(-1)).toBe(`Download "file.txt" from ${origin}`)
    expect(text).toContain('Downloaded file.txt')
    expect(await readdir(downloads)).toContain('file.txt')
    await session.close()
  })
})
