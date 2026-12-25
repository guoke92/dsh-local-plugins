/**
 * 编译检查由宿主执行。模型只能在核对通过后盖章。
 * 宿主核对已经写出的页面、骨架和口径，不替模型决定该测哪一对、该不该链。
 */
import { dictionaryLabels, isEvidenceAbstain, isVerdictComplete, parseWikiLinks } from '@local/contracts'
import { extractFresh } from './invariants.js'
import { closeReviewFindings, finding, gapMaterialIds, inspectPayload } from './findings.js'
import { pageSources } from './process.js'

const BUSINESS_KINDS = new Set(['entity', 'concept', 'process', 'metric', 'label', 'document_type', 'activity', 'event_type', 'policy', 'case', 'domain', 'role'])
const SAMPLE_MARK = /采样|样本|窗口/
const FULL_CLAIM = /全表|全集合|全部取值|完整值域|所有取值/
const UNLINKED_MARK = /不链|不关联|分开保留|未建立链接|不作关联/
const DOMAIN_CLAIM = /值域|取值|包括|只有/

/**
 * @param {object} service
 * @param {object} task
 * @param {string} knowledgeBaseId
 * @returns {{ok: boolean, findings: object[], problems: string[], reason: string}}
 */
export function inspectCompile(service, task, knowledgeBaseId) {
  const findings = []
  const pages = service.pages(knowledgeBaseId) ?? []
  const live = pages.filter((page) => page.status !== 'archived')
  const bySlug = new Map(live.map((page) => [page.slug, page]))
  const settled = settledPages(task)
  for (const page of task?.scopePages ?? []) {
    if (!settled.has(page.slug)) {
      findings.push(finding({
        code: 'page_unsettled',
        severity: 'block',
        subject: page.slug,
        detail: `页面还要写成、沿用或撤下：${page.slug}`,
        next: ['wiki_apply_decision', 'wiki_keep_page'],
      }))
    }
  }
  const scoped = task?.scopeMaterials ?? []
  const scopeIds = new Set(scoped.map((item) => item.id))
  const materials = typeof service.listMaterials === 'function'
    ? service.listMaterials(knowledgeBaseId).filter((row) => scopeIds.size === 0 || scopeIds.has(row.id))
    : scoped
  const objects = typeof service.listCanonical === 'function' ? service.listCanonical(knowledgeBaseId) : []
  for (const [slug, action] of settled) {
    if (action === 'archived') continue
    const page = bySlug.get(slug)
    if (!page) {
      findings.push(finding({
        code: 'page_missing',
        severity: 'block',
        subject: slug,
        detail: `页面不存在：${slug}`,
        next: ['wiki_apply_decision'],
      }))
      continue
    }
    if (!page.subjectId) {
      findings.push(finding({
        code: 'page_subject_missing',
        severity: 'block',
        subject: slug,
        detail: `页面没有对象：${slug}`,
        next: ['wiki_apply_decision', 'wiki_corroborate_apply'],
      }))
    }
    const body = pageBody(page)
    for (const link of parseWikiLinks(body).slugs) {
      if (!bySlug.has(link)) {
        findings.push(finding({
          code: 'dead_link',
          severity: 'block',
          subject: slug,
          detail: `断链：${slug} -> ${link}`,
          next: ['wiki_apply_decision'],
        }))
      }
    }
  }
  for (const object of objects) {
    if (!BUSINESS_KINDS.has(object?.kind)) continue
    if (scopeIds.size && !(object.evidenceIds ?? []).some((id) => scopeIds.has(id))) continue
    const page = live.find((item) => item.subjectId === object.id || item.slug === object.refs?.pageSlug)
    if (!page) {
      findings.push(finding({
        code: 'page_missing',
        severity: 'block',
        subject: object.id,
        detail: `业务对象还没有页面：${object.title || object.id}`,
        evidence: object.evidenceIds ?? [],
        next: ['wiki_apply_decision'],
      }))
      continue
    }
    if (!grounded(object, objects)) {
      findings.push(finding({
        code: 'grounding_missing',
        severity: 'block',
        subject: object.id,
        detail: `业务对象还没有落到表或列：${object.title || object.id}`,
        evidence: object.evidenceIds ?? [],
        next: ['wiki_corroborate_apply'],
      }))
    }
  }
  const judged = judgedRelations(materials, objects, scopeIds)
  for (const [slug, action] of settled) {
    if (action === 'archived') continue
    const page = bySlug.get(slug)
    if (!page || page.pageType === 'concept') continue
    const fromTables = tablesOfPage(page, objects, materials)
    const body = pageBody(page)
    for (const link of parseWikiLinks(body).slugs) {
      const target = bySlug.get(link)
      if (!target || target.pageType === 'concept') continue
      const toTables = tablesOfPage(target, objects, materials)
      for (const fromTable of fromTables) {
        for (const toTable of toTables) {
          if (tailOf(fromTable) === tailOf(toTable)) continue
          if (emptyTable(materials, fromTable) || emptyTable(materials, toTable)) continue
          const problem = linkMeasureProblem(page.slug, link, body, materials, judged, fromTable, toTable)
          if (!problem) continue
          findings.push(finding({
            code: problem.includes('未命中') ? 'zero_hit_link' : 'link_without_measure',
            severity: 'block',
            subject: `${page.slug}->${link}`,
            detail: problem,
            evidence: pageSources(page),
            next: ['wiki_collect_more', 'wiki_apply_decision'],
          }))
        }
      }
    }
  }
  const byId = new Map(materials.map((item) => [item.id, item]))
  for (const material of materials) {
    if (!extractStale(material)) continue
    findings.push(finding({
      code: 'extract_stale',
      severity: 'block',
      subject: material.id,
      detail: `测量之后原料结论已过期，页面仍引用旧结论：${material.id}`,
      evidence: [material.id],
      next: ['wiki_collect_more', 'wiki_get_material', 'wiki_apply_decision'],
    }))
  }
  for (const [slug, action] of settled) {
    if (action === 'archived') continue
    const page = bySlug.get(slug)
    if (!page) continue
    const cited = citedMaterials(page, byId, materials, scoped)
    for (const problem of valueDomainProblems(page, cited.length ? cited : materials)) {
      findings.push(finding({
        code: 'value_not_observed',
        severity: 'block',
        subject: page.slug,
        detail: problem,
        evidence: cited.map((item) => item.id),
        next: ['wiki_apply_decision', 'wiki_collect_more'],
      }))
    }
    for (const problem of domainOverclaims(page, cited.length ? cited : materials)) findings.push(problem)
    for (const problem of caliberOverclaims(page, cited.length ? cited : materials)) findings.push(problem)
    const sources = [...new Set(cited.map((item) => Number(item.datasourceId)).filter((id) => Number.isInteger(id) && id > 0))]
    if (sources.length >= 2 && !hasCrossSourceMeasure(cited, sources)) {
      findings.push(finding({
        code: 'cross_source_page_unmeasured',
        severity: 'block',
        subject: slug,
        detail: `跨数据源的页面还没有测量：${slug}`,
        evidence: cited.map((item) => item.id),
        next: ['wiki_collect_more', 'wiki_record_gap'],
      }))
    }
  }
  const pending = unsettledCandidateRows(materials, objects, live, task)
  for (const item of pending) {
    findings.push(finding({
      code: 'candidate_unsettled',
      severity: 'block',
      subject: item.key,
      detail: `业务候选还没有对象着落：${item.key}`,
      evidence: [item.materialId],
      next: ['wiki_corroborate_apply', 'wiki_pass_identity'],
    }))
  }
  for (const item of crossSourceReviews(live, materials, objects)) findings.push(item)
  for (const item of domainPageReviews(live, materials)) findings.push(item)
  for (const item of unlinkedHitReviews(live, materials, objects, settled)) findings.push(item)
  return inspectPayload(closeReviewFindings(findings, gapMaterialIds(task?.steps)))
}

