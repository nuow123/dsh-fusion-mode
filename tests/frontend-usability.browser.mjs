// Isolated browser acceptance for Fusion UX. NO host/profile installation; actual pinned SettingsPanel
// function, real React + useModalLayer, a synthetic section registry and a real local createStore.
// node tests/frontend-usability.browser.mjs <official @deepseek-ai dir> <version> <browser exe> <new evidence dir>
import {surfaceAssets,rc1PanelPins} from './sidebar-native.fixture.mjs'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createStore,dataRootForHome} from '../backend/store.mjs'
const [official,version,browser,out,surfacePackage]=process.argv.slice(2), here=fileURLToPath(new URL('../',import.meta.url))
assert([official,browser,out].every(x=>x&&path.isAbsolute(x)));assert(!fs.existsSync(out),'evidence subdirectory must be new')
fs.mkdirSync(out,{recursive:true});const home=path.join(out,'isolated-home'),profile=path.join(out,'browser'),tmp=path.join(out,'temp')
for(const dir of [home,profile,tmp])fs.mkdirSync(dir)
const pins=JSON.parse(fs.readFileSync(path.join(here,'host/pins.json')))[version]??(surfacePackage&&version==='0.4.0-rc.1'?rc1PanelPins:null);assert(pins)
const hash=x=>crypto.createHash('sha256').update(x).digest('hex'), checked={}
const officialFile=rel=>{const b=fs.readFileSync(path.join(official,rel));checked[rel]=hash(b);if(pins[rel])assert.equal(checked[rel],pins[rel],rel);return b.toString('utf8')}
const extra={
 'dsh-client-ui-react/lib/client.rolldown-runtime.js':'d1b9cb2141643732e7f91b290df820f1db551f6fff4a10c8c751c499167f31f3',
 'dsh-client-ui-react/lib/client.react.js':'65e1fe578c8037ceda00a58b9a13478d65ae07a1a90aae73f17c09612e101c6e',
 'dsh-client-ui-react/lib/client.react-jsx-runtime.js':'cf4c3d5bb3ea9d8e2732771114ab76d5ac8a499bc7bc3da951cc84e3bab813a1',
 'dsh-client-ui-react/lib/client.react-dom.js':'4c86edb53556ac8d1684c2783bab214e7b017339b6609cb964f00131c2c6333e',
 'dsh-client-ui-react/lib/client.react-dom-client.js':'c02e1592ae1dfcff07120b435af4524e6c329af35f3f40a19b9443d7d6298bbe',
 'dsh-client-ui-primitives/lib/client.js':version==='0.4.0-rc.1'?'59ca580a8eee40c762f8c68e515f16ecbd3a451b860481681fcf59057ac4d8df':version==='0.4.0-alpha.1'?'c0ae0478f17132f784491c8d12c7fa302b2b5ed5ee413c645f557df7b83b5ed6':'61ee51dd5af12681961a3c2f7ad7d98596b721c663afb6682c0c3cb281213d2b'}
