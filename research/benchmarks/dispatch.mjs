import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'

const base = '3a5294514ebdb2a56fd8dc29bc66e1f7b1574a12'
const fork = 'fbb1dfc102b6b95d08512c05dcbc043ded142c71'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
const source = (rev,path) => git('show', rev+':'+path)
function extract(text,name) {
  const start = text.indexOf('function '+name+'(')
  const end = text.indexOf('\n}',start)
  assert(start >= 0 && end > start, name)
  return text.slice(start,end+2)
}
function implementation(rev) {
  const prompt = source(rev,'packages/core/system-prompt/src/index.ts')
  const content = source(rev,'packages/llm/llm/src/content.ts')
  const dispatch = source(rev,'packages/llm/llm/src/index.ts')
  const extra = dispatch.includes('const orderedTools = stableTools(projectedTools.tools)')
  assert.equal(extra,rev===fork)
  const functions = [
    prompt.match(/const TOOL_ORDER_REST = '[^']+'/)[0],
    ...['orderTools','compareNames','compareToolNames'].map(name=>extract(prompt,name)),
    ...['withoutDeveloperMessages','toolDeclarations','rebaseAdditionOnlyHistory','projectToolUpdates'].map(name=>extract(content,name)),
    extra ? source(rev,'packages/llm/llm/src/stable-tools.ts').replace('export function','function') : '',
  ].join('\n')
  return runInNewContext(stripTypeScriptTypes(functions)+'\n({orderTools,projectToolUpdates,finish:'+(extra?'stableTools':'x=>x')+'})')
}
const before = implementation(base)
const after = implementation(fork)
const files = git('ls-tree','-r','--name-only',base,'snapshots/session').split('\n').filter(path=>path.endsWith('/tool-schemas.expected.json'))
assert.equal(git('diff','--name-only',base,'--','snapshots/session'), '')
const names = tools=>tools.map(tool=>tool.name)
const same = (a,b)=>JSON.stringify(a)===JSON.stringify(b)
const out = {base,fork,files:files.length,catalogs:0,declarations:0,uniqueNames:0,distinctOrders:0,unsorted:0,defaultChanged:0,reversedDefaultChanged:0,explicitTrials:0,explicitOverridden:0,additionTrials:0,additionChanged:0,prefixDisplaced:0}
const unique = new Set()
const orders = new Set()
for (const file of files) {
  const {initial,changes} = JSON.parse(readFileSync(file,'utf8'))
  const catalogs = [initial,...changes]
  for (const [i,tools] of catalogs.entries()) {
    const known = new Set(names(tools))
    for (const name of known) unique.add(name)
    orders.add(JSON.stringify(names(tools)))
    out.catalogs++
    out.declarations+=tools.length
    const direct = (impl,input,order)=>impl.finish(impl.projectToolUpdates([],impl.orderTools([...input],order,known),undefined).tools)
    const baseline = direct(before,tools)
    if (!same(names(tools),names(baseline))) out.unsorted++
    if (!same(baseline,direct(after,tools))) out.defaultChanged++
    if (!same(baseline,direct(after,tools.toReversed()))) out.reversedDefaultChanged++
    if (known.size>1) {
      out.explicitTrials++
      const order = [baseline.at(-1).name,'<unlisted-tools>']
      if (!same(direct(before,tools,order),direct(after,tools,order))) out.explicitOverridden++
    }
    if (!i) continue
    const prior = catalogs[i-1]
    const priorNames = new Set(names(prior))
    const additions = tools.filter(tool=>!priorNames.has(tool.name))
    if (!additions.length || !prior.length || prior.some(tool=>!known.has(tool.name))) continue
    out.additionTrials++
    const history = {tools:prior, updates:[{messageId:'m',additions}]}
    const messages = [{role:'developer',id:'m',content:additions.map(tool=>({type:'tool-addition',toolName:tool.name}))}]
    const project = impl=>impl.finish(impl.projectToolUpdates(messages,tools,'addition-only',history).tools)
    const original = project(before)
    const sorted = project(after)
    if (!same(original,sorted)) out.additionChanged++
    if (!same(names(prior),names(sorted.slice(0,prior.length)))) {
      out.prefixDisplaced++
      out.example ??= {file,i,previousFirst:prior[0].name,added:names(additions),firstDifference:names(original).findIndex((name,j)=>name!==sorted[j].name)}
    }
  }
}
out.uniqueNames=unique.size
out.distinctOrders=orders.size
console.log(JSON.stringify(out,null,2))
