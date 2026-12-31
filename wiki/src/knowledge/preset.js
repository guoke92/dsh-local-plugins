import { knowledgeTools } from '@local/contracts'
export const name = 'knowledge-preset'
export const inject = ['tools']
export function apply(ctx, config = {}) {
  ctx.effect(
    () => installAllow(ctx, config.kind === 'write' ? [knowledgeTools[1]] : knowledgeTools),
    'knowledge.preset',
  )
}

function installAllow(ctx, allow) {
  const names = [...allow]
  let dispose = null
  let applying = false
  const install = () => {
    if (dispose || applying) return Boolean(dispose)
    applying = true
    try {
      dispose = ctx.tools.restrict({ allow: names })
      return true
    } catch (err) {
      const message = String(err?.message ?? err)
      if (!message.includes('unknown inherited tool')) throw err
      return false
    } finally {
      applying = false
    }
  }
  if (install())
    return () => {
      dispose?.()
    }
  // Fail closed during late registration. Host restrictions intersect.
  const unblock = ctx.tools.restrict({ allow: [] })
  if (typeof ctx.on !== 'function') {
    ctx.tools.restrict({ allow: names })
    return () => {}
  }
  ctx.logger?.info?.(`wiki lead tools: waiting for ${names.length} inherited tools`)
  let stop = () => {}
  stop =
    ctx.on(
      'tools/change',
      () => {
        if (!install()) return
        unblock?.()
        ctx.logger?.info?.(`wiki lead tools: restricted inherited tools to ${names.join(', ')}`)
        stop()
      },
      { global: true },
    ) ?? (() => {})
  return () => {
    if (typeof stop === 'function') stop()
    dispose?.()
    if (!dispose) unblock?.()
  }
}
