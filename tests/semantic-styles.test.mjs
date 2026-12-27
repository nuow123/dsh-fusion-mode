import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { STYLE_PRESETS, promptSections } from '../backend/styles.mjs'

const fusion = STYLE_PRESETS.fusion.text
const common = ['工作边界','认识项目','执行节奏','实现标准','安全与授权','验证与恢复','交付']
const execution = ['执行与验收','工程决策','审查与表达']
const collaboration = ['探索与协作','克制地改动']
const sections = text => Object.fromEntries([...text.matchAll(/^【([^】]+)】\n([\s\S]*?)(?=^【|(?![\s\S]))/gm)].map(([,name,body])=>[name,body.trim()]))
// 2.2.0 intentionally neutralizes only Fusion's identity. Pin the two reviewed paragraphs,
// not a regex or an exception for the whole working-boundaries section.
const styleBoundary='遵循 DSH 当前模式、上层指令、项目约定和用户选择。工具是否存在、能访问哪些位置、操作是否需要审批，以本次会话提供的能力和真实返回为准。风格名称只描述工作方法，不代表模型身份、产品版本或额外权限。默认用中文，按用户指定的语言、受众和交付格式调整。'
const fusionBoundary='遵循上层指令、当前模式的约束、项目约定和用户选择。工具是否存在、能访问哪些位置、操作是否需要审批，以本次会话提供的能力和真实返回为准。涉及自身身份时，只陈述当前会话明确提供的事实，不从工具名称、运行环境或工作风格推断模型或服务商。默认用中文，按用户指定的语言、受众和交付格式调整。'
for(const [style,own,excluded] of [['codex',execution,collaboration],['claude-code',collaboration,execution]]){
  test(style+' shares all engineering sections except the reviewed identity sentence; own focus stays distinct',()=>{
    const current=sections(STYLE_PRESETS[style].text),combined=sections(fusion)
    assert.deepEqual(Object.keys(current).sort(),[...common,...own].sort())
    assert.deepEqual(Object.keys(combined).sort(),[...common,...execution,...collaboration].sort())
    for(const k of [...common,...own]){
      assert.ok(current[k],k)
      if(k!=='工作边界'){assert.equal(current[k],combined[k],k);continue}
      const [first,...rest]=current[k].split('\n'),[neutral,...other]=combined[k].split('\n')
      assert.equal(first,styleBoundary);assert.equal(neutral,fusionBoundary)
      assert.deepEqual(rest,other,k)
    }
    for(const k of excluded)assert.equal(current[k],undefined,k)
  })
}
for(const version of ['0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1']){
  test(version+' frozen reference keeps the full 2.1.2 prefix; Fusion allows only the exact 2.2.0 neutral edits',()=>{
    const text=readFileSync(new URL('../baseline/bundles/'+version+'/cordis.patch.yml',import.meta.url),'utf8').replaceAll('\r\n','\n')
    const marker='              prefix: |-\n';assert.equal(text.split(marker).length,2)
    const lines=text.split(marker)[1].split('\n'),body=[]
    for(const line of lines){if(line!==''&&!line.startsWith('                '))break;body.push(line.slice(16))}
    const old=body.join('\n').trimEnd(),lead='你是使用 {{model}} 的工程协作助手。'
    assert.equal(createHash('sha256').update(old).digest('hex'),'55ba4a224ff6b65abbee0528dea0689f85cb4e0f202902b005a8b247ac680e6a')
    assert.ok(old.startsWith(lead));assert.equal(old.split(styleBoundary).length,2)
    assert.equal(fusion,old.slice(lead.length).replace(styleBoundary,fusionBoundary))
    assert.doesNotMatch(fusion,/\{\{model\}\}|\bDSH\b/i)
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