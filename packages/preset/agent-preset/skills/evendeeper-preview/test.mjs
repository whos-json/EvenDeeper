import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoVerify, check } from './check.mjs'
test('save survives a reload, regression and overflow fail', async t=>{
  const server=createServer((req,res)=>{
    res.setHeader('Content-Type','text/html')
    res.end(`<meta name="viewport" content="width=device-width"><input id="field"><button onclick="localStorage.value=field.value">Save</button><script>field.value=localStorage.value||''</script>${req.url==='/bad'?'<div style="width:900px;height:30px"></div>':''}`)
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const url='http://127.0.0.1:'+server.address().port
  const steps=[{input:'#field',value:''},{fill:'#field',value:'Ada'},{click:'button'},{reload:true},{input:'#field',value:'Ada'}]
  assert.equal((await check({url,steps})).passed,true)
  const bad=await check({url:url+'/bad',steps})
  assert.deepEqual(bad.results.map(r=>r.errors),[['Horizontal overflow'],[]])
  assert.equal(bad.passed,false)
  assert.equal((await check({url,steps:steps.slice(0,-1)})).passed,false)
})

test('blocks a second loopback server and refuses absent-only assertions', async t=>{
  let hits=0
  const other=createServer((_req,res)=>{hits++; res.end()})
  await new Promise(resolve=>other.listen(0,'127.0.0.1',resolve))
  t.after(()=>other.close())
  const destination='http://127.0.0.1:'+other.address().port
  const server=createServer((req,res)=>{
    if(req.url==='/redirect') {
      res.writeHead(302,{location:destination})
      res.end()
      return
    }
    res.setHeader('Content-Type','text/html')
    res.end('<button onclick="this.remove()">Dismiss</button><img src="/redirect"><img src="'+destination+'">')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const url='http://127.0.0.1:'+server.address().port
  const steps=[{visible:'button'},{click:'button'},{hidden:'button'},{hidden:'.typo'}]
  const report=await check({url,steps})
  assert.equal(report.headless,true)
  assert.equal(report.passed,false)
  for(const {errors} of report.results) {
    assert.ok(errors.includes('Blocked cross-origin request'))
    assert.ok(errors.includes('Blocked cross-origin redirect'))
    assert.ok(errors.includes('Assert visible before hidden'))
  }
  assert.equal(hits,0)
  await assert.rejects(check({url:'https://example.org',steps}),/local HTTP/)
})

test('automatic previews default on and honor a project opt-out', async t=>{
  const root = await mkdtemp(join(tmpdir(), 'even-preview-config-'))
  t.after(()=>rm(root, {recursive:true, force:true}))
  await mkdir(join(root, '.claude'))
  const path = join(root, '.claude', 'launch.json')
  assert.equal(await autoVerify(root), true)
  for (const value of [true, false, undefined]) {
    await writeFile(path, JSON.stringify({ autoVerify:value, configurations:[] }))
    assert.equal(await autoVerify(root), value !== false)
  }
  await writeFile(path, '{"autoVerify":"false"}')
  await assert.rejects(autoVerify(root), /boolean autoVerify/)
  await writeFile(path, '{')
  await assert.rejects(autoVerify(root), SyntaxError)
})
