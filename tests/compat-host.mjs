// Run via compat-run.py inside a disposable, synthetic home and official host dependency tree.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import * as boot from '@deepseek-ai/dsh-app-boot'
import {Context} from '@deepseek-ai/cordis'
import {Loader,Group} from '@deepseek-ai/cordis-plugin-loader'
import {AgentPresetRegistry} from '@deepseek-ai/dsh-agent-preset-registry'
import {SystemPrompt,renderPrompt,renderContextSnapshot} from '@deepseek-ai/dsh-system-prompt'
import * as connection from '@deepseek-ai/dsh-client-connection'
import {parseEntryYaml} from '@deepseek-ai/cordis-plugin-include'
const [v,dir]=process.argv.slice(2),r=path.resolve(dir),home=path.join(r,'home'),profile=path.join(r,'profile')
assert.equal(path.resolve(os.homedir()),home);assert.equal(process.env.DSH_HOME,path.join(r,'dsh-home'))
const name='@local/dsh-fusion-mode',bundle=path.join(profile,'node_modules',...name.split('/')),read=f=>fs.readFileSync(path.join(bundle,f))
const adapter=await import(pathToFileURL(path.join(bundle,'host/adapter.mjs')))
const compat=await import(pathToFileURL(path.join(bundle,'host/compat.mjs')))
const {STOCK_IDS,RANGE,yaml,hash,readInstallation,deriveFusion,readPreset,checkBoundaries,checkRange,checkServices,promptOrders}=compat
const manifest=JSON.parse(read('package.json')),target=JSON.parse(read('host/target.json')),official=path.resolve('node_modules/@deepseek-ai')
const checks=[]
function yes(label,condition){assert.ok(condition,label);checks.push(label)}
function same(label,a,b){assert.deepEqual(a,b,label);checks.push(label)}
function denied(label,run,code){assert.throws(run,e=>e instanceof compat.HostContractError&&(!code||e.code===code),label);checks.push(label)}
same('runtime',boot.getDshRuntimeVersion(),v)
same('universal manifest',manifest.engines.dsh,RANGE)
same('node range follows actual host',manifest.engines.node,JSON.parse(fs.readFileSync(path.join(official,'dsh/package.json'),'utf8')).engines.node)
same('only bootstrap row in patch',parseEntryYaml(read('cordis.patch.yml').toString())[0].insert.map(e=>e.id),['fusion-editor'])
for(const [ver,ok] of Object.entries({'0.3.0-rc.3':false,'0.3.0-rc.4':true,'0.3.0-rc.5':true,'0.3.0':true,
  '0.3.1-alpha.1':true,'0.4.0-alpha.1':true,'0.4.9':true,'0.5.0-0':false,'0.5.0-alpha.1':false,'0.5.0':false})){
  same('official engines '+ver,boot.evaluatePluginCompatibility(manifest,{},ver)===undefined,ok)
  if(ok)checkRange(manifest,target,ver);else denied('no runtime exemption '+ver,()=>checkRange(manifest,target,ver),'range')
}
denied('unknown target contract',()=>checkRange(manifest,{...target,schema:7},v),'range')
denied('unreviewed carrier',()=>checkBoundaries(target,{...target.boundaryProfiles[0],'dsh-client-connection/lib/index.js':'0'.repeat(64)}),'boundary')
denied('unreviewed mixed carrier',()=>checkBoundaries(target,{...target.boundaryProfiles[0],'dsh-host-webserver/lib/index.js':target.boundaryProfiles[1]['dsh-host-webserver/lib/index.js']}),'boundary')
denied('missing protected services',()=>checkServices({connection:{fetch:{register(){}}}}),'services')
denied('missing suffix order',()=>promptOrders({section(){},getSectionOrder:()=>0}),'prompt')
const bases=readInstallation(manifest,target)
same('five current official bases',[...bases.keys()],STOCK_IDS)
const raw=id=>fs.readFileSync(path.join(official,'dsh-web-app/presets',id+'.patch.yml'))
function variant(id,change){const x=parseEntryYaml(raw(id).toString()),cfg=x[0].insert[0].config;change(cfg,x);return ()=>readPreset(id,Buffer.from(yaml(x)))}
const harmless=variant('standard',cfg=>{cfg.order=11;cfg.plugins.push({id:'fixture-label',name:'@deepseek-ai/dsh-time-context'})})()
yes('non-security order and inert native row can vary',harmless.at(-1)?.id==='fixture-label')
for(const [label,change,code] of [
  ['duplicate row',cfg=>cfg.plugins.push({...cfg.plugins[0]}),'preset'],
  ['missing persona',cfg=>cfg.plugins=cfg.plugins.filter(x=>x.id!=='persona'),'prompt'],
  ['unrecognized persona config',cfg=>{cfg.plugins[0].config.newSemantic=true},'prompt'],
  ['unexpected Standard suffix',cfg=>{cfg.plugins[0].config.suffix='synthetic policy'},'prompt'],
  ['missing project instructions',cfg=>{cfg.plugins=cfg.plugins.filter(x=>x.id!=='agent-instructions')},'preset'],
  ['changed plan isolation',cfg=>{cfg.plugins.find(x=>x.id==='planning').isolate.planMode=false},'preset'],
  ['unknown inert expression',cfg=>{cfg.plugins.find(x=>x.id==='tool-bash').disabled={__jsExpr:'true'}},'preset'],
  ['unrecognized package namespace',cfg=>{cfg.plugins[1].name='fixture-local-module'},'preset'],
  ['additional wrapper condition',(_cfg,x)=>{x[0].insert[0].disabled=true},'preset']
])denied(label,variant('standard',change),code)
denied('chat allowlist required',variant('chat',cfg=>{cfg.plugins.find(x=>x.id==='tool-registry-native').config={}}),'preset')
denied('minimal FS restrictions required',variant('minimal',cfg=>{cfg.plugins.find(x=>x.id==='tool-fs').config.edit=true}),'preset')
const legacy=deriveFusion(bases.get('standard'),name,read('persona.zh.txt').toString().trim())
same('only persona derived',yaml(legacy.filter(x=>x.id!=='persona')),yaml(bases.get('standard').filter(x=>x.id!=='persona')))
const ids=legacy.map(x=>x.id)
same('host-specific progress preserved',ids.includes('progress-updates'),v.startsWith('0.4.'))
same('host-specific delegation group preserved',ids.includes('delegation'),!v.startsWith('0.4.'))
const require=createRequire(import.meta.url),anchor=require.resolve('@deepseek-ai/dsh/package.json')
boot.initProfile(profile,['@deepseek-ai/dsh-web-app',name])
// Mirror the package manager's local dependency bookkeeping in this synthetic profile only.
const profileManifest=path.join(profile,'package.json'),fixtureManifest=JSON.parse(fs.readFileSync(profileManifest,'utf8'))
fixtureManifest.dependencies[name]=manifest.version;fs.writeFileSync(profileManifest,JSON.stringify(fixtureManifest))
const p=boot.loadProfileDirectory('compat',profile,anchor);same('official profile admits portable package',p.skippedBundles,[])
const resolution=await boot.createRuntimeResolution({installAnchor:anchor,profile:p,home:process.env.DSH_HOME})
yes('official profile resolves package',resolution.localPackageNames.includes(name))
const compose=layers=>boot.composeEntries(layers.map(x=>x.patches),()=>{})
const native=compose(p.layers.filter(x=>x.packageName!==name)),all=compose(p.layers)
same('stock declaration untouched by installation',all.filter(x=>x.id!=='fusion-editor'),native)
const configs=all.filter(x=>x.name==='@deepseek-ai/dsh-agent-preset').map(x=>x.config)
same('five stock declarations only',configs.map(x=>x.id).sort(),[...STOCK_IDS].sort())

