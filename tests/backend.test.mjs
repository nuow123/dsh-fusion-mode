import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {createStore,dataRootForHome} from '../backend/store.mjs'
import {renameWithRetry} from '../backend/atomic.mjs'
const optional={id:'tool-web',label:'Web',mutable:true,defaultEnabled:true}
const protectedRow={id:'agent-instructions',label:'Project rules',mutable:true,defaultEnabled:true}
const unavailable={id:'tool-document',label:'Document',mutable:true,defaultEnabled:false}
const catalog=[
  {id:'fusion',label:'Fusion',rows:[optional,protectedRow,unavailable,{id:'tool-cordis',label:'Cordis',mutable:false,defaultEnabled:true}]},
  {id:'minimal',label:'Minimal',rows:[protectedRow]},
]
const temp=process.env.FUSION_TEST_ROOT||os.tmpdir()
const make=()=>{
  const home=fs.mkdtempSync(path.join(temp,'fusion-backend-fixture-'))
  const root=dataRootForHome(home)
  const store=createStore({root,catalog})
  const api=(action,payload={})=>store.dispatch({action,payload})
  const ok=(action,payload)=>{const r=api(action,payload);assert.equal(r.ok,true,JSON.stringify(r));return r.data}
  const err=(action,payload,code)=>{const r=api(action,payload);assert.equal(r.ok,false,JSON.stringify(r));assert.equal(r.error.code,code,JSON.stringify(r));return r}
  return {root,home,store,api,ok,err}
}
test('read-only list, legacy persona untouched, distinct assistant and native session selection',()=>{
  const {home,root,store,ok,err}=make()
  assert.equal(fs.existsSync(root),false)
  assert.deepEqual(ok('list').assistants.map(a=>a.id),['fusion'])
  assert.equal(fs.existsSync(root),false)
  fs.mkdirSync(path.dirname(root))
  const old=path.join(path.dirname(root),'persona.md')
  const oldBytes=Buffer.from('LEGACY_PERSONAL {{model}}')
  fs.writeFileSync(old,oldBytes)
  const a=ok('create',{config:{name:'同名',promptMode:'append',prompt:'USER_A {{model}}',overrides:{'tool-web':false}}})
  const b=ok('create',{config:{name:'同名',style:'codex',promptMode:'replace',prompt:'USER_B {{model}}'}})
  assert.notEqual(a.id,b.id)
  assert.match(a.id,/^fusion-a-[a-f0-9]{32}$/)
  assert.ok(fs.existsSync(path.join(root,a.id+'.json')))
  assert.ok(fs.existsSync(path.join(root,b.id+'.json')))
  const sa=store.resolveSelection(a.id),sb=store.resolveSelection(b.id)
  assert.deepEqual(sa.disabledRows,['tool-web'])
  assert.equal(sa.promptSections.length,2)
  assert.deepEqual(sa.promptSections[1],{kind:'personal',text:'USER_A {{model}}',interpolate:false,complete:false})
  assert.deepEqual(sb.promptSections,[{kind:'prefix',text:'USER_B {{model}}',interpolate:false,complete:false}])
  assert.ok(!JSON.stringify(sa).includes('USER_B'))
  assert.ok(!JSON.stringify(sb).includes('USER_A'))
  assert.ok(!JSON.stringify(sa).includes('LEGACY_PERSONAL'))
  assert.deepEqual(store.resolveSelection('fusion'),{id:'fusion',legacy:true})
  assert.throws(()=>store.resolveSelection('fusion-a-'+'0'.repeat(32)),{code:'notFound'})
  err('update',{id:'fusion',expectedRevision:'x',changes:{}},'invalidId')
  assert.deepEqual(fs.readFileSync(old),oldBytes)
  assert.equal(fs.readdirSync(root).some(n=>n.startsWith('.fusion-')),false)
})
test('catalog only safe row mutable; no enabling disabled, injecting rows, changing policy, base or empty replacement',()=>{
  const {ok,err,store}=make()
  const modes=ok('catalog').baseModes
  assert.deepEqual(modes[0].rows.filter(x=>x.mutable).map(x=>x.id),['tool-web'])
  for(const [id,value] of [['agent-instructions',false],['tool-cordis',false],['tool-document',true],['tool-document',false],['arbitrary-tool',true]])
    err('create',{config:{overrides:{[id]:value}}},'protectedPlugin')
  err('create',{config:{baseMode:'unknown'}},'unsupportedBase')
  err('create',{config:{promptMode:'complete',prompt:'  '}},'invalidInput')
  const full=ok('create',{config:{promptMode:'complete',prompt:'literal {{model}}'}})
  assert.deepEqual(store.resolveSelection(full.id).promptSections,[{kind:'prefix',text:'literal {{model}}',interpolate:false,complete:true}])
  err('create',{config:{promptMode:'replace',prompt:'   '}},'invalidInput')
  err('create',{config:{prompt:'bad\u0000'}},'invalidInput')
  err('create',{config:{prompt:'x'.repeat(65_537)}},'invalidInput')
  err('create',{config:{prompt:'\ud800'}},'invalidInput')
  err('create',{config:{scope:'unsafe',approval:false}},'invalidInput')
  let a=ok('create',{config:{overrides:{'tool-web':false}}})
  err('update',{id:a.id,expectedRevision:a.revision,changes:{baseMode:'minimal'}},'invalidInput')
  err('update',{id:a.id,expectedRevision:a.revision,changes:{baseMode:'minimal',overrides:{'tool-web':false}}},'protectedPlugin')
  a=ok('update',{id:a.id,expectedRevision:a.revision,changes:{overrides:{'tool-web':true}}})
  assert.deepEqual(store.resolveSelection(a.id).disabledRows,[])
  a=ok('update',{id:a.id,expectedRevision:a.revision,changes:{baseMode:'minimal',overrides:{}}})
  assert.equal(store.resolveSelection(a.id).baseMode,'minimal')
})
test('CRUD copy/export/import, source revision conflict, history restore, soft delete and native picker refusal',()=>{
  const {root,ok,err,store}=make()
  const a=ok('create',{config:{name:'A',style:'claude-code',promptMode:'append',prompt:'first'}})
  const b=ok('update',{id:a.id,expectedRevision:a.revision,changes:{prompt:'second'}})
  err('update',{id:a.id,expectedRevision:a.revision,changes:{prompt:'stale'}},'conflict')
  err('delete',{id:a.id,expectedRevision:a.revision},'conflict')
  err('copy',{id:a.id,expectedRevision:a.revision},'conflict')
  err('restore',{id:a.id,expectedRevision:a.revision,n:1},'conflict')
  assert.equal(ok('getRevision',{id:a.id,n:1}).config.prompt,'first')
  assert.deepEqual(ok('history',{id:a.id}).map(x=>x.n),[2,1])
  const c=ok('restore',{id:a.id,expectedRevision:b.revision,n:1})
  assert.equal(c.config.prompt,'first')
  assert.deepEqual(c.history.map(h=>h.n),[3,2,1])
  const same=ok('update',{id:a.id,expectedRevision:c.revision,changes:{prompt:'first'}})
  assert.equal(same.revision,c.revision)
  const duplicate=ok('copy',{id:c.id,expectedRevision:c.revision,name:'B'})
  assert.notEqual(duplicate.id,c.id)
  assert.equal(duplicate.config.prompt,'first')
  assert.equal(duplicate.generation,1)
  const exported=ok('export',{id:duplicate.id})
  assert.deepEqual(Object.keys(exported).sort(),['config','format','version'])
  err('import',{document:{...exported,id:'fusion'}},'invalidInput')
  err('import',{document:{...exported,config:{...exported.config,overrides:{'agent-instructions':false}}}},'protectedPlugin')
  const imported=ok('import',{document:JSON.parse(JSON.stringify(exported))})
  assert.notEqual(imported.id,duplicate.id)
  const removed=ok('delete',{id:c.id,expectedRevision:c.revision})
  assert.equal(removed.deleted,true)
  assert.ok(fs.existsSync(path.join(root,c.id+'.json')))
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,c.id+'.json'),'utf8')).deleted,true)
  err('get',{id:c.id},'notFound')
  assert.throws(()=>store.resolveSelection(c.id),{code:'notFound'})
  assert.deepEqual(ok('list').assistants.map(x=>x.id).sort(),['fusion',duplicate.id,imported.id].sort())
})
test('bounded revisions keep monotonic ids, UTF-8 byte counts, literal default ignores retained draft',()=>{
  const {ok,store}=make()
  let a=ok('create',{config:{promptMode:'default',prompt:'保留草稿'}})
  assert.equal(store.resolveSelection(a.id).promptSections.length,1)
  for(let i=0;i<35;i++)a=ok('update',{id:a.id,expectedRevision:a.revision,changes:{promptMode:'append',prompt:'中文'+i}})
  assert.equal(a.history.length,30)
  assert.equal(a.generation,36)
  assert.equal(a.history[0].n,36)
  assert.equal(a.history.at(-1).n,7)
  assert.equal(a.history[0].bytes,Buffer.byteLength('中文34'))
})
test('external stale change detects content digest; corrupt record preserved; lock and unsafe linked data rejected',()=>{
  const {root,ok,err}=make()
  const a=ok('create',{config:{name:'A'}})
  const file=path.join(root,a.id+'.json')
  fs.appendFileSync(file,'\n')
  err('update',{id:a.id,expectedRevision:a.revision,changes:{name:'stale'}},'conflict')
  const valid=fs.readFileSync(file)
  fs.writeFileSync(file,'bad JSON')
  err('get',{id:a.id},'invalidRecord')
  assert.equal(ok('list').issues[0].code,'invalidRecord')
  assert.equal(fs.readFileSync(file,'utf8'),'bad JSON')
  fs.writeFileSync(file,valid)
  const lock=path.join(root,'.fusion-write.lock')
  fs.writeFileSync(lock,'foreign lock',{flag:'wx'})
  err('create',{config:{name:'B'}},'busy')
  assert.equal(fs.readFileSync(lock,'utf8'),'foreign lock')
  fs.unlinkSync(lock)
  const linked=path.join(root,'link-test.json')
  fs.linkSync(file,linked)
  err('get',{id:a.id},'unsafePath')
  fs.unlinkSync(linked)
  assert.equal(ok('get',{id:a.id}).config.name,'A')
  err('get',{id:'../../persona.md'},'invalidId')
})
test('different process uses persisted state; concurrent process guard is not an in-memory mock',()=>{
  const {root,ok}=make()
  const a=ok('create',{config:{name:'persist'}})
  const code='import {createStore} from '+JSON.stringify(new URL('../backend/store.mjs',import.meta.url).href)+';const s=createStore({root:process.argv[1],catalog:JSON.parse(process.argv[2])});console.log(JSON.stringify(s.dispatch({action:"get",payload:{id:process.argv[3]}})))'
  const r=spawnSync(process.execPath,['--input-type=module','-e',code,root,JSON.stringify(catalog),a.id],{encoding:'utf8',windowsHide:true})
  assert.equal(r.status,0,r.stderr)
  assert.equal(JSON.parse(r.stdout).data.config.name,'persist')
})
test('redirected root cannot be written',()=>{
  const {root,home,err}=make()
  const other=fs.mkdtempSync(path.join(temp,'fusion-backend-redirect-fixture-'))
  fs.mkdirSync(path.dirname(root))
  fs.symlinkSync(other,root,'junction')
  err('create',{config:{name:'no'}},'unsafePath')
  assert.deepEqual(fs.readdirSync(other),[])
  assert.ok(fs.existsSync(home))
})
test('ported Windows rename retry handles retryable codes only',()=>{
  let calls=0;const waits=[]
  renameWithRetry('a','b',{rename(){if(++calls<3)throw Object.assign(new Error(),{code:'EPERM'})},sleep(ms){waits.push(ms)}})
  assert.equal(calls,3);assert.deepEqual(waits,[20,40])
  assert.throws(()=>renameWithRetry('a','b',{rename(){throw Object.assign(new Error(),{code:'ENOENT'})},sleep(){assert.fail()}}),{code:'ENOENT'})
})

test('Built-in prompts keep product and model labels out of the prompt', async () => {
  const {STYLE_PRESETS} = await import('../backend/styles.mjs')
  const complete = fs.readFileSync(new URL('../complete-prompt.zh.md',import.meta.url),'utf8')
  for (const text of [...Object.values(STYLE_PRESETS).map(style=>style.text), complete]) {
    assert.doesNotMatch(text, /dsh|deepseek|codex|claude|openai|gpt|\{\{model\}\}/i)
  }
  assert.match(STYLE_PRESETS.fusion.text, /当前模式的约束/)
})