for(const rel of Object.keys(pins))officialFile(rel);for(const [rel,sha] of Object.entries(extra))assert.equal(hash(officialFile(rel)),sha,rel)
const shell=officialFile('dsh-client-ui-settings-general/lib/client.js')
const begin=shell.indexOf('function SettingsPanel('),end=shell.indexOf('function SettingsRoot(',begin);assert(begin>=0&&end>begin)
const panel=shell.slice(begin,end),map=shell.match(/SettingsRoot_module_css_default\s*=\s*(\{[^}]+\})/)[1]
assert(panel.includes('useModalLayer')&&panel.includes('settings.section.view')&&panel.includes('onClick:onClose'))
const source=fs.readFileSync(path.join(here,'frontend/client.js'),'utf8'),wrapper=fs.readFileSync(path.join(here,'host/client-wrapper.js'),'utf8')
const fromSource=wrapper.replace('/*__FUSION_EDITOR_BODY__*/',()=>source.replace('export function mountFusionEditor','function mountFusionEditor'))
const identity=surfacePackage?JSON.parse(fs.readFileSync(path.join(surfacePackage,'package.json'))).name:'@local/dsh-fusion-mode'
assert(['@local/dsh-fusion-mode','dsh-fusion-mode'].includes(identity))
const built=surfacePackage?fs.readFileSync(path.join(surfacePackage,'client.js'),'utf8'):fromSource
if(surfacePackage){assert(path.isAbsolute(surfacePackage));assert.equal(built,fromSource.replace('id:"@local/dsh-fusion-mode"','id:"'+identity+'"'))}
const assets=new Map(),add=(path,content,type='text/javascript; charset=utf-8')=>assets.set(path,[type,content])
const js=['/loader.js']
const lib='dsh-client-ui-react',files=['client.rolldown-runtime.js','client.react.js','client.react-jsx-runtime.js','client.react-dom.js','client.react-dom-client.js']
for(const name of files){const url='/react/'+name;add(url,officialFile(lib+'/lib/'+name));js.push(url)}
for(const [url,src] of [['/primitives.js','dsh-client-ui-primitives/lib/client.js']]){add(url,officialFile(src));js.push(url)}
const settingsSource="const react=qaReq('react'),react_jsx_runtime=qaReq('react/jsx-runtime'),_deepseek_ai_dsh_client_ui_primitives_client=qaReq('@deepseek-ai/dsh-client-ui-primitives');const SettingsRoot_module_css_default="+map+";const clsx=(...x)=>x.filter(Boolean).join(' '),navIcon=()=>null;"+panel+";window.SettingsPanel=SettingsPanel;"
add('/panel.js',settingsSource);add('/fusion.js',built);add('/boot.js','('+boot.toString()+')()')
add('/loader.js','('+loader.toString()+')()');js.push('/panel.js','/fusion.js','/boot.js')
add('/','<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Synthetic Fusion QA</title><link rel="stylesheet" href="/fixture.css"><body><main id="app"></main>'+js.map(src=>'<script src="'+src+'"></script>').join('')+'</body></html>','text/html;charset=utf-8')
add('/api/fusion-assistants-v2/editor.css',fs.readFileSync(path.join(here,'frontend/editor.css'),'utf8'),'text/css;charset=utf-8')
add('/fixture.css','body{font:15px system-ui;margin:15px}nav{display:flex;gap:4px}#app [data-shortcut-modal=settings]{border:1px solid;padding:10px}#app [role=presentation]>[aria-hidden=true]{height:14px;background:#ddd;cursor:pointer}button:focus-visible,summary:focus-visible{outline:3px solid #246}','text/css')
if(surfacePackage){
 js.splice(js.indexOf('/boot.js'),1)
 surfaceAssets({version,officialFile,add,js,built,identity});js.push('/boot.js')
 add('/','<!doctype html><html lang="zh-CN" data-platform="windows"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fusion isolated component acceptance</title><link rel="stylesheet" href="/fixture.css"><body><div id="app"></div><div id="qa-overlays"></div>'+js.map(src=>'<script src="'+src+'"></script>').join('')+'</body></html>','text/html;charset=utf-8')
}
const baseCatalog=[{id:'fusion',label:'融合',rows:[{id:'tool-web',label:'Web',defaultEnabled:true,mutable:true},{id:'agent-instructions',label:'项目指令',defaultEnabled:true,mutable:false}]},{id:'standard',label:'标准',rows:[]}]
const backend=createStore({root:dataRootForHome(home),catalog:baseCatalog}),dispatch=(action,payload={})=>{const r=backend.dispatch({action,payload});assert(r.ok,action+':'+r.error?.code);return r.data}
const config=(name)=>({name,description:'base description',style:'fusion',baseMode:'fusion',promptMode:'append',prompt:'base prompt',overrides:{}})
const A=dispatch('create',{config:config('Amber One')}),B=dispatch('create',{config:config('Blue Two')})
const calls=[],checks=[],shots=[],dpi=[],focusTrace={},dialogs=[];let held=null,release=false
const server=http.createServer(async(req,res)=>{try{
 assert.equal(req.headers.host,'127.0.0.1:'+server.address().port)
 const send=(type,data,status=200)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','Permissions-Policy':'clipboard-write=(), clipboard-read=()', 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"});res.end(data)}
 if(req.method==='GET'&&assets.has(req.url))return send(...assets.get(req.url))
 if(req.method==='POST'&&req.url==='/api/fusion-assistants-v2'){let raw='';for await(const c of req){raw+=c;if(raw.length>524288)throw Error('over cap')}
  const msg=JSON.parse(raw);calls.push(msg.action);if(msg.action==='update'&&held){const gate=held;held=null;await gate}
  return send('application/json',JSON.stringify(backend.dispatch(msg)))}
 return send('text/plain','Not found',404)
 }catch{res.writeHead(400);res.end()}})
await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port,origin='http://127.0.0.1:'+port
const env={};for(const k of ['SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE','OS','NUMBER_OF_PROCESSORS','PATH'])if(process.env[k])env[k]=process.env[k]
Object.assign(env,{USERPROFILE:home,HOME:home,APPDATA:home,LOCALAPPDATA:home,TEMP:tmp,TMP:tmp,HTTP_PROXY:'http://127.0.0.1:9',HTTPS_PROXY:'http://127.0.0.1:9',NO_PROXY:'localhost,127.0.0.1'})
const log=fs.openSync(path.join(out,'browser.log'),'w')
const discoveryFile=path.join(profile,'DevToolsActivePort')
const proc=spawn(browser,['--headless=new','--disable-background-networking','--disable-sync','--disable-extensions','--disable-component-update','--no-first-run','--no-default-browser-check','--disable-quic','--disable-features=MediaRouter,OptimizationHints','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--window-size=1100,900','--user-data-dir='+profile,origin],{env,stdio:['ignore',log,log],windowsHide:true})
const exited=new Promise(resolve=>proc.once('exit',(code,signal)=>resolve({code,signal})))
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function wait(fn,n=180){let last;for(let i=0;i<n;i++){try{const x=await fn();if(x)return x}catch(e){last=e}await sleep(35)}throw Error('wait timed out: '+String(last?.message||''))}
let conn,cdpPort,browserVersion,success=false,failure,errorCount=0,consoleErrors=[],cdpURL
async function connection(url){const ws=new WebSocket(url);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});let id=0;const pending=new Map()
 ws.onmessage=(ev)=>{const msg=JSON.parse(ev.data);if(msg.method==='Page.javascriptDialogOpening')dialogs.push(msg.params.type);if(msg.method==='Runtime.exceptionThrown'){errorCount++; consoleErrors.push(String(msg.params.exceptionDetails.exception?.description||msg.params.exceptionDetails.text).slice(0,420))}
 const p=pending.get(msg.id);if(!p)return;pending.delete(msg.id);clearTimeout(p.timer);msg.error?p.reject(Error(msg.error.message)):p.resolve(msg.result)}
 const call=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;const timer=setTimeout(()=>{pending.delete(key);reject(Error('CDP '+method+' timeout'))},4000);pending.set(key,{resolve,reject,timer});ws.send(JSON.stringify({id:key,method,params}))})
 return {call,ws}}
