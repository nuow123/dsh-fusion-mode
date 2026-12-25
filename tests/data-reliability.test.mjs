import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {spawn,spawnSync} from 'node:child_process'
import {createStore,dataRootForHome} from '../backend/store.mjs'
const base=process.env.FUSION_TEST_ROOT
if(!base)throw Error('Set FUSION_TEST_ROOT to a disposable synthetic directory')
const worker=fileURLToPath(new URL('./reliability-worker.mjs',import.meta.url))
const catalog=[{id:'fusion',label:'Fusion',rows:[]}]
const uuid=()=>randomUUID().replaceAll('-',''),key=(ms=Date.now())=>'fx-'+ms+'-'+uuid()
const nap=ms=>new Promise(r=>setTimeout(r,ms))
function make(){
 const home=fs.mkdtempSync(path.join(base,'reliability-'));fs.writeFileSync(path.join(home,'A2-SYNTHETIC'),'1')
 const root=dataRootForHome(home),store=createStore({root,catalog})
 const env={};for(const k of ['PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT'])if(process.env[k])env[k]=process.env[k]
 for(const k of ['HOME','USERPROFILE','DSH_HOME','APPDATA','LOCALAPPDATA','TEMP','TMP'])env[k]=home
 const call=(action,payload={},operationId)=>store.dispatch(operationId===undefined?{action,payload}:{action,payload,operationId})
 const ok=(action,payload,operationId)=>{const r=call(action,payload,operationId);assert(r.ok,JSON.stringify(r));return r}
 const status=id=>ok('operationStatus',{operationId:id}).data
 const write=(cmd,req,t='',gate='',flags=[])=>{
   const f=path.join(home,'request-'+uuid()+'.json');fs.writeFileSync(f,JSON.stringify(req))
   return {args:[...flags,worker,cmd,home,f,t,gate],options:{cwd:home,windowsHide:true,env,encoding:'utf8',timeout:15000}}
 }
 const child=(cmd,req,t,gate,flags)=>{const q=write(cmd,req,t,gate,flags);const r=spawnSync(process.execPath,q.args,q.options);return {...r,json:r.stdout?.trim()?JSON.parse(r.stdout):null}}
 const start=(cmd,req,t,gate)=>{
   const q=write(cmd,req,t,gate),c=spawn(process.execPath,q.args,{...q.options,stdio:['ignore','pipe','pipe']})
   let out='',err='';c.stdout.on('data',b=>out+=b);c.stderr.on('data',b=>err+=b)
   const done=new Promise((resolve,reject)=>{c.once('error',reject);c.once('close',code=>{try{assert.equal(code,0,err);resolve(JSON.parse(out))}catch(e){reject(e)}})})
   return done
 }
 const waitFor=async files=>{for(let i=0;!files.every(f=>fs.existsSync(f));i++){if(i>600)throw Error('timed out waiting for owned fixture workers');await nap(10)}}
 return {root,home,store,call,ok,status,child,start,waitFor}
}
const req=(action,payload,operationId=key())=>({action,payload,operationId})
test('operation query never creates storage; expired/malformed/non-mutating IDs cannot write',()=>{
 const f=make(),o=key();assert.equal(f.status(o).state,'notFound');assert(!fs.existsSync(f.root))
 assert.equal(f.call('create',{config:{}},key(Date.now()-8*864e5)).error.code,'operationExpired')
 assert.equal(f.call('create',{config:{}},key(Date.now()+3600000)).error.code,'invalidInput')
 assert.equal(f.call('list',{},o).error.code,'invalidInput');assert.equal(f.call('operationStatus',{operationId:'../bad'}).error.code,'invalidInput')
 assert(!fs.existsSync(f.root))
})
test('all six writes + unchanged save have exact durable result; response dropped before delivery; no replay or private text in metadata',()=>{
 const f=make(),all=[];const issue=(action,payload)=>{const r=req(action,payload),res=f.store.dispatch(r);assert(res.ok,JSON.stringify(res))
   // caller discards the response and verifies via a separately constructed store
   const ro=createStore({root:f.root,catalog}).dispatch({action:'operationStatus',payload:{operationId:r.operationId}})
   assert(ro.ok);assert.equal(ro.data.state,'committed');assert.equal(ro.data.id,res.data.id);assert.equal(ro.data.revision,res.data.revision)
   assert.deepEqual(res.operation,ro.data);assert.equal(f.store.dispatch(r).error.code,'operationKnown')
   const other={...r,action:'create',payload:{config:{name:'different semantic content'}}};assert.equal(f.store.dispatch(other).error.code,'operationMismatch')
   all.push(r.operationId);return res.data}
 const a=issue('create',{config:{name:'PRIVATE-TEST-NAME',description:'PRIVATE-TEST-DESCRIPTION',prompt:'PRIVATE-TEST-PROMPT'}})
 let b=issue('update',{id:a.id,expectedRevision:a.revision,changes:{prompt:'PRIVATE-TEST-CHANGE'}})
 const same=issue('update',{id:a.id,expectedRevision:b.revision,changes:{prompt:'PRIVATE-TEST-CHANGE'}});assert.equal(same.revision,b.revision)
 const c=issue('copy',{id:a.id,expectedRevision:b.revision});assert.notEqual(a.id,c.id)
 const imported=issue('import',{document:f.ok('export',{id:c.id}).data})
 b=issue('restore',{id:a.id,expectedRevision:b.revision,n:1})
 const d=issue('delete',{id:a.id,expectedRevision:b.revision})
 assert.equal(f.status(all.at(-1)).deleted,true);assert.equal(f.status(all[0]).revision,a.revision);assert.equal(d.deleted,true)
 assert.deepEqual(f.ok('list').data.assistants.filter(a=>!a.legacy).map(a=>a.id).sort(),[c.id,imported.id].sort())
 const p=path.join(f.root,'operations-v1'),names=fs.readdirSync(p)
 assert.equal(names.length,7);for(const name of names)assert(!fs.readFileSync(path.join(p,name),'utf8').includes('PRIVATE-TEST'))
})
for(const [phase,want] of [['before-record','notApplied'],['create-linked','committed'],['after-receipt','committed']])test('process exits at '+phase+'; concurrent restart and readonly receipt agree',async()=>{
 const f=make(),original=req('create',{config:{name:'crash-source'}})
 const x=f.child('crash',original,phase);assert.equal(x.status,71,x.stderr)
 const status=f.status(original.operationId);assert.equal(status.state,want)
 const gate=path.join(f.home,'go'),ids=Array.from({length:4},()=>req('create',{config:{name:'independent'}}))
 const jobs=ids.map((r,i)=>f.start('barrier',r,String(i),gate));await f.waitFor(ids.map((_,i)=>path.join(f.home,'ready-'+i)));fs.writeFileSync(gate,'1')
 const results=await Promise.all(jobs);assert(results.every(x=>x.ok),JSON.stringify(results));assert.equal(new Set(results.map(x=>x.data.id)).size,4)
 assert.equal(f.status(original.operationId).state,want);assert.equal(f.store.dispatch(original).error.code,'operationKnown')
 assert.equal(f.ok('list').data.assistants.length,want==='committed'?6:5)
 assert.deepEqual(fs.readdirSync(path.join(f.root,'coord-v1')),[]);assert(!fs.existsSync(path.join(f.root,'.fusion-write.lock')))
 assert(!fs.existsSync(path.join(f.root,'operations-v1','pending.json')))
 for(const n of fs.readdirSync(f.root).filter(n=>n.endsWith('.json')))assert.equal(fs.statSync(path.join(f.root,n)).nlink,1)
})
test('real processes competing on one revision cannot both succeed; committed operation survives later changes and repeated query',async()=>{
 const f=make(),a=f.ok('create',{config:{name:'A'}}).data,g=path.join(f.home,'go')
 const writes=Array.from({length:5},(_,i)=>req('update',{id:a.id,expectedRevision:a.revision,changes:{name:'c'+i}}))
 const jobs=writes.map((r,i)=>f.start('barrier',r,String(i),g));await f.waitFor(writes.map((_,i)=>path.join(f.home,'ready-'+i)));fs.writeFileSync(g,'1')
 const res=await Promise.all(jobs);assert.equal(res.filter(x=>x.ok).length,1,JSON.stringify(res));assert(res.filter(x=>!x.ok).every(x=>x.error.code==='conflict'))
 const win=res.find(x=>x.ok);assert.equal(win.data.generation,2);assert.equal(f.status(win.operation.operationId).revision,win.data.revision)
 const h=f.ok('history',{id:a.id}).data;assert.deepEqual(h.map(x=>x.n),[2,1])
 const crashing=req('update',{id:a.id,expectedRevision:win.data.revision,changes:{description:'crash'}})
 const r=f.child('crash',crashing,'after-update');assert.equal(r.status,71)
 assert.equal(f.status(crashing.operationId).state,'committed')
 const saved=f.ok('get',{id:a.id}).data;assert.equal(saved.generation,3)
 f.ok('update',{id:a.id,expectedRevision:saved.revision,changes:{name:'four'}})
 assert.equal(f.status(crashing.operationId).revision,saved.revision);assert.equal(f.store.dispatch(crashing).error.code,'operationKnown')
})
test('live owner is not reclaimed; status while fsync-confirmed journal precedes commit is pending, never notApplied',async()=>{
 const f=make(),op=req('create',{config:{name:'live'}}),g=path.join(f.home,'release'),j=f.start('hold',op,'before-record',g)
 await f.waitFor([path.join(f.home,'holding')])
 try{assert.equal(f.status(op.operationId).state,'pending');assert.equal(f.call('create',{config:{name:'other'}},key()).error.code,'busy')}
 finally{fs.writeFileSync(g,'1')}
 assert((await j).ok);assert.equal(f.status(op.operationId).state,'committed')
})
test('unknown foreign lock is never stolen; crashed pre-journal lock safely reclaimed; pre-publication fsync failure never accepted',()=>{
 const f=make(),a=f.ok('create',{config:{name:'base'}}).data,guard=path.join(f.root,'.fusion-write.lock');fs.writeFileSync(guard,'foreign')
 const hurt=req('update',{id:a.id,expectedRevision:a.revision,changes:{name:'notwritten'}})
 assert.equal(f.store.dispatch(hurt).error.code,'busy');assert.equal(fs.readFileSync(guard,'utf8'),'foreign');fs.unlinkSync(guard)
 assert.equal(f.child('crash',req('create',{config:{}}),'lock-linked').status,71)
 const fault=f.child('fault-data-fsync',hurt);assert.equal(fault.status,0);assert.equal(fault.json.error.code,'ioFailed')
 assert.equal(f.status(hurt.operationId).state,'notApplied');assert.equal(f.ok('get',{id:a.id}).data.revision,a.revision)
 assert.equal(f.store.dispatch(hurt).error.code,'operationKnown')
})
test('ambiguous externally edited pending file is unknown, preserved, and blocks new mutations (no blind reconciliation)',()=>{
 const f=make(),a=f.ok('create',{config:{name:'base'}}).data,op=req('update',{id:a.id,expectedRevision:a.revision,changes:{name:'other'}})
 assert.equal(f.child('crash',op,'before-record').status,71)
 const file=path.join(f.root,a.id+'.json');fs.appendFileSync(file,'\n  ')
 const before=fs.readFileSync(file);assert.equal(f.status(op.operationId).state,'unknown')
 assert.equal(f.call('create',{config:{name:'no'}},key()).error.code,'recoveryRequired');assert.deepEqual(fs.readFileSync(file),before)
 assert(fs.existsSync(path.join(f.root,'operations-v1','pending.json')))
})
test('warm catalog never trusts mtime or cached configs: external replacement, corrupt/link metadata and removal retire changed entries',()=>{
 const f=make(),a=f.ok('create',{config:{name:'AA'}}).data,active=new Map([[a.id,{revision:a.revision}]])
 assert.equal(f.store.inspectRoster(active).changes.size,0)
 const file=path.join(f.root,a.id+'.json'),s=fs.statSync(file),orig=fs.readFileSync(file,'utf8');fs.writeFileSync(file,orig.replaceAll('"AA"','"ZZ"'));fs.utimesSync(file,s.atime,s.mtime)
 const changes=f.store.inspectRoster(active);assert.equal(changes.changes.get(a.id).name,'ZZ');assert.equal(changes.listing.assistants[1].name,'ZZ')
 fs.writeFileSync(file,'bad');assert.equal(f.store.inspectRoster(active).listing.issues[0].code,'invalidRecord')
 fs.writeFileSync(file,orig);const other=path.join(f.root,'alias');fs.linkSync(file,other)
 assert.equal(f.store.inspectRoster(active).listing.issues[0].code,'unsafePath');fs.unlinkSync(other);fs.unlinkSync(file)
 assert.equal(f.store.inspectRoster(active).listing.assistants.length,1)
})
test('pinned restricted Node: existing data readable, required fsync denied, no weakened or partial success',()=>{
 const f=make(),a=f.ok('create',{config:{name:'stable'}}).data,op=req('update',{id:a.id,expectedRevision:a.revision,changes:{name:'must not apply'}})
 const dir=path.dirname(fileURLToPath(new URL('../backend/store.mjs',import.meta.url)))
 const r=f.child('restricted',op,'','',['--permission','--allow-fs-read='+worker,'--allow-fs-read='+dir,'--allow-fs-read='+path.join(path.dirname(dir),'persona.zh.txt'),'--allow-fs-read='+f.home,'--allow-fs-write='+f.home])
 assert.equal(r.status,0,r.stderr);assert.equal(r.json.fsync,'ERR_ACCESS_DENIED');assert.equal(r.json.write.error.code,'durabilityUnavailable');assert(r.json.unchanged);assert.equal(r.json.status.data.state,'notFound')
 console.log('restricted-fsync',JSON.stringify({node:r.json.node,code:r.json.fsync,storage:r.json.write.error.code,unchanged:r.json.unchanged,receipt:r.json.status.data.state}))
})

