/**
 * 知识加工链路。每条最终页面和每份原料都有一棵 span：
 * 采集 L0、规则抽取、模型深挖、技术投影、印证。
 * 输入和输出只保留可核对的摘要，不复制整份证据正文。
 */
import { isEvidenceAbstain, isVerdictComplete } from '@local/contracts'

/**
 * @param {object} fields
 */
export function makeSpan(fields) {
  const startedAt = fields.startedAt ?? new Date().toISOString()
  const finishedAt = fields.finishedAt ?? startedAt
  const parsed = Date.parse(finishedAt) - Date.parse(startedAt)
  const durationMs = Number.isFinite(fields.durationMs) ? fields.durationMs : (Number.isFinite(parsed) ? Math.max(0, parsed) : 0)
  return {
    id: fields.id,
    parentId: fields.parentId ?? null,
    name: fields.name,
    kind: fields.kind,
    status: fields.status ?? 'done',
    startedAt,
    finishedAt,
    durationMs,
    input: fields.input ?? {},
    output: fields.output ?? {},
    ...(fields.errorMessage ? { errorMessage: String(fields.errorMessage) } : {}),
  }
}

/**
 * 后写入的同 id span 覆盖先写入的，用来用真实耗时替换推导占位。
 * @param {object[]} existing
 * @param {object[]} incoming
 */
export function mergeSpans(existing, incoming) {
  const byId = new Map()
  for (const span of existing ?? []) byId.set(span.id, span)
  for (const span of incoming ?? []) byId.set(span.id, span)
  return [...byId.values()]
}

/**
 * @param {object[]} spans
 * @returns {object[]}
 */