/**
 * @param {object} service
 * @param {object} task
 * @param {string} knowledgeBaseId
 * @returns {{ok: true, findings?: object[]}|{ok: false, reason: string, problems: string[], findings: object[]}}
 */
export function inspectCompileCheck(service, task, knowledgeBaseId) {
  return inspectCompile(service, task, knowledgeBaseId)
}

/**
 * 这些原料里还没有对象着落的业务候选。
 * @param {object[]} materials
 * @param {object[]} objects
 * @param {object[]} [pages]
 * @param {object} [task]
 * @returns {string[]}
 */
export function unsettledCandidates(materials, objects, pages = [], task = null) {
  return unsettledCandidateRows(materials, objects, pages, task).map((item) => item.key)
}

/**
 * @param {object[]} materials
 * @param {object[]} objects
 * @param {object[]} [pages]
 * @param {object} [task]
 */
export function unsettledCandidateRows(materials, objects, pages = [], task = null) {
  const pending = []
  const rejected = rejectedAnchors(task)
  for (const material of materials ?? []) {
    const cited = (objects ?? []).filter((object) => (object.evidenceIds ?? []).includes(material.id))
    const table = String(material?.evidence?.table ?? '').trim()
    const tail = table.includes('.') ? table.split('.').pop() : table
    const nodes = (material?.extractBundle?.nodes ?? []).filter((node) => BUSINESS_KINDS.has(node?.kind))
    if (cited.length === 0 && nodes.length === 0) continue
    if (cited.length === 0 && nodes.length > 0) {
      pending.push({ key: material.id, materialId: material.id, title: '', anchors: [] })
    }
    for (const node of nodes) {
      const title = String(node?.title ?? '')
      const id = String(node?.id ?? '')
      const tableNode = title === tail || title === table || id === tail || id === table
      if (tableNode) continue
      if (candidateSettled(node, material, cited, objects, pages, rejected)) continue
      pending.push({
        key: `${material.id}:${title || id}`,
        materialId: material.id,
        title: title || id,
        anchors: node.evidenceAnchors ?? [],
      })
    }
  }
  return pending
}

