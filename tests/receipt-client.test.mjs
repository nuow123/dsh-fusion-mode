// Exercise the actual closed-over client functions with the real backend and synthetic records.
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{webcrypto}from'node:crypto';
import{createStore,dataRootForHome}from'../backend/store.mjs';import{spawn}from'node:child_process';import{fileURLToPath}from'node:url';
const raw=fs.readFileSync(new URL('../frontend/client.js',import.meta.url),'utf8'),ctx=vm.createContext({TextEncoder,crypto:webcrypto,Date});
const api=vm.runInContext(raw.slice(0,raw.indexOf('export function mountFusionEditor('))+';({newFusionOperationId,submitFusionWrite,queryFusionReceipt,locateFusionReceipt})',ctx);
const fixture=()=>{const dir=fs.mkdtempSync(path.join(process.env.FUSION_TEST_ROOT||os.tmpdir(),'fusion-a5-receipt-'));const st=createStore({root:dataRootForHome(dir),catalog:[{id:'fusion',label:'Fusion',rows:[]}]});return body=>st.dispatch(JSON.parse(JSON.stringify(body)))};
const cfg=name=>({name,description:'',style:'fusion',baseMode:'fusion',promptMode:'default',prompt:'',overrides:{}});
const op=(action='create',expectedId=null)=>({operationId:api.newFusionOperationId(),action,expectedId});
test('100 independently assigned operation numbers; unavailable entropy refuses before sending',()=>{let ids=Array.from({length:100},()=>api.newFusionOperationId());assert.equal(new Set(ids).size,100);assert(ids.every(id=>/^fx-\d{13}-[0-9a-f]{32}$/.test(id)));assert.throws(()=>api.newFusionOperationId({}),e=>e.code==='receiptUnavailable')});
test('one committed write / lost response: exact readback; no second mutation',async()=>{const s=fixture(),x=op(),calls=[];let refresh=0;
const r=await api.submitFusionWrite(async m=>{calls.push(m);const v=s(m);if(m.action==='create')throw Error('response lost');return v},'create',{config:cfg('first')},x,()=>assert.fail(),()=>refresh++);
assert.deepEqual(calls.map(m=>m.action),['create','operationStatus','get']);assert.equal(calls[0].operationId,calls[1].payload.operationId);assert.equal(refresh,1);assert.equal(r.data.revision,r.operation.revision);assert.equal(r.data.id,r.operation.id)});
test('later independent update is not returned as the earlier committed operation',async()=>{const s=fixture(),x=op();let held;const r=await api.submitFusionWrite(async m=>{const v=s(m);if(m.action==='create'){assert(s({action:'update',payload:{id:v.data.id,expectedRevision:v.data.revision,changes:{name:'later'}}}).ok);throw Error('lost')}return v},'create',{config:cfg('first')},x,v=>held=v,()=>{});
assert(!r.ok);assert.equal(held.state,'committed');assert.equal(held.operationId,x.operationId)});
test('transient durability failure never treated as proof of notApplied',async()=>{const x=op(),calls=[];let held;const r=await api.submitFusionWrite(async m=>{calls.push(m.action);return m.action==='create'?{ok:false,error:{code:'durabilityUnavailable'}}:{ok:true,data:{operationId:x.operationId,state:'notFound'}}},'create',{config:cfg('x')},x,v=>held=v,()=>assert.fail());assert(!r.ok);assert.deepEqual(calls,['create','operationStatus']);assert.equal(held.state,'notFound');assert(held.durabilityBlocked)});
test('invalid or unknown receipt cannot be claimed as our own; no second writes',async()=>{for(const state of ['pending','notFound','expired','notApplied','unknown','bogus','wrong-id']){const x=op(),calls=[];let held;const r=await api.submitFusionWrite(async m=>{calls.push(m.action);if(m.action==='create')throw Error();return{ok:true,data:{operationId:state==='wrong-id'?op().operationId:x.operationId,state}}},'create',{},x,v=>held=v,()=>assert.fail());assert(!r.ok);assert.deepEqual(calls,['create','operationStatus']);assert.equal(held.state,['bogus','wrong-id'].includes(state)?'unknown':state)}});
test('transport 413 cannot cause a lookup or a retry',async()=>{const x=op(),calls=[];const r=await api.submitFusionWrite(async m=>{calls.push(m.action);return{ok:false,error:{code:'tooLarge'}}},'create',{},x,()=>assert.fail(),()=>assert.fail());assert.equal(r.error.code,'tooLarge');assert.deepEqual(calls,['create'])});
test('confirmed deleted record is reconstructed only from its exact tombstone receipt',async()=>{const s=fixture(),v=s({action:'create',payload:{config:cfg('target')}}),x=op('delete',v.data.id),calls=[];
const r=await api.submitFusionWrite(async m=>{calls.push(m.action);const t=s(m);if(m.action==='delete')throw Error();return t},'delete',{id:v.data.id,expectedRevision:v.data.revision},x,()=>assert.fail(),()=>{});assert.deepEqual(calls,['delete','operationStatus']);assert(r.data.deleted);assert.equal(r.data.id,v.data.id);assert.equal(r.data.revision,r.operation.revision)});

