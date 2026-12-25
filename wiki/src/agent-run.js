/**
 * 面板上的一次采集或编译：打开一条记录，拉起一个 agent，收工时关闭同一条。
 * 宿主不先剖析整库，也不把编译拆成同指、写页、检查三次会话。
 */
import { collectTables } from './service.js'
import { resolveBoundDatasourceId } from './isolate-datasources.js'
import { PRESET_COLLECT, PRESET_COMPILE, runPipelineLead } from './pipeline-lead.js'
import { needsCompileBatch } from './invariants.js'
import { assessCollect, closeCollectStatus, closeCompileStatus, finishVerdict, unabsorbedGenerations } from './run-ledger.js'
import { inspectCollect } from './collect-check.js'
import { inspectCompile } from './compile-check.js'
import { collectMaterialChange, compileLedger, materialInputOf, sameMaterialInput, scopePagesFor } from './process.js'
import { agentPrompt, resolvePacks } from './tool-packs.js'
import { uuidv7 } from './uuidv7.js'

const BATCH_SOURCE_TYPES = new Set(['code', 'doc', 'sql', 'conversation'])

/**
 * @param {object} deps
 */
export function runAgentCollect(deps) {
  const { ctx, tasks, service, datasourceId, opts = {} } = deps
  const requested = Number(datasourceId)
  const sourceName = typeof opts.sourceName === 'string' ? opts.sourceName.trim() : ''
  return tasks.start('collect', async (task) => {
    const base = service.resolveBase(opts.knowledgeBaseId)
    assertBaseSession(base, opts.sessionId)
    const datasource = ctx.get('localDatasource')
    if (!datasource) throw new Error('datasource plugin is not active')
    const boundId = await resolveBoundDatasourceId(service, datasource, base.id, requested)
    service.requireBound(base.id, boundId)
    const listed = typeof datasource.list === 'function' ? await datasource.list() : []
    const source = (Array.isArray(listed) ? listed : []).find((item) => item.id === Number(boundId))
    const engine = ['mysql', 'postgresql', 'mongodb'].includes(source?.type) ? source.type : undefined
    const fence = collectTables(base, boundId, opts.tables, source?.scope?.tables)
    if (Array.isArray(fence) && fence.length > 0) {
      await service.bases.setScope(base.id, boundId, fence)
    }
    const packs = resolvePacks({ kind: 'collect', engine })
    const runId = newRunId()
    const startedAt = new Date().toISOString()
    const title = (source?.name || sourceName) ? `采集 ${source.name || sourceName}` : '采集'
    const prior = new Map(collectRunRows(service, base.id, boundId)
      .map((row) => [row.sourceRef, materialInputOf(row)]))
    task.mode = 'agent'
    task.runId = runId
    task.datasourceId = boundId
    task.parentCwd = opts.parentCwd
    task.engine = engine
    task.fence = fence
    task.packs = packs.ids
    task.toolAllow = packs.tools
    task.steps = []
    task.prior = prior
    task.phase = 'agent'
    task.message = '采集'
    await service.recordRun({
      id: runId,
      kind: 'collect',
      knowledgeBaseId: base.id,
      title,
      datasourceId: boundId,
      status: 'running',
      startedAt,
      finishedAt: startedAt,
      packs: packs.ids,
      phases: [],
      scope: { materials: [], pages: [], ...(Array.isArray(fence) ? { fence } : {}) },
      steps: [],
      changes: [],
    })
    try {
      await runPipelineLead(ctx, {
        kind: 'collect',
        presetId: PRESET_COLLECT,
        prompt: agentPrompt('collect', packs, { engine, fence, sourceTypes: ['db'], engines: engine ? [engine] : [] }),
        task,
        knowledgeBaseId: base.id,
        tools: packs.tools,
        label: title,
      })
      const finishedAt = new Date().toISOString()
      const changes = diffCollect(service, base.id, boundId, prior)
      const rows = collectRunRows(service, base.id, boundId)
      const assessment = assessCollect(rows, prior, task.steps ?? [], fence)
      const inspected = inspectCollect(service, task, rows)
      if (assessment.accept && !inspected.ok) {
        assessment.accept = false
        assessment.status = rows.length > 0 ? 'partial' : 'failed'
        assessment.error = inspected.reason
      }
      const closed = closeCollectStatus(assessment, rows.length)
      const storedTables = [...new Set(rows.map((row) => row?.evidence?.table).filter((name) => typeof name === 'string' && name))]
      const live = service.bases.get(base.id)
      if (storedTables.length > 0 && !(Array.isArray(live?.scopes?.[String(boundId)]?.tables) && live.scopes[String(boundId)].tables.length)) {
        await service.bases.setScope(base.id, boundId, storedTables)
      }
      const status = closed.status
      await service.recordRun({
        id: runId,
        kind: 'collect',
        knowledgeBaseId: base.id,
        title,
        datasourceId: boundId,
        status,
        startedAt,
        finishedAt,
        ...(status !== 'done' && closed.error ? { error: closed.error } : {}),
        packs: task.packs,
        phases: [],
        scope: {
          materials: changes.map((change) => ({ id: change.ref, title: change.title })),
          pages: [],
          ...(Array.isArray(fence) ? { fence } : {}),
        },
        steps: task.steps ?? [],
        changes,
        findings: task.lastFindings ?? inspected.findings,
      })
      return {
        ok: status !== 'failed',
        status,
        runId,
        changes,
        ...(status !== 'done' && closed.error ? { reason: closed.error } : {}),
      }
    } catch (err) {
      await closeFailed(service, {
        id: runId,
        kind: 'collect',
        knowledgeBaseId: base.id,
        title,
        datasourceId: boundId,
        startedAt,
        packs: task.packs,
        steps: task.steps ?? [],
        prior,
        scope: { materials: [], pages: [], ...(Array.isArray(fence) ? { fence } : {}) },
        err,
      })
      throw err
    }
  }, {
    datasourceId: Number.isInteger(requested) && requested > 0 ? requested : undefined,
    knowledgeBaseId: opts.knowledgeBaseId,
    sessionId: opts.sessionId,
    parentCwd: opts.parentCwd,
    label: sourceName ? `采集 ${sourceName}` : '采集',
  })
}

