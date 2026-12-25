import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {once} from 'node:events'
import http from 'node:http'
import net from 'node:net'
import {fileURLToPath} from 'node:url'
import {Context} from '@deepseek-ai/cordis'
import * as connection from '@deepseek-ai/dsh-client-connection'
import {parseEntryYaml,stringifyEntryYaml} from '@deepseek-ai/cordis-plugin-include'
import * as adapter from '@local/dsh-fusion-mode'
const root=path.dirname(fileURLToPath(import.meta.url)),require=createRequire(import.meta.url),v=path.basename(root)
assert.equal(process.env.USERPROFILE,path.join(root,'home'))
assert.equal(process.env.DSH_HOME,path.join(root,'dsh-home'))
const dir=path.dirname(require.resolve('@local/dsh-fusion-mode/package.json')), ctx=new Context()
const map=new Map()
for(const id of ['chat','standard','cordis','ptc','minimal','fusion']){
 const yaml=id==='fusion'?path.join(dir,'cordis.patch.yml'):path.join(root,'node_modules','@deepseek-ai/dsh-web-app/presets',id+'.patch.yml')
 const cfg=parseEntryYaml(fs.readFileSync(yaml,'utf8')).flatMap(p=>p.insert||[]).find(r=>r.id==='preset-'+id).config
 map.set(id,{agentPreset:id,content:stringifyEntryYaml(cfg.plugins,{lineWidth:-1})})
}
ctx.provide('agentPresets',{readDocument:async id=>map.get(id)})
ctx.provide('profileContext',{name:'A3-SYNTHETIC',dir:root})
ctx.logger.exporter({levels:{default:0},export(){}})
const checks={}
function eq(k,a,b){assert.deepEqual(a,b,k);checks[k]=a}
const uri='/api/fusion-assistants-v2', css=uri+'/editor.css', cap=512*1024
function reqAt(base,relative,{method='POST',data,headers={},chunked=false}={}){
 const u=new URL(relative,base);assert.equal(u.origin,base);assert.equal(u.hostname,'127.0.0.1')
 const b=data===undefined?null:Buffer.from(data)
 return new Promise((go,no)=>{
  const req=http.request(u,{method,agent:false,headers:{...(b?{'content-type':'application/json',...(chunked?{}:{'content-length':b.length})}:{}),...headers}},res=>{
   const chunks=[];let n=0;res.on('error',no);res.on('data',x=>{n+=x.length;if(n>96*1024){req.destroy();return no(Error('unexpected response size'))}chunks.push(x)})
   res.on('end',()=>go({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}))
  });req.setTimeout(3500,()=>req.destroy(Error('deadline')));req.on('error',no)
  if(chunked&&b){req.write(b.subarray(0,cap/2));req.write(b.subarray(cap/2));req.end()}else req.end(b)
 })
}
const release=async p=>{const yes=await new Promise(resolve=>{const s=net.createConnection(p,'127.0.0.1');s.once('error',e=>{s.destroy();resolve(e.code==='ECONNREFUSED')});s.once('connect',()=>{s.destroy();resolve(false)})});eq('ownPortClosed',yes,true)}
let port
try{
 await ctx.plugin(connection);await ctx.plugin((await import('@deepseek-ai/dsh-credentials-local')).default,{path:path.join(root,'tmp','synthetic-auth.yaml'),watch:false})
 await ctx.plugin(await import('@deepseek-ai/dsh-host-authentication-token'),{})
 await ctx.plugin((await import('@deepseek-ai/dsh-host-webserver')).default,{host:'127.0.0.1',port:0})
 await ctx.plugin(adapter)
 const c=ctx.get('connection'), server=ctx.get('webServer');port=server.port
 const base='http://127.0.0.1:'+port, post=JSON.stringify({action:'catalog',payload:{}})
 const direct=(p,opts)=>reqAt(base,p,opts)
 eq('httpAnonymousData',(await direct(uri,{data:post})).status,401)
 eq('httpAnonymousCSS',(await direct(css,{method:'GET'})).status,401)
 // Fixed anonymous hop to the *genuine* pinned host in addition to the separate
 // browser/mock-store two-socket success test. No cookies or auth headers may pass this hop.
 const anonProxy=http.createServer(async(req,res)=>{
  const method=req.method, paths=new Map([['/mount'+uri,uri],['/mount'+css,css]])
  if(req.headers.cookie||req.headers.authorization||req.headers['proxy-authorization']||req.headers.host!=='127.0.0.1:'+anonProxy.address().port){res.writeHead(403);return res.end()}
  const target=paths.get(req.url)
  if(!target||!((target===css&&method==='GET')||(target===uri&&method==='POST'))){res.writeHead(404);return res.end()}
  let bytes=0;const parts=[]
  for await(const x of req){bytes+=x.length;if(bytes>1024){res.writeHead(413);return res.end()}parts.push(x)}
  const r=await direct(target,{method,data:method==='POST'?Buffer.concat(parts):undefined})
  res.writeHead(r.status,{'connection':'close','cache-control':'no-store'});res.end()
 });await new Promise(r=>anonProxy.listen(0,'127.0.0.1',r));const pp=anonProxy.address().port, pb='http://127.0.0.1:'+pp
 try{
  eq('actualPrefixToNativeAnonymousData',(await reqAt(pb,'/mount'+uri,{data:post})).status,401)
  eq('actualPrefixToNativeAnonymousCSS',(await reqAt(pb,'/mount'+css,{method:'GET'})).status,401)
 }finally{await new Promise(r=>anonProxy.close(r));await release(pp);eq('anonHopPortClosed',true,true)}

 const entries=[];ctx.emit('webserver/entry-url',base,entries)
 const login=entries.map(e=>new URL(e.url)).find(u=>u.origin===base&&u.searchParams.has('token'));assert(login)
 const signed=await direct(login.pathname+login.search,{method:'GET'});eq('nativeWebLogin',signed.status,303)
 const cookie=signed.headers['set-cookie']?.map(x=>x.split(';')[0]).join('; ');assert(cookie)
 const own={cookie,origin:base}
 const good=await direct(uri,{data:post,headers:own});eq('ownerDataStatus',good.status,200);eq('sixBases',JSON.parse(good.body).data.baseModes.length,6)
 // Exercise the newly documented lookup through the real token-authenticated owner route.
 const catalog=JSON.parse(good.body).data
 eq('hostPathStyle',catalog.hostPathStyle,process.platform==='win32'?'windows':'posix')
 const {STYLE_PRESETS}=await import('./node_modules/@local/dsh-fusion-mode/backend/styles.mjs')
 eq('publicStyleIdsAndExactText',catalog.styles.length===4&&catalog.styles.every(s=>Object.hasOwn(STYLE_PRESETS,s.id)&&s.text===STYLE_PRESETS[s.id].text),true)
 eq('resolvedHomePresentInCatalog',good.body.includes(JSON.stringify(process.env.USERPROFILE).slice(1,-1)),false)
 const resource=await direct(css,{method:'GET',headers:own});eq('ownerCSSStatus',resource.status,200);eq('staticCSSIsExact',resource.body,fs.readFileSync(path.join(dir,'frontend/editor.css'),'utf8'));checks.staticCSSIsExact=true
 eq('cssMIME',resource.headers['content-type'],'text/css; charset=utf-8');eq('nosniff',resource.headers['x-content-type-options'],'nosniff')
 eq('unauthorizedReturnedStaticCSS',(await direct(css,{method:'GET'})).body===resource.body,false)
 eq('originMismatchData',(await direct(uri,{data:post,headers:{cookie,origin:'http://fixture.invalid'}})).status,403)
 eq('originMismatchCSS',(await direct(css,{method:'GET',headers:{cookie,origin:'http://fixture.invalid'}})).status,403)
 eq('cssPOST',(await direct(css,{data:post,headers:own})).status,404)
 for(const suffix of ['?ignored=fixed','?version=2'])eq('sameFixedCSS'+suffix,(await direct(css+suffix,{method:'GET',headers:own})).body===resource.body,true)
 const reg=c.createSharedFetchHandler('/api'),nonOwner={principal:{kind:'fixture-member'}}
 eq('nonOwnerData',(await reg.fetch(new Request(base+uri,{method:'POST',headers:{'content-type':'application/json'},body:post}),nonOwner)).status,403)
 eq('nonOwnerCSS',(await reg.fetch(new Request(base+css),nonOwner)).status,403)
 const op=JSON.stringify({action:'operationStatus',payload:{operationId:'fx-1893456000000-'+'0'.repeat(32)}})
 eq('receiptAnonymousGate',(await direct(uri,{data:op})).status,401)
 eq('receiptNonOwnerGate',(await reg.fetch(new Request(base+uri,{method:'POST',headers:{'content-type':'application/json'},body:op}),nonOwner)).status,403)
 for(const n of [cap-1,cap]){const x=await direct(uri,{data:post.padEnd(n,' '),headers:own});eq('owned'+n,x.status,200);eq('accepted'+n,JSON.parse(x.body).ok,true)}
 for(const chunked of [false,true]){
  const bytes=post.padEnd(cap+1,' ');let outcome;try{outcome=(await direct(uri,{data:bytes,headers:own,chunked})).status}catch(e){outcome=e.code||e.message}
  eq('nearLimitWire'+(chunked?'Chunked':'Declared'),outcome,413);checks['rawHTTP'+(chunked?'Chunked':'Declared')]=outcome
  const opts={method:'POST',headers:{'content-type':'application/json',...(chunked?{}:{'content-length':String(cap+1)})},body:bytes}
  const r=await reg.fetch(new Request(base+uri,opts),c.browserPeer);eq('fetchOversize'+(chunked?'Streamed':'Declared'),r.status,413)
 }
 const large=post.padEnd(cap+16385,' '); let largeResult;try{largeResult=(await direct(uri,{data:large,headers:own})).status}catch(e){largeResult=e.code||e.message}
 assert([413,'ECONNRESET'].includes(largeResult));checks.outsideRefusalWindowHTTP=largeResult
 const atWindow=await direct(uri,{data:post.padEnd(cap+16384,' '),headers:own});eq('atSmallRefusalWindowHTTP',atWindow.status,413)
 const bigSynthetic={method:'POST',headers:new Headers({'content-type':'application/json','content-length':String(cap+16385)}),get body(){throw Error('Large declared overflow must not read/attach to the body')}}
 const adapterImpl=await import('./node_modules/@local/dsh-fusion-mode/host/adapter.mjs')
 eq('largeDeclaredNeverOpensStream',(await adapterImpl.readRequest(bigSynthetic)).response.status,413)
 let canceled=false
 const stalled=new ReadableStream({pull(){return new Promise(()=>{})},cancel(){canceled=true}})
 const slow={method:'POST',headers:new Headers({'content-type':'application/json','content-length':String(cap+1)}),body:stalled}
 const now=performance.now();eq('stalledReturns413',(await adapterImpl.readRequest(slow)).response.status,413)
 const ms=Math.round(performance.now()-now);assert(ms>=70&&ms<1200);checks.stalledRefusalMs=ms;eq('stalledCanceled',canceled,true)
 let pulls=0,endedEarly=false
 const fragments=new ReadableStream({pull(c){pulls++;c.enqueue(Uint8Array.of(32))},cancel(){endedEarly=true}},{highWaterMark:0})
 const frag={...slow,body:fragments}
 eq('boundedFragmentRejection',(await adapterImpl.readRequest(frag)).response.status,413);eq('fragmentReads',pulls,64);eq('fragmentCanceled',endedEarly,true)
 const afterwards=await direct(uri,{data:post,headers:own});eq('ordinaryReadAfterOverflow',JSON.parse(afterwards.body).ok,true)
}finally{await ctx.fiber.dispose();if(port)await release(port)}
fs.writeFileSync(path.join(root,'saved.json'),JSON.stringify({version:v,checks},null,2));console.log(JSON.stringify({version:v,checks}))
