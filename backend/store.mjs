// Fusion 2.0 assistant state; original implementation adapting the bounded-history,
// unique assistant id, stale-save guard and atomic-write patterns from BOWLUNA/dsh-custom-mode
// v2.3.2 (MIT, d0b4a128daa3d87bcddb70533daca275793f2b01). See NOTICE.md.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { TextDecoder } from 'node:util'
import { renameWithRetry } from './atomic.mjs'
import { STYLE_PRESETS, promptSections } from './styles.mjs'

const SCHEMA = 1
const HISTORY_MAX = 30
const MAX_TEXT = 65536
const MAX_RECORD = 15 * 1024 * 1024
const MAX_ASSISTANTS = 256
const ID = /^fusion-a-[a-f0-9]{32}$/
const ROW_ID = /^[a-z][a-z0-9-]{0,63}$/
const BASE_ID = /^[a-z][a-z0-9-]{0,31}$/
const DIGEST = /^[a-f0-9]{64}$/
const MODES = new Set(['default','append','replace','complete'])
// Defense in depth: only independent optional, default-enabled tools are candidates.
// The verified host catalog must opt in as well. No loader, permission, context,
// project-instruction, persona, plan-mode, sandbox or plugin-manager switch is allowed.
const OPTIONAL = new Set(['tool-web','tool-document','tool-todo','tool-schedule','present'])
const FIELDS = ['name','description','style','baseMode','promptMode','prompt','overrides']
const LEGACY = { id:'fusion', name:'融合模式', description:'1.3 外置 persona.md 兼容模式', legacy:true, style:'fusion', baseMode:'fusion', promptMode:'default', available:true }
const own = (o,k) => Object.hasOwn(o,k)
const obj = o => o !== null && typeof o === 'object' && !Array.isArray(o) && [Object.prototype,null].includes(Object.getPrototypeOf(o))
const fail = (code,msg) => {throw new FusionError(code,msg)}
const digest = b => createHash('sha256').update(b).digest('hex')
const same = (a,b) => a.dev === b.dev && a.ino === b.ino
const canonical = p => process.platform === 'win32' ? p.toLowerCase() : p
const samePath = (a,b) => canonical(path.normalize(a)) === canonical(path.normalize(b))
const isMissing = e => e?.code === 'ENOENT'
const filePlain = st => st.isFile() && !st.isSymbolicLink() && st.nlink === 1
const dirPlain = st => st.isDirectory() && !st.isSymbolicLink()
const copy = x => structuredClone(x)
const json = x => JSON.stringify(x)
const now = () => new Date().toISOString()

