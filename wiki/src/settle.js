/**
 * 轮次完成判据：看终态，不看调用次数，也不看模型自述。
 *
 * 采集要求本批每条原料的抽取与输入对得上、已封印、结论不是 incomplete；
 * 编译要求至少有一次实际写入。空转的判据一律返回 `ok: false` 并说明原因。
 */
import { isVerdictAbstain, isVerdictComplete } from '@local/contracts'
import { extractFresh, pagePolicyOf } from './invariants.js'

/**
 * @param {{
 *   kind: 'collect'|'compile',
 *   materials: object[],
 *   page?: (slug: string, knowledgeBaseId?: string) => object|null,
 *   knowledgeBaseId?: string,
 *   effectiveWrites?: number,
 * }} input `materials` 必须是本轮那一批；调用方负责选出范围，这里不推断整库。
 * @returns {{ok: boolean, reasons: string[], detail: object}}
 */
export function settleRound({ kind, materials, page, knowledgeBaseId, effectiveWrites = 0 }) {
  const rows = Array.isArray(materials) ? materials : []
  const reasons = []
  const missingSeal = []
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
    if (!bundle?.sealed) {
      missingSeal.push(material.id)
      continue
    }
    // 旧包（没有 artifacts）走一次性 legacy 判据，不因缺少 origin 盖章被判未完成。
    if (!extractFresh(material)) {
      staleExtract.push(material.id)
      continue
    }
    // 结论自述未完成、或只有脚手架：都不算完成。
    if (isVerdictComplete(bundle.completeness)) continue
    if (isVerdictAbstain(bundle.completeness) || bundle.completeness?.complete !== true) incomplete.push(material.id)
  }

  if (kind === 'collect') {
    // 没有指明范围就不能判完成：整库里的旧原料不该被算成这一轮的失败。
    if (rows.length === 0) reasons.push('本轮没有可判定的原料')
    if (missingSeal.length > 0) reasons.push(`${missingSeal.length} 条原料尚未封印`)
    if (staleExtract.length > 0) reasons.push(`${staleExtract.length} 条原料的抽取与输入不符`)
    if (incomplete.length > 0) reasons.push(`${incomplete.length} 条原料的完整性结论未达成`)
  }

  if (kind === 'compile') {
    // 空批本身不算失败：没有过期原料要投影时，这一轮的产出就是 lead 的印证写入。
    if (effectiveWrites <= 0) reasons.push('本轮没有实际写入')
    for (const material of rows) {
      if (pagePolicyOf(material) !== 'required') continue
      if (material.status !== 'decided') missingPages.push(material.id)
    }
    if (missingPages.length > 0) reasons.push(`${missingPages.length} 条要求出页的原料尚未投影`)
  }

  return {
    ok: reasons.length === 0,
    reasons,
    detail: { missingSeal, staleExtract, incomplete, missingPages, modelNodes, scaffoldNodes, effectiveWrites },
  }
}
