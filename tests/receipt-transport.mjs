// Actual loopback socket loss after disk commit, then re-create the adapter and query its authenticated shared Fetch route.
// Usage: node receipt-transport.mjs BUNDLE OFFICIAL_@deepseek-ai NEW_SYNTHETIC_HOME OUT.json
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {registerHooks,createRequire} from 'node:module'
import {createHash,randomUUID} from 'node:crypto'
const [bundle,official,home,out]=process.argv.slice(2)
fs.mkdirSync(home,{recursive:false})
for(const k of ['HOME','USERPROFILE','DSH_HOME','APPDATA','LOCALAPPDATA','TEMP','TMP'])process.env[k]=home
const anchor=createRequire(path.join(official,'dsh','package.json'))
registerHooks({resolve(s,c,next){if(s.startsWith('@deepseek-ai/')&&(c.parentURL||'').startsWith(pathToFileURL(bundle).href))return {url:pathToFileURL(anchor.resolve(s)).href,shortCircuit:true};return next(s,c)}})
const load=async id=>import(pathToFileURL(anchor.resolve('@deepseek-ai/'+id)))
const {parseEntryYaml,stringifyEntryYaml}=await load('cordis-plugin-include'),{Context}=await load('cordis'),connection=await load('dsh-client-connection')
const target=JSON.parse(fs.readFileSync(path.join(bundle,'host/target.json')))
for(const [rel,sum] of Object.entries(target.pins))assert.equal(createHash('sha256').update(fs.readFileSync(path.join(official,rel))).digest('hex'),sum)
const bases=new Map()
for(const id of ['standard','chat','cordis','ptc','minimal','fusion']){
 const f=id==='fusion'?path.join(bundle,'cordis.patch.yml'):path.join(official,'dsh-web-app/presets',id+'.patch.yml')
 const row=parseEntryYaml(fs.readFileSync(f,'utf8')).flatMap(x=>x.insert||[]).find(x=>x.id==='preset-'+id)
 assert(row);bases.set(id,row.config.plugins)
}
const docs=new Map([...bases].map(([id,rows])=>[id,stringifyEntryYaml(rows,{lineWidth:-1})]))
const roster=new Map(),reg={readDocument:async id=>({agentPreset:id,content:docs.get(id)}),register:async def=>{assert(!roster.has(def.id));roster.set(def.id,def);return ()=>roster.delete(def.id)}}
const cordis=new Context();await cordis.plugin(connection)
const conn=cordis.connection;assert(conn)
const adapter=await import(pathToFileURL(path.join(bundle,'host/adapter.mjs'))),{dataRootForHome}=await import(pathToFileURL(path.join(bundle,'backend/store.mjs')))
const encaps={agentPresets:reg,logger:{warn(){throw Error('bridge warning')}}}
let bridge=adapter.createHostBridge(encaps,{root:dataRootForHome(home),bases});assert(await bridge.initialized)
const peer=conn.createPeer({principal:{kind:'owner'}}),unregister=conn.fetch.register({path:adapter.API_PATH,methods:['POST'],requestBody:'streaming',fetch:req=>bridge.fetch(req)})
const route=conn.createSharedFetchHandler('/api'),secret=randomUUID(),operationId='fx-'+Date.now()+'-'+randomUUID().replaceAll('-','')
const write={action:'create',payload:{config:{name:'Synthetic disconnect'}},operationId},status={action:'operationStatus',payload:{operationId}}
let drop=true,receipt,port,handlers=0
const srv=http.createServer(async (req,res)=>{
 try{
  if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:'+port||req.method!=='POST'||req.url!==adapter.API_PATH||req.headers['x-fixture-session']!==secret){res.writeHead(403).end();return}
  const pieces=[];let n=0;for await(const chunk of req){n+=chunk.length;if(n>4096){res.writeHead(413).end();return}pieces.push(chunk)}
  const bytes=Buffer.concat(pieces),value=JSON.parse(bytes)
  const request=new Request('http://127.0.0.1:'+port+adapter.API_PATH,{method:'POST',headers:{'content-type':'application/json'},body:bytes})
  const reply=await route.fetch(request,peer),body=await reply.text();handlers++
  if(drop&&value.operationId===operationId){drop=false;const verified=JSON.parse(body);assert(verified.ok);receipt=verified.operation;assert.equal(receipt.state,'committed');res.destroy();return}
  res.writeHead(reply.status,{'content-type':'application/json','connection':'close'});res.end(body)
 }catch{res.destroy()}
})
try{
 await new Promise((resolve,reject)=>{srv.once('error',reject);srv.listen(0,'127.0.0.1',resolve)});port=srv.address().port
 const client=body=>new Promise((resolve,reject)=>{const r=http.request({host:'127.0.0.1',port,path:adapter.API_PATH,method:'POST',agent:false,headers:{'content-type':'application/json','x-fixture-session':secret}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{try{resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks))})}catch(e){reject(e)}})});r.once('error',reject);r.setTimeout(3500,()=>r.destroy(new Error('timeout')));r.end(JSON.stringify(body))})
 let err;try{await client(write)}catch(e){err=e.code};assert.equal(err,'ECONNRESET');assert(receipt);assert.equal(roster.size,1)
 await bridge.close();bridge=adapter.createHostBridge(encaps,{root:dataRootForHome(home),bases});assert(await bridge.initialized);assert.equal(roster.size,1)
 const after=await client(status);assert.equal(after.status,200);assert.deepEqual(after.body.data,receipt)
 const nonOwner=await route.fetch(new Request('http://127.0.0.1:'+port+adapter.API_PATH,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(status)}),{principal:{kind:'not-owner'}})
 assert.equal(nonOwner.status,403)
 const listing=await client({action:'list',payload:{}});assert.equal(listing.body.data.assistants.filter(a=>!a.legacy).length,1)
 const reread=await client({action:'get',payload:{id:receipt.id}});assert.equal(reread.body.data.revision,receipt.revision)
 const denial=await client(write);assert.equal(denial.body.error.code,'operationKnown');assert.equal(roster.size,1)
 const result={target:target.version,node:process.version,pins:Object.keys(target.pins).length,transport:'loopback socket + pinned official owner-only shared Fetch; test-only in-memory registry',clientError:err,afterRestart:'committed',sameIdAndRevision:true,registeredAssistants:1,repeat:denial.body.error.code,nonOwner:nonOwner.status,ownerHttpCalls:handlers,listenerClosed:false}
 await new Promise(done=>srv.close(done));assert(!srv.listening);result.listenerClosed=true;fs.writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify(result))
}finally{if(srv.listening)await new Promise(done=>srv.close(done));await bridge.close();await peer.dispose();await unregister();await cordis.fiber.dispose()}
