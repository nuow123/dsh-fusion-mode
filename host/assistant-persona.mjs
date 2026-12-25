// Only adapter-owned opaque tokens enter Cordis config. User text never passes
// through loader config/expression evaluation. Mounted generations own snapshots.
import { randomBytes } from 'node:crypto'
const plans = new Map()
export const name = 'fusion-assistant-persona'
export const inject = ['systemPrompt']
export function stagePlan(plan) {
  const token = randomBytes(24).toString('hex')
  plans.set(token, plan)
  return {token, release:()=>plans.delete(token)}
}
export function apply(ctx, config) {
  const plan = plans.get(config?.token)
  if (!plan) throw new Error('Fusion assistant snapshot unavailable')
  const prefixOrder = ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX')
  for (const section of plan.promptSections) {
    ctx.systemPrompt.section({
      name:section.kind==='prefix'?'deployment:persona-prefix':'deployment:fusion-personal',
      order:prefixOrder+(section.kind==='prefix'?0:0.5),
      text:section.text, interpolate:section.interpolate===true, complete:false
    })
  }
  ctx.systemPrompt.section({name:'deployment:persona-suffix',
    order:ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'),text:plan.suffix})
}
