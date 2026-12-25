/**
 * 一次加工的步骤和收工账。
 * 步骤记下已经落地的那一次调用。采集收工看范围里的表和原料上的当前抽取结论。
 * 编译收工看开工时冻结的原料和页面。
 * 步骤 id 是 UUID v7，各次加工之间不会撞号。
 */
import { uuidv7 } from './uuidv7.js'
import { needsDeepExtract } from './invariants.js'
import { isEvidenceAbstain, isVerdictComplete } from '@local/contracts'
import { materialInputOf, sameMaterialInput } from './process.js'
import { fenceEntryFor, materialCoversFence, passCoversFence, sameCollectTarget } from './fence.js'

/**
 * 新的一步。不按本条记录的序号编号，并行调用也不会共用一个 id。
 */
export function nextStepId() {
  return uuidv7()
}

/**
 * 把一步记到正在跑的记录上，并留在任务内存里，收工时整份写回。
 * @param {{appendStep?: Function}} service
 * @param {object|null|undefined} task
 * @param {object} step
 */
export async function recordStep(service, task, step) {
  if (!task) return null
  const draft = {
    id: step.id || nextStepId(),
    pack: step.pack,
    tool: step.tool,
    status: step.status === 'refused' || step.status === 'error' ? step.status : 'ok',
    ...(step.target ? { target: step.target } : {}),
    ...(step.basis ? { basis: step.basis } : {}),
    ...(step.wrote ? { wrote: step.wrote } : {}),
    ...(step.error ? { error: String(step.error).slice(0, 300) } : {}),
    ...(step.startedAt ? { startedAt: step.startedAt } : {}),
  }
  const stored = task.runId && typeof service?.appendStep === 'function'
    ? await service.appendStep(task.runId, draft)
    : null
  const row = stored ?? {
    ...draft,
    seq: (task.steps?.length ?? 0) + 1,
    at: new Date().toISOString(),
  }
  task.steps = [...(task.steps ?? []), row]
  return row
}

/**
 * 打开这些原料的步骤，记下它们最近的调用，供下一步引用。
 * @param {object|null|undefined} task
 * @param {string[]} materialIds
 */
export function basisFor(task, materialIds) {
  const ids = (materialIds ?? []).filter((id) => typeof id === 'string' && id)
  const stepIds = []
  for (const step of task?.steps ?? []) {
    const refs = stepRefs(step)
    if (refs.some((ref) => ids.some((id) => ref === id || sameCollectTarget(ref, id, task?.fence)))) {
      stepIds.push(step.id)
    }
  }
  return { stepIds }
}

/**
 * 采集收工。范围里的表要入库或写下读失败。有变化的原料要有抽取结论。
 * 某个目标的最后一步仍是错误：已经写入原料则 partial，一条都没写入则不能接受。
 * @param {object[]} rows 这次数据源上的原料
 * @param {Map<string, object>|null|undefined} prior 开始时按 sourceRef 记下的输入
 * @param {object[]} steps
 * @param {string[]|null|undefined} [fence] 开工时冻结的表
 * @returns {{accept: boolean, status: 'done'|'partial'|'failed', error: string|null, pending: string[]}}
 */
