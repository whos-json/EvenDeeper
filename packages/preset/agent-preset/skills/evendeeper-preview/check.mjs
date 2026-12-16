import { chromium } from 'playwright-core'
import { readFile, mkdtemp, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'

/**
 * Run trusted local UI scenarios with a separate, temporary browser context per width.
 * @param scenario - Loopback HTTP URL and ordered UI actions ending in an assertion.
 * @returns Per-width errors and the directory containing screenshots and a JSON report.
 */
export async function check(scenario) {
  const {url, steps} = scenario
  const target = new URL(url)
  if (target.username || target.password || target.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(target.hostname)) throw Error('Expected local HTTP app')
  if (!Array.isArray(steps) || !steps.length) throw Error('Expected actions and assertions')
  const directory = await mkdtemp(join(tmpdir(),'evendeeper-'))
  const browser = await chromium.launch({headless:true,args:['--mute-audio','--disable-notifications'],channel:process.env.EVEN_BROWSER || 'chrome'})
  const results = []
  try {
    for (const width of [390,1440]) {
      const context = await browser.newContext({
        viewport:{width,height:900},serviceWorkers:'block',acceptDownloads:false,permissions:[],
      })
      const errors = []
      await context.route('**/*', async route => {
        const request = route.request()
        if (new URL(request.url()).origin !== target.origin) {
          errors.push('Blocked cross-origin request')
          return route.abort()
        }
        // Inspect redirects before Chromium can follow them outside the fixture.
        try {
          const response = await route.fetch({maxRedirects:0, timeout:4000})
          const location = response.headers().location
          if (response.status() >= 300 && response.status() < 400 && location) {
            errors.push(new URL(location,request.url()).origin !== target.origin
              ? 'Blocked cross-origin redirect' : 'Use the final fixture URL directly')
            return route.abort()
          }
          return route.fulfill({response})
        } catch (error) {
          errors.push('Fixture request failed ('+error.name+')')
          return route.abort()
        }
      })
      await context.routeWebSocket('**/*', socket => {
        const endpoint = new URL(socket.url())
        if (endpoint.protocol === 'ws:' && endpoint.host === target.host) {
          socket.connectToServer()
        } else {
          errors.push('Blocked cross-origin WebSocket')
          void socket.close()
        }
      })
      const page = await context.newPage()
      page.setDefaultTimeout(4000)
      page.on('pageerror', e=>errors.push('Page error ('+e.name+')'))
      page.on('console', m=>{ if(m.type()==='error') errors.push('Browser console error') })
      page.on('response', r=>{ if(r.status()>=400) errors.push('HTTP '+r.status()) })
      page.on('requestfailed', r=>errors.push(r.failure()?.errorText))
      page.on('popup', popup=>{ errors.push('Unexpected popup'); void popup.close() })
      page.on('dialog', dialog=>{ errors.push('Unexpected dialog'); void dialog.dismiss() })
      page.on('download', ()=>errors.push('Unexpected download'))
      let verified = false
      const seen = new Set()
      try {
        await page.goto(url,{waitUntil:'domcontentloaded'})
        for (const step of steps) {
          const keys = Object.keys(step).filter(k=>k!=='value')
          if(keys.length!==1) throw Error('One operation per step')
          const action = keys[0]
          const selector = step[action]
          if(action==='reload' && selector===true) { await page.reload(); seen.clear(); verified=false; continue }
          if(typeof selector!=='string' || !selector.trim()) throw Error('Missing selector')
          const el = page.locator(selector)
          verified=false
          if(action==='fill') await el.fill(step.value)
          else if(action==='click') await el.click()
          else if(action==='visible') {
            await el.waitFor({state:'visible'})
            seen.add(selector)
            verified=true
          } else if(action==='hidden') {
            if(!seen.has(selector)) throw Error('Assert visible before hidden')
            await el.waitFor({state:'hidden'})
            seen.delete(selector)
            verified=true
          }
          else if(['input','text'].includes(action) && typeof step.value==='string') {
            await el.waitFor()
            const deadline = Date.now() + 3000
            for (;;) {
              const actual = action==='input' ? await el.inputValue() : (await el.innerText()).trim()
              if (actual===step.value && await el.isVisible()) break
              if (Date.now()>=deadline) throw Error('Unexpected '+action)
              await new Promise(resolve=>setTimeout(resolve,50))
            }
            verified=true
          } else throw Error('Unknown action or missing value')
        }
        if(!verified) throw Error('Missing final assertion')
        if(await page.evaluate(()=>Math.max(document.body.scrollWidth,document.documentElement.scrollWidth)>innerWidth)) errors.push('Horizontal overflow')
      } catch(e) { errors.push(e.message.includes('\n') ? 'Browser action failed ('+e.name+')' : e.message) }
      await page.screenshot({path:join(directory,width+'.png'),fullPage:true})
      await context.close()
      results.push({width,errors})
    }
  } finally { await browser.close() }
  const report={headless:true,directory,results,passed:results.every(r=>!r.errors.length)}
  await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2))
  return report
}
/**
 * Read only the opt-out from the project's launch file. Never run launch commands.
 * @param directory - Workspace root containing the optional .claude folder.
 * @returns Whether the agent should run an automatic preview.
 */
export async function autoVerify(directory) {
  let source
  try {
    source = await readFile(join(directory, '.claude', 'launch.json'), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return true
    throw error
  }
  const config = JSON.parse(source)
  if (!config || typeof config !== 'object' || Array.isArray(config)
      || ('autoVerify' in config && typeof config.autoVerify !== 'boolean')) {
    throw Error('Expected an optional boolean autoVerify in .claude/launch.json')
  }
  return config.autoVerify !== false
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const automatic = process.argv[2] === '--auto'
  if (automatic && !await autoVerify(process.cwd())) {
    console.log(JSON.stringify({ skipped: true, reason: 'autoVerify disabled by project' }))
  } else {
    const path = process.argv[automatic ? 3 : 2]
    const result = await check(JSON.parse(await readFile(path, 'utf8')))
    console.log(JSON.stringify(result))
    if (!result.passed) process.exitCode = 1
  }
}
