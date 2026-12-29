// Isolated fixture: unmodified DSH client bundles, original SidebarRoot/SettingsRoot/SettingsPanel,
// SlotCore seat arbitration + the components registered by their real apply(). Synthetic host
// services, effect/snapshot-store adapter and React outlet. No login, model, or real profiles.
import assert from 'node:assert/strict'
import vm from 'node:vm'
import crypto from 'node:crypto'
const pins={
 '0.3.0-rc.4':['27591152bffc04bc9735157e587dd2adef3e05b7eace6c901ff5d0cc4c77df0a','ddd34109c3a032fde8fef4ce24a6e02cb01f045650ec9f55cd68ce305e646c2e'],
 '0.3.0-rc.5':['209e6e63cace650c4ab34d38e697a8e1a65208d51eed753aa70e0dd28dece6e0','ddd34109c3a032fde8fef4ce24a6e02cb01f045650ec9f55cd68ce305e646c2e'],
 '0.4.0-alpha.1':['f71caebbda939e57b9a0fecf975a00f571ba911e702c5b841a3780d9b6c25958','13aa717fe2355192b436cb5c4f1188804ef189c568929772ae7c43ce8132935c'],
 '0.4.0-rc.1':['8a61029a67f451502559680cc3b5e15431f459fff4e225f31ac2b55ddc3f9944','b9cfc9104429db79a671dc1adbf0766a2c41771e022d1cd9626c339c182e83e2']
}
export const rc1PanelPins={
 'dsh-client-ui-settings-general/lib/client.js':'26dc34e74d2d2413b041956eb36293f08f4f017c7cdb26713a70701f49a0ee9f'}