export function assessCollect(rows, prior, steps, fence) {
  const pending = []
  let changed = 0
  const list = rows ?? []
  for (const row of list) {
    const before = prior?.get?.(row.sourceRef) ?? null
    const unchanged = Boolean(before && sameMaterialInput(before, materialInputOf(row)))
    if (!unchanged) changed += 1
    const batch = row.datasourceId == null && BATCH_SOURCE_TYPES.has(row.sourceType)
    if (batch) {
      if (!unchanged && needsDeepExtract(row)) pending.push(row.sourceRef || row.id)
      continue
    }
    if ((!unchanged || fenced(fence)) && coversAnyFence(row, fence)) {
      if (needsDeepExtract(row)) pending.push(row.sourceRef || row.id)
      else {
        const evidenceGap = dbEvidenceGap(row)
        if (evidenceGap) pending.push(evidenceGap)
      }
    }
  }
  const missing = missingFence(list, steps, fence)
  const passed = passedFence(steps, fence)
  const unrecovered = unrecoveredErrors(steps, fence)
  if (missing.length > 0) {
    return {
      accept: false,
      status: 'failed',
      error: `这些表还没有入库：${missing.join('，')}`,
      pending: missing,
    }
  }
  if (pending.length > 0) {
    const evidence = pending.filter((item) => item.includes('行数尚未计数') || item.includes('还没有采样'))
    const extracts = pending.filter((item) => !evidence.includes(item))
    const parts = []
    if (extracts.length) parts.push(`这些原料还没有抽取结论：${extracts.join('，')}`)
    if (evidence.length) parts.push(evidence.join('，'))
    return {
      accept: false,
      status: 'failed',
      error: parts.join('；'),
      pending,
    }
  }
  if (unrecovered.length > 0 && changed === 0 && list.length === 0) {
    return { accept: false, status: 'failed', error: unrecovered[0], pending: [] }
  }
  if (unrecovered.length > 0 || passed.length > 0) {
    return {
      accept: true,
      status: 'partial',
      error: unrecovered[0] ?? `这些表读失败：${passed.join('，')}`,
      pending: [],
    }
  }
  return { accept: true, status: 'done', error: null, pending: [] }
}

/**
 * lead 已经结束后的采集状态。显式 finish 仍用 accept 拒绝。
 * @param {{accept: boolean, status: string, error: string|null}} assessment
 * @param {number} stored 已经落下的原料数
 */
export function closeCollectStatus(assessment, stored) {
  if (assessment.accept) return { status: assessment.status, error: assessment.error }
  if (stored > 0) return { status: 'partial', error: assessment.error }
  return { status: 'failed', error: assessment.error }
}

/**
 * 同一目标只看最后一步。后来的成功调用盖过早先的错误。收工工具自己的步骤不参与。
 * @param {object[]} steps
 * @returns {string[]}
 */
function unrecoveredErrors(steps, fence) {
  const latest = new Map()
  for (const step of steps ?? []) {
    if (!step || step.status === 'refused') continue
    if (step.tool === 'collect_finish' || step.tool === 'wiki_pipeline_finish') continue
    const ref = recoveryKey(step, fence, latest)
    latest.set(ref, step)
  }
  const errors = []
  for (const step of latest.values()) {
    if (step.status !== 'error') continue
    const message = String(step.error ?? '').trim()
    if (message && !errors.includes(message)) errors.push(message)
  }
  return errors
}

/**
 * 编译收工判据。不成立时记录保持进行中。
 * 传入开工清单时，清单里的原料和页面都要有着落。
 * @param {'compile'} kind
 * @param {object[]} steps
 * @param {{pages?: {slug: string, sources?: string[]}[], materials?: object[]}} [scope]
 */
