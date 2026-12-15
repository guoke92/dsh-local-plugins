/**
 * @local/wiki Harness 入口：宿主服务 `wiki`（storage domain `wiki`）与模型工具。
 * 面板采集：宿主先跑 L0（含规则 extract 脚手架），再由 lead 深挖。面板编译由 lead 读抽取并写出 wiki。
 * 采集 lead 只看见 collect_*，编译 lead 只看见 wiki_*。模型写页面的入口仍是 wiki_apply_decision。
 */
import { collectTables, createWikiService } from './service.js'
import { attachDatasourceCopies, datasourceCopyForBase, dropOrphanDatasourceCopies, isolateKnowledgeDatasources, resolveBoundDatasourceId } from './isolate-datasources.js'
import { wikiDomainSpec } from './domain.js'
import { defaultPolicy, extractLinkJsonSchema, extractNodeJsonSchema, isEvidenceAbstain, isVerdictComplete, validateDecision, validateRecallBody } from '@local/contracts'
import { dispatchWiki } from './panel.js'
import { ensureWikiWorkspaceDir } from './workspace-home.js'
import { resolveConfig } from './config.js'
import { createTaskRunner } from './tasks.js'
import { codeMaterial, docMaterial } from './ingest.js'
import {
  PRESET_COLLECT, PRESET_COMPILE, buildCollectPrompt, buildCompilePrompt, leadToolsFor,
  buildDegradedResult, isActivePipelineLead, pipelineBindingFor, pipelineLeadRequestAction, runPipelineLead,
  settleLeadOutcome,
} from './pipeline-lead.js'
import { compileCheckStep, collectBatches, compileRoundPlan, compileWritePlan, runCompileRounds, JUDGEMENT_CALL_LIMIT, EXTRACT_CALL_LIMIT } from './compile-rounds.js'
import { needsCompile, needsDeepExtract } from './invariants.js'

/**
 * 知识库已经绑定父会话时，采集/编译只能由那个会话发起。
 * 这样 lead 不会挂到用户当时正在看的对话上。
 * @param {object} base
 * @param {string} [sessionId]
 */
/**
 * 本批原料绑过的库引擎。读不到数据源列表时返回空，提示词改用数据库的通用侧重。
 * @param {object} ctx
 * @param {object[]} materials
 * @returns {Promise<string[]>}
 */
const BATCH_SOURCE_TYPES = new Set(['code', 'doc', 'sql', 'conversation'])

/**
 * 这一轮编译要处理的原料：数据源副本仍绑定在这个库上的，加上没有数据源 id 的代码、文档、SQL、对话。
 * 来源已解绑的不进入提示词，也不要求这次逐条覆盖。
 * @param {object} base
 * @param {object[]} materials
 */
export function compileBatch(base, materials) {
  const bound = new Set((base?.datasourceIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))
  return materials.filter((item) => {
    const raw = item?.datasourceId
    if (raw == null || raw === '') return BATCH_SOURCE_TYPES.has(item?.sourceType)
    const id = Number(raw)
    if (!Number.isInteger(id) || id <= 0) return false
    return bound.has(id)
  })
}

