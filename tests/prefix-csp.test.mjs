// Two-port, fixed-origin prefix fixture only. The hop explicitly rejects credential-bearing
// requests. No user identity, token rewriting, global proxy setup, model or external host.
import http from 'node:http'
import net from 'node:net'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {createStore,dataRootForHome} from '../backend/store.mjs'
const [bundle,out,browser,mode='candidate']=process.argv.slice(2),baseLine=mode==='baseline'
if(![bundle,out,browser].every(x=>x&&path.isAbsolute(x)))throw Error('absolute synthetic bundle/output/browser paths required')
fs.mkdirSync(out,{recursive:false});const profile=path.join(out,'browser');fs.mkdirSync(profile)
const prefix='/qa/mounted/',route='/api/fusion-assistants-v2',cap=512*1024,limit=cap
const csp="default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
for(const k of ['home','data','local','tmp'] )fs.mkdirSync(path.join(out,k))
const store=createStore({root:dataRootForHome(path.join(out,'home')),catalog:[{id:'fusion',label:'Fusion',rows:[]},{id:'standard',label:'标准',rows:[]}]})
let resolveResult;const finished=new Promise(r=>resolveResult=r),traffic=[],results={}
const receipts=[];const delivered=[],html='<!doctype html><html><head><meta charset="utf-8"><title>A3 local prefix contract</title><script defer src="prelude.js"></script><script defer src="client.js"></script><script defer src="scenario.js"></script></head><body><main id="root"></main></body></html>'
function prelude(){
 window.cspEvents=[];window.addEventListener('securitypolicyviolation',e=>window.cspEvents.push({directive:e.effectiveDirective,blocked:e.blockedURI==='inline'?'inline':'other'}))
 // Thin slot/React mount harness; the packaged editor and browser Fetch/DOM are unchanged.
 window.__ModuleLoader__={load(m){const React={useRef:()=>({current:document.getElementById('root')}),useEffect:f=>{f()},createElement(){}}
 const mod=m.factory(()=>React);const slot={inject:(n,f)=>f(),register:(_,view)=>view()};mod.apply({get:n=>n==='slots'?slot:undefined})}}
}
async function scenario(){
 const wait=async(fn)=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,20))}throw Error('render deadline')}
 try{
  await wait(()=>document.querySelector('[data-fusion="refresh"]')&&!document.querySelector('[data-fusion="refresh"]').disabled)
  const root=document.querySelector('.fusion-editor');const firstStyle=getComputedStyle(root).containerType
  const names=Array.from(document.querySelectorAll('option')).map(x=>x.value)
  const link=root.querySelector('link[rel=stylesheet]');if(link)await wait(()=>getComputedStyle(root).containerType==='inline-size')
  const c=document.querySelector('[data-fusion="create-name"]'),b=document.querySelector('[data-fusion="create"]');if(!c||!b)throw Error('controls absent')
  c.value='A3_PREFIX_FIXTURE';c.dispatchEvent(new Event('input',{bubbles:true}));b.click()
  await wait(()=>Array.from(document.querySelectorAll('button,option,h3')).some(x=>x.textContent.includes('A3_PREFIX_FIXTURE')))
  const res={document:location.pathname,style:getComputedStyle(root).containerType,firstStyle,link:link?new URL(link.href).pathname:null,
    promptSentAsData:true,catalog:names.includes('standard'),events:window.cspEvents,hasCSSStyleElement:!!root.querySelector('style')};await fetch('result',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(res)})
 }catch(e){await fetch('result',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({error:String(e.message).slice(0,90),events:window.cspEvents})})}
}
const raw=fs.readFileSync(path.join(bundle,'client.js')), stylesheet=baseLine?null:fs.readFileSync(path.join(bundle,'frontend/editor.css'))
function answer(res,status,type,data=''){res.writeHead(status,{'content-type':type,'content-security-policy':csp,'x-content-type-options':'nosniff','cache-control':'no-store','connection':'close'});res.end(data)}
const fixed=new Map([['/','text/html'],['/client.js','text/javascript'],['/scenario.js','text/javascript'],['/prelude.js','text/javascript'],[route,'application/json'],[route+'/editor.css','text/css'],['/result','application/json']])
function bounded(req,res,max,callback){
 let n=0,chunks=[],done=false
 function refuse(){if(done)return;done=true;chunks=[];req.pause();req.removeListener('data',onData);answer(res,413,'application/json','{}')}
 function onData(x){n+=x.length;if(n>max)return refuse();chunks.push(x)}
 if(Number(req.headers['content-length']||0)>max)return refuse()
 req.on('data',onData);req.on('end',()=>{if(!done){done=true;callback(Buffer.concat(chunks,n))}});req.on('error',()=>{if(!done){done=true;res.destroy()}})
}
function guard(req,res,server){if(req.headers.host!=='127.0.0.1:'+server.address().port||req.headers.cookie||req.headers.authorization||req.headers['proxy-authorization']){answer(res,403,'text/plain');return false}return true}
const backend=http.createServer((req,res)=>{
 if(!guard(req,res,backend))return
 const key=req.url.split('?')[0];delivered.push([req.method,key]);if(!fixed.has(key))return answer(res,404,'text/plain')
 if(req.method==='GET'){
  const table={'/':html,'/client.js':raw,'/prelude.js':'('+prelude.toString()+')()','/scenario.js':'('+scenario.toString()+')()',[route+'/editor.css']:stylesheet}
  if(!Object.hasOwn(table,key)||table[key]===null)return answer(res,404,'text/plain');return answer(res,200,fixed.get(key),table[key])
 }
 if(req.method!=='POST'||![route,'/result'].includes(key))return answer(res,405,'text/plain')
 bounded(req,res,key==='/result'?8192:cap,buf=>{
  let ob;try{ob=JSON.parse(buf)}catch{return answer(res,400,'application/json','{}')}
  if(key==='/result'){answer(res,200,'application/json','{}');resolveResult(ob)}
  else{
   const accepted=store.dispatch(ob)
   if(mode==='receipt'&&['create','operationStatus'].includes(ob.action))receipts.push({a:ob.action,id:ob.operationId??ob.payload.operationId,confirmed:accepted.operation?.revision??accepted.data?.revision})
   if(mode==='receipt'&&ob.action==='create'&&accepted.ok){res.destroy();return}
   answer(res,200,'application/json',JSON.stringify(accepted))
  }
 })
})
const listen=s=>new Promise((go,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',()=>go(s.address().port))})
const close=s=>new Promise(r=>{s.close(r);s.closeAllConnections()})
const probePort=async p=>new Promise(r=>{const n=net.createConnection(p,'127.0.0.1');n.on('connect',()=>{n.destroy();r(false)});n.on('error',e=>r(e.code==='ECONNREFUSED'))})
const bp=await listen(backend)
const gateway=http.createServer((req,res)=>{
 if(!guard(req,res,gateway))return
 const key=req.url.split('?')[0];traffic.push([req.method,key]);if(!key.startsWith(prefix))return answer(res,404,'text/plain')
 const target='/'+key.slice(prefix.length);if(!fixed.has(target))return answer(res,404,'text/plain')
 if(!['GET','POST'].includes(req.method))return answer(res,405,'text/plain')
 const onward=(b)=>{
  // Never relay arbitrary headers, cookies, auth, query parameters or a user-selected URL.
  const opts={host:'127.0.0.1',port:bp,path:target,method:req.method,agent:false,headers:b?{'content-type':'application/json','content-length':b.length}:{}}
  const up=http.request(opts,r=>{res.writeHead(r.statusCode,{'content-type':r.headers['content-type'],'content-security-policy':r.headers['content-security-policy'],'x-content-type-options':'nosniff','cache-control':'no-store','connection':'close'});r.pipe(res)})
  up.on('error',()=>{if(!res.headersSent)answer(res,502,'text/plain');else res.destroy()});up.end(b)
 }
 if(req.method==='GET')return onward()
 return bounded(req,res,limit,onward)
})
const gp=await listen(gateway),origin='http://127.0.0.1:'+gp
function direct(relative,b,chunked=false,extra={}){
 return new Promise((go,no)=>{const q=http.request({hostname:'127.0.0.1',port:gp,path:relative,method:'POST',agent:false,headers:{'content-type':'application/json',...(!chunked?{'content-length':b.length}:{}),...extra}},r=>{r.resume();r.on('end',()=>go(r.statusCode));r.on('error',no)});q.on('error',no);if(chunked){q.write(b.subarray(0,262144));q.write(b.subarray(262144));q.end()}else q.end(b)})
}
let proc;const started=[];let hardTimer
try{
 const ordinary=Buffer.from('{"action":"catalog","payload":{}}')
 for(const len of [cap-1,cap])assert.equal(await direct(prefix+route.slice(1),Buffer.concat([ordinary,Buffer.alloc(len-ordinary.length,32)])),200)
 const before=delivered.length
 const bigger=Buffer.concat([ordinary,Buffer.alloc(cap+1-ordinary.length,32)])
 results.gatewayDeclared413=await direct(prefix+route.slice(1),bigger);assert.equal(results.gatewayDeclared413,413)
 results.gatewayChunked413=await direct(prefix+route.slice(1),bigger,true);assert.equal(results.gatewayChunked413,413)
 results.gatewayUnprefixed404=await direct(route,ordinary);assert.equal(results.gatewayUnprefixed404,404)
 results.gatewayDoesNotRelayCredentials=await direct(prefix+route.slice(1),ordinary,false,{cookie:'non-credential-test-marker=1'});assert.equal(results.gatewayDoesNotRelayCredentials,403)
 results.rejectedNeverAtUpstream=delivered.length===before;assert(results.rejectedNeverAtUpstream)
 const args=['--headless=new','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--disable-background-networking','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--disable-quic','--disable-sync','--disable-extensions','--disable-component-update','--no-first-run','--no-default-browser-check','--disable-features=MediaRouter','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+profile,origin+prefix]
 const env=Object.fromEntries(['WINDIR','SystemRoot','COMSPEC','PATH','PATHEXT','PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramData'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
 Object.assign(env,{HOME:path.join(out,'home'),USERPROFILE:path.join(out,'home'),APPDATA:path.join(out,'data'),LOCALAPPDATA:path.join(out,'local'),TEMP:path.join(out,'tmp'),TMP:path.join(out,'tmp')})
 proc=spawn(browser,args,{env,windowsHide:true,stdio:'ignore'});const gone=new Promise(r=>proc.once('exit',r))
 const observed=await Promise.race([finished,new Promise((_,no)=>{hardTimer=setTimeout(()=>no(Error('browser deadline')),18000)}),gone.then(()=>{throw Error('browser ended early')})])
 assert.ifError(observed.error?Error(observed.error):null);assert(observed.catalog);assert.equal(observed.document,prefix);assert.equal(store.dispatch({action:'list',payload:{}}).data.assistants.filter(x=>x.name==='A3_PREFIX_FIXTURE').length,1)
 if(baseLine){assert(observed.hasCSSStyleElement);assert.equal(observed.style,'normal');assert(observed.events.some(e=>e.directive==='style-src-elem'&&e.blocked==='inline'))}
 else{assert.equal(observed.link,prefix+route.slice(1)+'/editor.css');assert.equal(observed.style,'inline-size');assert.deepEqual(observed.events,[]);assert(!observed.hasCSSStyleElement)}
 if(mode==='receipt'){
  assert.equal(receipts.length,2);assert.deepEqual(receipts.map(x=>x.a),['create','operationStatus'])
  assert.match(receipts[0].id,/^fx-\d{13}-[0-9a-f]{32}$/);assert.equal(receipts[0].id,receipts[1].id)
  assert.match(receipts[0].confirmed,/^[a-f0-9]{64}$/);assert.equal(receipts[0].confirmed,receipts[1].confirmed)
  results.oneMutationOneReadSameIdAndRevision=true
 }
 results.browser=observed;results.browserDataHops=traffic.filter(x=>x[1]===prefix+route.slice(1)).length;results.upstreamDataHops=delivered.filter(x=>x[1]===route).length
 assert(traffic.some(x=>x[1]===prefix+'client.js'));assert(delivered.some(x=>x[1]==='/client.js'))
}finally{
 clearTimeout(hardTimer);if(proc&&proc.exitCode===null){const exit=new Promise(r=>proc.once('exit',r));let t,dp
 try{dp=Number(fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/,1)[0]);assert(dp>0&&dp<65536)
  const v=await (await fetch('http://127.0.0.1:'+dp+'/json/version',{signal:AbortSignal.timeout(1500)})).json();results.browserVersion=v.Browser
  const wsUrl=new URL(v.webSocketDebuggerUrl);assert.equal(wsUrl.hostname,'127.0.0.1');const ws=new WebSocket(wsUrl)
  await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});ws.send(JSON.stringify({id:1,method:'Browser.close'}))
  await Promise.race([exit,new Promise(r=>{t=setTimeout(r,3000)})]);ws.close()
 }catch{/* Kill only our process if our own CDP endpoint is unavailable. */}finally{clearTimeout(t)}
 if(proc.exitCode===null&&proc.signalCode===null){proc.kill();await exit}
 if(dp){results.browserPortClosed=await probePort(dp);assert(results.browserPortClosed)}}
 await close(gateway);await close(backend);results.portsClosed=await probePort(gp)&&await probePort(bp);assert(results.portsClosed)
}
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({mode,results},null,2));console.log(JSON.stringify({mode,results}))