test('a real writer pending at journal publication later resolves to the same exact ID and revision; one delivery',async()=>{
 const home=fs.mkdtempSync(path.join(process.env.FUSION_TEST_ROOT||os.tmpdir(),'late-pending-')),s=createStore({root:dataRootForHome(home),catalog:[{id:'fusion',label:'Fusion',rows:[]}]})
 fs.writeFileSync(path.join(home,'A2-SYNTHETIC'),'1',{flag:'wx'})
 const f=path.join(home,'request.json'),gate=path.join(home,'release'),holding=path.join(home,'holding'),x=op(),calls=[]
 const env={};for(const k of ['PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT'])if(process.env[k])env[k]=process.env[k]
 for(const k of ['HOME','USERPROFILE','DSH_HOME','APPDATA','LOCALAPPDATA','TEMP','TMP'])env[k]=home
 let done,held
 const send=async m=>{
  calls.push(m.action)
  if(m.action!=='create')return s.dispatch(JSON.parse(JSON.stringify(m)))
  fs.writeFileSync(f,JSON.stringify(m),{flag:'wx'})
  const child=spawn(process.execPath,[fileURLToPath(new URL('./reliability-worker.mjs',import.meta.url)),'hold',home,f,'before-record',gate],{cwd:home,env,windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:12000})
  let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b)
  done=new Promise(resolve=>{child.once('error',e=>resolve({error:e.message}));child.once('close',code=>resolve({code,stdout,stderr}))})
  for(let i=0;!fs.existsSync(holding);i++){if(i>500)throw Error('synthetic writer failed to reach pending journal');await new Promise(r=>setTimeout(r,8))}
  throw Error('only the original response is unavailable')
 }
 try{
  const result=await api.submitFusionWrite(send,'create',{config:cfg('Synthetic real pending')},x,r=>held=r,()=>assert.fail())
  assert.equal(result.error.code,'checkReceipt');assert.equal(held.state,'pending');assert.deepEqual(calls,['create','operationStatus'])
 }finally{fs.writeFileSync(gate,'1',{flag:'wx'})}
 const res=await done;assert.equal(res?.code,0,res?.stderr||res?.error);const applied=JSON.parse(res.stdout)
 const committed=await api.queryFusionReceipt(send,x),read=await api.locateFusionReceipt(send,committed)
 assert(applied.ok);assert.equal(committed.state,'committed');assert.equal(read.location.kind,'exact')
 assert.equal(committed.id,applied.data.id);assert.equal(read.detail.revision,applied.data.revision);assert.deepEqual(calls,['create','operationStatus','operationStatus','get'])
})
test('receipt identity and read-result metadata are checked before claiming any version',async()=>{
 const s=fixture(),x=op(),r=s({action:'create',payload:{config:cfg('Synthetic metadata')},operationId:x.operationId}),status=r.operation
 assert(r.ok)
 for(const bad of [{operationId:op().operationId},{id:'fusion'},{revision:null},{generation:0},{deleted:'false'},{deleted:true}])
  assert.equal((await api.queryFusionReceipt(async()=>({ok:true,data:{...status,...bad}}),x)).state,'unknown')
 const clean=await api.queryFusionReceipt(async()=>({ok:true,data:{...status,privateText:'not receipt metadata'}}),x)
 assert.deepEqual(Object.keys(clean).sort(),['deleted','generation','id','operationId','revision','state'])
 for(const change of [{id:'fusion-a-'+'f'.repeat(32)},{generation:2},{generation:1,revision:'f'.repeat(64)},{revision:'invalid'},{generation:-1}]){
  const {location,detail}=await api.locateFusionReceipt(async()=>({ok:true,data:{...r.data,...change}}),clean)
  assert.equal(location.kind,'unverified');assert.equal(detail,undefined)
 }
})
