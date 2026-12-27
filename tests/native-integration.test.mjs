// Isolated native test, not a production entry. Use run-native-integration.py on a fresh synthetic stage.
// Portable current archive installed with the official operations package; only a synthetic home/profile.
// This partial real-host integration checks declaration and scoped assembly;
// full web/agent lifecycle and browser settings remain independent acceptance.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import * as boot from '@deepseek-ai/dsh-app-boot'
import {Context} from '@deepseek-ai/cordis'
import {Loader,Group} from '@deepseek-ai/cordis-plugin-loader'
import {AgentPresetRegistry} from '@deepseek-ai/dsh-agent-preset-registry'
import {SystemPrompt,renderPrompt,renderContextSnapshot} from '@deepseek-ai/dsh-system-prompt'
import * as connection from '@deepseek-ai/dsh-client-connection'
import {createScope} from '@deepseek-ai/dsh-scope'
const [v,dir,artifactName]=process.argv.slice(2)
const root=path.resolve(dir), profile=path.join(root,'profile'), home=path.join(root,'home')
assert.equal(path.resolve(os.homedir()),home)
assert.equal(process.env.DSH_HOME,path.join(root,'dsh-home'))
const custom=path.join(home,'.dsh-fusion-mode'),file=path.join(custom,'persona.md')
const orig=fs.readFileSync(file);const marker='SYNTHETIC_LEGACY {{model}}'
assert(orig.includes(marker))
const name=artifactName??'@local/dsh-fusion-mode', installAnchor=path.resolve('node_modules/@deepseek-ai/dsh/package.json')
const installed=path.join(profile,'node_modules',name)
const mf=JSON.parse(fs.readFileSync(path.join(installed,'package.json'),'utf8'))
assert(['@local/dsh-fusion-mode','dsh-fusion-mode'].includes(name))
assert.equal(mf.name,name);assert.equal(mf.version,'2.3.0')
assert.equal(mf.engines.dsh,'>=0.3.0-rc.4 <0.5.0-0')
assert.equal(boot.evaluatePluginCompatibility(mf,{},v),undefined)
for(const other of ['0.3.0-rc.3','0.5.0-0','0.5.0-alpha.1','0.5.0']){
  const refusal=boot.evaluatePluginCompatibility(mf,{},other);assert(refusal&&!refusal.exempted)
}
const p=boot.loadProfileDirectory('qa',profile,installAnchor)
assert.deepEqual(p.skippedBundles,[])
const res=await boot.createRuntimeResolution({installAnchor,profile:p,home:process.env.DSH_HOME})
assert(res.localPackageNames.includes(name))
const compose=layers=>boot.composeEntries(layers.map(x=>x.patches),()=>{})
const native=compose(p.layers.filter(x=>x.packageName!==name))
const all=compose(p.layers)
assert.deepEqual(all.filter(x=>x.id!=='fusion-editor'),native)
const factory='@deepseek-ai/dsh-agent-preset'
const configs=all.filter(r=>r.name===factory).map(r=>r.config)
assert.deepEqual(configs.map(x=>x.id).sort(),['chat','cordis','minimal','ptc','standard'])
const ctx=new Context();ctx.baseUrl=pathToFileURL(profile+path.sep).href
const warnings=[]
ctx.logger.exporter({levels:{default:2},export:({type,args})=>{if(type==='error'||type==='warn')warnings.push(args.map(String).join(' '))}})
await ctx.plugin(Loader)
ctx.loader.builtins.group=Group
await ctx.plugin((await import('@deepseek-ai/dsh-session-data-persisted')).default)
await ctx.plugin((await import('@deepseek-ai/dsh-session-projection')).default)
await ctx.plugin((await import('@deepseek-ai/dsh-agent')).default)
await ctx.plugin(SystemPrompt,{personaPrefix:'QA_PARENT'})
await ctx.plugin((await import('@deepseek-ai/dsh-tools')).default)
await ctx.plugin(await import('@deepseek-ai/dsh-tool-registry-native'))
await ctx.plugin(connection)
const prompt=ctx.get('systemPrompt')
prompt.section({name:'tool:policy',order:501,text:'QA_TOOL_POLICY'})
prompt.context({name:'workspace',order:10,text:'QA_RUNTIME'})
const owner=await new Promise(resolve=>ctx.inject(['loader','systemPrompt','connection'],c=>{resolve(c)}))
await ctx.plugin(AgentPresetRegistry,{});const reg=ctx.get('agentPresets');assert(reg)
const disposers=[]
for(const cfg of configs)disposers.push(await reg.register(cfg))
const scope=id=>reg.definitions.get(id).generation.key
const text=async id=>renderPrompt(await prompt.assemble({scope:scope(id)}))
assert.equal(orig.compare(fs.readFileSync(file)),0)