function candidateSettled(node, material, cited, objects, pages, rejected) {
  const title = String(node?.title ?? '')
  const id = String(node?.id ?? '')
  if (cited.some((object) => object.title === title || (object.aliases ?? []).includes(title) || object.id === id)) return true
  if (cited.some((object) => anchorsOverlap(object.evidenceAnchors, node.evidenceAnchors))) return true
  if ((objects ?? []).some((object) => object.kind === 'grounding' && cited.some((biz) => biz.id === object.identity?.bizId) && anchorsOverlap(object.evidenceAnchors, node.evidenceAnchors))) {
    return true
  }
  if ((pages ?? []).some((page) => {
    if (page.subjectId && cited.some((object) => object.id === page.subjectId)) {
      const subject = cited.find((object) => object.id === page.subjectId)
      if (subject && (subject.title === title || (subject.aliases ?? []).includes(title))) return true
      if (anchorsOverlap(subject?.evidenceAnchors, node.evidenceAnchors)) return true
    }
    return pageSources(page).includes(material.id) && (page.title === title || String(page.slug ?? '').includes(id))
  })) return true
  if (rejected.some((anchor) => anchorsOverlap([anchor], node.evidenceAnchors) || (anchor.materialId === material.id && anchor.quote && title && String(anchor.quote).includes(title)))) {
    return true
  }
  return false
}

function rejectedAnchors(task) {
  const found = [...(task?.rejectedCandidates ?? [])]
  for (const step of task?.steps ?? []) {
    if (step?.tool !== 'wiki_corroborate_apply' || step.status === 'refused' || step.status === 'error') continue
    for (const item of step.wrote?.rejected ?? []) found.push(item)
  }
  return found
}

function settledPages(task) {
  const settled = new Map()
  for (const step of task?.steps ?? []) {
    if (step.status === 'refused' || step.status === 'error') continue
    if (step.tool === 'wiki_apply_decision' && step.wrote?.ref) {
      settled.set(step.wrote.ref, step.wrote.action === 'archived' ? 'archived' : 'written')
    }
    if (step.tool === 'wiki_keep_page' && step.target?.ref) settled.set(step.target.ref, 'kept')
  }
  return settled
}

function pageBody(page) {
  return String(page?.published?.body ?? page?.draft?.body ?? '')
}

function citedMaterials(page, byId, materials, scoped) {
  return pageSources(page)
    .map((id) => byId.get(id) ?? materials.find((row) => row.id === id) ?? scoped.find((row) => row.id === id))
    .filter(Boolean)
}

