// In-memory contract tests; these do not count as a full-client or account-provider test.
import assert from "node:assert/strict";
import fs from "node:fs"; import vm from "node:vm";
import test from "node:test";
const src=fs.readFileSync(new URL("../host/client-wrapper.js",import.meta.url),"utf8");
const macro="/*__FUSION_EDITOR_BODY__*/";
const get=JSON.stringify, wait=()=>new Promise(r=>setImmediate(r));
const native="@deepseek-ai/dsh-client-ui-agent-preset";
function rig({module=native,ambiguous=false,extraMain=false,resp=()=>({ok:true}),failStore=false}={}){
  let component,send,stop,requests=[],visible=true,invalid=0;
  const seats=new Map,faces=[],pending=[],read=()=>new Promise(r=>pending.push(r));
  const make=(id)=>{if(!seats.has(id)){let value={current:id??"standard",busy:false,introduce:true,error:{reason:"preserve"},options:[{id:"standard"}]};seats.set(id,{getSnapshot:()=>value,set(n){if(failStore)throw Error();value=n}})}return seats.get(id)};
  const sessions={list:{getSnapshot:()=>({byId:{s1:{id:"s1",blank:true,retainedBy:{mainView:1}},old:{id:"old",blank:false,retainedBy:{mainView:1}},hidden:{id:"hidden",blank:true,retainedBy:{mainView:0}},...(extraMain?{s2:{id:"s2",blank:true,retainedBy:{mainView:1}}}:{})}})},binding:id=>id==="s1"||id==="s2"?{}:undefined};
  const slot={module,inject:id=>{faces.push(id);return {hooks:{agentPresetSeat:make(id)},load(){invalid++},select(){invalid++}}}};
  const slots={entriesOfSlot:k=>{if(k!=="conversation.hero.agentPreset")return [];return ambiguous?[slot,slot]:[slot]},inject:(k,fn)=>fn(),register:(row,c)=>{component=c}};
  const remote={agentPresets:{list:read,select:()=>{invalid++}}};
  const react={useRef:()=>({current:{ownerDocument:{createElement:()=>({remove(){}})},append(){}}}),useLayoutEffect:fn=>{fn()},createElement(){}};
  const ctx={inject:(needs,fn)=>{assert.equal(get(needs),get(["remote","remote.agentPresets","sessions"]));fn({remote,sessions,effect(){}})},get:k=>({slots,remote,sessions})[k],effect:fn=>{const off=fn(),old=stop;stop=()=>{off?.();old?.()}}};
  const window={addEventListener(){},removeEventListener(){},__ModuleLoader__:{load:r=>r.factory(()=>react).apply(ctx)}};
  vm.runInNewContext(src.replace(macro,'function mountFusionEditor(r,o){take(o.request);return {canLeave:()=>true,destroy(){}}}'),
    {window,TextEncoder,take:fn=>{send=fn},fetch:async(_p,o)=>{requests.push(o);return {ok:true,json:async()=>resp()}}});
  component();return {make,send:(action)=>send({action,payload:{}}),pending,faces,stop,invalid:()=>invalid,requests,sessions};
}
const list=(...presets)=>({ok:true,value:{presets}});
test("native options only, excludes broken and unknown fields; earlier session bindings never enumerated for mutation",async()=>{
  const f=rig(),before=f.make("s1").getSnapshot(),past=f.make("old").getSnapshot();
  assert.equal((await f.send("create")).ok,true);f.pending[0](list({id:"standard",isDefault:true},{id:"2",name:"B",description:"desc",secret:"NEVER"},{id:"x",broken:"unavailable"}));await wait();
  assert.deepEqual(f.faces,[undefined,"s1"]);assert.equal(f.make("old").getSnapshot(),past);
  const n=f.make("s1").getSnapshot();assert.equal(n.current,before.current);assert.equal(n.error,before.error);assert.equal(n.introduce,before.introduce);assert.equal(n.busy,before.busy);
  assert.equal(get(n.options),get([{id:"standard"},{id:"2",name:"B",description:"desc"}]));assert.equal(f.invalid(),0);
});
test("all six writes each request exactly one list; public reads and failed operations never notify",async()=>{
  const f=rig();for(const a of ["create","update","copy","delete","restore","import"])await f.send(a);
  assert.equal(f.pending.length,6);for(const a of ["catalog","list","get","export","getRevision","history"])await f.send(a);
  assert.equal(f.pending.length,6);
  const bad=rig({resp:()=>({ok:false,error:{code:"conflict"}})});assert.equal((await bad.send("update")).ok,false);assert.equal(bad.pending.length,0);
});
test("only the latest authoritative list can replace options",async()=>{
  const f=rig();await f.send("create");await f.send("delete");f.pending[1](list({id:"current"}));await wait();
  f.pending[0](list({id:"outdated"}));await wait();assert.equal(get(f.make(undefined).getSnapshot().options),get([{id:"current"}]));
});
test("malformed roster, denied read and duplicate identity leave existing options intact",async()=>{
  const f=rig(),before=f.make(undefined).getSnapshot();for(const response of [{ok:false},list({id:"a"},{id:"a"}),list({id:"a",name:2}),{ok:true,value:{presets:null}}]){
    await f.send("restore");f.pending.at(-1)(response);await wait();assert.equal(f.make(undefined).getSnapshot(),before)
  }
});
test("substitute/ambiguous registered picker and disposed scope are never touched",async()=>{
  for(const settings of [{module:"other"},{ambiguous:true},{}]){const f=rig(settings);await f.send("copy");
    if(!Object.keys(settings).length)f.stop();f.pending[0](list({id:"x"}));await wait();assert.deepEqual(f.faces,[])}
});
test("ambiguous active blank never fans out; view-only failure cannot retry an acknowledged write",async()=>{
  const f=rig({extraMain:true});await f.send("import");f.pending[0](list({id:"x"}));await wait();assert.deepEqual(f.faces,[undefined]);
  const g=rig({failStore:true});await g.send("import");g.pending[0](list({id:"x"}));await wait();assert.equal(g.requests.length,1);assert.equal(g.invalid(),0);
});

test("an absent or incomplete native Settings slot does not register a substitute or contact the backend",()=>{
  for(const slots of [undefined,{}, {register() {assert.fail("unexpected registration")}}, {inject(){assert.fail("unexpected injection")}}]){
    let called=0
    const ctx={get:()=>slots}
    const window={__ModuleLoader__:{load:r=>r.factory(()=>({})).apply(ctx)}}
    vm.runInNewContext(src.replace(macro,"function mountFusionEditor(){throw Error('should not mount')}"),
      {window,fetch:()=>{called++}})
    assert.equal(called,0)
  }
})
