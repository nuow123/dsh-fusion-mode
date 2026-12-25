// Synthetic child for a particular private test home only. No network, listeners, child processes, real sessions or accounts.
import fs from 'node:fs'
import path from 'node:path'
import {syncBuiltinESMExports} from 'node:module'
import {createStore,dataRootForHome} from '../backend/store.mjs'
const [cmd,home,requestFile,tag,barrier]=process.argv.slice(2)
if(!fs.existsSync(path.join(home,'A2-SYNTHETIC')))throw Error('refusing non-fixture home')
const catalog=[{id:'fusion',label:'Fusion',rows:[]}]
const req=JSON.parse(fs.readFileSync(requestFile))
const store=createStore({root:dataRootForHome(home),catalog})
if(cmd==='barrier'){
  fs.writeFileSync(path.join(home,'ready-'+tag),'1',{flag:'wx'})
  for(let i=0;!fs.existsSync(barrier);i++){if(i>2000)throw Error('barrier timeout');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5)}
}
if(cmd==='crash'||cmd==='hold'){
  const intercept=(name,phase)=>{
    const fn=fs[name];fs[name]=function(...args){
      const a=String(args[0]),b=String(args[1])
      const hit=(phase==='before-record'&&name==='renameSync'&&b.endsWith('pending.json'))||
        (phase==='create-linked'&&name==='linkSync'&&/fusion-a-[a-f0-9]{32}\.json$/.test(b))||
        (phase==='after-update'&&name==='renameSync'&&/fusion-a-[a-f0-9]{32}\.json$/.test(b))||
        (phase==='after-receipt'&&name==='renameSync'&&/fx-\d{13}-[a-f0-9]{32}\.json$/.test(b))||
        (phase==='lock-linked'&&name==='linkSync'&&b.endsWith('.fusion-write.lock'))
      const x=fn.apply(this,args)
      if(hit){
        if(cmd==='crash')process.exit(71)
        fs.writeFileSync(path.join(home,'holding'),'1')
        for(let i=0;!fs.existsSync(barrier);i++){if(i>1200)throw Error('hold timeout');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5)}
      }
      return x
    }
  }
  intercept('renameSync',tag);intercept('linkSync',tag);syncBuiltinESMExports()
}
if(cmd==='fault-data-fsync'){
  const open=fs.openSync,sync=fs.fsyncSync;let stage
  fs.openSync=function(file,...args){const fd=open.call(this,file,...args);if(path.basename(String(file)).startsWith('.fusion-tmp-'))stage=fd;return fd}
  fs.fsyncSync=function(fd){if(fd===stage){stage=undefined;const e=new Error('injected I/O error');e.code='EIO';throw e}return sync.call(this,fd)}
}
if(cmd==='restricted'){
  const q=path.join(home,'fsync-only');let fd,code='ok'
  try{fd=fs.openSync(q,'wx');fs.writeFileSync(fd,'A2');fs.fsyncSync(fd)}catch(e){code=e.code||'err'}finally{if(fd!==undefined)fs.closeSync(fd)}
  const before=store.dispatch({action:'get',payload:{id:req.payload.id}})
  const write=store.dispatch(req),status=store.dispatch({action:'operationStatus',payload:{operationId:req.operationId}})
  const after=store.dispatch({action:'get',payload:{id:req.payload.id}})
  console.log(JSON.stringify({node:process.version,fsync:code,write,status,unchanged:before.ok&&after.ok&&before.data.revision===after.data.revision}));process.exit(0)
}
const x=store.dispatch(req)
console.log(JSON.stringify(x))
