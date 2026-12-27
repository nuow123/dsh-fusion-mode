// Compatibility at the installed host boundary. No request data or profile YAML is parsed here.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import * as boot from '@deepseek-ai/dsh-app-boot'
import {parseEntryYaml,stringifyEntryYaml} from '@deepseek-ai/cordis-plugin-include'
import {isJsExpr} from '@deepseek-ai/cordis-plugin-loader'
import {HostConnectionService} from '@deepseek-ai/dsh-client-connection'
import {AgentPresetRegistry} from '@deepseek-ai/dsh-agent-preset-registry'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'

export const RANGE='>=0.3.0-rc.4 <0.5.0-0'
export const STOCK_IDS=Object.freeze(['standard','chat','cordis','ptc','minimal'])
const CRITICAL=Object.freeze(['dsh-client-connection','dsh-host-webserver','dsh-agent-preset-registry',
  'dsh-system-prompt','dsh-scope','cordis-plugin-include','cordis-plugin-loader'])
const reasons={
  range:'不在声明的 DSH 版本范围内',source:'无法确认当前宿主的原生包来源或一致性',
  identity:'同一宿主配置中不能混装两种 Fusion 包身份，请只保留一种',
  boundary:'当前传输、隔离或执行边界尚未经验证',services:'缺少已验证的 owner 路由、原生 roster 或提示词服务',
  prompt:'原生 persona 或提示词顺序不兼容',preset:'原生预设声明结构或关键保护不兼容',
  document:'当前原生预设与宿主发行包不符',registration:'无法安全注册或撤销原生预设',
  unavailable:'无法核实宿主接口'}
export class HostContractError extends Error {
  constructor(code){super(reasons[code]??reasons.unavailable);this.code=Object.hasOwn(reasons,code)?code:'unavailable'}
}
export function requireHost(ok,code){if(!ok)throw new HostContractError(code)}
export const reasonOf=e=>e instanceof HostContractError?e.message:reasons.unavailable
const plain=x=>x!==null&&typeof x==='object'&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null)
const keys=(x,allowed)=>plain(x)&&Object.keys(x).every(k=>allowed.includes(k))
const stable=r=>r?.disabled===undefined||r.disabled===false
export const yaml=rows=>stringifyEntryYaml(rows,{lineWidth:-1})
export const hash=b=>createHash('sha256').update(b).digest('hex')
export function checkRange(manifest,target,version){
  requireHost(target?.schema===1&&target.range===RANGE&&manifest?.engines?.dsh===RANGE&&
    typeof boot.evaluatePluginCompatibility==='function','range')
  // Always use the host's own prerelease rules. Never import an exemption from profile configuration.
  try{requireHost(boot.evaluatePluginCompatibility(manifest,{},version)===undefined,'range')}
  catch{throw new HostContractError('range')}
}
export function checkBoundaries(target,actual){
  const entries=CRITICAL.map(p=>p+'/lib/index.js')
  requireHost(target?.schema===1&&Array.isArray(target.boundaryProfiles)&&target.boundaryProfiles.some(p=>
    plain(p)&&Object.keys(p).length===entries.length&&entries.every(k=>typeof p[k]==='string'&&/^[a-f0-9]{64}$/.test(p[k])&&p[k]===actual[k])),'boundary')
}
export function promptOrders(service){
  requireHost(typeof service?.section==='function'&&typeof service.getSectionOrder==='function','prompt')
  const prefix=service.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),suffix=service.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX')
  requireHost(Number.isFinite(prefix)&&Number.isFinite(suffix)&&prefix+0.5>prefix&&prefix+0.5<suffix,'prompt')
  return {prefix,suffix}
}
export function checkServices(ctx){
  const registry=ctx?.agentPresets, connection=ctx?.connection, prompt=ctx?.systemPrompt
  // Checking .fetch.register alone does not establish the owner/origin fence.
  requireHost(registry instanceof AgentPresetRegistry&&typeof registry.readDocument==='function'&&typeof registry.register==='function'&&
    connection instanceof HostConnectionService&&typeof connection.fetch?.register==='function'&&
    typeof connection.createSharedFetchHandler==='function'&&typeof connection.admit==='function'&&
    prompt instanceof SystemPrompt,'services')
  promptOrders(prompt)
}
const pkgPath=id=>fileURLToPath(import.meta.resolve('@deepseek-ai/'+id+'/package.json'))
const real=p=>fs.realpathSync(p)
function installedPackage(id,vendor,version){
  const file=pkgPath(id),dir=real(path.dirname(file))
  requireHost(dir===real(path.join(vendor,id))&&path.dirname(dir)===vendor,'source')
  const m=JSON.parse(fs.readFileSync(file,'utf8'))
  requireHost(m.name==='@deepseek-ai/'+id&&(!id.startsWith('dsh-')||m.version===version),'source')
  return dir
}
function readNativeFile(dir,rel,cap){
  const name=path.join(dir,rel),canonical=real(name)
  requireHost(canonical===path.join(dir,rel)&&fs.statSync(canonical).isFile()&&fs.statSync(canonical).size<=cap,'source')
  const bytes=fs.readFileSync(canonical);requireHost(bytes.length>0&&bytes.length<=cap,'source');return bytes
}
export function readInstallation(manifest,target){
  requireHost(typeof boot.getDshRuntimeVersion==='function','range')
  const version=boot.getDshRuntimeVersion();checkRange(manifest,target,version)
  try{
    const vendor=path.dirname(real(path.dirname(pkgPath('dsh-app-boot'))))
    installedPackage('dsh-app-boot',vendor,version)
    const actual={}
    for(const id of CRITICAL){
      const dir=installedPackage(id,vendor,version),rel='lib/index.js'
      requireHost(real(fileURLToPath(import.meta.resolve('@deepseek-ai/'+id)))===path.join(dir,rel),'source')
      actual[id+'/'+rel]=hash(readNativeFile(dir,rel,1024*1024))
    }
    checkBoundaries(target,actual)
    const dir=installedPackage('dsh-web-app',vendor,version),bases=new Map()
    for(const id of STOCK_IDS)bases.set(id,readPreset(id,readNativeFile(dir,'presets/'+id+'.patch.yml',256*1024)))
    return bases
  }catch(e){if(e instanceof HostContractError)throw e;throw new HostContractError('source')}
}

