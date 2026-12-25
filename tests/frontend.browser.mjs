// Isolated real browser + actual Fusion createStore; no real host/profile or network services.
// Usage: node tests/frontend.browser.mjs <fresh-isolated-evidence-directory> [--late-receipt]
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import {lateReceiptCases} from './late-receipt-cases.mjs'
import {spawn} from 'node:child_process'
import {createStore,dataRootForHome} from '../backend/store.mjs'
const parent=process.argv[2]
if(!parent||!path.isAbsolute(parent))throw Error('An explicit absolute isolated evidence directory is required')
fs.mkdirSync(parent,{recursive:true})
const dir=fs.mkdtempSync(path.join(parent,'browser-'))
const home=path.join(dir,'synthetic-home');fs.mkdirSync(home)
const profile=path.join(dir,'browser-profile');fs.mkdirSync(profile)
const catalog=[
 {id:'fusion',label:'融合',rows:[
  {id:'agent-instructions',label:'项目指令',defaultEnabled:true,mutable:false},
  {id:'tool-web',label:'Web',defaultEnabled:true,mutable:true},
  {id:'tool-document',label:'文档',defaultEnabled:false,mutable:false}]},
 {id:'standard',label:'标准',rows:[
  {id:'agent-instructions',label:'项目指令',defaultEnabled:true,mutable:false},
  {id:'tool-web',label:'Web',defaultEnabled:false,mutable:false},
  {id:'tool-todo',label:'待办',defaultEnabled:true,mutable:true}]}
]
const store=createStore({root:dataRootForHome(home),catalog})
const calls=[]
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fusion isolated test</title><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/scenario.js"></script></html>'
let deliver,finished=false
const completion=new Promise(resolve=>deliver=resolve)
const server=http.createServer(async(req,res)=>{
 try{
  if(req.headers.host!==server.address().address+':'+server.address().port)throw Error('host')
  const send=(type,data)=>{res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});res.end(data)}
  if(req.method==='GET'&&req.url==='/')return send('text/html;charset=utf-8',html)
  if(req.method==='GET'&&req.url==='/fixture.css')return send('text/css','body{font:15px system-ui;margin:28px;color:#262626;background:#fafafa}#root{max-width:1000px;margin:auto}')
  if(req.method==='GET'&&req.url==='/api/fusion-assistants-v2/editor.css')return send('text/css',fs.readFileSync(new URL('../frontend/editor.css',import.meta.url)))
  if(req.method==='GET'&&req.url==='/client.js')return send('text/javascript;charset=utf-8',fs.readFileSync(new URL('../frontend/client.js',import.meta.url)))
  if(req.method==='GET'&&req.url==='/scenario.js')return send('text/javascript;charset=utf-8','import {mountFusionEditor} from "/client.js";('+(process.argv.includes('--late-receipt')?lateReceiptCases:scenario).toString()+')(mountFusionEditor);')
  if(req.method!=='POST'||!['/api','/result'].includes(req.url)) {res.writeHead(404);return res.end()}
  let raw=Buffer.alloc(0)
  for await (const chunk of req){raw=Buffer.concat([raw,chunk]);if(raw.length>512*1024)throw Error('size')}
  const data=JSON.parse(raw.toString())
  if(req.url==='/api'){calls.push(data.action);return send('application/json',JSON.stringify(store.dispatch(data)))}
  send('application/json','{}')
  if(!finished){finished=true;deliver(data)}
 }catch{res.writeHead(400);res.end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin='http://127.0.0.1:'+server.address().port
const chrome=process.env.FUSION_TEST_BROWSER||[
 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
].find(p=>fs.existsSync(p))
if(!chrome){server.close();throw Error('No installed headless browser found')}
const args=['--headless=new','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--disable-quic','--disable-sync','--disable-extensions','--disable-component-update','--no-first-run','--no-default-browser-check','--disable-features=MediaRouter','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--window-size=1280,1000','--user-data-dir='+profile,origin]
const log=fs.openSync(path.join(dir,'browser.log'),'w')
const proc=spawn(chrome,args,{stdio:['ignore',log,log],windowsHide:true})
let timeout
async function browserVersionAndClose(close=false){
 try{
  const port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]
  const v=await (await fetch('http://127.0.0.1:'+port+'/json/version',{signal:AbortSignal.timeout(3000)})).json()
  if(close){
   const ws=new WebSocket(v.webSocketDebuggerUrl)
   await new Promise(resolve=>{const timer=setTimeout(()=>{ws.close();resolve()},3000);ws.addEventListener('open',()=>ws.send(JSON.stringify({id:1,method:'Browser.close'})),{once:true});ws.addEventListener('close',()=>{clearTimeout(timer);resolve()},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);resolve()},{once:true})})
  }
  return v.Browser
 }catch{return 'unavailable'}
}
async function screenshot(){
 const port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
 const target=targets.find(t=>t.type==='page'&&t.url===origin+'/')
 if(!target)throw Error('No fixture target')
 const ws=new WebSocket(target.webSocketDebuggerUrl)
 try{
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
  const invoke=(id,method,params)=>new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('CDP timeout')),5000)
   const handler=e=>{const d=JSON.parse(e.data);if(d.id!==id)return;clearTimeout(timer);ws.removeEventListener('message',handler);d.error?reject(Error('CDP refused')):resolve(d.result)}
   ws.addEventListener('message',handler);ws.send(JSON.stringify({id,method,params}))
  })
  const image=await invoke(1,'Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
  fs.writeFileSync(path.join(dir,'editor.png'),Buffer.from(image.data,'base64'))
  await invoke(2,'Emulation.setDeviceMetricsOverride',{width:420,height:900,deviceScaleFactor:1,mobile:false})
  const compact=await invoke(3,'Page.captureScreenshot',{format:'png',captureBeyondViewport:false})
  fs.writeFileSync(path.join(dir,'editor-narrow.png'),Buffer.from(compact.data,'base64'))
 }finally{ws.close()}
}
try{
 const result=await Promise.race([completion,new Promise((_,reject)=>timeout=setTimeout(()=>reject(Error('Browser test timed out')),90000)),new Promise((_,reject)=>proc.once('error',reject)),new Promise((_,reject)=>proc.once('exit',code=>{if(code!==0)reject(Error('Browser exited '+code))}))])
 let screenshots='captured'
 try{await screenshot()}catch(e){screenshots='not captured: '+String(e.message)}
 const report={node:process.version,browser:chrome,browserVersion:await browserVersionAndClose(),loopbackHTTP:server.address().port,fixture:dir,screenshots,result,calls}
 fs.writeFileSync(path.join(dir,'RESULT.json'),JSON.stringify(report,null,2))
 console.log(JSON.stringify(report,null,2))
 if(!result.ok)process.exitCode=1
}catch(e){
 fs.writeFileSync(path.join(dir,'RESULT.json'),JSON.stringify({node:process.version,browser:chrome,fixture:dir,error:String(e.message),calls},null,2));throw e
}finally{
 clearTimeout(timeout);await browserVersionAndClose(true);proc.kill();fs.closeSync(log);server.closeAllConnections();await new Promise(resolve=>server.close(resolve))
 console.log('Evidence: '+dir)
}

