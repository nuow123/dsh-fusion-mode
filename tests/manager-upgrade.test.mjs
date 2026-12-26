
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {initProfile,loadProfileDirectory} from '@deepseek-ai/dsh-app-boot'
import {runPluginCommand} from '@deepseek-ai/dsh-plugin-manager/operations'
const [v,d,pnpm,oldFile,newFile]=process.argv.slice(2),prof=path.join(d,'profile')
initProfile(prof,['@deepseek-ai/dsh-web-app'])
const oldPersona=path.join(d,'home','.dsh-fusion-mode','persona.md');fs.mkdirSync(path.dirname(oldPersona),{recursive:true});fs.writeFileSync(oldPersona,'QA_MANAGER_LEGACY_ONLY','utf8')
const installAnchor=path.resolve('node_modules/@deepseek-ai/dsh/package.json')
const context={dir:prof,profile:'fusion-integration-fixture',installAnchor,cwd:d}
const opt={command:process.execPath,args:[pnpm],execution:'cli',lockWaitMs:12000,outputBytes:8000}
const reports=[]
for(const [phase,file,version] of [['old',oldFile,'1.3.0'],['new',newFile,'2.1.2']]){
 const r=await runPluginCommand(context,['add','--offline','--ignore-scripts','--store-dir',path.join(d,'pnpm-store'),file],opt)
 reports.push({phase,exit:r.exitCode});if(r.exitCode!==0)throw Error('official package manager '+phase+' exit '+r.exitCode+' '+String(r.logPath))
 const mf=JSON.parse(fs.readFileSync(path.join(prof,'package.json'))),installed=JSON.parse(fs.readFileSync(path.join(prof,'node_modules/@local/dsh-fusion-mode/package.json')))
 assert.equal(installed.version,version);assert.equal(installed.engines.dsh,v);assert.equal(mf.dsh.profile.bundles.filter(x=>x==='@local/dsh-fusion-mode').length,1)
 const view=loadProfileDirectory('integration-test',prof,installAnchor);assert.deepEqual(view.skippedBundles,[]);assert(view.layers.find(l=>l.packageName==='@local/dsh-fusion-mode'))
 assert.equal(fs.readFileSync(oldPersona,'utf8'),'QA_MANAGER_LEGACY_ONLY');Object.assign(reports.at(-1),{packageVersion:version,nativeActivatedExactlyOnce:true,profileLoad:true,legacyUnchanged:true})
}
console.log(JSON.stringify({v,reports,synthetic:d}))
