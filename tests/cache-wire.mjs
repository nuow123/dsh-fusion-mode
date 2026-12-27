// Offline host regression. Invoke via cache-probe.py, not inside a live DSH session.
// All conversations, usage samples, tool arguments and aliases below are fixtures.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {registerHooks} from 'node:module'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

const [runtime, source, fixture] = process.argv.slice(2)
assert([runtime,source,fixture].every(p=>p && path.isAbsolute(p)), 'absolute lab paths required')
assert(process.permission && !process.permission.has('child') && !process.permission.has('fs.write',source) && !process.permission.has('fs.write',fixture))
const real = p=>fs.realpathSync.native(p)
assert.equal(real(os.homedir()),real(path.join(fixture,'home')))
assert.equal(real(process.cwd()),real(path.join(fixture,'work')))
assert.equal(fs.readFileSync(path.join(fixture,'cache-lab.txt'),'utf8'),'SYNTHETIC CACHE LAB\n')
assert.equal(process.env.DSH_HOME,path.join(fixture,'dsh'))
const hostDir=path.join(runtime,'node_modules','@deepseek-ai')
// Ordinary package resolution at the supplied host for bare host dependencies of the disposable snapshot.
// The hook changes no host implementation, capability check, section registration or payload.
const owner=pathToFileURL(source+path.sep).href,anchor=pathToFileURL(path.join(runtime,'node_modules','__fixture__.mjs')).href
const resolvable=new Set(['dsh-app-boot','cordis-plugin-include','cordis-plugin-loader','dsh-client-connection','dsh-agent-preset-registry','dsh-system-prompt'].map(k=>'@deepseek-ai/'+k))
registerHooks({resolve(spec,context,next){return next(spec,context.parentURL?.startsWith(owner)&&resolvable.has(spec)?{...context,parentURL:anchor}:context)}})
const imp=p=>import(pathToFileURL(p).href)
const pkg=n=>imp(path.join(hostDir,n,'lib','index.js'))
const own=p=>imp(path.join(source,p))
const sha=b=>createHash('sha256').update(b).digest('hex')
const json=x=>JSON.stringify(x)
const ver=JSON.parse(fs.readFileSync(path.join(hostDir,'dsh','package.json'),'utf8')).version
const {Context}=await pkg('cordis')
const {SessionDataService,ArraySessionData}=await pkg('dsh-session-data')
const {DeepSeekAdapter}=await pkg('dsh-llm-deepseek')
const {createUserMessage}=await pkg('dsh-llm')
const {createStore,dataRootForHome}=await own('backend/store.mjs')
const {STYLE_PRESETS}=await own('backend/styles.mjs')
const managed=await own('host/assistant-persona.mjs')
const legacy=await own('fusion-persona.mjs')
const catalog=[{id:'fusion',label:'QA',rows:[{id:'tool-todo',label:'QA todo',mutable:true,defaultEnabled:true},
  {id:'agent-instructions',label:'QA policy',mutable:false,defaultEnabled:true}]}]