export class FusionError extends Error {
  constructor(code,message) { super(message); this.name='FusionError'; this.code=code }
}
function keys(o, allowed) {
  if (!obj(o) || Object.keys(o).some(k => !allowed.includes(k))) fail('invalidInput','Unknown or invalid input field.')
}
function str(s,max,field,allowEmpty=true) {
  if (typeof s !== 'string' || Buffer.byteLength(s,'utf8') > max ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s) ||
      (typeof s.isWellFormed === 'function' && !s.isWellFormed()) ||
      (!allowEmpty && !s.trim())) fail('invalidInput','Invalid '+field+'.')
  return s
}
function identifier(id) {
  if (typeof id !== 'string' || !ID.test(id)) fail('invalidId','Unknown or invalid assistant ID.')
  return id
}
function styleId(s) {if (typeof s !== 'string' || !own(STYLE_PRESETS,s)) fail('invalidInput','Unknown style.'); return s}
function baseId(s) {if (typeof s !== 'string' || !BASE_ID.test(s)) fail('invalidInput','Invalid base mode.'); return s}
function normalizedConfig(input) {
  keys(input,FIELDS)
  if (FIELDS.some(k=>!own(input,k))) fail('invalidInput','Incomplete assistant configuration.')
  const name=str(input.name,160,'name',false).trim()
  if (/[\r\n\t]/.test(name)) fail('invalidInput','Invalid name.')
  const description=str(input.description,4096,'description')
  const prompt=str(input.prompt,MAX_TEXT,'prompt')
  if (!MODES.has(input.promptMode)) fail('invalidInput','Unknown prompt mode.')
  if (['replace','complete'].includes(input.promptMode) && !prompt.trim()) fail('invalidInput','Replacement prompt must not be blank.')
  if (!obj(input.overrides) || Object.keys(input.overrides).length>OPTIONAL.size) fail('invalidInput','Invalid plugin switches.')
  const overrides=Object.create(null)
  for (const [id,val] of Object.entries(input.overrides).sort(([a],[b])=>a.localeCompare(b,'en'))) {
    if (!ROW_ID.test(id) || !OPTIONAL.has(id) || typeof val!=='boolean') fail('protectedPlugin','Cannot change this plugin.')
    if (!val) overrides[id]=false
  }
  return {name,description,style:styleId(input.style),baseMode:baseId(input.baseMode),promptMode:input.promptMode,prompt,overrides}
}
function newConfig(input) {
  keys(input,FIELDS)
  return normalizedConfig({name:'新助手',description:'',style:'fusion',baseMode:'fusion',promptMode:'default',prompt:'',overrides:{},...input})
}
function validateCatalog(input) {
  if (!Array.isArray(input) || input.length<1 || input.length>32) fail('invalidCatalog','Missing verified host catalog.')
  const bases=[]
  for (const b of input) {
    keys(b,['id','label','rows'])
    const id=baseId(b.id)
    if (bases.some(x=>x.id===id) || !Array.isArray(b.rows) || b.rows.length>512) fail('invalidCatalog','Invalid host catalog.')
    const rows=[]
    for (const r of b.rows) {
      keys(r,['id','label','defaultEnabled','mutable'])
      if (typeof r.id!=='string' || !ROW_ID.test(r.id) || rows.some(x=>x.id===r.id) ||
          typeof r.defaultEnabled!=='boolean' || typeof r.mutable!=='boolean') fail('invalidCatalog','Invalid host plugin row.')
      rows.push({id:r.id,label:str(r.label,256,'row label',false),defaultEnabled:r.defaultEnabled,
        mutable:r.mutable && r.defaultEnabled && OPTIONAL.has(r.id)})
    }
    bases.push({id,label:str(b.label,256,'base label',false),rows})
  }
  if (!bases.some(x=>x.id==='fusion')) fail('invalidCatalog','Missing Fusion base.')
  return bases
}
function checkCompatible(config,bases,provided=config.overrides) {
  const base=bases.find(b=>b.id===config.baseMode)
  if (!base) fail('unsupportedBase','This base is unavailable on the verified host.')
  // Validate even an explicit true: it means remove a safe override, never enable a disabled row.
  for (const id of Object.keys(provided)) {
    if (!base.rows.some(r=>r.id===id && r.mutable)) fail('protectedPlugin','Plugin cannot be changed for this base.')
  }
  return config
}
function safeDirectory(p,create=false) {
  let s
  try {s=fs.lstatSync(p)} catch(e) {
    if (!create || !isMissing(e)) throw e
    safeDirectory(path.dirname(p),false)
    try {fs.mkdirSync(p,{mode:0o700})} catch(e2) {if(e2.code!=='EEXIST')throw e2}
    s=fs.lstatSync(p)
  }
  if (!dirPlain(s) || !samePath(fs.realpathSync.native(p),p)) fail('unsafePath','Unsafe Fusion data directory.')
  return s
}
// A trusted host may provide a canonical test/profile home. This is not a client/API field.
export function dataRootForHome(home=os.homedir()) {
  if (typeof home!=='string' || !path.isAbsolute(home)) fail('unsafePath','Invalid home.')
  return path.join(fs.realpathSync.native(home),'.dsh-fusion-mode','assistants-v2')
}
function ensureRoot(root,create) {
  // Only the two fixed path components below the canonical home may be created.
  const parent=path.dirname(root), home=path.dirname(parent)
  if (path.basename(root)!=='assistants-v2' || path.basename(parent)!=='.dsh-fusion-mode') fail('unsafePath','Invalid Fusion root.')
  safeDirectory(home)
  try {safeDirectory(parent,create); return safeDirectory(root,create)}
  catch(e){if(!create && isMissing(e))return null;throw e}
}
function safeRead(file,links=1) {
  const plain=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===links
  const before=fs.lstatSync(file)
  if (!plain(before) || before.size>MAX_RECORD || !samePath(fs.realpathSync.native(file),file)) fail('unsafePath','Unsafe Fusion data record.')
  let fd
  try {
    fd=fs.openSync(file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW||0) | (fs.constants.O_NONBLOCK||0))
    const opened=fs.fstatSync(fd)
    if(!plain(opened)||!same(before,opened)||opened.size!==before.size) fail('conflict','File changed during read.')
    const bytes=Buffer.alloc(opened.size+1); let n=0
    while(n<bytes.length){const got=fs.readSync(fd,bytes,n,bytes.length-n,null); if(!got)break;n+=got}
    const after=fs.fstatSync(fd), named=fs.lstatSync(file)
    if (n!==opened.size || !plain(after)||!plain(named)||!same(opened,named)||
        opened.mtimeMs!==after.mtimeMs || opened.ctimeMs!==after.ctimeMs || opened.size!==after.size ||
        named.mtimeMs!==after.mtimeMs || named.ctimeMs!==after.ctimeMs || !samePath(fs.realpathSync.native(file),file))
      fail('conflict','File changed during read.')
    return bytes.subarray(0,n)
  } finally {if(fd!==undefined)fs.closeSync(fd)}
}
function validTime(s) {return typeof s==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) && Number.isFinite(Date.parse(s))}
function parseRecord(bytes,id,revision=digest(bytes)) {
  try {
    const x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    keys(x,['schema','id','deleted','createdAt','updatedAt','generation','config','history'])
    if(x.schema!==SCHEMA || x.id!==id || typeof x.deleted!=='boolean'|| !validTime(x.createdAt)||!validTime(x.updatedAt)||
       !Number.isSafeInteger(x.generation)||x.generation<1||!Array.isArray(x.history)||!x.history.length||x.history.length>HISTORY_MAX)
      throw new Error('schema')
    x.config=normalizedConfig(x.config)
    let prev=0
    x.history=x.history.map(h=>{
      keys(h,['n','at','by','config'])
      if(!Number.isSafeInteger(h.n)||h.n<=prev||h.n>x.generation||!validTime(h.at)||
         !['create','copy','update','import','restore','delete'].includes(h.by))throw new Error('history')
      prev=h.n
      return {...h,config:normalizedConfig(h.config)}
    })
    if(prev!==x.generation||json(x.config)!==json(x.history.at(-1).config))throw new Error('generation')
    return {record:x,revision}
  } catch(e) {fail('invalidRecord','Invalid Fusion assistant record; preserved without overwrite.')}
}
function stateBytes(record) {
  const bytes=Buffer.from(json(record)+'\n','utf8')
  if(bytes.length>MAX_RECORD)fail('tooLarge','Assistant data exceeds local storage limit.')
  return bytes
}
function commit(root,file,record,prior,prepare) {
  const before=ensureRoot(root,false)
  if(!before)fail('conflict','Data directory changed.')
  const bytes=stateBytes(record)
  const stage='.fusion-tmp-'+randomUUID(),temporary=path.join(root,stage)
  const revision=digest(bytes);prepare(record,revision,prior,stage)
  let fd
  try{
    fd=fs.openSync(temporary,'wx',0o600)
    fs.writeFileSync(fd,bytes); durableSync(fd); fs.closeSync(fd); fd=undefined
    const after=ensureRoot(root,false)
    if(!after||!same(before,after))fail('conflict','Data directory changed.')
    // Check the revision again immediately before the atomic replacement.
    if(prior===null) {
      // hard-link a new record atomically without ever overwriting an existing ID.
      // It becomes single-linked again when the staging name is removed.
      try {fs.linkSync(temporary,file)} catch(e) {if(e.code==='EEXIST')fail('conflict','Assistant already exists.');throw e}
      fs.unlinkSync(temporary)
    } else {
      let current; try {current=safeRead(file)}catch(e){if(isMissing(e))fail('conflict','Assistant was removed.');throw e}
      if(digest(current)!==prior)fail('conflict','Assistant was changed; refresh and retry.')
      renameWithRetry(temporary,file)
    }
  } finally {
    if(fd!==undefined)try{fs.closeSync(fd)}catch{}
    try{fs.unlinkSync(temporary)}catch{}
  }
  return revision
}
// All entries below are cooperative same-user local filesystem coordination, not an OS security boundary.
// The two-phase bakery prevents two survivors from removing a successor's lock (the stale-lock ABA race).
// PID 0 is only a liveness probe for a PID found in our private ticket directory. Unknown/reused PID => busy.
const TICKET=/^p([1-9]\d{0,9})-([a-f0-9]{32})\.(choosing|t([1-9]\d{0,15})|lease)$/
const pauseWord=new Int32Array(new SharedArrayBuffer(4))
function deadPid(pid){if(pid===process.pid)return false;try{process.kill(pid,0);return false}catch(e){return e?.code==='ESRCH'}}
function durableSync(fd){try{fs.fsyncSync(fd)}catch(e){if(e?.code==='ERR_ACCESS_DENIED')fail('durabilityUnavailable','This runtime denies required durable storage. No weaker write mode is used.');throw e}}
function withLock(root,work){
  const dir=ensureRoot(root,true), gate=path.join(root,'coord-v1'), guard=path.join(root,'.fusion-write.lock')
  const gateStat=safeDirectory(gate,true)
  const check=()=>{if(!same(dir,ensureRoot(root,false))||!same(gateStat,safeDirectory(gate)))fail('unsafePath','Fusion coordination directory changed.')}
  const owner='p'+process.pid+'-'+randomUUID().replaceAll('-',''), choosing=path.join(gate,owner+'.choosing'), lease=path.join(gate,owner+'.lease')
  let mine=choosing,myTicket=null,leaseStat,claimed=false,ownsTicket=false
  const waitUntil=Date.now()+650
  const busy=()=>fail('busy','Another writer is active or its ownership cannot be verified. Refresh before retrying.')
  const wait=()=>{if(Date.now()>=waitUntil)busy();Atomics.wait(pauseWord,0,0,8)}
  const scan=()=>{
    check();const names=fs.readdirSync(gate)
    if(names.length>2048)fail('busy','Coordinator backlog needs offline inspection.')
    const live=[],dead=[]
    for(const name of names){
      const m=TICKET.exec(name);if(!m)fail('busy','Unknown coordinator entry was preserved.')
      if(m[3]==='lease'){dead.push({name,pid:Number(m[1]),lease:true});continue}
      if(name===path.basename(mine))continue
      const pid=Number(m[1]);if(deadPid(pid)){dead.push({name,pid,lease:false});continue}
      live.push({name,key:name.split('.')[0],n:m[4]===undefined?0:Number(m[4])})
    }
    return {live,dead}
  }
  const listed=(file)=>{try{return fs.lstatSync(file)}catch(e){if(isMissing(e))return null;throw e}}
  const unlinkIf=(p,st)=>{check();const s=listed(p);if(s&&s.isFile()&&!s.isSymbolicLink()&&same(st,s))fs.unlinkSync(p)}
  try{
    fs.closeSync(fs.openSync(choosing,'wx',0o600));ownsTicket=true
    const n=1+scan().live.reduce((i,x)=>Math.max(i,x.n),0)
    if(!Number.isSafeInteger(n))busy()
    myTicket=path.join(gate,owner+'.t'+n);fs.renameSync(choosing,myTicket);mine=myTicket
    let snapshot
    while(true){snapshot=scan();if(!snapshot.live.some(x=>x.n===0||x.n<n||(x.n===n&&x.key<owner)))break;wait()}
    // Only this bakery winner can reclaim a previous v1 marker. Never adopt or unlink a legacy/foreign marker.
    for(const entry of snapshot.dead){
      if(!deadPid(entry.pid))continue
      const candidate=path.join(gate,entry.name),st=listed(candidate)
      if(!st||!st.isFile()||st.isSymbolicLink()||!samePath(fs.realpathSync.native(candidate),candidate))continue
      if(entry.lease){
        const g=listed(guard)
        if(g&&g.isFile()&&!g.isSymbolicLink()&&st.nlink===2&&same(st,g))unlinkIf(guard,st)
      }
      const after=listed(candidate);if(after&&filePlain(after))unlinkIf(candidate,st)
    }
    check()
    let fd
    try{fd=fs.openSync(lease,'wx',0o600);leaseStat=fs.fstatSync(fd)
      fs.writeFileSync(fd,json({version:1,pid:process.pid,owner}));durableSync(fd)
    }finally{if(fd!==undefined)fs.closeSync(fd)}
    // The old writer uses wx on this exact pathname. Linking a fully initialized inode leaves no ambiguous empty owner.
    try{fs.linkSync(lease,guard);claimed=true}catch(e){if(e.code==='EEXIST')busy();throw e}
    check();return work()
  }finally{
    try{if(claimed&&leaseStat)unlinkIf(guard,leaseStat)}finally{
      try{if(leaseStat)unlinkIf(lease,leaseStat)}finally{
        const st=ownsTicket&&listed(mine);if(st&&filePlain(st))unlinkIf(mine,st)
      }
    }
  }
}

