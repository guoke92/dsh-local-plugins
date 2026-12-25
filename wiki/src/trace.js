/**
 * 知识加工链路。每条最终页面和每份原料都有一棵 span：
 * 采集 L0、规则抽取、模型深挖、技术投影、印证。
 * 输入和输出只保留可核对的摘要，不复制整份证据正文。
 */
import { isEvidenceAbstain, isVerdictComplete } from '@local/contracts'
import { chainFor } from './run-ledger.js'

/**
 * @param {object} fields
 */
export function makeSpan(fields) {
  const startedAt = fields.startedAt ?? new Date().toISOString()
  const finishedAt = fields.finishedAt ?? startedAt
  const parsed = Date.parse(finishedAt) - Date.parse(startedAt)
  // 起止都在时，耗时由它们决定。旧记录上的 durationMs 可能是原料寿命，不能盖过这次的窗口。
  const hasClock = Boolean(fields.startedAt && fields.finishedAt) && Number.isFinite(parsed)
  const durationMs = hasClock ? Math.max(0, parsed) : (Number.isFinite(fields.durationMs) ? fields.durationMs : (Number.isFinite(parsed) ? Math.max(0, parsed) : 0))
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
      startedAt: at, finishedAt: at,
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
    derived.push(...attachMaterialSpans(root, latestMaterialSpans(material)))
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
  const stored = Array.isArray(page.processingTrace) ? page.processingTrace : []
  const recorded = stored.filter((span) => span?.runId)
  const latestId = recorded.length ? listRuns(recorded)[0]?.id : ''
  const storedLatest = latestId ? stored.filter((span) => span.runId === latestId) : stored
  const base = latestId ? derived.filter((span) => !String(span.id).startsWith('compile')) : derived
  return traceTree(clipLegacyClock(mergeSpans(base, storedLatest)))
}

/**
 * 页面默认是最近一次编译。更早的编译留在 runs 里，各自有自己的起止。
 * @param {object} page
 * @param {object[]} materials
 * @returns {{trace: object[], runs: object[]}}
 */
export function presentPageTrace(page, materials = []) {
  const stored = Array.isArray(page?.processingTrace) ? page.processingTrace : []
  const runs = listRuns(stored.filter((span) => typeof span?.id === 'string' && span.id.startsWith('compile')))
  return { trace: knowledgeTrace(page, materials), runs }
}

/**
 * 采集或编译当时写入的 span，覆盖推导占位。
 * @param {object} material
 * @param {{startedAt?: string, finishedAt?: string, lead?: object}} [run]
 */
export function recordedMaterialSpans(material, run = {}) {
  const startedAt = run.startedAt
  const finishedAt = run.finishedAt || startedAt
  const l0At = run.l0At || finishedAt
  const scaffoldAt = run.scaffoldAt || l0At || finishedAt
  const timed = spansForMaterial(material).map((span) => {
    if (!startedAt) return span
    if (span.name === 'collect.l0') return makeSpan({ ...span, startedAt, finishedAt: l0At || finishedAt })
    if (span.name === 'extract.scaffold') return makeSpan({ ...span, startedAt: l0At || startedAt, finishedAt: scaffoldAt || finishedAt })
    if (span.name === 'collect' || span.name === 'knowledge') return makeSpan({ ...span, startedAt, finishedAt })
    if (span.name === 'extract.lead') return makeSpan({ ...span, startedAt: scaffoldAt || startedAt, finishedAt })
    return span
  })
  let spans = timed
  if (run.lead) {
    const lead = run.lead
    const failed = Boolean(lead.degraded) || lead.status !== 'done'
    spans = mergeSpans(timed, [makeSpan({
      id: `extract.lead:${material.id}`,
      parentId: `collect:${material.id}`,
      name: 'extract.lead',
      kind: 'generation',
      status: failed ? 'failed' : 'done',
      startedAt: scaffoldAt || startedAt,
      finishedAt,
      input: { materialId: material.id, sessionId: lead.sessionId ?? null },
      output: { status: lead.status ?? null, reason: lead.reason ?? null, degraded: Boolean(lead.degraded) },
      errorMessage: failed ? lead.reason : undefined,
    })])
  }
  if (typeof run.runId !== 'string' || !run.runId) return spans
  return spans.map((span) => retagRun(span, run.runId))
}