test('simultaneous identical operation IDs create exactly once; delayed replay returns that same immutable result',async()=>{
 const f=make(),original=req('create',{config:{name:'one'}}),g=path.join(f.home,'go')
 const jobs=Array.from({length:5},(_,i)=>f.start('barrier',original,String(i),g));await f.waitFor(jobs.map((_,i)=>path.join(f.home,'ready-'+i)));fs.writeFileSync(g,'1')
 const r=await Promise.all(jobs);assert.equal(r.filter(x=>x.ok).length,1);assert(r.filter(x=>!x.ok).every(x=>x.error.code==='operationKnown'))
 assert.equal(f.status(original.operationId).id,r.find(x=>x.ok).data.id);assert.equal(f.ok('list').data.assistants.length,2)
})
test('bounded receipts fail closed at capacity and fence expired IDs even when wall clock is set back (synthetic clock only)',()=>{
 const f=make(),issued=Date.now(),first=req('create',{config:{name:'ordinary'}});assert(f.store.dispatch(first).ok)
 const dir=path.join(f.root,'operations-v1'),sample=JSON.parse(fs.readFileSync(path.join(dir,first.operationId+'.json')))
 const oldId=key(issued-8*864e5),oldPath=path.join(dir,oldId+'.json')
 for(let i=0;i<4095;i++){const id=key(issued);fs.writeFileSync(path.join(dir,id+'.json'),JSON.stringify({...sample,operationId:id}),{flag:'wx'})}
 assert.equal(f.call('create',{config:{}},key()).error.code,'tooLarge')
 fs.writeFileSync(oldPath,JSON.stringify({...sample,operationId:oldId}),{flag:'wx'})
 // Free one currently valid slot in this test fixture, just as if one entry had naturally aged out.
 const fill=fs.readdirSync(dir).find(n=>n!==first.operationId+'.json'&&n!==oldId+'.json');fs.unlinkSync(path.join(dir,fill))
 assert(f.call('create',{config:{}},key()).ok);assert(!fs.existsSync(oldPath))
 const real=Date.now;try{Date.now=()=>issued-8*864e5
   assert.equal(f.status(oldId).state,'expired');assert.equal(f.call('create',{config:{}},oldId).error.code,'operationExpired')
 }finally{Date.now=real}
})