const A='SYNTH_ONLY_A {{model}}', B='SYNTH_ONLY_B {{model}}'
const group=(name)=>createStore({root:dataRootForHome(path.join(fixture,'records',name)),catalog})
const idA='fusion-a-'+'1'.repeat(32),idB='fusion-a-'+'2'.repeat(32)
const base=group('base').resolveSelection(idA),renamed=group('renamed').resolveSelection(idA)
assert.notEqual(base.revision,renamed.revision);assert.deepEqual(base.promptSections,renamed.promptSections)
const appendPlan=group('append').resolveSelection(idA),replacePlan=group('replace').resolveSelection(idB)
assert.deepEqual(replacePlan.disabledRows,['tool-todo'])
assert.throws(()=>group('forbidden').resolveSelection(idB),e=>['invalidRecord','protectedPlugin','incompatible'].includes(e.code))
const sorted=['alpha_fixture','todo_write','zeta_fixture']
const schemas=['alpha_fixture','zeta_fixture'].map(name=>({name,description:'Inert synthetic schema',parameters:{type:'object',properties:{}}}))
const MODEL='fixture-model', SECOND='fixture-other-model', ORIGIN='https://fixture.invalid'
const ctx=new Context()
// No disk persistence plugin. All session data belongs to this process.
class MemoryData extends SessionDataService{
  async createData(header){return new ArraySessionData({header,events:[],inheritedEventCount:0},this)}
}
const adapter=new DeepSeekAdapter({
  options:()=>({models:[MODEL,SECOND].map(id=>({id,systemPromptUpdate:'in-history'})),defaults:{thinking:'disabled'},
    filePolicy:{uploadConcurrency:1},baseURL:ORIGIN,maxTokens:1024,streamIdleTimeoutMs:3000}),
  prepareExtensions:async()=>({fields:{}}),resolveAuth:async()=>({headers:{}}),resolveUserId:()=> 'synthetic'
})
// Fixed model selection, no catalog/auth calls. The actual agent loop supplies the request.
ctx.provide('llm',{prepareCall:async config=>({config,systemPromptUpdate:'in-history',stream:req=>adapter.stream(req)})})
for(const plug of [MemoryData,(await pkg('dsh-session-projection')).default,(await pkg('dsh-session-store')).default,
  (await pkg('dsh-agent')).default,(await pkg('dsh-system-prompt')).default,(await pkg('dsh-tools')).default,
  await pkg('dsh-tool-registry-native'),(await pkg('dsh-token-meter')).default,(await pkg('dsh-agent-loop')).default]) await ctx.plugin(plug)