export function finishVerdict(kind, steps, scope = {}) {
  const list = Array.isArray(steps) ? steps : []
  if (kind !== 'compile') throw new Error('collect settlement is assessCollect')
  const opened = new Set()
  const passed = new Set()
  const judged = new Set()
  const wroteIds = new Set()
  const gaps = new Set()
  const pages = new Map()
  let lastMutation = -1
  let checkedAfter = false
  for (const step of list) {
    const ids = idsOf(step)
    const settled = step.status !== 'refused' && step.status !== 'error'
    if ((step.tool === 'wiki_corroborate_apply' || step.tool === 'wiki_pass_identity') && settled) {
      for (const id of ids) {
        opened.add(id)
        judged.add(id)
      }
    }
    if (step.tool === 'wiki_pass_identity' && settled) {
      for (const id of ids) passed.add(id)
    }
    if (step.tool === 'wiki_record_gap' && step.status !== 'refused' && step.status !== 'error') {
      if (ids.length === 0) continue
      for (const id of ids) {
        opened.add(id)
        gaps.add(id)
      }
    }
    if (step.tool === 'wiki_apply_decision' && settled && (step.wrote?.action === 'published' || step.wrote?.action === 'draft' || step.wrote?.action === 'archived')) {
      pages.set(step.wrote.ref, step.wrote.action === 'archived' ? 'archived' : 'written')
      lastMutation = step.seq
      for (const id of step.wrote?.evidenceRefs ?? []) {
        if (typeof id === 'string' && id) {
          opened.add(id)
          if (step.wrote?.action !== 'archived') wroteIds.add(id)
        }
      }
    }
    if (step.tool === 'wiki_keep_page' && settled && step.target?.ref) {
      pages.set(step.target.ref, 'kept')
      lastMutation = Math.max(lastMutation, step.seq)
      const keptPage = (scope.pages ?? []).find((page) => page.slug === step.target.ref)
      for (const id of keptPage?.sources ?? []) {
        if (typeof id === 'string' && id) wroteIds.add(id)
      }
    }
    if (settled && (step.tool === 'wiki_collect_more' || step.tool === 'wiki_corroborate_apply' || step.tool === 'wiki_pass_identity' || step.tool === 'wiki_record_gap')) {
      lastMutation = Math.max(lastMutation, step.seq)
    }
    if (step.tool === 'wiki_pass_check' && settled && step.seq > lastMutation && lastMutation >= 0) checkedAfter = true
  }
  const frozen = Array.isArray(scope.materials) ? scope.materials : null
  if (frozen) {
    const unnamed = frozen.filter((material) => !passed.has(material.id) && !wroteIds.has(material.id) && !gaps.has(material.id) && !opened.has(material.id))
    if (unnamed.length) {
      return { ok: false, reason: `这些原料还没有交代：${unnamed.map((material) => material.id).join('，')}` }
    }
    for (const material of frozen) {
      const abstain = materialAbstain(material)
      if (gaps.has(material.id) && abstain) continue
      if (abstain && wroteIds.has(material.id)) {
        return { ok: false, reason: `弃权原料不写事实页：${material.id}` }
      }
      if (abstain && !passed.has(material.id)) {
        return { ok: false, reason: `弃权原料还没有被点名确认：${material.id}` }
      }
      if (!abstain && !judged.has(material.id)) {
        return { ok: false, reason: `这些原料还没有同指判决：${material.id}` }
      }
      if (!abstain && !wroteIds.has(material.id)) {
        return { ok: false, reason: `这些原料还没有写成页：${material.id}` }
      }
    }
  }
  const citing = frozen
    ? (scope.pages ?? [])
    : (scope.pages ?? []).filter((page) => (page.sources ?? []).some((id) => opened.has(id)))
  const missing = citing.filter((page) => !pages.has(page.slug))
  if (missing.length) {
    return { ok: false, reason: `这些页面还要写成、沿用或撤下：${missing.map((page) => page.slug).join('，')}` }
  }
  if (lastMutation >= 0 && !checkedAfter) {
    return { ok: false, reason: '写过、沿用过或撤过页面之后要检查。没有问题就 wiki_pass_check。缺口不能代替这次检查' }
  }
  const partial = gaps.size > 0 || unrecoveredErrors(list).length > 0

  return {
    ok: true,
    status: partial ? 'partial' : 'done',
    opened: [...opened],
    gaps: [...gaps],
  }
}

/**
 * lead 已经结束后的编译状态。显式 finish 仍用 ok 拒绝。
 * @param {{ok: boolean, status?: string, reason?: string}} verdict
 * @param {object[]} steps
 */
export function closeCompileStatus(verdict, steps) {
  if (verdict.ok) return { status: verdict.status, error: null }
  const wrote = (steps ?? []).some((step) => step.tool === 'wiki_apply_decision' && (step.wrote?.action === 'published' || step.wrote?.action === 'draft' || step.wrote?.action === 'archived'))
  if (wrote) return { status: 'partial', error: verdict.reason ?? null }
  return { status: 'failed', error: verdict.reason ?? null }
}

