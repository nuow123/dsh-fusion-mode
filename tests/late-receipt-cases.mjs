// Browser scenario used by frontend.browser.mjs --late-receipt. Actual mounted editor + local store.
// Only synthetic records. Holds the *one original* message outside the editor until explicitly delivered.
export async function lateReceiptCases(mount){
 const root=document.querySelector('#root'), checks=[], trace=[], evidence=[]
 const writes=new Set(['create','copy','update','restore','import','delete'])
 const send=async msg=>(await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(msg)})).json()
 const data=async(action,payload)=>{const r=await send({action,payload});if(!r.ok)throw Error('fixture '+action+': '+r.error?.code);return r.data}
 const report=async ok=>fetch('/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(ok)})
 const assert=(v,label)=>{if(!v)throw Error(label);checks.push(label)}
 const q=id=>root.querySelector('[data-fusion="'+id+'"]'),txt=id=>q(id)?.textContent||''
 const wait=async pred=>{for(let i=0;i<350;i++){if(pred())return;await new Promise(r=>setTimeout(r,12))}throw Error('UI not ready')}
 const idle=()=>wait(()=>q('refresh')&&!q('refresh').disabled)
 const click=async id=>{const b=q(id);if(!b||b.disabled)throw Error('unavailable '+id);b.focus();b.click();await idle()}
 const input=(id,v)=>{const n=q(id);n.value=v;n.dispatchEvent(new Event('input',{bubbles:true}))}
 let controller,hold='',held=null,firstPending=false,replaceRead=null,replaceStatus=null,nativeSelect=0
 const request=async msg=>{
  trace.push({action:msg.action,id:msg.payload?.id,op:msg.operationId||msg.payload?.operationId})
  if(hold===msg.action){hold='';held=msg;throw Error('connection lost before delivery')}
  // Transport-state branch only. notFound, all committed replies, reads and tombstones use the store.
  if(firstPending&&msg.action==='operationStatus'){firstPending=false;return {ok:true,data:{operationId:msg.payload.operationId,state:'pending'}}}
  if(replaceStatus&&msg.action==='operationStatus')return replaceStatus
  if(replaceRead&&msg.action==='get'&&msg.payload.id===replaceRead.id)return replaceRead.reply
  return send(msg)
 }
 const open=async()=>{controller=mount(root,{request,onSelect:()=>{nativeSelect++}});await controller.ready;await idle()}
 const finish=async()=>{q('ack-receipt').click();q('confirm').click();await idle()}
 const delayCreate=async(name,pending=false)=>{
  hold='create';held=null;firstPending=pending;input('create-name',name);await click('create')
  assert(!!held&&txt('receipt').includes(pending?'在途':'未找到证据'),'one held create; initial '+(pending?'pending fixture':'store notFound'))
  const reply=await send(held);if(!reply.ok)throw Error('held delivery failed')
  return {op:held.operationId,id:reply.data.id,rev:reply.data.revision,gen:reply.data.generation}
 }
 try{
  const same='Synthetic twin',old=await data('create',{config:{name:same}})
  await open();await click('assistant-'+old.id);input('description','private synthetic draft - do not persist')
  const fresh=await delayCreate(same);const start=trace.length;await click('refresh')
  const tail=trace.slice(start),text=txt('receipt')
  evidence.push({case:'notFound to committed / twins',operationId:fresh.op,receiptId:fresh.id,receiptRevision:fresh.rev,oldId:old.id,uiReceipt:text,tail,writeCount:trace.filter(m=>writes.has(m.action)).length})
  assert(fresh.id!==old.id&&text.includes(fresh.id)&&text.includes(fresh.rev),'late confirmed receipt displays full exact ID and revision for newer twin')
  assert(tail.some(m=>m.action==='get'&&m.id===fresh.id)&&text.includes('本次版本'),'late reconciliation reads exact server ID; current revision is this operation')
  assert(q('assistant-'+old.id).getAttribute('aria-pressed')==='true'&&q('description').value==='private synthetic draft - do not persist'&&q('create-name').value===same,'reconciliation preserves selection, editing draft and create input')
  assert(txt('assistant-'+fresh.id).includes('此收据')&&!txt('assistant-'+old.id).includes('此收据'),'only exact roster row marked, not its namesake')
  root.style.maxWidth='320px';await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
  assert(root.scrollWidth<=root.clientWidth+2,'long ID and revisions wrap inside a 320px receipt view');root.style.maxWidth=''
  await click('locate-receipt')
  assert(document.activeElement===q('receipt-result')&&q('receipt-result').getAttribute('role')==='region','explicit locate puts keyboard focus on read-only result')
  assert(trace.filter(m=>writes.has(m.action)).length===1&&nativeSelect===0&&q('create').disabled,'no repeated write, host selection, or premature unlock')
  const exact=(await send({action:'operationStatus',payload:{operationId:fresh.op}})).data
  replaceStatus={ok:true,data:{...exact,id:old.id}};const from=trace.length;await click('refresh')
  assert(txt('receipt').includes('不一致')&&txt('receipt').includes(fresh.id)&&!q('locate-receipt')&&!trace.slice(from).some(m=>m.action==='get'&&m.id===old.id),'contradictory receipt cannot retarget to the earlier twin')
  replaceStatus=null;await click('refresh')
  const next=await data('update',{id:fresh.id,expectedRevision:fresh.rev,changes:{name:same,description:'later revision'}})
  await click('locate-receipt')
  assert(txt('receipt').includes('后续版本')&&txt('receipt').includes(fresh.rev)&&txt('receipt').includes(next.revision),'later version labels both revisions, not earlier contents')
  replaceRead={id:fresh.id,reply:{ok:true,data:old}};await click('locate-receipt')
  assert(txt('receipt').includes('无法确认当前版本')&&!txt('receipt').includes(old.id)&&!txt('assistant-'+fresh.id).includes('此收据'),'wrong-ID get cannot identify, mark or select a namesake');replaceRead=null
  await data('delete',{id:fresh.id,expectedRevision:next.revision});await click('locate-receipt')
  assert(txt('receipt').includes('当前未找到')&&txt('receipt').includes(fresh.rev)&&!txt('receipt').includes('删除墓碑已确认'),'missing get is not evidence of a tombstone')
  assert(q('description').value==='private synthetic draft - do not persist'&&((await data('get',{id:old.id})).config.description)===''&&nativeSelect===0,'locate never persists or replaces another draft')
  await finish()
  const p=await delayCreate('Pending sample',true);await click('refresh')
  assert(txt('receipt').includes(p.id)&&txt('receipt').includes(p.rev)&&txt('receipt').includes('本次版本'),'pending to committed uses the receipt ID')
  await finish();await click('assistant-'+p.id);hold='delete';held=null;q('delete').click();q('confirm').click();await idle()
  assert(held?.action==='delete'&&txt('receipt').includes('未找到证据'),'held delete is uncertain, not success')
  const del=await send(held),delOp=held.operationId;if(!del.ok)throw Error('delete fixture')
  const pre=trace.length;await click('refresh')
  assert(txt('receipt').includes('删除墓碑已确认')&&txt('receipt').includes(del.data.id)&&txt('receipt').includes(del.data.revision)&&!trace.slice(pre).some(m=>m.action==='get'&&m.id===p.id),'delete receipt identifies exact tombstone; no deceased content read')
  assert(!root.querySelector('.fe-assistant[aria-pressed="true"]')&&root.textContent.includes('原编辑对象不在列表'),'deleted target is not silently replaced by a different editing selection')
  assert(trace.filter(m=>writes.has(m.action)).length===3&&nativeSelect===0,'three explicit editor writes total, including original held messages; zero resends')
  controller.destroy({force:true});await open()
  assert(!q('receipt')&&!txt('receipt').includes(delOp)&&q('create-name').value==='','remount does not automatically restore a receipt or private drafts')
  await click('open-receipt-lookup');input('receipt-input',delOp)
  // The final candidate Enter may surface as keyCode 229 even after compositionend.
  const inputBefore=q('receipt-input');inputBefore.focus()
  for(const options of [{isComposing:true,keyCode:13},{isComposing:false,keyCode:229}]){
    const initial=trace.length,keyboard=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...options})
    inputBefore.dispatchEvent(keyboard);await idle()
    assert(keyboard.keyCode===options.keyCode&&keyboard.isComposing===options.isComposing&&!keyboard.defaultPrevented&&trace.length===initial&&document.activeElement===inputBefore&&!q('receipt'),'IME confirmation does not query or move focus: '+options.keyCode)
  }
  q('receipt-input').focus();q('receipt-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await idle()
  assert(document.activeElement===q('receipt-result'),'keyboard-only lookup returns focus to the named result')
  assert(txt('receipt').includes('删除墓碑已确认')&&txt('receipt').includes(del.data.revision),'on reopen, manually supplied operation number resolves the same tombstone')
  input('receipt-input',p.op);await click('lookup-receipt')
  assert(txt('receipt').includes(p.id)&&txt('receipt').includes(p.rev)&&txt('receipt').includes('当前未找到'),'reopen distinguishes confirmed original write from later missing current record')
  input('receipt-input',fresh.op.slice(0,-32)+'0'.repeat(32));await click('lookup-receipt')
  assert(txt('receipt').includes('未找到证据')&&!txt('receipt').includes(p.id)&&nativeSelect===0,'unknown number cannot borrow prior identity')
  const lookups=trace.length;input('receipt-input','not-an-operation')
  assert(q('lookup-receipt').disabled&&lookups===trace.length,'malformed number is rejected locally with no request')
  assert(trace.filter(m=>writes.has(m.action)).length===3&&document.querySelector('[role="status"][aria-live="polite"][aria-atomic="true"]')&&localStorage.length===0&&sessionStorage.length===0,'lookup is read only; atomic live status; no browser storage')
  await report({ok:true,count:checks.length,checks,evidence,browserUA:navigator.userAgent})
 }catch(e){await report({ok:false,count:checks.length,checks,evidence,error:String(e.message)})}
}