async function scenario(mountFusionEditor){
 const results=[], root=document.querySelector('#root')
 let controller, fault='', receiptCalls=[], gate, exported=null, dl=false, selectedNative=[]
 const rpc=async (msg)=>{
  const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(msg)})
  return response.json()
 }
 const request=async msg=>{
  receiptCalls.push({action:msg.action,id:msg.operationId??msg.payload?.operationId})
  if(fault==='unknown-query'&&msg.action==='operationStatus'){fault='';throw Error('query unavailable')}
  if(fault==='absent-write'&&msg.action==='create'){fault='unknown-query';throw Error('not accepted here')}
  if(fault==='hold-update'&&msg.action==='update'){fault='';await new Promise(resolve=>gate=resolve)}
  if(fault==='fail-list'&&msg.action==='list'){fault='';throw Error('fixture transport failure')}
  if(fault==='lost-create'&&msg.action==='create'){fault='';await rpc(msg);throw Error('fixture lost response')}
  return rpc(msg)
 }
 const q=id=>root.querySelector('[data-fusion="'+id+'"]')
 const assert=(condition,label)=>{if(!condition)throw Error(label);results.push(label)}
 const until=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(r=>setTimeout(r,15))}throw Error('UI did not settle')}
 const idle=()=>until(()=>q('refresh')&&!q('refresh').disabled)
 const text=()=>root.textContent
 const click=async id=>{const n=q(id);if(!n||n.disabled)throw Error('blocked: '+id);n.click();await idle()}
 const input=(id,v)=>{const n=q(id);if(!n||n.disabled)throw Error('input blocked: '+id);n.value=v;n.dispatchEvent(new Event('input',{bubbles:true}))}
 const select=(id,v)=>{const n=q(id);if(!n||n.disabled)throw Error('select blocked: '+id);n.value=v;n.dispatchEvent(new Event('change',{bubbles:true}))}
 const list=async()=> (await rpc({action:'list',payload:{}})).data.assistants
 const get=async id=>(await rpc({action:'get',payload:{id}})).data
 const create=async name=>{input('create-name',name);await click('create');return (await list()).find(x=>x.name===name).id}
 const switchTo=async id=>{await click('assistant-'+id);if(q('edit-prompt'))await click('edit-prompt')}
 const importFile=async (content,name='input.json')=>{
  const dt=new DataTransfer();dt.items.add(new File([content],name,{type:'application/json'}))
  const file=q('import-file');file.files=dt.files;file.dispatchEvent(new Event('change',{bubbles:true}))
  await until(()=>!q('refresh').disabled||!!q('confirm')||text().includes('导入失败'))
 }
 const result=async data=>fetch('/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
 const confirm=async()=>{await until(()=>q('confirm')&&!q('confirm').disabled);q('confirm').click();await idle()}
 try{
  controller=mountFusionEditor(root,{request});await controller.ready;await idle()
  assert(text().includes('旧版')&&text().includes('只读')&&!q('save')&&!q('select'),'legacy read-only and no native callback claim')
  await click('prompt-guide')
  assert(q('legacy-path').textContent==='%USERPROFILE%\\.dsh-fusion-mode\\persona.md'&&q('directory-path').textContent==='%USERPROFILE%\\.dsh-fusion-mode'&&!q('record-path')&&!q('effective-toggle'),'legacy paths use host-side template; no private file preview')
  const publicStyles=(await rpc({action:'catalog',payload:{}})).data.styles
  const readsBefore=receiptCalls.length
  assert(!q('preset-full')&&!q('effective'),'guide initially shows no prompt contents')
  await click('show-preset')
  for(const p of publicStyles){select('view-preset',p.id);assert(q('preset-full').textContent===p.text,'package-owned full text: '+p.id)}
  assert(receiptCalls.length===readsBefore,'viewing presets needs no additional request')
  await click('prompt-guide')
  const a=await create('助手 A <img src=x onerror=alert(1)>')
  assert(!root.querySelector('img')&&text().includes('<img src=x onerror=alert(1)>'),'literal untrusted name, no HTML injection')
  input('prompt','A 未保存草稿 {{model}} <svg onload=alert(1)>')
  await click('prompt-guide')
  assert(q('record-path').textContent==='%USERPROFILE%\\.dsh-fusion-mode\\assistants-v2\\'+a+'.json','individual path uses exact assistant ID')
  const localBefore=receiptCalls.length
  let copied=null
  const cb=Object.getOwnPropertyDescriptor(navigator,'clipboard')
  try{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async p=>{copied=p}}})
    await click('copy-record')
    assert(copied===q('record-path').textContent,'copy writes only selected symbolic path (simulated clipboard)')
    navigator.clipboard.writeText=async()=>{throw Error('fixture denied')}
    await click('copy-legacy')
    assert(text().includes('手动复制')&&String(window.getSelection())===q('legacy-path').textContent,'clipboard refusal selects symbolic path for manual copy')
  }finally{if(cb)Object.defineProperty(navigator,'clipboard',cb);else delete navigator.clipboard}
  await click('effective-toggle')
  const shown=()=>Array.from(q('effective').querySelectorAll('pre'),n=>n.textContent)
  assert(shown().length===1&&shown()[0]===publicStyles[0].text&&q('effective').textContent.includes('未保存草稿'),'default draft excludes dormant private input')
  select('style','codex');select('prompt-mode','append')
  assert(shown().length===2&&shown()[1]===q('prompt').value&&!root.querySelector('svg'),'append uses literal text in a separate section; not HTML')
  input('prompt','  ');assert(shown().length===1,'blank append contributes no section')
  select('prompt-mode','replace');assert(shown().length===0&&q('save').disabled,'blank replacement refuses effective preview')
  input('prompt','A 未保存草稿 {{model}} <svg onload=alert(1)>')
  assert(shown().length===1&&shown()[0]===q('prompt').value,'replacement is literal, with no interpolation or trimming')
  assert(receiptCalls.length===localBefore,'copy and live draft preview perform zero host requests')
  select('style','fusion');select('prompt-mode','default')
  const b=await create('助手 B')
  assert(!q('effective')&&!q('preset-full'),'private preview never follows a different selected ID')
  await click('prompt-guide')
  input('prompt','B 未保存草稿')
  await switchTo(a)
  assert(q('prompt').value.includes('A 未保存草稿')&&text().includes('未保存：2 位助手'),'per-assistant draft switching')
  assert(controller.hasUnsavedChanges()&&!controller.canLeave()&&!controller.destroy(),'unsaved controller rejects destruction')
  const unload=new Event('beforeunload',{cancelable:true});window.dispatchEvent(unload)
  assert(unload.defaultPrevented,'browser beforeunload protection')
  assert(q('row-agent-instructions').disabled&&q('row-agent-instructions').checked&&q('row-tool-document').disabled&&!q('row-tool-document').checked,'protected and default-off plugin rows locked')
  q('row-tool-web').click()
  assert(!q('row-tool-web').checked,'optional default-enabled row can be disabled')
  select('base','standard')
  assert(q('row-tool-web').disabled&&!q('row-tool-web').checked&&q('row-tool-todo').checked,'base change resets old overrides and re-renders trusted rows')
  q('row-tool-todo').click()
  select('style','codex');select('prompt-mode','append')
  fault='hold-update';q('save').click();await until(()=>typeof gate==='function')
  assert(q('prompt').disabled&&q('create').disabled&&q('assistant-'+b).disabled,'busy guard locks all controls')
  gate();await idle()
  const saved=await get(a)
  assert(saved.config.style==='codex'&&saved.config.promptMode==='append'&&saved.config.baseMode==='standard'&&JSON.stringify(saved.config.overrides)==='{"tool-todo":false}'&&saved.config.prompt.includes('<svg'),'actual backend saves literal append + reviewed optional rows')
  assert(text().includes('实际模式菜单为准')&&!root.querySelector('svg'),'honest activation status and literal prompt')
  select('prompt-mode','replace');input('prompt','')
  assert(q('save').disabled,'reject blank replacement')
  input('prompt','替换风格前缀')
  await click('save')
  assert((await get(a)).config.promptMode==='replace','replace persisted via backend')
  await click('assistant-'+b);await click('assistant-'+a)
  assert(!q('prompt')&&!text().includes('替换风格前缀')&&q('edit-prompt'),'switching to saved assistant conceals its prompt and history excerpts')
  await click('edit-prompt')
  assert(q('prompt').value==='替换风格前缀','explicit edit reveals only the current assistant value')
  select('prompt-mode','default');await click('save')
  assert((await get(a)).config.prompt==='替换风格前缀','default mode preserves dormant prompt')
  // Read history metadata first, then on-demand complete preview; restoration explicit.
  await click('history-1')
  assert(text().includes('历史预览')&&text().includes('尚未修改磁盘'),'history preview requires explicit action')
  q('restore').click();await confirm()
  assert((await get(a)).config.prompt===''&&(await get(a)).generation>saved.generation,'restore full historical config creates fresh revision')
  // Browser-generated JSON download; capture actual Blob and download intent without writing outside fixture.
  const oldMake=URL.createObjectURL, oldClick=HTMLAnchorElement.prototype.click
  URL.createObjectURL=function(blob){exported=blob;return oldMake.call(URL,blob)}
  HTMLAnchorElement.prototype.click=function(){if(this.download==='fusion-assistant.json'){dl=true;return}return oldClick.call(this)}
  input('prompt','只存在内存中的新草稿')
  await click('export')
  URL.createObjectURL=oldMake;HTMLAnchorElement.prototype.click=oldClick
  const doc=JSON.parse(await exported.text())
  assert(dl&&doc.format==='dsh-fusion-assistant'&&doc.config.prompt===''&&Object.keys(doc).sort().join(',')==='config,format,version','export saved JSON only; download requested')
  q('copy').click();await confirm()
  const copy=(await list()).find(x=>x.id!==a&&x.id!==b&&!x.legacy)
  assert(copy&&copy.id!==a&&(await get(copy.id)).config.prompt===''&&(await get(copy.id)).history.length===1,'copy saved configuration with independent ID/history')
  await switchTo(a)
  assert(q('prompt').value==='只存在内存中的新草稿','copy preserved unsaved source draft')
  const prev=await get(a)
  const external=await rpc({action:'update',payload:{id:a,expectedRevision:prev.revision,changes:{description:'外部合成修改'}}})
  assert(external.ok,'fixture external change committed')
  await click('save')
  assert(text().includes('本次没有覆写')&&q('prompt').value==='只存在内存中的新草稿'&&(await get(a)).config.description==='外部合成修改','optimistic conflict never retries/overwrites')
  await click('refresh')
  assert(q('save').disabled&&q('prompt').value==='只存在内存中的新草稿','refresh keeps original dirty revision')
  await click('show-draft')
  assert(q('draft-json').value.includes('只存在内存中的新草稿'),'conflict draft text can be copied')
  q('discard').click();await confirm()
  assert(q('description').value==='外部合成修改'&&q('prompt').value==='','explicit discard re-reads external config')
  const lastB=await get(b)
  await rpc({action:'delete',payload:{id:b,expectedRevision:lastB.revision}})
  await click('refresh');await switchTo(b)
  assert(q('prompt').value==='B 未保存草稿'&&text().includes('磁盘记录不在列表')&&q('save').disabled,'orphan draft preserved, no overwrite/fallback')
  q('discard').click();await confirm()
  assert(!q('assistant-'+b)&&!controller.hasUnsavedChanges(),'explicit orphan discard')
  const size=await list()
  await importFile('not-json')
  assert(text().includes('输入不符合要求')&&(await list()).length===size.length,'bad JSON rejected locally')
  await importFile(' '.repeat(512*1024+1))
  assert(text().includes('超过 512 KiB')&&(await list()).length===size.length,'oversize file rejected')
  await importFile(JSON.stringify({...doc,session:'not-allowed'}))
  assert((await list()).length===size.length,'import rejects disallowed fields')
  await importFile(JSON.stringify({...doc,config:{...doc.config,overrides:{'agent-instructions':false}}}))
  assert((await list()).length===size.length,'import rejects protected switches')
  await importFile(JSON.stringify({...doc,config:{...doc.config,name:'导入助手'}}))
  await confirm()
  const imported=(await list()).find(x=>x.name==='导入助手')
  assert(imported&&imported.id!==a&&(await get(imported.id)).history.length===1,'valid import creates independent record')
  q('delete').click();q('cancel-confirm').click();await idle()
  assert((await get(imported.id)).config.name==='导入助手','delete cancellation leaves record intact')
  q('delete').click();await confirm()
  assert(!(await rpc({action:'get',payload:{id:imported.id}})).ok&&!q('assistant-'+imported.id),'confirmed delete tombstones selected assistant')
  // A confirmed write followed by a failed read must not encourage duplicate create.
  input('create-name','已保存但列表失败');fault='fail-list';await click('create')
  assert(text().includes('本次操作已确认')&&q('create').disabled&&(await list()).filter(x=>x.name==='已保存但列表失败').length===1,'confirmed mutation + failed refresh reported separately')
  await click('refresh')
  assert(!text().includes('先重读以确认')&&!controller.hasUnsavedChanges(),'retry refresh resolves gate without duplicate creation')
  receiptCalls=[];input('create-name','已提交但响应丢失');fault='lost-create';await click('create')
  const wc=receiptCalls.filter(x=>x.action==='create'),qc=receiptCalls.filter(x=>x.action==='operationStatus')
  assert(wc.length===1&&qc.length===1&&wc[0].id===qc[0].id&&/^fx-\d{13}-[0-9a-f]{32}$/.test(wc[0].id),'one explicit write; same operation ID queried on uncertain result')
  assert((await list()).filter(x=>x.name==='已提交但响应丢失').length===1&&q('create-name').value===''&&!controller.hasUnsavedChanges(),'found exact committed revision; never replayed')
  receiptCalls=[];input('create-name','断线状态未明');fault='absent-write';await click('create')
  assert(!!q('receipt')&&q('create').disabled&&q('create-name').value==='断线状态未明'&&receiptCalls.filter(x=>x.action==='create').length===1,'uncertain status holds writes and retains draft')
  await click('refresh')
  assert(q('receipt').innerText.includes('未找到证据')&&q('create').disabled&&!receiptCalls.slice(1).some(x=>x.action==='create'),'notFound is not a retry permit')
  q('ack-receipt').click();await confirm();q('reset-create').click();await confirm()
  assert(controller.canLeave()&&controller.destroy(),'clean successful lifecycle destroy')
  controller=mountFusionEditor(root,{request,onSelect:id=>{selectedNative.push(id)}});await controller.ready;await idle()
  await switchTo(a);await click('select')
  assert(selectedNative.length===1&&selectedNative[0]===a&&text().includes('以宿主模式菜单为准'),'optional native picker uses exact ID and conservative status')
  input('description','窄布局、历史、插件与工作风格。');select('style','claude-code')
  root.style.maxWidth='420px';await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
  assert(root.scrollWidth<=root.clientWidth+2,'compact 420px settings container has no horizontal overflow')
  root.style.maxWidth='1000px'
  await result({ok:true,count:results.length,checks:results})
 }catch(e){await result({ok:false,count:results.length,checks:results,error:String(e.stack||e),status:root.textContent.slice(0,1600)})}
}

