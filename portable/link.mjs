import { mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, lstatSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

for(const [name,id] of Object.entries(JSON.parse(readFileSync(new URL('./links.json',import.meta.url),'utf8')))) {
  if(!/^(?:host|app|p\/\d+)\/node_modules\/(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)||!/^p\/\d+$/.test(id)) throw Error('Invalid package path '+name)
  const link=join(import.meta.dirname,name)
  const target=join(import.meta.dirname,id)
  const stat=lstatSync(link,{throwIfNoEntry:false})
  if(stat) {
    if(!stat.isSymbolicLink()) throw Error('Unexpected directory '+link)
    if(readlinkSync(link)===target) continue
    unlinkSync(link)
  }
  mkdirSync(dirname(link),{recursive:true})
  symlinkSync(realpathSync(target),link,'junction')
}

const shared = join(import.meta.dirname, 'p', 'node_modules')
const modules = join(import.meta.dirname, 'host', 'node_modules')
const current = lstatSync(shared, {throwIfNoEntry:false})
if (current && !current.isSymbolicLink()) throw Error('Unexpected shared package directory')
if (!current || readlinkSync(shared) !== modules) {
  if (current) unlinkSync(shared)
  symlinkSync(modules, shared, 'junction')
}
