// Synthetic backend/bridge benchmark. No network, real profiles, model, or modifications to installed packages.
// node capacity.mjs BUNDLE OFFICIAL_@deepseek-ai NEW_FIXTURE_ROOT OUT.json [baseline|candidate]
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {registerHooks,createRequire} from 'node:module'
import {performance} from 'node:perf_hooks'
import {createHash,randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
const [bundle,official,fixture,out,tag,role,count,phase]=process.argv.slice(2)
const self=new URL(import.meta.url)
const abs=p=>path.resolve(p)
if(!role){
  fs.mkdirSync(fixture,{recursive:false})
  const env={};for(const k of ['PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT'])if(process.env[k])env[k]=process.env[k]
  for(const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','DSH_HOME','TEMP','TMP'])env[k]=fixture
  const run=(...args)=>{const x=spawnSync(process.execPath,[self.pathname.replace(/^\/([A-Za-z]:)/,'$1'),bundle,official,fixture,out,tag,...args],{encoding:'utf8',windowsHide:true,env,timeout:180000});assert.equal(x.status,0,x.stderr);return JSON.parse(x.stdout)}
  const results=[]
  for(const n of [1,32,128,256]){
    run('seed',String(n))
    const raw={cold:[],warm:[],bulk:[],rss:[],heap:[],reads:[],bulkReads:[]}
    // Each cold trial is a new OS process with a fresh bridge; filesystem cache is NOT flushed.
    for(let i=0;i<5;i++){const d=run('measure',String(n),String(i));for(const k in raw)raw[k].push(...d[k])}
    const summary={};for(const [k,vs] of Object.entries(raw)){const s=[...vs].sort((a,b)=>a-b),p=q=>+s[Math.ceil(q*s.length)-1].toFixed(3);summary[k]={n:s.length,p50:p(.5),p95:p(.95)}}
    results.push({assistants:n,summary,raw})
    fs.writeFileSync(out,JSON.stringify({tag,node:process.version,platform:process.platform,fixture:'owner bridge Fetch; official rc.5 base YAML/include; synthetic in-memory registry; not GUI/HTTP/full-host',method:'5 fresh process initializations, 4 warm list + 2 timed batches of min(4,N) per process, 128-byte synthetic prompts, nearest rank, memory bytes, file descriptor reads incl EOF; no OS cache purge',results},null,2))
    console.log(n,JSON.stringify(summary))
  }
}else{
  const rootFile=path.join(fixture,'n'+count)
  const {createStore,dataRootForHome}=await import(pathToFileURL(path.join(bundle,'backend/store.mjs')))
  const cat=[{id:'fusion',label:'Fusion',rows:[]}]
  const n=Number(count)
  if(role==='seed'){
    fs.mkdirSync(rootFile)
    const store=createStore({root:dataRootForHome(rootFile),catalog:cat})
    for(let i=0;i<n;i++)assert.ok(store.dispatch({action:'create',payload:{config:{name:'Synthetic '+i,prompt:'x'.repeat(128)}}}).ok)
    console.log('{}')
  }else{
    const anchor=createRequire(path.join(official,'dsh','package.json'))
    registerHooks({resolve(s,c,next){if(s.startsWith('@deepseek-ai/')&&(c.parentURL||'').startsWith(pathToFileURL(bundle).href))return {url:pathToFileURL(anchor.resolve(s)).href,shortCircuit:true};return next(s,c)}})
    const {parseEntryYaml,stringifyEntryYaml}=await import(pathToFileURL(anchor.resolve('@deepseek-ai/cordis-plugin-include')))
    const target=JSON.parse(fs.readFileSync(path.join(bundle,'host/target.json')))
    for(const [rel,sum] of Object.entries(target.pins)){const bytes=fs.readFileSync(path.join(official,rel));assert.equal(createHash('sha256').update(bytes).digest('hex'),sum)}
    const bases=new Map()
    for(const id of ['standard','chat','cordis','ptc','minimal','fusion']){
      const f=id==='fusion'?path.join(bundle,'cordis.patch.yml'):path.join(official,'dsh-web-app/presets',id+'.patch.yml')
      const row=parseEntryYaml(fs.readFileSync(f,'utf8')).flatMap(x=>x.insert||[]).find(x=>x.id==='preset-'+id)
      assert(row);bases.set(id,row.config.plugins)
    }
    const docs=new Map([...bases].map(([id,rows])=>[id,stringifyEntryYaml(rows,{lineWidth:-1})]))
    const roster=new Map(),reg={readDocument:async id=>({agentPreset:id,content:docs.get(id)}),register:async def=>{assert(!roster.has(def.id));roster.set(def.id,def);return ()=>roster.delete(def.id)}}
    const {createHostBridge}=await import(pathToFileURL(path.join(bundle,'host/adapter.mjs')))
    const ctx={agentPresets:reg,logger:{warn(){throw Error('unexpected bridge warning')}}}
    let reads=0;const read=fs.readSync;fs.readSync=function(...args){reads++;return read.apply(this,args)}
    const started=performance.now(),bridge=createHostBridge(ctx,{root:dataRootForHome(rootFile),bases});assert(await bridge.initialized);assert.equal(roster.size,n)
    const raw={cold:[performance.now()-started],warm:[],bulk:[],rss:[],heap:[],reads:[],bulkReads:[]}
    const call=async(action,payload={},mutation=false)=>{const body={action,payload};if(mutation&&tag==='candidate')body.operationId='fx-'+Date.now()+'-'+randomUUID().replaceAll('-','');const r=await bridge.fetch(new Request('http://localhost/api/fusion-assistants-v2',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));assert.equal(r.status,200);const j=await r.json();assert(j.ok,JSON.stringify(j));return j.data}
    let list=(await call('list')).assistants.filter(a=>!a.legacy);assert.equal(list.length,n)
    const mem=()=>{const m=process.memoryUsage();raw.rss.push(m.rss);raw.heap.push(m.heapUsed)}
    mem()
    for(let k=0;k<4;k++){let t=performance.now(),rr=reads;assert.equal((await call('list')).assistants.length,n+1);raw.warm.push(performance.now()-t);raw.reads.push(reads-rr);mem()}
    for(let b=0;b<2;b++){let t=performance.now(),rr=reads;for(let i=0;i<Math.min(4,n);i++){const idx=(Number(phase)*8+b*4+i)%n;const a=list[idx];list[idx]=await call('update',{id:a.id,expectedRevision:a.revision,changes:{description:'synthetic-'+phase+'-'+b+'-'+i}},true)}raw.bulk.push(performance.now()-t);raw.bulkReads.push(reads-rr);mem()}
    await bridge.close();assert.equal(roster.size,0);console.log(JSON.stringify(raw))
  }
}
