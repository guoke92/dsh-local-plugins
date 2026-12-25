/**
 * 编译发现证据不够时，拉起补充采集子代理。
 * 宿主不补列对。子代理只做点名范围内的采集，重交并封口被改过的抽取。
 */
import { extractFp } from './invariants.js'
import { PRESET_COLLECT, runPipelineLead } from './pipeline-lead.js'
import { agentPrompt, resolvePacks } from './tool-packs.js'
import { assessCollect } from './run-ledger.js'
import { inspectCollect } from './collect-check.js'
import { uuidv7 } from './uuidv7.js'

/**
 * @param {object} ctx
 * @param {object} service
 * @param {object} compileTask
 * @param {object} exec
 * @param {{tables?: string[], columns?: object[], pairs?: object[], reason?: string}} args
 */
export async function runCollectMore(ctx, service, compileTask, exec, args) {
  const reason = typeof args?.reason === 'string' ? args.reason.trim() : ''
  if (!reason) return { ok: false, reason: '补充采集要写明原因' }
  const named = namedScope(args)
  if (named.tables.length === 0) return { ok: false, reason: '补充采集要点名表、列或列对' }
  const knowledgeBaseId = compileTask.knowledgeBaseId
  const base = service.resolveBase(knowledgeBaseId)
  const bound = new Set((base?.datasourceIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))
  const resolved = resolveNamedMaterials(service, knowledgeBaseId, named, bound)
  if (!resolved.ok) return resolved
  const datasource = ctx.get('localDatasource')
  if (!datasource) return { ok: false, reason: 'datasource plugin is not active' }
  const engines = []
  for (const id of resolved.datasourceIds) {
    const view = typeof datasource.get === 'function' ? await datasource.get(id) : null
    const engine = ['mysql', 'postgresql', 'mongodb'].includes(view?.type) ? view.type : null
    if (engine && !engines.includes(engine)) engines.push(engine)
  }
  const packs = collectMorePacks(engines)
  const parentSessionId = String(exec?.agent?.id ?? exec?.agent?.session?.id ?? compileTask.sessionId ?? '')
  if (!parentSessionId) return { ok: false, reason: '补充采集需要当前编译会话' }
  const runId = uuidv7()
  const startedAt = new Date().toISOString()
  const prior = new Map(resolved.materials.map((row) => [row.sourceRef, row]))
  const collectTask = {
    id: `collect-more-${runId}`,
    kind: 'collect',
    runId,
    knowledgeBaseId,
    datasourceId: resolved.datasourceIds[0],
    datasourceIds: resolved.datasourceIds,
    engine: engines[0],
    engines,
    fence: named.tables,
    packs: packs.ids,
    toolAllow: packs.tools,
    steps: [],
    prior,
    parentSessionId,
    parentCwd: compileTask.parentCwd,
    controller: compileTask.controller ?? new AbortController(),
    more: named,
  }
  await service.recordRun({
    id: runId,
    kind: 'collect',
    knowledgeBaseId,
    title: '补充采集',
    datasourceId: resolved.datasourceIds[0],
    status: 'running',
    startedAt,
    finishedAt: startedAt,
    packs: packs.ids,
    phases: [],
    scope: { materials: resolved.materials.map((item) => ({ id: item.id, title: item.sourceRef })), pages: [], fence: named.tables },
    steps: [],
    changes: [],
    parentRunId: compileTask.runId,
  })
  try {
    const lead = await runPipelineLead(ctx, {
      kind: 'collect',
      presetId: PRESET_COLLECT,
      prompt: collectMorePrompt(packs, named, reason, engines),
      task: collectTask,
      knowledgeBaseId,
      tools: packs.tools,
      label: '补充采集',
      parentSessionId,
    })
    const rows = collectRows(service, collectTask)
    const assessment = assessCollect(rows, prior, collectTask.steps ?? [], collectTask.fence)
    const inspected = inspectCollect(service, collectTask, rows)
    const finishedAt = new Date().toISOString()
    const ok = assessment.accept && inspected.ok
    await service.recordRun({
      id: runId,
      kind: 'collect',
      knowledgeBaseId,
      title: '补充采集',
      datasourceId: resolved.datasourceIds[0],
      status: ok ? 'done' : (rows.length > 0 ? 'partial' : 'failed'),
      startedAt,
      finishedAt,
      ...(!ok ? { error: inspected.reason || assessment.error || lead?.reason || '补充采集没有收工' } : {}),
      packs: collectTask.packs,
      phases: [],
      scope: { materials: rows.map((item) => ({ id: item.id, title: item.sourceRef })), pages: [], fence: named.tables },
      steps: collectTask.steps ?? [],
      changes: [],
      findings: inspected.findings,
      parentRunId: compileTask.runId,
    })
    const materials = rows
      .filter((row) => named.tables.some((table) => tableMatches(row, table)))
      .map((row) => ({
        id: row.id,
        fp: row.artifacts?.extract?.fp ?? extractFp(row),
        hash: row.artifacts?.extract?.hash ?? null,
        sealed: row.extractBundle?.sealed !== false,
      }))
    refreshCompileScope(service, compileTask, named.tables)
    if (!ok) {
      return {
        ok: false,
        reason: inspected.reason || assessment.error || '补充采集没有通过检查',
        runId,
        findings: inspected.findings,
        materials,
      }
    }
    return { ok: true, runId, materials, resealed: materials.every((item) => item.sealed) }
  } catch (err) {
    await service.recordRun({
      id: runId,
      kind: 'collect',
      knowledgeBaseId,
      title: '补充采集',
      datasourceId: resolved.datasourceIds[0],
      status: err?.code === 'cancelled' ? 'cancelled' : 'failed',
      startedAt,
      finishedAt: new Date().toISOString(),
      error: String(err?.message ?? err),
      packs: packs.ids,
      phases: [],
      scope: { materials: [], pages: [], fence: named.tables },
      steps: collectTask.steps ?? [],
      changes: [],
      parentRunId: compileTask.runId,
    })
    return { ok: false, failed: true, reason: String(err?.message ?? err), runId }
  }
}

