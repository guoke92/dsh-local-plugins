/**
 * 挂在采集/编译预设里，把 lead 能看见的继承工具收成各自的一组。
 * 预设不注册委派工具。restrict 只收紧继承来的工具，点名的名字必须已经在继承层上。
 *
 * 宿主插件和预设是并行启动的。wiki 要等存储打开才注册 collect_* / wiki_*，
 * 若此时立刻 restrict，allow 点名的工具还不在继承层上，DSH 会抛错并把整个预设标成不可用。
 * 名字还没到齐时预设先挂上，等 tools/change 再收紧。
 */
import { COLLECT_LEAD_TOOL_ALLOW, COMPILE_LEAD_TOOL_ALLOW } from './pipeline-lead.js'

export const name = 'wiki-lead-tools'
export const inject = ['tools']

/**
 * @param {object} ctx
 * @param {{kind?: 'collect'|'compile'}} [config]
 */
export function apply(ctx, config = {}) {
  const kind = config.kind === 'compile' ? 'compile' : config.kind === 'collect' ? 'collect' : ''
  if (!kind) throw new Error('wiki lead tools require config.kind collect or compile')
  const allow = kind === 'compile' ? COMPILE_LEAD_TOOL_ALLOW : COLLECT_LEAD_TOOL_ALLOW
  ctx.effect(() => installAllow(ctx, allow), `wiki.leadTools.${kind}`)
}

/**
 * 继承层已经有这组名字时立刻收紧。缺名字时挂上 tools/change，到齐后再收紧。
 * restrict 自己会再发一次 tools/change，安装过程中忽略重入。
 * @param {object} ctx
 * @param {readonly string[]} allow
 * @returns {() => void}
 */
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
  if (install()) return () => { dispose?.() }
  if (typeof ctx.on !== 'function') {
    ctx.tools.restrict({ allow: names })
    return () => {}
  }
  ctx.logger?.info?.(`wiki lead tools: waiting for ${names.length} inherited tools`)
  let stop = () => {}
  stop = ctx.on('tools/change', () => {
    if (!install()) return
    ctx.logger?.info?.(`wiki lead tools: restricted inherited tools to ${names.join(', ')}`)
    stop()
  }, { global: true }) ?? (() => {})
  return () => {
    if (typeof stop === 'function') stop()
    dispose?.()
  }
}
