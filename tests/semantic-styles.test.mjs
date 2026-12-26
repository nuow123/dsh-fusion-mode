import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { STYLE_PRESETS, promptSections } from '../backend/styles.mjs'

const fusion = STYLE_PRESETS.fusion.text
const common = ['工作边界','认识项目','执行节奏','实现标准','安全与授权','验证与恢复','交付']
const execution = ['执行与验收','工程决策','审查与表达']
const collaboration = ['探索与协作','克制地改动']
const sections = text => Object.fromEntries([...text.matchAll(/^【([^】]+)】\n([\s\S]*?)(?=^【|(?![\s\S]))/gm)].map(([,name,body])=>[name,body.trim()]))
for(const [style, own, excluded] of [['codex',execution,collaboration],['claude-code',collaboration,execution]]){
  test(style+' shares complete engineering guidance with Fusion but keeps its own focus',()=>{
    const current=sections(STYLE_PRESETS[style].text), combined=sections(fusion)
    for(const k of [...common,...own]){
      assert.ok(current[k],k)
      assert.equal(current[k],combined[k],k)
    }
    for(const k of excluded) assert.equal(current[k],undefined,k)
  })
}
for(const version of ['0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1']){
  test(version+' legacy YAML prefix equals the settings Fusion preset',()=>{
    const text=readFileSync(new URL('../baseline/bundles/'+version+'/cordis.patch.yml',import.meta.url),'utf8').replaceAll('\r\n','\n')
    const marker='              prefix: |-\n'
    assert.equal(text.split(marker).length,2)
    const lines=text.split(marker)[1].split('\n'), body=[]
    for(const line of lines){if(line!==''&&!line.startsWith('                '))break;body.push(line.slice(16))}
    assert.equal(body.join('\n').trimEnd(),fusion)
  })
}
test('personal tokens stay literal in append and replace for all four styles',()=>{
  assert.deepEqual(Object.keys(STYLE_PRESETS),['fusion','codex','claude-code','custom'])
  const prompt='Literal {{model}}'
  for(const [style, preset] of Object.entries(STYLE_PRESETS)){
    assert.equal(preset.interpolate,style==='fusion')
    const prefix={kind:'prefix',text:preset.text,interpolate:preset.interpolate,complete:false}
    assert.deepEqual(promptSections({style,prompt,promptMode:'append'}),[prefix,{kind:'personal',text:prompt,interpolate:false,complete:false}])
    assert.deepEqual(promptSections({style,prompt,promptMode:'replace'}),[{...prefix,text:prompt,interpolate:false}])
  }
})