/**
 * @param {object} deps
 */
export function runAgentCompile(deps) {
  const { ctx, tasks, service, knowledgeBaseId, opts = {} } = deps
  const sourceName = typeof opts.sourceName === 'string' ? opts.sourceName.trim() : ''
  return tasks.start('compile', async (task) => {
    const base = service.resolveBase(knowledgeBaseId)
    assertBaseSession(base, opts.sessionId)
    const bound = materialsInBase(base, service.listMaterials(base.id))
    const materials = bound.filter((item) => needsCompileBatch(item))
    if (materials.length === 0) return { ok: true, status: 'done', decided: 0, materialIds: [] }
    const pages = compileScopePages(service.pages(base.id), materials, bound)
    const sourceTypes = [...new Set(materials.map((item) => item.sourceType).filter(Boolean))]
    const engines = await enginesOf(ctx, materials)
    const packs = resolvePacks({ kind: 'compile', sourceTypes })
    const runId = newRunId()
    const startedAt = new Date().toISOString()
    const title = sourceName ? `编译 ${sourceName}` : '编译'
    task.mode = 'agent'
    task.runId = runId
    task.parentCwd = opts.parentCwd
    task.packs = packs.ids
    task.toolAllow = packs.tools
    task.steps = []
    task.scopePages = pages
    task.scopeMaterials = materials
    task.scopeMaterialIds = materials.map((item) => item.id)
    task.namedPages = []
    task.phase = 'agent'
    task.message = '编译'
    await service.recordRun({
      id: runId,
      kind: 'compile',
      knowledgeBaseId: base.id,
      title,
      status: 'running',
      startedAt,
      finishedAt: startedAt,
      packs: packs.ids,
      phases: [],
      scope: {
        materials: materials.map((item) => ({
          id: item.id,
          title: item.sourceRef,
          fp: item.artifacts?.extract?.fp,
          hash: item.artifacts?.extract?.hash ?? null,
        })),
        pages,
      },
      steps: [],
      changes: [],
    })
    try {
      await service.projectTechnical({ knowledgeBaseId: base.id })
      const lead = await runPipelineLead(ctx, {
        kind: 'compile',
        presetId: PRESET_COMPILE,
        prompt: agentPrompt('compile', packs, { materials, pages, sourceTypes, engines }),
        task,
        knowledgeBaseId: base.id,
        tools: packs.tools,
        label: title,
      })
      const finishedAt = new Date().toISOString()
      const verdict = finishVerdict('compile', task.steps ?? [], {
        pages: task.scopePages ?? [],
        materials: task.scopeMaterials ?? materials,
      })
      const inspected = inspectCompile(service, task, base.id)
      if (verdict.ok && !inspected.ok) {
        verdict.ok = false
        verdict.reason = inspected.reason
      }
      const ledger = ledgerFromSteps(task.steps ?? [], materials, task.scopePages ?? pages)
      if (!verdict.ok) {
        const closed = closeCompileStatus(verdict, task.steps ?? [])
        await service.recordRun({
          id: runId,
          kind: 'compile',
          knowledgeBaseId: base.id,
          title,
          status: closed.status,
          startedAt,
          finishedAt,
          error: closed.error,
          packs: task.packs,
          phases: [],
          scope: {
            materials: materials.map((item) => ({ id: item.id, title: item.sourceRef })),
            pages: task.scopePages ?? pages,
          },
          steps: task.steps ?? [],
          changes: [],
          findings: task.lastFindings ?? inspected.findings,
        })
        return { ok: closed.status !== 'failed', status: closed.status, runId, reason: closed.error }
      }
      const status = verdict.status === 'partial' || ledger.changes.some((change) => change.action === 'open')
        ? 'partial'
        : 'done'
      await service.commitCompileRun({
        id: runId,
        kind: 'compile',
        knowledgeBaseId: base.id,
        title,
        status,
        startedAt,
        finishedAt,
        ...(status === 'partial' && lead?.reason ? { error: String(lead.reason) } : {}),
        packs: task.packs,
        phases: [],
        scope: {
          materials: materials.map((item) => ({ id: item.id, title: item.sourceRef })),
          pages,
        },
        steps: task.steps ?? [],
        changes: ledger.changes,
        findings: task.lastFindings ?? inspected.findings,
      }, ledger.closedIds)
      return { ok: true, status, runId, closedIds: ledger.closedIds }
    } catch (err) {
      await closeFailed(service, {
        id: runId,
        kind: 'compile',
        knowledgeBaseId: base.id,
        title,
        startedAt,
        packs: task.packs,
        steps: task.steps ?? [],
        scope: {
          materials: materials.map((item) => ({ id: item.id, title: item.sourceRef })),
          pages,
        },
        err,
      })
      throw err
    }
  }, {
    knowledgeBaseId,
    sessionId: opts.sessionId,
    parentCwd: opts.parentCwd,
    label: sourceName ? `编译 ${sourceName}` : '编译',
  })
}