/**
 * 同一次采集/编译共用一个 runId，span id 带上它，后一次不会覆盖前一次。
 * @param {object} span
 * @param {string} runId
 */
function retagRun(span, runId) {
  const id = span.id.endsWith(`:${runId}`) ? span.id : `${span.id}:${runId}`
  let parentId = span.parentId
  if (typeof parentId === 'string' && !parentId.endsWith(`:${runId}`)) parentId = `${parentId}:${runId}`
  return { ...span, id, parentId, runId }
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
  const spans = mergeSpans(upstream, [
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
  if (typeof run.runId !== 'string' || !run.runId) return spans
  return spans.map((span) => {
    if (typeof span.id !== 'string' || !span.id.startsWith('compile')) return span
    const id = span.id.endsWith(`:${run.runId}`) ? span.id : `${span.id}:${run.runId}`
    const parentId = span.name === 'compile' || typeof span.parentId !== 'string' || span.parentId.endsWith(`:${run.runId}`)
      ? span.parentId
      : `${span.parentId}:${run.runId}`
    return { ...span, id, parentId, runId: run.runId }
  })
}

/**
 * 旧记录把原料的创建时间写成了这次剖析的开始，耗时会拉成好几天。
 * 没有 runId 的长 span 收束到同一次深挖的起点；带 runId 的记录保持原样。
 * @param {object[]} spans
 */
function clipLegacyClock(spans) {
  const lead = (spans ?? []).find((span) => span?.name === 'extract.lead' && span.startedAt && spanDuration(span) < 60 * 60 * 1000)
  return (spans ?? []).map((span) => {
    if (!span || span.runId) return span
    if (span.name !== 'collect.l0' && span.name !== 'extract.scaffold' && span.name !== 'collect' && span.name !== 'knowledge') return span
    if (spanDuration(span) < 60_000) return span
    const point = lead?.startedAt || span.finishedAt
    return makeSpan({ ...span, startedAt: point, finishedAt: point })
  })
}

/**
 * @param {object} span
 */
function spanDuration(span) {
  const parsed = Date.parse(span?.finishedAt) - Date.parse(span?.startedAt)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
}

/**
 * 原料上的历次加工。有 runId 的是独立的一次；没有的归成 current。
 * @param {object} material
 */
function normalizedMaterialSpans(material) {
  const stored = Array.isArray(material?.processingTrace) ? material.processingTrace : []
  if (stored.some((span) => span?.runId)) {
    return [...clipLegacyClock(stored.filter((span) => !span?.runId)), ...stored.filter((span) => span?.runId)]
  }
  return clipLegacyClock(mergeSpans(spansForMaterial(material), stored))
}

/**
 * 同一次加工的 span 收成一条记录，新的在前。
 * @param {object[]} spans
 * @returns {object[]}
 */
export function listRuns(spans) {
  const groups = new Map()
  for (const span of spans ?? []) {
    const id = span?.runId || 'current'
    const list = groups.get(id) ?? []
    list.push(span)
    groups.set(id, list)
  }
  const runs = []
  for (const [id, items] of groups) {
    let start = Infinity
    let end = -Infinity
    let status = 'done'
    for (const span of items) {
      const opened = Date.parse(span.startedAt)
      const closed = Date.parse(span.finishedAt)
      if (Number.isFinite(opened)) start = Math.min(start, opened)
      if (Number.isFinite(closed)) end = Math.max(end, closed)
      if (span.status === 'failed') status = 'failed'
    }
    const startedAt = Number.isFinite(start) ? new Date(start).toISOString() : ''
    const finishedAt = Number.isFinite(end) ? new Date(end).toISOString() : startedAt
    runs.push({
      id,
      startedAt,
      finishedAt,
      durationMs: Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0,
      status,
      trace: traceTree(items),
    })
  }
  runs.sort((left, right) => String(right.startedAt).localeCompare(String(left.startedAt)))
  return runs
}

/**
 * 页面上默认展开的是最近一次加工，不是原料从创建到现在的整段寿命。
 * @param {object} material
 * @returns {object[]}
 */
export function latestMaterialSpans(material) {
  const spans = normalizedMaterialSpans(material)
  const latest = listRuns(spans)[0]
  if (!latest) return spans
  return spans.filter((span) => (span.runId || 'current') === latest.id)
}

/**
 * @param {object} material
 * @returns {{trace: object[], runs: object[]}}
 */
export function presentMaterialTrace(material) {
  const runs = listRuns(normalizedMaterialSpans(material))
  return { trace: runs[0]?.trace ?? [], runs }
}

/**
 * 一次加工的流水线只使用这次的起止，不读原料的创建或更新时间。
 * @param {object} fields
 * @returns {object}
 */
export function buildProcessRun(fields) {
  const startedAt = fields.startedAt
  const finishedAt = fields.finishedAt || startedAt
  const phases = Array.isArray(fields.phases) ? fields.phases.filter((phase) => phase?.name && phase.startedAt && phase.finishedAt) : []
  const status = fields.status === 'partial' || fields.status === 'failed' || fields.status === 'cancelled' || fields.status === 'running'
    ? fields.status
    : 'done'
  const steps = Array.isArray(fields.steps) ? fields.steps : []
  const spans = steps.length > 0
    ? spansFromSteps(fields, steps, startedAt, finishedAt)
    : phases.length > 0
      ? spansFromPhases(fields, phases, startedAt, finishedAt)
      : status === 'running'
        ? []
        : fields.kind === 'compile'
          ? compileRunSpans(fields, startedAt, finishedAt)
          : collectRunSpans(fields, startedAt, finishedAt)
  const error = typeof fields.error === 'string' && fields.error.trim() ? fields.error.trim() : ''
  return {
    id: fields.id,
    knowledgeBaseId: fields.knowledgeBaseId,
    kind: fields.kind === 'compile' ? 'compile' : 'collect',
    title: typeof fields.title === 'string' && fields.title.trim() ? fields.title.trim() : (fields.kind === 'compile' ? '编译' : '采集'),
    status,
    startedAt,
    finishedAt,
    ...(error ? { error } : {}),
    ...(Number.isInteger(fields.datasourceId) && fields.datasourceId > 0 ? { datasourceId: fields.datasourceId } : {}),
    ...(phases.length > 0 ? { phases } : {}),
    ...(Array.isArray(fields.packs) ? { packs: fields.packs } : {}),
    ...(fields.scope && typeof fields.scope === 'object' ? { scope: fields.scope } : {}),
    ...(steps.length > 0 ? { steps } : {}),
    spans,
    changes: Array.isArray(fields.changes) ? fields.changes : [],
    ...(Array.isArray(fields.findings) ? { findings: fields.findings } : {}),
  }
}

function spansFromSteps(fields, steps, startedAt, finishedAt) {
  const root = `run:${fields.id}`
  const failed = fields.status === 'failed'
  let cursor = startedAt
  let cursorRun = null
  return [
    makeSpan({
      id: root, name: fields.kind === 'compile' ? 'compile' : 'collect', kind: 'run',
      status: failed ? 'failed' : fields.status === 'partial' ? 'partial' : 'done', startedAt, finishedAt,
      input: { runId: fields.id }, output: { steps: steps.length },
    }),
    ...steps.map((step) => {
      const ended = step.at || finishedAt
      const sameRun = !step.runId || !cursorRun || step.runId === cursorRun
      const began = step.startedAt || (sameRun ? (cursor || ended) : ended)
      const span = makeSpan({
        id: `${fields.id}:${step.id}`,
        parentId: root,
        name: step.tool,
        kind: 'tool',
        status: step.status === 'error' ? 'failed' : step.status === 'refused' ? 'refused' : 'done',
        startedAt: began,
        finishedAt: ended,
        input: { target: step.target ?? null, basis: step.basis ?? null, pack: step.pack },
        output: { wrote: step.wrote ?? null },
        errorMessage: step.error,
      })
      cursor = ended
      cursorRun = step.runId || cursorRun
      return span
    }),
  ]
}

function spansFromPhases(fields, phases, startedAt, finishedAt) {
  const id = fields.id
  const stageName = fields.kind === 'compile' ? 'compile' : 'collect'
  const root = `run:${id}`
  const stage = `${stageName}:${id}`
  const failed = phases.some((phase) => phase.status === 'failed') || fields.status === 'failed'
  return [
    makeSpan({
      id: root, name: 'knowledge', kind: 'root', status: 'done', startedAt, finishedAt,
      input: { runId: id }, output: { kind: stageName },
    }),
    makeSpan({
      id: stage, parentId: root, name: stageName, kind: 'stage', status: failed ? 'failed' : 'done',
      startedAt, finishedAt, input: { runId: id }, output: { status: fields.status ?? 'done' },
    }),
    ...phases.map((phase) => makeSpan({
      id: `${phase.name}:${id}`,
      parentId: stage,
      name: phase.name,
      kind: 'subspan',
      status: phase.status || 'done',
      startedAt: phase.startedAt,
      finishedAt: phase.finishedAt,
      input: { runId: id },
      output: {},
    })),
  ]
}

function collectRunSpans(fields, startedAt, finishedAt) {
  const id = fields.id
  const root = `run:${id}`
  const collect = `collect:${id}`
  const l0At = fields.l0At || finishedAt
  const scaffoldAt = fields.scaffoldAt || l0At
  const lead = fields.lead
  const failed = Boolean(lead?.degraded) || (lead && lead.status !== 'done')
  return [
    makeSpan({
      id: root, name: 'knowledge', kind: 'root', status: 'done', startedAt, finishedAt,
      input: { runId: id }, output: { kind: 'collect' },
    }),
    makeSpan({
      id: collect, parentId: root, name: 'collect', kind: 'stage', status: 'done', startedAt, finishedAt,
      input: { runId: id }, output: { datasourceId: fields.datasourceId ?? null },
    }),
    makeSpan({
      id: `collect.l0:${id}`, parentId: collect, name: 'collect.l0', kind: 'subspan', status: 'done',
      startedAt, finishedAt: l0At,
      input: { runId: id }, output: {},
    }),
    makeSpan({
      id: `extract.scaffold:${id}`, parentId: collect, name: 'extract.scaffold', kind: 'subspan', status: 'done',
      startedAt: l0At, finishedAt: scaffoldAt,
      input: { runId: id }, output: {},
    }),
    makeSpan({
      id: `extract.lead:${id}`, parentId: collect, name: 'extract.lead', kind: 'generation',
      status: !lead ? 'skipped' : failed ? 'failed' : 'done',
      startedAt: scaffoldAt, finishedAt,
      input: { runId: id, sessionId: lead?.sessionId ?? null },
      output: lead
        ? { status: lead.status ?? null, reason: lead.reason ?? null, degraded: Boolean(lead.degraded) }
        : { reason: 'not_extracted' },
      errorMessage: failed ? lead?.reason : undefined,
    }),
  ]
}

function compileRunSpans(fields, startedAt, finishedAt) {
  const id = fields.id
  const root = `run:${id}`
  const compile = `compile:${id}`
  const lead = fields.lead
  const failed = Boolean(lead?.degraded) || (lead && lead.status !== 'done')
  return [
    makeSpan({
      id: root, name: 'knowledge', kind: 'root', status: 'done', startedAt, finishedAt,
      input: { runId: id }, output: { kind: 'compile' },
    }),
    makeSpan({
      id: compile, parentId: root, name: 'compile', kind: 'stage', status: failed ? 'failed' : 'done',
      startedAt, finishedAt,
      input: { runId: id }, output: { status: fields.status ?? 'done' },
    }),
    makeSpan({
      id: `compile.project:${id}`, parentId: compile, name: 'compile.project', kind: 'subspan', status: 'done',
      startedAt, finishedAt,
      input: { runId: id }, output: {},
    }),
    makeSpan({
      id: `compile.lead:${id}`, parentId: compile, name: 'compile.lead', kind: 'generation',
      status: !lead ? 'skipped' : failed ? 'failed' : 'done',
      startedAt, finishedAt,
      input: { runId: id, sessionId: lead?.sessionId ?? null },
      output: lead
        ? { status: failed ? (lead.status ?? null) : 'done', reason: failed ? (lead.reason ?? null) : null }
        : { reason: 'no_corroboration' },
      errorMessage: failed ? lead?.reason : undefined,
    }),
  ]
}

/**
 * 打开文件时用的提交。耗时只来自这次加工自己的起止。
 * @param {object} run
 */
export function presentProcessRun(run) {
  const started = Date.parse(run?.startedAt)
  const finished = Date.parse(run?.finishedAt)
  const durationMs = Number.isFinite(started) && Number.isFinite(finished) ? Math.max(0, finished - started) : 0
  return {
    id: run.id,
    title: run.title,
    kind: run.kind,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs,
    changes: Array.isArray(run.changes) ? run.changes : [],
    trace: traceTree(run.spans ?? []),
  }
}

/**
 * 与这份原料或页面相关的提交，新的在前。
 * @param {object[]} runs
 * @param {string} ref
 */
export function runsForSubject(runs, ref, also = []) {
  const refs = new Set([ref, ...also].filter((id) => typeof id === 'string' && id))
  return (runs ?? [])
    .filter((run) => runTouches(run, refs))
    .map(presentProcessRun)
    .sort((left, right) => String(right.startedAt).localeCompare(String(left.startedAt)))
}

function runTouches(run, refs) {
  if ((run?.changes ?? []).some((change) => refs.has(change?.ref))) return true
  return (run?.steps ?? []).some((step) => stepTouches(step, refs))
}

function stepTouches(step, refs) {
  const ids = [
    step?.target?.ref,
    step?.wrote?.ref,
    ...(step?.target?.materialIds ?? []),
    ...(step?.wrote?.materialIds ?? []),
    ...(step?.wrote?.evidenceRefs ?? []),
  ]
  return ids.some((id) => refs.has(id))
}

/**
 * 还没有独立提交的旧原料。只读已经记下的 span，不用原料的更新时间去撑开窗口。
 * @param {object} material
 */
export function legacyMaterialTrace(material) {
  const stored = clipLegacyClock(Array.isArray(material?.processingTrace) ? material.processingTrace : [])
  if (stored.length === 0) return { trace: traceTree(spansForMaterial(material)), runs: [] }
  const runs = listRuns(stored).map((run) => ({ ...run, title: '此前的加工', changes: [] }))
  return { trace: runs[0]?.trace ?? [], runs }
}

/**
 * 有独立提交时，文件上的追溯就是这些提交。否则退回旧 span。
 * @param {string} ref
 * @param {object[]} runs
 * @param {{trace: object[], runs: object[]}} legacy
 */
export function documentAudit(ref, runs, legacy, also = [], stepId) {
  const refs = new Set([ref, ...also].filter((id) => typeof id === 'string' && id))
  const chain = chainFor(ref, runs, { also, stepId })
  const pinned = typeof stepId === 'string' ? chain.find((step) => step.id === stepId) : null
  const cutoff = pinned?.at
  const matched = (runs ?? []).filter((run) => {
    if (!runTouches(run, refs)) return false
    if (!cutoff) return true
    const stepped = (run.steps ?? []).some((step) => String(step.at) <= String(cutoff) && stepTouches(step, refs))
    const changed = !(run.steps?.length) && (run.changes ?? []).some((change) => refs.has(change?.ref)) && String(run.finishedAt) <= String(cutoff)
    return stepped || changed
  })
  const related = matched.map(presentProcessRun)
  const older = (legacy?.runs ?? []).filter((run) => run?.id && !related.some((item) => item.id === run.id))
  const rest = [...related, ...older].sort((left, right) => String(right.startedAt).localeCompare(String(left.startedAt)))
  const chainRun = chain.length ? presentProcessRun(buildProcessRun({
    id: `chain:${ref}`,
    knowledgeBaseId: matched[0]?.knowledgeBaseId || 'kb',
    kind: chain.some((step) => String(step.tool ?? '').startsWith('wiki_')) ? 'compile' : 'collect',
    title: '加工链',
    status: chainStatus(matched),
    startedAt: chain[0].at,
    finishedAt: chain[chain.length - 1].at,
    steps: chain,
    changes: [],
  })) : null
  const all = chainRun ? [chainRun, ...rest] : rest
  if (all.length === 0) return legacy ?? { trace: [], runs: [] }
  return { trace: all[0].trace, runs: all }
}

/**
 * 加工链的收口看各次记录自己的状态。链上某一步失败过，只要后来已经收工，整条链仍是完成。
 * @param {object[]} runs
 * @returns {'done'|'partial'|'failed'|'cancelled'|'running'}
 */
function chainStatus(runs) {
  const list = [...(runs ?? [])].sort((left, right) => String(left.finishedAt || left.startedAt || '').localeCompare(String(right.finishedAt || right.startedAt || '')))
  const latest = list[list.length - 1]
  if (latest?.status === 'failed' || latest?.status === 'partial' || latest?.status === 'running' || latest?.status === 'cancelled') return latest.status
  return 'done'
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