function grounded(object, objects) {
  return (objects ?? []).some((row) => {
    if (row?.kind !== 'grounding' || row.identity?.bizId !== object.id) return false
    const tech = (objects ?? []).find((item) => item.id === row.identity?.techId)
    return tech?.kind === 'table' || tech?.kind === 'column'
  })
}

function judgedRelations(materials, objects, scopeIds) {
  const judged = []
  for (const material of materials) {
    for (const rel of material?.evidence?.relations ?? []) {
      if (rel?.verdict === 'accepted') judged.push(rel)
    }
  }
  for (const object of objects) {
    if (object?.kind !== 'association' || object.caliber !== 'accepted') continue
    if (scopeIds.size && !(object.evidenceIds ?? []).some((id) => scopeIds.has(id))) continue
    judged.push(object.identity ?? {})
  }
  return judged
}

function extractStale(material) {
  if (!material?.extractBundle) return false
  if (!extractFresh(material)) return true
  const completeness = material.extractBundle?.completeness
  if (isVerdictComplete(completeness) || isEvidenceAbstain(completeness)) return false
  if (material.extractBundle.sealed === false) return true
  const verdict = material?.artifacts?.extract?.verdict
  if (verdict === 'complete' || verdict === 'abstain') return false
  if (completeness?.complete === true) return false
  if (Array.isArray(completeness?.abstainReasons) && completeness.abstainReasons.some((reason) => reason && reason !== 'no_model')) return false
  return Boolean(material.artifacts?.extract) && verdict === 'incomplete'
}

function domainOverclaims(page, materials) {
  const body = pageBody(page)
  if (!body) return []
  const findings = []
  for (const material of materials ?? []) {
    for (const column of material?.evidence?.columns ?? []) {
      if (!sampleOnlyDomain(column, material.evidence)) continue
      const observed = [...observedValues(column)]
      const mentioned = observed.filter((value) => mentionsValue(body, value))
      if (mentioned.length === 0) continue
      const claimsDomain = page.pageType === 'concept' || body.includes(column.name) || DOMAIN_CLAIM.test(body) || mentioned.length >= 2
      if (!claimsDomain) continue
      if (scopedToSample(body) && !FULL_CLAIM.test(body)) continue
      findings.push(finding({
        code: 'domain_overclaim',
        severity: 'block',
        subject: `${page.slug}:${column.name}`,
        detail: `页面把采样值域写成完整取值：${page.slug} ${column.name}`,
        evidence: [material.id],
        next: ['wiki_collect_more', 'wiki_apply_decision'],
      }))
    }
  }
  return findings
}

function caliberOverclaims(page, materials) {
  const body = pageBody(page)
  if (!body) return []
  const findings = []
  for (const material of materials ?? []) {
    for (const rel of material?.evidence?.relations ?? []) {
      if (!sampleCaliber(rel)) continue
      if (!pairNamed(body, rel) && !(body.includes(String(rel.fromColumn ?? '')) && body.includes(String(rel.toColumn ?? '')))) continue
      if (scopedToSample(body) && !FULL_CLAIM.test(body)) continue
      findings.push(finding({
        code: 'caliber_overclaim',
        severity: 'block',
        subject: page.slug,
        detail: `页面把采样口径的测量写成全表结论：${page.slug}`,
        evidence: [material.id],
        next: ['wiki_collect_more', 'wiki_apply_decision'],
      }))
    }
  }
  return findings
}

function scopedToSample(body) {
  return SAMPLE_MARK.test(body)
}

function crossSourceReviews(pages, materials, objects) {
  const findings = []
  const db = (materials ?? []).filter((row) => row?.evidence?.kind === 'db.table' || row?.evidence?.table)
  for (let i = 0; i < db.length; i += 1) {
    for (let j = i + 1; j < db.length; j += 1) {
      const left = db[i]
      const right = db[j]
      const leftSource = Number(left.datasourceId)
      const rightSource = Number(right.datasourceId)
      if (!(leftSource > 0 && rightSource > 0) || leftSource === rightSource) continue
      if (hasCrossSourceMeasure([left, right], [leftSource, rightSource])) continue
      if (!mentionsPeer(left, right, pages, objects) && !mentionsPeer(right, left, pages, objects)) continue
      findings.push(finding({
        code: 'cross_source_unresolved',
        severity: 'review',
        subject: `${left.id},${right.id}`,
        detail: `这两份已入库原料之间还没有测量：${left.id} 与 ${right.id}`,
        evidence: [left.id, right.id],
        next: ['wiki_collect_more', 'wiki_record_gap'],
      }))
    }
  }
  return findings
}