export function traceTree(spans) {
  const nodes = (spans ?? []).map((span) => ({ ...span, children: [] }))
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const roots = []
  for (const node of nodes) {
    const parent = node.parentId ? byId.get(node.parentId) : null
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

function columnFacts(evidence) {
  const columns = Array.isArray(evidence?.columns) ? evidence.columns : []
  return {
    columnCount: columns.length,
    commented: columns.filter((column) => String(column.comment ?? '').trim()).length,
    primaryKey: evidence?.primaryKey ?? [],
  }
}

function extractFacts(material) {
  const bundle = material?.extractBundle
  const nodes = Array.isArray(bundle?.nodes) ? bundle.nodes : []
  const links = Array.isArray(bundle?.links) ? bundle.links : []
  const abstain = bundle?.completeness?.abstainReasons
  const modelFinished = isVerdictComplete(bundle?.completeness) || isEvidenceAbstain(bundle?.completeness)
  const kinds = {}
  for (const node of nodes) kinds[node.kind ?? 'other'] = (kinds[node.kind ?? 'other'] ?? 0) + 1
  return { bundle, nodes, links, abstain: Array.isArray(abstain) ? abstain : [], modelFinished, kinds }
}

/**
 * 从原料证据推导采集与抽取 span。id 稳定，便于之后用真实记录覆盖。
 * @param {object} material
 * @param {string} [rootId]
 */
export function spansForMaterial(material, rootId) {
  const id = material.id
  const root = rootId ?? `material:${id}`
  const evidence = material.evidence ?? {}
  const facts = extractFacts(material)
  const at = material.updatedAt || material.createdAt
  const collect = `collect:${id}`
  const leadStatus = facts.modelFinished ? 'done' : 'skipped'
  return [
    makeSpan({
      id: root, name: 'knowledge', kind: 'root', status: 'done', startedAt: at, finishedAt: at,
      input: { materialId: id, sourceRef: material.sourceRef },
      output: { status: material.status },
    }),
    makeSpan({
      id: collect, parentId: root, name: 'collect', kind: 'stage', status: 'done', startedAt: at, finishedAt: at,
      input: { materialId: id },
      output: { datasourceId: material.datasourceId ?? null },
    }),
    makeSpan({
      id: `collect.l0:${id}`, parentId: collect, name: 'collect.l0', kind: 'subspan', status: 'done',
      startedAt: material.createdAt, finishedAt: material.updatedAt || material.createdAt,
      input: {
        table: evidence.table ?? material.sourceRef,
        datasourceId: material.datasourceId ?? null,
        sampleMode: evidence.sampleMode ?? null,
      },
      output: {
        comment: evidence.comment ?? '',
        rowCount: evidence.rowCount ?? null,
        ...columnFacts(evidence),
        structureHash: material.structureHash ?? null,
        profileHash: material.profileHash ?? null,
        emphasis: material.emphasis ?? null,
      },
    }),
    makeSpan({
      id: `extract.scaffold:${id}`, parentId: collect, name: 'extract.scaffold', kind: 'subspan',
      status: facts.bundle ? 'done' : 'skipped',
      startedAt: at, finishedAt: at,
      input: { materialId: id, assertionCount: Array.isArray(material.assertions) ? material.assertions.length : 0 },
      output: facts.bundle ? {
        sealed: Boolean(facts.bundle.sealed),
        nodeCount: facts.nodes.length,
        linkCount: facts.links.length,
        kinds: facts.kinds,
        complete: facts.bundle.completeness?.complete ?? null,
        score: facts.bundle.completeness?.score ?? null,
        abstainReasons: facts.abstain,
        gaps: (facts.bundle.completeness?.gaps ?? []).map((gap) => gap.detail).filter(Boolean),
      } : { reason: 'not_extracted' },
    }),
    makeSpan({
      id: `extract.lead:${id}`, parentId: collect, name: 'extract.lead', kind: 'generation',
      status: leadStatus, startedAt: at, finishedAt: at,
      input: { materialId: id },
      output: facts.modelFinished
        ? { finished: true, nodeCount: facts.nodes.length }
        : { reason: facts.bundle ? 'no_model' : 'not_extracted', abstainReasons: facts.abstain },
    }),
  ]
}

/**
 * 把原料 span 挂到页面根上，去掉原料自己的根。
 * @param {string} pageRoot
 * @param {object[]} spans
 */
export function attachMaterialSpans(pageRoot, spans) {
  return (spans ?? [])
    .filter((span) => span.kind !== 'root')
    .map((span) => (
      typeof span.parentId === 'string' && span.parentId.startsWith('material:')
        ? { ...span, parentId: pageRoot }
        : span
    ))
}

function contentOf(page) {
  return page?.published ?? page?.draft ?? {}
}

/**
 * 页面加工链路：上游原料 span，加上投影与印证。
 * @param {object} page
 * @param {object[]} materials
 */
export function knowledgeTrace(page, materials = []) {
  if (!page?.slug) return []
  const root = `page:${page.slug}`
  const content = contentOf(page)
  const at = content.editedAt || page.updatedAt
  const sources = Array.isArray(content.sources) ? content.sources : []
  const derived = [
    makeSpan({
      id: root, name: 'knowledge', kind: 'root', status: page.status === 'archived' ? 'skipped' : 'done',
      startedAt: at, finishedAt: at,
      input: { slug: page.slug, pageType: page.pageType },
      output: { title: page.title, status: page.status, version: page.version },
    }),
  ]
  for (const materialId of sources) {
    const material = materials.find((item) => item.id === materialId)
    if (!material) {
      derived.push(makeSpan({
        id: `collect:${materialId}`, parentId: root, name: 'collect', kind: 'stage', status: 'skipped',
        startedAt: at, finishedAt: at,
        input: { materialId },
        output: { reason: 'material_missing' },
      }))
      continue
    }
    derived.push(...attachMaterialSpans(root, spansForMaterial(material)))
  }
  const compile = `compile:${page.slug}`
  derived.push(
    makeSpan({
      id: compile, parentId: root, name: 'compile', kind: 'stage', status: 'done', startedAt: at, finishedAt: at,
      input: { slug: page.slug, sources },
      output: { status: page.status, version: page.version },
    }),
    makeSpan({
      id: `compile.project:${page.slug}`, parentId: compile, name: 'compile.project', kind: 'subspan', status: 'done',
      startedAt: at, finishedAt: at,
      input: { sources, editSource: content.editSource ?? null },
      output: {
        confidence: content.confidence ?? null,
        outcome: page.status,
        evidenceRefs: sources,
      },
    }),
    makeSpan({
      id: `compile.lead:${page.slug}`, parentId: compile, name: 'compile.lead', kind: 'generation', status: 'skipped',
      startedAt: at, finishedAt: at,
      input: { slug: page.slug },
      output: { reason: 'no_corroboration' },
    }),
  )
  return traceTree(mergeSpans(derived, page.processingTrace))
}

/**
 * 采集或编译当时写入的 span，覆盖推导占位。
 * @param {object} material
 * @param {{startedAt?: string, finishedAt?: string, lead?: object}} [run]
 */
export function recordedMaterialSpans(material, run = {}) {
  const spans = spansForMaterial(material)
  if (!run.lead) return spans
  const lead = run.lead
  const failed = Boolean(lead.degraded) || lead.status !== 'done'
  return mergeSpans(spans, [makeSpan({
    id: `extract.lead:${material.id}`,
    parentId: `collect:${material.id}`,
    name: 'extract.lead',
    kind: 'generation',
    status: failed ? 'failed' : 'done',
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    input: { materialId: material.id, sessionId: lead.sessionId ?? null },
    output: { status: lead.status ?? null, reason: lead.reason ?? null, degraded: Boolean(lead.degraded) },
    errorMessage: failed ? lead.reason : undefined,
  })])
}

/**
 * @param {object} page
 * @param {object} material
 * @param {{outcome?: string, confidence?: number, startedAt?: string, finishedAt?: string, lead?: object}} run
 */
export function recordedPageSpans(page, material, run = {}) {
  const slug = page.slug
  const root = `page:${slug}`
  const upstream = material ? attachMaterialSpans(root, recordedMaterialSpans(material, run)) : []
  const compile = `compile:${slug}`
  const lead = run.lead
  // 页面已经落下来，这一页的结论就是它自己。整轮编译中途停下，不把那次中断写成这一页的失败。
  const landed = run.outcome === 'published' || run.outcome === 'draft'
  const leadStatus = !lead ? 'skipped'
    : landed ? 'done'
      : (lead.degraded || lead.status !== 'done' ? 'failed' : 'done')
  return mergeSpans(upstream, [
    makeSpan({
      id: compile, parentId: root, name: 'compile', kind: 'stage',
      status: run.outcome === 'failed' ? 'failed' : 'done',
      startedAt: run.startedAt, finishedAt: run.finishedAt,
      input: { slug, materialId: material?.id ?? null },
      output: { outcome: run.outcome ?? page.status },
    }),
    makeSpan({
      id: `compile.project:${slug}`, parentId: compile, name: 'compile.project', kind: 'subspan', status: 'done',
      startedAt: run.startedAt, finishedAt: run.finishedAt,
      input: { sources: contentOf(page).sources ?? [], editSource: contentOf(page).editSource ?? 'pipeline' },
      output: { confidence: run.confidence ?? contentOf(page).confidence ?? null, outcome: run.outcome ?? page.status },
    }),
    makeSpan({
      id: `compile.lead:${slug}`, parentId: compile, name: 'compile.lead', kind: 'generation', status: leadStatus,
      startedAt: run.startedAt, finishedAt: run.finishedAt,
      input: { slug, sessionId: lead?.sessionId ?? null },
      output: {
        status: leadStatus === 'done' ? 'done' : (lead?.status ?? null),
        reason: leadStatus === 'failed' ? (lead?.reason ?? null) : (lead ? null : 'no_corroboration'),
      },
      errorMessage: leadStatus === 'failed' ? lead?.reason : undefined,
    }),
  ])
}

/**
 * 已发布或已有草稿的页面，不再保留「整轮编译中断」写在 compile.lead 上的失败。
 * 没有需要改的 span 时返回 null。
 * @param {object} page
 * @returns {object[]|null}
 */
export function releaseSettledPageLead(page) {
  const landed = page?.status === 'published' || page?.status === 'draft'
    || page?.published?.body || page?.draft?.body
  const trace = page?.processingTrace
  if (!landed || !Array.isArray(trace) || trace.length === 0) return null
  let changed = false
  const next = trace.map((span) => {
    if (span?.name !== 'compile.lead' || span.status !== 'failed') return span
    changed = true
    const output = { ...(span.output ?? {}), status: 'done', reason: null }
    const rest = { ...span, status: 'done', output }
    delete rest.errorMessage
    return rest
  })
  return changed ? next : null
}
