// Actual loopback socket loss after disk commit, then re-create the adapter and query its authenticated shared Fetch route.
// Usage: node receipt-transport.mjs BUNDLE OFFICIAL_@deepseek-ai NEW_SYNTHETIC_HOME OUT.json
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {nativeFixture} from './native-fixture.mjs'
import {createHash,randomUUID} from 'node:crypto'
const [bundle,official,home,out]=process.argv.slice(2)
fs.mkdirSync(home,{recursive:false})
for(const k of ['HOME','USERPROFILE','DSH_HOME','APPDATA','LOCALAPPDATA','TEMP','TMP'])process.env[k]=home
const lab=await nativeFixture({bundle,official,home});await lab.start()
const {adapter,peer,route}=lab
const secret=randomUUID(),operationId='fx-'+Date.now()+'-'+randomUUID().replaceAll('-','')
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
 let err;try{await client(write)}catch(e){err=e.code};assert.equal(err,'ECONNRESET');assert(receipt);assert.equal(lab.count(),1)
 await lab.stop();await lab.start();assert.equal(lab.count(),1)
 const after=await client(status);assert.equal(after.status,200);assert.deepEqual(after.body.data,receipt)
 const nonOwner=await route.fetch(new Request('http://127.0.0.1:'+port+adapter.API_PATH,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(status)}),{principal:{kind:'not-owner'}})
 assert.equal(nonOwner.status,403)
 const listing=await client({action:'list',payload:{}});assert.equal(listing.body.data.assistants.filter(a=>!a.legacy).length,1)
 const reread=await client({action:'get',payload:{id:receipt.id}});assert.equal(reread.body.data.revision,receipt.revision)
 const denial=await client(write);assert.equal(denial.body.error.code,'operationKnown');assert.equal(lab.count(),1)
 const result={target:lab.version,node:process.version,boundaryEntries:7,transport:'loopback socket + official owner Fetch, actual adapter.apply/registry/SystemPrompt; synthetic profile',clientError:err,afterRestart:'committed',sameIdAndRevision:true,registeredAssistants:1,repeat:denial.body.error.code,nonOwner:nonOwner.status,ownerHttpCalls:handlers,listenerClosed:false}
 await new Promise(done=>srv.close(done));assert(!srv.listening);result.listenerClosed=true;fs.writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify(result))
}finally{if(srv.listening)await new Promise(done=>srv.close(done));await lab.close()}