const ctx=new Context();ctx.baseUrl=pathToFileURL(profile+path.sep).href
ctx.logger.exporter({levels:{default:0},export(){}})
await ctx.plugin(Loader);ctx.loader.builtins.group=Group
ctx.provide('sessionProjections',{register:async()=>({stateOf:()=>null})})
await ctx.plugin(SystemPrompt,{personaPrefix:'QA_PARENT'})
await ctx.plugin((await import('@deepseek-ai/dsh-tools')).default)
await ctx.plugin(await import('@deepseek-ai/dsh-tool-registry-native'))
await ctx.plugin(connection)
const owner=await new Promise(resolve=>ctx.inject(['loader','systemPrompt','connection'],c=>{resolve(c)}))
const reg=new AgentPresetRegistry(owner,{}),disposers=[]
const host=Object.create(owner);Object.defineProperties(host,{agentPresets:{value:reg},profileContext:{value:{dir:profile}}})
const prompt=ctx.get('systemPrompt')
prompt.variable('model',()=> 'fixture-model')
prompt.section({name:'tool:policy',order:501,text:'QA_TOOL_POLICY'})
prompt.context({name:'workspace',order:10,text:'QA_RUNTIME'})
const originalHome=path.join(home,'.dsh-fusion-mode/persona.md')
const synthetic=Buffer.from('<!-- fusion-mode: append -->\nQA_LEGACY_PRIVATE {{model}}\n')
fs.mkdirSync(path.dirname(originalHome));fs.writeFileSync(originalHome,synthetic,{flag:'wx'})
for(const cfg of configs)disposers.push(await reg.register(cfg))
const scopes=id=>{const key=reg.definitions.get(id)?.generation?.key;assert.ok(key,'registered generation '+id);return {scope:key}}
const assembled=id=>prompt.assemble(scopes(id))
const ownerPeer=owner.connection.createPeer({principal:{kind:'owner'}})
const route=owner.connection.createSharedFetchHandler('/api')
const request=(action,payload={})=>new Request('http://localhost'+adapter.API_PATH,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,payload})})
const call=async(action,payload={})=>{const res=await route.fetch(request(action,payload),ownerPeer);assert.equal(res.status,200);return res.json()}
let bridge
try{
  // Install the generated package's actual apply() entry. No direct call to the store or unprotected route.
  const before=fs.readFileSync(profileManifest),both=JSON.parse(before);both.dependencies['dsh-fusion-mode']=manifest.version
  try{fs.writeFileSync(profileManifest,JSON.stringify(both));denied('mixed package identities fail before registration',()=>adapter.createHostBridge(host),'identity')}
  finally{fs.writeFileSync(profileManifest,before)}
  adapter.apply(host)
  const response=await call('catalog');yes('protected deployed catalog ready',response.ok)
  same('six native bases',response.data.baseModes.map(x=>x.id).sort(),[...STOCK_IDS,'fusion'].sort())
  same('non-owner denied by native connection',(await route.fetch(request('list'),{principal:{kind:'fixture-member'}})).status,403)
  same('legacy uses current Standard rows',yaml(reg.definitions.get('fusion').config.plugins),yaml(legacy))
  const shipped=read('persona.zh.txt').toString('utf8').trim()
  const activePersona=reg.definitions.get('fusion').config.plugins.filter(row=>row.id==='persona')
  same('exactly one active legacy persona',activePersona.length,1)
  same('actual active legacy prefix equals public settings catalog byte-for-byte',activePersona[0].config.prefix,response.data.styles.find(x=>x.id==='fusion')?.text)
  same('actual active legacy prefix equals shipped neutral source',activePersona[0].config.prefix,shipped)
  same('runtime assembled default prefix appears once with no identity substitution',
    (await assembled('fusion')).sections.filter(x=>x.name==='deployment:persona-prefix').map(x=>x.text),[shipped])
  yes('synthetic legacy remains literal',renderPrompt(await assembled('fusion')).includes('QA_LEGACY_PRIVATE {{model}}'))
  yes('stock has no legacy text',!renderPrompt(await assembled('standard')).includes('QA_LEGACY_PRIVATE'))
  const idsByBase={}
  for(const baseMode of [...STOCK_IDS,'fusion']){
    const one=await call('create',{config:{name:'Fixture '+baseMode,baseMode,style:'custom',promptMode:'replace',prompt:'SYNTH_'+baseMode+' {{model}}'}})
    yes(baseMode+' created through native owner route',one.ok);const id=one.data.id;idsByBase[baseMode]=id
    const doc=reg.definitions.get(id).config
    same(baseMode+' non-persona fields/expressions preserved',yaml(doc.plugins.filter(x=>x.id!=='persona')),yaml((baseMode==='fusion'?legacy:bases.get(baseMode)).filter(x=>x.id!=='persona')))
    same(baseMode+' only opaque token reaches loader',Object.keys(doc.plugins.find(x=>x.id==='persona').config),['token'])
    const view=await assembled(id),text=renderPrompt(view)
    yes(baseMode+' literal and isolated',text.includes('SYNTH_'+baseMode+' {{model}}')&&!text.includes('QA_LEGACY_PRIVATE')&&[...STOCK_IDS,'fusion'].filter(x=>x!==baseMode).every(x=>!text.includes('SYNTH_'+x+' ')))
    yes(baseMode+' preserves policy and runtime',text.includes('QA_TOOL_POLICY')&&renderContextSnapshot(view).includes('QA_RUNTIME')&&!view.sections.some(s=>s.complete===true))
  }
  const rejected=await call('create',{config:{name:'test',overrides:{'agent-instructions':false}}})
  same('protected row cannot be disabled',rejected.error.code,'protectedPlugin')
  const foreign=reg.definitions.get('fusion')
  bridge=adapter.createHostBridge(host);same('duplicate Fusion refused',await bridge.initialized,false)
  same('other-owner Fusion left in place',reg.definitions.get('fusion')===foreign,true);await bridge.close();bridge=undefined
  const activeStandard=reg.definitions.get('standard').config,original=activeStandard.plugins
  try{
    activeStandard.plugins=[...original,{id:'synthetic-profile-change',name:'@deepseek-ai/dsh-time-context'}]
    const reject=await call('create',{config:{name:'must not save'}})
    same('live profile drift fails closed',reject.error.code,'hostUnavailable')
    yes('drift withdraws only owned presets',[...STOCK_IDS].every(x=>reg.definitions.has(x))&&!reg.definitions.has('fusion')&&Object.values(idsByBase).every(id=>!reg.definitions.has(id)))
  }finally{activeStandard.plugins=original}
  same('synthetic legacy unchanged',fs.readFileSync(originalHome),synthetic)
  const next=adapter.createHostBridge(host);try{
    yes('reload after compatible restore',await next.initialized)
    const list=await next.dispatch({action:'list',payload:{}})
    same('no refused write; saved stable IDs retained',list.data.assistants.filter(x=>!x.legacy).map(x=>x.id).sort(),Object.values(idsByBase).sort())
  }finally{await next.close()}
  same('close withdraws derived only',[...reg.definitions.keys()].sort(),[...STOCK_IDS].sort())
  console.log(JSON.stringify({version:v,node:process.version,checks:checks.length,passed:checks,
    rosterSHA256:Object.fromEntries([...bases].map(([id,rows])=>[id,hash(yaml(rows))])),
    fusionRows:legacy.length,policy:'synthetic home; actual installed package entry, DSH resolution/registry/prompt/owner carrier; no live model, Electron or production profile'}))
}finally{
  if(bridge)await bridge.close();await ownerPeer.dispose()
  for(const dispose of disposers.reverse())await dispose()
  await ctx.fiber.dispose()
}
