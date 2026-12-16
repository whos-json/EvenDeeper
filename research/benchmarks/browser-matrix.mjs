import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {once} from 'node:events'
import {check} from '../../packages/preset/agent-preset/skills/evendeeper-preview/check.mjs'

const checker = new URL('../../packages/preset/agent-preset/skills/evendeeper-preview/check.mjs',import.meta.url)
const require = createRequire(checker)
const {chromium} = require('playwright-core')
const channel = process.env.EVEN_BROWSER || 'chrome'
const fixtures = {
  healthy: {},
  responsive: {css:'main{width:min(900px,100%)}'},
  lostWrite: {write:'void 0'},
  wrongKey: {write:'localStorage.other=field.value'},
  narrowLostWrite: {write:'if(innerWidth>500) localStorage.name=field.value'},
  narrowOverflow: {css:'main{width:900px}'},
  wideOverflow: {css:'@media(min-width:1200px){main{width:1800px}}'},
  tabOnly: {store:'sessionStorage'},
  clippedLabel: {css:'label{display:block;white-space:nowrap;overflow:hidden;width:12px}'},
}
function pageMarkup({css='',store='localStorage',write=store+'.name=field.value'}) {
  return `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
    <style>${css}</style><main>
    <label for="field">Display name</label><input id="field" autocomplete="off">
    <button>Save</button><output></output></main><script>
    const field=document.querySelector('input')
    field.value=${store}.name||''
    document.querySelector('button').onclick=()=>{
      ${write}
      document.querySelector('output').textContent='Saved'
    }</script>`
}
const save = [{input:'#field',value:''},{fill:'#field',value:'Ada'},{click:'button'},{text:'output',value:'Saved'}]
const scenarios = {save,reload:[...save,{reload:true},{input:'#field',value:'Ada'}]}
const server=createServer((req,res)=>{
  const name=req.url.slice(1)
  if(!Object.hasOwn(fixtures,name)) return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end(pageMarkup(fixtures[name]))
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const url=name=>'http://127.0.0.1:'+server.address().port+'/'+name
const widths=[390,1440]
const data={
  started:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,
  channel,playwright:require('playwright-core/package.json').version,
  checkerSha256:createHash('sha256').update(await readFile(checker)).digest('hex'),
  scenarios,oracle:[],runs:[],summary:[],
}
try {
  const browser=await chromium.launch({headless:true,channel,args:['--mute-audio','--disable-notifications']})
  data.browser=browser.version()
  try {
    for(const name of Object.keys(fixtures)) for(const width of widths) {
      const context=await browser.newContext({viewport:{width,height:900}})
      context.setDefaultTimeout(4000)
      const page=await context.newPage()
      await page.goto(url(name))
      await page.fill('input','Ada')
      await page.click('button')
      const layout=await page.evaluate(()=>{
        const label=document.querySelector('label')
        return {
          overflowPx:Math.max(0,document.documentElement.scrollWidth-innerWidth),
          clippedPx:Math.max(0,label.scrollWidth-label.getBoundingClientRect().width-1),
        }
      })
      await page.close()
      const reopened=await context.newPage()
      await reopened.goto(url(name))
      const value=await reopened.inputValue('input')
      const fault=value!=='Ada'||layout.overflowPx>0||layout.clippedPx>0
      assert.equal(fault,!['healthy','responsive'].includes(name)&&
        !(width===1440&&name.startsWith('narrow'))&&!(width===390&&name==='wideOverflow'),name+' '+width)
      data.oracle.push({name,width,value,...layout,fault})
      await context.close()
    }
  } finally {await browser.close()}
  for(const round of [1,2]) {
    const names=Object.keys(fixtures)
    if(round===2) names.reverse()
    for(const name of names) for(const strategy of round===1?['save','reload']:['reload','save']) {
      const start=performance.now()
      const {headless,results}=await check({url:url(name),steps:scenarios[strategy]})
      const elapsedMs=Math.round(performance.now()-start)
      assert.equal(headless,true)
      assert.deepEqual(results.map(r=>r.width),widths)
      for(const result of results) for(const error of result.errors) {
        assert.ok(['Horizontal overflow','Unexpected input'].includes(error),String(error))
      }
      data.runs.push({round,name,strategy,elapsedMs,results})
      console.log(round,name,strategy,elapsedMs)
    }
  }
  for(const strategy of Object.keys(scenarios)) for(const included of [[390],[1440],widths]) {
    const detected=[],missed=[],falseAlarms=[],clean=[]
    for(const name of Object.keys(fixtures)) {
      const fault=data.oracle.some(row=>row.name===name&&row.fault)
      const runs=data.runs.filter(run=>run.name===name&&run.strategy===strategy)
      assert.deepEqual(runs[0].results,runs[1].results)
      const failed=runs[0].results.some(row=>included.includes(row.width)&&row.errors.length>0)
      const bucket=fault?(failed?detected:missed):(failed?falseAlarms:clean)
      bucket.push(name)
    }
    data.summary.push({strategy,widths:included,detected,missed,falseAlarms,clean})
  }
  data.finished=new Date().toISOString()
  await writeFile(new URL('../evidence/browser-matrix.json',import.meta.url),JSON.stringify(data,null,2)+'\n')
} finally {server.close()}