function namedScope(args) {
  const tables = []
  const add = (name) => {
    const table = String(name ?? '').trim()
    if (table && !tables.includes(table)) tables.push(table)
  }
  for (const table of Array.isArray(args?.tables) ? args.tables : []) add(table)
  for (const column of Array.isArray(args?.columns) ? args.columns : []) add(column?.table)
  for (const pair of Array.isArray(args?.pairs) ? args.pairs : []) {
    add(pair?.fromTable)
    add(pair?.toTable)
  }
  return {
    tables,
    columns: Array.isArray(args?.columns) ? args.columns : [],
    pairs: Array.isArray(args?.pairs) ? args.pairs : [],
  }
}

function resolveNamedMaterials(service, knowledgeBaseId, named, bound) {
  const rows = service.listMaterials(knowledgeBaseId).filter((row) => row?.evidence?.kind === 'db.table' || row?.sourceType === 'db')
  const materials = []
  const datasourceIds = []
  for (const table of named.tables) {
    const hits = rows.filter((row) => tableMatches(row, table) && bound.has(Number(row.datasourceId)))
    if (hits.length === 0) return { ok: false, reason: `这张表还没有入库或不在本库绑定的数据源上：${table}` }
    if (hits.length > 1) return { ok: false, reason: `表名不唯一，补充采集要分开点名：${table}` }
    materials.push(hits[0])
    const id = Number(hits[0].datasourceId)
    if (!datasourceIds.includes(id)) datasourceIds.push(id)
  }
  return { ok: true, materials, datasourceIds }
}

function collectMorePacks(engines) {
  const ids = ['process', 'collect-common']
  const tools = []
  let lines = []
  for (const engine of engines.length ? engines : [undefined]) {
    const packs = resolvePacks({ kind: 'collect', engine })
    for (const id of packs.ids) if (!ids.includes(id)) ids.push(id)
    for (const name of packs.tools) if (!tools.includes(name)) tools.push(name)
    lines = [...lines, ...packs.lines]
  }
  return { ids, tools: tools.length ? tools : resolvePacks({ kind: 'collect', engine: engines[0] }).tools, lines }
}

function collectMorePrompt(packs, named, reason, engines) {
  const lines = [
    agentPrompt('collect', packs, { engine: engines[0], fence: named.tables, sourceTypes: ['db'], engines }),
    '这是编译拉起的补充采集。只做点名范围内的采集作业，不写页面。',
    `原因：${reason}`,
    `点名的表：${named.tables.join('、')}。`,
  ]
  if (named.columns.length) {
    lines.push(`点名的列：${named.columns.map((item) => `${item.table}.${item.column}`).join('、')}。`)
  }
  if (named.pairs.length) {
    lines.push(`点名的列对：${named.pairs.map((item) => `${item.fromTable}.${item.fromColumn} -> ${item.toTable}.${item.toColumn}`).join('、')}。`)
  }
  lines.push('改过的抽取必须重交并封口，然后 collect_inspect、collect_pass_check、collect_finish。')
  return lines.join('\n')
}

function collectRows(service, task) {
  const ids = new Set((task.datasourceIds ?? [task.datasourceId]).map(Number))
  return service.listMaterials(task.knowledgeBaseId).filter((row) => ids.has(Number(row.datasourceId)))
}

function refreshCompileScope(service, task, tables) {
  const ids = Array.isArray(task.scopeMaterialIds) ? task.scopeMaterialIds : []
  const live = ids.map((id) => service.materials.get(id)).filter(Boolean)
  const extra = service.listMaterials(task.knowledgeBaseId).filter((row) => (
    !ids.includes(row.id) && (tables ?? []).some((table) => tableMatches(row, table))
  ))
  task.scopeMaterials = [...live, ...extra]
  task.scopeMaterialIds = task.scopeMaterials.map((item) => item.id)
}

function tableMatches(material, name) {
  const table = String(material?.evidence?.table ?? '')
  const ref = String(material?.sourceRef ?? '')
  const tail = String(name ?? '').includes('.') ? String(name).split('.').pop() : String(name ?? '')
  return table === name || table.endsWith(`.${tail}`) || ref.endsWith(`/${name}`) || ref.endsWith(`/${tail}`)
}
