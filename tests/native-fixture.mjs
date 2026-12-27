// Test-only real native services. Uses fixed official package resolution and a new synthetic profile.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createRequire,registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
export async function nativeFixture({bundle,official,home}){
  const b=fs.realpathSync(bundle),vend=fs.realpathSync(official),base=fs.realpathSync(home)
  assert.equal(fs.realpathSync(os.homedir()),base,'use a synthetic HOME and USERPROFILE')
  const root=fs.mkdtempSync(path.join(base,'fusion-native-lab-')),profile=path.join(root,'profile'),anchor=path.join(vend,'dsh/package.json')
  const self=JSON.parse(fs.readFileSync(path.join(b,'package.json'))),id=self.name
  assert.equal(self.version,'2.3.0');assert(['@local/dsh-fusion-mode','dsh-fusion-mode'].includes(id))
  const req=createRequire(anchor),url=p=>pathToFileURL(p).href
  // Some standalone benchmark callers supply a loose bundle outside the host tree. This is a
  // test-only resolver for official packages from that exact tree. Never alters the plugin or a live profile.
  const h=registerHooks({resolve(s,c,next){
    if(s.startsWith('@deepseek-ai/')&&(c.parentURL??'').startsWith(url(b+path.sep)))return {url:url(req.resolve(s)),shortCircuit:true}
    return next(s,c)
  }})
  const load=async n=>import(url(req.resolve('@deepseek-ai/'+n)))
  const boot=await load('dsh-app-boot'),{Context}=await load('cordis'),{Loader,Group}=await load('cordis-plugin-loader')
  const {SystemPrompt}=await load('dsh-system-prompt'),{AgentPresetRegistry}=await load('dsh-agent-preset-registry'),connection=await load('dsh-client-connection')
  const {parseEntryYaml}=await load('cordis-plugin-include'),adapter=await import(url(path.join(b,'host/adapter.mjs')))
  const svc=await import(url(path.join(b,'host/compat.mjs')));svc.readInstallation(self,JSON.parse(fs.readFileSync(path.join(b,'host/target.json'))))
  boot.initProfile(profile,['@deepseek-ai/dsh-web-app',id])
  const pf=path.join(profile,'package.json'),pm=JSON.parse(fs.readFileSync(pf));pm.dependencies[id]=self.version;fs.writeFileSync(pf,JSON.stringify(pm))
  const sl=path.join(profile,'node_modules',...id.split('/'));fs.mkdirSync(path.dirname(sl),{recursive:true});fs.symlinkSync(b,sl,'junction')
  const vs=path.join(profile,'node_modules','@deepseek-ai');fs.mkdirSync(path.dirname(vs),{recursive:true});fs.symlinkSync(vend,vs,'junction')
  const ctx=new Context();ctx.baseUrl=url(profile+path.sep);ctx.logger.exporter({levels:{default:0},export(){}})
  await ctx.plugin(Loader);ctx.loader.builtins.group=Group
  ctx.provide('profileContext',{name:'fusion-native-lab',dir:profile,installAnchor:anchor})
  for(const mod of ['dsh-session-data-persisted','dsh-session-projection','dsh-agent','dsh-tools'])await ctx.plugin((await load(mod)).default)
  await ctx.plugin(await load('dsh-tool-registry-native'))
  await ctx.plugin(SystemPrompt,{personaPrefix:'SYNTHETIC_NATIVE_PARENT'});await ctx.plugin(connection)
  await ctx.plugin(AgentPresetRegistry,{});const reg=ctx.get('agentPresets');assert(reg instanceof AgentPresetRegistry)
  const stock=[]
  for(const which of svc.STOCK_IDS){
    const raw=fs.readFileSync(path.join(vend,'dsh-web-app','presets',which+'.patch.yml'),'utf8')
    const cfg=parseEntryYaml(raw)[0].insert[0].config;stock.push(await reg.register(cfg))
  }
  const conn=ctx.get('connection'),route=conn.createSharedFetchHandler('/api'),peer=conn.createPeer({principal:{kind:'owner'}})
  let fiber
  const start=async()=>{assert(!fiber);fiber=ctx.plugin(adapter);await fiber
    const probe=await (await fetchOwner({action:'catalog',payload:{}})).json();assert(probe.ok,JSON.stringify(probe));assert.equal(probe.data.baseModes.length,6)}
  const stop=async()=>{if(fiber){await fiber.dispose();fiber=undefined}}
  const fetchOwner=(body,principal=peer)=>route.fetch(new Request('http://localhost'+adapter.API_PATH,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),principal)
  const count=()=>[...reg.definitions.keys()].filter(key=>!svc.STOCK_IDS.includes(key)&&key!=='fusion').length
  return {ctx,reg,conn,route,peer,adapter,load,start,stop,fetchOwner,count,version:boot.getDshRuntimeVersion(),async close(){
    try{await stop();await peer.dispose();for(const d of stock.reverse())await d();await ctx.fiber.dispose()}
    finally{h.deregister();for(const [ln,dest] of [[sl,b],[vs,vend]])if(fs.lstatSync(ln).isSymbolicLink()&&fs.realpathSync(ln)===dest)fs.rmdirSync(ln)}
  }}
}
