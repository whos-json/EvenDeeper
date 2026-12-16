import { readdirSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync, lstatSync } from 'node:fs'
import { basename, dirname, join, resolve, relative } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'

const root = resolve(import.meta.dirname, '../..')
const desktop = join(root, 'apps/desktop')
const project = join(desktop, '.desktop-build/development/project')
const out = resolve(process.argv[2])
mkdirSync(out)
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const save = (path, data) => writeFileSync(join(out,path), JSON.stringify(data,null,2)+'\n')
function copy(source, destination) {
  cpSync(source,join(out,destination),{recursive:true,filter:path=>{
    if (/^(?:node_modules|__pycache__|.*\.pyc|.*\.pdb|\.git|\.env.*|\.npmrc|\.desktop-.*|.*\.tsbuildinfo|.*\.pem|.*\.key)$/i.test(basename(path)) && path!==source) return false
    if (lstatSync(path).isSymbolicLink()) throw Error('Unexpected link '+path)
    return true
  }})
}
const links = {}
const packages = new Map()
function collect(path) {
  const source = realpathSync(path)
  if(packages.has(source)) return packages.get(source)
  const id = 'p/'+packages.size
  packages.set(source,id)
  const manifest = read(join(source,'package.json'))
  if(relative(root,source).startsWith('node_modules')) copy(source,id)
  else {
    if(relative(root,source).startsWith('..')) throw Error('External source '+source)
    const files = new Set(['package.json','lib','LICENSE','README.md',...(manifest.files||[]).map(file=>file.split('/')[0])])
    for(const file of files) {
      if(!/^[\w.-]+$/.test(file)||file.startsWith('.')||file==='src'||file==='node_modules') continue
      if(existsSync(join(source,file))) copy(join(source,file),join(id,file))
    }
  }
  dependencies(source,id,manifest)
  return id
}
function dependencies(source,id,manifest) {
  const lookup = createRequire(join(source,'package.json'))
  for(const name of Object.keys({...manifest.dependencies,...manifest.peerDependencies,...manifest.optionalDependencies})) {
    const path = lookup.resolve.paths(name+'/package.json')?.map(dir=>join(dir,name)).find(dir=>existsSync(join(dir,'package.json')))
    if(path) links[id+'/node_modules/'+name]=collect(path)
    else if(manifest.dependencies?.[name]&&!manifest.optionalDependencies?.[name]) throw Error(source+' missing '+name)
  }
}
const runtime = read(join(project,'desktop-runtime.json'))
for(const pkg of runtime.sharedPackages) {
  const path = join(project,pkg.path)
  if(existsSync(join(path,'package.json'))) links['host/'+pkg.path]=collect(path)
}
// Generated host validators import the workspace version directly.
links['host/node_modules/zod']=collect(join(root,'node_modules/zod'))
const manifest=read(join(desktop,'package.json'))
dependencies(desktop,'app',manifest)
save('links.json',links)
copy(join(project,'desktop-runtime.json'),'host/desktop-runtime.json')
copy(join(project,'package.json'),'host/package.json')
for(const file of ['lib','resources','renderer','scripts/node-bin']) copy(join(desktop,file),'app/'+file)
save('app/package.json',{name:'evendeeper',productName:'EvenDeeper',version:manifest.version,type:'module',main:manifest.main})
copy(join(root,'LICENSE'),'LICENSE')
copy(realpathSync(join(desktop,'node_modules/electron/dist')),'electron')
cpSync(join(desktop,'.desktop-build/targets/win-x64/runtime/primary-runtime'),join(out,'runtime'),{
  recursive:true, filter:path=>!/^(__pycache__|.*\.pyc)$/i.test(basename(path)),
})
// Release symbols can embed the developer's home path in the PE debug directory.
for (const [source,id] of packages) {
  if (basename(source) !== 'cua-animations') continue
  const executable = join(out,id,'native/bin/win32-x64/dsh-cua-animator.exe')
  if (existsSync(executable) && readFileSync(executable).includes(homedir())) {
    throw Error('Rebuild the Windows animator with DebugType=None and DebugSymbols=false')
  }
}
for(const file of ['link.mjs','EvenDeeper.cmd','README.md']) copy(join(import.meta.dirname,file),file)
// Bundler region comments can contain absolute paths on the build machine.
for (const directory of ['p','app']) {
  const base = join(out,directory)
  for (const entry of readdirSync(base,{recursive:true,withFileTypes:true})) {
    if (!entry.isFile() || !/\.(?:[cm]?js|map|css|json)$/.test(entry.name)) continue
    const file = join(entry.parentPath,entry.name)
    const content = readFileSync(file,'utf8')
    const clean = content.replaceAll(root.replaceAll('\\','\\\\'),'.').replaceAll(root.replaceAll('\\','/'),'.').replaceAll(root,'.')
    if (clean!==content) writeFileSync(file,clean)
  }
}
console.log(packages.size,'packages')
