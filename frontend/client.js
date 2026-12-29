/**
 * Fusion 2.0 assistant settings UI.
 * Adapted from BOWLUNA/dsh-custom-mode client.js (d0b4a128daa3d87bcddb70533daca275793f2b01),
 * Copyright (c) 2026 BOWLUNA, MIT (LICENSE-BOWLUNA at package root).
 * Ported concepts: draftOf/sameDraft, per-assistant draft cache, serialized operations,
 * explicit discard/confirmation, history metadata + on-demand content, refresh-after-write.
 * Host registration/authentication is deliberately outside this module.
 */
const PROMPT_MODE = { default: '默认', append: '追加', replace: '替换', complete: '完整替换' }
const PROMPT_HELP = {
  default: '使用选定风格的默认偏好；保存时也会保存下方文字，但它不参与此模式的请求。',
  append: '在选定的风格偏好之后追加你的文字。',
  complete: '仅使用下方文字作为系统提示词。原生身份、进度及工具指导等系统段将被移除。工具、权限、运行上下文和独立项目指令仍由宿主管理。请填写完整内容，保存后新建会话。',
  replace: '仅替换本插件提供的风格前缀；不会替换系统、项目、权限或安全指令。'
}
// A local projection of backend/styles.mjs; contract tests compare exact section texts.
// Never obtain runtime context or open any user file to produce this view.
function fusionDraftSections(c,preset){
  if(typeof preset!=='string'||!preset||!own(PROMPT_MODE,c.promptMode)||
     !checkText(c.prompt,65536)||(['replace','complete'].includes(c.promptMode)&&!c.prompt.trim()))return null
  if(['replace','complete'].includes(c.promptMode))return [c.prompt]
  return c.promptMode==='append'&&c.prompt.trim()?[preset,c.prompt]:[preset]
}
const ERROR = {
  conflict: '磁盘配置已变化，本次没有覆写。可读取三方差异或查看草稿 JSON；不要重复保存。',
  busy: '另一写入正在进行或锁需要恢复，请稍后重读。',
  protectedPlugin: '该插件受保护，或此基础模式不允许调整它。',
  unsupportedBase: '当前宿主没有可用的此基础模式。',
  invalidInput: '输入不符合要求。检查名称、文字长度、提示词模式和文件格式。',
  invalidId: '助手标识无效。', notFound: '助手或历史版本已不存在。请重读列表。',
  invalidRecord: '助手记录有问题，原文件已保留。', unsafePath: '存储路径不安全，操作已拒绝。',
  tooLarge: '记录、文件或数量已超出限制。', ioFailed: '存储操作未能确认。请先重读，不要重复原操作。',
  invalidAction: '此操作不可用。', invalidCatalog: '宿主未提供有效的基础模式列表。',
  transport: '连接或响应异常，无法确认结果。请重读。',
  readFailed: '读取失败，请重读。', receiptUnavailable:'无法安全生成操作编号；没有发送。', checkReceipt:'写入结果需要核对。草稿已保留，没有重发。请查看操作收据。', durabilityUnavailable:'当前宿主无法保证持久写入，操作未获确认。', operationMismatch:'操作编号已被其他请求使用；不要重试。', operationExpired:'操作编号超出核验期限，请先核对已有记录。'
}
const SAVE_NOTE = '已保存到本地。宿主注册及生效状态以实际模式菜单为准；若未出现，请按宿主指引刷新或重启。现有会话是否更新由宿主决定。'
const MAX_IMPORT = 512 * 1024
const encoder = new TextEncoder()
const bytes = s => encoder.encode(s).length
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k)
const plain = o => o !== null && typeof o === 'object' && !Array.isArray(o)
const fields = ['name','description','style','baseMode','promptMode','prompt','overrides']
const optional = new Set(['tool-web','tool-document','tool-todo','tool-schedule','present'])
const isMutable = row => row.mutable === true && row.defaultEnabled === true && optional.has(row.id)
const newDraft = () => ({name:'',description:'',style:'fusion',baseMode:'fusion',promptMode:'default',prompt:'',overrides:{}})
// The upstream compares a saved baseline against the draft; normalize key order and only false
// values here because Fusion's backend treats true as removing a default-enabled override.
function draftOf(config) {
  return {name:config.name,description:config.description,style:config.style,baseMode:config.baseMode,
    promptMode:config.promptMode,prompt:config.prompt,
    overrides:Object.fromEntries(Object.entries(config.overrides).filter(([,v])=>v===false).sort(([a],[b])=>a.localeCompare(b)))}
}
function sameDraft(a,b) {
  return !!a && !!b && fields.every(k=>k==='overrides' ? JSON.stringify(a[k])===JSON.stringify(b[k]) : a[k]===b[k])
}
const fieldLabels={name:'名称',description:'描述',style:'风格',baseMode:'基础模式',promptMode:'提示词模式',prompt:'个人偏好提示词',overrides:'工具覆盖项'}
const fieldValue=(c,k)=>k==='overrides'?JSON.stringify(draftOf(c).overrides):String(c[k])
// Narrow adapter for the pinned settings shells. Never replace history/React/host handlers;
// capture only the owning dialog's four known user gestures. No profile-global draft cache.
function bindSettingsLeave(root,gate,onEscape){
  const dialog=root.closest('[role="dialog"][aria-modal="true"][data-shortcut-modal="settings"]')
  const prefix=['VOzbGW','AnXs9G'].find(p=>dialog?.classList.contains(p+'_panel'))
  const overlay=dialog?.parentElement
  if(!prefix||!overlay?.matches('[role="presentation"].'+prefix+'_overlay')||
     !dialog.querySelector('nav.'+prefix+'_nav button[aria-current="true"]'))return null
  const close=()=>dialog.querySelector(':scope > .'+prefix+'_header > button.'+prefix+'_close')
  const classify=t=>{
    if(!t?.closest||!overlay.contains(t)||!root.isConnected||!dialog.contains(root))return null
    if(t===overlay.querySelector(':scope > .'+prefix+'_mask[aria-hidden="true"]'))return t
    if(t.closest('[role="dialog"]')!==dialog)return null
    const b=t.closest('button')
    if(b&&b===close())return b
    return b?.matches('nav.'+prefix+'_nav button.'+prefix+'_navCell:not([aria-current="true"])')?b:null
  }
  let replay=null
  function guarded(event,t){
    if(!t||event.defaultPrevented||!event.cancelable)return
    // One exact synchronous activation, never a standing pass or an event on another target.
    if(replay===t){replay=null;return}
    if(!gate(()=>{if(classify(t)!==t||t.disabled||!t.isConnected)return false
      replay=t;try{t.click()}finally{replay=null}return true
    }))return
    event.preventDefault();event.stopPropagation()
  }
  function click(event){guarded(event,classify(event.target))}
  function key(event){
    if(event.key!=='Escape'||event.repeat||event.isComposing||event.keyCode===229||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey||event.defaultPrevented)return
    const target=event.target
    if(!target?.closest||target.closest('[role="menu"],[data-menu-popup]')||target.closest('[role="dialog"]')!==dialog)return
    if(onEscape()){event.preventDefault();event.stopPropagation();return}
    guarded(event,close())
  }
  overlay.addEventListener('click',click,true);overlay.addEventListener('keydown',key,true)
  return ()=>{overlay.removeEventListener('click',click,true);overlay.removeEventListener('keydown',key,true);replay=null}
}
function checkText(s,max) {
  return typeof s==='string' && bytes(s)<=max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s) &&
    (typeof s.isWellFormed!=='function' || s.isWellFormed())
}
function validShape(c) {
  return plain(c)&&Object.keys(c).length===fields.length&&fields.every(k=>own(c,k))&&
    checkText(c.name,160)&&!!c.name.trim()&&!/[\r\n\t]/.test(c.name)&&checkText(c.description,4096)&&
    checkText(c.prompt,65536)&&['fusion','codex','claude-code','custom'].includes(c.style)&&
    typeof c.baseMode==='string'&&/^[a-z][a-z0-9-]*$/.test(c.baseMode)&&own(PROMPT_MODE,c.promptMode)&&
    (!['replace','complete'].includes(c.promptMode)||!!c.prompt.trim())&&plain(c.overrides)&&
    Object.entries(c.overrides).every(([id,v])=>optional.has(id)&&typeof v==='boolean')
}
function safeImport(document) {
  return plain(document)&&Object.keys(document).length===3&&document.format==='dsh-fusion-assistant'&&
    document.version===1&&validShape(document.config)
}
function validDetail(d,id) {
  return plain(d)&&typeof d.id==='string'&&(!id||d.id===id)&&d.legacy===false&&typeof d.revision==='string'&&
    validShape(d.config)&&typeof d.available==='boolean'&&Array.isArray(d.history)
}
function dataError(code) {return new FusionUIError(code)}
class FusionUIError extends Error {
  constructor(code){super(ERROR[code]||'操作被拒绝。请检查设置并重读。');this.code=code}
}
const RECEIPT_WRITES=new Set(['create','update','copy','delete','restore','import'])
const RECEIPT_UNKNOWN=new Set(['hostUnavailable','ioFailed','readFailed','durabilityUnavailable','operationKnown','recoveryRequired','transport'])
function newFusionOperationId(random=globalThis.crypto){
  if(typeof random?.getRandomValues!=='function')throw dataError('receiptUnavailable')
  const buf=new Uint8Array(16);random.getRandomValues(buf)
  return 'fx-'+Date.now()+'-'+Array.from(buf,x=>x.toString(16).padStart(2,'0')).join('')
}
const validOperationNumber=s=>typeof s==='string'&&/^fx-\d{13}-[a-f0-9]{32}$/.test(s)
const validRevision=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
function receiptMatches(r,op){
  return validOperationNumber(op.operationId)&&r?.operationId===op.operationId&&r.state==='committed'&&
    typeof r.id==='string'&&/^fusion-a-[a-f0-9]{32}$/.test(r.id)&&validRevision(r.revision)&&
    Number.isSafeInteger(r.generation)&&r.generation>0&&typeof r.deleted==='boolean'&&
    (op.action==='lookup'||r.deleted===(op.action==='delete'))&&(!op.expectedId||r.id===op.expectedId)
}
// Project only verified public metadata. Never retain a payload, config, history or raw reply in the receipt.
function receiptRef(r){return {id:r.id,revision:r.revision,generation:r.generation,deleted:r.deleted}}
function sameRef(a,b){return a.id===b.id&&a.revision===b.revision&&a.generation===b.generation&&a.deleted===b.deleted}
async function locateFusionReceipt(send,r){
  if(r.deleted)return {location:{kind:'deleted'}}
  let reply;try{reply=await send({action:'get',payload:{id:r.id}})}catch{}
  if(reply?.ok===false&&reply.error?.code==='notFound')return {location:{kind:'missing'}}
  const d=reply?.ok===true?reply.data:null
  if(validDetail(d,r.id)&&validRevision(d.revision)&&Number.isSafeInteger(d.generation)){
    if(d.revision===r.revision&&d.generation===r.generation)return {location:{kind:'exact'},detail:d}
    if(d.revision!==r.revision&&d.generation>r.generation)return {location:{kind:'later',revision:d.revision,generation:d.generation}}
  }
  return {location:{kind:'unverified'}}
}
function receiptDescription(r){
  if(!r.verified)return ({notApplied:'已确认未应用',pending:'在途，尚未确认',notFound:'未找到证据，不等于没写入',expired:'已超出核验期限，无法确认',unknown:'无法确认写入结果'})[r.state]||'无法确认写入结果'
  switch(r.location?.kind){
    case 'exact':return '已提交；按 ID 读取的是本次版本（第 '+r.verified.generation+' 版）。'
    case 'later':return '已提交；按 ID 读取的是后续版本（第 '+r.location.generation+' 版），不是本次版本（第 '+r.verified.generation+' 版）。'
    case 'deleted':return '已提交；本次删除墓碑已确认，没有可打开的内容。'
    case 'missing':return '已提交；按该 ID 当前未找到助手，可能已删除。无法确认当前版本。'
    case 'contradiction':return '此前已确认提交，但服务器此后对同一编号返回了不一致的回执。无法确认当前版本，不改用其他助手。'
    default:return '已提交；无法确认当前版本。不以同名助手替代。'
  }
}
async function queryFusionReceipt(send,op){
  let q;try{q=await send({action:'operationStatus',payload:{operationId:op.operationId}})}catch{}
  const d=q?.ok===true?q.data:null
  if(d?.operationId!==op.operationId)return {state:'unknown'}
  if(d.state==='committed')return receiptMatches(d,op)?{operationId:op.operationId,state:'committed',...receiptRef(d)}:{state:'unknown'}
  return {state:['pending','notApplied','notFound','expired','unknown'].includes(d.state)?d.state:'unknown'}
}
// Exactly one data-changing call. Everything after an ambiguous acknowledgement is read-only.
async function submitFusionWrite(send,action,payload,op,observe,recovered){
  let result;try{result=await send({action,payload,operationId:op.operationId})}catch{}
  const valid=(data,r)=>action==='delete'?data?.id===r.id&&data?.deleted===true&&data?.revision===r.revision:
    validDetail(data,r.id)&&data.revision===r.revision&&data.generation===r.generation
  if(result?.ok===true&&receiptMatches(result.operation,op)&&valid(result.data,result.operation))return result
  const code=result?.error?.code
  if(result?.ok===false&&typeof code==='string'&&!RECEIPT_UNKNOWN.has(code))return result
  const receipt=await queryFusionReceipt(send,op)
  const held={...op,state:receipt.state,durabilityBlocked:code==='durabilityUnavailable'}
  if(receipt.state==='committed'){
    // A subsequent write may already have replaced this revision. Never install its contents as this result.
    recovered?.()
    if(action==='delete')return {ok:true,operation:receipt,data:{id:receipt.id,deleted:true,revision:receipt.revision}}
    const {location,detail}=await locateFusionReceipt(send,receipt)
    if(detail)return {ok:true,operation:receipt,data:detail}
    held.verified=receiptRef(receipt);held.location=location
  }
  observe(held);return {ok:false,error:{code:'checkReceipt'}}
}
export function mountFusionEditor(rootElement,{request,onSelect,onRecovered}={}) {
  if (!rootElement || rootElement.nodeType!==1 || typeof request!=='function') throw new TypeError('Fusion editor requires a DOM root and request callback')
  const doc=rootElement.ownerDocument, win=doc.defaultView
  const shell=doc.createElement('div'); shell.className='fusion-editor'
  // Official owner-only route serves a fixed package stylesheet; never request a foreign base.
  // Compare the scheme and authority as well: custom schemes may report origin "null".
  try{
    const here=new URL(doc.URL)
    if(['http:','https:'].includes(here.protocol)||(here.protocol==='dsh-app:'&&here.host==='app')){
      const sheet=new URL('api/fusion-assistants-v2/editor.css',doc.baseURI)
      if(sheet.protocol===here.protocol&&sheet.host===here.host&&!sheet.username&&!sheet.password){
        const stylesheet=doc.createElement('link')
        stylesheet.rel='stylesheet';stylesheet.crossOrigin='anonymous';stylesheet.referrerPolicy='no-referrer'
        stylesheet.href=sheet.href;shell.append(stylesheet)
      }
    }
  }catch{/* A non-navigable or invalid document base gets semantic controls, not a fallback URL. */}
  const intro=doc.createElement('div'),body=doc.createElement('div'),status=doc.createElement('div')
  // A stable live region announces updates across renders; don't replace a focused control to announce text.
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.setAttribute('aria-atomic','true')
  intro.className='fe-intro';body.className='fe-body'
  shell.append(intro,status,body);rootElement.append(shell)
  let catalog=null, roster=[], issues=[], selected='fusion', alive=true, busy=false, refreshNeeded=true
  let message='正在读取配置…', error=false, createDraft=newDraft(), confirmation=null, preview=null, showDraft=false
  let guideOpen=false, presetView=null, presetOpen=false, effectiveOpen=false, editPrivate=false, previousTarget=null
  let lastReceipt=null,lookupOpen=false,lookupText='',lookupReceipt=null
  let refs={}, filterText='', menuKey='fusion', diskComparison=null, compareRef=null, pendingFocus=null, returnFocus=null
  // Only scoped render-to-render focus; never steal it back from another settings section.
  function bookmark(){
    const n=doc.activeElement
    if(!n||!body.contains(n)||!n.dataset.fusion)return null
    return {id:n.dataset.fusion,start:typeof n.selectionStart==='number'?n.selectionStart:null,end:typeof n.selectionEnd==='number'?n.selectionEnd:null}
  }
  function focusKey(key){
    if(!key)return false
    const node=Array.from(body.querySelectorAll('[data-fusion]')).find(n=>n.dataset.fusion===key.id)
    if(!node||node.disabled||node.closest('[hidden]'))return false
    node.focus({preventScroll:true})
    if(key.start!==null&&key.start!==undefined&&typeof node.setSelectionRange==='function'){try{node.setSelectionRange(key.start,key.end)}catch{}}
    return doc.activeElement===node
  }
  const entries=new Map()
  const chosen=()=>entries.get(selected)
  const isDirty=e=>!!e&&!sameDraft(e.saved,e.value)
  const createDirty=()=>!sameDraft(createDraft,newDraft())
  const hasUnsavedChanges=()=>createDirty()||[...entries.values()].some(isDirty)
  const canLeave=()=>!busy&&!refreshNeeded&&!confirmation&&!hasUnsavedChanges()
  const blocked=()=>busy||!!confirmation
  const beforeUnload=event=>{if(!canLeave()){event.preventDefault();event.returnValue=''}}
  win?.addEventListener('beforeunload',beforeUnload)

  let removeLeaveGuard
  const bind=()=>bindSettingsLeave(shell,(resume)=>{
    if(!alive||(!busy&&!confirmation&&!hasUnsavedChanges()))return false
    if(busy){setStatus('操作进行中。请等结果，再离开设置。',true);return true}
    if(confirmation){refs.cancel?.focus();return true}
    ask('放弃所有未保存输入并离开？','留下可继续编辑或手动保存。离开会放弃本页各助手及新建输入；不会自动保存、复制或发送。',()=>{
      if(!resume()){setStatus('离开目标已改变，仍留在此页；草稿未改动。',true);return}
      // A second surface may remain mounted. Explicit discard applies to the shared draft.
      if(alive){for(const e of entries.values())e.value=draftOf(e.saved);createDraft=newDraft();render()}
    },{cancel:'留下继续编辑',accept:'放弃并离开',stayFirst:true,pending:'草稿仍在此页。请选择继续编辑或放弃并离开。'})
    return true
  },()=>confirmation?cancelConfirm():false)
  removeLeaveGuard=bind()
  // All content from records/catalog/imports is rendered as literal text; no HTML interpolation.
  function el(tag,cls,text) {
    const node=doc.createElement(tag); if(cls)node.className=cls
    if(text!==undefined)node.textContent=String(text)
    return node
  }
  function hint(text,cls='fe-hint'){return el('p',cls,text)}
  function section(title){const node=el('section','fe-section');node.append(el('h3','',title));return node}
  function button(label,handler,{id,primary=false,disabled=false,allowConfirm=false}={}) {
    const b=el('button',primary?'fe-primary':'',label);b.type='button'
    if(id)b.dataset.fusion=id
    b.disabled=disabled||busy||(!allowConfirm&&!!confirmation)
    b.addEventListener('click',()=>{if(alive&&body.contains(b)&&!b.disabled&&!busy&&(allowConfirm||!confirmation))handler()});return b
  }
  function setStatus(text,isError=false){message=text;error=isError;refreshStatus()}
  function refreshStatus(){
    if(!refs.status)return
    refs.status.className='fe-status'+(error&&!confirmation?.pending?' fe-error':'')
    const count=[...entries.values()].filter(isDirty).length
    refs.status.dataset.state=confirmation?.pending?'draft':error?'error':busy?'busy':(count||createDirty())?'draft':'ready'
    if(refs.draftFlag){
      const e=chosen(),s=currentSummary()
      refs.draftFlag.textContent=!s?'磁盘记录不在列表':s.revision!==e?.detail.revision?'磁盘已有新版本':isDirty(e)?'有未保存更改':'已保存'
    }
    const text=(confirmation?.pending??message)+(count||createDirty()?' · 未保存：'+count+' 位助手'+(createDirty()?'，另有新建输入':''):'')
    if(refs.status.textContent!==text)refs.status.textContent=text
  }
  function summaryFor(e) {
    const d=e.detail,c=d.config
    return {id:d.id,name:c.name,description:c.description,style:c.style,baseMode:c.baseMode,promptMode:c.promptMode,
      legacy:false,available:d.available,unavailableReason:d.unavailableReason,revision:d.revision,updatedAt:d.updatedAt}
  }
  function currentSummary(){return roster.find(r=>r.id===selected)}
  function base(id){return catalog?.baseModes.find(b=>b.id===id)}
  function style(id){return catalog?.styles.find(s=>s.id===id)}
  function validConfig(c){
    return validShape(c)&&!!base(c.baseMode)&&!!style(c.style)&&Object.keys(c.overrides).every(id=>base(c.baseMode).rows.some(r=>r.id===id&&isMutable(r)))
  }
  function storeDetail(d,id) {
    if(!validDetail(d,id))throw dataError('transport')
    if(diskComparison?.id===d.id)diskComparison=null
    if(compareRef?.id===d.id)compareRef=null
    entries.set(d.id,{detail:d,saved:draftOf(d.config),value:draftOf(d.config)})
    const existing=roster.findIndex(r=>r.id===d.id), item=summaryFor(entries.get(d.id))
    if(existing<0)roster.push(item);else roster[existing]=item
    return d
  }
  async function api(action,payload={}) {
    let result
    if(RECEIPT_WRITES.has(action)){
      if(lastReceipt)throw dataError('checkReceipt')
      lookupOpen=false;lookupReceipt=null;lookupText=''
      const op={operationId:newFusionOperationId(win?.crypto),action,expectedId:['update','restore','delete'].includes(action)?payload.id:null}
      result=await submitFusionWrite(request,action,payload,op,r=>{if(alive)lastReceipt=r},()=>{if(alive)onRecovered?.()})
    }else{try {result=await request({action,payload})}catch{throw dataError('transport')}}
    if(!alive)throw dataError('transport')
    if(!plain(result)||typeof result.ok!=='boolean')throw dataError('transport')
    if(!result.ok)throw dataError(typeof result.error?.code==='string'&&own(ERROR,result.error.code)?result.error.code:'readFailed')
    if(!own(result,'data'))throw dataError('transport')
    return result.data
  }
  async function loadCatalog(){
    const data=await api('catalog')
    if(!plain(data)||!Array.isArray(data.baseModes)||!data.baseModes.some(b=>b.id==='fusion')||
      !Array.isArray(data.styles)||!data.styles.some(s=>s.id==='fusion')||!Array.isArray(data.promptModes)||
      !data.baseModes.every(b=>typeof b.id==='string'&&typeof b.label==='string'&&Array.isArray(b.rows)&&
          b.rows.every(r=>typeof r.id==='string'&&typeof r.label==='string'&&typeof r.defaultEnabled==='boolean'&&typeof r.mutable==='boolean'))||
      !data.styles.every(s=>typeof s.id==='string'&&typeof s.label==='string'&&typeof s.description==='string'))throw dataError('invalidCatalog')
    catalog=data
  }
  async function loadSelected(){
    const s=currentSummary()
    if(!s||s.legacy||isDirty(chosen()))return
    const d=await api('get',{id:s.id})
    if(!validDetail(d,s.id))throw dataError('transport')
    storeDetail(d,s.id)
  }
  async function loadRoster({reloadSelected=true}={}){
    const data=await api('list')
    if(!plain(data)||!Array.isArray(data.assistants)||!Array.isArray(data.issues)||
      !data.assistants.some(r=>r.id==='fusion'&&r.legacy===true)||
      !data.assistants.every(r=>typeof r.id==='string'&&typeof r.name==='string'&&typeof r.available==='boolean'))throw dataError('transport')
    roster=data.assistants;issues=data.issues
    const byId=new Map(roster.map(r=>[r.id,r]))
    for(const [id,e] of entries)if(!isDirty(e)&&(!byId.has(id)||byId.get(id).revision!==e.detail.revision))entries.delete(id)
    // Receipt reconciliation is observational. A missing edited target must not select even the legacy fallback.
    if(!byId.has(selected)&&!isDirty(chosen())&&!lastReceipt&&!(lookupOpen&&lookupReceipt)){selected='fusion';preview=null;showDraft=false}
    if(reloadSelected)await loadSelected()
  }
  async function operate(label,work,{mutating=false}={}){
    if(!alive||busy||confirmation||(mutating&&refreshNeeded))return
    busy=true;setStatus(label);render()
    try{await work()}
    catch(e){
      if(alive){
        const code=e instanceof FusionUIError?e.code:'transport'
        if(mutating&&['transport','ioFailed','readFailed','checkReceipt'].includes(code))refreshNeeded=true
        setStatus(ERROR[code]||'操作被拒绝。请重读。',true)
      }
    }finally{busy=false;if(alive)render()}
  }
  async function checkReceipt(op){
    const r=await queryFusionReceipt(request,op)
    if(!alive)return op
    // Once committed, never retarget even if a later read loses the journal or contradicts its identity.
    if(op.verified&&r.state==='committed'&&!sameRef(op.verified,r))return {...op,checked:true,location:{kind:'contradiction'}}
    if(r.state!=='committed')return op.verified
      ?{...op,checked:true,location:{kind:op.location?.kind==='contradiction'?'contradiction':'unverified'}}:{...op,checked:true,state:r.state}
    const verified=receiptRef(r),{location}=await locateFusionReceipt(request,verified)
    return {...op,checked:true,state:'committed',verified,location}
  }
  async function lookup(){
    if(lastReceipt||!validOperationNumber(lookupText.trim()))return
    const operationId=lookupText.trim()
    await operate('正在按操作编号核对…',async()=>{
      const op=lookupReceipt?.operationId===operationId?lookupReceipt:{operationId,action:'lookup'}
      const result=await checkReceipt(op);if(!alive)return
      lookupReceipt=result;pendingFocus={id:'receipt-result'}
      setStatus(receiptDescription(result)+' 不切换助手或会话，草稿未改动。')
    })
  }
  async function locate(receipt){
    if(!receipt.verified||receipt.location?.kind==='contradiction')return
    await operate('正在按助手 ID 只读定位…',async()=>{
      const {location}=await locateFusionReceipt(request,receipt.verified);if(!alive)return
      const result={...receipt,location}
      if(receipt===lastReceipt)lastReceipt=result;else if(receipt===lookupReceipt)lookupReceipt=result;else return
      pendingFocus={id:'receipt-result'};setStatus(receiptDescription(result)+' 不切换助手或会话，草稿未改动。')
    })
  }
  async function refresh(){
    refreshNeeded=true
    await operate('正在重读…',async()=>{
      await loadCatalog();await loadRoster()
      if(lastReceipt){
        const prior=lastReceipt,result=await checkReceipt(prior);if(!alive)return
        lastReceipt=result
        if(result.verified&&!prior.verified)onRecovered?.()
      }else if(lookupOpen&&lookupReceipt){
        const result=await checkReceipt(lookupReceipt);if(!alive)return
        lookupReceipt=result
      }
      refreshNeeded=!!lastReceipt;preview=null;diskComparison=null;compareRef=null
      const shown=lastReceipt||(lookupOpen&&lookupReceipt)
      setStatus((shown?receiptDescription(shown)+' ':'')+'列表已更新，未保存的草稿仍保留。')
    })
  }
  async function afterWrite(label){
    setStatus(label+' '+SAVE_NOTE)
    try{await loadRoster({reloadSelected:false});refreshNeeded=false}
    catch{refreshNeeded=true;setStatus(label+' 本次操作已确认，但列表刷新失败。请先重读，无需重复原操作。',true)}
  }
  function ask(title,description,action,labels={}){
    if(blocked())return
    returnFocus=bookmark()||{id:'assistant-'+selected}
    confirmation={title,description,action,...labels};render()
  }
  function cancelConfirm(){
    if(!confirmation||busy)return false
    confirmation=null;pendingFocus=returnFocus||{id:'assistant-'+selected};returnFocus=null
    setStatus('已取消，未放弃草稿。');render();return true
  }
  function choose(id){
    if(blocked())return
    selected=id;menuKey=id;diskComparison=null;compareRef=null;preview=null;showDraft=false
    if(id==='fusion'||entries.has(id)||!currentSummary()){setStatus('切换编辑对象；各助手草稿保持独立。');render();return}
    operate('正在读取助手…',async()=>{await loadSelected();setStatus('已读取助手。切换编辑对象不会切换会话。')})
  }
  function changeCreate(patch,rerender=false){
    if(blocked())return
    createDraft={...createDraft,...patch}
    if(rerender)render();else updateIndicators()
  }
  function changeDraft(patch,rerender=false){
    if(blocked()||!chosen())return
    chosen().value=draftOf({...chosen().value,...patch});preview=null;diskComparison=null;compareRef=null
    if(rerender)render();else{updateIndicators();if('name' in patch&&filterText.trim())updateFilter()}
  }
  function setSwitch(row,enabled){
    const e=chosen();if(!e||!isMutable(row)||!base(e.value.baseMode)?.rows.some(r=>r.id===row.id&&isMutable(r)))return
    const overrides={...e.value.overrides};if(enabled)delete overrides[row.id];else overrides[row.id]=false
    changeDraft({overrides},true)
  }
  function itemLabel(id,e,s){
    const chunks=[]
    const receipt=lastReceipt||(lookupOpen&&lookupReceipt)
    if(s&&receipt?.verified?.id===id&&['exact','later'].includes(receipt.location?.kind))chunks.push('此收据对应的助手 · '+id)
    if(isDirty(e))chunks.push('未保存')
    if(!s)chunks.push('磁盘记录不在列表')
    else if(s.legacy)chunks.push('旧版 · 只读')
    else if(!s.available)chunks.push('本机不可用')
    if(e&&s&&e.detail.revision!==s.revision)chunks.push('磁盘版本已变化')
    return chunks.join(' · ')||'已保存'
  }
  function updateIndicators(){
    for(const [id,node] of refs.markers||[])node.textContent=itemLabel(id,entries.get(id),roster.find(r=>r.id===id))
    if(refs.create)refs.create.disabled=blocked()||refreshNeeded||!catalog||!validConfig(createDraft)
    if(refs.resetCreate)refs.resetCreate.disabled=blocked()||!createDirty()
    const e=chosen(),s=currentSummary(),valid=!!e&&validConfig(e.value),dirty=isDirty(e)
    if(refs.effective)paintEffective(e)
    if(refs.hidePrompt)refs.hidePrompt.disabled=blocked()||!e?.value.prompt
    if(refs.name)refs.name.textContent=e?.value.name||'未命名'
    if(refs.save)refs.save.disabled=blocked()||refreshNeeded||!s||!dirty||!valid||s.revision!==e.detail.revision
    if(refs.discard)refs.discard.disabled=blocked()||!dirty
    if(refs.restoreButtons)for(const b of refs.restoreButtons)b.disabled=blocked()||refreshNeeded||!s||dirty||s.revision!==e.detail.revision
    if(refs.previewArea)refs.previewArea.hidden=!preview
    if(refs.diskArea)refs.diskArea.hidden=!diskComparison
    if(refs.compareDisk)refs.compareDisk.disabled=blocked()||!s||!dirty
    if(refs.select)refs.select.disabled=blocked()||refreshNeeded||!s?.available||dirty|| (!!e&&s.revision!==e.detail.revision)
    if(refs.copy)refs.copy.disabled=blocked()||refreshNeeded||!s?.available||!!e&&s.revision!==e.detail.revision
    if(refs.del)refs.del.disabled=blocked()||refreshNeeded||!s||!!e&&s.revision!==e.detail.revision
    for(const [node,get,max] of refs.counters||[]){const n=bytes(get());node.textContent=n+' / '+max+' 字节';node.className='fe-counter'+(n>max?' fe-error':'')}
    if(refs.draftText)refs.draftText.value=JSON.stringify({format:'dsh-fusion-assistant',version:1,config:e?.value},null,2)
    refreshStatus()
  }
  function updateFilter(){
    const term=filterText.trim().toLocaleLowerCase()
    const visible=[]
    for(const {id,b,s,e} of refs.menuRows||[]){
      const match=!term||[id,s?.name,e?.value.name,s?.style,s?.baseMode].some(x=>typeof x==='string'&&x.toLocaleLowerCase().includes(term))
      if(b.hidden===match)b.hidden=!match
      if(match)visible.push({id,b})
    }
    const active=visible.find(x=>x.id===menuKey)||visible.find(x=>x.id===selected)||visible[0]
    for(const {id,b} of refs.menuRows||[])b.tabIndex=id===active?.id?0:-1
    const count=visible.length?'显示 '+visible.length+' / '+refs.menuRows.length+' 位助手':'没有匹配项；不会更改当前编辑对象。'
    if(refs.filterCount.textContent!==count)refs.filterCount.textContent=count
  }
  function menuKeys(ev){
    if(!['ArrowDown','ArrowUp','Home','End'].includes(ev.key)||ev.altKey||ev.ctrlKey||ev.metaKey||ev.isComposing||ev.keyCode===229)return
    const available=(refs.menuRows||[]).filter(x=>!x.b.hidden&&!x.b.disabled)
    const i=available.findIndex(x=>x.b===ev.target);if(i<0)return
    const n=available.length
    const next=ev.key==='Home'?0:ev.key==='End'?n-1:(i+(ev.key==='ArrowUp'?-1:1)+n)%n
    ev.preventDefault();ev.stopPropagation();menuKey=available[next].id;updateFilter();available[next].b.focus()
  }
  function field(label,value,onInput,{id,multiline=false,prompt=false,max,get,readonly=false}={}){
    const wrap=el('label','fe-field');wrap.append(el('span','',label))
    const input=el(multiline?'textarea':'input',prompt?'fe-prompt':'')
    if(!multiline)input.type='text'
    input.value=value;input.disabled=blocked();input.readOnly=readonly
    input.setAttribute('autocomplete','off')
    if(prompt)input.spellcheck=false
    if(id)input.dataset.fusion=id
    input.addEventListener('input',()=>{if(body.contains(input)&&!blocked()&&!readonly)onInput(input.value)})
    wrap.append(input)
    if(max&&get){const counter=el('small','fe-counter');refs.counters.push([counter,get,max]);wrap.append(counter)}
    return wrap
  }
  function selectField(label,value,options,onChange,id){
    const wrap=el('label','fe-field');wrap.append(el('span','',label))
    const select=el('select');select.dataset.fusion=id;select.disabled=blocked()||options.length===0
    if(!options.some(o=>o.id===value)){const opt=el('option','',value+'（本机不可用）');opt.value=value;opt.disabled=true;select.append(opt)}
    for(const o of options){const opt=el('option','',o.label);opt.value=o.id;select.append(opt)}
    select.value=value;select.addEventListener('change',()=>{if(body.contains(select)&&!blocked())onChange(select.value)})
    wrap.append(select);return wrap
  }
  function doCreate(){
    operate('正在创建…',async()=>{
      const d=await api('create',{config:draftOf(createDraft)})
      storeDetail(d);createDraft=newDraft();selected=d.id;preview=null;showDraft=false
      await afterWrite('已创建独立助手。')
    },{mutating:true})
  }
  function doSave(){
    const e=chosen(),id=selected
    if(!e||!validConfig(e.value)||!isDirty(e)||currentSummary()?.revision!==e.detail.revision)return
    operate('正在保存…',async()=>{
      const d=await api('update',{id,expectedRevision:e.detail.revision,changes:draftOf(e.value)})
      storeDetail(d,id);preview=null;await afterWrite('配置保存成功。')
    },{mutating:true})
  }
  function discard(){
    const id=selected
    ask('放弃本页草稿并重读？','仅放弃当前助手内存中的未保存修改，不会删除磁盘配置。先复制保留需要的文字；此操作无法撤销。',()=>{
      operate('正在重读…',async()=>{
        // Retain draft until the read succeeds, or confirmed roster says it is gone.
        const data=await api('list')
        if(!plain(data)||!Array.isArray(data.assistants)||!Array.isArray(data.issues)||!data.assistants.some(r=>r.id==='fusion'&&r.legacy===true))throw dataError('transport')
        const s=data.assistants.find(r=>r.id===id)
        if(s){const d=await api('get',{id});if(!validDetail(d,id))throw dataError('transport');roster=data.assistants;issues=data.issues;storeDetail(d,id)}
        else{roster=data.assistants;issues=data.issues;entries.delete(id);selected='fusion'}
        preview=null;showDraft=false;setStatus('已主动放弃该助手的草稿。磁盘配置未改动。')
      })
    })
  }
  function copyAssistant(){
    const e=chosen(),id=selected
    if(!e||currentSummary()?.revision!==e.detail.revision)return
    const action=()=>operate('正在复制…',async()=>{
      const d=await api('copy',{id,expectedRevision:e.detail.revision})
      storeDetail(d);selected=d.id;preview=null;showDraft=false
      await afterWrite('已复制磁盘上保存的配置；两位助手彼此独立。')
    },{mutating:true})
    if(isDirty(e))ask('复制已保存版本？','不会复制尚未保存的草稿；当前助手草稿继续保留。',action);else action()
  }
  function deleteAssistant(){
    const e=chosen(),id=selected
    if(!e||currentSummary()?.revision!==e.detail.revision)return
    ask('停用并删除「'+e.value.name+'」？','此助手将从可选列表移除，磁盘记录保留为停用状态；不会自动切换成其他助手。'+(isDirty(e)?'当前未保存草稿也将放弃，请先复制保留。':'')+' 现有会话行为取决于宿主。',()=>{
      operate('正在删除…',async()=>{
        const d=await api('delete',{id,expectedRevision:e.detail.revision})
        if(d?.id!==id||d.deleted!==true)throw dataError('transport')
        entries.delete(id);roster=roster.filter(r=>r.id!==id);selected='fusion';preview=null;showDraft=false
        await afterWrite('助手已停用。')
      },{mutating:true})
    })
  }
  function getHistory(n){
    const id=selected
    compareRef=null
    operate('正在读取历史版本…',async()=>{
      const d=await api('getRevision',{id,n})
      if(d?.n!==n||!validShape(d.config))throw dataError('transport')
      preview=d;setStatus('正在预览第 '+n+' 版；尚未修改磁盘。')
    })
  }
  function diffView(title,columns,three=false){
    const box=section(title);box.classList.add('fe-diff')
    const changed=fields.filter(k=>new Set(columns.map(([,c])=>fieldValue(c,k))).size>1)
    box.append(hint(changed.length?'仅显示有变化的字段。展开字段可逐项核对原文。':'所有配置字段都相同。'))
    for(const k of changed){
      const values=columns.map(([,c])=>fieldValue(c,k))
      const mark=!three?'':values[1]===values[0]?'仅磁盘变更':values[2]===values[0]?'仅草稿变更':values[2]===values[1]?'双方改成相同值':'双方改成不同值'
      const detail=el('details');detail.dataset.diffField=k
      detail.append(el('summary','',fieldLabels[k]+(mark?' · '+mark:'')))
      columns.forEach(([label],i)=>{detail.append(el('strong','',label),el('pre','fe-preview',values[i]||'（空）'))})
      box.append(detail)
    }
    return box
  }
  function readDiskComparison(){
    const id=selected,e=chosen();if(!isDirty(e)||!currentSummary())return
    operate('正在读取磁盘版本用于对比…',async()=>{
      const d=await api('get',{id})
      if(!validDetail(d,id))throw dataError('transport')
      const index=roster.findIndex(s=>s.id===id);if(index>=0)roster[index]=summaryFor({detail:d})
      diskComparison={id,config:draftOf(d.config),revision:d.revision}
      setStatus('已读取磁盘快照用于比较；没有换掉草稿或它所依据的 revision，也没有写入。')
    })
  }
  function historyReference(value){
    const id=selected,e=chosen(),n=Number(value);if(!preview||!e)return
    if(value==='baseline'){compareRef=null;render();return}
    if(!Number.isSafeInteger(n)||!e.detail.history.some(h=>h.n===n)||n===preview.n)return
    operate('正在读取所选历史对照版本…',async()=>{
      const d=await api('getRevision',{id,n})
      if(d?.n!==n||!validShape(d.config))throw dataError('transport')
      compareRef={id,n,config:draftOf(d.config)};setStatus('已比较两个历史快照，没有恢复、保存或发送偏好。')
    })
  }
  function restoreHistory(){
    const e=chosen(),id=selected,n=preview?.n
    if(!e||!Number.isSafeInteger(n)||isDirty(e)||currentSummary()?.revision!==e.detail.revision)return
    ask('恢复完整配置到第 '+n+' 版？','将恢复名称、描述、风格、基础模式、开关和提示词，并新建一条历史记录；不会改动其他助手。',()=>{
      operate('正在恢复…',async()=>{
        const d=await api('restore',{id,n,expectedRevision:e.detail.revision})
        storeDetail(d,id);preview=null;await afterWrite('历史已恢复。')
      },{mutating:true})
    })
  }
  function exportSaved(){
    const id=selected
    operate('正在导出已保存版本…',async()=>{
      const document=await api('export',{id})
      if(!safeImport(document))throw dataError('transport')
      const blob=new win.Blob([JSON.stringify(document,null,2)+'\n'],{type:'application/json;charset=utf-8'})
      const url=win.URL.createObjectURL(blob),a=el('a');a.href=url;a.download='fusion-assistant.json';a.className='fe-hidden'
      try{shell.append(a);a.click()}finally{a.remove();win.setTimeout(()=>win.URL.revokeObjectURL(url),1000)}
      setStatus('已请求下载保存的助手配置。文件可能包含私人提示词，请仅在本地妥善保管。未保存草稿不在导出中。')
    })
  }
  function importFile(file){
    if(!file||blocked()||refreshNeeded)return
    if(file.size>MAX_IMPORT){setStatus('导入失败：文件超过 512 KiB。',true);return}
    operate('正在验证导入文件…',async()=>{
      let document
      try{document=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}catch{throw dataError('invalidInput')}
      if(!safeImport(document)||!validConfig(draftOf(document.config))||
        !Object.keys(document.config.overrides).every(id=>base(document.config.baseMode)?.rows.some(r=>r.id===id&&isMutable(r))))throw dataError('invalidInput')
      // Pause for explicit confirmation after reading; never execute or load anything from file.
      confirmation={title:'导入为新的独立助手？',description:'名称：'+document.config.name+'；导入仅创建新助手，不覆盖任何现有助手或导入历史、权限、会话数据。提示词将作为字面偏好保存。',action:()=>{
        operate('正在导入…',async()=>{
          const d=await api('import',{document})
          storeDetail(d);selected=d.id;preview=null;showDraft=false;await afterWrite('已导入新的独立助手。')
        },{mutating:true})
      }}
      setStatus('已验证文件格式；等待确认。')
    })
  }
  function requestSelection(){
    const s=currentSummary()
    if(!s?.available||isDirty(chosen())||refreshNeeded||typeof onSelect!=='function')return
    operate('正在请求宿主选择…',async()=>{
      try{const result=await onSelect(s.id);if(result===false)throw dataError('transport')}
      catch{setStatus('未能确认宿主选择，未声称会话已切换。请从实际模式菜单选择。',true);return}
      setStatus('已请求宿主选择此助手。实际会话以宿主模式菜单为准。')
    })
  }
  function receiptPanel(r,active){
    const title=active?'本次操作收据':'按编号查询的收据',row=section(title);row.dataset.fusion='receipt';row.setAttribute('aria-label',title)
    row.append(hint((r.durabilityBlocked?'宿主拒绝可靠持久写入；没有使用降级写法。 ':'')+'操作编号：'+r.operationId))
    const result=el('div','fe-receipt-result');result.dataset.fusion='receipt-result';result.tabIndex=-1
    result.setAttribute('role','region');result.setAttribute('aria-label','收据的只读定位结果')
    result.append(hint(receiptDescription(r)))
    if(r.verified){
      result.append(hint('助手 ID：'+r.verified.id),hint('本次提交修订号（第 '+r.verified.generation+' 版）：'+r.verified.revision))
      if(r.location?.kind==='later')result.append(hint('当前修订号（第 '+r.location.generation+' 版）：'+r.location.revision))
    }
    row.append(result,hint('只读核对，不会重发或替你选择助手。若要重开后再查，请自行保留操作编号；本页不保存编号或草稿。'))
    if(r.verified&&!r.verified.deleted&&r.location?.kind!=='contradiction')row.append(button('按助手 ID 只读定位',()=>locate(r),{id:'locate-receipt'}))
    if(active&&r.checked&&r.state!=='pending')row.append(button('结束核对，保留草稿',()=>ask('结束本次核对？','不会再次发送、丢弃草稿或把未知结果记成成功。请先检查现有助手，以免重复新建。',()=>{lastReceipt=null;refreshNeeded=false;pendingFocus={id:'refresh'};setStatus('已结束核对，没有发送写入。');render()}),{id:'ack-receipt'}))
    return row
  }
  function disclosure(label,id,open,action){
    const b=button(label,action,{id});b.setAttribute('aria-expanded',String(open));return b
  }
  function pathRow(label,path,id){
    const row=el('div','fe-row'),code=el('code','fe-path',path)
    code.dataset.fusion=id+'-path'
    const copy=button('复制'+label,async()=>{
      // No fallback via a host command, clipboard read, absolute home lookup, or RPC.
      try{
        await win.navigator.clipboard.writeText(path)
        if(alive&&body.contains(copy))setStatus('已复制'+label+'。')
      }catch{
        if(!alive||!body.contains(copy))return
        const range=doc.createRange();range.selectNodeContents(code)
        const sel=win.getSelection();sel?.removeAllRanges();sel?.addRange(range)
        setStatus('未能自动复制。请手动复制所示路径。',true)
      }
    },{id:'copy-'+id})
    row.append(code,copy);return row
  }
  function paintEffective(e){
    if(!e||!refs.effective)return
    const c=e.value,parts=fusionDraftSections(c,style(c.style)?.text)
    const box=refs.effective
    box.replaceChildren(hint((isDirty(e)?'未保存草稿':'编辑时读取的已保存版本')+' · '+PROMPT_MODE[c.promptMode]+' · '+(style(c.style)?.label||c.style)))
    if(!parts){box.append(hint('无法预览：请检查风格是否可用、文字是否有效、替换内容是否为空。'));return}
    parts.forEach((part,i)=>{
      box.append(hint(i===1?'第二段：个人追加（字面文字）':c.promptMode==='complete'?'完整系统正文（字面文字）':c.promptMode==='replace'?'第一段：个人替换（字面文字）':'第一段：包内风格原文'),
        el('pre','fe-preview',part))
    })
    box.append(hint(c.promptMode==='complete'?PROMPT_HELP.complete:'只列出本插件提供的偏好片段。包内模板占位符保留原样；不含宿主、项目、工具、权限、运行时上下文或模型最终收到的完整系统提示词。'))
  }
  function promptGuide(){
    const box=section('提示词管理'),e=chosen()
    box.append(hint('查找原融合模式的个人文件、包内预设全文，以及当前独立助手的偏好。'),
      disclosure(guideOpen?'收起提示词管理':'查看提示词位置与内容','prompt-guide',guideOpen,()=>{
        guideOpen=!guideOpen;if(!guideOpen){presetView=null;presetOpen=false;effectiveOpen=false}render()
      }))
    if(!guideOpen)return box
    const windows=catalog?.hostPathStyle==='windows',posix=catalog?.hostPathStyle==='posix',sep=windows?'\\':'/'
    const dir=windows?'%USERPROFILE%\\.dsh-fusion-mode':'$HOME/.dsh-fusion-mode'
    box.append(el('h4','','原融合模式 · 外置 persona.md'))
    if(windows||posix){
      box.append(pathRow('个人文件路径',dir+sep+'persona.md','legacy'),pathRow('所在目录路径',dir,'directory'),
        hint(windows?'在运行 DSH 的电脑上打开文件资源管理器，把目录路径粘到地址栏。若不存在，从 %USERPROFILE% 新建 .dsh-fusion-mode 文件夹。':'在运行 DSH 的宿主账号主目录中进入（或新建）隐藏文件夹 .dsh-fusion-mode。'))
    }else box.append(hint('未能确认宿主平台。请在运行 DSH 的账号主目录下查找 .dsh-fusion-mode/persona.md。'))
    box.append(pathRow('原模式包内相对路径','persona.zh.txt','legacy-package'),
      hint('无外置文件时，插件从当前宿主的 Standard 生成原融合模式，把包内 persona.zh.txt 作为前缀。这里的融合预设显示的是同一份正文。'),
      hint('没有文件就使用包内默认。要自定义，请新建 UTF-8 纯文本 persona.md（不是 persona.md.txt，最多 64 KiB）。无标记默认追加；或在首行写 <!-- fusion-mode: append --> 或 <!-- fusion-mode: replace -->，从下一行写正文。首行 <!-- fusion-mode: default --> 可恢复包内默认。'),
      hint('彻底退出并重启宿主，再开新会话。这里只给位置，不探测文件是否存在、不读取或显示私人文件，不会打开本机目录。远程访问时指宿主账号，不是浏览器账号。'),
      el('h4','','包内风格 · 只读源码'))
    const publicStyles=(catalog?.styles||[]).filter(s=>['fusion','codex','claude-code','custom'].includes(s.id)&&typeof s.text==='string')
    if(!publicStyles.length)box.append(hint('此宿主未返回可核实的包内全文。可查已安装插件中的 persona.zh.txt 和 backend/styles.mjs。'))
    else{
      const target=presetView||e?.value.style||'fusion',preset=publicStyles.find(s=>s.id===target)
      box.append(hint('以下是插件安装包内的相对路径，不在个人主目录。融合全文来自 persona.zh.txt；其余三种来自 backend/styles.mjs。无需编辑或重新打包。'),
        selectField('浏览包内风格',target,publicStyles,v=>{presetView=v;render()},'view-preset'),
        pathRow('包内相对路径',target==='fusion'?'persona.zh.txt':'backend/styles.mjs','package'),
        disclosure(presetOpen?'收起预设全文':'查看所选预设全文','show-preset',presetOpen,()=>{presetOpen=!presetOpen;render()}))
      if(presetOpen&&preset){const pre=el('pre','fe-preview',preset.text);pre.dataset.fusion='preset-full';box.append(pre)}
    }
    box.append(el('h4','','独立助手 · 每个 ID 一份'))
    if((windows||posix)&&e&&/^fusion-a-[a-f0-9]{32}$/.test(selected)){
      box.append(pathRow('助手记录路径',dir+sep+'assistants-v2'+sep+selected+'.json','record'))
    }
    box.append(hint('从助手列表选中要编辑的助手。记录按 ID 而非名称区分，创建时生成，不要手改 JSON。独立助手不继承 persona.md。编辑后点「保存配置」，在新会话中选该助手；菜单未更新时刷新页面，必要时重启宿主。'))
    if(e){
      box.append(disclosure(effectiveOpen?'收起当前助手预览':'预览当前助手的插件偏好','effective-toggle',effectiveOpen,()=>{effectiveOpen=!effectiveOpen;render()}))
      if(effectiveOpen){
        refs.effective=el('div');refs.effective.dataset.fusion='effective';refs.effective.setAttribute('role','region');refs.effective.setAttribute('aria-label','当前助手的插件偏好预览')
        box.append(refs.effective)
      }
    }
    return box
  }
  function render(){
    if(!alive)return
    if(previousTarget!==selected){previousTarget=selected;effectiveOpen=false;editPrivate=false;presetView=null;presetOpen=false}
    const previous=bookmark(),focusBefore=doc.activeElement,hadEditorFocus=body.contains(focusBefore)
    if(previous&&!confirmation&&!['cancel-confirm','confirm'].includes(previous.id))pendingFocus=previous
    refs={markers:new Map(),counters:[],restoreButtons:[],menuRows:[]}
    body.replaceChildren()
    if(!intro.firstChild){
      intro.append(el('h2','','融合助手'),hint('在这里编辑助手；要使用它，请在 DSH 新会话的模式菜单中选择。'))
      const note=el('details','fe-help');note.append(el('summary','','草稿保存与权限说明'),hint('这里只管理本插件的配置，不改变宿主的权限、审批、沙箱或项目指令。'+(removeLeaveGuard?'正常切换设置栏目或关闭时会先询问。':'主页面切换时，本次打开的客户端仅在内存保留草稿；可返回页面继续。')+'强制卸载、刷新或崩溃后不能恢复草稿。'))
      intro.append(note)
    }
    refs.status=status
    body.setAttribute('aria-busy',String(busy))
    const toolbar=el('div','fe-row fe-toolbar');toolbar.append(button('刷新列表',refresh,{id:'refresh'}))
    if(refreshNeeded)toolbar.append(hint('先重读以确认已保存状态，再进行新的写入。','fe-warn'))
    body.append(toolbar)

    if(lastReceipt)body.append(receiptPanel(lastReceipt,true))
    else{
      const toggle=button(lookupOpen?'收起收据查询':'查询操作收据',()=>{
        lookupOpen=!lookupOpen;lookupReceipt=null;lookupText='';render()
        focusKey({id:lookupOpen?'receipt-input':'open-receipt-lookup'})
      },{id:'open-receipt-lookup'})
      toggle.setAttribute('aria-expanded',String(lookupOpen));toolbar.append(toggle)
      if(lookupOpen){
        const box=section('查询已有收据'),submit=button('按编号只读核对',lookup,{id:'lookup-receipt',disabled:!validOperationNumber(lookupText.trim())})
        const wrap=field('操作编号',lookupText,v=>{
          lookupText=v;submit.disabled=!validOperationNumber(v.trim())
          if(lookupReceipt&&v.trim()!==lookupReceipt.operationId){lookupReceipt=null;render()}
        },{id:'receipt-input'})
        const input=wrap.querySelector('input');input.maxLength=64;input.spellcheck=false
        input.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.isComposing&&ev.keyCode!==229&&!submit.disabled){ev.preventDefault();lookup()}})
        box.append(wrap,submit,hint('输入之前保留的完整操作编号。只查询这一笔的服务器记录；过期或未找到不等于没有写入。'))
        body.append(box)
        if(lookupReceipt)body.append(receiptPanel(lookupReceipt,false))
      }
    }
    if(confirmation){
      const box=el('section','fe-confirm');box.tabIndex=-1;refs.confirm=box
      box.setAttribute('role','alertdialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label',confirmation.title)
      box.append(el('h3','',confirmation.title),hint(confirmation.description))
      const row=el('div','fe-row')
      refs.cancel=button(confirmation.cancel||'取消',cancelConfirm,{id:'cancel-confirm',primary:!!confirmation.stayFirst,allowConfirm:true})
      const accept=button(confirmation.accept||'确认',()=>{const action=confirmation?.action
        confirmation=null;pendingFocus=returnFocus||{id:'assistant-'+selected};returnFocus=null;render();action?.()
      },{id:'confirm',primary:!confirmation.stayFirst,allowConfirm:true})
      row.append(refs.cancel,accept)
      box.addEventListener('keydown',ev=>{
        if(ev.isComposing||ev.keyCode===229||ev.ctrlKey||ev.altKey||ev.metaKey)return
        if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();cancelConfirm()}
        if(ev.key==='Tab'){ev.preventDefault();ev.stopPropagation();(doc.activeElement===refs.cancel?accept:refs.cancel).focus()}
      })
      box.append(row);body.append(box)
    }
    if(issues.length){const e=el('section','fe-section');e.append(hint('发现 '+issues.length+' 条异常记录，均保留原文件，不会被自动覆写。','fe-warn'))
      for(const i of issues)e.append(hint(String(i.id)+'：'+(ERROR[i.code]||'无法读取'),'fe-small'));body.append(e)}
    const grid=el('div','fe-grid'),list=section('助手列表'),items=el('div','fe-list')
    refs.filter=field('筛选助手',filterText,v=>{filterText=v;updateFilter()},{id:'assistant-filter'})
    refs.filter.querySelector('input').placeholder='名称、ID、风格或基础模式'
    refs.filterCount=el('p','fe-small');refs.filterCount.setAttribute('role','status');refs.filterCount.dataset.fusion='filter-count'
    items.setAttribute('role','group');items.setAttribute('aria-label','可编辑助手');items.addEventListener('keydown',menuKeys)
    const combined=roster.map(s=>({id:s.id,s,e:entries.get(s.id)}))
    for(const [id,e] of entries)if(isDirty(e)&&!roster.some(s=>s.id===id))combined.push({id,e,s:null})
    for(const {id,e,s} of combined){
      const b=button(s?.name||e.value.name,()=>choose(id),{id:'assistant-'+id})
      refs.menuRows.push({id,b,e,s})
      b.addEventListener('focus',()=>{menuKey=id;updateFilter()})
      b.className='fe-assistant';b.setAttribute('aria-pressed',String(id===selected))
      const mark=el('span','fe-label');refs.markers.set(id,mark);b.append(mark);items.append(b)
    }
    if(!combined.length)items.append(hint('尚未读取。请重读列表。'))
    list.append(refs.filter,refs.filterCount,items)
    const keys=el('details','fe-help');keys.append(el('summary','','键盘操作'),hint('方向键、Home 和 End 移动焦点，Enter 或空格选择。筛选和切换不放弃草稿，也不切换会话。'));list.append(keys)
    const edit=section('当前助手'),s=currentSummary(),e=chosen()
    if(s?.legacy){
      edit.append(el('h4','fe-name',s.name),el('span','fe-chip','只读预设'),hint('原 Fusion 模式（ID fusion）只读，继续使用现有原生预设及原有个人偏好文件。请创建一个新的 Fusion 风格助手进行自定义。'))
      if(typeof onSelect==='function'){refs.select=button('请求宿主选择此助手',requestSelection,{id:'select'});edit.append(refs.select)}
      else edit.append(hint('使用时从实际 DSH 模式菜单选择原 Fusion。'))
      edit.append(button('新建独立助手…',()=>body.querySelector('[data-fusion="create-name"]')?.focus(),{id:'go-create',primary:true}))
    }else if(e){
      const c=e.value
      refs.name=el('h4','fe-name',c.name);refs.draftFlag=el('span','fe-chip');edit.append(refs.name,refs.draftFlag,hint('ID：'+selected,'fe-small'))
      if(!s)edit.append(hint('该记录不在当前列表。草稿保留；可查看草稿 JSON，或主动放弃。无法写回缺失记录。','fe-warn'))
      else if(s.revision!==e.detail.revision)edit.append(hint('磁盘 revision 已变化。草稿仍基于旧版本，禁止覆写。可读取三方差异；需要放弃时请先自行保留想要的改动。','fe-warn'))
      if(s&&!s.available)edit.append(hint('当前宿主不可用：'+(ERROR[s.unavailableReason]||'配置不兼容')+' 请调整到可用的基础模式及开关后保存，不能选择此助手。','fe-warn'))
      edit.append(field('名称',c.name,v=>changeDraft({name:v}),{id:'name',max:160,get:()=>e.value.name}),
       field('描述',c.description,v=>changeDraft({description:v}),{id:'description',multiline:true,max:4096,get:()=>e.value.description}),
       selectField('风格预设',c.style,catalog?.styles||[],v=>changeDraft({style:v},true),'style'),
       hint((style(c.style)?.description||'本机无法读取风格说明')+'。风格为原创工作偏好，不是相应产品的官方或私密系统提示。'),
       selectField('提示词模式',c.promptMode,(catalog?.promptModes||[]).filter(id=>own(PROMPT_MODE,id)).map(id=>({id,label:PROMPT_MODE[id]})),v=>changeDraft({promptMode:v},true),'prompt-mode'),
       hint(PROMPT_HELP[c.promptMode]||'不可用。'))
      // Previously saved text and history snippets must not appear just by switching assistants.
      if(!c.prompt||editPrivate){
        edit.append(field(c.promptMode==='complete'?'完整系统提示词（必填，勿填写凭据或机密）':'个人偏好提示词（勿填写凭据或机密）',c.prompt,v=>{editPrivate=true;changeDraft({prompt:v})},{id:'prompt',multiline:true,prompt:true,max:65536,get:()=>e.value.prompt}))
        refs.hidePrompt=button('隐藏偏好文字',()=>{editPrivate=false;effectiveOpen=false;render();focusKey({id:'edit-prompt'})},{id:'hide-prompt'});edit.append(refs.hidePrompt)
      }else edit.append(button('显示并编辑个人偏好',()=>{editPrivate=true;render();focusKey({id:'prompt'})},{id:'edit-prompt'}))
      edit.append(selectField('基础模式',c.baseMode,catalog?.baseModes||[],v=>{if(v!==c.baseMode)changeDraft({baseMode:v,overrides:{}},true)},'base'),
       hint('切换基础模式时重置开关覆盖项，必须保存后才写入。'),
       el('h3','','基础模式插件'))
      const rows=base(c.baseMode)?.rows
      if(!rows)edit.append(hint('当前基础模式不可用。请选择宿主实际提供的模式。','fe-warn'))
      else {
        for(const row of rows){
          const label=el('label','fe-plugin'),input=el('input');input.type='checkbox';input.checked=row.defaultEnabled&&c.overrides[row.id]!==false
          input.disabled=blocked()||!isMutable(row);input.dataset.fusion='row-'+row.id
          input.addEventListener('change',()=>{if(body.contains(input)&&!blocked()&&!input.disabled)setSwitch(row,input.checked)})
          const desc=el('span','',row.label);desc.append(el('small','',row.id+' · '+(isMutable(row)?'可关闭，重新勾选恢复出厂启用':row.defaultEnabled?'宿主保护 / 不可调整':'宿主关闭 / 不可启用')))
          label.append(input,desc);edit.append(label)
        }
        const invalid=Object.keys(c.overrides).filter(id=>!rows.some(r=>r.id===id&&isMutable(r)))
        if(invalid.length){edit.append(hint('有 '+invalid.length+' 项旧开关不适用于当前宿主。仅可主动清除这些覆盖，不可启用受保护插件。','fe-warn'),
          button('清除不可用的覆盖项',()=>changeDraft({overrides:Object.fromEntries(Object.entries(c.overrides).filter(([id])=>!invalid.includes(id)))},true),{id:'clear-invalid'}))}
      }
      const actions=el('div','fe-row')
      refs.save=button('保存配置',doSave,{id:'save',primary:true})
      refs.discard=button('放弃草稿并重读',discard,{id:'discard'})
      actions.append(refs.save,refs.discard,button(showDraft?'收起草稿 JSON':'查看草稿 JSON',()=>{showDraft=!showDraft;render()},{id:'show-draft'}))
      refs.compareDisk=button('比较原始、草稿与磁盘',readDiskComparison,{id:'compare-disk'});actions.append(refs.compareDisk)
      edit.append(actions)
      if(diskComparison?.id===selected){refs.diskArea=diffView('三方差异 · 只读快照',[['编辑时的原始版本',e.saved],['当前草稿',e.value],['本次读取的磁盘版本',diskComparison.config]],true)
        refs.diskArea.dataset.fusion='disk-diff';refs.diskArea.append(hint('磁盘之后仍可能变化。这里不会合并或保存。'),button('关闭差异',()=>{diskComparison=null;render()},{id:'close-diff'}));edit.append(refs.diskArea)}
      if(showDraft){edit.append(hint('以下是当前内存草稿，可选中复制到本地安全文件保留；不会保存或发送。'))
        const wrap=el('label','fe-field');wrap.append(el('span','','草稿 JSON（含个人偏好）'))
        refs.draftText=el('textarea','fe-prompt');refs.draftText.readOnly=true;refs.draftText.dataset.fusion='draft-json';wrap.append(refs.draftText);edit.append(wrap)}
      if(s){
        const ops=el('div','fe-row');refs.copy=button('复制独立助手',copyAssistant,{id:'copy'});refs.del=button('删除/停用',deleteAssistant,{id:'delete'})
        ops.append(refs.copy,button('导出已保存 JSON',exportSaved,{id:'export'}),refs.del)
        if(typeof onSelect==='function'){refs.select=button('请求宿主选择此助手',requestSelection,{id:'select'});ops.append(refs.select)}
        edit.append(ops)
        if(typeof onSelect!=='function')edit.append(hint('当前页面没有原生会话选择能力；新会话请从实际 DSH 模式菜单选择。'))
        edit.append(el('h3','','保存历史'),hint('最多保留 '+(catalog?.historyLimit||30)+' 条；点击查看完整配置，然后明确确认恢复。'))
        const hist=el('div','fe-history')
        for(const h of e.detail.history){
          const t='第 '+h.n+' 版 · '+h.by+' · '+h.at+' · '+h.bytes+' 字节'
          hist.append(button(t,()=>getHistory(h.n),{id:'history-'+h.n}))
        }
        if(!e.detail.history.length)hist.append(hint('没有历史记录。'))
        edit.append(hist)
        if(preview){
          refs.previewArea=el('section','fe-section')
          refs.previewArea.append(el('h3','','历史预览 · 第 '+preview.n+' 版'),hint('预览完整配置，不会自动写入；未保存草稿需先保存或主动放弃。'),el('pre','fe-preview',JSON.stringify(preview.config,null,2)))
          const ref=compareRef?.id===selected?compareRef:null
          refs.previewArea.append(selectField('历史对比基准',ref?String(ref.n):'baseline',[
            {id:'baseline',label:'编辑时读取的已保存版本'},...e.detail.history.filter(h=>h.n!==preview.n).map(h=>({id:String(h.n),label:'第 '+h.n+' 版'}))
          ],historyReference,'history-reference'))
          const pair=diffView('配置差异 · 不执行恢复',[[ref?'对照 · 第 '+ref.n+' 版':'对照 · 编辑时的已保存版本',ref?.config||e.saved],['预览 · 第 '+preview.n+' 版',preview.config]])
          pair.dataset.fusion='history-diff';refs.previewArea.append(pair)
          const b=button('恢复此完整版本…',restoreHistory,{id:'restore',primary:true});refs.restoreButtons.push(b)
          refs.previewArea.append(b,button('关闭预览',()=>{preview=null;render()},{id:'close-preview'}));edit.append(refs.previewArea)
        }
      }
    }else if(!s&&selected!=='fusion')edit.append(hint('原编辑对象不在列表（ID：'+selected+'）。不会替你选择其他助手。','fe-warn'))
    else edit.append(hint('未读取此助手。可重读列表与宿主目录。'))
    grid.append(list,edit);body.append(grid,promptGuide())
    const create=section('新建或导入独立助手')
    create.append(hint('新助手拥有独立身份和保存历史，不改动旧 Fusion 或其他助手。'),
      field('新助手名称',createDraft.name,v=>changeCreate({name:v}),{id:'create-name',max:160,get:()=>createDraft.name}),
      selectField('初始风格',createDraft.style,catalog?.styles||[],v=>changeCreate({style:v},true),'create-style'),
      selectField('初始基础模式',createDraft.baseMode,catalog?.baseModes||[],v=>changeCreate({baseMode:v,overrides:{}},true),'create-base'))
    const creation=el('div','fe-row')
    refs.create=button('创建助手',doCreate,{id:'create',primary:true})
    refs.resetCreate=button('清空新建输入',()=>ask('清空新建输入？','仅放弃尚未提交的新建输入。',()=>{createDraft=newDraft();setStatus('已清空新建输入。');render()}),{id:'reset-create'})
    const file=el('input');file.type='file';file.accept='.json,application/json';file.className='fe-hidden';file.dataset.fusion='import-file';file.disabled=blocked()||refreshNeeded||!catalog
    file.addEventListener('change',()=>{const picked=file.files?.[0];file.value='';if(picked)importFile(picked)})
    creation.append(refs.create,refs.resetCreate,button('导入 JSON…',()=>file.click(),{id:'import',disabled:refreshNeeded||!catalog}),file);create.append(creation,hint('导入仅支持本插件导出的配置 JSON（最大 512 KiB），会新建助手，不覆盖现有助手。导出只含已保存的偏好；请勿分享含私人文字的文件。'))
    body.append(create)
    updateIndicators();updateFilter()
    if(confirmation&&!busy){refs.cancel?.focus({preventScroll:false})}
    else if(!busy&&pendingFocus&&(hadEditorFocus||focusBefore===doc.body||focusBefore===doc.documentElement)){
      if(!focusKey(pendingFocus))focusKey({id:lastReceipt?'refresh':'assistant-'+selected})||focusKey({id:'assistant-filter'})
      pendingFocus=null
    }else if(!busy)pendingFocus=null
  }
  render()
  const ready=refresh()
  return {
    ready,
    hasUnsavedChanges,
    canLeave,
    rebindSurface(){removeLeaveGuard?.();removeLeaveGuard=bind()},
    destroy({force=false}={}){
      if(!alive)return true
      if(!force&&!canLeave()){setStatus('请先完成操作、重读，或保存／主动放弃所有草稿（包括新建输入）后再离页。',true);return false}
      alive=false;removeLeaveGuard?.();diskComparison=null;compareRef=null;lastReceipt=lookupReceipt=null;lookupText='';createDraft=newDraft();win?.removeEventListener('beforeunload',beforeUnload);entries.clear();shell.remove();return true
    }
  }
}
