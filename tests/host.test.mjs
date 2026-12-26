// Native exact packages, installed 1.3.0->2.1.1 tarballs, synthetic home/profile.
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
const [v,dir,phase]=process.argv.slice(2)
const root=path.resolve(dir), profile=path.join(root,'profile'), home=path.join(root,'home')
assert.equal(path.resolve(os.homedir()),home)
assert.equal(process.env.DSH_HOME,path.join(root,'dsh-home'))
const custom=path.join(home,'.dsh-fusion-mode'),file=path.join(custom,'persona.md')
const orig=fs.readFileSync(file);const marker='SYNTHETIC_LEGACY {{model}}'
assert(orig.includes(marker))
const name='@local/dsh-fusion-mode', installAnchor=path.resolve('node_modules/@deepseek-ai/dsh/package.json')
const installed=path.join(profile,'node_modules',name)
const mf=JSON.parse(fs.readFileSync(path.join(installed,'package.json'),'utf8'))
assert.equal(mf.engines.dsh,v)
assert.equal(mf.version,phase==='old'?'1.3.0':'2.1.1')
assert.equal(boot.evaluatePluginCompatibility(mf,{},v),undefined)
for(const other of ['0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1'].filter(x=>x!==v)){
  const refusal=boot.evaluatePluginCompatibility(mf,{},other);assert(refusal&&!refusal.exempted)
}
const p=boot.loadProfileDirectory('qa',profile,installAnchor)
assert.deepEqual(p.skippedBundles,[])
const res=await boot.createRuntimeResolution({installAnchor,profile:p,home:process.env.DSH_HOME})
assert(res.localPackageNames.includes(name))
const compose=layers=>boot.composeEntries(layers.map(x=>x.patches),()=>{})
const native=compose(p.layers.filter(x=>x.packageName!==name))
const all=compose(p.layers)
assert.deepEqual(all.filter(x=>!['preset-fusion','fusion-editor'].includes(x.id)),native)
const factory='@deepseek-ai/dsh-agent-preset'
const configs=all.filter(r=>r.name===factory).map(r=>r.config)
assert.deepEqual(configs.map(x=>x.id).sort(),['chat','cordis','fusion','minimal','ptc','standard'])
const ctx=new Context();ctx.baseUrl=pathToFileURL(profile+path.sep).href
const warnings=[]
ctx.logger.exporter({levels:{default:2},export:({type,args})=>{if(type==='error'||type==='warn')warnings.push(args.map(String).join(' '))}})
await ctx.plugin(Loader)
ctx.loader.builtins.group=Group
ctx.provide('sessionProjections',{register:async()=>({stateOf:()=>null})})
await ctx.plugin(SystemPrompt,{personaPrefix:'QA_PARENT'})
await ctx.plugin((await import('@deepseek-ai/dsh-tools')).default)
await ctx.plugin(await import('@deepseek-ai/dsh-tool-registry-native'))
await ctx.plugin(connection)
const prompt=ctx.get('systemPrompt');prompt.variable('model',()=> 'fixture-model')
prompt.section({name:'tool:policy',order:501,text:'QA_TOOL_POLICY'})
prompt.context({name:'workspace',order:10,text:'QA_RUNTIME'})
const owner=await new Promise(resolve=>ctx.inject(['loader','systemPrompt','connection'],c=>{resolve(c)}))
const reg=new AgentPresetRegistry(owner,{})
const disposers=[]
for(const cfg of configs)disposers.push(await reg.register(cfg))
const scope=id=>reg.definitions.get(id).generation.key
const text=async id=>renderPrompt(await prompt.assemble({scope:scope(id)}))
assert((await text('fusion')).includes(marker),'legacy literal preserved')
assert(!(await text('standard')).includes(marker),'stock mode does not inherit personal file')
assert.equal(orig.compare(fs.readFileSync(file)),0)
let bridge
try{
  if(phase==='new'){
    const adapter=await import(pathToFileURL(path.join(installed,'host/adapter.mjs')).href)
    // Bridge uses real runtime path resolution and real stock declarations.
    const host=Object.create(owner);Object.defineProperty(host,'agentPresets',{value:reg})
    bridge=adapter.createHostBridge(host)
    assert(await bridge.initialized,'native base compatibility')
    const api=owner.connection.fetch
    const unregister=api.register({path:adapter.API_PATH,methods:['POST'],requestBody:'streaming',fetch:req=>bridge.fetch(req)})
    const route=owner.connection.createSharedFetchHandler('/api')
    const request=(body)=>new Request('http://localhost'+adapter.API_PATH,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
    const ownerPeer=owner.connection.createPeer({principal:{kind:'owner'}})
    const nonOwner={principal:{kind:'not-owner'}}
    const denied=await route.fetch(request({action:'list',payload:{}}),nonOwner);assert.equal(denied.status,403)
    const call=async(action,payload={})=>{const r=await route.fetch(request({action,payload}),ownerPeer);assert.equal(r.status,200);return r.json()}
    const catalog=await call('catalog');assert(catalog.ok)
    assert.deepEqual(catalog.data.baseModes.map(r=>r.id).sort(),['chat','cordis','fusion','minimal','ptc','standard'])
    const bad=await call('create',{config:{overrides:{'agent-instructions':false}}});assert.equal(bad.ok,false)
    const one=await call('create',{config:{name:'SYNTHETIC_ONE',baseMode:'fusion',style:'codex',promptMode:'append',prompt:'ONE_LITERAL {{model}}',overrides:{'tool-web':false}}});assert(one.ok,JSON.stringify(one))
    const two=await call('create',{config:{name:'SYNTHETIC_TWO',baseMode:'standard',style:'custom',promptMode:'replace',prompt:'TWO_LITERAL {{model}}'}});assert(two.ok)
    for(const baseMode of ['chat','cordis','ptc','minimal']){
      const added=await call('create',{config:{name:'SYNTHETIC_'+baseMode,baseMode,style:'custom'}})
      assert(added.ok)
      const derived=reg.definitions.get(added.data.id).config
      const original=reg.definitions.get(baseMode).config
      assert.deepEqual(derived.plugins.filter(r=>r.id!=='persona'),original.plugins.filter(r=>r.id!=='persona'))
      const view=await prompt.assemble({scope:scope(added.data.id)})
      assert(!view.sections.some(s=>s.complete===true))
      assert(renderContextSnapshot(view).includes('QA_RUNTIME'))
      assert((await call('delete',{id:added.data.id,expectedRevision:added.data.revision})).ok)
    }
    const id=one.data.id,id2=two.data.id
    assert(reg.definitions.has(id)&&reg.definitions.has(id2))
    let s1=await text(id),s2=await text(id2)
    assert(s1.includes('ONE_LITERAL {{model}}')&&!s1.includes('TWO_LITERAL')&&!s1.includes(marker))
    assert(s2.includes('TWO_LITERAL {{model}}')&&!s2.includes('ONE_LITERAL')&&!s2.includes(marker))
    assert(s1.includes('QA_TOOL_POLICY')&&s2.includes('QA_TOOL_POLICY'))
    const cfg=reg.definitions.get(id).config
    assert.equal(cfg.plugins.find(r=>r.id==='tool-web').disabled,true)
    assert.notEqual(cfg.plugins.find(r=>r.id==='agent-instructions').disabled,true)
    assert.equal(Object.keys(cfg.plugins.find(r=>r.id==='persona').config).join(','),'token')
    const rev=await call('update',{id,expectedRevision:one.data.revision,changes:{prompt:'UPDATED_LITERAL'}});assert(rev.ok)
    assert((await text(id)).includes('UPDATED_LITERAL'))
    const del=await call('delete',{id,expectedRevision:rev.data.revision});assert(del.ok)
    assert(!reg.definitions.has(id)&&reg.definitions.has(id2))
    await assert.rejects(()=>reg.resolve(id),/Unknown agent preset/)
    assert(!(await text('standard')).includes('TWO_LITERAL'))
    const tooLarge=await route.fetch(new Request('http://localhost'+adapter.API_PATH,{method:'POST',headers:{'content-type':'application/json'},body:'x'.repeat(adapter.MAX_BODY+1)}),ownerPeer);assert.equal(tooLarge.status,413)
    await ownerPeer.dispose();await unregister()
    await bridge.close();bridge=undefined
    // A fresh bridge reconstructs only the still-active stable id from isolated store.
    bridge=adapter.createHostBridge(host);assert(await bridge.initialized)
    assert(!reg.definitions.has(id)&&reg.definitions.has(id2));assert((await text(id2)).includes('TWO_LITERAL {{model}}'))
    assert.equal(orig.compare(fs.readFileSync(file)),0)
    console.log(JSON.stringify({v,phase,exactEngine:true,stockPreserved:true,preservedLegacy:true,realNativeRoster:true,authenticatedOwnerOnly:true,bodyLimit:true,literalPrompts:true,restartBridge:true,deleteNoFallback:true}))
  }else console.log(JSON.stringify({v,phase,exactEngine:true,preservedLegacy:true,stockPreserved:true}))
}finally{
  if(bridge)await bridge.close()
  for(const dispose of disposers.reverse())await dispose()
  await ctx.fiber.dispose()
}