/**
 * 从产物走到写出它的步骤，再沿 basis 回到数据源。
 * @param {string} ref
 * @param {object[]} runs
 * @param {{also?: string[]}} [opts]
 */
export function chainFor(ref, runs, opts = {}) {
  const also = new Set([ref, ...(opts.also ?? [])].filter((id) => typeof id === 'string' && id))
  const byId = new Map()
  for (const run of runs ?? []) {
    for (const step of run?.steps ?? []) byId.set(step.id, { ...step, runId: run.id })
  }
  const pinned = typeof opts.stepId === 'string' ? byId.get(opts.stepId) : null
  const cutoff = pinned?.at
  const steps = []
  const seen = new Set()
  const queue = []
  for (const step of byId.values()) {
    if (cutoff && step.id !== pinned.id && String(step.at) > String(cutoff)) continue
    if (!stepRefs(step).some((id) => also.has(id))) continue
    if (seen.has(step.id)) continue
    seen.add(step.id)
    steps.push(step)
    queue.push(step)
  }
  while (queue.length) {
    const step = queue.pop()
    for (const id of step.basis?.stepIds ?? []) {
      const prev = byId.get(id)
      if (!prev || seen.has(prev.id)) continue
      seen.add(prev.id)
      steps.push(prev)
      queue.push(prev)
    }
  }
  steps.sort((left, right) => String(left.at).localeCompare(String(right.at)) || left.seq - right.seq)
  return steps
}

/**
 * 页面写成之后，原料又有了新的一代。这一页的正文没有因此改变。
 * @param {object|null|undefined} page
 * @param {object[]} materials
 */
export function unabsorbedGenerations(page, materials) {
  const built = page?.builtFrom?.materials ?? []
  const out = []
  for (const item of built) {
    const current = (materials ?? []).find((row) => row.id === item.id)
    if (!current || !item.hash) continue
    const hash = current.artifacts?.extract?.hash ?? null
    if (hash !== item.hash) out.push({ id: item.id, builtHash: item.hash, currentHash: hash })
  }
  return out
}

const BATCH_SOURCE_TYPES = new Set(['code', 'doc', 'sql', 'conversation'])

function fenced(fence) {
  return Array.isArray(fence) && fence.length > 0
}

function recoveryKey(step, fence, latest) {
  if (step?.tool === 'wiki_corroborate_apply') {
    const ids = [...(step.wrote?.materialIds ?? []), ...(step.target?.materialIds ?? [])].filter((id) => typeof id === 'string' && id)
    if (ids[0]) return `corroborate:${ids[0]}`
    return `corroborate:${step.id || step.seq || 'step'}`
  }
  if (step?.target?.kind === 'measure' && step.target.ref) return `measure:${step.target.ref}`
  return stepKey(step, fence, latest)
}

function stepKey(step, fence, latest) {
  const refs = [step?.target?.ref, step?.wrote?.ref].filter((id) => typeof id === 'string' && id)
  for (const ref of refs) {
    for (const key of latest.keys()) {
      if (key === ref || sameCollectTarget(key, ref, fence)) return key
    }
  }
  const table = refs.find((ref) => ref.startsWith('db:'))
  if (table) return table
  return refs[0] || `${step?.tool || 'step'}:${step?.id || step?.seq || latest.size}`
}

function coversAnyFence(row, fence) {
  if (!fenced(fence)) return true
  return fence.some((entry) => materialCoversFence(row, entry, fence))
}

function missingFence(rows, steps, fence) {
  if (!fenced(fence)) return []
  return fence.filter((entry) => {
    if ((rows ?? []).some((row) => materialCoversFence(row, entry, fence))) return false
    if ((steps ?? []).some((step) => passCoversFence(step, entry, fence))) return false
    return true
  })
}

function passedFence(steps, fence) {
  if (!fenced(fence)) return []
  return fence.filter((entry) => (steps ?? []).some((step) => passCoversFence(step, entry, fence)))
}