import {spawn} from 'node:child_process'
import {once} from 'node:events'
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'

async function exerciseUI(server,login){
 const nonce='qa-'+stamp
 const source='('+browserScenario.toString()+')('+JSON.stringify(name)+').then(result=>done({result})).catch(e=>done({error:String(e.message).slice(0,360)}));function done(data){return fetch("/'+nonce+'/result",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)})}'
 server.register({kind:'exact',path:'/'+nonce+'/scenario.js',auth:'required',resource:()=>new Response(source,{headers:{'content-type':'text/javascript;charset=utf-8'}})})
 const html='<!doctype html><html><head><meta charset="utf-8"><title>Isolated native slot fixture</title></head><body><main id="root"></main><script type="module" src="/'+nonce+'/scenario.js"></script></body></html>'
 server.registerFallback({auth:'required',resource:(req,peer)=>new Response(server.renderIndex(html,peer),{headers:{'content-type':'text/html; charset=utf-8'}})})
 let reply
 const p=new Promise(resolve=>reply=resolve)
 server.register({kind:'exact',path:'/'+nonce+'/result',auth:'required',handler:async(req,res,peer)=>{if(req.method!=='POST'||peer?.principal?.kind!=='owner'){res.writeHead(403);return res.end()}const chunks=[];let n=0;for await(const x of req){n+=x.length;if(n>8000){res.writeHead(413);return res.end()}chunks.push(x)}const r=JSON.parse(Buffer.concat(chunks).toString());res.writeHead(204);res.end();reply(r)}})
 const cp=path.join(synthetic,'chrome-direct');fs.mkdirSync(cp)
 const proc=spawn(chrome,['--headless=new','--no-first-run','--no-default-browser-check','--disable-sync','--disable-extensions','--disable-background-networking','--disable-component-update','--disable-features=MediaRouter','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+cp,login.href],{windowsHide:true,stdio:'ignore'})
 try{let timer;let v;try{v=await Promise.race([p,new Promise((_,rej)=>{timer=setTimeout(()=>rej(Error('isolated native Chrome scenario deadline')),25000)})])}finally{clearTimeout(timer)}
 if(v.error)throw Error(v.error);mark('browserNativeModuleSettingsIntegration',{mounted:v.result.mounted,catalog:v.result.catalog,created:v.result.created,browserName:v.result.browserName,editorSection:v.result.editorSection,documentRelativeRequest:v.result.route});assert.equal(v.result.route,process.env.EXPECT_PREFIX==='1'?'/fusion-qa-mount/api/fusion-assistants-v2':'/api/fusion-assistants-v2');assert(v.result.mounted&&v.result.catalog&&v.result.created,'native React slot editor did not complete')
 }finally{if(proc.exitCode===null)proc.kill()}
}
async function browserScenario(packageName){
 const until=async(f)=>{for(let i=0;i<140;i++){const x=f();if(x)return x;await new Promise(r=>setTimeout(r,30))}}
 const sys=window.__ModuleLoader__.create({boot:window.__DSH_BOOT__,staticModules:[]})
 const plugin=await sys.import(packageName+'/client')
 const slots=await sys.import('@deepseek-ai/dsh-client-ui-slots/client')
 const react=await sys.import('react'),rd=await sys.import('react-dom/client')
 const core=new slots.SlotCore()
 core.register({name:'root',children:{'settings.section':{kind:'list',scope:'root'}}},()=>null)
 const native={register:(o,c)=>core.register(o,c),inject:(n,f)=>{if(n!=='settings.section')throw Error('expected section');return f()}}
 plugin.apply({get:n=>n==='slots'?native:undefined})
 const row=core.entriesOfSlot('settings.section').find(r=>r.options.id==='fusion-assistants-v2');if(!row)throw Error('missing native section')
 if(row.options.label()!=='融合助手')throw Error('unexpected label')
 const root=rd.createRoot(document.getElementById('root'));root.render(react.createElement(row.component))
 const browserName='QA_NATIVE_BROWSER_'+Date.now();const mounted=!!await until(()=>{const headings=document.querySelectorAll('#root h2');return headings.length===1&&headings[0].textContent.trim()==='融合助手'})
 const catalog=!!await until(()=>Array.from(document.querySelectorAll('option')).some(x=>x.value==='standard'))
 const tags=Array.from(document.querySelectorAll('input')).map(x=>x.outerHTML.slice(0,170))
 const btn=document.querySelector('[data-fusion="create"]')||document.querySelector('[data-test="create"]')||Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='新建助手')
 let created=false
 if(btn){const i=document.querySelector('[data-fusion="create-name"]')||Array.from(document.querySelectorAll('input')).find(i=>i.type==='text'&&(i.getAttribute('aria-label')||i.placeholder||'').includes('名称'))||Array.from(document.querySelectorAll('input')).find(i=>i.type==='text')
 if(i){i.value=browserName;i.dispatchEvent(new Event('input',{bubbles:true}));btn.click();created=!!await until(()=>Array.from(document.querySelectorAll('option,button,li,h3')).some(x=>x.textContent.includes(browserName)))}}
 // Browser routing exercise only: no reverse proxy is running. A synthetic subpath should stay intact.
 const sectionPath='/fusion-qa-mount/';history.replaceState(null,'',sectionPath);performance.clearResourceTimings()
 document.querySelector('[data-fusion="refresh"]').click()
 const route=await until(()=>performance.getEntriesByType('resource').map(x=>new URL(x.name).pathname).find(p=>p.endsWith('/api/fusion-assistants-v2')))
 history.replaceState(null,'','/')
 const buttons=Array.from(document.querySelectorAll('button')).slice(0,10).map(x=>x.textContent.trim())
 return {mounted,catalog,created,browserName,route,editorSection:row.options.id,buttons,tags}
}

// Synthetic, no account/model provider. Real loopback HTTP, verified entry, real session persistence.
import http from 'node:http'
import {stringifyEntryYaml} from '@deepseek-ai/cordis-plugin-include'
const stamp=String(Date.now())
const synthetic=path.join(root,'transport-'+stamp);fs.mkdirSync(synthetic)
const stageLog=[]
const mark=(name,value=true)=>{stageLog.push([name,value]);fs.writeFileSync(path.join(synthetic,'observations.json'),JSON.stringify(stageLog,null,2))}
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const until=async(f,n=100)=>{for(let i=0;i<n;i++){const r=await f();if(r)return r;await delay(50)}}
const H=async(name)=>await import('@deepseek-ai/'+name)
const add=async(name,config)=>{const mod=await H(name);const plugin=mod.default||mod;await ctx.plugin(plugin,config);return mod}
const nativeRows=all.filter(r=>r.id==='fusion-editor')
assert.equal(nativeRows.length,1);assert.equal(nativeRows[0].name,name)
const yamlFile=path.join(profile,'fusion-test-'+stamp+'.yml')
fs.writeFileSync(yamlFile,stringifyEntryYaml([...['dsh-client-modules','dsh-client-ui-react','dsh-client-ui-slots'].map((n,i)=>({id:'qa-client-'+i,name:'@deepseek-ai/'+n})),...nativeRows],{lineWidth:-1}))
ctx.provide('profileContext',{name:'fusionQA',dir:profile,installAnchor})
await add('dsh-session-persistence-jsonl',{root:path.join(synthetic,'sessions')});await add('dsh-session-store',{});
await add('dsh-credentials-local',{path:path.join(synthetic,'auth.yaml'),watch:false})
await add('dsh-host-authentication-token',{})
await add('dsh-host-webserver',{host:'127.0.0.1',port:0})

const base=pathToFileURL(profile+path.sep).href
await boot.mountRootInclude(ctx,yamlFile,[],base)
await ctx.loader.await()
const apiPath='/api/fusion-assistants-v2';const server=ctx.get('webServer');assert(server?.port)
const origin='http://127.0.0.1:'+server.port
const send=(p,method='GET',body,opts={})=>new Promise((resolve,reject)=>{
  const bytes=body===undefined?undefined:Buffer.from(typeof body==='string'?body:JSON.stringify(body))
  const u=new URL(p,origin+'/');assert.equal(u.origin,origin);const req=http.request(u,{method,headers:{...(bytes?{'Content-Type':'application/json','Content-Length':bytes.length}:{}),...opts}},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}))});req.on('error',reject);req.end(bytes)
})
try{
 mark('isolatedNativeWebServer', server.port>0)
 const request={action:'catalog',payload:{}}
 const denied=await send(apiPath,'POST',request);mark('unauthenticatedStatus',denied.status);assert.equal(denied.status,401)
 const entries=[];ctx.emit('webserver/entry-url',origin,entries)
 const login=entries.map(e=>new URL(e.url)).find(u=>u.origin===origin&&u.searchParams.has('token'));assert(login,'no synthetic native login entry')
 const signed=await send(login.pathname+login.search);mark('nativeLoginStatus',signed.status)
 const cookie=signed.headers['set-cookie']?.map(x=>x.split(';')[0]).join('; ');assert(cookie,'no signed cookie')
 const good=await until(async()=>{const x=await send(apiPath,'POST',request,{cookie,origin});return x.status===200&&JSON.parse(x.body).ok?x:undefined},120)
 if(!good){const x=await send(apiPath,'POST',request,{cookie,origin});mark('routeDiagnostic',{status:x.status});throw Error('real root row failed to answer catalog')}
 mark('rootRowNativeHttpCatalog',JSON.parse(good.body).data.baseModes.map(x=>x.id));assert.equal(JSON.parse(good.body).data.baseModes.length,6)
 const badOrigin=await send(apiPath,'POST',request,{cookie,origin:'http://untrusted.invalid'});mark('wrongOriginStatus',badOrigin.status);assert.equal(badOrigin.status,403)
 const huge=await send(apiPath,'POST','x'.repeat(512*1024+1),{cookie,origin}).catch(e=>({status:e.code}));mark('bodyLimitHttp',huge.status);assert([413,'ECONNRESET'].includes(huge.status))
 const json=async(action,payload={})=>{const x=await send(apiPath,'POST',{action,payload},{cookie,origin});assert.equal(x.status,200);return JSON.parse(x.body)}
 const seedPath=path.join(root,'seed.json')
 if(fs.existsSync(seedPath)){
   const seed=JSON.parse(fs.readFileSync(seedPath)),seen=await json('get',{id:seed.id})
   assert(seen.ok);assert.equal(seen.data.revision,seed.revision);assert.equal(seen.data.config.name,'SYNTHETIC_SEEDED')
   assert.equal(seen.data.config.prompt,'MIGRATION_SYNTHETIC_LITERAL {{model}}');mark('officialRoutePreservesOldIdRevisionAndPrompt',true)
 }
 const a=await json('create',{config:{name:'QA_INTEGRATION_ALPHA',baseMode:'chat',style:'custom',promptMode:'replace',prompt:'LITERAL_SYNTHETIC_A {{model}}'}})
 assert(a.ok);mark('nativeHTTPCreate',true)
 const hasLegacy=async id=>(await prompt.assemble({scope:scope(id)})).sections.some(section=>typeof section.text==='string'&&section.text.includes(marker))
 assert(await hasLegacy('fusion'));assert(!await hasLegacy('standard'))
 mark('legacyAndStockPromptIsolated',true)
 const style=await send('/api/fusion-assistants-v2/editor.css','GET',undefined,{cookie,origin})
 assert.equal(style.status,200);assert.equal(style.body,fs.readFileSync(path.join(installed,'frontend/editor.css'),'utf8'))
 mark('installedCSSMatchesServed',true)
 const g=ctx.get('clientModules')?.graphFor({kind:'owner'});const go=JSON.stringify(g);mark('nativeClientGraphIncludesPackage',go.includes(name));assert(go.includes(name))
 const bs=g.batches;const scriptResponses=[];for(const b of bs){const res=await send(b.url);if(res.status===200&&res.body.includes('mountFusionEditor'))scriptResponses.push(res.status)}
 mark('servedNativeComboContainsEditor',scriptResponses.length>0);assert(scriptResponses.length>0)
 let resolved=false;try{const p=await reg.resolve(a.data.id);resolved=p?.id===a.data.id}catch(e){mark('nativeSelectUnavailable',String(e.message).replaceAll(root,'<fixture>').slice(0,900))}
 mark('completePresetResolvableInFixture',resolved)
 
 const sessData=ctx.get('sessionData'),sessions=ctx.get('sessions');const sid='fusion-qa-'+stamp
 const data=await sessData.create(sid,{cwd:path.join(root,'work')});const ss=sessions.prepare(data,{mode:'create'});const leave=sessions.enter(ss);sessions.announce(ss)
 // A stored selection is a synthetic session event, not a UI picker or live Agent lifecycle.
 ss.append('agent-preset/selected',{agentPreset:a.data.id});assert.equal(reg.presetForSession(ss),a.data.id)
 await sessions.flush(ss);leave();await data.close();const reopened=await sessData.open(sid,{mode:'write'});const restored=sessions.prepare(reopened,{mode:'restore'});const leave2=sessions.enter(restored);sessions.announce(restored)
 assert.equal(reg.presetForSession(restored),a.data.id);leave2();await reopened.close();mark('actualJsonlSessionCreateEventCloseReopenProjection',true)
 
 // Real AgentRegistry+AgentLoop, native selector and durable JSONL. No model adapter registered and no model turn is started.
 for(const n of ['dsh-llm','dsh-fs-local','dsh-working-directory','dsh-token-meter','dsh-commands','dsh-web','dsh-agent-loop'])await add(n,{});const agents=ctx.get('agents');assert(ctx.get('agentLoop'))
 const two=await json('create',{config:{name:'QA_NATIVE_B_'+stamp,baseMode:'chat',style:'custom',promptMode:'replace',prompt:'SYNTHETIC_B_'+stamp}});assert(two.ok)
 const opts={model:'QA-NO-ADAPTER',provider:'QA-NO-ADAPTER'}
 const newLive=async sid=>agents.create({sessionId:sid,agentOptions:opts,meta:{cwd:path.join(root,'work')},setup:async c=>{await reg.mount(c,'chat')}})
 const h1=await newLive('fusion-live-A-'+stamp);let h2
 try{
   h2=await newLive('fusion-live-B-'+stamp)
   assert.equal(await reg.select(h1.agent,a.data.id),a.data.id);assert.equal(await reg.select(h2.agent,two.data.id),two.data.id)
   assert.equal(reg.composedPreset(h1.agent.ctx),a.data.id);assert.equal(reg.composedPreset(h2.agent.ctx),two.data.id)
   assert.equal(reg.presetForSession(h1.agent.session),a.data.id);assert.equal(reg.presetForSession(h2.agent.session),two.data.id)
   const scopeOf=(await H('dsh-scope')).scopeOf
   const scoped=async h=>renderPrompt(await prompt.assemble({scope:scopeOf(h.agent.ctx)}))
   let t1=await scoped(h1),t2=await scoped(h2);assert(t1.includes('LITERAL_SYNTHETIC_A {{model}}')&&!t1.includes('SYNTHETIC_B_'+stamp));assert(t2.includes('SYNTHETIC_B_'+stamp)&&!t2.includes('LITERAL_SYNTHETIC_A'))
   await reg.select(h1.agent,two.data.id);assert.equal(reg.presetForSession(h1.agent.session),two.data.id);await reg.select(h1.agent,a.data.id)
   mark('nativeAgentSelectSwitchAndScopedIsolation',true)
 }finally{if(h2)await h2.dispose();await h1.dispose()}
 let restoredId
 const resumed=await agents.resume({resumeSessionId:'fusion-live-A-'+stamp,agentOptions:opts,setup:async(c,agent)=>{restoredId=reg.presetForSession(agent.session);await reg.mount(c,restoredId)}})
 try{assert.equal(restoredId,a.data.id);assert.equal(reg.composedPreset(resumed.agent.ctx),a.data.id);assert.equal(reg.presetForSession(resumed.agent.session),a.data.id);mark('realAgentDisposeResumeStableId',true)}finally{await resumed.dispose()}
 assert((await json('delete',{id:two.data.id,expectedRevision:two.data.revision})).ok)

 const del=await json('delete',{id:a.data.id,expectedRevision:a.data.revision});assert(del.ok)
 mark('nativeHTTPDelete',true);await exerciseUI(server,login);assert.equal(orig.compare(fs.readFileSync(file)),0);mark('syntheticPersonaUnchanged',true);console.log(JSON.stringify({v,name,observations:stageLog,fixture:synthetic}))
}finally{await ctx.fiber.dispose()}
