/**
 * 编译按原料小批做同指，再按同指结果一页一页写。
 * 这批真的改了页面，才记一次缺口。某一轮中断不改已经写好的页面。
 */

/** 一个编译 lead 一次处理的原料上限。只限制规模，不按标题把原料归类。 */
export const COMPILE_BATCH_LIMIT = 8

/** 一个采集 lead 一次深挖的原料上限。 */
export const COLLECT_BATCH_LIMIT = 4

/** 一次同指调用最多几条。 */
export const JUDGEMENT_CALL_LIMIT = 6

/** 一次抽取提交最多几个节点或关系。 */
export const EXTRACT_CALL_LIMIT = 12

/** 一个写页 lead 最多承接几条同指结果。 */
export const WRITE_PAGE_LIMIT = 4

/**
 * 按原料原顺序切到上限以内。一条原料只出现一次。
 * 创建时间、启用、软删除这类含义由编译模型判断，不在这里归类。
 * @param {object[]} materials
 * @returns {Array<{id: string, title: string, materialIds: string[]}>}
 */
export function compileBatches(materials) {
  const ids = []
  const seen = new Set()
  for (const material of materials ?? []) {
    if (!material?.id || seen.has(material.id)) continue
    seen.add(material.id)
    ids.push(material.id)
  }
  const batches = []
  const parts = Math.ceil(ids.length / COMPILE_BATCH_LIMIT)
  for (let index = 0; index < parts; index++) {
    batches.push({
      id: `batch:${index + 1}`,
      title: parts > 1 ? `第 ${index + 1} 批` : '本批',
      materialIds: ids.slice(index * COMPILE_BATCH_LIMIT, (index + 1) * COMPILE_BATCH_LIMIT),
    })
  }
  return batches
}

/**
 * 采集深挖按原料顺序切小批。
 * @param {string[]} ids
 * @returns {Array<{id: string, title: string, materialIds: string[]}>}
 */
export function collectBatches(ids) {
  const list = []
  const seen = new Set()
  for (const id of ids ?? []) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue
    seen.add(id)
    list.push(id)
  }
  const batches = []
  const parts = Math.ceil(list.length / COLLECT_BATCH_LIMIT)
  for (let index = 0; index < parts; index++) {
    batches.push({
      id: `collect:${index + 1}`,
      title: parts > 1 ? `第 ${index + 1} 批` : '本批',
      materialIds: list.slice(index * COLLECT_BATCH_LIMIT, (index + 1) * COLLECT_BATCH_LIMIT),
    })
  }
  return batches
}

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

/**
 * 只有同指批。写页由调用方在这批确实有可落页的同指结果之后再追加。
 * 缺口记录由调用方在确实改过页面之后再追加。
 * @param {object[]} materials
 * @returns {Array<{phase: 'identity', title: string, batch: object}>}
 */
export function compileRoundPlan(materials) {
  return compileBatches(materials).map((batch) => ({ phase: 'identity', title: `${batch.title}同指`, batch }))
}

/**
 * 写页这一轮。没有可落页的同指结果时不要排进去。
 * @param {{id?: string, title?: string, materialIds?: string[]}} batch
 * @param {object[]} decisions
 * @returns {{phase: 'write', title: string, batch: object, decisions: object[]}}
 */
export function compileWriteStep(batch, decisions) {
  return {
    phase: 'write',
    title: `${batch?.title ?? '这一批'}写页`,
    batch,
    decisions: Array.isArray(decisions) ? decisions : [],
  }
}

/**
 * 写页按条数再切开，避免一个会话写太多页。
 * @param {object} batch
 * @param {object[]} decisions
 * @returns {object[]}
 */
export function compileWritePlan(batch, decisions, pages = []) {
  const rows = Array.isArray(decisions) ? decisions : []
  const scope = Array.isArray(pages) ? pages : []
  if (rows.length === 0) {
    if (scope.length === 0) return []
    return [{
      phase: 'write',
      title: `${batch?.title ?? '这一批'}写页`,
      batch,
      decisions: [],
      pages: scope,
    }]
  }
  const parts = Math.ceil(rows.length / WRITE_PAGE_LIMIT)
  const plan = []
  for (let index = 0; index < parts; index++) {
    const slice = rows.slice(index * WRITE_PAGE_LIMIT, (index + 1) * WRITE_PAGE_LIMIT)
    plan.push({
      phase: 'write',
      title: parts > 1 ? `${batch?.title ?? '这一批'}写页（${index + 1}/${parts}）` : `${batch?.title ?? '这一批'}写页`,
      batch,
      decisions: slice,
      ...(index === 0 && scope.length > 0 ? { pages: scope } : {}),
    })
  }
  return plan
}

/**
 * 缺口记录这一轮。没有改过页面时不要排进计划。不写页面。
 * @returns {{phase: 'check', title: string}}
 */
export function compileCheckStep() {
  return { phase: 'check', title: '缺口记录' }
}

/**
 * 按计划逐轮调用。一轮抛错只记在这一轮上，后面的轮次继续。
 * 取消仍向外抛。
 * @param {object[]} plan
 * @param {(step: object) => Promise<object>} runLead
 * @returns {Promise<object[]>}
 */
export async function runCompileRounds(plan, runLead) {
  const rounds = []
  for (const step of plan ?? []) {
    const startedAt = new Date().toISOString()
    try {
      const lead = await runLead({ ...step, startedAt })
      rounds.push({ ...step, startedAt, finished: true, lead })
    } catch (err) {
      if (err?.code === 'cancelled') throw err
      rounds.push({
        ...step,
        startedAt,
        finished: false,
        reason: String(err?.message ?? err),
      })
    }
  }
  return rounds
}
