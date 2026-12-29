// Pass only extracted release archives plus a new synthetic fixture root, never a real profile.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const {FUSION_TEST_ROOT:root,FUSION_OLD_PACKAGE:old,FUSION_NEW_PACKAGE:next}=process.env
test('two actual release payloads read four synthetic 2.4.0 modes without migration or rewriting IDs/revisions', {skip:!root||!old||!next},async()=>{
 const catalog=[{id:'fusion',label:'F',rows:[]}]
 const load=async(p,v)=>{assert.equal(JSON.parse(fs.readFileSync(path.join(p,'package.json'),'utf8')).version,v);return import(pathToFileURL(path.join(p,'backend/store.mjs')).href)}
 const a=await load(old,'2.4.0'),b=await load(next,'2.4.1')
 const home=fs.mkdtempSync(path.join(root,'synthetic-'));const dir=a.dataRootForHome(home);assert.equal(b.dataRootForHome(home),dir)
 const store=a.createStore({root:dir,catalog}),send=(s,action,payload={})=>{const r=s.dispatch({action,payload});assert.ok(r.ok,JSON.stringify(r));return r.data}
 const originals=['default','append','replace','complete'].map(promptMode=>send(store,'create',{config:{name:'S-'+promptMode,description:'s',style:'fusion',baseMode:'fusion',promptMode,prompt:'synthetic '+promptMode,overrides:{}}}))
 const snapshot=()=>Object.fromEntries(fs.readdirSync(dir,{recursive:true}).filter(n=>fs.lstatSync(path.join(dir,n)).isFile()).map(n=>[n,fs.readFileSync(path.join(dir,n)).toString('base64')]))
 const before=snapshot();for(const mod of [b,a]){const s=mod.createStore({root:dir,catalog});for(const orig of originals){const d=send(s,'get',{id:orig.id});assert.deepEqual(d.config,orig.config);assert.equal(d.revision,orig.revision);assert.equal(d.generation,orig.generation)}assert.deepEqual(snapshot(),before)}
})