// Receipts are bounded metadata, never a second copy of names, descriptions, prompts, or history.
const MUTATIONS=new Set(['create','update','copy','delete','restore','import'])
const OP=/^fx-(\d{13})-[a-f0-9]{32}$/
const AGE=7*24*3600*1000,FUTURE=5*60*1000,RECEIPT_LIMIT=4096
const uuid=()=>randomUUID().replaceAll('-','')
function opTime(id){const m=typeof id==='string'&&OP.exec(id);if(!m)fail('invalidInput','Invalid operation ID.');return +m[1]}
function staleOp(id){const t=opTime(id);if(t>Date.now()+FUTURE)fail('invalidInput','Operation timestamp is in the future.');return t<Date.now()-AGE}
function stable(x){
  if(Array.isArray(x))return x.map(stable)
  if(obj(x))return Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])]))
  return x
}
function optDir(root,make){const d=path.join(root,'operations-v1');try{safeDirectory(d,make);return d}catch(e){if(!make&&isMissing(e))return null;throw e}}
function readMeta(p){
  try{const st=fs.lstatSync(p);if(!filePlain(st)||st.size>2048)fail('unsafePath','Unsafe operation metadata.');return JSON.parse(safeRead(p).toString('utf8'))}catch(e){if(isMissing(e))return null;throw e}
}
function validateMeta(m,pending,id){
  const fields=['version','operationId','fingerprint','id','revision','prior','generation','deleted','state','tracked','stage','pid']
  if(!obj(m)||Object.keys(m).some(k=>!fields.includes(k))||m.version!==1||!OP.test(m.operationId)||id&&m.operationId!==id||
    !DIGEST.test(m.fingerprint)||!ID.test(m.id)||!DIGEST.test(m.revision)||m.prior!==null&&!DIGEST.test(m.prior)||
    !Number.isSafeInteger(m.generation)||m.generation<1||typeof m.deleted!=='boolean'||typeof m.tracked!=='boolean'||
    !Number.isSafeInteger(m.pid)||m.pid<=0||!/^\.fusion-tmp-[0-9a-f-]{36}$/.test(m.stage)||
    (pending?m.state!=='pending':!['committed','notApplied'].includes(m.state)))fail('invalidRecord','Invalid operation metadata; preserved.')
  return m
}
function visible(m,state=m.state){return ['committed'].includes(state)?{operationId:m.operationId,state,id:m.id,revision:m.revision,generation:m.generation,deleted:m.deleted}:{operationId:m.operationId,state}}
function writeMeta(dir,p,m){
  safeDirectory(dir)
  const tmp=path.join(dir,'txn-'+uuid()+'.tmp');let fd
  try{fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,json(m)+'\n');durableSync(fd);fs.closeSync(fd);fd=undefined;safeDirectory(dir);renameWithRetry(tmp,p)}
  finally{if(fd!==undefined)try{fs.closeSync(fd)}catch{};try{fs.unlinkSync(tmp)}catch{}}
}
function inspectPending(root,m,exclusive){
  const file=path.join(root,m.id+'.json'),stage=path.join(root,m.stage)
  let actual=null
  try{
    const st=fs.lstatSync(file)
    if(!st.isFile()||st.isSymbolicLink())return 'unknown'
    if(st.nlink===2&&m.prior===null){
      const twin=fs.lstatSync(stage)
      if(!same(st,twin)||!twin.isFile()||twin.isSymbolicLink()||twin.nlink!==2||!samePath(fs.realpathSync.native(stage),stage))return 'unknown'
      if(digest(safeRead(file,2))!==m.revision)return 'unknown'
      if(exclusive)fs.unlinkSync(stage)
      return 'committed'
    }
    actual=digest(safeRead(file))
  }catch(e){if(!isMissing(e))return 'unknown'
    // ENOENT while inspecting a staging alias is not evidence that the final name was absent.
    try{fs.lstatSync(file);return 'unknown'}catch(e2){if(!isMissing(e2))return 'unknown'}
  }
  if(actual===m.revision)return 'committed'
  if(actual===m.prior)return exclusive||deadPid(m.pid)?'notApplied':'pending'
  return 'unknown'
}
function floorFor(dir){
  const m=readMeta(path.join(dir,'retention-floor.json'))
  if(m===null)return 0
  if(!obj(m)||Object.keys(m).length!==2||m.version!==1||!Number.isSafeInteger(m.minIssuedAt)||m.minIssuedAt<0)fail('recoveryRequired','Invalid receipt retention boundary.')
  return m.minIssuedAt
}
function sweepMeta(dir,names){
  for(const name of names)if(/^txn-[a-f0-9]{32}\.tmp$/.test(name)){
    const file=path.join(dir,name),s=fs.lstatSync(file)
    if(filePlain(s)&&s.size<=2048&&samePath(fs.realpathSync.native(file),file))fs.unlinkSync(file)
  }
}
function opStatus(root,id){
  const expired=staleOp(id),none={operationId:id,state:expired?'expired':'notFound'}
  if(!ensureRoot(root,false))return none;const dir=optDir(root,false);if(!dir)return none
  const prior=()=>{const m=readMeta(path.join(dir,id+'.json'));return m?visible(validateMeta(m,false,id)):null}
  const stored=prior();if(stored)return stored
  const m=readMeta(path.join(dir,'pending.json'));if(m){validateMeta(m,true);if(m.operationId===id)return visible(m,inspectPending(root,m,false))}
  return prior()||(opTime(id)<floorFor(dir)?{operationId:id,state:'expired'}:none) // close finalization's publish/unlink race; absence is never permission to replay
}
function settle(root,dir){
  const p=path.join(dir,'pending.json'),m=readMeta(p);if(!m)return
  validateMeta(m,true);const state=inspectPending(root,m,true)
  if(!['committed','notApplied'].includes(state))fail('recoveryRequired','Uncertain previous write; original evidence preserved.')
  const target=path.join(dir,m.operationId+'.json')
  if(m.tracked){
    const old=readMeta(target)
    if(old){validateMeta(old,false,m.operationId);if(old.fingerprint!==m.fingerprint||old.revision!==m.revision||old.state!==state)fail('recoveryRequired','Conflicting receipt preserved.')}
    else writeMeta(dir,target,{...m,state})
  }
  // Do not remove unfamiliar/linked files. A partial stage can contain private state; only this journal's exact path is eligible.
  const stage=path.join(root,m.stage)
  try{const st=fs.lstatSync(stage);if(filePlain(st)&&samePath(fs.realpathSync.native(stage),stage))fs.unlinkSync(stage)}catch(e){if(!isMissing(e))throw e}
  fs.unlinkSync(p)
  return visible(m,state)
}
function mutation(root,action,p,id,run){
  if(id!==undefined&&staleOp(id))fail('operationExpired','Operation expired. Do not replay it.')
  const operationId=id??('fx-'+Date.now()+'-'+uuid())
  const fingerprint=digest(json(stable({action,payload:p})))
  return withLock(root,()=>{
    const dir=optDir(root,true);settle(root,dir)
    if(id!==undefined){
      const found=readMeta(path.join(dir,id+'.json'))
      if(found){validateMeta(found,false,id);if(found.fingerprint!==fingerprint)fail('operationMismatch','Operation ID was used for a different request.')
        fail('operationKnown','Operation already recorded. Check operationStatus; do not replay.')}
      if(opTime(id)<floorFor(dir))fail('operationExpired','Operation is outside the retained window. Do not replay.')
      const names=fs.readdirSync(dir);sweepMeta(dir,names)
      const files=names.filter(n=>n.endsWith('.json')&&OP.test(n.slice(0,-5)))
      if(files.length>=RECEIPT_LIMIT){
        let n=files.length
        const floor=Date.now()-AGE
        if(files.some(name=>opTime(name.slice(0,-5))<floor)){
          // Fence evicted IDs across backward clock adjustments, before unlinking their receipts.
          writeMeta(dir,path.join(dir,'retention-floor.json'),{version:1,minIssuedAt:Math.max(floor,floorFor(dir))})
        }
        for(const name of files){if(n<RECEIPT_LIMIT)break
          if(opTime(name.slice(0,-5))<floor){const f=path.join(dir,name),old=readMeta(f);validateMeta(old,false,name.slice(0,-5));fs.unlinkSync(f);n--}}
        if(n>=RECEIPT_LIMIT)fail('tooLarge','Receipt window is full. No operation performed.')
      }
    }
    let staged=false,receipt
    const prepare=(record,revision,prior,stage)=>{
      writeMeta(dir,path.join(dir,'pending.json'),{version:1,operationId,fingerprint,id:record.id,revision,prior,generation:record.generation,deleted:record.deleted,state:'pending',tracked:id!==undefined,stage,pid:process.pid});staged=true
    }
    try{const data=run(prepare);if(!staged)fail('recoveryRequired','No verifiable operation was staged.')
      receipt=settle(root,dir);if(receipt?.state!=='committed')fail('recoveryRequired','Result is not confirmed. Query its operation ID.')
      return {data,receipt}
    }catch(e){
      // A failed final receipt may still describe a committed record; the readonly query evaluates the retained journal.
      if(staged)try{settle(root,dir)}catch{}
      throw e
    }
  })
}

