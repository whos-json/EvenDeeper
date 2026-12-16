import {spawn} from 'node:child_process'
import fs from 'node:fs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('../../',import.meta.url)))
fs.mkdirSync('tools/dashboard/.runs',{recursive:true})
const suites={evtest2:['packages/llm/llm-pi-ai/tests/adapter.spec.ts','packages/llm/llm-deepseek/tests/adapter.spec.ts','packages/goal/goal-round-driver/tests','packages/llm/llm/tests/stable-tools.spec.ts','packages/llm/llm-pi-ai/tests/cache-options.spec.ts'],evtodo:['packages/todo/tool-todo/tests'],evbrand2:['packages/client/ui-brand-official/tests/browser-plugin.client.spec.tsx'],'browser-test':null,memory:['packages/context/agent-instructions/tests/agent-instructions.spec.ts']}
for(const [id,paths] of Object.entries(suites)){
 const base='tools/dashboard/.runs/'+id
 const save=(status,count=0)=>{fs.writeFileSync(base+'.tmp',JSON.stringify({pid:process.pid,time:Date.now(),status,count}));fs.renameSync(base+'.tmp',base+'.json')}
 save('Running')
 const child=spawn(process.execPath,paths?['node_modules/vitest/vitest.mjs','run',...paths]:['--test','packages/preset/agent-preset/skills/evendeeper-preview/test.mjs'],{windowsHide:true,env:{...process.env,NO_COLOR:'1'}})
 let log=''
 for(const output of [child.stdout,child.stderr])output.on('data',chunk=>log+=chunk)
 const code=await new Promise(resolve=>child.on('close',resolve))
 fs.writeFileSync(base+'.txt',log)
 const summary=log.split('\n').find(line=>/^\s*Tests\s/.test(line))||''
 const count=Number(paths?summary.match(/(\d+) passed/)?.[1]:log.match(/pass (\d+)/)?.[1])
 const failures=summary.match(/\d+ failed|\d+ skipped/g)?.join(' · ')
 save(code===0&&count?'Passed':(failures||'Check log'),count||0)
 if(code!==0||!count)process.exitCode=1
}
