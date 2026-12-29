// Compare the exact editor projection with the runtime compiler, using synthetic data only.
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import {createStore,dataRootForHome} from '../backend/store.mjs'
import {STYLE_PRESETS,promptSections} from '../backend/styles.mjs'
const src=fs.readFileSync(new URL('../frontend/client.js',import.meta.url),'utf8')
const view=vm.runInNewContext(src.slice(0,src.indexOf('export function mountFusionEditor('))+';fusionDraftSections',{TextEncoder})
test('all four public texts match package sources; 80 mode/input combinations match runtime segment boundaries',()=>{
  const samples=['  literal {{model}} <test> 😀  ','line one\nline two','中'], silent=['',' \n\t ']
  for(const [style,preset] of Object.entries(STYLE_PRESETS)){
    for(const promptMode of ['default','append','replace','complete'])for(const prompt of [...samples,...silent]){
      const c={style,promptMode,prompt}
      if(['replace','complete'].includes(promptMode)&&!prompt.trim()){assert.equal(view(c,preset.text),null);continue}
      assert.deepEqual(Array.from(view(c,preset.text)),promptSections(c).map(x=>x.text))
    }
    assert.equal(view({style,promptMode:'append',prompt:'x'},undefined),null)
    assert.equal(view({style,promptMode:'append',prompt:'x'.repeat(65537)},preset.text),null)
  }
})
test('both current identities package the exact settings prefix and bootstrap only the editor',()=>{
  // Generate the same files as the production builders, entirely in memory. Never infer
  // shipping behavior from archived per-host YAML. compat-host exercises the actual registry.
  const root=fileURLToPath(new URL('../',import.meta.url))
  const code=[
    "import json,runpy",
    "g=runpy.run_path('host/generate.py'); n=runpy.run_path('build-npm.py'); b=g['bundle']()",
    "print(json.dumps([[json.loads(p['package.json'])['name'],p['cordis.patch.yml'].decode(),p['persona.zh.txt'].decode().strip()] for p in (b,n['npm_payload'](b))]))"
  ].join('\n')
  const files=JSON.parse(execFileSync(process.env.FUSION_TEST_PYTHON||(process.platform==='win32'?'python':'python3'),['-B','-c',code],{cwd:root,encoding:'utf8'}))
  assert.deepEqual(files.map(x=>x[0]),['@local/dsh-fusion-mode','dsh-fusion-mode'])
  for(const [name,patch,prefix] of files){
    assert.equal(patch,"- insert:\n    - id: fusion-editor\n      name: '"+name+"'\n")
    assert.equal(prefix,STYLE_PRESETS.fusion.text)
    assert.equal(view({style:'fusion',promptMode:'default',prompt:''},prefix)[0],prefix)
  }
})
test('catalog of static styles never depends on a legacy personal file or an individual record',()=>{
  const tmp=process.env.FUSION_TEST_ROOT;if(!tmp)throw Error('synthetic test root required')
  const home=fs.mkdtempSync(path.join(tmp,'synthetic-guide-')),store=createStore({root:dataRootForHome(home),catalog:[{id:'fusion',label:'融合',rows:[]}]})
  const read=()=>store.dispatch({action:'catalog',payload:{}}).data,first=read()
  assert.equal(first.hostPathStyle,process.platform==='win32'?'windows':'posix')
  assert.deepEqual(first.styles.map(s=>s.text),Object.values(STYLE_PRESETS).map(s=>s.text))
  assert.equal(first.styles[0].text,fs.readFileSync(new URL('../persona.zh.txt',import.meta.url),'utf8').trim())
  assert.deepEqual(fs.readdirSync(home),[])
  fs.mkdirSync(path.join(home,'.dsh-fusion-mode'))
  fs.writeFileSync(path.join(home,'.dsh-fusion-mode','persona.md'),'synthetic legacy marker')
  assert(store.dispatch({action:'create',payload:{config:{name:'synthetic',prompt:'synthetic assistant marker'}}}).ok)
  assert.deepEqual(read(),first)
  assert(!JSON.stringify(read()).includes(home))
  assert(!store.dispatch({action:'catalog',payload:{path:'persona.md'}}).ok)
})

test('history metadata never carries private excerpts from old revisions; explicit owner detail is preserved',()=>{
 const tmp=process.env.FUSION_TEST_ROOT;if(!tmp)throw Error('synthetic test root required')
 const s=createStore({root:dataRootForHome(fs.mkdtempSync(path.join(tmp,'history-metadata-'))),catalog:[{id:'fusion',label:'Fusion',rows:[]}]})
 const call=(action,payload)=>{const r=s.dispatch({action,payload});assert(r.ok);return r.data}
 const old='SYNTHETIC-PRIVATE-EARLIER',a=call('create',{config:{name:'same',prompt:old}}),b=call('create',{config:{name:'same',prompt:'SYNTHETIC-B'}})
 const saved=call('update',{id:a.id,expectedRevision:a.revision,changes:{prompt:'SYNTHETIC-CURRENT'}})
 for(const h of [saved.history,call('get',{id:a.id}).history,call('history',{id:a.id})]){
   assert(h.length>=2);assert(h.every(x=>x.preview===''&&Number.isInteger(x.bytes)),'history preview must be empty metadata');assert(!JSON.stringify(h).includes(old))
 }
 assert.equal(call('getRevision',{id:a.id,n:1}).config.prompt,old)
 assert.equal(call('get',{id:b.id}).config.prompt,'SYNTHETIC-B');assert.notEqual(a.id,b.id)
})

