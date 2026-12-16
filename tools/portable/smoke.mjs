import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve, sep} from 'node:path'
import {createRequire} from 'node:module'
// Run against an extracted copy after link.mjs, without creating a desktop window.
const root=resolve(process.argv[2])
const {version}=JSON.parse(readFileSync(join(root,'app/package.json'),'utf8'))
const cwd=mkdtempSync(join(tmpdir(),'even-desktop-test-'))
const runtime=join(root,'host')
const manifest=JSON.parse(readFileSync(join(runtime,'package.json'),'utf8'))
writeFileSync(join(cwd,'package.json'), JSON.stringify({name:'even-test',private:true,dsh:manifest.dsh}))
const req=createRequire(join(root,'app/lib/main.js'))
for (const name of ['electron-updater','semver','ws','@deepseek-ai/cordis','@deepseek-ai/dsh-api-gateway/stream-protocol','@deepseek-ai/dsh-error']) {
 if (!req.resolve(name).startsWith(root + sep)) throw Error('Package outside bundle '+name)
}
const proc=spawn(join(root,'electron/electron.exe'),['--expose-internals',join(runtime,'node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js'),runtime,cwd,join(root,'runtime'),join(root,'runtime/dependencies/pnpm/bin/pnpm.mjs'),join(root,'app/scripts/node-bin')],{
 cwd,windowsHide:true,stdio:['ignore','pipe','pipe','ipc'],
 env:{
   SystemRoot:process.env.SystemRoot, USERPROFILE:cwd, LOCALAPPDATA:cwd, APPDATA:cwd,
   TEMP:cwd, TMP:cwd, DSH_HOME:cwd, DSH_CLIENT_VERSION:version,
   EVENDEEPER_BACKGROUND_ONLY:'1',ELECTRON_RUN_AS_NODE:'1',NODE_PATH:'',NODE_OPTIONS:'',PATH:join(process.env.SystemRoot,'System32')}
})
const timer=setTimeout(()=>{ console.error('Desktop host timed out'); proc.kill() },90000)
proc.stderr.pipe(process.stderr)
proc.stdout.resume()
let ready=false
proc.on('message',m=>{
 if(m.type==='starting') proc.send({type:'desktop-auth',secret:randomBytes(32).toString('base64url')})
 if(m.type==='ready'){ready=true;console.log('Desktop host ready');proc.send({type:'shutdown'})}
 if(m.type==='error'||m.type==='fatal') console.error(m.message)
})
proc.on('exit',code=>{clearTimeout(timer);console.log('Host exit',code);process.exitCode=ready&&code===0?0:1})