const U1='FIXTURE FIRST TURN',U2='FIXTURE SECOND TURN',U3='FIXTURE THIRD TURN'
const GUARD='FIXTURE PROJECT AND APPROVAL POLICY', NEW_GUARD='FIXTURE UPDATED POLICY: EXTRA APPROVAL REQUIRED'
const MARK='FIXTURE HISTORY CHECKPOINT', epoch=Date.UTC(2030,0,4,12)
const originalFetch=globalThis.fetch, originalNow=Date.now
let clock=epoch,next=null, requests=0, serial=0
Date.now=()=>clock
globalThis.fetch=async (url,init)=>{
  assert.equal(new URL(url).origin,ORIGIN);assert.equal(init.method,'POST')
  assert(next, 'unplanned transport'); const {steps,bodies,orig,model}=next
  const reply=steps.shift();assert(reply,'unplanned request')
  const body=JSON.parse(init.body);assert.equal(body.model,model);const hdr=new Headers(init.headers);for(const k of ['authorization','cookie','x-api-key'])assert(!hdr.has(k))
  assert.equal(json(body),init.body);bodies.push(body);orig.push(sha(init.body));requests++
  const tool=reply.tool===true
  const usage={input_tokens:17,...(reply.read===null?{}:{cache_read_input_tokens:reply.read}),cache_creation_input_tokens:2}
  const block=tool?{type:'tool_use',id:'fixture-call',name:'todo_write',input:{todos:[{content:'fixture verification',status:'completed'}]}}:{type:'text',text:'FIXTURE ANSWER'}
  const events=[{type:'message_start',message:{usage}},{type:'content_block_start',index:0,content_block:block},
    {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:tool?'tool_use':'end_turn'},usage:{output_tokens:3}},{type:'message_stop'}]
  return new Response(events.map(e=>'event: '+e.type+'\ndata: '+json(e)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}})
}
const makeUser=text=>createUserMessage({source:{kind:'user'},content:[{type:'text',text}]})
const perms=sorted.filter(t=>t!=='todo_write')
const lcp=(a,b)=>{const s=Buffer.from(a),t=Buffer.from(b);let i=0;while(i<Math.min(s.length,t.length)&&s[i]===t[i])i++;return i}
function diff(a,b){
  const systems=lcp(a.system,b.system),ta=json(a.tools),tb=json(b.tools),ma=a.messages,mb=b.messages
  let m=0;while(m<Math.min(ma.length,mb.length)&&json(ma[m])===json(mb[m]))m++
  let block=null
  if(ma[m]&&mb[m]){block=0;while(block<Math.min(ma[m].content.length,mb[m].content.length)&&json(ma[m].content[block])===json(mb[m].content[block]))block++}
  const controls=o=>json(Object.fromEntries(Object.entries(o).filter(([k])=>!['system','tools','messages'].includes(k))))
  const equal=json(a)===json(b)
  return {equal,controlsEqual:controls(a)===controls(b),systemEqual:a.system===b.system,systemBytesA:Buffer.byteLength(a.system),systemCommonUtf8Bytes:systems,
    toolsEqual:ta===tb,toolsBytesA:Buffer.byteLength(ta),toolsCommonJsonBytes:lcp(ta,tb),messagesA:ma.length,messagesB:mb.length,
    identicalLeadingMessages:m,firstDifferentMessage:equal||m===ma.length&&m===mb.length?null:m,firstDifferentBlock:block,
    messagesCommonJsonBytes:lcp(json(ma),json(mb)),bodyBytesA:Buffer.byteLength(json(a)),bodyBytesB:Buffer.byteLength(json(b)),bodyCommonJsonBytes:lcp(json(a),json(b))}
}
async function scenario(label,plan,{gap=5000,n=1,reverse=false,time=true,tool=false,alt=false,edit=false,narrow=false,legacyMode=false,model=MODEL,toolSchemaChange=false}={}){
  const bodies=[],orig=[],shots=[],recalls=[]
  const id='qa-cache-'+String(++serial)
  const stage=legacyMode?null:managed.stagePlan({promptSections:plan.promptSections,suffix:''})
  let local, todoScope,handle
  try{
    clock=epoch
    handle=await ctx.get('agents').create({sessionId:id,agentOptions:{provider:'fixture',model},setup:async c=>{
      local=c
      if(stage)await c.plugin(managed,{token:stage.token});else await c.plugin(legacy,{prefix:STYLE_PRESETS.fusion.text})
      c.systemPrompt.section({name:'fixture:policy',order:505,text:GUARD})
      c.systemPrompt.context({name:'fixture:workspace',order:110,text:'FIXTURE REQUIRED RUNTIME'})
      const offered=schemas.map(x=>toolSchemaChange&&x.name==='zeta_fixture'?{...x,description:'Updated synthetic capability contract'}:x)
      c.systemPrompt.tools(()=>({schemas:reverse?[...offered].reverse():offered}))
      if(!plan?.disabledRows.includes('tool-todo')){todoScope=c.plugin(await pkg('dsh-tool-todo'),{allowParallelInProgress:true});await todoScope}
      if(time)await c.plugin(await pkg('dsh-time-context'),{timeZone:'UTC'}) // host default 10-minute refresh
    }})
    const {agent}=handle
    for(let i=0;i<n;i++){
      clock=epoch+(i===0?0:gap+(i-1)*5000)
      if(i===1&&edit){
        // Native surface replacement with a fixed summary substitute; not a live summarizer.
        const old=agent.session.snapshotEvents().find(e=>e.type==='user/message'&&e.data.content[0]?.text===U1)
        assert(old)
        agent.session.append('user/message',makeUser(MARK),{surfaceOp:{op:'replace',startSeq:old.seq,endSeq:old.seq},sourceEventSeqs:[old.seq]})
      }
      if(i===1&&narrow){
        await todoScope.dispose()
        local.systemPrompt.section({name:'fixture:policy',order:505,text:NEW_GUARD})
      }
      const r=i===0?[{read:alt?0:2048}]:i===1&&tool?[{tool:true,read:alt?0:512},{read:alt?512:0}]:[{read:null}]
      const steps=r.map(v=>({...v}));next={steps,bodies,orig,model}
      agent.followup(makeUser([U1,U2,U3][i]));await agent.whenIdle();next=null
      assert.equal(steps.length,0,label+' missing intercepted call')
      const events=agent.session.snapshotEvents(),last=events.at(-1)
      assert.equal(last.type,'turn/end');assert.equal(last.data.reason?.kind??last.data.kind??last.data.outcome?.kind??last.data.reason,'completed',label+' uncompleted turn')
      const outcomes=events.filter(e=>e.type==='assistant/message').slice(-r.length)
      assert.equal(outcomes.length,r.length)
      for(let j=0;j<r.length;j++){
        const u=outcomes[j].data.usage
        assert.equal(u.inputTokens,17);assert.equal(u.outputTokens,3);assert.equal(u.cacheWriteTokens,2)
        assert.equal(u.cacheReadTokens,r[j].read??undefined)
        assert.equal(u.totalTokens,22+(r[j].read??0))
        shots.push({turn:i+1,step:j+1,injectedCacheRead:r[j].read,nativeCacheRead:u.cacheReadTokens??null,
          nativeUncachedInput:u.inputTokens,nativeOutput:u.outputTokens,nativeCacheWrite:u.cacheWriteTokens,nativeTotal:u.totalTokens})
      }
      recalls.push(events.filter(e=>e.type==='user/message'&&e.data.source.kind==='time-context').length)
      assert(!events.some(e=>e.type==='assistant/attempt'))
    }
    const totals=handle.agent.session.readonlyView().getState('tokenUsage').value.totals
    assert.equal(totals.cacheReadTokens,shots.reduce((sum,v)=>sum+(v.nativeCacheRead??0),0))
    for(const b of bodies){
      assert(b.system.includes(GUARD))
      assert(!stage||!json(b).includes(stage.token));assert(!json(b).includes(id))
      assert(!plan?.revision||!json(b).includes(plan.revision));assert(!plan?.id||!json(b).includes(plan.id))
    }
    if(tool){assert(bodies[2].messages.some(m=>m.content.some(b=>b.type==='tool_result'&&b.tool_use_id==='fixture-call'&&!b.is_error)))}
    samples[label]=orig;return {bodies,orig,shots,recalls,totals}
  } finally {next=null;if(handle)await handle.dispose();stage?.release()}
}
const rows={},samples={}
try{
  const cfg={n:3,tool:true}
  const short=await scenario('short',base,cfg)
  const long=await scenario('long',base,{...cfg,gap:3600000})
  const repeat=await scenario('independent',renamed,{...cfg,gap:3600000,reverse:true,alt:true})
  const constant1=await scenario('no-time short',base,{n:2,time:false})
  const constant2=await scenario('no-time gap',base,{n:2,time:false,gap:3600000})
  const appended=await scenario('append synthetic',appendPlan), replaced=await scenario('replace synthetic',replacePlan)
  const restored=await scenario('original after private fixture',base)
  const legacyDefault=await scenario('legacy',null,{legacyMode:true})
  const narrowed=await scenario('capability removed',base,{n:2,narrow:true})
  const history=await scenario('native history replacement',base,{n:2,edit:true})
  const natural=await scenario('ordinary same inputs',base,{n:2})
  const modelChanged=await scenario('model selector changes',base,{model:SECOND})
  const schemaChanged=await scenario('tool schema changes',base,{toolSchemaChange:true})
  assert(modelChanged.bodies[0].system.includes(SECOND));assert(!modelChanged.bodies[0].system.includes(MODEL))
  assert.equal(schemaChanged.bodies[0].system,long.bodies[0].system);assert.deepEqual(schemaChanged.bodies[0].messages,long.bodies[0].messages)
  assert.notDeepEqual(schemaChanged.bodies[0].tools,long.bodies[0].tools)
  assert.deepEqual(long.orig,repeat.orig)
  assert.deepEqual(long.bodies[0].tools.map(t=>t.name),sorted)
  assert.deepEqual(short.recalls,[1,1,1]);assert.deepEqual(long.recalls,[1,2,2])
  assert.deepEqual(constant1.orig,constant2.orig);assert.equal(short.orig[0],long.orig[0])
  assert.equal(json(short.bodies[1].tools),json(long.bodies[1].tools));assert.equal(short.bodies[1].system,long.bodies[1].system)
  assert.notEqual(short.orig[1],long.orig[1])
  assert.equal(json(long.bodies[1].messages).match(/Time sampled while preparing/g)?.length,2)
  assert.equal(json(short.bodies[1].messages).match(/Time sampled while preparing/g)?.length,1)
  const common=diff(short.bodies[1],long.bodies[1])
  assert(common.identicalLeadingMessages>=2)
  assert.equal(long.bodies[1].system,long.bodies[2].system);assert.deepEqual(long.bodies[1].tools,long.bodies[2].tools)
  assert.deepEqual(long.bodies[1].messages,long.bodies[2].messages.slice(0,long.bodies[1].messages.length))
  assert.equal(long.orig[0],restored.orig[0]);assert.equal(long.orig[0],legacyDefault.orig[0])
  assert(appended.bodies[0].system.startsWith(long.bodies[0].system.split(GUARD)[0].trimEnd()))
  assert(appended.bodies[0].system.includes(A));assert(!appended.bodies[0].system.includes(B))
  assert(replaced.bodies[0].system.includes(B));assert(!replaced.bodies[0].system.includes(A));assert.deepEqual(replaced.bodies[0].tools.map(t=>t.name),perms)
  assert(!restored.bodies[0].system.includes(A));assert(!restored.bodies[0].system.includes(B))
  assert.deepEqual(narrowed.bodies[1].tools.map(t=>t.name),perms)
  assert(json(narrowed.bodies[1]).includes(NEW_GUARD));assert(!json(narrowed.bodies[0]).includes(NEW_GUARD))
  assert(json(history.bodies[1].messages).includes(MARK));assert(!json(history.bodies[1].messages).includes(U1));assert(json(natural.bodies[1].messages).includes(U1))
  for(const [name,a,b] of [
    ['replayNewRegistration',long.bodies[1],repeat.bodies[1]],['ordinaryNextTurn',short.bodies[0],short.bodies[1]],
    ['shortVsLongGap',short.bodies[1],long.bodies[1]],['sameTurnToolResult',long.bodies[1],long.bodies[2]],
    ['timeDisabledOnlyInControl',constant1.bodies[1],constant2.bodies[1]],
    ['appendPreference',long.bodies[0],appended.bodies[0]],['replacePreferenceAndToolRestriction',long.bodies[0],replaced.bodies[0]],
    ['nativeSurfaceReplacement',natural.bodies[1],history.bodies[1]],['sameSessionPolicyAndToolChange',natural.bodies[1],narrowed.bodies[1]],
    ['modelSelector',long.bodies[0],modelChanged.bodies[0]],['schemaChange',long.bodies[0],schemaChanged.bodies[0]],
    ['legacyVsManagedDefault',legacyDefault.bodies[0],long.bodies[0]],['sessionIsolation',restored.bodies[0],long.bodies[0]]
  ]) rows[name]=diff(a,b)
  console.log(JSON.stringify({version:ver,node:process.version,fixtureRequests:requests,scenarios:serial,
    hashesOfSyntheticRequests:samples,comparisons:rows,simulatedTimeInjections:{short:short.recalls,long:long.recalls},
    mockUsageOnly:long.shots,syntheticSessionTotals:long.totals,sameBodiesWithDifferentMockUsage:repeat.shots,
    providerRequests:0,liveCacheTokens:null,costSavings:null,stablePrefixDeltaInterpretation:'UTF-8 bytes of fields; not provider tokens or server-side field order'}))
}finally{globalThis.fetch=originalFetch;Date.now=originalNow}
