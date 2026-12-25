// Package-owned preferences, not copies or approximations of any private model/system prompt.
// Fusion is the user's own 1.3.0 persona. The other styles are original workflow preferences.
import fs from 'node:fs'
const fusion=fs.readFileSync(new URL('../persona.zh.txt',import.meta.url),'utf8').trim()
const presets={
  fusion:{id:'fusion',label:'融合',description:'延续 Fusion 工程协作习惯',text:fusion,interpolate:true},
  codex:{id:'codex',label:'Codex 风格',description:'面向代码的执行与可验证交付；原创偏好',text:'以工程任务为中心。先确认工作区、相关代码和验收条件；沿用现有结构，选择最小而完整的实现。检查已有修改，处理可复现的问题，优先从实际入口验证；交付时说明改动、测试与未验证的边界。遇到需要决定或授权的操作，先按宿主流程确认。',interpolate:false},
  'claude-code':{id:'claude-code',label:'Claude Code 风格',description:'探索、计划、协作与验证；原创偏好',text:'先理解任务与项目约定；复杂任务先探索依赖、制定简明步骤，再在授权范围内实施。适时沟通关键发现，保留用户已有工作，避免无关改动。逐项检查正确性和安全边界，真实报告结果；仅使用宿主实际提供且允许的工具。',interpolate:false},
  custom:{id:'custom',label:'自定义',description:'简洁的基础偏好，可追加或替换',text:'作为工程协作助手，按用户意图和当前宿主权限完成任务，验证结果并说明限制。',interpolate:false}
}
export const STYLE_PRESETS=Object.freeze(Object.fromEntries(Object.entries(presets).map(([k,v])=>[k,Object.freeze(v)])))
export function promptSections(config){
  const style=STYLE_PRESETS[config.style]
  if(config.promptMode==='replace')return [{kind:'prefix',text:config.prompt,interpolate:false,complete:false}]
  const sections=[{kind:'prefix',text:style.text,interpolate:style.interpolate,complete:false}]
  if(config.promptMode==='append'&&config.prompt.trim())sections.push({kind:'personal',text:config.prompt,interpolate:false,complete:false})
  return sections
}