function mentionsPeer(from, to, pages, objects) {
  const tokens = peerTokens(to, objects)
  if (tokens.length === 0) return false
  const texts = [
    String(from?.content ?? ''),
    extractText(from),
    ...(pages ?? []).filter((page) => pageSources(page).includes(from.id)).map((page) => pageBody(page)),
  ]
  return texts.some((text) => tokens.some((token) => text.includes(token)))
}

function peerTokens(material, objects) {
  const tokens = []
  const table = String(material?.evidence?.table ?? '')
  const tail = tailOf(table)
  if (table) tokens.push(table)
  if (tail && tail.length >= 4) tokens.push(tail)
  for (const object of objects ?? []) {
    if (!(object.evidenceIds ?? []).includes(material.id)) continue
    const title = String(object.title ?? '')
    if (title.length >= 2) tokens.push(title)
  }
  return [...new Set(tokens)]
}

function extractText(material) {
  const parts = []
  for (const node of material?.extractBundle?.nodes ?? []) {
    parts.push(node?.title, node?.definition, node?.rationale)
    for (const anchor of node?.evidenceAnchors ?? []) parts.push(anchor?.quote)
  }
  for (const link of material?.extractBundle?.links ?? []) {
    parts.push(link?.title, link?.rationale)
    for (const anchor of link?.evidenceAnchors ?? []) parts.push(anchor?.quote)
  }
  return parts.filter(Boolean).join('\n')
}

function domainPageReviews(pages, materials) {
  const findings = []
  for (const page of pages ?? []) {
    if (page.pageType !== 'concept') continue
    const body = pageBody(page)
    const cited = (materials ?? []).filter((row) => pageSources(page).includes(row.id))
    for (const material of cited) {
      for (const column of material?.evidence?.columns ?? []) {
        const observed = observedValues(column)
        if (observed.size === 0) continue
        const missing = [...observed].filter((value) => value && !mentionsValue(body, value))
        const extra = [...dictionaryLabels(column.comment).keys()].filter((value) => mentionsValue(body, value) && !observed.has(value))
        if (missing.length === 0 && extra.length === 0) continue
        if (![...observed].some((value) => mentionsValue(body, value)) && extra.length === 0) continue
        findings.push(finding({
          code: 'domain_page_mismatch',
          severity: 'review',
          subject: page.slug,
          detail: `概念页取值与当前值域窗口不一致：${page.slug} ${column.name}`,
          evidence: [material.id],
          next: ['wiki_collect_more', 'wiki_apply_decision', 'wiki_record_gap'],
        }))
      }
    }
  }
  return findings
}

