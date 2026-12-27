// Runtime-derived native presets with an authenticated owner-only route. MIT; see NOTICE.
import fs from 'node:fs'
import {readProfileManifest} from '@deepseek-ai/dsh-app-boot'
import {parseEntryYaml} from '@deepseek-ai/cordis-plugin-include'
import {STYLE_PRESETS} from '../backend/styles.mjs'
import {STOCK_IDS,readInstallation,deriveFusion,personaRow,yaml,hash,checkServices,HostContractError,requireHost,reasonOf} from './compat.mjs'
import {createStore,dataRootForHome} from '../backend/store.mjs'
import {stagePlan} from './assistant-persona.mjs'
export const name='fusion-editor'
export const inject=['agentPresets','profileContext','systemPrompt','connection']
export const API_PATH='/api/fusion-assistants-v2'
export const MAX_BODY=512*1024
const CSS_PATH=API_PATH+'/editor.css'
const pkg='@local/dsh-fusion-mode'
const labels={fusion:'融合模式',standard:'标准模式',chat:'聊天模式',cordis:'Cordis',ptc:'PTC',minimal:'精简模式'}
const optional=new Set(['tool-web','tool-document','tool-todo','tool-schedule','present'])
const rowLabels={persona:'助手偏好', 'agent-instructions':'项目指令', 'tool-web':'网页', 'tool-document':'文档', 'tool-todo':'任务清单', 'tool-schedule':'计划任务',present:'呈现'}
const manifest=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'))
const target=JSON.parse(fs.readFileSync(new URL('./target.json',import.meta.url),'utf8'))
function must(ok){requireHost(ok,'preset')}
function catalogOf(bases) {
  return [...bases].map(([id,rows])=>({id,label:labels[id],rows:rows.map(r=>{
    const defaultEnabled=r.disabled===undefined||r.disabled===false
    const expected= r.id==='present'?'@deepseek-ai/dsh-tool-present':'@deepseek-ai/dsh-'+r.id
    return {id:r.id,label:rowLabels[r.id]??r.id,defaultEnabled,mutable:defaultEnabled&&optional.has(r.id)&&r.name===expected&&r.group!==true}
  })}))
}
function definition(plan,bases,catalog,verifiedYaml){
  const rows=bases.get(plan.baseMode)
  const base=catalog.find(b=>b.id===plan.baseMode)
  must(rows&&base)
  const plugins=parseEntryYaml(verifiedYaml.get(plan.baseMode))
  const nativePersona=personaRow(plugins,plan.baseMode==='fusion'?pkg+'/legacy':undefined)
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
const failure=(code='hostUnavailable',reason)=>({ok:false,error:{code,message:code==='hostUnavailable'?
  'Fusion 编辑器已停用，已保存的数据保留。'+(reason??'请核对宿主能力后重新加载。'):code==='tooLarge'?'请求超过大小限制。':'请求格式不受支持。'}})
function json(body,status=200){return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}})}
// The reviewed Node carrier destroys an unfinished request after writing the response.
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
export function createHostBridge(ctx,{root=dataRootForHome()}={}){
  // No writable configuration, profile override or request selects the host contract or source rows.
  requireHost(manifest.name===pkg&&manifest.exports?.['./legacy']==='./fusion-persona.mjs'&&
    manifest.exports?.['./assistant-persona']==='./host/assistant-persona.mjs','source')
  // The two distribution identities intentionally share the legacy store/IDs. They must not
  // mount into the same profile. Consult only the host's installed/active names, never user YAML.
  const other=pkg==='dsh-fusion-mode'?'@local/dsh-fusion-mode':'dsh-fusion-mode'
  let profile
  try{profile=readProfileManifest('fusion',ctx.profileContext.dir)}catch{throw new HostContractError('source')}
  const activeBundles=profile?.dsh?.profile?.bundles
  requireHost(Array.isArray(activeBundles)&&activeBundles.filter(n=>n===pkg).length===1&&
    profile.dependencies&&Object.hasOwn(profile.dependencies,pkg),'source')
  requireHost(!Object.hasOwn(profile.dependencies,other)&&!activeBundles.includes(other),'identity')
  checkServices(ctx)
  const registry=ctx.agentPresets,bases=readInstallation(manifest,target)
  bases.set('fusion',deriveFusion(bases.get('standard'),pkg,STYLE_PRESETS.fusion.text))
  const catalog=catalogOf(bases)
  const store=createStore({root,catalog})
  // Trusted canonical roster is a snapshot. Hash live registry documents on every request, never trust mtimes.
  const verifiedYaml=new Map([...bases].map(([id,rows])=>[id,yaml(rows)]))
  const expected=new Map([...verifiedYaml].map(([id,content])=>[id,hash(content)]))
  const active=new Map()
  let stopped=false,serial=Promise.resolve(),ready=false,disposeFusion,stopReason
  const pending=Symbol('native presets mounting')
  function enqueue(fn){const task=serial.then(fn);serial=task.catch(()=>{});return task}
  async function retire(id) {
    const row=active.get(id);if(!row)return
    active.delete(id)
    try{await row.dispose()}finally{row.release()}
  }
  async function verify(id,waitForMount=false){
    let doc
    try{doc=await registry.readDocument(id)}catch(e){
      if(waitForMount&&e?.code==='agent-preset/not-found')throw pending
      throw new HostContractError('document')
    }
    // Only compare, never parse, log or clone the possibly private live/profile composition.
    requireHost(doc?.agentPreset===id&&typeof doc.content==='string'&&hash(doc.content)===expected.get(id),'document')
  }
  async function retireAll(){
    let failed=false
    for(const id of [...active.keys()])try{await retire(id)}catch{failed=true}
    if(disposeFusion){const dispose=disposeFusion;disposeFusion=undefined;try{await dispose()}catch{failed=true}}
    if(failed)ctx.logger.warn('fusion-editor: native disposal not confirmed; reload the host')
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
  // Registration waits for the official base declarations, not for a Loader tree settlement inside apply().
  async function initialize(){
    try{
      for(let i=0;i<100&&!stopped;i++){
        try{for(const id of STOCK_IDS)await verify(id,true);break}
        catch(e){if(e!==pending)throw e;if(i===99)throw new HostContractError('document');await new Promise(r=>setTimeout(r,50))}
      }
      if(stopped)return false
      // Duplicate ids belong to their existing owner: never replace, adopt or dispose them.
      try{disposeFusion=await registry.register({id:'fusion',name:'融合模式',
        description:'融合工程协作与原生工具，保留 DSH 项目指令。',order:20,
        plugins:parseEntryYaml(verifiedYaml.get('fusion'))})}catch{throw new HostContractError('registration')}
      requireHost(typeof disposeFusion==='function','registration')
      if(stopped){await retireAll();return false}
      await verify('fusion');await reconcile();ready=!stopped;return ready
    }catch(e){
      ready=false;stopReason=reasonOf(e);await retireAll()
      if(!stopped)ctx.logger.warn('fusion-editor: '+stopReason+'；已保存的数据保留。')
      return false
    }
  }
  const initialized=enqueue(initialize)
  async function dispatch(value){
    if(stopped||!await initialized||!ready)return failure('hostUnavailable',stopReason)
    return enqueue(async()=>{
      if(stopped||!ready)return failure('hostUnavailable',stopReason)
      try{for(const id of expected.keys())await verify(id)}catch(e){
        ready=false;stopReason=reasonOf(e);await retireAll()
        ctx.logger.warn('fusion-editor: '+stopReason+'；已保存的数据保留。')
        return failure('hostUnavailable',stopReason)
      }
      let scan
      const result=store.dispatch(value,()=>{scan=store.inspectRoster(active);return scan.listing})
      // Reconcile every authenticated request, including after a separate local
      // host changes files. Do not imply that storage success selected a session.
      try{await reconcile(scan)}catch{ctx.logger.warn('fusion-editor: native roster sync incomplete; saved records retained')}
      return result
    })
  }
  async function close(){stopped=true;ready=false;return enqueue(retireAll)}
  return {initialized,dispatch,close,async fetch(request){
    const decoded=await readRequest(request)
    return decoded.response??json(await dispatch(decoded.value))
  }}
}
export function apply(ctx){
  let bridge,removeData,removeStyle
  try{
    bridge=createHostBridge(ctx)
    const registry=ctx.connection.fetch
    // This verified native carrier authenticates the source and owner before invoking fetch(request).
    // There is intentionally no peer parameter here, no raw webServer route and no public fallback.
    removeData=registry.register({path:API_PATH,methods:['POST'],requestBody:'streaming',fetch:request=>bridge.fetch(request)})
    let css
    removeStyle=registry.register({path:CSS_PATH,methods:['GET'],requestBody:'streaming',fetch:()=>{
      try{
        css??=fs.readFileSync(new URL('../frontend/editor.css',import.meta.url),'utf8')
        return new Response(css,{headers:{'content-type':'text/css; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}})
      }catch{return new Response(null,{status:503})}
    }})
    requireHost(typeof removeData==='function'&&typeof removeStyle==='function','services')
    ctx.effect(()=>()=>bridge.close(),'fusion-editor: assistant lifetime')
  }catch(e){
    if(bridge)void bridge.close()
    if(typeof removeData==='function')void removeData()
    if(typeof removeStyle==='function')void removeStyle()
    ctx.logger.warn('fusion-editor: '+reasonOf(e)+'；已停用，已保存的数据保留。')
  }
}
