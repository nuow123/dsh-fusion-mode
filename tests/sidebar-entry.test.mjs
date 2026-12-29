// Fast negative/lifecycle checks for unknown, shadowed and unloaded hosts.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'
const wrapper=fs.readFileSync(new URL('../host/client-wrapper.js',import.meta.url),'utf8')
const seat='sidebar.settings',section='settings.section',sessionAction='sidebar.session.action',id='fusion-assistants-v2'
function rig({kind='hoc',module='@deepseek-ai/dsh-client-ui-settings-general',ambiguous=false,allow=true,store={},preoccupied=false}={}){
 const rows=new Map(),shell={module,store},calls=[],effects=[],shells=ambiguous?[shell,shell]:[shell]
 rows.set(seat,shells);if(preoccupied)rows.set(sessionAction,[{options:{id},component:()=>null,module:'other'}])
 const get=k=>rows.get(k)??[]
 const slots={spec:k=>({scope:'root',kind:k===seat?'single':kind}),entriesOfSlot:get,getVersion:()=>1,subscribe:()=>()=>{},
  inject:(k,fn)=>k==='settings.launcher'&&!allow?()=>{}:fn(),
  register:(options,component)=>{const r={options,component,module:'@local/dsh-fusion-mode',store:options.store}
   rows.set(options.name,[...get(options.name),r]);return()=>rows.set(options.name,get(options.name).filter(x=>x!==r))}}
 const React={createElement:(type,props,...kids)=>({type,props,kids}),useSyncExternalStore:(_f,get)=>get()}
 const ctx={get:()=>slots,effect:fn=>{const off=fn();effects.push(off);return off}}
 let mod;const window={__ModuleLoader__:{load:r=>mod=r.factory(()=>React)}}
 vm.runInNewContext(wrapper,{window,fetch:()=>{throw Error('unexpected network')}})
 mod.apply(ctx)
 const entry=()=>get(sessionAction).find(r=>r.module==='@local/dsh-fusion-mode')
 const button=(wide=true,open=false,actions={openSection:s=>calls.push(s)})=>{
   const row=entry()?.component({children:'native-new',wide,actions,useStore:fn=>fn({open})})
   if(!row)return
   assert.equal(row.kids[0],'native-new')
   return row.kids[1].type(row.kids[1].props)
 }
 return {get,rows,ctx,mod,entry,button,calls,effects,shell}
}
for(const [label,opts] of [['denied shell',{allow:false}],['substitute module',{module:'other'}],['ambiguous owner',{ambiguous:true}],['absent handle',{store:null}],['changed session slot kind',{kind:'single'}],['another owner already occupies our id',{preoccupied:true}]]){
 test(label+': editor remains in native settings; no extra button or external request',()=>{const r=rig(opts);assert.equal(r.get(section).length,1);assert.equal(r.entry(),undefined);assert.deepEqual(r.calls,[])})
}
test('shared handle, exact section, narrow semantics, inert while already open',()=>{
 const r=rig();assert.equal(r.entry().store,r.shell.store);assert.equal(r.button().type,'button')
 assert.equal(r.button(false).props.title,'融合助手设置');assert.equal(r.button(false).kids.at(-1),null)
 assert.equal(r.button(true,true).props.disabled,true);r.button(true,true).props.onClick();assert.deepEqual(r.calls,[])
 r.button().props.onClick();assert.deepEqual(r.calls,[id]);assert.equal(r.button(true,false,{}),null)
})
test('do not invoke a stale or shadowed shell, or an editor no longer present',()=>{
 const r=rig(),stale=r.button();r.rows.set(seat,[{module:'other',store:r.shell.store}])
 stale.props.onClick();assert.deepEqual(r.calls,[]);assert.equal(r.button(),null)
 r.rows.set(seat,[r.shell]);r.rows.set(section,[]);stale.props.onClick();assert.deepEqual(r.calls,[])
})
test('repeated apply in same native context preserves one editor/entry',()=>{
 const r=rig();r.mod.apply(r.ctx);assert.equal(r.get(section).length,1);assert.equal(r.get(sessionAction).length,1)
})
