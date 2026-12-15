/**
 * 跨原料的预编译组织：模块、通用术语、有证据的流程。
 * 挂在知识库上，不塞进某一条原料的抽取包。
 */

export const ORGANIZATION_KINDS = Object.freeze(['module', 'term', 'process'])

/**
 * @param {unknown} value
 * @returns {{claims: object[]}}
 */
export function normalizeOrganization(value) {
  const claims = Array.isArray(value?.claims) ? value.claims : []
  return {
    claims: claims.filter((claim) => (
      typeof claim?.id === 'string' && claim.id
      && ORGANIZATION_KINDS.includes(claim.kind)
      && typeof claim.title === 'string' && claim.title
      && Array.isArray(claim.materialIds) && claim.materialIds.length > 0
      && Array.isArray(claim.anchors) && claim.anchors.length > 0
    )),
  }
}

/**
 * 用这一批的新主张换掉所有碰到这批原料的旧主张。其他批次的主张保留。
 * @param {object|undefined} existing
 * @param {string[]} batchIds
 * @param {object[]} claims
 */
export function mergeOrganization(existing, batchIds, claims) {
  const batch = new Set(batchIds)
  const incoming = new Set(claims.map((claim) => claim.id))
  const kept = normalizeOrganization(existing).claims.filter((claim) => (
    !incoming.has(claim.id) && !(claim.materialIds ?? []).some((id) => batch.has(id))
  ))
  return { claims: [...kept, ...claims] }
}

/**
 * @param {object[]} claims
 * @param {(id: string) => object|null} getMaterial 找不到或不属于本库时返回 null
 * @param {string[]} [batchIds] 活动任务的原料。给出时，每条主张至少要落到其中一条
 * @returns {object[]}
 */
export function validateOrganizationClaims(claims, getMaterial, batchIds = []) {
  if (!Array.isArray(claims)) throw new Error('claims must be an array')
  const batch = new Set(batchIds.filter((id) => typeof id === 'string' && id))
  const seen = new Set()
  const checked = []
  for (const claim of claims) {
    if (!claim?.id || seen.has(claim.id)) throw new Error('each claim needs a unique id')
    seen.add(claim.id)
    if (!ORGANIZATION_KINDS.includes(claim.kind)) throw new Error(`claim kind must be one of ${ORGANIZATION_KINDS.join(', ')}`)
    const title = String(claim.title ?? '').trim()
    if (!title || title.length > 200) throw new Error('claim title is required')
    const materialIds = [...new Set((claim.materialIds ?? []).filter((id) => typeof id === 'string' && id))]
    if (materialIds.length === 0) throw new Error(`claim ${claim.id} needs materialIds`)
    if (batch.size > 0 && !materialIds.some((id) => batch.has(id))) {
      throw new Error(`claim ${claim.id} is outside this batch`)
    }
    const anchors = Array.isArray(claim.anchors) ? claim.anchors : []
    if (anchors.length === 0) throw new Error(`claim ${claim.id} needs anchors`)
    const owned = new Set(materialIds)
    const storedAnchors = []
    for (const anchor of anchors) {
      if (!anchor?.materialId || !owned.has(anchor.materialId)) {
        throw new Error(`claim ${claim.id} anchor must cite one of its materials`)
      }
      const locator = String(anchor.locator ?? '').trim()
      const quote = String(anchor.quote ?? '')
      if (!locator || locator === 'unknown' || locator.length > 300) {
        throw new Error(`claim ${claim.id} needs a locator`)
      }
      if (!quote.trim() || quote.length > 400) throw new Error(`claim ${claim.id} needs a quote`)
      const material = getMaterial(anchor.materialId)
      if (!material) throw new Error(`unknown material ${anchor.materialId}`)
      if (!String(material.content ?? '').includes(quote)) {
        throw new Error(`quote is not in material content: ${locator}`)
      }
      storedAnchors.push({
        materialId: anchor.materialId,
        locator,
        quote,
        ...(anchor.sourceType ? { sourceType: anchor.sourceType } : {}),
      })
    }
    checked.push({ id: String(claim.id), kind: claim.kind, title, materialIds, anchors: storedAnchors })
  }
  return checked
}