function ledgerFromSteps(steps, materials, scopePages) {
  const opened = new Set()
  const passed = new Set()
  const judged = new Set()
  const gaps = new Set()
  const written = []
  const kept = []
  for (const step of steps ?? []) {
    const ids = [...(step.wrote?.materialIds ?? []), ...(step.target?.materialIds ?? [])]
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
    if (step.tool === 'wiki_record_gap' && settled) for (const id of ids) {
      opened.add(id)
      gaps.add(id)
    }
    if (step.tool === 'wiki_apply_decision' && (step.wrote?.action === 'published' || step.wrote?.action === 'draft' || step.wrote?.action === 'archived')) {
      written.push({
        slug: step.wrote.ref,
        action: step.wrote.action,
        title: step.wrote.title,
        evidenceRefs: step.wrote.evidenceRefs ?? [],
      })
      for (const id of step.wrote.evidenceRefs ?? []) opened.add(id)
    }
    if (step.tool === 'wiki_keep_page' && step.target?.ref) {
      kept.push({ slug: step.target.ref, note: step.basis?.quotes?.[0] ?? '' })
    }
  }
  return compileLedger({
    materials,
    scopePages,
    written,
    kept,
    gaps: [...gaps],
    passed: [...passed],
    judged: [...judged],
  })
}

