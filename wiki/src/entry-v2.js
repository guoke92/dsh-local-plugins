/**
 * @local/wiki Harness 入口：宿主服务 `wiki`（storage domain `wiki`）与模型工具。
 * 面板采集/编译：宿主先跑 L0（含规则 extract 脚手架）或技术投影，再可选 lead 深挖/印证。
 * Lead 工具面经 restrict 收窄。模型写页面的入口仍是 wiki_apply_decision。
 */
import { collectTables, createWikiService } from './service.js'
import { attachDatasourceCopies, datasourceCopyForBase, dropOrphanDatasourceCopies, isolateKnowledgeDatasources, resolveBoundDatasourceId } from './isolate-datasources.js'
import { wikiDomainSpec } from './domain.js'
import { defaultPolicy, extractLinkJsonSchema, extractNodeJsonSchema, validateDecision } from '@local/contracts'
import { dispatchWiki } from './panel.js'
import { ensureWikiWorkspaceDir } from './workspace-home.js'
import { resolveConfig } from './config.js'
import { createTaskRunner } from './tasks.js'
import { codeMaterial, docMaterial } from './ingest.js'
import {
  PRESET_COLLECT, PRESET_COMPILE, buildCollectPrompt, buildCompilePrompt,
  buildDegradedResult, isActivePipelineLead, pipelineBindingFor, pipelineLeadStopsOnRequestError, runPipelineLead,
  settleLeadOutcome,
} from './pipeline-lead.js'

const CORROBORATION_ACTIONS = new Set(['upsert_canonical', 'merge_identity', 'ground', 'judge_association'])

