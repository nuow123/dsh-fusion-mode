// Port of the upstream authenticated route pattern, adapted to verified
// 0.3.0-rc.4/rc.5 and 0.4.0-alpha.1 APIs. MIT; see NOTICE and LICENSE-BOWLUNA.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {getDshRuntimeVersion} from '@deepseek-ai/dsh-app-boot'
import {fileURLToPath} from 'node:url'
import {parseEntryYaml,stringifyEntryYaml} from '@deepseek-ai/cordis-plugin-include'
import {createStore,dataRootForHome} from '../backend/store.mjs'
import {stagePlan} from './assistant-persona.mjs'
export const name='fusion-editor'
export const inject=['agentPresets','profileContext']
export const API_PATH='/api/fusion-assistants-v2'
export const MAX_BODY=512*1024
const CSS_PATH=API_PATH+'/editor.css'
const pkg='@local/dsh-fusion-mode'
const stock=['standard','chat','cordis','ptc','minimal']
const labels={fusion:'融合模式',standard:'标准模式',chat:'聊天模式',cordis:'Cordis',ptc:'PTC',minimal:'精简模式'}
const optional=new Set(['tool-web','tool-document','tool-todo','tool-schedule','present'])
const rowLabels={persona:'助手偏好', 'agent-instructions':'项目指令', 'tool-web':'网页', 'tool-document':'文档', 'tool-todo':'任务清单', 'tool-schedule':'计划任务',present:'呈现'}
const digest=b=>createHash('sha256').update(b).digest('hex')
const target=JSON.parse(fs.readFileSync(new URL('./target.json',import.meta.url),'utf8'))
function must(ok){if(!ok)throw new Error('Fusion host compatibility check failed')}
function resolveStock(ctx) {
  must(target.version===getDshRuntimeVersion())
  const dirs=new Map()
  const raw=new Map()
  for (const [key,hash] of Object.entries(target.pins)) {
    const [id,...parts]=key.split('/')
    if(!dirs.has(id)){
      const manifest=fileURLToPath(import.meta.resolve('@deepseek-ai/'+id+'/package.json'))
      dirs.set(id,path.dirname(manifest))
    }
    const bytes=fs.readFileSync(path.join(dirs.get(id),...parts))
    must(digest(bytes)===hash)
    raw.set(key,bytes)
  }
  const out=new Map()
  for(const id of stock){
    const bytes=raw.get('dsh-web-app/presets/'+id+'.patch.yml')
    const doc=parseEntryYaml(bytes.toString('utf8'))
    const rows=doc.flatMap(p=>Array.isArray(p.insert)?p.insert:[])
    const row=rows.find(r=>r.id==='preset-'+id&&r.name==='@deepseek-ai/dsh-agent-preset')
    must(row?.config?.id===id && Array.isArray(row.config.plugins))
    out.set(id,row.config.plugins)
  }
  // Legacy patch is package-owned and has the same verified shape as 1.3.0.
  const legacy=parseEntryYaml(fs.readFileSync(new URL('../cordis.patch.yml',import.meta.url),'utf8'))
    .flatMap(p=>Array.isArray(p.insert)?p.insert:[]).find(r=>r.id==='preset-fusion')
  must(legacy?.config?.id==='fusion'&&Array.isArray(legacy.config.plugins))
  out.set('fusion',legacy.config.plugins)
  return out
}
const yaml=rows=>stringifyEntryYaml(rows,{lineWidth:-1})
function catalogOf(bases) {
  return [...bases].map(([id,rows])=>({id,label:labels[id],rows:rows.map(r=>{
    const defaultEnabled=r.disabled===undefined||r.disabled===false
    const expected= r.id==='present'?'@deepseek-ai/dsh-tool-present':'@deepseek-ai/dsh-'+r.id
    return {id:r.id,label:rowLabels[r.id]??r.id,defaultEnabled,mutable:defaultEnabled&&optional.has(r.id)&&r.name===expected&&r.group!==true}
  })}))
}
function personaRow(rows) {
  const list=rows.filter(r=>r.id==='persona')
  must(list.length===1)
  const r=list[0],c=r.config
  must((r.name==='@deepseek-ai/dsh-persona'||r.name===pkg+'/legacy')&&r.disabled===undefined&&r.group!==true&&c&&typeof c.prefix==='string'
    &&(c.complete===undefined||typeof c.complete==='boolean')&&(c.includeRuntimeContext===undefined||typeof c.includeRuntimeContext==='boolean')
    &&(c.suffix===undefined||typeof c.suffix==='string'))
  return r
}
function definition(plan,bases,catalog,verifiedYaml){
  const rows=bases.get(plan.baseMode)
  const base=catalog.find(b=>b.id===plan.baseMode)
  must(rows&&base)
  const plugins=parseEntryYaml(verifiedYaml.get(plan.baseMode))
  const nativePersona=personaRow(plugins)
  const stage=stagePlan({promptSections:plan.promptSections,suffix:nativePersona.config.suffix??''})
  try{
    // Re-parse only package-verified rows, never user/import YAML; preserves native !!js expressions.
    for(const id of plan.disabledRows) {
      must(base.rows.some(r=>r.id===id&&r.mutable))
      plugins.find(r=>r.id===id).disabled=true
    }
    const p=plugins.findIndex(r=>r.id==='persona')
    plugins[p]={id:'persona',name:pkg+'/assistant-persona',config:{token:stage.token}}
    return {definition:{id:plan.id,name:plan.name,description:plan.description,order:21,plugins},release:stage.release}
  }catch(e){stage.release();throw e}
}
const failure=(code='hostUnavailable')=>({ok:false,error:{code,message:'Fusion host unavailable; saved records are preserved. Reload the exact compatible host.'}})
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}})}
// The pinned Node carrier destroys an unfinished request after writing the response.
// For a *small, declared* overrun only, observe completion without buffering or decoding a byte.
// Larger, unknown/invalid, slow and fragmented uploads never trigger an open-ended drain.
const REFUSAL_WINDOW=16*1024, REFUSAL_MS=100, REFUSAL_CHUNKS=64
async function observeRefusedEnd(body,declared){
  if(!body)return
  const reader=body.getReader()
  let timer,total=0,count=0,ended=false
  const expires=performance.now()+REFUSAL_MS
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),REFUSAL_MS)})
  try{
    while(count++<REFUSAL_CHUNKS&&performance.now()<expires){
      const next=await Promise.race([reader.read(),deadline])
      if(!next)break
      if(next.done){ended=true;break}
      total+=next.value.byteLength
      if(total>declared)break
    }
  }catch{/* The rejection is final even if the client disconnects. */}
  finally{
    clearTimeout(timer)
    if(!ended)void reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
}
export async function readRequest(request){
  if(request.method!=='POST')return {response:json(failure('invalidInput'),405)}
  if(request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json')return {response:json(failure('invalidInput'),415)}
  const declared=request.headers.get('content-length')
  if(declared!==null){
    const n=Number(declared)
    if(!/^\d+$/.test(declared)||!Number.isSafeInteger(n))return {response:json(failure('tooLarge'),413)}
    if(n>MAX_BODY){
      if(n<=MAX_BODY+REFUSAL_WINDOW)await observeRefusedEnd(request.body,n)
      return {response:json(failure('tooLarge'),413)}
    }
  }
  if(!request.body)return {response:json(failure('invalidInput'),400)}
  const reader=request.body.getReader();let size=0;const chunks=[]
  try {
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength
      if(size>MAX_BODY){void reader.cancel().catch(()=>{});return {response:json(failure('tooLarge'),413)}}
      chunks.push(Buffer.from(value))
    }
    const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)))
    return {value}
  }catch{return {response:json(failure('invalidInput'),400)}}
  finally{reader.releaseLock()}
}
export function createHostBridge(ctx,{root=dataRootForHome(),bases=resolveStock(ctx)}={}){
  // root and bases are trusted Node-only test seams, never request parameters.
  const registry=ctx.agentPresets
  const catalog=catalogOf(bases)
  for(const rows of bases.values())personaRow(rows)
  const store=createStore({root,catalog})
  // Trusted canonical roster is a snapshot. Hash live registry documents on every request, never trust mtimes.
  const verifiedYaml=new Map([...bases].map(([id,rows])=>[id,yaml(rows)]))
  const expected=new Map([...verifiedYaml].map(([id,content])=>[id,digest(content)]))
  const active=new Map()
  let stopped=false,serial=Promise.resolve(),ready=false
  function enqueue(fn){const task=serial.then(fn);serial=task.catch(()=>{});return task}
  async function retire(id) {
    const row=active.get(id);if(!row)return
    active.delete(id)
    try{await row.dispose()}finally{row.release()}
  }
  async function verifiedBases(){
    for(const [id,expectedHash] of expected){
      const actual=await registry.readDocument(id)
      // Never deserialize changed composition or output it. Only verified package-native
      // base definitions can be cloned. Native/profile customizations fail closed.
      must(actual.agentPreset===id && digest(actual.content)===expectedHash)
    }
  }
  async function reconcile(scan=store.inspectRoster(active)){
    const wanted=new Map(scan.listing.assistants.filter(a=>!a.legacy&&a.available).map(a=>[a.id,a.revision]))
    for(const [id,r] of active)if(!wanted.has(id)||wanted.get(id)!==r.revision)await retire(id)
    for(const [id,plan] of scan.changes){
      if(stopped||active.has(id))continue
      const staged=definition(plan,bases,catalog,verifiedYaml)
      try{
        const dispose=await registry.register(staged.definition)
        if(typeof dispose!=='function')throw new Error('Fusion native disposer unavailable')
        active.set(id,{revision:plan.revision,dispose,release:staged.release})
      }catch{staged.release();ctx.logger.warn('fusion-editor: native registration failed; saved record retained')}
    }
  }
  // Native base declarations may still be mounting when the editor row activates.
  // Do not await startup from inside a Loader activation or call diagnostic/list there.
  async function initialize(){
    for(let i=0;i<100&&!stopped;i++){
      try{await verifiedBases();if(stopped)return false;await reconcile();ready=true;return true}
      catch{if(i===99)break;await new Promise(r=>setTimeout(r,50))}
    }
    if(!stopped)ctx.logger.warn('fusion-editor: exact native base verification failed; editor disabled')
    return false
  }
  const initialized=enqueue(initialize)
  async function dispatch(value){
    if(stopped||!await initialized||!ready)return failure()
    return enqueue(async()=>{
      if(stopped)return failure()
      try{await verifiedBases()}catch{
        for(const id of active.keys())await retire(id)
        ready=false
        return failure()
      }
      let scan
      const result=store.dispatch(value,()=>{scan=store.inspectRoster(active);return scan.listing})
      // Reconcile every authenticated request, including after a separate local
      // host changes files. Do not imply that storage success selected a session.
      try{await reconcile(scan)}catch{ctx.logger.warn('fusion-editor: native roster sync incomplete; saved records retained')}
      return result
    })
  }
  async function close(){stopped=true;return enqueue(async()=>{for(const id of active.keys())await retire(id)})}
  return {initialized,dispatch,close,async fetch(request){
    const decoded=await readRequest(request)
    return decoded.response??json(await dispatch(decoded.value))
  }}
}
export function apply(ctx){
  let bridge
  try {bridge=createHostBridge(ctx)}
  catch{ctx.logger.warn('fusion-editor: exact host interface verification failed; editor disabled');return}
  ctx.effect(()=>()=>bridge.close(),'fusion-editor: assistant lifetime')
  ctx.inject(['connection'],scope=>{
    // Both exact Fetch registries apply Host/Origin/authentication AND owner-only
    // peer admission before the handler. No raw webServer route or fallback.
    const registry=scope.connection?.fetch
    if(typeof registry?.register!=='function'){scope.logger.warn('fusion-editor: protected Fetch API unavailable');return}
    registry.register({path:API_PATH,methods:['POST'],requestBody:'streaming',fetch:request=>bridge.fetch(request)})
    // No public/static fallback. The native registry admits owner peers before this handler.
    // Fixed package path; no URL/query value chooses a file, and this route never dispatches data.
    let css
    registry.register({path:CSS_PATH,methods:['GET'],requestBody:'streaming',fetch:()=>{
      try{
        css??=fs.readFileSync(new URL('../frontend/editor.css',import.meta.url),'utf8')
        return new Response(css,{headers:{'content-type':'text/css; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}})
      }catch{return new Response(null,{status:503})}
    }})
  })
}
