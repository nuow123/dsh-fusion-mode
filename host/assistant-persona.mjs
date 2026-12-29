// Only adapter-owned opaque tokens enter Cordis config. User text never passes
// through loader config/expression evaluation. Mounted generations own snapshots.
import { randomBytes } from 'node:crypto'
import {promptOrders,requireHost} from './compat.mjs'
import {STYLE_PRESETS} from '../backend/styles.mjs'
const plans = new Map()
export const name = 'fusion-assistant-persona'
export const inject = ['systemPrompt']
export function stagePlan(plan) {
  requireHost(typeof plan?.suffix==='string'&&Array.isArray(plan.promptSections)&&
    plan.promptSections.length>=1&&plan.promptSections.length<=2&&plan.promptSections.every((s,i)=>
      s.kind===(i===0?'prefix':'personal')&&typeof s.text==='string'&&(s.complete===false||
        (s.complete===true&&plan.promptSections.length===1&&s.interpolate===false&&s.text.trim().length>0))&&
      (s.interpolate===false||(i===0&&s.interpolate===true&&s.text===STYLE_PRESETS.fusion.text))),'prompt')
  const token = randomBytes(24).toString('hex')
  plans.set(token, {suffix:plan.suffix,promptSections:plan.promptSections.map(s=>({...s}))})
  return {token, release:()=>plans.delete(token)}
}
export function apply(ctx, config) {
  const plan = plans.get(config?.token)
  if (!plan) throw new Error('Fusion assistant snapshot unavailable')
  const {prefix:prefixOrder,suffix:suffixOrder}=promptOrders(ctx.systemPrompt)
  for (const section of plan.promptSections) {
    ctx.systemPrompt.section({
      name:section.kind==='prefix'?'deployment:persona-prefix':'deployment:fusion-personal',
      order:prefixOrder+(section.kind==='prefix'?0:0.5),
      text:section.text, interpolate:section.interpolate===true, complete:section.complete
    })
  }
  ctx.systemPrompt.section({name:'deployment:persona-suffix',
    order:suffixOrder,text:plan.suffix})
}
