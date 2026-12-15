/**
 * 轮次完成判据：看终态，不看调用次数，也不看模型自述。
 *
 * 采集要求本批每条原料的抽取与输入对得上、已收工。
 * 收工可以是完整结论，也可以是写明证据不足的弃权。只剩 no_model 占位不算收工。
 * 编译要求每条已收工的原料都被对齐，或被标明缺口。空转返回 `ok: false`。
 */
import { isEvidenceAbstain, isVerdictAbstain, isVerdictComplete } from '@local/contracts'
import { extractFresh } from './invariants.js'

/**
 * @param {{
 *   kind: 'collect'|'compile',
 *   materials: object[],
 *   page?: (slug: string, knowledgeBaseId?: string) => object|null,
 *   knowledgeBaseId?: string,
 *   effectiveWrites?: number,
 *   addressed?: string[],
 *   gaps?: string[],
 *   notedGap?: boolean,
 * }} input `materials` 必须是本轮那一批；调用方负责选出范围，这里不推断整库。
 * `addressed` / `gaps` 是这一轮编译判决点名的原料，不是库里已有的技术对象。
 * @returns {{ok: boolean, reasons: string[], detail: object}}
 */
export function settleRound({ kind, materials, page, knowledgeBaseId, effectiveWrites = 0, addressed = [], gaps = [], notedGap = false }) {
  const rows = Array.isArray(materials) ? materials : []
  const reasons = []
  const staleExtract = []
  const incomplete = []
  const missingPages = []
  let modelNodes = 0
  let scaffoldNodes = 0

  for (const material of rows) {
    const bundle = material.extractBundle
    const nodes = bundle?.nodes ?? []
    modelNodes += nodes.filter((node) => node.origin === 'model').length
    scaffoldNodes += nodes.filter((node) => node.origin === 'scaffold').length
    // 旧包（没有 artifacts）走一次性 legacy 判据，不因缺少 origin 盖章被判未完成。
    if (!extractFresh(material)) {
      staleExtract.push(material.id)
      continue
    }
    // 完整结论，或写明证据不足的弃权，都算这条原料收工。只有 no_model 的占位不算。
    if (isVerdictComplete(bundle?.completeness) || isEvidenceAbstain(bundle?.completeness)) continue
    if (!bundle || isVerdictAbstain(bundle.completeness) || bundle.completeness?.complete !== true) incomplete.push(material.id)
  }

  if (kind === 'collect') {
    // 没有指明范围就不能判完成：整库里的旧原料不该被算成这一轮的失败。
    if (rows.length === 0) reasons.push('本轮没有可判定的原料')
    if (staleExtract.length > 0) reasons.push(`${staleExtract.length} 条原料的抽取与输入不符`)
    if (incomplete.length > 0) reasons.push(`${incomplete.length} 条原料尚未收工`)
  }

  if (kind === 'compile') {
    const covered = new Set([...(addressed ?? []), ...(gaps ?? [])])
    const conclusions = rows.filter((material) => isVerdictComplete(material.extractBundle?.completeness))
    const uncovered = conclusions.filter((material) => !covered.has(material.id))
    if (uncovered.length > 0) reasons.push(`${uncovered.length} 条已收工的原料没有被对齐或标明缺口`)
    if (conclusions.length === 0 && rows.length > 0 && !notedGap && covered.size === 0) {
      reasons.push('本轮没有可对齐的定论，也没有记下缺口')
    }
    // 页面由编译 lead 用 wiki_apply_decision 写出。这里不再要求脚本先把原料投影成证据页。
  }

  return {
    ok: reasons.length === 0,
    reasons,
    detail: { staleExtract, incomplete, missingPages, modelNodes, scaffoldNodes, effectiveWrites },
  }
}