function materialAbstain(material) {
  const completeness = material?.extractBundle?.completeness ?? material?.completeness
  return isEvidenceAbstain(completeness) && !isVerdictComplete(completeness)
}

function dbEvidenceGap(row) {
  const evidence = row?.evidence
  if (!evidence || (row?.sourceType !== 'db' && evidence.kind !== 'db.table')) return null
  const counted = evidence.rowCountKnown !== false && evidence.rowCount != null && Number.isFinite(Number(evidence.rowCount))
  if (!counted) return `${row.sourceRef || row.id} 行数尚未计数`
  const rowCount = Number(evidence.rowCount)
  if (rowCount > 0 && !(Number(evidence.sampleRows) > 0)) {
    return `${row.sourceRef || row.id} 还没有采样`
  }
  return null
}

/**
 * 把一次流水线调用记到当前任务上。成功、拒绝和失败都留一步。
 * @param {{appendStep?: Function}} service
 * @param {object|null|undefined} task
 * @param {string} tool
 * @param {object} args
 * @param {object|null|undefined} result
 * @param {unknown} [thrown]
 * @param {string} [stepId]
 */
export async function recordPipelineCall(service, task, tool, args, result, thrown, stepId, startedAt) {
  if (!task?.runId) return null
  const failed = thrown != null || typeof result?.error === 'string' || result?.failed === true
  const rejectedAll = tool === 'wiki_corroborate_apply' && Number(result?.applied) === 0 && Array.isArray(result?.rejected) && result.rejected.length > 0
  const refused = !failed && (result?.ok === false || result?.outcome === 'rejected' || rejectedAll)
  const ids = auditIds(service, task, tool, args, result)
  const target = auditTarget(task, args, result)
  const error = failed
    ? String(thrown?.message ?? result?.error ?? result?.reason ?? thrown ?? '')
    : (refused ? String(result?.reason ?? result?.rejected?.[0]?.errors?.[0] ?? '判决没有落地') : '')
  const wrote = refused || failed ? undefined : auditWrote(tool, args, result)
  const quotes = [args?.reason, args?.decision?.rationale, args?.detail]
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => item.trim().slice(0, 200))
  return recordStep(service, task, {
    id: stepId || task.auditStepId || undefined,
    pack: auditPack(task, tool),
    tool,
    status: failed ? 'error' : refused ? 'refused' : 'ok',
    target,
    basis: { ...(ids.length ? basisFor(task, ids) : runBasis(task, tool)), ...(quotes.length ? { quotes } : {}) },
    ...(wrote ? { wrote } : {}),
    ...(error ? { error } : {}),
    ...(startedAt ? { startedAt } : {}),
  })
}

function auditPack(task, tool) {
  if (tool.startsWith('collect_') && ['collect_scan_catalog', 'collect_read_structure', 'collect_count_rows', 'collect_sample_table', 'collect_profile_column', 'collect_measure_link', 'collect_read_domain', 'collect_pass_table'].includes(tool)) {
    return task.engine || 'db'
  }
  if (tool.startsWith('wiki_')) return tool === 'wiki_apply_decision' || tool === 'wiki_keep_page' || tool === 'wiki_pass_check' || tool === 'wiki_corroborate_apply' || tool === 'wiki_pass_identity' || tool === 'wiki_record_gap' || tool === 'wiki_collect_more' ? 'wiki-write' : 'wiki-read'
  if (tool.startsWith('collect_')) return 'collect-common'
  return 'process'
}

const RUN_BASIS_TOOLS = new Set([
  'collect_report', 'collect_finish', 'collect_inspect', 'collect_pass_check', 'wiki_extracts', 'wiki_inspect', 'wiki_pass_check', 'wiki_pipeline_report', 'wiki_pipeline_finish',
])