const native='@deepseek-ai/dsh-'
const platform=(str)=>"process.platform "+str+" 'win32'"
const exprs=new Map([
  ['tool-bash:tool-bash:disabled',platform('===')],['tool-pwsh:tool-pwsh:disabled',platform('!==')],
  ['terminal-bash:terminal-bash:disabled',platform('===')],['persistent-bash:tool-bash-persistent:disabled',platform('===')],
  ['terminal-pwsh:terminal-bash:disabled',platform('!==')],['persistent-pwsh:tool-pwsh-persistent:disabled',platform('!==')],
  ['tool-plugin-manager:plugin-manager/tools:disabled',"!ctx.get('profileContext')"],['tool-plugin-market:plugin-market/tools:disabled',"!ctx.get('profileContext')"],
  ['skill-filesystem:skill-filesystem:config.customSkillDirs.0',"process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')"]
])
// The native parser preserves !!js; it never evaluates it here. Only the reviewed fields/expressions
// may be transferred. New loader syntax or executables require review, not a more permissive import.
function configValue(x,key,row,depth=0){
  requireHost(depth<=16,'preset')
  if(x===null||typeof x==='string'||typeof x==='boolean'||Number.isFinite(x))return
  requireHost(Array.isArray(x)||plain(x),'preset')
  if(isJsExpr(x)){
    const expected=exprs.get(row.id+':'+row.name.slice(native.length)+':'+key)
    requireHost(typeof expected==='string'&&Object.keys(x).length===1&&x.__jsExpr===expected,'preset');return
  }
  for(const [k,v] of Object.entries(x)){
    requireHost(k!=='__proto__'&&k!=='constructor'&&k!=='prototype'&&k!=='__jsExpr','preset')
    configValue(v,key+'.'+k,row,depth+1)
  }
}
function validateRows(rows,depth=0){
  requireHost(Array.isArray(rows)&&rows.length>0&&rows.length<=512&&depth<10,'preset')
  const ids=new Set()
  for(const r of rows){
    requireHost(keys(r,['id','name','config','group','disabled','isolate'])&&typeof r.id==='string'&&/^[a-z][a-z0-9-]{0,79}$/.test(r.id)&&!ids.has(r.id),'preset')
    ids.add(r.id)
    if(r.disabled!==undefined){requireHost(typeof r.disabled==='boolean'||isJsExpr(r.disabled),'preset');configValue(r.disabled,'disabled',r)}
    if(r.group===true){
      requireHost(r.name==='cordis:group'&&plain(r.isolate)&&Object.keys(r.isolate).length>0&&Object.entries(r.isolate).every(([k,v])=>/^[a-zA-Z][a-zA-Z0-9]*$/.test(k)&&v===true),'preset')
      validateRows(r.config,depth+1)
    }else{
      requireHost(r.group===undefined&&r.isolate===undefined&&typeof r.name==='string'&&/^@deepseek-ai\/dsh-[a-z0-9-]+(?:\/tools)?$/.test(r.name),'preset')
      requireHost(r.name!==native+'persona'||(depth===0&&r.id==='persona'),'prompt')
      if(r.config!==undefined){requireHost(plain(r.config),'preset');configValue(r.config,'config',r)}
    }
  }
}
export function personaRow(rows,legacyName){
  const list=rows.filter(r=>r.id==='persona'),r=list[0],c=r?.config
  requireHost(list.length===1&&keys(r,['id','name','config'])&&
    r.name===(legacyName??native+'persona')&&keys(c,['prefix','suffix','complete','includeRuntimeContext'])&&typeof c.prefix==='string'&&
    (c.suffix===undefined||typeof c.suffix==='string')&&(c.complete===undefined||typeof c.complete==='boolean')&&
    (c.includeRuntimeContext===undefined||typeof c.includeRuntimeContext==='boolean'),'prompt')
  return r
}
export function readPreset(id,bytes){
  requireHost(STOCK_IDS.includes(id),'preset')
  const docs=parseEntryYaml(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  requireHost(Array.isArray(docs)&&docs.length===1&&keys(docs[0],['insert'])&&Array.isArray(docs[0].insert)&&docs[0].insert.length===1,'preset')
  const row=docs[0].insert[0],cfg=row?.config,rows=cfg?.plugins
  requireHost(keys(row,['id','name','config'])&&row.id==='preset-'+id&&row.name===native+'agent-preset'&&
    keys(cfg,['id','name','description','order','plugins'])&&cfg.id===id,'preset')
  validateRows(rows);const persona=personaRow(rows)
  const get=(id,name,rs=rows)=>rs.find(r=>r.id===id&&r.name===name&&stable(r))
  if(['standard','cordis','ptc'].includes(id)){
    const planning=get('planning','cordis:group')
    requireHost(get('agent-instructions',native+'agent-instructions')&&get('tool-ask-user',native+'tool-ask-user')&&
      planning?.isolate?.planMode===true&&get('plan-mode',native+'plan-mode',planning.config),'preset')
  }else if(id==='chat'){
    const allow=get('tool-registry-native',native+'tool-registry-native')?.config?.allow
    requireHost(Array.isArray(allow)&&allow.length>0&&allow.every(n=>n==='web_search'||n==='web_fetch'),'preset')
  }else {
    const files=get('tool-fs',native+'tool-fs')?.config
    requireHost(files?.read===false&&files?.write===false&&files?.edit===false,'preset')
  }
  // The legacy plugin handles the ordinary Standard prefix only. Do not silently discard new native
  // completion, nonempty suffix or context-suppression semantics when replacing that one row.
  if(id==='standard')requireHost(!persona.config.complete&&persona.config.includeRuntimeContext!==false&&!persona.config.suffix,'prompt')
  return rows
}
export function deriveFusion(standard,packageName,prefix){
  requireHost(typeof prefix==='string'&&prefix.trim().length>0,'prompt')
  const rows=parseEntryYaml(yaml(standard)),r=personaRow(rows)
  r.name=packageName+'/legacy';r.config={...r.config,prefix}
  return rows
}