function loader(){
 const no=()=>{},snap=initial=>{let val=initial;const fs=new Set(),set=v=>{val=v;for(const f of [...fs])f()};return {getSnapshot:()=>val,set,update:fn=>{const copy=structuredClone(val);fn(copy);set(copy)},subscribe:fn=>(fs.add(fn),()=>fs.delete(fn))}}
 window.qaStores={createSnapshotStore:snap,defineStore:spec=>({spec,create(){const s=snap(spec.init()),actions=Object.fromEntries(Object.entries(spec.actions).map(([k,f])=>[k,(...args)=>s.update(d=>f(d,...args))]));return {...s,store:s,actions,clearPersisted:no}}})}
 const rows=new Map(),cache=new Map(),R='@deepseek-ai/dsh-client-ui-react'
 const aliases={'react':R+'/client.react.js','react/jsx-runtime':R+'/client.react-jsx-runtime.js','react-dom':R+'/client.react-dom.js','react-dom/client':R+'/client.react-dom-client.js'}
 window.__ModuleLoader__={load:r=>rows.set(r.id+(r.chunk?'/'+r.chunk:''),r)}
 window.qaReq=function get(id){id=aliases[id]||id;if(cache.has(id))return cache.get(id)
  if(id.endsWith('/client'))id=id.slice(0,-7)
  // Snapshot shim is not used by SettingsPanel/useModalLayer; unrelated chrome services are not provisioned.
  if(id==='@deepseek-ai/dsh-client-store')return window.qaStores
  const r=rows.get(id);if(!r)throw Error('missing fixture module '+id)
  const value=r.factory(name=>get(name.startsWith('./')?r.id+'/'+name.slice(2):name));cache.set(id,value);return value}
}
function boot(){
 const React=qaReq('react'),dom=qaReq('react-dom/client');let Fusion
 qaReq('@local/dsh-fusion-mode').apply({get:name=>name==='slots'?{inject:(_,f)=>f(),register:(_,C)=>{Fusion=C}}:null})
 const rows=[{id:'fusion-settings',label:'Fusion'},{id:'other',label:'Other'}]
 function App(){
  const [open,setOpen]=React.useState(true),[active,select]=React.useState('fusion-settings')
  const render=(name)=>name==='settings.close'?'Close':name==='settings.header'?'Fixture settings':null
  return React.createElement(React.Fragment,null,React.createElement('button',{id:'open',onClick:()=>{select('fusion-settings');setOpen(true)}},'Reopen'),open&&React.createElement(window.SettingsPanel,{activeId:active,rows,renderSlot:render,renderFactorySlot:(_,p)=>p.id==='fusion-settings'?React.createElement(Fusion):React.createElement('p',{id:'other'},'Other section'),onSelect:select,onClose:()=>setOpen(false)}))
 }
 dom.createRoot(document.getElementById('app')).render(React.createElement(App))
}
const q=id=>'[data-fusion="'+id+'"]',Q=JSON.stringify
const ev=async expression=>{const r=await conn.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
const one=(selector,expr='Boolean(n)')=>ev('(()=>{const n=document.querySelector('+Q(selector)+');return '+expr+'})()')
const visible=selector=>one(selector,'!!n&&!n.closest("[hidden]")')
const idle=()=>wait(()=>one(q('refresh'),'!!n&&!n.disabled'))
const active=()=>ev('document.activeElement?.dataset?.fusion')
const val=id=>one(q(id),'n?.value')
const textAt=sel=>one(sel,'n?.textContent||""')
const check=(label,value)=>{assert.ok(value,label);checks.push(label)}
async function focus(sel){assert(await one(sel,'!!n&&!!(n.focus(),document.activeElement===n)'),sel)}
async function click(sel){const p=await one(sel,'(()=>{if(!n||n.disabled||n.closest("[hidden]"))return null;n.scrollIntoView({block:"center"});const r=n.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');assert(p,'click '+sel);await conn.call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',clickCount:1});await conn.call('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1});await sleep(55)}
const ck=id=>click(q(id))
async function key(key,mods=0){const table={Tab:[9,'Tab'],Escape:[27,'Escape'],Enter:[13,'Enter'],ArrowDown:[40,'ArrowDown'],ArrowUp:[38,'ArrowUp'],Home:[36,'Home'],End:[35,'End'],' ':[32,'Space']};const [n,code]=table[key]
 for(const type of ['keyDown','keyUp'])await conn.call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n,modifiers:mods,...(key==='Enter'&&type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})});await sleep(45)}