export function surfaceAssets({version,officialFile,add,js,built,identity}){
 const locked=pins[version];assert(locked)
 const css=[],sha=t=>crypto.createHash('sha256').update(t).digest('hex')
 function record(source){let r;vm.runInNewContext(source,{window:{__ModuleLoader__:{load:x=>{r=x}}}},{timeout:2500});assert(r);return r}
 for(const [pkg,expected] of [['theme',locked[1]],['primitives',null],['sidebar',locked[0]],['slots','efab6cca5a9fd7f66e4f60087b5bc59dc635f172a13a134449907afde78465a1'],['settings-general',null],['entry-customization',version==='0.4.0-rc.1'?'1d57371b633e66b61e82b0222781368603203b8c7b139bbd5e7b42860d989906':null]]){
  const src=officialFile('dsh-client-ui-'+pkg+'/lib/client.js');if(expected)assert.equal(sha(src),expected,pkg)
  if(!['theme','primitives'].includes(pkg)){const path='/native-'+pkg+'.js';add(path,src);js.push(path)}
  const r=record(src)
  for(const [path,item] of Object.entries(r.meta?.().stylesheets??{})){
   if(pkg==='theme'&&!['base.css','design-platform.css','focus.css','corner-shape.css'].some(x=>path.endsWith('/'+x)))continue
   if(pkg==='primitives'&&!['Button.module.css','Tooltip.module.css','ConnectionIndicator.module.css','ShortcutKeys.module.css'].some(x=>path.endsWith('/'+x)))continue
   const sheet=item.text({asset:()=>{throw Error('Unexpected asset in locked CSS '+path)}})
   if(!/url\(/i.test(sheet))css.push(sheet)
  }
 }
 const layout=officialFile('dsh-client-ui-layout/lib/client.js')
 if(version==='0.4.0-rc.1')assert.equal(sha(layout),'cd9341e6ee451ae41d0f415bfdd46678b6c74f86ee90815c195e5e49e9751242')
 const from=layout.indexOf('function MainPanel('),to=layout.indexOf('function RightbarColumn(',from)
 assert(from>=0&&to>from&&layout.slice(from,to).includes('entryKey:panelId'))
 add('/main.js', "(()=>{const react_jsx_runtime=qaReq('react/jsx-runtime'),AppFrame_module_css_default={mainPanel:'qa-native-main'};"+layout.slice(from,to)+";window.qaMain=MainPanel})()");js.push('/main.js')

 css.push('body{margin:0;background:var(--dsw-alias-bg-base,Canvas);font:14px var(--dsw-font-family,system-ui);color:var(--dsw-alias-label-primary,CanvasText)}#app{min-height:100vh}#demo-frame{display:flex;height:100vh}#demo-side{position:relative;flex:none;display:flex;background:var(--dsw-alias-bg-layer-1,Canvas);border-inline-end:1px solid var(--dsw-alias-border-l2,ButtonFace)}#demo-side>div{height:100%}#demo-space{overflow:auto;display:block;text-align:start;flex:1;min-width:0;color:var(--dsw-alias-label-secondary,GrayText);padding:12px}#demo-space strong{font-size:18px;color:var(--dsw-alias-label-primary,CanvasText)}#demo-space p{font-size:13px}#demo-side [data-slot="sidebar.footer.action"]{display:flex;min-width:0}')
 add('/fixture.css',css.join('\n'),'text/css;charset=utf-8')
 add('/boot.js','('+bootSurface.toString()+')('+JSON.stringify(identity)+')')
}

function bootSurface(identity){
 const React=qaReq('react'),h=React.createElement,dom=qaReq('react-dom/client')
 const Portal=({children})=>qaReq('react-dom').createPortal(children,document.getElementById('qa-overlays'))
 const native='@deepseek-ai/dsh-client-ui-',core=new (qaReq(native+'slots').SlotCore)()
 const no=()=>{},bag=()=>{const a=[];return {add:f=>{if(typeof f==='function')a.push(f);return f},stop:()=>{for(const f of a.splice(0).reverse())f()}}}
 const scopes=new Map(),locale=new Map(),handles=new WeakMap(),services=new Map()
 let currentScope,settingsCtx,fold=()=>{},gates=true,permissionCb,permissionOff,sidebarCtx
 const store=window.qaStores
 const snap=store.createSnapshotStore
 const sessions=snap({byId:{}}),shortcuts=snap([]),panelInfo=snap({activePanelId:null})
 const text=(ns)=>(k,vars={})=>(locale.get(ns)?.[k]??({'brand.localBuild':'DSH · 隔离预览','brand.name':'DSH'}[k])??k).replace(/\{(\w+)\}/g,(_,v)=>vars[v]??v)
 function effect(fn){
  const parent=currentScope,local=bag();currentScope=local
  try{const ret=fn();if(ret?.[Symbol.iterator]){for(const f of ret)local.add(f)}else local.add(ret)}
  catch(e){local.stop();throw e}finally{currentScope=parent}
  return parent?.add(local.stop)??local.stop
 }
 function ctxFor(module){
  const life=bag();scopes.set(module,life)
  const slots={getVersion:k=>core.getVersion(k),subscribe:(k,f)=>core.subscribe(k,f),spec:k=>core.specDynamic(k),
   entries:k=>core.entries(k),entriesOfSlot:k=>core.entriesOfSlot(k),register:(o,C)=>effect(()=>core.register({...o,module},C)),
   registerFactory:(o,C)=>effect(()=>core.registerFactory({...o,module},C)),
   inject:(k,fn)=>effect(()=>{
    let end,stamp,owner=currentScope
    const sync=()=>{const next=core.declarationEpoch(k);if(end&&next===stamp)return;end?.();end=null
     if(core.specDynamic(k)){const prev=currentScope;currentScope=owner;try{end=effect(fn);stamp=next}finally{currentScope=prev}}}
    const off=core.subscribeDeclaration(k,sync);sync();return()=>{off();end?.()}
   })}
  const reflect={provide:(name,value)=>{if(name!=='settingsNavigation')throw Error('unexpected service '+name)
   services.set(name,value);return ()=>{if(services.get(name)===value)services.delete(name)}}}
  const ctx={slots,reflect,inject:()=>{},get:k=>k==='slots'?slots:k==='connection'?{state:snap('connected'),reconnect:no}:undefined,
   effect,locale:{register:(ns,all)=>{locale.set(ns,all.zh);return()=>locale.delete(ns)},bind:text,subscribe:()=>no,getSnapshot:()=>({revision:0})},
   remote:{$host:{isLoopback:false}},remoteAccess:{whenAccess:(key,fn)=>{if(key!=='settings/describe')return;permissionCb=()=>withLifetime(life,fn);if(gates)permissionOff=permissionCb()}},
   shortcuts:{catalog:shortcuts,register:()=>no},layout:{toggleSidebar:()=>fold(),selectPanel:id=>{if(core.entriesOfSlot('main').some(r=>r.options.key===id))panelInfo.set({activePanelId:id})}},modules:{},sessions:{list:sessions}}
  return ctx
 }
 function withLifetime(life,op){const prev=currentScope;currentScope=life;try{return op()}finally{currentScope=prev}}
 function load(module){const ctx=ctxFor(module);withLifetime(scopes.get(module),()=>qaReq(module).apply(ctx));return ctx}
 core.register({name:'root',module:'fixture',children:{sidebar:{kind:'single',scope:'root'},main:{kind:'keyed',scope:'root'}}},()=>null)
 sidebarCtx=load(native+'sidebar');settingsCtx=load(native+'settings-general')
 load(native+'entry-customization')
 core.register({name:'main',key:'memory-keeper',module:'memory-fixture'},()=>h('p',null,'合成记忆面板'))
 core.register({name:'sidebar.panellist',id:'memory-keeper',order:21,label:()=>'记忆',module:'memory-fixture'},()=>h('span',null,'M'))
 let plug=load(identity)
 function rows(){return core.entriesOfSlot('settings.section').map(r=>({id:r.options.id,order:r.options.order??0,label:r.options.label?.()??r.options.id})).sort((a,b)=>a.order-b.order)}
 function useTick(k){return React.useSyncExternalStore(f=>core.subscribe(k,f),()=>core.getVersion(k))}
 function useSource(source,select){return select(React.useSyncExternalStore(source.subscribe,source.getSnapshot))}
 function entryProps(entry){return {t:text(entry.locale),renderSlot:render,renderFactorySlot:factory}}
 function render(name,p={},opts={}){return h(Outlet,{name,p,opts})}
 function factory(name,p){const f=core.factory(name);return f?h(f.component,{...p,renderSlot:render}):null}
 function Outlet({name,p,opts}){
  useTick(name)
  const entries=core.entriesOfSlot(name).filter(r=>(opts.only===undefined||r.options.id===opts.only)&&(opts.entryKey===undefined||r.options.key===opts.entryKey))
  if(!entries.length)return opts.fallback??opts.children??null
  if(name==='sidebar.session.action')return h('div',{'data-slot':name},entries.reduceRight((children,r)=>h(Entry,{r,name,p:{...p,children}}),opts.children))
  return h('div',{'data-slot':name},entries.map((r,i)=>h(Entry,{key:r.module+':'+(r.options.id??i),r,name,p})))
 }
 function Entry({r,name,p}){
  const props=entryProps(r)
  if(r.store){let s=handles.get(r.store);if(!s){s=r.store.create();handles.set(r.store,s)}
   props.useStore=sel=>useSource(s,sel);props.actions=s.actions}
  if(name==='sidebar'){
   const data=r.inject()
   Object.assign(props,{...data,useRemoteAccess:key=>key==='session/create',usePanelInfo:f=>useSource(panelInfo,f),
    usePanels:f=>useSource(data.hooks.panels,f),useEntryPins:f=>useSource(data.hooks.entryPins,f),useEntryActions:f=>useSource(data.hooks.entryActions,f),useShortcuts:f=>useSource(shortcuts,f)})
  }
  if(name==='sidebar.panellist.actions'){const d=r.inject();Object.assign(props,d,{usePluginNavigation:f=>useSource(d.hooks.pluginNavigation,f)})}
  if(name==='sidebar.toggle.badge')Object.assign(props,{useConnectionState:f=>f('connected'),useDesktopUpdate:f=>f({})})
  if(name==='sidebar.settings')Object.assign(props,{
   useSections:f=>{useTick('settings.section');return f(rows())},useConnectionState:f=>f('connected'),useDesktopUpdate:f=>f({}),useShortcuts:f=>f([]),
   useOnboardingSteps:f=>f([]),useSessions:f=>f({byId:{}}),useDocumentPortal:()=>Portal,reconnect:no,openDesktopUpdate:no})
  if(name==='settings.section'&&r.module!==identity)return h('p',null,'常规设置 · 合成内容')
  return h(r.component,{...props,...p})
 }
 function App(){const [collapsed,set]=React.useState(false);fold=()=>set(v=>!v)
  return h('div',{id:'demo-frame'},h('aside',{id:'demo-side'},render('sidebar',{collapsed,width:228,drawer:false,animating:false})),
   h('main',{id:'demo-space'},h(window.qaMain,{usePanelInfo:f=>useSource(panelInfo,f),renderSlot:render})))}
 // Explicit controls ONLY for the test's installation lifecycle and theme, never navigation.
 window.qaSurface={toggleTheme:v=>{document.documentElement.toggleAttribute('data-ds-dark-theme',v);document.body.toggleAttribute('data-ds-dark-theme',v)},
  duplicate:()=>withLifetime(scopes.get(identity),()=>qaReq(identity).apply(plug)),unload:()=>scopes.get(identity).stop(),reload:()=>{plug=load(identity)},
  deny:()=>{gates=false;permissionOff?.();permissionOff=undefined},allow:()=>{gates=true;permissionOff=permissionCb?.()},
  counts:()=>({main:core.entriesOfSlot('main').filter(r=>r.options.key==='fusion-assistants-v2').length,icon:core.entriesOfSlot('sidebar.panellist').filter(r=>r.options.id==='fusion-assistants-v2').length,shortcut:core.entriesOfSlot('sidebar.session.action').filter(r=>r.options.id==='fusion-assistants-v2').length,
  section:core.entriesOfSlot('settings.section').filter(r=>r.options.id==='fusion-assistants-v2').length})}
 dom.createRoot(document.getElementById('app')).render(h(App))
}
