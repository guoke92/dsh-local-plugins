/**
 * 采集/编译进行中的进度行。
 *
 * 宿主任务在结算时会清掉 progress，所以这一行只描述「正在发生的事」：
 * 数据源、原料、完成数、阶段、一句话。任务种类在 job.kind 上，不写进行里。
 * 页面只解析这一行，不再为进度另打一次 /wiki task。
 */

/**
 * @param {object} state
 * @returns {string}
 */
export function progressLine(state) {
  const tokens = []
  const datasourceId = Number(state?.datasourceId)
  if (Number.isInteger(datasourceId) && datasourceId > 0) tokens.push(`ds:${datasourceId}`)
  if (state?.materialId) tokens.push(`mat:${state.materialId}`)
  const total = Number(state?.total) || 0
  if (total > 0) tokens.push(`${Number(state?.done) || 0}/${total}`)
  if (state?.phase) tokens.push(String(state.phase))
  const head = tokens.join(' ')
  const message = String(state?.message ?? '').trim()
  if (head && message) return `${head} · ${message}`
  return head || message
}

/**
 * @param {string} line
 * @returns {{ datasourceId?: number, materialId?: string, done: number, total: number, phase: string, message: string }}
 */
export function parseProgressLine(line) {
  const text = String(line ?? '')
  const splitAt = text.indexOf(' · ')
  const head = splitAt === -1 ? text : text.slice(0, splitAt)
  const message = splitAt === -1 ? '' : text.slice(splitAt + 3).trim()
  let datasourceId
  let materialId
  let done = 0
  let total = 0
  let phase = ''
  for (const token of head.trim().split(/\s+/).filter(Boolean)) {
    if (token.startsWith('ds:')) {
      const id = Number(token.slice(3))
      if (Number.isInteger(id)) datasourceId = id
    } else if (token.startsWith('mat:')) {
      materialId = token.slice(4)
    } else if (/^\d+\/\d+$/.test(token)) {
      const [left, right] = token.split('/')
      done = Number(left)
      total = Number(right)
    } else if (!phase) {
      phase = token
    }
  }
  return { datasourceId, materialId, done, total, phase, message }
}