function assertRevision(wanted,actual) {
  if(typeof wanted!=='string'||!DIGEST.test(wanted)||wanted!==actual)fail('conflict','Assistant was changed; refresh and retry.')
}
function bump(rec,config,by,deleted=rec.deleted) {
  if(rec.generation>=Number.MAX_SAFE_INTEGER)fail('invalidRecord','Revision number exhausted.')
  const n=rec.generation+1, at=now()
  return {...rec,deleted,updatedAt:at,generation:n,config,history:[...rec.history.slice(-(HISTORY_MAX-1)),{n,at,by,config}]}
}
// Compatibility key stays present; reading a history summary never transfers private excerpts.
function historySummary(h){return {n:h.n,at:h.at,by:h.by,bytes:Buffer.byteLength(h.config.prompt),preview:''}}
function availability(config,bases) {
  try {checkCompatible(config,bases);return {available:true}}
  catch(e){return {available:false,unavailableReason:e.code??'unavailable'}}
}
function detail(state,bases) {
  const {record:r,revision}=state
  return {id:r.id,legacy:false,revision,createdAt:r.createdAt,updatedAt:r.updatedAt,generation:r.generation,
    config:copy(r.config),...availability(r.config,bases),history:r.history.slice().reverse().map(historySummary)}
}
const actions=['operationStatus','catalog','list','get','create','update','copy','delete','history','getRevision','restore','export','import']
export function createStore({root,catalog}) {
  if(typeof root!=='string'||!path.isAbsolute(root))fail('unsafePath','Invalid store root.')
  root=path.resolve(root)
  const bases=validateCatalog(catalog)
  const file=id=>path.join(root,identifier(id)+'.json')
  const read=(id,includeDeleted=false)=>{
    identifier(id)
    if(!ensureRoot(root,false))fail('notFound','Assistant not found.')
    let bytes
    try {bytes=safeRead(file(id))}catch(e){if(isMissing(e))fail('notFound','Assistant not found.');throw e}
    const state=parseRecord(bytes,id)
    if(state.record.deleted&&!includeDeleted)fail('notFound','Assistant not found or deleted.')
    return state
  }
  // Each authenticated roster reconciliation still checks the actual bytes, path identity and link count.
  // Cache only public list metadata by the digest of bytes just read. No history/personal prompt cache.
  const summaries=new Map()
  const toPlan=(r,revision)=>({id:r.id,legacy:false,name:r.config.name,description:r.config.description,revision,baseMode:r.config.baseMode,
    disabledRows:Object.keys(r.config.overrides),promptSections:promptSections(r.config)})
  const inspectRoster=(current=null)=>{
    const listing={assistants:[copy(LEGACY)],issues:[]},changes=new Map()
    const before=ensureRoot(root,false)
    if(!before){summaries.clear();return {listing,changes}}
    const names=fs.readdirSync(root).filter(n=>ID.test(n.slice(0,-5))&&n.endsWith('.json')).sort()
    if(names.length>MAX_ASSISTANTS)fail('tooLarge','Too many Fusion records; preserved.')
    const seen=new Set()
    for(const n of names){
      const id=n.slice(0,-5);seen.add(id)
      try{
        const bytes=safeRead(file(id)),revision=digest(bytes),cached=summaries.get(id)
        const needPlan=current!==null&&current.get(id)?.revision!==revision
        let r,summary
        if(cached?.revision===revision){summary=cached.summary}
        else{
          r=parseRecord(bytes,id,revision).record
          summary=r.deleted?null:{id,name:r.config.name,description:r.config.description,style:r.config.style,baseMode:r.config.baseMode,
            promptMode:r.config.promptMode,legacy:false,revision,updatedAt:r.updatedAt,...availability(r.config,bases)}
          summaries.set(id,{revision,summary})
        }
        if(summary){
          listing.assistants.push({...summary})
          if(needPlan&&summary.available){r??=parseRecord(bytes,id,revision).record;changes.set(id,toPlan(r,revision))}
        }
      }catch(e){summaries.delete(id);listing.issues.push({id,code:e instanceof FusionError?e.code:'readFailed'})}
    }
    if(!same(before,ensureRoot(root,false)))fail('conflict','Data directory changed during scan.')
    for(const id of summaries.keys())if(!seen.has(id))summaries.delete(id)
    return {listing,changes}
  }
  const list=()=>inspectRoster().listing
  const create=(config,by,tx)=>{
    checkCompatible(config,bases)
    const names=fs.readdirSync(root).filter(n=>n.endsWith('.json')&&ID.test(n.slice(0,-5)))
    if(names.length>=MAX_ASSISTANTS)fail('tooLarge','Assistant limit reached (including preserved deletions).')
    const id='fusion-a-'+randomUUID().replaceAll('-',''), at=now()
    const record={schema:SCHEMA,id,deleted:false,createdAt:at,updatedAt:at,generation:1,config,history:[{n:1,at,by,config}]}
    const revision=commit(root,file(id),record,null,tx)
    return detail({record,revision},bases)
  }
  const replace=(state,config,by,deleted,tx)=>{
    if(!deleted)checkCompatible(config,bases)
    if(!deleted&&by==='update'&&json(state.record.config)===json(config)){tx(state.record,state.revision,state.revision,'.fusion-tmp-'+randomUUID());return detail(state,bases)}
    const record=bump(state.record,config,by,deleted)
    const revision=commit(root,file(record.id),record,state.revision,tx)
    return deleted?{id:record.id,deleted:true,revision}:detail({record,revision},bases)
  }
  const get=id=>id==='fusion'?copy(LEGACY):detail(read(id),bases)
  const command=(action,p={},operationId,observeList)=>{
    const perform=fn=>mutation(root,action,p,operationId,fn)
    if(!actions.includes(action))fail('invalidAction','Unknown Fusion action.')
    switch(action){
      case 'operationStatus':keys(p,['operationId']);return opStatus(root,p.operationId)
      case 'catalog': keys(p,[]); return {baseModes:copy(bases),hostPathStyle:process.platform==='win32'?'windows':'posix',styles:Object.values(STYLE_PRESETS).map(({id,label,description,text})=>({id,label,description,text})),promptModes:[...MODES],historyLimit:HISTORY_MAX}
      case 'list': keys(p,[]); return observeList?observeList():list()
      case 'get': keys(p,['id']);return get(p.id)
      case 'create': keys(p,['config']);return perform(tx=>{
        const config=newConfig(p.config??{});checkCompatible(config,bases,p.config?.overrides??{});return create(config,'create',tx)
      })
      case 'update': keys(p,['id','expectedRevision','changes']);return perform(tx=>{
        const s=read(p.id);assertRevision(p.expectedRevision,s.revision);keys(p.changes,FIELDS)
        const changes=p.changes
        // A base change must explicitly reset/review overrides rather than accidentally reuse old switches.
        if(own(changes,'baseMode')&&changes.baseMode!==s.record.config.baseMode&&!own(changes,'overrides'))fail('invalidInput','Review plugin switches when changing the base.')
        const merged={...s.record.config,...changes},config=normalizedConfig(merged)
        checkCompatible(config,bases,merged.overrides);return replace(s,config,'update',false,tx)
      })
      case 'copy': keys(p,['id','expectedRevision','name']);return perform(tx=>{
        const s=read(p.id);assertRevision(p.expectedRevision,s.revision)
        return create(normalizedConfig({...s.record.config,name:p.name??(s.record.config.name+' 副本')}),'copy',tx)
      })
      case 'delete': keys(p,['id','expectedRevision']);return perform(tx=>{
        const s=read(p.id);assertRevision(p.expectedRevision,s.revision);return replace(s,s.record.config,'delete',true,tx)
      })
      case 'history': keys(p,['id']);return get(p.id).history??[]
      case 'getRevision': keys(p,['id','n']);{
        const s=read(p.id),h=s.record.history.find(x=>x.n===p.n)
        if(!h)fail('notFound','History revision not found.');return copy(h)
      }
      case 'restore': keys(p,['id','n','expectedRevision']);return perform(tx=>{
        const s=read(p.id);assertRevision(p.expectedRevision,s.revision)
        const h=s.record.history.find(x=>x.n===p.n)
        if(!h)fail('notFound','History revision not found.')
        return replace(s,h.config,'restore',false,tx)
      })
      case 'export':keys(p,['id']);return {format:'dsh-fusion-assistant',version:1,config:copy(read(p.id).record.config)}
      case 'import':keys(p,['document']);return perform(tx=>{
        keys(p.document,['format','version','config'])
        if(p.document.format!=='dsh-fusion-assistant'||p.document.version!==1)fail('invalidInput','Unsupported import format.')
        const config=normalizedConfig(p.document.config);checkCompatible(config,bases,p.document.config.overrides)
        return create(config,'import',tx)
      })
    }
  }
  // Native host session picker integration: resolve the exact ID chosen by the host.
  // No default/previous/other-assistant fallback for an invalid, deleted or unavailable ID.
  // The host owns session provenance and mounts the returned preset under its native policy.
  const resolveSelection=id=>{
    if(id==='fusion')return {id,legacy:true}
    const {record:r,revision}=read(id);checkCompatible(r.config,bases)
    return toPlan(r,revision)
  }
  const dispatch=(request,observeList)=>{
    try {
      keys(request,['action','payload','operationId'])
      const writes=MUTATIONS.has(request.action)
      if(own(request,'operationId')&&(!writes||typeof request.operationId!=='string'))fail('invalidInput','Operation ID is only valid for a mutation.')
      const result=command(request.action,request.payload??{},request.operationId,observeList)
      if(!writes)return {ok:true,data:result}
      return request.operationId?{ok:true,data:result.data,operation:result.receipt}:{ok:true,data:result.data}
    }
    catch(e) {
      // Never return OS paths, prompt contents, or exception details to the client or logs.
      return {ok:false,error:{code:e instanceof FusionError?e.code:'ioFailed',message:e instanceof FusionError?e.message:'Fusion operation failed; existing data preserved where possible.'}}
    }
  }
  return Object.freeze({dispatch,resolveSelection,inspectRoster})
}