export async function enginesFor(ctx, materials) {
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

function assertBaseSession(base, sessionId) {
  const bound = typeof base?.parentSessionId === 'string' ? base.parentSessionId : ''
  if (!bound || !sessionId || sessionId === bound) return
  throw new Error('knowledge base session mismatch')
}

function hostStageBlocked(exec) {
  const binding = pipelineBindingFor(exec?.agent)
  if (!binding?.task || binding.task.status === 'cancelled') return null
  return { ok: false, reason: 'host stage already finished for this task' }
}

export const name = 'wiki'
export const inject = ['tools', 'storageDomain']

/**
 * @param {object} ctx Cordis 上下文
 * @param {{autoPublishThreshold?: number, draftThreshold?: number}} [config] 见 `resolveConfig`
 */
export async function apply(ctx, config = {}) {
  const thresholds = resolveConfig(config)
  await ensureWikiWorkspaceDir().catch((err) => {
    ctx.logger?.warn?.(`wiki: workspace directory skipped: ${String(err?.message ?? err)}`)
  })
  // 存储在这里同步就绪：打开或对账失败会让插件加载失败，而不是留下没有存储的工具面。
  const domain = await ctx.storageDomain.open(wikiDomainSpec)
  ctx.effect(() => () => domain.close(), 'wiki.domainClose')
  const service = createWikiService({ domain, thresholds })
  await service.materials.reconcile()
  await service.reconcileOrphans()
  try {
    const datasource = ctx.get('localDatasource')
    if (datasource) {
      await isolateKnowledgeDatasources(service, datasource)
      await dropOrphanDatasourceCopies(service, datasource)
    }
  } catch (err) {
    ctx.logger?.warn?.(`wiki: datasource isolation skipped: ${String(err?.message ?? err)}`)
  }

  if (typeof ctx.on === 'function') {
    ctx.on('agent/request-error', (event, next) => {
      const sessionId = event?.agent?.id ?? event?.agent?.session?.id ?? ''
      const action = pipelineLeadRequestAction(
        String(sessionId),
        event?.failure?.code,
        `${event?.turn ?? 0}:${event?.step ?? 0}`,
      )
      // 工具参数不是合法 JSON 时，同一轮再采样。宿主默认不重试 MALFORMED_RESPONSE。
      if (action === 'retry') return { kind: 'retry' }
      if (action === 'stop') return undefined
      return next()
    }, true)
  }

  // 面板任务由 ctx.jobs 承载。这个 profile 的 tool-jobs 行挂在预设里，
  // 面板所在的无 scope 上下文需要自己挂一个 controller，否则 start() 会被拒绝。
  const jobs = ctx.get('jobs')
  if (jobs?.attachController) ctx.effect(() => jobs.attachController('wiki-panel'), 'wiki.jobsController')
  const tasks = createTaskRunner(ctx, {
    // done 兑现之前写完结论。页面看到任务离开 running 时，卡片和角标已经是这一轮的结果。
    onSettle: (snapshot) => service.commitRun(snapshot),
  })
  const api = {
    outline: async (knowledgeBaseId) => (service).outline(knowledgeBaseId),
    search: async (query, opts) => (service).search(query, opts),
    resolve: async (query, opts) => (service).resolve(query, opts),
    coverage: async (knowledgeBaseId) => (service).coverage(knowledgeBaseId),
    page: async (slug, knowledgeBaseId) => (service).page(slug, knowledgeBaseId),
    expand: async (center, opts) => (service).expand(center, opts),
    decide: async (decision, opts) => (service).decide(decision, opts),
    captureAll: async (inputs) => (service).captureAll(inputs),
    listMaterials: async (knowledgeBaseId) => (service).listMaterials(knowledgeBaseId),
    /**
     * 当前知识库已绑定的数据源，以及每个数据源在这个知识库里的选表范围。
     * 范围先用知识库自己的表，没有时用数据源默认范围；两边都没有时 tables 为 null，表示连接库里的表。
     * 不返回主机、账号和密码。
     * @param {string} [knowledgeBaseId]
     * @returns {Promise<{id: string, name: string, sources: {id: number, name: string, type: string, tables: string[]|null}[]}>}
     */
    async boundSources(knowledgeBaseId) {
      const base = service.resolveBase(knowledgeBaseId)
      const datasource = ctx.get('localDatasource')
      if (!datasource?.get) throw new Error('datasource plugin is not active')
      const sources = []
      for (const id of base.datasourceIds ?? []) {
        const view = await datasource.get(id)
        sources.push({
          id: Number(id),
          name: typeof view?.name === 'string' ? view.name : '',
          type: typeof view?.type === 'string' ? view.type : '',
          tables: collectTables(base, id, null, view?.scope?.tables),
        })
      }
      return { id: base.id, name: base.name, sources }
    },
    removeMaterial: async (id) => (service).removeMaterial(id),
    clearMaterials: async (knowledgeBaseId) => (service).clearMaterials(knowledgeBaseId),
    getMaterial: async (id) => (service).materials.get(id),
    pages: async (knowledgeBaseId) => (service).pages(knowledgeBaseId),
    proposals: async (knowledgeBaseId) => (service).proposals(knowledgeBaseId),
    bases: async () => (service).bases.list(),
    /** 读取全部完成提示（含已读），角标由客户端据此推导。 */
    marks: async () => (service).marks.list(),
    /**
     * 把某个 tab 的完成提示标记为已看。
     * @param {string} knowledgeBaseId
     * @param {'sources'|'materials'|'wiki'} slot
     */
    markSlotSeen: async (knowledgeBaseId, slot) => (service).marks.seen(knowledgeBaseId, slot),
    createBase: async (input) => {
      const base = await service.bases.create({ name: input?.name, description: input?.description })
      const bindings = Array.isArray(input?.bindings) ? input.bindings : []
      if (bindings.length === 0) return base
      const datasource = ctx.get('localDatasource')
      if (!datasource?.clone) {
        await service.bases.remove(base.id)
        throw new Error('datasource plugin is not active')
      }
      try {
        const attached = await attachDatasourceCopies(service, datasource, base.id, bindings)
        return { ...attached.base, copies: attached.copies }
      } catch (err) {
        try {
          await api.removeBase(base.id)
        } catch (cleanup) {
          ctx.logger?.warn?.(`wiki: create rollback failed: ${String(cleanup?.message ?? cleanup)}`)
        }
        throw err
      }
    },
    updateBase: async (id, patch) => (service).bases.update(id, patch),
    removeBase: async (id) => {
      const removed = await service.bases.remove(id)
      const datasource = ctx.get('localDatasource')
      if (datasource?.list && datasource?.remove) {
        for (const row of await datasource.list()) {
          if (row.ownerBaseId !== id) continue
          try {
            await datasource.remove(row.id)
          } catch (err) {
            removed.warnings = [...(removed.warnings ?? []), String(err?.message ?? err)]
          }
        }
      }
      return removed
    },
    bindDatasource: async (id, datasourceId) => {
      const datasource = ctx.get('localDatasource')
      if (!datasource?.clone) return service.bases.bind(id, datasourceId)
      const copy = await datasourceCopyForBase(datasource, id, datasourceId)
      return service.bases.bind(id, copy.id)
    },
    unbindDatasource: async (id, datasourceId) => {
      const datasource = ctx.get('localDatasource')
      const boundId = datasource
        ? await resolveBoundDatasourceId(service, datasource, id, datasourceId)
        : Number(datasourceId)
      const base = await service.bases.unbind(id, boundId)
      if (datasource?.get && datasource?.remove) {
        const row = await datasource.get(boundId)
        if (row?.ownerBaseId === id) {
          try {
            await datasource.remove(boundId)
          } catch (err) {
            ctx.logger?.warn?.(`wiki: datasource copy remove failed: ${String(err?.message ?? err)}`)
          }
        }
      }
      return base
    },
    setScope: async (id, datasourceId, tables) => {
      const datasource = ctx.get('localDatasource')
      const boundId = await resolveBoundDatasourceId(service, datasource, id, datasourceId)
      return service.bases.setScope(id, boundId, tables)
    },
    setDefault: async (id) => (service).bases.setDefault(id),
    setFocus: async (id) => (service).bases.setFocus(id),
    /**
     * 投递代码模块证据为粗加工原料。
     * @param {object} evidence kind=code.module
     * @param {{knowledgeBaseId?: string, sourceRef?: string}} [opts]
     */
    async ingestCode(evidence, opts = {}) {
      const base = service.resolveBase(opts.knowledgeBaseId)
      const material = codeMaterial(evidence, { knowledgeBaseId: base.id, sourceRef: opts.sourceRef })
      return service.captureAll([material])
    },
    /**
     * 投递文档证据为粗加工原料。
     * @param {object} evidence kind=doc.artifact
     * @param {{knowledgeBaseId?: string, sourceRef?: string}} [opts]
     */
    async ingestDoc(evidence, opts = {}) {
      const base = service.resolveBase(opts.knowledgeBaseId)
      const material = docMaterial(evidence, { knowledgeBaseId: base.id, sourceRef: opts.sourceRef })
      return service.captureAll([material])
    },
    promote: async (slug, knowledgeBaseId) => (service).promote(slug, knowledgeBaseId),
    revert: async (slug, version, knowledgeBaseId) => (service).revert(slug, version, knowledgeBaseId),
    resolveProposal: async (id, status) => (service).resolveProposal(id, status),
    /**
     * 确定性技术投影。业务印证由 wiki-compile lead / wiki_corroborate_apply 完成。
     */
    async compile(knowledgeBaseId, hooks = {}) {
      const base = service.resolveBase(knowledgeBaseId)
      return service.compile({
        knowledgeBaseId: base.id,
        signal: hooks.signal,
      })
    },
    resolveBase: async (knowledgeBaseId) => (service).resolveBase(knowledgeBaseId),
    task: (knowledgeBaseId) => tasks.current(knowledgeBaseId),
    tasks: () => tasks.list(),
    cancelTask: (knowledgeBaseId) => tasks.cancel(knowledgeBaseId),
    startCollect(datasourceId, opts = {}) {
      const id = Number(datasourceId)
      return tasks.start('collect', async (task) => {
        const base = service.resolveBase(opts.knowledgeBaseId)
        assertBaseSession(base, opts.sessionId)
        task.phase = 'l0'
        task.message = 'L0 collect'
        const l0 = await api.collectL0(id, {
          ...opts,
          knowledgeBaseId: base.id,
          signal: task.controller.signal,
          gate: () => task.gate(),
          onProgress: (progress) => {
            task.phase = progress.phase
            task.done = Number(progress.done) || 0
            task.total = Number(progress.total) || 0
            task.current = Number(progress.current) || 0
            task.message = progress.message
          },
        })
        if (Number.isInteger(l0.datasourceId)) task.datasourceId = l0.datasourceId
        const materialIds = Array.isArray(l0.ids) ? l0.ids : []
        // 完成判定只看这一批；写盘基线在此取，判据读差值。
        task.materialIds = materialIds
        task.writeMark = service.writeMark()
        task.phase = 'extract'
        task.message = 'rule extract scaffold'
        const scaffold = await service.scaffoldExtract(materialIds)
        const traceWindow = { startedAt: new Date().toISOString() }
        const sourceTypes = ['db']
        const engines = l0.engine ? [l0.engine] : []
        const rowsNow = service.listMaterials(base.id).filter((item) => materialIds.includes(item.id))
        const pendingIds = rowsNow.filter((item) => needsDeepExtract(item)).map((item) => item.id)
        const skippedIds = materialIds.filter((id) => !pendingIds.includes(id))
        const batches = collectBatches(pendingIds)
        const stopped = []
        let lead = { status: 'done', addressed: [], gaps: [] }
        try {
          task.total = batches.length
          if (batches.length === 0) {
            const settlement = await service.settleTask({ ...task, knowledgeBaseId: base.id, materials: rowsNow })
            const settled = {
              ...settleLeadOutcome('collect', { status: 'done' }, { ...l0, scaffold, skipped: skippedIds.length }, settlement.ok),
              settlement: { ok: settlement.ok, reasons: settlement.reasons },
              incremental: { pending: 0, skipped: skippedIds.length },
            }
            await service.recordCollectTrace(materialIds, settled, { ...traceWindow, finishedAt: new Date().toISOString() })
            return settled
          }
          for (let index = 0; index < batches.length; index++) {
            const batch = batches[index]
            task.leadPhase = 'extract'
            task.roundMaterialIds = batch.materialIds
            task.phase = 'extract'
            task.done = index
            task.message = `${batch.title}（${index + 1}/${batches.length}）`
            try {
              lead = await runPipelineLead(ctx, {
                kind: 'collect',
                presetId: PRESET_COLLECT,
                knowledgeBaseId: base.id,
                task,
                tools: leadToolsFor('collect', sourceTypes),
                prompt: buildCollectPrompt({
                  knowledgeBaseId: base.id,
                  datasourceId: id,
                  materialIds: batch.materialIds,
                  sourceTypes,
                  engines,
                }),
              })
            } catch (err) {
              if (err?.code === 'cancelled') throw err
              stopped.push(`${batch.title}: ${String(err?.message ?? err)}`)
            }
          }
          task.roundMaterialIds = null
          task.leadPhase = null
          task.done = batches.length
          const rows = service.listMaterials(base.id).filter((item) => materialIds.includes(item.id))
          const settlement = await service.settleTask({ ...task, knowledgeBaseId: base.id, materials: rows })
          const settled = stopped.length > 0
            ? buildDegradedResult('collect', { ...l0, scaffold, skipped: skippedIds.length }, stopped.join('；'))
            : {
              ...settleLeadOutcome('collect', { status: 'done', sessionId: lead.sessionId }, { ...l0, scaffold, skipped: skippedIds.length }, settlement.ok),
              settlement: { ok: settlement.ok, reasons: settlement.reasons },
            }
          settled.incremental = { pending: pendingIds.length, skipped: skippedIds.length }
          if (stopped.length > 0) task.message = stopped.join('；')
          await service.recordCollectTrace(materialIds, settled, { ...traceWindow, finishedAt: new Date().toISOString() })
          return settled
        } catch (err) {
          if (err?.code === 'cancelled') throw err
          const reason = String(err?.message ?? err)
          ctx.logger?.warn?.(`wiki-collect lead unavailable: ${reason}; keeping L0 + scaffold`)
          task.message = reason
          const settled = buildDegradedResult('collect', { ...l0, scaffold }, reason)
          await service.recordCollectTrace(materialIds, settled, { ...traceWindow, finishedAt: new Date().toISOString() })
          return settled
        }
      }, {
        datasourceId: Number.isInteger(id) && id > 0 ? id : undefined,
        knowledgeBaseId: opts.knowledgeBaseId,
        // job 归属：只对发起会话可见，会话销毁时随之取消。
        sessionId: opts.sessionId,
        // 子代理沿用父会话的工作目录，否则会落到 _no-cwd、历史读不回来。
        parentCwd: opts.parentCwd,
      })
    },
    startCompile(knowledgeBaseId, opts = {}) {
      return tasks.start('compile', async (task) => {
        const base = service.resolveBase(knowledgeBaseId)
        assertBaseSession(base, opts.sessionId)
        task.writeMark = service.writeMark()
        task.phase = 'compile'
        task.message = 'semantic compile'
        const boundMaterials = compileBatch(base, service.listMaterials(base.id))
        const materials = boundMaterials.filter((item) => needsCompile(item))
        const skippedCompile = boundMaterials.length - materials.length
        task.materialIds = materials.map((item) => item.id)
        if (materials.length === 0) {
          return {
            ok: true,
            status: 'done',
            materialIds: [],
            pageCount: 0,
            incremental: { pending: 0, skipped: skippedCompile },
          }
        }
        const sourceTypes = [...new Set(materials.map((item) => item.sourceType).filter((kind) => typeof kind === 'string' && kind))]
        const engines = await enginesFor(ctx, materials)
        const traceWindow = { startedAt: new Date().toISOString() }
        const pagesEditedSince = (startedAt) => service.pages(base.id).filter((page) => {
          const at = page.published?.editedAt || page.draft?.editedAt || ''
          return at >= startedAt
        }).map((page) => page.slug)
        const stampWritten = async (startedAt, lead) => {
          const slugs = pagesEditedSince(startedAt)
          if (slugs.length === 0) return
          await service.noteCompileLead(
            base.id,
            { outcomes: slugs.map((slug) => ({ pages: [slug] })) },
            lead,
            { startedAt, finishedAt: new Date().toISOString() },
          )
        }
        // 同指、写页、缺口记录分成三次窄 lead。某一轮停下不把失败盖到已经写好的页面上。
        const plan = compileRoundPlan(materials)
        let cursor = 0
        task.total = plan.length
        const runStep = async (step) => {
          task.leadPhase = step.phase
          task.roundMaterialIds = Array.isArray(step.batch?.materialIds) ? step.batch.materialIds : null
          task.writeDecisionCount = step.phase === 'write' ? (step.decisions?.length ?? 0) : 0
          task.phase = step.phase
          task.done = cursor
          task.message = `${step.title}（${cursor + 1}/${task.total}）`
          let lead = { status: 'done' }
          try {
            lead = await runPipelineLead(ctx, {
              kind: 'compile',
              presetId: PRESET_COMPILE,
              knowledgeBaseId: base.id,
              task,
              tools: leadToolsFor('compile', sourceTypes, step.phase),
              prompt: buildCompilePrompt({
                knowledgeBaseId: base.id,
                sourceTypes,
                engines,
                phase: step.phase,
                batch: step.batch,
                decisions: step.decisions,
              }),
            })
            return lead
          } finally {
            cursor += 1
            task.done = cursor
            await stampWritten(step.startedAt, lead)
          }
        }
        const identityRounds = await runCompileRounds(plan, runStep)
        const writePlan = []
        for (const round of identityRounds) {
          if (!round.finished) continue
          const decisions = (round.lead?.decisions ?? []).filter((row) => (
            row?.action === 'upsert_canonical' || row?.action === 'merge_identity'
          ))
          if (decisions.length === 0) continue
          writePlan.push(...compileWritePlan(round.batch, decisions))
        }
        task.total = plan.length + writePlan.length
        const writeRounds = await runCompileRounds(writePlan, runStep)
        const changed = pagesEditedSince(traceWindow.startedAt)
        const checkPlan = changed.length === 0 ? [] : [compileCheckStep()]
        task.total = plan.length + writePlan.length + checkPlan.length
        const checkRounds = await runCompileRounds(checkPlan, runStep)
        const allRounds = [...identityRounds, ...writeRounds, ...checkRounds]
        task.done = allRounds.length
        task.leadPhase = 'compile'
        task.phase = 'compile'
        task.roundMaterialIds = null
        const addressed = []
        const gaps = []
        let notedGap = false
        const stopped = []
        for (const round of allRounds) {
          const lead = round.lead
          if (lead) {
            addressed.push(...(lead.addressed ?? []))
            gaps.push(...(lead.gaps ?? []))
            if (lead.notedGap) notedGap = true
          }
          // 弃权记在原料或缺口上。轮次收了尾就算结束。只有没能收尾才记成流程中断。
          if (!round.finished) stopped.push(`${round.title}: ${round.reason}`)
        }
        const settlement = await service.settleTask({
          ...task,
          knowledgeBaseId: base.id,
          addressed,
          gaps,
          notedGap,
        })
        const combined = {
          status: 'done',
          addressed,
          gaps,
          notedGap,
        }
        const retry = new Set()
        for (const round of writeRounds) {
          if (round.finished) continue
          for (const id of round.batch?.materialIds ?? []) retry.add(id)
        }
        const stampAddressed = [...new Set(addressed)].filter((id) => !retry.has(id))
        const addressedSet = new Set(stampAddressed)
        const stampGaps = [...new Set(gaps)].filter((id) => !retry.has(id) && !addressedSet.has(id))
        const stamped = [
          ...(await service.noteCompileAudit(stampAddressed, 'addressed')),
          ...(await service.noteCompileAudit(stampGaps, 'gap')),
        ]
        const settled = stopped.length > 0
          ? buildDegradedResult('compile', { materialIds: task.materialIds, addressed, gaps }, stopped.join('；'))
          : settleLeadOutcome('compile', combined, { materialIds: task.materialIds }, settlement.ok)
        if (stopped.length > 0) {
          ctx.logger?.warn?.(`wiki-compile round stopped: ${stopped.join('；')}`)
          task.message = stopped.join('；')
        }
        return {
          ...settled,
          settlement: { ok: settlement.ok && stopped.length === 0, reasons: settlement.reasons },
          pageCount: pagesEditedSince(traceWindow.startedAt).length,
          incremental: { pending: materials.length, skipped: skippedCompile, stamped: stamped.length },
        }
      }, { knowledgeBaseId, sessionId: opts.sessionId, parentCwd: opts.parentCwd })
    },
    /**
     * L0 确定性采集（无深挖）。供 lead 工具与无 agents 降级路径使用。
     * @param {number} datasourceId
     * @param {{tables?: string[]|null, profileSampleRows?: number, knowledgeBaseId?: string}} opts
     */
    async collectL0(datasourceId, opts = {}) {
      const datasource = ctx.get('localDatasource')
      if (!datasource) throw new Error('datasource plugin is not active')
      const base = service.resolveBase(opts.knowledgeBaseId)
      const boundId = await resolveBoundDatasourceId(service, datasource, base.id, datasourceId)
      service.requireBound(base.id, boundId)
      const policy = { ...defaultPolicy().wiki }
      if (opts.profileSampleRows) policy.profileSampleRows = opts.profileSampleRows
      const listed = await datasource.list()
      const source = listed.find((item) => item.id === Number(boundId))
      const tables = collectTables(base, boundId, opts.tables, source?.scope?.tables)
      const produced = await datasource.collect(boundId, {
        tables,
        policy,
        signal: opts.signal,
        gate: opts.gate,
        onProgress: opts.onProgress,
      })
      const stored = await api.captureAll(produced.materials.map((item) => ({ ...item, knowledgeBaseId: base.id })))
      return {
        datasourceId: boundId,
        captured: stored.captured,
        reused: stored.reused,
        ids: stored.ids,
        engine: ['postgresql', 'mysql', 'mongodb'].includes(source?.type) ? source.type : undefined,
        dicts: {
          keep: produced.dicts.keep.length,
          hold: produced.dicts.hold.length,
          drop: produced.dicts.drop.length,
        },
      }
    },
  }
  ctx.effect(() => ctx.provide('localWiki', api), 'wiki.provide')

  /**
   * 模型直接调用的 L0 就是整次采集，结论由调用方提交。
   * 面板任务里的 L0 只是一个阶段，不能在这里写「采集成功」。
   */
  const finishToolCollect = async (base, datasourceId, run) => {
    try {
      const result = await run()
      await service.commitRun({
        kind: 'collect',
        status: 'done',
        phase: 'done',
        knowledgeBaseId: base.id,
        datasourceId: Number(result?.datasourceId) || datasourceId,
        result,
      })
      return result
    } catch (err) {
      const cancelledRun = err?.code === 'cancelled'
      try {
        await service.commitRun({
          kind: 'collect',
          status: cancelledRun ? 'cancelled' : 'failed',
          phase: cancelledRun ? 'cancelled' : 'failed',
          knowledgeBaseId: base.id,
          datasourceId,
          error: String(err?.message ?? err),
        })
      } catch (commitErr) {
        ctx.logger?.warn?.(`wiki: collect conclusion was not saved: ${String(commitErr?.message ?? commitErr)}`)
      }
      throw err
    }
  }

  const baseIdHelp = '知识库 id。有采集或编译任务时必须与该任务一致；没有任务时必填'
  /**
   * 库 id 只从任务绑定或显式参数来。有绑定时参数指向别的库就拒绝；没有绑定又没参数也拒绝。
   * @param {object} svc
   * @param {string} [explicit]
   * @param {object} [exec]
   */
  const boundBaseId = (svc, explicit, exec) => {
    const binding = pipelineBindingFor(exec?.agent)
    const bound = typeof binding?.task?.knowledgeBaseId === 'string' ? binding.task.knowledgeBaseId.trim() : ''
    const given = typeof explicit === 'string' ? explicit.trim() : ''
    if (bound) {
      if (given && given !== bound) throw new Error(`knowledge base mismatch: task is ${bound}`)
      return svc.resolveBase(bound).id
    }
    if (!given) throw new Error('knowledgeBaseId is required')
    return svc.resolveBase(given).id
  }
  /**
   * 注册一个 wiki 工具。`def` 除 schema 外还可声明三项执行期能力：
   * - `timeoutMs`：协作式超时预算，由 tool-call-timeout 策略执行；声明即表示 execute 转发了 exec.signal。
   * - `concurrencySafe`：与同批兄弟调用并行时的分类器。只读工具为 true；写工具保持缺省（独占）。
   */
  const tool = (def) => ctx.tools.register({
    name: def.name,
    description: def.description,
    parameters: {
      type: 'object',
      properties: def.properties ?? {},
      ...(def.required?.length ? { required: def.required } : {}),
      additionalProperties: false,
    },
    ...(Number.isFinite(def.timeoutMs) ? { timeoutMs: def.timeoutMs } : {}),
    ...(def.concurrencySafe ? { isConcurrencySafe: () => true } : {}),
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    execute: async (args, exec) => {
      try {
        return JSON.stringify(await def.run(service, args ?? {}, exec), null, 2)
      } catch (err) {
        // 拒绝要能被模型读懂：带出每条不合规的具体原因，而不是只有一句话。
        return JSON.stringify({
          error: String(err?.message ?? err),
          ...(Array.isArray(err?.rejected) ? { rejected: err.rejected } : {}),
        })
      }
    },
  })

  /**
   * 进度和收尾按任务种类分开注册。采集任务只接受 collect_*，编译任务只接受 wiki_pipeline_*。
   * @param {'collect'|'compile'} kind
   */
  const pipelineOf = (exec, kind) => {
    const binding = pipelineBindingFor(exec?.agent)
    if (!binding?.task) return { error: { ok: false, reason: 'no active pipeline task' } }
    if (binding.task.kind !== kind) return { error: { ok: false, reason: `not a ${kind} task` } }
    return { binding }
  }
  const PHASE_LABEL = { identity: '同指', write: '写页', check: '缺口记录', extract: '采集' }
  const refusePhase = (exec, allowed) => {
    const phase = pipelineBindingFor(exec?.agent)?.task?.leadPhase
    if (!phase || allowed.includes(phase)) return null
    return { ok: false, reason: `这一轮是${PHASE_LABEL[phase] ?? phase}，不能调用这个工具` }
  }
  const reportTool = (name, kind, description) => tool({
    name,
    description,
    properties: {
      phase: { type: 'string', description: '当前进度，如 extract、identity、write、check' },
      done: { type: 'number' },
      total: { type: 'number' },
      current: { type: 'number' },
      message: { type: 'string' },
      materialId: { type: 'string' },
    },
    required: ['phase'],
    run: async (_svc, args, exec) => {
      const { binding, error } = pipelineOf(exec, kind)
      if (error) return error
      const phase = String(args.phase ?? '')
      if (phase === 'done' || phase === 'done_partial' || phase === 'failed' || phase === 'cancelled') {
        return { ok: false, reason: '进度工具不写收工状态' }
      }
      const task = binding.task
      task.phase = phase
      if (args.done != null) task.done = Number(args.done) || 0
      if (args.total != null) task.total = Number(args.total) || 0
      if (args.current != null) task.current = Number(args.current) || 0
      if (args.message != null) task.message = String(args.message)
      if (args.materialId) task.materialId = String(args.materialId)
      await task.gate?.()
      return { ok: true, task: tasks.current(task.knowledgeBaseId) }
    },
  })
  const finishTool = (name, kind, description) => tool({
    name,
    description,
    properties: {
      status: { type: 'string', description: '忽略。收工由宿主按本轮判据决定' },
      reason: { type: 'string', description: '忽略。过程没跑完时由宿主记录' },
      note: { type: 'string', description: '可选备注，不改变收工状态' },
      result: { type: 'object', description: '可选摘要。其中的 status、ok、reason、degraded 会被忽略' },
    },
    run: async (svc, args, exec) => {
      const { binding, error } = pipelineOf(exec, kind)
      if (error) return error
      if (!isActivePipelineLead(exec?.agent)) return { ok: false, reason: 'not the pipeline lead' }
      if (binding.task.leadPhase === 'write') {
        const needed = Number(binding.task.writeDecisionCount) || 0
        if (needed > 0 && binding.writtenSlugs.size === 0) {
          return { ok: false, status: 'rejected', reason: '这一轮有要落页的同指结果，还没有写入页面' }
        }
      }
      if (typeof svc.settleTask === 'function' && binding.task.leadPhase !== 'write' && binding.task.leadPhase !== 'check') {
        const roundIds = Array.isArray(binding.task.roundMaterialIds) ? binding.task.roundMaterialIds : null
        const settlement = await svc.settleTask({
          ...binding.task,
          materialIds: roundIds && roundIds.length > 0 ? roundIds : binding.task.materialIds,
          addressed: [...(binding.addressed ?? [])],
          gaps: [...(binding.gaps ?? [])],
          notedGap: binding.notedGap,
        })
        if (!settlement.ok) {
          return { ok: false, status: 'rejected', reasons: settlement.reasons, detail: settlement.detail }
        }
      }
      const extra = args.result && typeof args.result === 'object' ? { ...args.result } : {}
      delete extra.status
      delete extra.ok
      delete extra.reason
      delete extra.degraded
      const payload = {
        ...extra,
        ok: true,
        status: 'done',
        note: typeof args.note === 'string' ? args.note : '',
      }
      binding.finish(payload)
      return payload
    },
  })
  reportTool('collect_report', 'collect', '向面板任务条报告采集 lead 进度（phase、done、total、message）。')
  finishTool('collect_finish', 'collect', '表示这一轮候选已经提交完。收工与否由宿主按每条原料的结论判定。')
  reportTool('wiki_pipeline_report', 'compile', '向面板任务条报告编译 lead 进度（phase、done、total、message）。')
  finishTool('wiki_pipeline_finish', 'compile', '表示这一轮已经做完。收工与否由宿主按本轮判据决定。')
  tool({
    name: 'collect_l0',
    description: '确定性 L0 采集：结构/画像断言入库。模型不得改写返回的断言；深挖用 collect_extract_*。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      datasourceId: { type: 'number' },
      tables: { type: 'array', items: { type: 'string' } },
      profileSampleRows: { type: 'number' },
    },
    required: ['datasourceId'],
    run: async (_svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      const base = service.resolveBase(boundBaseId(service, args.knowledgeBaseId, exec))
      return finishToolCollect(base, Number(args.datasourceId), () => api.collectL0(args.datasourceId, {
        knowledgeBaseId: base.id,
        tables: args.tables ?? null,
        profileSampleRows: args.profileSampleRows,
        signal: pipelineBindingFor(exec?.agent)?.task?.controller?.signal,
      }))
    },
  })
  const listExtracts = async (svc, args, exec) => {
    const knowledgeBaseId = boundBaseId(svc, args.knowledgeBaseId, exec)
    const fromArgs = Array.isArray(args.materialIds) ? args.materialIds.filter((id) => typeof id === 'string' && id) : []
    const task = pipelineBindingFor(exec?.agent)?.task
    const roundIds = Array.isArray(task?.roundMaterialIds) ? task.roundMaterialIds : []
    const fromTask = Array.isArray(task?.materialIds) ? task.materialIds : null
    const batch = fromArgs.length > 0 ? fromArgs : (roundIds.length > 0 ? roundIds : fromTask)
    const offset = Math.max(0, Number(args.offset) || 0)
    const limit = Math.min(20, Math.max(1, Number(args.limit) || 20))
    return svc.materials.list()
      .filter((item) => item.knowledgeBaseId === knowledgeBaseId)
      .filter((item) => !batch || batch.includes(item.id))
      .filter((item) => !args.status || item.status === args.status)
      .map((item) => {
        const nodes = item.extractBundle?.nodes ?? []
        return {
          id: item.id,
          sourceRef: item.sourceRef,
          sourceType: item.sourceType,
          status: item.status,
          finished: isVerdictComplete(item.extractBundle?.completeness) || isEvidenceAbstain(item.extractBundle?.completeness),
          nodes: nodes.slice(offset, offset + limit).map((node) => ({
            id: node.id,
            kind: node.kind,
            title: node.title,
            anchors: (node.evidenceAnchors ?? []).slice(0, 3).map((anchor) => ({
              locator: anchor.locator ?? null,
              quote: anchor.quote ?? null,
            })),
          })),
          nodeCount: nodes.length,
          offset,
          limit,
          completeness: item.extractBundle?.completeness ?? null,
        }
      })
  }
  const extractListTool = (name, description) => tool({
    name,
    concurrencySafe: true,
    description,
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      materialIds: { type: 'array', items: { type: 'string' }, description: '只看这些原料。省略时，活动任务用这一轮的 id' },
      offset: { type: 'number', description: '节点起始位置，默认 0' },
      limit: { type: 'number', description: '返回的节点数，默认 20，最多 20' },
      status: { type: 'string', description: '可选过滤 captured|decided|failed' },
    },
    run: listExtracts,
  })
  extractListTool('collect_materials', '列出本批原料及抽取摘要。活动采集任务省略 materialIds 时只返回这一批。')
  extractListTool('wiki_extracts', '列出这一轮原料的候选，含锚点原文。省略 materialIds 时只返回这一轮。节点多时用 offset 续看。')
  tool({
    name: 'collect_evidence',
    concurrencySafe: true,
    description: '读取一条原料的正文和全部断言。库表、源码、文档同一形状。正文过长时 contentTruncated 为 true，用 collect_read 续读。',
    properties: { materialId: { type: 'string' } },
    required: ['materialId'],
    run: (svc, args) => svc.evidenceBrief(args.materialId),
  })
  tool({
    name: 'collect_read',
    concurrencySafe: true,
    description: '按偏移续读原料正文。返回的 text 是正文的连续切片，quote 必须从这里或 collect_evidence 的 content 里原样抄出。',
    properties: {
      materialId: { type: 'string' },
      offset: { type: 'number', description: '起始字符偏移，从 0 开始' },
      limit: { type: 'number', description: '最多读取的字符数' },
    },
    required: ['materialId'],
    run: (svc, args) => svc.readContent(args.materialId, args.offset, args.limit),
  })
  tool({
    name: 'collect_correct',
    description: '否决与原文冲突的断言。断言留在原料上，立场改为 rejected，之后的投影会跳过它。reason、locator、quote 必填，quote 必须出现在原料正文里。',
    properties: {
      materialId: { type: 'string' },
      corrections: {
        type: 'array',
        items: { type: 'object' },
        description: '每项 {key, reason, locator, quote, sourceType?}。key 是断言 key',
      },
    },
    required: ['materialId', 'corrections'],
    run: (svc, args) => {
      const corrections = Array.isArray(args.corrections) ? args.corrections : []
      if (corrections.length === 0) throw new Error('corrections is required')
      const material = svc.materials.get(args.materialId)
      const content = String(material?.content ?? '')
      for (const item of corrections) {
        if (!item?.key || !item?.reason || !item?.locator || !item?.quote) {
          throw new Error('each correction needs key, reason, locator, and quote')
        }
        if (!content.includes(item.quote)) throw new Error(`quote is not in material content: ${item.locator}`)
      }
      return svc.correctAssertions(args.materialId, corrections)
    },
  })
  tool({
    name: 'collect_extract_commit',
    description: '提交这条原料的预编译增量，并在 completeness 里收工。每条锚点要带 locator 和 quote，quote 必须出现在原料正文里。证据充分时 complete 为 true；不够时 complete 为 false，abstainReasons 为 ["insufficient_evidence"]。可附 triage、roundIndex。',
    properties: {
      materialId: { type: 'string' },
      nodes: extractNodeJsonSchema(),
      links: extractLinkJsonSchema(),
      triage: { type: 'object' },
      completeness: { type: 'object' },
      roundIndex: { type: 'number' },
    },
    required: ['materialId'],
    run: (svc, args) => {
      const count = (Array.isArray(args.nodes) ? args.nodes.length : 0) + (Array.isArray(args.links) ? args.links.length : 0)
      if (count > EXTRACT_CALL_LIMIT) {
        return { ok: false, reason: `一次最多 ${EXTRACT_CALL_LIMIT} 个节点或关系，请拆开再提交` }
      }
      const missing = [...(args.nodes ?? []), ...(args.links ?? [])].filter((item) => {
        const anchors = Array.isArray(item?.evidenceAnchors) ? item.evidenceAnchors : []
        return !anchors.some((anchor) => typeof anchor?.locator === 'string' && anchor.locator.trim() && typeof anchor?.quote === 'string' && anchor.quote.trim())
      })
      if ((args.nodes?.length || args.links?.length) && missing.length > 0) {
        throw new Error('each node and link needs an evidence anchor with locator and quote')
      }
      const material = svc.materials.get(args.materialId)
      const content = String(material?.content ?? '')
      for (const item of [...(args.nodes ?? []), ...(args.links ?? [])]) {
        for (const anchor of item?.evidenceAnchors ?? []) {
          if (typeof anchor?.quote === 'string' && anchor.quote && !content.includes(anchor.quote)) {
            throw new Error(`quote is not in material content: ${anchor.locator || item.id || ''}`)
          }
        }
      }
      return svc.commitExtract(args.materialId, {
      nodes: args.nodes,
      links: args.links,
      triage: args.triage,
      completeness: args.completeness,
      roundIndex: args.roundIndex,
    })
    },
  })
  tool({
    name: 'collect_organize',
    description: '可选的目录备忘：模块、术语、正文里确实出现的流程。采集 lead 不加载这个工具。跨原料的同指留到编译。每条主张带 materialIds 和 anchors。再调用会换掉碰到本批原料的旧主张。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      claims: {
        type: 'array',
        items: { type: 'object' },
        description: '每项 {id, kind: module|term|process, title, materialIds, anchors: [{materialId, locator, quote, sourceType?}]}',
      },
    },
    required: ['claims'],
    run: (svc, args, exec) => {
      const baseId = boundBaseId(svc, args.knowledgeBaseId, exec)
      const fromTask = pipelineBindingFor(exec?.agent)?.task?.materialIds
      const batch = Array.isArray(fromTask) ? fromTask : []
      return svc.organize(baseId, args.claims ?? [], batch)
    },
  })
  tool({
    name: 'wiki_project_technical',
    description: '把 captured/failed 原料投影到检索索引（确定性，不写 wiki 页面，不跑模型印证）。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      materialId: { type: 'string', description: '可选，只投影一条' },
    },
    run: async (svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      return svc.projectTechnical({
        knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
        materialId: args.materialId,
        signal: pipelineBindingFor(exec?.agent)?.task?.controller?.signal,
      })
    },
  })
  tool({
    name: 'wiki_corroborate_apply',
    description: `同指判决，一次最多 ${JUDGEMENT_CALL_LIMIT} 条，不带页面正文。merge_identity 只合并同一个业务对象；相关用 judge_association，不要并页。upsert_canonical 写入新对象，ground 把业务概念落到技术对象，flag_coverage 记下冲突的 materialIds，reject 拒绝一条主张。锚点必须带 materialId、locator 和 quote。`,
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      judgements: { type: 'array', items: { type: 'object' } },
    },
    required: ['judgements'],
    run: async (svc, args, exec) => {
      const refused = refusePhase(exec, ['identity'])
      if (refused) return refused
      const judgements = Array.isArray(args.judgements) ? args.judgements : []
      if (judgements.length === 0) return { ok: false, reason: 'judgements is required' }
      if (judgements.length > JUDGEMENT_CALL_LIMIT) {
        return { ok: false, reason: `一次最多 ${JUDGEMENT_CALL_LIMIT} 条判决，请拆开再提交` }
      }
      const result = await svc.applyJudgements(boundBaseId(svc, args.knowledgeBaseId, exec), judgements)
      const binding = pipelineBindingFor(exec?.agent)
      binding?.noteJudgement?.(result.addressed?.length ?? 0)
      binding?.noteAddressed?.(result.addressed)
      binding?.noteDecisions?.(result.digest)
      if (result.gaps?.length) binding?.noteGap?.(result.gaps)
      return result
    },
  })
  tool({
    name: 'wiki_record_gap',
    description: '证据不够时记下内容缺口。这不是某一页的失败。materialIds 点名这些原料。检查轮用它记断链，不要为此再写一页。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      detail: { type: 'string' },
      materialIds: { type: 'array', items: { type: 'string' } },
    },
    required: ['detail'],
    run: (svc, args, exec) => {
      const ids = Array.isArray(args.materialIds) ? args.materialIds.filter((id) => typeof id === 'string' && id) : []
      pipelineBindingFor(exec?.agent)?.noteGap?.(ids)
      return svc.recordGap(boundBaseId(svc, args.knowledgeBaseId, exec), args.detail, ids)
    },
  })
  tool({
    name: 'wiki_organization',
    concurrencySafe: true,
    description: '读取采集时可选留下的目录备忘。编译 lead 不加载这个工具，也不按它填页。',
    properties: { knowledgeBaseId: { type: 'string', description: baseIdHelp } },
    run: (svc, args, exec) => {
      const base = svc.resolveBase(boundBaseId(svc, args.knowledgeBaseId, exec))
      return base.organization?.claims ?? []
    },
  })
  tool({
    name: 'wiki_outline',
    concurrencySafe: true,
    description: '读取当前知识库的 wiki 大纲：每页一行，含 slug、标题、类型、状态与版本。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    run: (svc, args, exec) => svc.outline(boundBaseId(svc, args.knowledgeBaseId, exec)),
  })
  tool({
    name: 'wiki_search',
    concurrencySafe: true,
    description: '在当前知识库中检索页面（标题与正文关键词）。草稿默认参与检索，结果中以 status 标明。',
    properties: {
      query: { type: 'string', description: '检索词，空白分隔' },
      limit: { type: 'number', description: '最多返回条数，默认 8' },
      includeDrafts: { type: 'boolean', description: '是否包含草稿，默认 true' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['query'],
    run: (svc, args, exec) => svc.search(args.query, {
      limit: args.limit ?? 8,
      includeDrafts: args.includeDrafts ?? true,
      knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
    }),
  })
  tool({
    name: 'wiki_resolve',
    concurrencySafe: true,
    description: '按知识对象检索：字段、业务说法、码值、关联、流程、口径、问法与领域。返回命中与邻接子图，供问数组约束。优先于整页 wiki_search。',
    properties: {
      query: { type: 'string', description: '检索词，空白分隔' },
      limit: { type: 'number', description: '最多返回条数，默认 8' },
      includeDrafts: { type: 'boolean', description: '是否包含草稿/提议口径，默认 true' },
      facets: {
        type: 'array',
        items: { type: 'string' },
        description: '限定分面：tech_name、biz_label、value、assoc、process、policy、case、domain',
      },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['query'],
    run: (svc, args, exec) => svc.resolve(args.query, {
      limit: args.limit ?? 8,
      includeDrafts: args.includeDrafts ?? true,
      facets: args.facets,
      knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
    }),
  })
  tool({
    name: 'wiki_coverage',
    concurrencySafe: true,
    description: '读取覆盖清单。compile_gap 是内容缺口，compile_flag 只是说明。检查轮只读它，不据此改写页面。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    run: (svc, args, exec) => svc.coverage(boundBaseId(svc, args.knowledgeBaseId, exec)),
  })
  tool({
    name: 'wiki_read_page',
    concurrencySafe: true,
    description: '读取一个 wiki 页面：已发布正文与（若存在）草稿，附出链与版本。',
    properties: {
      slug: { type: 'string', description: '页面 slug，如 entity/ca_fee_order' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['slug'],
    run: (svc, args, exec) => {
      const p = svc.page(args.slug, boundBaseId(svc, args.knowledgeBaseId, exec))
      if (!p) throw new Error(`page ${args.slug} not found`)
      return { slug: p.slug, title: p.title, pageType: p.pageType, status: p.status, version: p.version, links: p.links, published: p.published, draft: p.draft }
    },
  })
  tool({
    name: 'wiki_apply_decision',
    description: '提交一条 wiki 决策（new / update / delete），一次只写一页。已有同指页面用 update。相关但不相同不要再开一页。只在写页轮加载。置信度高则发布，中等进草稿，低则只记日志；delete 只生成删除提议。new 必须给 body 与 pageType；update 只能给 body 或 patch 其一。',
    properties: {
      decision: { type: 'object', description: '决策：{schemaVersion:1, action, slug, pageType?, confidence(0-1), rationale(<=200字), evidenceRefs(原料 id 数组), body?(string|null), patch?({upsert?, remove?})}' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['decision'],
    run: async (svc, args, exec) => {
      const refused = refusePhase(exec, ['write'])
      if (refused) return refused
      const checked = validateDecision(args.decision)
      if (!checked.ok) throw new Error(`decision invalid: ${checked.errors.join('; ')}`)
      if (typeof args.decision?.body === 'string') {
        const recall = validateRecallBody(args.decision.body)
        if (!recall.ok) throw new Error(`decision invalid: ${recall.errors.join('; ')}`)
      }
      const result = await svc.decide(args.decision, { source: 'agent', knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec) })
      if (result?.outcome === 'published' || result?.outcome === 'draft') {
        pipelineBindingFor(exec?.agent)?.notePage?.(args.decision?.slug)
      }
      return result
    },
  })
  tool({
    name: 'wiki_list_materials',
    concurrencySafe: true,
    description: '列出当前知识库已入库的原料（id、来源、状态与内容摘要）。',
    properties: {
      status: { type: 'string', description: 'captured、decided 或 failed，缺省全部' },
      limit: { type: 'number', description: '最多返回条数，默认 50' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    run: async (svc, args, exec) => {
      const knowledgeBaseId = boundBaseId(svc, args.knowledgeBaseId, exec)
      const all = svc.materials.list().filter((item) => item.knowledgeBaseId === knowledgeBaseId)
      const rows = all
        .filter((item) => !args.status || item.status === args.status)
        .slice(0, args.limit ?? 50)
        .map((item) => ({
          id: item.id, sourceType: item.sourceType, sourceRef: item.sourceRef,
          status: item.status, datasourceId: item.datasourceId, summary: String(item.content).slice(0, 200),
        }))
      return { total: all.length, rows }
    },
  })
  tool({
    name: 'wiki_get_material',
    concurrencySafe: true,
    description: '读取一条原料的全文与证据，用于核对页面出处。',
    properties: { id: { type: 'string', description: '原料 id，如 raw_xxx' } },
    required: ['id'],
    run: (svc, args) => {
      const item = svc.materials.get(args.id)
      if (!item) throw new Error(`material ${args.id} not found`)
      return item
    },
  })
  tool({
    name: 'collect',
    timeoutMs: 1800000,
    description: 'L0 采集别名（同 collect_l0）。面板采集由宿主先跑 L0；lead 只做深挖（collect_extract_*）。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      datasourceId: { type: 'number', description: '已经绑定到该知识库的数据源 id' },
      profileSampleRows: { type: 'number', description: '每列采样行数，默认取策略值' },
      tables: { type: 'array', items: { type: 'string' }, description: '表范围，缺省全部' },
    },
    required: ['datasourceId'],
    run: async (_svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      const base = service.resolveBase(boundBaseId(service, args.knowledgeBaseId, exec))
      return finishToolCollect(base, Number(args.datasourceId), () => api.collectL0(args.datasourceId, {
        knowledgeBaseId: base.id,
        tables: args.tables ?? null,
        profileSampleRows: args.profileSampleRows,
      }))
    },
  })
  tool({
    name: 'wiki_compile',
    timeoutMs: 1800000,
    description: '检索索引投影别名（同 wiki_project_technical）。不写 wiki 页面。面板编译请走 wiki-compile lead；印证用 wiki_corroborate_apply。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    run: (svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      return api.compile(boundBaseId(svc, args.knowledgeBaseId, exec))
    },
  })
  tool({
    name: 'ingest_code',
    description: '投递代码模块结构化证据（枚举/映射/流转/API）为粗加工原料，编译后写入检索投影，不强制写 Wiki 页。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      evidence: {
        type: 'object',
        description: 'code.module 证据：{kind:"code.module", module, path?, enums?, mappings?, flows?, apis?}',
      },
      sourceRef: { type: 'string', description: '来源引用，默认 code:<module>' },
    },
    required: ['evidence'],
    run: (svc, args, exec) => api.ingestCode(args.evidence, {
      knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
      sourceRef: args.sourceRef,
    }),
  })
  tool({
    name: 'ingest_doc',
    description: '投递文档结构化证据（术语/流程/规则/场景）为粗加工原料，编译后投影为概念/流程/口径候选。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      evidence: {
        type: 'object',
        description: 'doc.artifact 证据：{kind:"doc.artifact", title, docUri, subtype, definitions?, processes?, policies?, scenarios?}',
      },
      sourceRef: { type: 'string', description: '来源引用，默认 doc:<docUri>' },
    },
    required: ['evidence'],
    run: (svc, args, exec) => api.ingestDoc(args.evidence, {
      knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
      sourceRef: args.sourceRef,
    }),
  })
  tool({
    name: 'wiki_graph_expand',
    concurrencySafe: true,
    description: '从一页向外看链接，供检查轮记断链。最多 3 层，节点上限 80。同指和写页不加载这个工具。',
    properties: {
      center: { type: 'string', description: '中心页 slug' },
      depth: { type: 'number', description: '展开层数，默认 1' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['center'],
    run: (svc, args, exec) => {
      const refused = refusePhase(exec, ['check'])
      if (refused) return refused
      return svc.expand(args.center, { depth: args.depth ?? 1, knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec) })
    },
  })

  // 命令服务是可选依赖，必须用 ctx.inject 而不是 ctx.get 一次性读：
  // ctx.get 在 apply 时求值一次，若 commands 那时还没提供（加载顺序因重启而变），
  // 就永远拿不到 —— /wiki 命令从不注册，面板全部操作都会报 "command unavailable"。
  // ctx.inject 会在服务上线时执行回调、下线时自动清理。
  ctx.inject(['commands'], (scope) => {
    scope.effect(() => scope.commands.register({
      name: 'wiki',
      description: 'Wiki 面板操作。参数是 JSON：{op, slug?, id?, status?, datasourceId?, version?, tables?}',
      recordInput: false,
      recordResult: false,
      recordLifecycle: false,
      listed: false,
      handler: async (invocation) => {
        try {
          const body = JSON.parse(String(invocation.rawInput ?? '').trim() || '{}')
          // 把发起命令的会话带上：采集/编译产生的 job 由它拥有，
          // 这样任务只出现在这个会话的后台任务里，会话关闭时也会被取消。
          const sessionId = invocation?.agent?.id
          return { kind: 'success', text: JSON.stringify(await dispatchWiki(api, sessionId ? { ...body, sessionId } : body)) }
        } catch (err) {
          return { kind: 'error', text: String(err?.message ?? err) }
        }
      },
    }), 'wiki.command')
  })
}