function runBasis(task, tool) {
  if (!RUN_BASIS_TOOLS.has(tool)) return { stepIds: [] }
  return { stepIds: (task?.steps ?? []).map((step) => step.id).filter(Boolean) }
}

function auditIds(service, task, tool, args, result) {
  const ids = [
    args?.materialId,
    args?.id,
    ...(Array.isArray(args?.materialIds) ? args.materialIds : []),
    ...(Array.isArray(args?.decision?.evidenceRefs) ? args.decision.evidenceRefs : []),
    ...(Array.isArray(result?.addressed) ? result.addressed : []),
    result?.materialId,
    result?.id,
    result?.toId,
    ...(Array.isArray(result?.ids) ? result.ids : []),
  ]
  if (RUN_BASIS_TOOLS.has(tool)) {
    for (const id of task?.scopeMaterialIds ?? []) ids.push(id)
  }
  for (const judgement of Array.isArray(args?.judgements) ? args.judgements : []) {
    for (const anchor of judgement?.evidenceAnchors ?? []) {
      if (typeof anchor?.materialId === 'string') ids.push(anchor.materialId)
    }
    for (const id of judgement?.materialIds ?? []) ids.push(id)
  }
  if (tool === 'wiki_collect_more' || tool === 'collect_measure_link' || tool === 'collect_read_domain' || tool === 'collect_profile_column') {
    for (const material of materialsForMeasure(service, task, args)) {
      ids.push(material.id)
      if (material.sourceRef) ids.push(material.sourceRef)
    }
  }
  if (typeof args?.materialId === 'string') {
    const material = service?.materials?.get?.(args.materialId)
    if (material?.sourceRef) ids.push(material.sourceRef)
  }
  return ids.filter((id) => typeof id === 'string' && id)
}

function materialsForMeasure(service, task, args) {
  const rows = typeof service?.listMaterials === 'function'
    ? service.listMaterials(task?.knowledgeBaseId)
    : []
  const names = [
    args?.fromTable, args?.toTable, args?.table,
    ...(Array.isArray(args?.tables) ? args.tables : []),
    ...(Array.isArray(args?.columns) ? args.columns.map((item) => item?.table) : []),
    ...(Array.isArray(args?.pairs) ? args.pairs.flatMap((item) => [item?.fromTable, item?.toTable]) : []),
  ].filter((name) => typeof name === 'string' && name)
  return rows.filter((row) => names.some((name) => {
    const table = String(row?.evidence?.table ?? '')
    const ref = String(row?.sourceRef ?? '')
    const tail = name.includes('.') ? name.split('.').pop() : name
    return table === name || table.endsWith(`.${tail}`) || ref.endsWith(`/${name}`) || ref.endsWith(`/${tail}`)
  }))
}

function auditTarget(task, args, result) {
  if (args?.decision?.slug) return { kind: 'page', ref: args.decision.slug }
  if (typeof args?.slug === 'string' && args.slug) return { kind: 'page', ref: args.slug }
  if (typeof args?.materialId === 'string' && args.materialId) return { kind: 'material', ref: args.materialId }
  if (typeof args?.id === 'string' && args.id.startsWith('raw_')) return { kind: 'material', ref: args.id }
  if (Array.isArray(args?.tables) && args.tables.length) {
    return { kind: 'collect_more', ref: args.tables.join(',') }
  }
  if ((toolHint(args) === 'measure') || (args?.fromTable && args?.fromColumn && args?.toTable && args?.toColumn)) {
    return { kind: 'measure', ref: `${args.fromTable}.${args.fromColumn}->${args.toTable}.${args.toColumn}` }
  }
  const judged = judgementMaterialIds(args)
  if (judged[0]) return { kind: 'material', ref: judged[0], materialIds: judged }
  const table = args?.table || args?.fromTable
  if (table && task?.datasourceId) {
    const entry = fenceEntryFor(task.fence, String(table)) ?? String(table)
    return { kind: 'datasource', ref: `db:ds${task.datasourceId}/${entry}` }
  }
  if (task?.datasourceId && (args?.table == null && args?.fromTable == null) && String(task.kind) === 'collect' && !args?.materialId && !args?.file) {
    if (result?.catalog || result?.ids) return { kind: 'datasource', ref: result?.ids?.[0] || `ds:${task.datasourceId}` }
  }
  if (typeof args?.file === 'string' && args.file) return { kind: 'file', ref: args.file }
  if (Array.isArray(args?.materialIds) && args.materialIds[0]) {
    return { kind: 'material', ref: args.materialIds[0], materialIds: args.materialIds.filter((id) => typeof id === 'string') }
  }
  if (Array.isArray(result?.addressed) && result.addressed[0]) {
    return { kind: 'material', ref: result.addressed[0], materialIds: result.addressed.filter((id) => typeof id === 'string') }
  }
  if (result?.ids?.[0]) return { kind: 'material', ref: result.ids[0] }
  if (task?.datasourceId) return { kind: 'datasource', ref: `ds:${task.datasourceId}` }
  return { kind: 'run', ref: task.runId }
}

