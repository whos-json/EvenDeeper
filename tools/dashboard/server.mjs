import http from 'node:http'
import fs from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
const run=promisify(execFile)
const files={'/capabilities':['research/CAPABILITIES.md','text/plain'],'/':['tools/dashboard/index.html','text/html'],'/fish.png':['packages/client/ui-brand-official/src/client/assets/evendeeper.png','image/png'],'/project':['research/PROJECT.md','text/plain'],'/research':['research/LEDGER.md','text/plain']}
const stat=p=>fs.statSync(p,{throwIfNoEntry:false})?.mtimeMs
let state={},busy=false
async function refresh(){
 if(busy)return
 busy=true
 try{
 const git=async(...args)=>(await run('git',args,{windowsHide:true,maxBuffer:8e6})).stdout.trimEnd()
 const changes=(await git('status','--porcelain','-uall')).split('\n').filter(Boolean).map(x=>x.slice(3))
 const suites=['evtest2','evtodo','evbrand2','browser-test','memory'].map(id=>{
 const saved='research/evidence/'+(id==='browser-test'?'preview-tests':id)+'.txt',path='tools/dashboard/.runs/'+id+'.json'
 const previous=fs.readFileSync(saved,'utf8').match(/(?:Tests\s+|pass )(\d+)/)?.[1]
 const summary=fs.readFileSync(saved,'utf8').split('\n').find(line=>/^\s*Tests\s/.test(line))||''
 let result={status:summary.match(/\d+ failed|\d+ skipped/g)?.join(' · ')||'Recorded',count:Number(summary.match(/(\d+) passed/)?.[1]||previous||0),time:stat(saved)}
 if(stat(path)>=result.time){
 result=JSON.parse(fs.readFileSync(path))
 if(result.status==='Running')try{process.kill(result.pid,0)}catch{result.status='Interrupted'}
 }
 return result
 })
 const artifacts=['apps/desktop/lib/main.js','apps/desktop/lib/preload-app.cjs','apps/desktop/lib/welcome/welcome.js'].map(stat)
 state={time:Date.now(),suites,branch:await git('branch','--show-current'),files:changes.length,latest:changes.map(name=>({name,time:stat(name)})).filter(x=>x.time).sort((a,b)=>b.time-a.time).slice(0,10),built:artifacts.every(Boolean)?Math.max(...artifacts):null}
 }catch(e){state={error:true}}finally{busy=false}
}
await refresh()
setInterval(refresh,2500)
http.createServer((req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 if(!['127.0.0.1:4387','localhost:4387'].includes(req.headers.host))return res.writeHead(403).end()
 if(req.url==='/status')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(state))
 if(!Object.hasOwn(files,req.url))return res.writeHead(404).end()
 const [path,type]=files[req.url]
 res.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(fs.readFileSync(path))
}).listen(4387,'127.0.0.1')
