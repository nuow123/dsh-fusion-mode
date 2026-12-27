// Real DSH plugin-manager operations using offline pnpm on one explicitly synthetic Windows profile.
// Call through candidate-matrix.py. Each phase has a fresh Node process.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import * as boot from '@deepseek-ai/dsh-app-boot'
import {runPluginCommand} from '@deepseek-ai/dsh-plugin-manager/operations'
const [phase,v,base,name,pnpm,pack,expectedFile]=process.argv.slice(2)
const d=path.resolve(base),profile=path.join(d,'profile'),home=path.join(d,'home'),stock='@deepseek-ai/dsh-web-app'
assert.deepEqual(fs.readFileSync(path.join(d,'FUSION-CANDIDATE-LAB'),'utf8'),'synthetic-only\n')
assert.equal(path.resolve(os.homedir()),home);assert.equal(process.env.DSH_HOME,path.join(d,'dsh-home'))
assert(['@local/dsh-fusion-mode','dsh-fusion-mode'].includes(name));assert.equal(boot.getDshRuntimeVersion(),v)
const installAnchor=path.resolve('node_modules/@deepseek-ai/dsh/package.json'),target=path.join(profile,'node_modules',...name.split('/'))
const oldPersona=path.join(home,'.dsh-fusion-mode','persona.md'),mark='<!-- fusion-mode: append -->\nSYNTHETIC_LEGACY {{model}}\n'
const digest=b=>createHash('sha256').update(b).digest('hex')
const context={dir:profile,profile:'fusion-candidate-synthetic',installAnchor,cwd:d}
const opts={command:process.execPath,args:[pnpm],execution:'cli',lockWaitMs:20000,outputBytes:8000}
const read=()=>boot.readProfileManifest('qa',profile)
const check=async(args)=>{
 const result=await runPluginCommand(context,args,opts)
 if(result.exitCode!==0){const msg=result.logPath&&fs.existsSync(result.logPath)?fs.readFileSync(result.logPath,'utf8').slice(-1900):'';throw Error('offline manager '+phase+' exit '+result.exitCode+' '+msg)}
}
const absSpec=path.resolve(pack),expected=JSON.parse(fs.readFileSync(expectedFile,'utf8'))
const fileHashes=(dir)=>Object.fromEntries(fs.readdirSync(dir,{withFileTypes:true,recursive:true}).filter(e=>e.isFile()).map(e=>{const p=path.join(e.parentPath,e.name);return [path.relative(dir,p).split(path.sep).join('/'),digest(fs.readFileSync(p))]}))
let result={phase,name,version:v,officialManager:true,installedFiles:0}
const seedFile=path.join(d,'seed.json'),reviewSeed=async()=>{
 if(!fs.existsSync(seedFile))return
 const seed=JSON.parse(fs.readFileSync(seedFile));const rf=path.join(home,'.dsh-fusion-mode','assistants-v2',seed.id+'.json')
 const rec=JSON.parse(fs.readFileSync(rf));assert.equal(rec.id,seed.id);assert.equal(digest(fs.readFileSync(rf)),seed.hash);assert.equal(rec.config.name,'SYNTHETIC_SEEDED')
 result.seedIdAndBytesPreserved=true
}
if(phase==='init'){
 boot.initProfile(profile,[stock]);fs.mkdirSync(path.dirname(oldPersona),{recursive:true});fs.writeFileSync(oldPersona,mark,{flag:'wx'});result.fresh=true
}else if(phase==='remove'||phase==='uninstall'){
 assert(Object.hasOwn(read().dependencies,name));await check(['remove','--config.offline=true','--config.ignore-scripts=true','--store-dir',path.join(d,'store'),name])
 assert(!Object.hasOwn(read().dependencies??{},name));assert(!read().dsh.profile.bundles.includes(name))
 assert(!fs.existsSync(target));assert(!boot.loadProfileDirectory('qa',profile,installAnchor).layers.some(l=>l.packageName===name));await reviewSeed();result.removed=true
}else{
 assert(['old','current','rollback','cold'].includes(phase))
 await check(['add','--offline','--ignore-scripts','--store-dir',path.join(d,'store'),absSpec])
 const manifest=JSON.parse(fs.readFileSync(path.join(target,'package.json')))
 assert.equal(manifest.name,name);assert.equal(manifest.version,expected.version);assert.equal(manifest.engines.dsh,expected.version==='2.1.2'?v:'>=0.3.0-rc.4 <0.5.0-0')
 const info=read();assert.equal(info.dsh.profile.bundles.filter(n=>n===name).length,1);assert(!Object.hasOwn(info.dependencies,name==='dsh-fusion-mode'?'@local/dsh-fusion-mode':'dsh-fusion-mode'))
 const view=boot.loadProfileDirectory('qa',profile,installAnchor);assert.deepEqual(view.skippedBundles,[]);assert.equal(view.layers.filter(l=>l.packageName===name).length,1)
 assert.deepEqual(fileHashes(fs.realpathSync(target)),expected.members);result.installedFiles=Object.keys(expected.members).length;result.installedVersion=manifest.version
 if(phase==='old'){
  const {createStore,dataRootForHome}=await import(pathToFileURL(path.join(target,'backend/store.mjs')))
  const store=createStore({root:dataRootForHome(home),catalog:[{id:'fusion',label:'Fusion',rows:[]}]})
  const r=store.dispatch({action:'create',payload:{config:{name:'SYNTHETIC_SEEDED',baseMode:'fusion',style:'custom',promptMode:'replace',prompt:'MIGRATION_SYNTHETIC_LITERAL {{model}}'}}})
  assert(r.ok);const file=path.join(home,'.dsh-fusion-mode','assistants-v2',r.data.id+'.json')
  fs.writeFileSync(seedFile,JSON.stringify({id:r.data.id,revision:r.data.revision,hash:digest(fs.readFileSync(file))}),{flag:'wx'})
 }
 await reviewSeed()
}
assert.equal(fs.readFileSync(oldPersona,'utf8'),mark);result.legacyUnchanged=true;console.log(JSON.stringify(result))