function toolHint(args) {
  return args?.fromColumn && args?.toColumn ? 'measure' : ''
}

function judgementMaterialIds(args) {
  const ids = []
  for (const judgement of Array.isArray(args?.judgements) ? args.judgements : []) {
    for (const anchor of judgement?.evidenceAnchors ?? judgement?.anchors ?? []) {
      if (typeof anchor?.materialId === 'string' && anchor.materialId) ids.push(anchor.materialId)
    }
    for (const id of judgement?.evidenceRefs ?? judgement?.materialIds ?? []) {
      if (typeof id === 'string' && id) ids.push(id)
    }
  }
  return [...new Set(ids)]
}

function auditWrote(tool, args, result) {
  if (tool === 'wiki_apply_decision' && args?.decision?.slug && (result?.outcome === 'published' || result?.outcome === 'draft' || result?.outcome === 'archived')) {
    return {
      kind: 'page',
      ref: args.decision.slug,
      action: result.outcome,
      evidenceRefs: Array.isArray(args.decision.evidenceRefs) ? args.decision.evidenceRefs : [],
    }
  }
  if (tool === 'wiki_keep_page' && args?.slug && result?.ok) return { kind: 'page', ref: args.slug, action: 'kept' }
  if (tool === 'collect_pass_table' && result?.passed) return { kind: 'table', ref: result.table, reason: result.reason }
  if (tool === 'wiki_pass_identity' || tool === 'wiki_record_gap') {
    const materialIds = (args?.materialIds ?? []).filter((id) => typeof id === 'string')
    if (materialIds.length) return { kind: 'material', ref: materialIds[0], materialIds }
  }
  if (tool === 'wiki_corroborate_apply' && Array.isArray(result?.addressed) && result.addressed.length) {
    return { kind: 'material', ref: result.addressed[0], materialIds: result.addressed }
  }
  const ref = result?.ids?.[0] || result?.id || result?.materialId
  if (typeof ref === 'string' && ref) {
    const wrote = { kind: 'material', ref }
    if (Number.isFinite(result.sampleRows)) {
      wrote.sampleRows = result.sampleRows
      wrote.sampleLimit = result.sampleLimit
      wrote.truncated = result.truncated === true
    }
    if (result.rowCountKnown === false) wrote.rowCountKnown = false
    if (Number.isFinite(result.rowCount)) wrote.rowCount = result.rowCount
    return wrote
  }
  return undefined
}

function idsOf(step) {
  return [...(step.wrote?.materialIds ?? []), ...(step.target?.materialIds ?? [])]
    .filter((id) => typeof id === 'string' && id)
}

function stepRefs(step) {
  return [
    step?.target?.ref,
    step?.wrote?.ref,
    ...(step?.target?.materialIds ?? []),
    ...(step?.wrote?.materialIds ?? []),
    ...(step?.wrote?.evidenceRefs ?? []),
  ].filter((id) => typeof id === 'string' && id)
}
