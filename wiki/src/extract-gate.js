/**
 * 抽取收工前的证据门槛。分数不作为门槛。
 */
import { isEvidenceAbstain, isVerdictComplete, measurementQuote } from '@local/contracts'

/** 采样省略行数时的默认上限。有数据的表要采样；采多少由这次调用决定，上限只约束单次读取。 */
export const SAMPLE_CAP = 200

/**
 * 采样行数。省略或非法时用默认上限；传入的值夹在 1 和上限之间。
 * @param {unknown} limit
 * @returns {number}
 */
export function sampleLimitFor(limit) {
  const requested = Number(limit)
  if (!Number.isFinite(requested) || requested <= 0) return SAMPLE_CAP
  return Math.min(Math.max(Math.floor(requested), 1), SAMPLE_CAP)
}

/**
 * 把抽取收工结论收成同一份 completeness。
 * 顶层 abstainReasons 并进 completeness。complete 为 false 时必须写明弃权理由。
 * @param {object|null|undefined} completeness
 * @param {unknown} abstainReasons
 * @returns {{ok: true, completeness: object|null} | {ok: false, reason: string}}
 */
export function normalizeExtractCompleteness(completeness, abstainReasons) {
  if (completeness == null) return { ok: true, completeness: null }
  if (typeof completeness !== 'object') return { ok: false, reason: 'completeness 要写成对象' }
  const next = { ...completeness }
  const nested = Array.isArray(next.abstainReasons) ? next.abstainReasons.filter((reason) => typeof reason === 'string' && reason) : []
  const top = Array.isArray(abstainReasons) ? abstainReasons.filter((reason) => typeof reason === 'string' && reason) : []
  if (nested.length === 0 && top.length > 0) next.abstainReasons = top
  if (next.complete === false && !isEvidenceAbstain(next)) {
    return { ok: false, reason: '证据不够时，completeness.complete 为 false，并且 abstainReasons 为 ["insufficient_evidence"]' }
  }
  return { ok: true, completeness: next }
}

/**
 * @param {object} material
 * @param {object|null|undefined} completeness
 * @param {{nodes?: object[], links?: object[], engine?: string}} [draft]
 * @returns {string|null} 拒绝原因；可以通过时返回 null
 */
export function refuseCompleteExtract(material, completeness, draft = {}) {
  if (!isVerdictComplete(completeness)) return null
  const evidence = material?.evidence ?? {}
  const content = String(material?.content ?? '')
  if (material?.sourceType === 'db' || evidence.kind === 'db.table') {
    const sampleRows = Number(evidence.sampleRows) || 0
    const counted = evidence.rowCountKnown !== false && evidence.rowCount != null && Number.isFinite(Number(evidence.rowCount))
    const rowCount = counted ? Number(evidence.rowCount) : null
    if (counted && rowCount > 0 && sampleRows === 0) return '有数据的表或集合还没有采样，不能标成 complete'
    if (!counted) return '行数尚未计数，不能标成 complete'
  }
  const quotes = quotesOf([...(draft.nodes ?? []), ...(draft.links ?? [])])
  if (quotes.length === 0) return 'complete 需要正文里的原文 quote'
  const thin = thinQuotes(material, evidence, content)
  if (quotes.every((quote) => thin.has(normalizeQuote(quote)))) return '只引用表名或标题，不能支撑 complete'
  if (quotes.some((quote) => !content.includes(quote))) return 'quote 必须是原料正文里的连续原文'
  return null
}

/**
 * 接受一对已测量的列。测量句必须已经在原料正文里。
 * @param {object} material
 * @param {object[]} acceptRelations
 * @param {{nodes?: object[], links?: object[]}} [draft]
 * @returns {{ok: true, relations: object[]}|{ok: false, reason: string}}
 */
export function acceptMeasuredRelations(material, acceptRelations, draft = {}) {
  const wanted = Array.isArray(acceptRelations) ? acceptRelations : []
  if (wanted.length === 0) return { ok: true, relations: material?.evidence?.relations ?? [] }
  const content = String(material?.content ?? '')
  const quotes = quotesOf([...(draft.nodes ?? []), ...(draft.links ?? [])])
  const relations = [...(material?.evidence?.relations ?? [])]
  for (const item of wanted) {
    const index = relations.findIndex((rel) => samePair(rel, item))
    if (index < 0) return { ok: false, reason: '要接受的列对还没有测量' }
    const rel = relations[index]
    if (!measured(rel)) return { ok: false, reason: '要接受的列对还没有测量' }
    if (!(Number(rel.sampleSize) > 0)) return { ok: false, reason: '样本量为 0 的测量不能接受' }
    if (Number(rel.hits) === 0) return { ok: false, reason: '测量未命中的列对不能接受' }
    const line = measurementQuote(rel)
    if (!content.includes(line)) return { ok: false, reason: '原料正文里还没有这段测量' }
    if (!quotes.some((quote) => quote.includes(line) || line.includes(quote))) {
      return { ok: false, reason: '接受同指要引用原料正文里的测量句' }
    }
    relations[index] = { ...rel, verdict: 'accepted' }
  }
  return { ok: true, relations }
}

export { measurementQuote }

function quotesOf(items) {
  const quotes = []
  for (const item of items) {
    for (const anchor of item?.evidenceAnchors ?? []) {
      const quote = typeof anchor?.quote === 'string' ? anchor.quote.trim() : ''
      if (quote) quotes.push(quote)
    }
  }
  return quotes
}

function headingOf(content) {
  const line = String(content ?? '').split('\n').find((row) => row.startsWith('# '))
  return line ? line.slice(2).trim() : ''
}

function normalizeQuote(quote) {
  return String(quote ?? '')
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/^表名\s*[:：]\s*/, '')
    .trim()
}

function thinQuotes(material, evidence, content) {
  const table = String(evidence?.table ?? '').trim()
  const tail = table.includes('.') ? table.split('.').pop() : table
  const sourceRef = String(material?.sourceRef ?? '').trim()
  const file = sourceRef.includes('/') ? sourceRef.slice(sourceRef.lastIndexOf('/') + 1) : sourceRef
  return new Set([
    table,
    tail,
    String(evidence?.comment ?? '').trim(),
    String(material?.title ?? '').trim(),
    headingOf(content),
    normalizeQuote(headingOf(content)),
    sourceRef,
    file,
  ].filter(Boolean))
}

function samePair(left, right) {
  return left?.fromTable === right?.fromTable && left?.fromColumn === right?.fromColumn
    && left?.toTable === right?.toTable && left?.toColumn === right?.toColumn
}

function measured(rel) {
  return Number.isFinite(rel?.hits) && (Number.isFinite(rel?.sampleSize) || Number.isFinite(rel?.distinct) || Number.isFinite(rel?.targetDistinct))
}