function compileScopePages(pages, materials, bound) {
  const citing = scopePagesFor(pages, materials.map((item) => item.id))
  const seen = new Set(citing.map((page) => page.slug))
  const extra = []
  for (const page of pages ?? []) {
    if (page.status === 'archived' || seen.has(page.slug)) continue
    if (unabsorbedGenerations(page, bound).length === 0) continue
    extra.push({
      slug: page.slug,
      title: page.title || page.slug,
      sources: (page.builtFrom?.materials ?? []).map((item) => item.id).filter(Boolean),
    })
  }
  return [...citing, ...extra]
}

/**
 * 这次采集相对开始时快照新增或更新的原料。失败和取消也用它，已经入库的表留在同一条记录里。
 * @param {object} service
 * @param {string} knowledgeBaseId
 * @param {number} datasourceId
 * @param {Map<string, object>} prior
 */
export function diffCollect(service, knowledgeBaseId, datasourceId, prior) {
  const rows = collectRunRows(service, knowledgeBaseId, datasourceId)
  const changes = []
  for (const row of rows) {
    const before = prior?.get(row.sourceRef) ?? null
    if (before && sameMaterialInput(before, materialInputOf(row))) continue
    changes.push(collectMaterialChange(before, row, false))
  }
  return changes
}

async function closeFailed(service, fields) {
  const finishedAt = new Date().toISOString()
  const cancelled = fields.err?.code === 'cancelled'
  const message = String(fields.err?.message ?? fields.err)
  const changes = fields.prior instanceof Map
    ? diffCollect(service, fields.knowledgeBaseId, fields.datasourceId, fields.prior)
    : []
  const scope = {
    ...(fields.scope ?? { materials: [], pages: [] }),
    ...(fields.prior instanceof Map ? {
      materials: changes.map((change) => ({ id: change.ref, title: change.title })),
    } : {}),
  }
  await service.recordRun({
    id: fields.id,
    kind: fields.kind,
    knowledgeBaseId: fields.knowledgeBaseId,
    title: fields.title,
    ...(fields.datasourceId ? { datasourceId: fields.datasourceId } : {}),
    status: cancelled ? 'cancelled' : 'failed',
    startedAt: fields.startedAt,
    finishedAt,
    ...(cancelled ? {} : { error: message }),
    packs: fields.packs,
    phases: [],
    scope,
    steps: fields.steps ?? [],
    changes,
  })
}

function collectRunRows(service, knowledgeBaseId, datasourceId) {
  return service.listMaterials(knowledgeBaseId).filter((row) => (
    row.datasourceId === datasourceId
    || (row.datasourceId == null && BATCH_SOURCE_TYPES.has(row.sourceType))
  ))
}

function materialsInBase(base, materials) {
  const bound = new Set((base?.datasourceIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))
  return (materials ?? []).filter((item) => {
    const raw = item?.datasourceId
    if (raw == null || raw === '') return BATCH_SOURCE_TYPES.has(item?.sourceType)
    const id = Number(raw)
    if (!Number.isInteger(id) || id <= 0) return false
    return bound.has(id)
  })
}

function assertBaseSession(base, sessionId) {
  const bound = typeof base?.parentSessionId === 'string' ? base.parentSessionId : ''
  if (!bound || !sessionId || sessionId === bound) return
  throw new Error('knowledge base session mismatch')
}

async function enginesOf(ctx, materials) {
  const datasource = ctx.get('localDatasource')
  if (typeof datasource?.list !== 'function') return []
  let listed = []
  try {
    listed = await datasource.list()
  } catch {
    return []
  }
  const byId = new Map((Array.isArray(listed) ? listed : []).map((item) => [Number(item.id), item.type]))
  const engines = []
  for (const material of materials) {
    const id = Number(material.datasourceId)
    if (!Number.isInteger(id) || id <= 0) continue
    const type = byId.get(id)
    if (typeof type === 'string' && type && !engines.includes(type)) engines.push(type)
  }
  return engines
}

function newRunId() {
  return uuidv7()
}
