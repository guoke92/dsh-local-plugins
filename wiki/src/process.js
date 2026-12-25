/**
 * 一次加工的账。
 * 采集或编译一开始就有这条记录，完成、部分完成、失败和取消都关闭它。
 * 输入变没变与入库用同一次比较。编译范围内的已有页面每页只交给一轮。
 * 原料代际和页面 builtFrom 都从关闭时的这笔账得出。
 */
import { stableStringify } from '@local/contracts'

/**
 * 入库用来判断「还是不是同一份输入」的那一组字段。
 * @param {object|null|undefined} row
 */
export function materialInputOf(row) {
  if (!row) return null
  return {
    contentHash: row.contentHash,
    structureHash: row.structureHash ?? null,
    profileHash: row.profileHash ?? null,
    evidence: row.evidence ?? null,
    assertions: row.assertions ?? null,
  }
}

/**
 * 与入库的同一条规则：正文、结构、画像、证据、断言。
 * 某一项在 incoming 里缺省，表示这次投递没有带上它，不拿来判成变化。
 * @param {object|null|undefined} stored
 * @param {object|null|undefined} incoming
 */
export function sameMaterialInput(stored, incoming) {
  if (!stored || !incoming) return false
  if (stored.contentHash !== incoming.contentHash) return false
  if (incoming.structureHash !== undefined && (incoming.structureHash ?? null) !== (stored.structureHash ?? null)) return false
  if (incoming.profileHash !== undefined && (incoming.profileHash ?? null) !== (stored.profileHash ?? null)) return false
  if (incoming.evidence !== undefined && stableStringify(incoming.evidence ?? null) !== stableStringify(stored.evidence ?? null)) return false
  if (incoming.assertions !== undefined && stableStringify(incoming.assertions ?? null) !== stableStringify(stored.assertions ?? null)) return false
  return true
}

/**
 * 页面引用了哪些原料。出处在正文 sources，也在 builtFrom。
 * @param {object} page
 * @returns {string[]}
 */
export function pageSources(page) {
  const fromBuilt = (page?.builtFrom?.materials ?? []).map((item) => item?.id).filter((id) => typeof id === 'string' && id)
  const published = Array.isArray(page?.published?.sources) ? page.published.sources : []
  const draft = Array.isArray(page?.draft?.sources) ? page.draft.sources : []
  return [...new Set([...published, ...draft, ...fromBuilt].filter((id) => typeof id === 'string' && id))]
}

/**
 * 引用了这批原料的已有页面。编译开始时这就是写页义务。
 * @param {object[]} pages
 * @param {string[]} materialIds
 */
export function scopePagesFor(pages, materialIds) {
  const ids = new Set(materialIds ?? [])
  return (pages ?? []).filter((page) => page.status !== 'archived' && pageSources(page).some((id) => ids.has(id))).map((page) => ({
    slug: page.slug,
    title: page.title || page.slug,
    sources: pageSources(page),
  }))
}

/**
 * 采集改动看输入有没有变，不看原料是哪天创建的。
 * @param {{contentHash?: string, structureHash?: string|null, profileHash?: string|null}|null|undefined} prior
 * @param {object} row
 * @param {boolean} skippedDeep
 */
export function collectMaterialChange(prior, row, skippedDeep) {
  const incoming = materialInputOf(row)
  return {
    ref: row.id,
    kind: 'material',
    action: !prior ? 'captured' : sameMaterialInput(prior, incoming) ? 'kept' : 'refreshed',
    title: row.sourceRef,
    note: skippedDeep ? 'kept' : 'extracted',
  }
}

/**
 * 写页时页面记下这次编译和原料代际。没有抽取指纹的引用不写进 builtFrom。
 * @param {object} decision
 * @param {string} runId
 * @param {(id: string) => object|null|undefined} getMaterial
 */
export function builtFromOf(decision, runId, getMaterial, stepId) {
  if (!runId) return null
  const refs = Array.isArray(decision?.evidenceRefs) ? decision.evidenceRefs : []
  const materials = []
  for (const id of refs) {
    if (typeof id !== 'string' || !id) continue
    const extract = getMaterial(id)?.artifacts?.extract
    if (!extract?.fp || !extract?.hash) continue
    materials.push({ id, fp: extract.fp, hash: extract.hash })
  }
  if (materials.length === 0) return null
  return { runId, ...(typeof stepId === 'string' && stepId ? { stepId } : {}), materials }
}