function unlinkedHitReviews(pages, materials, objects, settled) {
  const findings = []
  const live = (pages ?? []).filter((page) => settled.size === 0 || settled.has(page.slug))
  for (const page of live) {
    if (page.pageType === 'concept') continue
    const fromTables = tablesOfPage(page, objects, materials)
    const body = pageBody(page)
    if (UNLINKED_MARK.test(body)) continue
    for (const target of live) {
      if (target.slug === page.slug || target.pageType === 'concept') continue
      if (parseWikiLinks(body).slugs.includes(target.slug)) continue
      if (UNLINKED_MARK.test(pageBody(target))) continue
      const toTables = tablesOfPage(target, objects, materials)
      for (const fromTable of fromTables) {
        for (const toTable of toTables) {
          if (tailOf(fromTable) === tailOf(toTable)) continue
          const hits = relationsBetween(materials, fromTable, toTable).filter((rel) => hitting(rel))
          if (hits.length === 0) continue
          findings.push(finding({
            code: 'hit_unlinked',
            severity: 'review',
            subject: `${page.slug},${target.slug}`,
            detail: `已测量且命中的关联两端都有页面，正文没有链接也没有写明为何不链：${page.slug} 与 ${target.slug}`,
            evidence: [...pageSources(page), ...pageSources(target)],
            next: ['wiki_apply_decision', 'wiki_record_gap'],
          }))
        }
      }
    }
  }
  const seen = new Set()
  return findings.filter((item) => {
    const key = item.subject.split(',').sort().join(',')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function sampleOnlyDomain(column, evidence) {
  if (column?.domain?.caliber === 'distinct') return false
  const rowCount = Number(evidence?.rowCount)
  const sampleRows = Number(evidence?.sampleRows ?? column?.sampleRows)
  if (evidence?.rowCountKnown !== false && Number.isFinite(rowCount) && Number.isFinite(sampleRows) && sampleRows >= rowCount && evidence?.sampleTruncated !== true) {
    return false
  }
  return column?.domain?.kind === 'values' || column?.domain?.caliber === 'sample' || column?.distinctApprox === true
}

function sampleCaliber(rel) {
  return rel?.caliber === 'sample' || rel?.capped === true
}

function anchorsOverlap(left, right) {
  for (const a of left ?? []) {
    for (const b of right ?? []) {
      if (!a || !b) continue
      if (a.materialId && b.materialId && a.materialId !== b.materialId) continue
      const quoteA = String(a.quote ?? '')
      const quoteB = String(b.quote ?? '')
      if (quoteA && quoteB && (quoteA.includes(quoteB) || quoteB.includes(quoteA))) return true
      if (a.locator && b.locator && a.locator === b.locator) return true
    }
  }
  return false
}

/**
 * 一页同时引用了多个数据源时，原料上要有跨这些来源的测量。
 * @param {object[]} materials
 * @param {number[]} sources
 */
function hasCrossSourceMeasure(materials, sources) {
  const wanted = new Set(sources)
  for (const material of materials) {
    for (const rel of material?.evidence?.relations ?? []) {
      if (!(Number(rel?.sampleSize) > 0)) continue
      const from = materials.find((row) => tableMatches(row, rel.fromTable))
      const to = materials.find((row) => tableMatches(row, rel.toTable))
      const left = Number(from?.datasourceId)
      const right = Number(to?.datasourceId)
      if (wanted.has(left) && wanted.has(right) && left !== right) return true
    }
  }
  if (materials.length >= 2) {
    const ids = new Set(materials.map((row) => row.id))
    for (const material of materials) {
      for (const rel of material?.evidence?.relations ?? []) {
        if (!(Number(rel?.sampleSize) > 0)) continue
        const other = materials.find((row) => row.id !== material.id && (tableMatches(row, rel.toTable) || tableMatches(row, rel.fromTable)))
        if (other && ids.has(other.id) && Number(other.datasourceId) !== Number(material.datasourceId)) return true
      }
    }
  }
  return false
}

function tableMatches(material, name) {
  const table = String(material?.evidence?.table ?? '')
  const ref = String(material?.sourceRef ?? '')
  const tail = String(name ?? '').includes('.') ? String(name).split('.').pop() : String(name ?? '')
  return table === name || table.endsWith(`.${tail}`) || ref.endsWith(`/${name}`) || ref.endsWith(`/${tail}`)
}

function tableOfPage(page, objects) {
  const subject = (objects ?? []).find((row) => row.id === page?.subjectId)
  if (subject?.kind === 'table') return subject.identity?.table ?? null
  if (!subject) return null
  const ground = (objects ?? []).find((row) => row.kind === 'grounding' && row.identity?.bizId === subject.id)
  const tech = (objects ?? []).find((row) => row.id === ground?.identity?.techId)
  if (tech?.kind === 'table') return tech.identity?.table ?? null
  if (tech?.kind === 'column') return tech.identity?.table ?? null
  return null
}

/**
 * 页面落到的表：对象本身、ground，以及这一页引用的库表原料。
 * @param {object} page
 * @param {object[]} objects
 * @param {object[]} materials
 * @returns {string[]}
 */
function tablesOfPage(page, objects, materials) {
  const found = []
  const add = (table) => {
    const name = String(table ?? '').trim()
    if (!name) return
    if (found.some((item) => tailOf(item) === tailOf(name))) return
    found.push(name)
  }
  add(tableOfPage(page, objects))
  const subject = (objects ?? []).find((row) => row.id === page?.subjectId)
  const ids = [...pageSources(page), ...(subject?.evidenceIds ?? [])]
  for (const id of ids) {
    const material = (materials ?? []).find((row) => row.id === id)
    add(material?.evidence?.table)
  }
  return found
}

function emptyTable(materials, table) {
  const row = (materials ?? []).find((item) => tableMatches(item, table))
  return row?.evidence?.rowCountKnown !== false && Number(row?.evidence?.rowCount) === 0
}

function relationsBetween(materials, fromTable, toTable) {
  const left = tailOf(fromTable)
  const right = tailOf(toTable)
  const found = []
  for (const material of materials ?? []) {
    for (const rel of material?.evidence?.relations ?? []) {
      if (!(Number(rel?.sampleSize) > 0)) continue
      const a = tailOf(rel.fromTable)
      const b = tailOf(rel.toTable)
      if ((a === left && b === right) || (a === right && b === left)) found.push(rel)
    }
  }
  return found
}

function judgedTables(judged, fromTable, toTable) {
  const left = tailOf(fromTable)
  const right = tailOf(toTable)
  return (judged ?? []).some((rel) => {
    const a = tailOf(rel.fromTable)
    const b = tailOf(rel.toTable)
    return (a === left && b === right) || (a === right && b === left)
  })
}

/**
 * 写下的跨表链接要有测量。正文点名的列对以那一对为准；
 * 正文写明另一对有命中的测量时，同一对表上未命中的列对不挡住这条链接。
 */
function linkMeasureProblem(slug, link, body, materials, judged, fromTable, toTable) {
  const pairs = relationsBetween(materials, fromTable, toTable)
  const accepted = judgedTables(judged, fromTable, toTable)
  if (pairs.length === 0 && !accepted) return `对象页之间的链接还没有测量：${slug} 与 ${link}`
  if (accepted) return null
  const named = pairs.filter((rel) => pairNamed(body, rel))
  if (named.length) {
    const namedHit = named.some((rel) => hitting(rel))
    const namedZero = named.some((rel) => zeroHit(rel))
    if (namedZero && !namedHit) return `测量未命中的关联不能写成页面链接：${slug} 与 ${link}`
    return null
  }
  if (!pairs.some((rel) => hitting(rel))) return `测量未命中的关联不能写成页面链接：${slug} 与 ${link}`
  return null
}

function pairNamed(body, rel) {
  const text = String(body ?? '')
  const ends = [
    [`${rel.fromTable}.${rel.fromColumn}`, `${rel.toTable}.${rel.toColumn}`],
    [`${tailOf(rel.fromTable)}.${rel.fromColumn}`, `${tailOf(rel.toTable)}.${rel.toColumn}`],
  ]
  return ends.some(([left, right]) => left && right && text.includes(left) && text.includes(right))
}

function hitting(rel) {
  return Number(rel?.hits) > 0 && Number(rel?.sampleSize) > 0
}

function zeroHit(rel) {
  return Number(rel?.hits) === 0 && Number(rel?.sampleSize) > 0
}

function valueDomainProblems(page, materials) {
  const body = pageBody(page)
  if (!body) return []
  const problems = []
  for (const material of materials ?? []) {
    for (const column of material?.evidence?.columns ?? []) {
      const labels = dictionaryLabels(column?.comment)
      if (labels.size === 0) continue
      const observed = observedValues(column)
      for (const value of labels.keys()) {
        if (observed.has(value)) continue
        if (!mentionsValue(body, value)) continue
        problems.push(`页面写出的值不在原料里：${page.slug} ${column.name}=${value}`)
      }
    }
  }
  return problems
}

function observedValues(column) {
  const seen = new Set()
  for (const item of column?.domain?.values ?? []) {
    if (item?.value != null) seen.add(String(item.value))
  }
  if (column?.domain?.min != null) seen.add(String(column.domain.min))
  if (column?.domain?.max != null) seen.add(String(column.domain.max))
  return seen
}

function mentionsValue(body, value) {
  const text = String(value ?? '')
  if (!text) return false
  if (text.length <= 1) return new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegExp(text)}(?:$|[^A-Za-z0-9_])`).test(body)
  return body.includes(text)
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tailOf(name) {
  const text = String(name ?? '')
  return text.includes('.') ? text.slice(text.lastIndexOf('.') + 1) : text
}