async function input(id,v){const sel=q(id);await focus(sel);await one(sel,'(n.select(),true)');if(v.length)await conn.call('Input.insertText',{text:v});else await one(sel,'(n.value="",n.dispatchEvent(new Event("input",{bubbles:true})),true)');await sleep(32)}
async function select(id,value){await focus(q(id));await one(q(id),'(n.value='+Q(value)+',n.dispatchEvent(new Event("change",{bubbles:true})),true)');await sleep(30);await idle()}
async function shot(name){const r=await conn.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(r.data,'base64'));shots.push(name+'.png')}
const mutations=()=>calls.filter(x=>['create','update','restore','delete','copy','import'].includes(x)).length
const nav='nav button:nth-child(2)',fusionNav='nav button:nth-child(1)',closeSel='[role="dialog"] > div > button[class$="_close"]',mask='[role="presentation"] > [aria-hidden=true]'
async function verifySidebar(){
 const entry=q('sidebar-entry'),panel='[role="dialog"][data-shortcut-modal="settings"]',navCurrent=panel+' nav [aria-current=true]'
 const toggle='[data-sidebar-toggle]',close=panel+' button[class$="_close"]'
 const focusState=()=>ev('(()=>{const n=document.activeElement;return {element:n?.tagName,control:n?.dataset?.fusion||null,inPanel:!!n?.closest("[data-shortcut-modal=settings]")}})()')
 const counts=()=>ev('qaSurface.counts()'),call=n=>ev('qaSurface.'+n+'()')
 const ready=()=>wait(()=>one(entry,'!!n&&!n.disabled'))
 await ready()
 check('wide native sidebar has one labeled assistant button and no editor fetch',await textAt(entry)==='融合助手'&&await one(entry,'n.getAttribute("aria-label")==="融合助手设置"&&n.closest("[data-slot]")?.dataset.slot==="sidebar.session.action"')&&calls.length===0)
 await shot('01-sidebar-wide')
 await click(entry);await idle()
 check('only existing SettingsPanel opens directly on registered Fusion section',await textAt(navCurrent)==='融合助手'&&await ev('document.querySelectorAll('+Q(panel)+').length===1')&&await visible('.fe-grid'))
 check('opening performs only catalog/list reads and zero writes',calls.slice().sort().join(',')==='catalog,list'&&mutations()===0)
 await shot('02-settings-light')
 check('host-modal portal is outside the sidebar layout',await one(panel,'!!n.closest("#qa-overlays")&&!n.closest("aside")'))
 focusTrace.onOpen=await focusState()
 check('native dialog receives focus from direct sidebar entry',focusTrace.onOpen.inPanel)
 await ck('prompt-guide')
 const publicPath=await textAt(q('legacy-package-path'))
 check('legacy source link names the actual shipped neutral text and does not read any personal file',
  publicPath==='persona.zh.txt'&&fs.readFileSync(path.join(surfacePackage,publicPath),'utf8').trim()===dispatch('catalog').styles.find(s=>s.id==='fusion').text&&
  (await textAt('.fusion-editor')).includes('当前宿主的 Standard')&&calls.slice().sort().join(',')==='catalog,list')
 await ck('prompt-guide')
 const light=await one('.fe-section','[getComputedStyle(n).backgroundColor,getComputedStyle(n).color]')
 await ev('qaSurface.toggleTheme(true)')
 const dark=await one('.fe-section','[getComputedStyle(n).backgroundColor,getComputedStyle(n).color]')
 check('native light/dark tokens change card AND text colors',light[0]!==dark[0]&&light[1]!==dark[1])
 await shot('03-settings-dark')
 const layout=()=>ev('(()=>{const r=document.querySelector(".fusion-editor"),g=r.querySelector(".fe-grid");return {width:r.clientWidth,scroll:r.scrollWidth,columns:getComputedStyle(g).gridTemplateColumns.split(" ").length,overflow:[...r.querySelectorAll("button,input:not([type=file]),select,textarea")].filter(n=>n.offsetWidth&&n.getBoundingClientRect().right>r.getBoundingClientRect().right+1).length}})()')
 const initial=await layout();check('wide editor offers two columns when its container permits',initial.width>500&&initial.columns===2&&initial.overflow===0)
 await conn.call('Emulation.setDeviceMetricsOverride',{width:390,height:845,deviceScaleFactor:1,mobile:false})
 const small=await layout();check('390px viewport: single editor column without horizontal overflow',small.columns===1&&small.scroll<=small.width+1&&small.overflow===0)
 await ev('qaSurface.toggleTheme(false)');await shot('04-settings-narrow')
 await ck('go-create');check('legacy action focuses the existing creation form; no write or mode change',await active()==='create-name'&&mutations()===0)
 await conn.call('Emulation.setDeviceMetricsOverride',{width:320,height:720,deviceScaleFactor:1,mobile:false})
 await one(panel,'(n.querySelector(":scope > div[class$=_options]").scrollTop=0,true)')
 const min=await layout();check('320px viewport: all visible controls remain inside their editor',min.columns===1&&min.scroll<=min.width+1&&min.overflow===0)
 for(const scale of [1.25,1.5,2]){
  // CDP sets real backing pixels while the physical width is fixed at 1000; not Windows display settings.
  const width=Math.floor(1000/scale),height=Math.floor(900/scale)
  await conn.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:scale,mobile:false})
  await wait(async()=>await ev('devicePixelRatio')===scale&&await ev('innerWidth')===width)
  const geometry=await layout(),capture=await conn.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
  const png=Buffer.from(capture.data,'base64'),pixels=[png.readUInt32BE(16),png.readUInt32BE(20)]
  dpi.push({scale,css:[width,height],pixels,...geometry})
  check('scaled '+scale+'x: rendered pixel dimensions and all visible editor controls fit',
   Math.abs(pixels[0]-width*scale)<=1&&Math.abs(pixels[1]-height*scale)<=1&&geometry.scroll<=geometry.width+1&&geometry.overflow===0)
  if(scale===2){const label='06-settings-200.png';fs.writeFileSync(path.join(out,label),png);shots.push(label)}
 }
 await conn.call('Emulation.clearDeviceMetricsOverride')
 await click(close);await ready()
 focusTrace.afterFirstClose=await focusState()
 check('mouse close returns focus to its own sidebar opener',focusTrace.afterFirstClose.control==='sidebar-entry')
 const before=calls.length
 await click(toggle);await wait(()=>one(entry,'!!n&&!n.textContent&&n.classList.contains("fusion-shortcut-rail")'))
 await wait(()=>one(entry,'n.getBoundingClientRect().width===36'))
 check('collapsed rail keeps its 36px target, accessible name and tooltip',await one(entry,'n.title==="融合助手设置"&&n.getAttribute("aria-label")===n.title&&n.getBoundingClientRect().width===36'))
 await focus(entry);await conn.call('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'}]})
 await key('Tab',8);await key('Tab')
 check('keyboard can reach collapsed entry and see its high contrast focus',await active()==='sidebar-entry'&&await one(entry,'parseFloat(getComputedStyle(n).outlineWidth)>=2'))
 await conn.call('Emulation.setEmulatedMedia',{features:[]});await shot('05-sidebar-rail')
 await key('Enter');await idle();check('Enter on rail opens same exact section without a write',await textAt(navCurrent)==='融合助手'&&mutations()===0)
 await ck('assistant-'+A.id);await idle();await select('prompt-mode','complete')
 check('fourth mode selected with replacement warning',await val('prompt-mode')==='complete'&&await textAt('.fusion-editor').then(t=>t.includes('仅使用下方文字作为系统提示词')))
 await shot('08-complete')
 await input('description','仅用于界面验证')
 check('unsaved state is reflected in local badge and stable live region',await textAt('.fe-chip')==='有未保存更改'&&await one('.fe-status','n.dataset.state==="draft"')&&mutations()===0)
 // Exercise native navigation/close first (not an artificial history mutation).
 const other=panel+' nav button:not([aria-current=true])'
 await click(other)
 check('real host navigation stops a dirty draft and focuses Cancel',await visible('[role=alertdialog]')&&await active()==='cancel-confirm'&&await val('description')==='仅用于界面验证'&&mutations()===0)
 await key('Escape')
 check('Escape from discard confirmation does not close settings or save',!await visible('[role=alertdialog]')&&await visible(panel)&&await val('description')==='仅用于界面验证'&&mutations()===0)
 await click(close)
 check('reopened leave dialog describes the pending choice, makes safe action prominent and focuses it',
  await active()==='cancel-confirm'&&await one(q('cancel-confirm'),'n.classList.contains("fe-primary")')&&!await one(q('confirm'),'n.classList.contains("fe-primary")')&&
  (await textAt('.fe-status')).includes('请选择继续编辑或放弃并离开')&&!(await textAt('.fe-status')).includes('已取消'))
 await shot('07-unsaved-leave');await ck('cancel-confirm')
 check('canceling a native close preserves the dirty draft without a write',await visible(panel)&&await val('description')==='仅用于界面验证'&&mutations()===0)
 // Trigger an actual browser reload. Refuse to discard the synthetic dirty document.
 const initialDialogs=dialogs.length
 const reload=conn.call('Page.reload',{ignoreCache:true}).catch(e=>e)
 await wait(()=>dialogs.length>initialDialogs)
 assert.equal(dialogs[initialDialogs],'beforeunload');await conn.call('Page.handleJavaScriptDialog',{accept:false});assert(!(await reload instanceof Error))
 check('actual beforeunload dialog: cancel keeps the same unsaved data without a write',await val('description')==='仅用于界面验证'&&await visible(panel)&&mutations()===0)
 await ck('save');await idle()
 check('save feedback follows one confirmed mutation, no mode or session selection',mutations()===1&&calls.filter(a=>a==='update').length===1&&await textAt('.fe-chip')==='已保存'&&await textAt('.fe-status').then(x=>x.includes('已保存到本地')))
 await click(close);await ready()
 focusTrace.afterKeyboardOpenClose=await focusState()
 check('keyboard-opened collapsed sidebar entry regains focus after close',focusTrace.afterKeyboardOpenClose.control==='sidebar-entry')
 await call('duplicate');check('repeated apply has one shortcut and one settings row',(await counts()).shortcut===1&&(await counts()).section===1)
 await call('deny');await wait(async()=>!await visible(entry));check('revoking synthetic settings capability removes shortcut with shell',!await visible(entry)&&!await visible(panel))
 await call('allow');await ready();await click(entry);await idle();check('newly authorized shell gets a working shortcut',await textAt(navCurrent)==='融合助手')
 await click(close);await call('unload');await wait(async()=>!await visible(entry))
 check('unload removes both contributions and native Settings remains available',(await counts()).shortcut===0&&(await counts()).section===0&&await visible('[data-slot="sidebar.settings"] button'))
 await call('reload');await ready();await click(entry);await idle()
 check('remount opens one existing shell and preserves previously saved synthetic data',await textAt(navCurrent)==='融合助手'&&(await counts()).shortcut===1&&dispatch('get',{id:A.id}).config.description==='仅用于界面验证')
 // Different from plugin unload/remount: discard transient JS heap via an actual clean full document reload.
 const oldDoc=await ev('performance.timeOrigin'),oldDialogCount=dialogs.length
 await conn.call('Page.reload',{ignoreCache:true})
 await wait(async()=>await ev('performance.timeOrigin')!==oldDoc);await ready()
 await click(entry);await idle();await ck('assistant-'+A.id);await idle()
 check('full document reload returns to the saved assistant with zero duplicate writes',oldDialogCount===dialogs.length&&await val('description')==='仅用于界面验证'&&await textAt('.fe-chip')==='已保存'&&mutations()===1)
 check('no navigation operation changed mode, permissions, or wrote another record',mutations()===1&&calls.slice(before).every(a=>['list','catalog','get','update'].includes(a)))
}
let permissionsSummary
try{
 // Read only this newly created profile's discovery file. Do not pre-reserve
 // a port (TOCTOU), attach to an existing browser, or relax its sandbox/policies.
 const [portText,wsPath]=await wait(()=>{if(!fs.existsSync(discoveryFile))return false
  const [p,endpoint]=fs.readFileSync(discoveryFile,'utf8').trim().split(/\r?\n/)
  return /^\d+$/.test(p)&&+p>0&&+p<65536&&/^\/devtools\/browser\/[0-9a-f-]+$/i.test(endpoint)?[p,endpoint]:false},450)
 cdpPort=Number(portText);await wait(async()=>{const r=await fetch('http://127.0.0.1:'+cdpPort+'/json/version',{signal:AbortSignal.timeout(500)});return r.ok},120)
 const meta=await (await fetch('http://127.0.0.1:'+cdpPort+'/json/version')).json();browserVersion=meta.Browser;cdpURL=meta.webSocketDebuggerUrl;assert.equal(cdpURL,'ws://127.0.0.1:'+cdpPort+wsPath)
 const target=await wait(async()=>(await(await fetch('http://127.0.0.1:'+cdpPort+'/json/list')).json()).find(x=>x.type==='page'&&x.url===origin+'/'))
 conn=await connection(target.webSocketDebuggerUrl);await conn.call('Runtime.enable');await conn.call('Page.enable')
 if(surfacePackage)await verifySidebar();else{await idle()
 check('original pinned SettingsPanel + React slot wrapper mounted',await textAt('.fusion-editor').then(x=>x.includes('正常切换设置栏目或关闭时会先询问')))
 await ck('prompt-guide');check('native settings exposes symbolic host path without open-directory permission',await textAt(q('legacy-path'))==='%USERPROFILE%\\.dsh-fusion-mode\\persona.md'&&!(await visible(q('preset-full'))))
 const beforeLocal=calls.length
 await conn.call('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'}]})
 await focus(q('copy-legacy'));await key('Tab',8);await key('Tab')
 check('forced colors: keyboard reaches file path copy and its outline is visible',await active()==='copy-legacy'&&await ev("matchMedia('(forced-colors: active)').matches && parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=2"))
 check('native clipboard policy denies write before testing fallback',await ev("!!document.featurePolicy && !document.featurePolicy.allowsFeature('clipboard-write')"))
 await key('Enter');await wait(async()=>await textAt('.fe-status').then(s=>s.includes('手动复制')))
 check('native clipboard refusal selects exact path without host request',await ev("String(getSelection())")===await textAt(q('legacy-path'))&&calls.length===beforeLocal)
 await conn.call('Emulation.setEmulatedMedia',{features:[]})


 await ck('show-preset');check('native settings shows complete package-owned Fusion template',await textAt(q('preset-full')).then(s=>s===fs.readFileSync(path.join(here,'persona.zh.txt'),'utf8').trim()))
 await ck('prompt-guide')
 check('clean section navigation not intercepted',!!(await click(nav),await visible('#other')));await click(fusionNav);await idle()
 await input('create-name','not on disk');await click(fusionNav);check('current native navigation item stays safe without extra dialog',!(await visible('[role=alertdialog]'))&&await val('create-name')==='not on disk')
 await click(nav);check('dirty create: native section click held with safe default',await active()==='cancel-confirm'&&!(await visible('#other')))
 const legacyKey=async k=>{for(const type of ['rawKeyDown','keyUp'])await conn.call('Input.dispatchKeyEvent',{type,key:k,code:k,windowsVirtualKeyCode:229,nativeVirtualKeyCode:229});await sleep(35)}
 await legacyKey('Escape');check('IME 229 Escape keeps explicit draft-discard dialog open with safe focus',await visible('[role=alertdialog]')&&await active()==='cancel-confirm'&&mutations()===0)
 await key('Tab');check('confirmation Tab goes to explicit discard',await active()==='confirm');await key('Tab',8);check('Shift-Tab returns to safe cancel',await active()==='cancel-confirm')
 await key('Escape');check('Escape cancels inline prompt and retains draft',!await visible('[role=alertdialog]')&&await val('create-name')==='not on disk')
 await click(closeSel);check('native close is held',await visible('[role=alertdialog]'));await ck('cancel-confirm');await click(mask);check('backdrop is held',await visible('[role=alertdialog]'));await ck('cancel-confirm')
 await focus(q('create-name'));await key('Escape');check('real Escape guarded before native modal dismissal',await visible('[role=alertdialog]')&&await active()==='cancel-confirm')
 await shot('leave-guard');await ck('cancel-confirm')
 await click(nav);await ck('confirm');check('explicit discard resumes only the selected section',await visible('#other')&&!await visible('.fusion-editor'));await click(fusionNav);await idle()
 check('discard did not create or persist the draft',await val('create-name')===''&&mutations()===0&&dispatch('list').assistants.length===3)
 await focus(q('assistant-fusion'));await key('End');const end=await active();check('End moves focus without editing',end?.startsWith('assistant-')&&end!=='assistant-fusion'&&await one(q('assistant-fusion'),'n.getAttribute("aria-pressed")==="true"'))
 await legacyKey('Home');check('legacy IME navigation preserves roster focus',await active()===end)
 await key('Home');check('Home returns focus',await active()==='assistant-fusion')
 await key('ArrowDown');const next=await active();await key('Enter');await idle();check('Enter selects exact focused assistant; async read restores focus',await active()===next&&await one(q(next),'n.getAttribute("aria-pressed")==="true"'))
 await input('assistant-filter','AMBER');check('case insensitive filtering leaves one result without a write',await visible(q('assistant-'+A.id))&&!await visible(q('assistant-'+B.id))&&mutations()===0)
 await focus(q('assistant-'+A.id));await key(' ');await idle();check('Space activates filtered assistant',await val('name')==='Amber One')
 await ck('edit-prompt');await select('prompt-mode','replace');await ck('prompt-guide');await ck('effective-toggle');const m0=mutations()
 await focus(q('prompt'));await one(q('prompt'),'(n.select(),true)')
 await ev("window.a2Comps=[];for(const t of ['compositionstart','compositionend'])document.addEventListener(t,()=>window.a2Comps.push(t),true)")
 await conn.call('Input.imeSetComposition',{text:'草稿',selectionStart:2,selectionEnd:2})
 await conn.call('Input.insertText',{text:'中文草稿{{model}}<example>'});await sleep(80)
 check('CDP Chinese composition stays in prompt, updates only literal local preview, no mutation',await ev("window.a2Comps.includes('compositionstart')&&window.a2Comps.includes('compositionend')")&&await active()==='prompt'&&await textAt(q('effective')+' pre')==='中文草稿{{model}}<example>'&&await val('prompt')==='中文草稿{{model}}<example>'&&mutations()===m0)
 await ck('prompt-guide');await ck('discard');await ck('confirm');await idle()
 await ck('hide-prompt')


 await select('style','codex');check('select rerender retains control focus',await active()==='style')
 await select('style','fusion');await input('description','local changed');await ck('edit-prompt');await input('prompt','local text');await input('name','shared edit')
 await input('assistant-filter','no match');check('empty results retain dirty edit and a live count',await textAt(q('filter-count')).then(x=>x.includes('没有匹配项'))&&await val('description')==='local changed'&&await val('name')==='shared edit')
 await input('assistant-filter','');await click(q('assistant-'+B.id));await idle();await click(q('assistant-'+A.id));await idle();await ck('edit-prompt');check('selection preserves assistant-specific dirty draft',await val('name')==='shared edit'&&await val('prompt')==='local text')
 const prior=dispatch('get',{id:A.id})
 dispatch('update',{id:A.id,expectedRevision:prior.revision,changes:{...prior.config,name:'shared edit',description:'disk changed',style:'codex'}})
 const m=mutations();await ck('compare-disk');await idle();const diff=q('disk-diff')
 check('on-demand disk read performs zero writes and prevents stale save',mutations()===m&&await one(q('save'),'n.disabled'))
 const label=field=>textAt(diff+' [data-diff-field="'+field+'"] summary')
 check('three-way distinguishes both same, conflicting, local-only, disk-only', (await label('name')).includes('双方改成相同值')&&(await label('description')).includes('双方改成不同值')&&(await label('prompt')).includes('仅草稿变更')&&(await label('style')).includes('仅磁盘变更'))
 await click(diff+' [data-diff-field=description] summary')
 check('three columns expose exact original, draft and current only',JSON.stringify(await one(diff+' [data-diff-field=description]','[...n.querySelectorAll("pre")].map(x=>x.textContent)'))===JSON.stringify(['base description','local changed','disk changed']))
 await shot('three-way');await input('description','new local edit');check('editing invalidates previously displayed disk snapshot',!await visible(diff))
 await ck('discard');check('destructive confirmation defaults to Cancel',await active()==='cancel-confirm');await key('Escape');check('cancel returns focus to opener',await active()==='discard')
 await ck('discard');await ck('confirm');await idle();check('explicit discard rereads without writes',await val('description')==='disk changed'&&mutations()===m)
 const rev=dispatch('get',{id:A.id});dispatch('update',{id:A.id,expectedRevision:rev.revision,changes:{...rev.config,prompt:'version three',description:'version three description'}})
 await ck('refresh');await idle();await ck('history-1');await idle();check('history preview compares read-only to saved baseline',await visible(q('history-diff'))&&await textAt(q('history-diff')).then(x=>x.includes('version three description'))&&mutations()===m)
 await select('history-reference','2');const hd=q('history-diff')
 check('any two historical versions compared independently of current',await one(hd+' [data-diff-field=description]','JSON.stringify([...n.querySelectorAll("pre")].map(x=>x.textContent))')===JSON.stringify(['disk changed','base description'])&&(await val('history-reference'))==='2'&&mutations()===m)
 await click(hd+' [data-diff-field=description] summary');await shot('history-diff')
 await ck('close-preview');await idle();await input('description','test re-read');await ck('compare-disk');await idle()
 await ck('discard');await ck('confirm');await idle();check('confirmed reread clears stale comparison pane',!await visible(q('disk-diff')))
 await input('description','explicit-save')
 held=new Promise(resolve=>release=resolve);await ck('save');await wait(()=>calls.at(-1)==='update')
 await click(nav);check('navigation while write in flight stays put and does not repeat it',await visible('.fusion-editor')&&!await visible('[role=alertdialog]')&&mutations()===m+1)
 release();await idle();check('one explicit save only',dispatch('get',{id:A.id}).config.description==='explicit-save'&&mutations()===m+1)
 await input('create-name','close-fragment');await click(closeSel);await ck('confirm');check('explicit native close clears only that mount',!await visible('[data-shortcut-modal=settings]'));await click('#open');await idle()
 check('new mount does not restore private drafts or use web storage',await val('create-name')===''&&await ev('!localStorage.length&&!sessionStorage.length&&!document.cookie')&&mutations()===m+1)
 await input('create-name','escape-discard');await key('Escape');await ck('confirm');check('Escape intent resumes native close only after consent',!await visible('[data-shortcut-modal=settings]'))
 await click('#open');await idle();await input('create-name','discard through backdrop');await click(mask);await ck('confirm')
 check('backdrop leaves only after explicit confirmation',!await visible('[data-shortcut-modal=settings]')&&mutations()===m+1)
 const sameName='同名合成助手', twins=['FIRST','SECOND'].map(marker=>dispatch('create',{config:{...config(sameName),promptMode:'replace',prompt:marker}}))
 await click('#open');await idle();await ck('prompt-guide')
 const uiWrites=mutations()
 for(const [idx,twin] of twins.entries()){
   await ck('assistant-'+twin.id);await idle()
   check('same display name resolves to its exact opaque record '+idx,await textAt(q('record-path'))==='%USERPROFILE%\\.dsh-fusion-mode\\assistants-v2\\'+twin.id+'.json'&&await val('name')===sameName&&!await visible(q('effective'))&&!await visible(q('prompt')))
   await ck('effective-toggle');check('explicit preview uses only selected saved assistant '+idx,await textAt(q('effective')+' pre')===twin.config.prompt&&(await textAt(q('effective'))).includes('已保存版本'))
 }
 check('same-name review remained read-only',mutations()===uiWrites)


 }
 check('no browser exception',errorCount===0);success=true
}catch(e){failure=String(e.stack||e);try{if(conn)await shot('failure')}catch{};process.exitCode=1}
finally{
 if(typeof release==='function')release()
 conn?.ws.close()
 if(cdpURL){try{const c=await connection(cdpURL);await Promise.race([c.call('Browser.close').catch(()=>{}),sleep(700)]);c.ws.close()}catch{}}
 let shutdown=await Promise.race([exited,sleep(4000).then(()=>null)]);if(!shutdown){proc.kill();shutdown=await exited}
 fs.closeSync(log);server.closeAllConnections();await new Promise(r=>server.close(r))
 const report={success,phase:!cdpPort?"browser-startup":!conn?"endpoint":"ui",dpi,focusTrace,dialogs,version,mode:surfacePackage?'native sidebar+settings with synthetic wiring':'settings panel',identity,node:process.version,browserVersion,assertions:checks.length,checks,calls,catalog:'synthetic limited, backend createStore actual',officialPins:Object.keys(pins).length,extraLockedPins:Object.keys(extra).length,additionalOfficialAssets:checked,settingsPanelFunctionSha256:hash(panel),builtClientSha256:hash(built),sourceSha256:hash(source),shots:listShots(),errors:consoleErrors,failure:failure||null,shutdown,loopbackHTTP:port,loopbackCDP:cdpPort,limits:'Component, not a logged-in full host, Desktop session, or assistive-technology certification; only supported user-driven navigation. No private profiles or external model.'}
 function listShots(){return Object.fromEntries(shots.map(n=>[n,hash(fs.readFileSync(path.join(out,n)))]))}
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({success,version,browserVersion,assertions:checks.length,failure,errors:consoleErrors,report:path.join(out,'result.json')}))
}
