import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'
const src=fs.readFileSync(new URL('../host/client-wrapper.js',import.meta.url),'utf8')
const id='fusion-assistants-v2',list='sidebar.panellist',main='main',section='settings.section',shell='sidebar.settings'
function rig(custom={}){
 const rows=new Map(),effects=[],get=k=>rows.get(k)??[],decl={main:'keyed',[list]:'list'}
 rows.set(shell,custom.owner===false?[]:[{module:'@deepseek-ai/dsh-client-ui-settings-general',store:{}}])
 if(custom.collision)rows.set(custom.collision,[{options:{id,key:id},module:'another'}])
 let calls=0
 const slots={spec:k=>({scope:custom.scope??'root',kind:custom.bad===k?'single':decl[k]}),entriesOfSlot:get,
  inject:(k,fn)=>k===custom.absent?()=>{}:fn(),register:(o,c)=>{const r={options:o,component:c};rows.set(o.name,[...get(o.name),r]);return ()=>rows.set(o.name,get(o.name).filter(x=>x!==r))}}
 const ctx={get:()=>slots,effect:fn=>{effects.push(fn())}};let mod
 vm.runInNewContext(src,{window:{__ModuleLoader__:{load:r=>mod=r.factory(()=>({}))}},fetch(){calls++;throw Error()}})
 mod.apply(ctx)
 return {own:k=>get(k).filter(r=>!r.module),get,ctx,mod,stop:()=>effects.reverse().forEach(f=>f?.()),calls:()=>calls}
}
for(const [why,opt] of Object.entries({denied:{absent:'settings.launcher'},noMain:{absent:main},noList:{absent:list},foreignShell:{owner:false},badMain:{bad:main},badList:{bad:list},wrongScope:{scope:'session'},occupiedMain:{collision:main},occupiedIcon:{collision:list}})){
 test(why+': settings only; no custom button or network',()=>{const r=rig(opt);assert.equal(r.own(main).length,0);assert.equal(r.own(list).length,0);assert.equal(r.own(section).length,1);assert.equal(r.get('sidebar.session.action').length,0);assert.equal(r.calls(),0)})
}
test('same keyed page and list id/order, no DOM shortcut; repeated apply and disposal',()=>{const r=rig();r.mod.apply(r.ctx)
 assert.equal(r.own(main).length,1);assert.equal(r.own(main)[0].options.key,id);assert.equal(r.own(list).length,1);assert.equal(r.own(list)[0].options.id,id);assert.equal(r.own(list)[0].options.order,22)
 assert.equal(r.own(section).length,1);assert.equal(r.get('sidebar.session.action').length,0);r.stop();for(const k of [main,list,section])assert.equal(r.own(k).length,0);assert.equal(r.calls(),0)})
test('occupied settings id is not taken from another plugin',()=>{const r=rig({collision:section});for(const k of [list,main,section])assert.equal(r.own(k).length,0);assert.equal(r.calls(),0)})