/**
 * 知识库已经绑定父会话时，采集/编译只能由那个会话发起。
 * 这样 lead 不会挂到用户当时正在看的对话上。
 * @param {object} base
 * @param {string} [sessionId]
 */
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
      if (pipelineLeadStopsOnRequestError(String(sessionId), event?.failure?.code)) return undefined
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
        try {
          const lead = await runPipelineLead(ctx, {
            kind: 'collect',
            presetId: PRESET_COLLECT,
            knowledgeBaseId: base.id,
            task,
            prompt: buildCollectPrompt({
              knowledgeBaseId: base.id,
              datasourceId: id,
              materialIds,
            }),
          })
          const rows = service.listMaterials(base.id).filter((item) => materialIds.includes(item.id))
          // 采集是否成功只由 settleTask 裁定：本批每条都已封印、抽取与输入一致、结论完整。
          // `hasModelExtract` 是另一个口径，两处并列会让同一轮出现两种结论。
          const settlement = await service.settleTask({ ...task, knowledgeBaseId: base.id, materials: rows })
          const settled = {
            ...settleLeadOutcome('collect', lead, { ...l0, scaffold }, settlement.ok),
            settlement: { ok: settlement.ok, reasons: settlement.reasons },
          }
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
        task.phase = 'project'
        task.message = 'technical projection'
        const projected = await service.projectTechnical({
          knowledgeBaseId: base.id,
          signal: task.controller.signal,
        })
        // 本轮要判定的就是这次实际投影过的原料。
        task.materialIds = (projected.outcomes ?? []).map((item) => item.materialId)
        const traceWindow = { startedAt: new Date().toISOString() }
        try {
          const lead = await runPipelineLead(ctx, {
            kind: 'compile',
            presetId: PRESET_COMPILE,
            knowledgeBaseId: base.id,
            task,
            prompt: buildCompilePrompt({ knowledgeBaseId: base.id }),
          })
          const corroborated = Number(lead.appliedJudgements) > 0
          const settlement = await service.settleTask({ ...task, knowledgeBaseId: base.id })
          const settled = {
            ...settleLeadOutcome('compile', lead, projected, lead.status === 'done' && corroborated && settlement.ok),
            settlement: { ok: settlement.ok, reasons: settlement.reasons },
          }
          const leaded = await service.noteCompileLead(base.id, projected, settled, { ...traceWindow, finishedAt: new Date().toISOString() })
          return { ...settled, pageCount: leaded?.pages ?? 0 }
        } catch (err) {
          if (err?.code === 'cancelled') throw err
          const reason = String(err?.message ?? err)
          ctx.logger?.warn?.(`wiki-compile lead unavailable: ${reason}; keeping technical projection`)
          task.message = reason
          await service.noteNoModel(base.id, `pipeline lead unavailable; technical projection only (${reason})`)
          const settled = buildDegradedResult('compile', projected, reason)
          const leaded = await service.noteCompileLead(base.id, projected, settled, { ...traceWindow, finishedAt: new Date().toISOString() })
          return { ...settled, pageCount: leaded?.pages ?? 0 }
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

  const activeBaseId = (svc, explicit) => explicit || svc.resolveBase().id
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

  tool({
    name: 'wiki_pipeline_report',
    description: '向面板任务条报告采集/编译 lead 进度（phase、done、total、message）。',
    properties: {
      phase: { type: 'string', description: 'l0|extract|project|corroborate|coverage|done|done_partial 等' },
      done: { type: 'number' },
      total: { type: 'number' },
      current: { type: 'number' },
      message: { type: 'string' },
      materialId: { type: 'string' },
    },
    required: ['phase'],
    run: async (_svc, args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding?.task) return { ok: false, reason: 'no active pipeline task' }
      const task = binding.task
      task.phase = String(args.phase)
      if (args.done != null) task.done = Number(args.done) || 0
      if (args.total != null) task.total = Number(args.total) || 0
      if (args.current != null) task.current = Number(args.current) || 0
      if (args.message != null) task.message = String(args.message)
      if (args.materialId) task.materialId = String(args.materialId)
      await task.gate?.()
      return { ok: true, task: tasks.current(task.knowledgeBaseId) }
    },
  })
  tool({
    name: 'wiki_pipeline_finish',
    description: '结束当前面板采集/编译 lead 任务并提交结果。status 为 done 或 done_partial。',
    properties: {
      status: { type: 'string', description: 'done|done_partial' },
      result: { type: 'object', description: '可选结果摘要' },
      reason: { type: 'string' },
    },
    required: ['status'],
    run: async (svc, args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding?.task) return { ok: false, reason: 'no active pipeline task' }
      if (!isActivePipelineLead(exec?.agent)) return { ok: false, reason: 'not the pipeline lead' }
      // 声称 done 与本批实际终态不符时拒绝，任务保持未完成。
      if (args.status === 'done' && typeof svc.settleTask === 'function') {
        const settlement = await svc.settleTask(binding.task)
        if (!settlement.ok) {
          return { ok: false, status: 'rejected', reasons: settlement.reasons, detail: settlement.detail }
        }
      }
      const payload = {
        ok: true,
        status: args.status === 'done' ? 'done' : 'done_partial',
        reason: args.reason,
        ...(args.result && typeof args.result === 'object' ? args.result : {}),
      }
      binding.finish(payload)
      return payload
    },
  })
  tool({
    name: 'wiki_collect_l0',
    description: '确定性 L0 采集：结构/画像断言入库。模型不得改写返回的断言；深挖用 extract 工具。',
    properties: {
      knowledgeBaseId: { type: 'string' },
      datasourceId: { type: 'number' },
      tables: { type: 'array', items: { type: 'string' } },
      profileSampleRows: { type: 'number' },
    },
    required: ['datasourceId'],
    run: async (_svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      const base = service.resolveBase(args.knowledgeBaseId)
      return finishToolCollect(base, Number(args.datasourceId), () => api.collectL0(args.datasourceId, {
        knowledgeBaseId: base.id,
        tables: args.tables ?? null,
        profileSampleRows: args.profileSampleRows,
        signal: pipelineBindingFor(exec?.agent)?.task?.controller?.signal,
      }))
    },
  })
  tool({
    name: 'wiki_list_pipeline_materials',
    concurrencySafe: true,
    description: '列出知识库原料及 extractBundle 摘要，供采集/编译 lead 盘点。',
    properties: {
      knowledgeBaseId: { type: 'string' },
      status: { type: 'string', description: '可选过滤 captured|decided|failed' },
    },
    run: async (svc, args) => {
      const knowledgeBaseId = activeBaseId(svc, args.knowledgeBaseId)
      return svc.materials.list()
        .filter((item) => item.knowledgeBaseId === knowledgeBaseId)
        .filter((item) => !args.status || item.status === args.status)
        .map((item) => ({
          id: item.id,
          sourceRef: item.sourceRef,
          sourceType: item.sourceType,
          status: item.status,
          sealed: Boolean(item.extractBundle?.sealed),
          nodes: (item.extractBundle?.nodes ?? []).slice(0, 40).map((node) => ({
            id: node.id, kind: node.kind, title: node.title,
          })),
          nodeCount: item.extractBundle?.nodes?.length ?? 0,
          omittedNodeCount: Math.max(0, (item.extractBundle?.nodes?.length ?? 0) - 40),
          links: item.extractBundle?.links?.length ?? 0,
          completeness: item.extractBundle?.completeness ?? null,
        }))
    },
  })
  tool({
    name: 'wiki_evidence_brief',
    concurrencySafe: true,
    description: '读取原料证据简报（白名单字段），作为深挖输入。',
    properties: { materialId: { type: 'string' } },
    required: ['materialId'],
    run: (svc, args) => svc.evidenceBrief(args.materialId),
  })
  tool({
    name: 'wiki_extract_commit',
    description: '提交深挖增量节点/链接（契约校验）。可附 triage、completeness、roundIndex。',
    properties: {
      materialId: { type: 'string' },
      nodes: extractNodeJsonSchema(),
      links: extractLinkJsonSchema(),
      triage: { type: 'object' },
      completeness: { type: 'object' },
      roundIndex: { type: 'number' },
    },
    required: ['materialId'],
    run: (svc, args) => svc.commitExtract(args.materialId, {
      nodes: args.nodes,
      links: args.links,
      triage: args.triage,
      completeness: args.completeness,
      roundIndex: args.roundIndex,
    }),
  })
  tool({
    name: 'wiki_extract_unseal',
    description: '解除 extractBundle 封印，供继续提交深挖增量。已封印的包不能直接再提交。',
    properties: { materialId: { type: 'string' } },
    required: ['materialId'],
    run: (svc, args) => svc.unsealExtract(args.materialId),
  })
  tool({
    name: 'wiki_extract_seal',
    description: '封印 extractBundle。',
    properties: {
      materialId: { type: 'string' },
      completeness: {
        type: 'object',
        description: '深挖结论。省略时记为 no_model，不视为深挖完成',
      },
    },
    required: ['materialId'],
    run: (svc, args) => svc.sealExtract(args.materialId, args.completeness ?? null),
  })
  tool({
    name: 'wiki_project_technical',
    description: '对 captured/failed 原料做规则页与技术对象投影（确定性，不跑模型印证）。',
    properties: {
      knowledgeBaseId: { type: 'string' },
      materialId: { type: 'string', description: '可选，只投影一条' },
    },
    run: async (svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      return svc.projectTechnical({
        knowledgeBaseId: activeBaseId(svc, args.knowledgeBaseId),
        materialId: args.materialId,
        signal: pipelineBindingFor(exec?.agent)?.task?.controller?.signal,
      })
    },
  })
  tool({
    name: 'wiki_corroborate_apply',
    description: '应用 CompileJudgement 数组（upsert/merge/ground/flag 等）；无锚点不得 accepted。',
    properties: {
      knowledgeBaseId: { type: 'string' },
      judgements: { type: 'array', items: { type: 'object' } },
    },
    required: ['judgements'],
    run: async (svc, args, exec) => {
      const result = await svc.applyJudgements(activeBaseId(svc, args.knowledgeBaseId), args.judgements)
      const knowledge = (result.actions ?? []).filter((action) => CORROBORATION_ACTIONS.has(action)).length
      pipelineBindingFor(exec?.agent)?.noteJudgement?.(knowledge)
      return result
    },
  })
  tool({
    name: 'wiki_note_no_model',
    description: '在 coverage 记录无模型/无法印证缺口。',
    properties: {
      knowledgeBaseId: { type: 'string' },
      detail: { type: 'string' },
    },
    run: (svc, args) => svc.noteNoModel(activeBaseId(svc, args.knowledgeBaseId), args.detail),
  })
  tool({
    name: 'wiki_outline',
    concurrencySafe: true,
    description: '读取当前知识库的 wiki 大纲：每页一行，含 slug、标题、类型、状态与版本。',
    properties: {
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    run: (svc, args) => svc.outline(activeBaseId(svc, args.knowledgeBaseId)),
  })
  tool({
    name: 'wiki_search',
    concurrencySafe: true,
    description: '在当前知识库中检索页面（标题与正文关键词）。草稿默认参与检索，结果中以 status 标明。',
    properties: {
      query: { type: 'string', description: '检索词，空白分隔' },
      limit: { type: 'number', description: '最多返回条数，默认 8' },
      includeDrafts: { type: 'boolean', description: '是否包含草稿，默认 true' },
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    required: ['query'],
    run: (svc, args) => svc.search(args.query, {
      limit: args.limit ?? 8,
      includeDrafts: args.includeDrafts ?? true,
      knowledgeBaseId: activeBaseId(svc, args.knowledgeBaseId),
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
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    required: ['query'],
    run: (svc, args) => svc.resolve(args.query, {
      limit: args.limit ?? 8,
      includeDrafts: args.includeDrafts ?? true,
      facets: args.facets,
      knowledgeBaseId: activeBaseId(svc, args.knowledgeBaseId),
    }),
  })
  tool({
    name: 'wiki_coverage',
    concurrencySafe: true,
    description: '读取当前知识库的覆盖清单：缺口、冲突与编译代数。',
    properties: {
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    run: (svc, args) => svc.coverage(activeBaseId(svc, args.knowledgeBaseId)),
  })
  tool({
    name: 'wiki_read_page',
    concurrencySafe: true,
    description: '读取一个 wiki 页面：已发布正文与（若存在）草稿，附出链与版本。',
    properties: {
      slug: { type: 'string', description: '页面 slug，如 entity/ca_fee_order' },
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    required: ['slug'],
    run: (svc, args) => {
      const p = svc.page(args.slug, activeBaseId(svc, args.knowledgeBaseId))
      if (!p) throw new Error(`page ${args.slug} not found`)
      return { slug: p.slug, title: p.title, pageType: p.pageType, status: p.status, version: p.version, links: p.links, published: p.published, draft: p.draft }
    },
  })
  tool({
    name: 'wiki_apply_decision',
    description: '提交一条 wiki 决策（new / update / delete）。经契约校验后落地：置信度高则发布，中等进草稿，低则只记日志；delete 只生成删除提议，不直接删页。new 必须给 body 与 pageType；update 只能给 body 或 patch 其一。',
    properties: {
      decision: { type: 'object', description: '决策：{schemaVersion:1, action, slug, pageType?, confidence(0-1), rationale(<=200字), evidenceRefs(原料 id 数组), body?(string|null), patch?({upsert?, remove?})}' },
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    required: ['decision'],
    run: async (svc, args) => {
      const checked = validateDecision(args.decision)
      if (!checked.ok) throw new Error(`decision invalid: ${checked.errors.join('; ')}`)
      return svc.decide(args.decision, { source: 'agent', knowledgeBaseId: activeBaseId(svc, args.knowledgeBaseId) })
    },
  })
  tool({
    name: 'wiki_list_materials',
    concurrencySafe: true,
    description: '列出当前知识库已入库的原料（id、来源、状态与内容摘要）。',
    properties: {
      status: { type: 'string', description: 'captured、decided 或 failed，缺省全部' },
      limit: { type: 'number', description: '最多返回条数，默认 50' },
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    run: async (svc, args) => {
      const knowledgeBaseId = activeBaseId(svc, args.knowledgeBaseId)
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
    name: 'wiki_collect',
    timeoutMs: 1800000,
    description: 'L0 采集别名（同 wiki_collect_l0）。面板采集由宿主先跑 L0；lead 只做深挖（wiki_extract_*）。',
    properties: {
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
      datasourceId: { type: 'number', description: '已经绑定到该知识库的数据源 id' },
      profileSampleRows: { type: 'number', description: '每列采样行数，默认取策略值' },
      tables: { type: 'array', items: { type: 'string' }, description: '表范围，缺省全部' },
    },
    required: ['datasourceId'],
    run: async (_svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      const base = service.resolveBase(args.knowledgeBaseId)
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
    description: '技术投影别名（同 wiki_project_technical）。面板编译请走 wiki-compile lead；印证用 wiki_corroborate_apply。',
    properties: {
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    run: (_svc, args, exec) => {
      const blocked = hostStageBlocked(exec)
      if (blocked) return blocked
      return api.compile(args.knowledgeBaseId)
    },
  })
  tool({
    name: 'wiki_ingest_code',
    description: '投递代码模块结构化证据（枚举/映射/流转/API）为粗加工原料，编译后写入检索投影，不强制写 Wiki 页。',
    properties: {
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库' },
      evidence: {
        type: 'object',
        description: 'code.module 证据：{kind:"code.module", module, path?, enums?, mappings?, flows?, apis?}',
      },
      sourceRef: { type: 'string', description: '来源引用，默认 code:<module>' },
    },
    required: ['evidence'],
    run: (_svc, args) => api.ingestCode(args.evidence, {
      knowledgeBaseId: args.knowledgeBaseId,
      sourceRef: args.sourceRef,
    }),
  })
  tool({
    name: 'wiki_ingest_doc',
    description: '投递文档结构化证据（术语/流程/规则/场景）为粗加工原料，编译后投影为概念/流程/口径候选。',
    properties: {
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库' },
      evidence: {
        type: 'object',
        description: 'doc.artifact 证据：{kind:"doc.artifact", title, docUri, subtype, definitions?, processes?, policies?, scenarios?}',
      },
      sourceRef: { type: 'string', description: '来源引用，默认 doc:<docUri>' },
    },
    required: ['evidence'],
    run: (_svc, args) => api.ingestDoc(args.evidence, {
      knowledgeBaseId: args.knowledgeBaseId,
      sourceRef: args.sourceRef,
    }),
  })
  tool({
    name: 'wiki_graph_expand',
    concurrencySafe: true,
    description: '从中心页向外展开链接图谱（最多 3 层，节点上限 80）。',
    properties: {
      center: { type: 'string', description: '中心页 slug' },
      depth: { type: 'number', description: '展开层数，默认 1' },
      knowledgeBaseId: { type: 'string', description: '知识库 id。省略时使用当前选中的知识库，否则使用默认知识库' },
    },
    required: ['center'],
    run: (svc, args) => svc.expand(args.center, { depth: args.depth ?? 1, knowledgeBaseId: activeBaseId(svc, args.knowledgeBaseId) }),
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
