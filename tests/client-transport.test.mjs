// Test the native wrapper contract in memory; no network or profile.
import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
const [file,expected='fixed']=process.argv.slice(2)
const raw=fs.readFileSync(file,'utf8')
assert.equal(raw.split('/*__FUSION_EDITOR_BODY__*/').length,2)
const modified=raw.replace('/*__FUSION_EDITOR_BODY__*/','function mountFusionEditor(root,options){capture(options.request);return {canLeave:()=>true,destroy(){}}}')
let send,actual,opts,net=0,row,component,status=200,parsed=0
const React={useRef:()=>({current:{ownerDocument:{createElement:()=>({remove(){}})},append(){}}}),useLayoutEffect:fn=>{fn()},createElement(){}}
const window={addEventListener(){},__ModuleLoader__:{load:r=>{const p=r.factory(()=>React);p.apply({get:()=>({inject:(_,f)=>f(),register:(o,c)=>{row=o;component=c}})})}}}
const base=new URL('https://local-harness.invalid/mounted/')
vm.runInNewContext(modified,{window,TextEncoder,JSON,fetch:async(p,o)=>{net++;actual=new URL(p,base);opts=o;return {ok:status===200,status,json:async()=>{parsed++;return {ok:true}}}}, capture:f=>{send=f}})
assert.equal(row.id,'fusion-assistants-v2');component()
const probe=await send({action:'list',payload:{}});assert(probe.ok);assert.equal(net,1);assert.equal(opts.credentials,'same-origin')
const url=actual.pathname,mode=opts.mode||'default',redir=opts.redirect||'default'
const cap=await send({action:'update',payload:{changes:{prompt:'界'.repeat(180000)}}})
const localRefusal=net===1&&cap.error?.code==='tooLarge'
if(expected==='fixed'){assert.equal(url,'/mounted/api/fusion-assistants-v2');assert.equal(mode,'same-origin');assert.equal(redir,'error');assert(localRefusal)
 const beforeNet=net,beforeParse=parsed;status=413
 const rejected=await send({action:'update',payload:{changes:{prompt:'ordinary'}}})
 assert.equal(rejected.error.code,'tooLarge');assert.equal(parsed,beforeParse);assert.equal(net,beforeNet+1)
 status=401;const denied=await send({action:'operationStatus',payload:{operationId:'fx-1893456000000-'+'0'.repeat(32)}})
 assert.equal(denied.error.code,'hostUnavailable');assert.equal(parsed,beforeParse);assert.equal(net,beforeNet+2)
 assert.equal(actual.pathname,'/mounted/api/fusion-assistants-v2');assert.equal(opts.method,'POST')
}
else{assert.equal(url,'/api/fusion-assistants-v2');assert(!localRefusal)}
console.log(JSON.stringify({mode:expected,pathname:url,fetchMode:mode,redirect:redir,oversizeRejectedBeforeNetwork:localRefusal}))