/**
 * 一轮段的起止。没有轮次就不记。
 * @param {object[]} rounds
 * @param {string} name
 * @param {string} finishedAt
 */
export function phaseWindow(rounds, name, finishedAt) {
  const startedAt = (rounds ?? []).map((round) => round?.startedAt).find((value) => typeof value === 'string' && value)
  if (!startedAt) return null
  const failed = (rounds ?? []).some((round) => round?.finished === false)
  return { name, startedAt, finishedAt, status: failed ? 'failed' : 'done' }
}

/**
 * 编译提交的改动和因此可以关闭的原料。
 * 引用本批的页面必须写成或明确沿用，原料才算这一代关闭。
 * 模型点名不算关闭。
 * @param {{
 *   materials: object[],
 *   scopePages: {slug: string, title?: string, sources?: string[]}[],
 *   written: {slug: string, action?: string, title?: string, evidenceRefs?: string[]}[],
 *   kept: {slug: string, note?: string}[],
 *   gaps?: string[],
 *   passed?: string[],
 *   forceOpen?: string[],
 * }} input
 */
export function compileLedger(input) {
  const materials = input?.materials ?? []
  const scopePages = input?.scopePages ?? []
  const written = input?.written ?? []
  const kept = input?.kept ?? []
  const gapSet = new Set(input?.gaps ?? [])
  const forced = new Set(input?.forceOpen ?? [])
  const writtenBy = new Map(written.filter((row) => row?.slug).map((row) => [row.slug, row]))
  const keptBy = new Map(kept.filter((row) => row?.slug).map((row) => [row.slug, row]))
  const pageChanges = []
  const seen = new Set()
  for (const page of scopePages) {
    seen.add(page.slug)
    const wrote = writtenBy.get(page.slug)
    const hold = keptBy.get(page.slug)
    if (wrote) {
      pageChanges.push({
        ref: page.slug,
        kind: 'page',
        action: wrote.action === 'draft' ? 'draft' : wrote.action === 'archived' ? 'archived' : 'published',
        title: wrote.title || page.title || page.slug,
      })
    } else if (hold) {
      pageChanges.push({
        ref: page.slug,
        kind: 'page',
        action: 'kept',
        title: page.title || page.slug,
        ...(hold.note ? { note: hold.note } : {}),
      })
    } else {
      pageChanges.push({ ref: page.slug, kind: 'page', action: 'open', title: page.title || page.slug })
    }
  }
  for (const row of written) {
    if (!row?.slug || seen.has(row.slug)) continue
    pageChanges.push({
      ref: row.slug,
      kind: 'page',
      action: row.action === 'draft' ? 'draft' : row.action === 'archived' ? 'archived' : 'published',
      title: row.title || row.slug,
    })
  }
  const pageAction = new Map(pageChanges.map((change) => [change.ref, change.action]))
  const materialChanges = []
  const closedIds = []
  for (const material of materials) {
    const citing = scopePages.filter((page) => (page.sources ?? []).includes(material.id))
    const citingOpen = citing.some((page) => pageAction.get(page.slug) === 'open' || !pageAction.has(page.slug))
    const wroteThis = written.some((row) => (row.evidenceRefs ?? []).includes(material.id))
    const keptThis = kept.some((row) => (scopePages.find((page) => page.slug === row.slug)?.sources ?? []).includes(material.id))
    const citedThis = wroteThis || keptThis
    const confirmed = (input?.passed ?? []).includes(material.id)
    const judged = (input?.judged ?? input?.passed ?? []).includes(material.id)
    const abstain = material?.extractBundle?.completeness?.complete === false
    const resolved = abstain
      ? confirmed
      : judged && (citing.length === 0 ? citedThis : !citingOpen && citedThis)
    const open = forced.has(material.id) || gapSet.has(material.id) || !resolved
    materialChanges.push({
      ref: material.id,
      kind: 'material',
      action: open ? 'open' : 'closed',
      title: material.sourceRef || material.id,
      ...(gapSet.has(material.id) ? { note: 'gap' } : {}),
    })
    if (!open) closedIds.push(material.id)
  }
  return { changes: [...pageChanges, ...materialChanges], closedIds }
}
