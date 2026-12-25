/**
 * 采集和编译各自一次会话。这里只留提交上限和过程中断判据。
 */

/** 一次同指调用最多几条。 */
export const JUDGEMENT_CALL_LIMIT = 6

/** 一次抽取提交最多几个节点或关系。 */
export const EXTRACT_CALL_LIMIT = 12

/**
 * 整轮流程停了，不是某一页或某一条原料的内容缺口。
 * @param {unknown} detail
 * @returns {boolean}
 */
export function isProcessInterruption(detail) {
  const text = String(detail ?? '')
  return text.includes('pipeline lead idle without')
    || text.includes('pipeline lead unavailable')
    || text.includes('tool input is invalid JSON')
}
