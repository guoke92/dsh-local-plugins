/**
 * @local/wiki Harness 入口：宿主服务 `wiki`（storage domain `wiki`）与模型工具。
 * 面板采集和编译都只拉起一个 agent。宿主打开记录、按来源加载工具包，收工时关闭同一条。
 * 采集 lead 只看见这次加载的 collect_*，编译 lead 只看见 wiki_*。写页面的入口仍是 wiki_apply_decision。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { collectTables, createWikiService } from './service.js'
import { runAgentCollect, runAgentCompile } from './agent-run.js'
import { assessCollect, finishVerdict, nextStepId, recordPipelineCall } from './run-ledger.js'
import { materialCoversFence } from './fence.js'
import { inspectCompile, inspectCompileCheck, unsettledCandidateRows } from './compile-check.js'
import { inspectCollect } from './collect-check.js'
import { registerSourceTools } from './source-tools.js'
import { runCollectMore } from './collect-more.js'
import { attachDatasourceCopies, datasourceCopyForBase, dropOrphanDatasourceCopies, isolateKnowledgeDatasources, resolveBoundDatasourceId } from './isolate-datasources.js'
import { wikiDomainSpec } from './domain.js'
import {
  CALIBERS, DECISION_ACTIONS, EXTRACT_SUPPORT, GAP_KINDS, GAP_SEVERITIES, JUDGEMENT_ACTIONS, PIPELINE_PAGE_TYPES,
  extractLinkJsonSchema, extractNodeJsonSchema, isEvidenceAbstain, isVerdictComplete, validateDecision, validateRecallBody,
} from '@local/contracts'
import { dispatchWiki } from './panel.js'
import { ensureWikiWorkspaceDir } from './workspace-home.js'
import { resolveConfig } from './config.js'
import { createTaskRunner } from './tasks.js'
import { codeMaterial, docMaterial } from './ingest.js'
import {
  isActivePipelineLead, pipelineBindingFor, pipelineLeadRequestAction,
} from './pipeline-lead.js'
import { JUDGEMENT_CALL_LIMIT, EXTRACT_CALL_LIMIT } from './compile-rounds.js'
import { acceptMeasuredRelations, normalizeExtractCompleteness, refuseCompleteExtract } from './extract-gate.js'

const auditCalls = new AsyncLocalStorage()

function currentAuditStepId() {
  return auditCalls.getStore()?.stepId
}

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
    listRuns: async (knowledgeBaseId) => (service).listRuns(knowledgeBaseId),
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
      const stored = await service.captureAll([material])
      if (stored.ids?.length) await service.scaffoldExtract(stored.ids)
      return stored
    },
    /**
     * 投递文档证据为粗加工原料。
     * @param {object} evidence kind=doc.artifact
     * @param {{knowledgeBaseId?: string, sourceRef?: string}} [opts]
     */
    async ingestDoc(evidence, opts = {}) {
      const base = service.resolveBase(opts.knowledgeBaseId)
      const material = docMaterial(evidence, { knowledgeBaseId: base.id, sourceRef: opts.sourceRef })
      const stored = await service.captureAll([material])
      if (stored.ids?.length) await service.scaffoldExtract(stored.ids)
      return stored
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
    cancelTask: (knowledgeBaseId, datasourceId) => tasks.cancel(knowledgeBaseId, datasourceId),
    startCollect(datasourceId, opts = {}) {
      return runAgentCollect({
        ctx, tasks, service, datasourceId,
        opts: { ...opts, parentCwd: opts.parentCwd },
      })
    },
    startCompile(knowledgeBaseId, opts = {}) {
      return runAgentCompile({
        ctx, tasks, service, knowledgeBaseId,
        opts: { ...opts, parentCwd: opts.parentCwd },
      })
    },
  }
  ctx.effect(() => ctx.provide('localWiki', api), 'wiki.provide')

  const baseIdHelp = '知识库 id。有采集或编译任务时必须与该任务一致；没有任务时必填'
  const anchorSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      materialId: { type: 'string', description: '原料 id' },
      assertionKey: { type: 'string', description: '原料断言的 key' },
      ref: { type: 'string', description: '原料内的具名引用' },
      sourceType: { type: 'string', description: '来源种类：db、code、sql、doc、conversation' },
      locator: { type: 'string', description: '可打开的原文位置' },
      quote: { type: 'string', description: '该位置上的原文摘录，必须能在原料正文里找到' },
    },
  }
  const judgementSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'confidence'],
    properties: {
      action: { type: 'string', enum: [...JUDGEMENT_ACTIONS], description: 'upsert_canonical、merge_identity、split_identity、ground、reject、flag_coverage 或 judge_association' },
      confidence: { type: 'number', description: '0 到 1' },
      rationale: { type: 'string', description: '这条判决的理由' },
      evidenceAnchors: { type: 'array', items: anchorSchema, description: '支撑这条判决的原文锚点' },
      object: {
        type: 'object',
        additionalProperties: false,
        description: 'upsert_canonical 或 split_identity 要写入的对象',
        properties: {
          id: { type: 'string', description: '已有对象 id。新对象可省略' },
          kind: { type: 'string', description: '对象种类，业务对象用 entity' },
          title: { type: 'string', description: '对象标题' },
          caliber: { type: 'string', enum: [...CALIBERS], description: '口径' },
          support: { type: 'string', enum: [...EXTRACT_SUPPORT], description: 'direct、indirect 或 implicit' },
          definition: { type: 'string', description: '对象定义' },
          aliases: { type: 'array', items: { type: 'string' }, description: '别名' },
          identity: { type: 'object', additionalProperties: true, description: '对象身份字段' },
        },
      },
      bizId: { type: 'string', description: 'ground 的业务对象 id' },
      techId: { type: 'string', description: 'ground 或 judge_association 的技术对象 id' },
      predicate: { type: 'string', description: 'ground 的谓词' },
      keepId: { type: 'string', description: 'merge_identity 或 split_identity 保留的对象 id' },
      dropId: { type: 'string', description: 'merge_identity 并入后放下的对象 id' },
      detail: { type: 'string', description: 'flag_coverage 的说明' },
      materialIds: { type: 'array', items: { type: 'string' }, description: 'flag_coverage 点名的原料' },
      objectId: { type: 'string', description: 'reject 或 judge_association 的对象 id' },
      verdict: { type: 'string', description: 'judge_association 的结论' },
      reason: { type: 'string', description: 'reject 的原因' },
      slug: { type: 'string', description: 'reject 时相关页面 slug' },
      corroboration: { type: 'object', additionalProperties: true, description: '可选的印证说明' },
    },
  }
  const decisionSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['schemaVersion', 'action', 'slug', 'confidence', 'rationale', 'evidenceRefs'],
    properties: {
      schemaVersion: { type: 'number', description: '固定为 1' },
      action: { type: 'string', enum: [...DECISION_ACTIONS], description: 'new、update 或 delete' },
      slug: { type: 'string', description: '页面 slug' },
      pageType: { type: 'string', enum: [...PIPELINE_PAGE_TYPES], description: 'entity、concept、relation、summary 或 index' },
      confidence: { type: 'number', description: '0 到 1' },
      rationale: { type: 'string', description: '不超过 200 字' },
      evidenceRefs: { type: 'array', items: { type: 'string' }, description: '原料 id' },
      body: { type: 'string', description: '页面正文。update 时与 patch 只能给一个' },
      patch: {
        type: 'object',
        additionalProperties: false,
        description: '条目增量。update 时与 body 只能给一个',
        properties: {
          upsert: { type: 'object', additionalProperties: true, description: '要写入的条目，键是条目名，值是一行文本' },
          remove: { type: 'array', items: { type: 'string' }, description: '要去掉的条目键' },
        },
      },
    },
  }
  const correctionSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['key', 'reason', 'locator', 'quote'],
    properties: {
      key: { type: 'string', description: '断言 key' },
      reason: { type: 'string', description: '为什么否决' },
      locator: { type: 'string', description: '原文位置' },
      quote: { type: 'string', description: '原料正文里的原文' },
      sourceType: { type: 'string', description: '来源种类' },
    },
  }
  const completenessSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['complete', 'score', 'gaps'],
    properties: {
      complete: { type: 'boolean', description: '证据充分时为 true' },
      score: { type: 'number', description: '0 到 1' },
      gaps: {
        type: 'array',
        description: '还没补上的缺口',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'detail'],
          properties: {
            kind: { type: 'string', enum: [...GAP_KINDS], description: '缺口种类' },
            detail: { type: 'string', description: '缺口说明' },
            targetRef: { type: 'string', description: '缺口指向的对象' },
            suggestedAction: { type: 'string', description: '建议下一步' },
            severity: { type: 'string', enum: [...GAP_SEVERITIES], description: 'error、warning 或 info' },
          },
        },
      },
      abstainReasons: { type: 'array', items: { type: 'string' }, description: '证据不够时用 ["insufficient_evidence"]' },
    },
  }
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
      const task = pipelineBindingFor(exec?.agent)?.task
      const stepId = task?.runId ? nextStepId() : undefined
      const startedAt = task?.runId ? new Date().toISOString() : undefined
      const invoke = async () => {
        let result
        let thrown = null
        try {
          result = await def.run(service, args ?? {}, exec)
        } catch (err) {
          thrown = err
          // 拒绝要能被模型读懂：带出每条不合规的具体原因，而不是只有一句话。
          result = {
            error: String(err?.message ?? err),
            ...(Array.isArray(err?.rejected) ? { rejected: err.rejected } : {}),
          }
        }
        if (task?.runId && !task.auditRecorded) {
          await recordPipelineCall(service, task, def.name, args ?? {}, result, thrown, stepId, startedAt)
        }
        if (task) delete task.auditRecorded
        return JSON.stringify(result, null, 2)
      }
      return stepId ? auditCalls.run({ stepId }, invoke) : invoke()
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
  const reportTool = (name, kind, description) => tool({
    name,
    description,
    properties: {
      phase: { type: 'string', description: '当前进度，由你按这次任务自己命名' },
      done: { type: 'number', description: '已经完成的数量' },
      total: { type: 'number', description: '这一批的总数' },
      current: { type: 'number', description: '当前处理到的序号' },
      message: { type: 'string', description: '进度说明' },
      materialId: { type: 'string', description: '当前原料 id' },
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
      return {
        ok: true,
        task: {
          id: task.id,
          kind: task.kind,
          status: 'running',
          phase: task.phase,
          done: task.done,
          total: task.total,
          current: task.current,
          message: task.message,
          knowledgeBaseId: task.knowledgeBaseId,
          ...(Number.isInteger(task.datasourceId) ? { datasourceId: task.datasourceId } : {}),
        },
      }
    },
  })
  const finishTool = (name, kind, description) => tool({
    name,
    description,
    properties: {
      status: { type: 'string', description: '忽略。收工由宿主按本轮判据决定' },
      reason: { type: 'string', description: '忽略。过程没跑完时由宿主记录' },
      note: { type: 'string', description: '可选备注，不改变收工状态' },
      result: { type: 'object', additionalProperties: true, description: '可选摘要。其中的 status、ok、reason、degraded 会被忽略' },
    },
    run: async (svc, args, exec) => {
      const { binding, error } = pipelineOf(exec, kind)
      if (error) return error
      if (!isActivePipelineLead(exec?.agent)) return { ok: false, reason: 'not the pipeline lead' }
      const startedAt = new Date().toISOString()
      const task = binding.task
      const verdict = kind === 'collect'
        ? assessCollect(
          task.prior instanceof Map
            ? collectRunRows(svc, task)
            : [],
          task.prior instanceof Map ? task.prior : new Map(),
          task.steps ?? [],
          task.fence,
        )
        : finishVerdict('compile', task.steps ?? [], {
          pages: task.scopePages ?? [],
          materials: task.scopeMaterials ?? [],
        })
      const accept = kind === 'collect' ? verdict.accept : verdict.ok
      const reason = kind === 'collect' ? verdict.error : verdict.reason
      if (!accept) {
        return { ok: false, status: 'rejected', reason }
      }
      const inspected = kind === 'collect'
        ? inspectCollect(svc, task, collectRunRows(svc, task))
        : inspectCompile(svc, task, task.knowledgeBaseId)
      task.lastFindings = inspected.findings
      await persistFindings(svc, task)
      if (!inspected.ok) {
        return { ok: false, status: 'rejected', reason: inspected.reason, findings: inspected.findings }
      }
      if (kind === 'collect' && collectMutated(task.steps) && !checkedAfter(task.steps, 'collect_pass_check')) {
        return { ok: false, status: 'rejected', reason: '采集改过原料之后要检查。没有问题就 collect_pass_check。缺口不能代替这次检查' }
      }
      const extra = args.result && typeof args.result === 'object' ? { ...args.result } : {}
      delete extra.status
      delete extra.ok
      delete extra.reason
      delete extra.degraded
      const payload = {
        ...extra,
        ok: true,
        status: verdict.status,
        note: typeof args.note === 'string' ? args.note : '',
      }
      if (task.runId) {
        await recordPipelineCall(svc, task, name, args, payload, null, currentAuditStepId(), startedAt)
        task.auditRecorded = true
      }
      binding.finish(payload)
      return payload
    },
  })
  reportTool('collect_report', 'collect', '向面板任务条报告采集 lead 进度（phase、done、total、message）。')
  finishTool('collect_finish', 'collect', '表示这一轮候选已经提交完。收工与否由宿主按范围、原料结论和 collect_inspect 的同一套检查判定。')
  tool({
    name: 'collect_inspect',
    concurrencySafe: true,
    description: '只读检查当前采集结果。返回问题列表，不改原料。next 只建议工具，不点名该测哪一对。',
    properties: {},
    run: async (svc, _args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding || binding.task.kind !== 'collect') return { ok: false, reason: 'not a collect task' }
      const checked = inspectCollect(svc, binding.task, collectRunRows(svc, binding.task))
      binding.task.lastFindings = checked.findings
      await persistFindings(svc, binding.task)
      return checked
    },
  })
  tool({
    name: 'collect_pass_check',
    description: '计数、采样、测量、值域或抽取之后，请宿主按 collect_inspect 的同一套问题盖章。没有未关闭问题才通过。',
    properties: {},
    run: async (svc, _args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding || binding.task.kind !== 'collect') return { ok: false, reason: 'not a collect task' }
      const checked = inspectCollect(svc, binding.task, collectRunRows(svc, binding.task))
      binding.task.lastFindings = checked.findings
      await persistFindings(svc, binding.task)
      if (!checked.ok) return checked
      return { ok: true, passed: true, findings: [] }
    },
  })
  reportTool('wiki_pipeline_report', 'compile', '向面板任务条报告编译 lead 进度（phase、done、total、message）。')
  finishTool('wiki_pipeline_finish', 'compile', '表示这一轮已经做完。收工与否由宿主按开工清单、页面和检查决定。')
  const listExtracts = async (svc, args, exec) => {
    const knowledgeBaseId = boundBaseId(svc, args.knowledgeBaseId, exec)
    const fromArgs = Array.isArray(args.materialIds) ? args.materialIds.filter((id) => typeof id === 'string' && id) : []
    const task = pipelineBindingFor(exec?.agent)?.task
    const scopeIds = Array.isArray(task?.scopeMaterialIds) ? task.scopeMaterialIds : []
    const fromTask = Array.isArray(task?.materialIds) ? task.materialIds : null
    const collectIds = task?.kind === 'collect'
      ? svc.materials.list()
        .filter((item) => item.knowledgeBaseId === knowledgeBaseId)
        .filter((item) => {
          const ids = Array.isArray(task.datasourceIds) && task.datasourceIds.length ? task.datasourceIds : [task.datasourceId]
          if (ids.includes(item.datasourceId)) {
            if (!Array.isArray(task.fence) || task.fence.length === 0) return true
            return task.fence.some((entry) => materialCoversFence(item, entry, task.fence))
          }
          return item.datasourceId == null && BATCH_SOURCE_TYPES.has(item.sourceType)
        })
        .map((item) => item.id)
      : null
    const frozen = scopeIds.length > 0 ? scopeIds : (fromTask ?? collectIds)
    const batch = fromArgs.length > 0
      ? fromArgs.filter((id) => !frozen || frozen.includes(id))
      : frozen
    const offset = Math.max(0, Number(args.offset) || 0)
    const limit = Math.min(20, Math.max(1, Number(args.limit) || 20))
    return svc.materials.list()
      .filter((item) => item.knowledgeBaseId === knowledgeBaseId)
      .filter((item) => !batch || batch.includes(item.id))
      .filter((item) => !args.status || item.status === args.status)
      .slice(offset, offset + limit)
      .map((item) => {
        const nodes = item.extractBundle?.nodes ?? []
        return {
          id: item.id,
          sourceRef: item.sourceRef,
          sourceType: item.sourceType,
          status: item.status,
          finished: isVerdictComplete(item.extractBundle?.completeness) || isEvidenceAbstain(item.extractBundle?.completeness),
          nodes: nodes.slice(0, 20).map((node) => ({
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
      offset: { type: 'number', description: '原料起始位置，默认 0' },
      limit: { type: 'number', description: '返回的原料数，默认 20，最多 20' },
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
    properties: { materialId: { type: 'string', description: '原料 id' } },
    required: ['materialId'],
    run: async (svc, args) => svc.evidenceBrief(args.materialId),
  })
  tool({
    name: 'collect_read',
    concurrencySafe: true,
    description: '按偏移续读原料正文。返回的 text 是正文的连续切片，quote 必须从这里或 collect_evidence 的 content 里原样抄出。',
    properties: {
      materialId: { type: 'string', description: '原料 id' },
      offset: { type: 'number', description: '起始字符偏移，从 0 开始' },
      limit: { type: 'number', description: '最多读取的字符数' },
    },
    required: ['materialId'],
    run: async (svc, args) => svc.readContent(args.materialId, args.offset, args.limit),
  })
  tool({
    name: 'collect_correct',
    description: '否决与原文冲突的断言。断言留在原料上，立场改为 rejected，之后的投影会跳过它。reason、locator、quote 必填，quote 必须出现在原料正文里。',
    properties: {
      materialId: { type: 'string', description: '原料 id' },
      corrections: {
        type: 'array',
        items: correctionSchema,
        description: '每项含 key、reason、locator、quote。key 是断言 key',
      },
    },
    required: ['materialId', 'corrections'],
    run: async (svc, args, exec) => {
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
    description: '提交这条原料的预编译增量，并在 completeness 里收工。每条锚点要带 locator 和 quote，quote 必须出现在原料正文里。证据充分时 complete 为 true；不够时 complete 为 false，abstainReasons 为 ["insufficient_evidence"]。一次最多 12 个节点，并且最多 12 条关系。轮次由宿主编号。',
    properties: {
      materialId: { type: 'string', description: '原料 id' },
      nodes: { type: 'array', items: extractNodeJsonSchema(), description: '这次提交的候选节点' },
      links: { type: 'array', items: extractLinkJsonSchema(), description: '这次提交的候选关系' },
      triage: {
        type: 'object',
        additionalProperties: false,
        description: '可选的分拣说明',
        properties: {
          focus: { type: 'string', description: '这次抽取的重点' },
          notes: { type: 'string', description: '分拣备注' },
        },
      },
      completeness: completenessSchema,
      roundIndex: { type: 'number', description: '忽略。轮次由宿主编号' },
      abstainReasons: { type: 'array', items: { type: 'string' }, description: '证据不够时用 ["insufficient_evidence"]。写在 completeness 里也可以' },
      acceptRelations: {
        type: 'array',
        description: '要升为 accepted 的已测量列对',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['fromTable', 'fromColumn', 'toTable', 'toColumn'],
          properties: {
            fromTable: { type: 'string', description: '起点表' },
            fromColumn: { type: 'string', description: '起点列' },
            toTable: { type: 'string', description: '终点表' },
            toColumn: { type: 'string', description: '终点列' },
          },
        },
      },
    },
    required: ['materialId'],
    run: async (svc, args, exec) => {
      const nodeCount = Array.isArray(args.nodes) ? args.nodes.length : 0
      const linkCount = Array.isArray(args.links) ? args.links.length : 0
      if (nodeCount > EXTRACT_CALL_LIMIT || linkCount > EXTRACT_CALL_LIMIT) {
        return { ok: false, reason: `一次最多 ${EXTRACT_CALL_LIMIT} 个节点，并且最多 ${EXTRACT_CALL_LIMIT} 条关系，请拆开再提交` }
      }
      const missing = [...(args.nodes ?? []), ...(args.links ?? [])].filter((item) => {
        const anchors = Array.isArray(item?.evidenceAnchors) ? item.evidenceAnchors : []
        return !anchors.some((anchor) => typeof anchor?.locator === 'string' && anchor.locator.trim() && typeof anchor?.quote === 'string' && anchor.quote.trim())
      })
      if ((args.nodes?.length || args.links?.length) && missing.length > 0) {
        throw new Error('each node and link needs an evidence anchor with locator and quote')
      }
      const task = pipelineBindingFor(exec?.agent)?.task
      let material = svc.materials.get(args.materialId)
      if (!material) throw new Error(`material ${args.materialId} not found`)
      const draft = previewExtract(task, args.materialId, args)
      const quoteError = quoteMissing(material, draft)
      if (quoteError) throw new Error(quoteError)
      if (Array.isArray(args.acceptRelations) && args.acceptRelations.length) {
        const accepted = acceptMeasuredRelations(material, args.acceptRelations, draft)
        if (!accepted.ok) return { ok: false, reason: accepted.reason }
      }
      const normalized = normalizeExtractCompleteness(args.completeness, args.abstainReasons)
      if (!normalized.ok) return { ok: false, reason: normalized.reason }
      const completeness = normalized.completeness
      if (completeness) {
        const refused = refuseCompleteExtract(material, completeness, { ...draft, engine: task?.engine })
        if (refused) return { ok: false, reason: refused }
        const unread = unreadExtract(task, material, draft)
        if (unread) return { ok: false, reason: unread }
      }
      const seen = (material.extractBundle?.rounds ?? []).map((round) => round.index).filter((index) => typeof index === 'number')
      const roundIndex = Math.max(0, ...seen) + 1
      const committed = await svc.commitExtract(args.materialId, {
        nodes: draft.nodes,
        links: draft.links,
        triage: args.triage,
        completeness,
        roundIndex,
        replaceGeneration: Boolean(task?.runId && completeness),
      })
      if (completeness && task?.runId) {
        const sealed = svc.materials.get(args.materialId)
        task.extractDrafts = {
          ...(task.extractDrafts ?? {}),
          [args.materialId]: { nodes: sealed?.extractBundle?.nodes ?? [], links: sealed?.extractBundle?.links ?? [] },
        }
      } else {
        stageExtract(task, args.materialId, args)
      }
      if (Array.isArray(args.acceptRelations) && args.acceptRelations.length) {
        const current = svc.materials.get(args.materialId)
        const accepted = acceptMeasuredRelations(current, args.acceptRelations, draft)
        if (!accepted.ok) return { ok: false, reason: accepted.reason }
        await svc.acceptExtractRelations(args.materialId, accepted.relations, { keepSeal: Boolean(completeness) })
      }
      return committed
    },
  })
  tool({
    name: 'collect_organize',
    description: '可选的目录备忘：模块、术语、正文里确实出现的流程。采集 lead 不加载这个工具。跨原料的同指留到编译。每条主张带 materialIds 和 anchors。再调用会换掉碰到本批原料的旧主张。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      claims: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'kind', 'title', 'materialIds', 'anchors'],
          properties: {
            id: { type: 'string', description: '主张 id' },
            kind: { type: 'string', enum: ['module', 'term', 'process'], description: 'module、term 或 process' },
            title: { type: 'string', description: '主张标题' },
            materialIds: { type: 'array', items: { type: 'string' }, description: '支撑这条主张的原料' },
            anchors: { type: 'array', items: anchorSchema, description: '原文锚点' },
          },
        },
        description: '每项含 id、kind、title、materialIds 和 anchors',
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
    description: `同指判决，一次最多 ${JUDGEMENT_CALL_LIMIT} 条，不带页面正文。每条要有 action、confidence、object.title 和 evidenceAnchors。merge_identity 只合并同一个业务对象；以前合错了用 split_identity 拆开。相关用 judge_association，不要并页。upsert_canonical 写入新对象，ground 把业务概念落到技术对象，reject 拒绝一条主张。证据不够用 wiki_record_gap，不要把说明记成覆盖项。锚点必须带 materialId、locator 和 quote。`,
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      judgements: { type: 'array', items: judgementSchema, description: '同指判决。一次最多规定条数' },
    },
    required: ['judgements'],
    run: async (svc, args, exec) => {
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
      if (binding?.task) {
        const rejected = judgements.filter((item) => item?.action === 'reject').flatMap((item) => item.evidenceAnchors ?? [])
        if (rejected.length) binding.task.rejectedCandidates = [...(binding.task.rejectedCandidates ?? []), ...rejected]
      }
      const splitIds = new Set(judgements.filter((item) => item?.action === 'split_identity').flatMap((item) => (item.evidenceAnchors ?? []).map((anchor) => anchor.materialId).filter(Boolean)))
      if (splitIds.size && binding?.task) {
        for (const page of svc.pages(boundBaseId(svc, args.knowledgeBaseId, exec))) {
          if (page.status === 'archived') continue
          if (pageSourcesOf(page).some((id) => splitIds.has(id))) markNamedPage(binding.task, page)
        }
      }
      if (Number(result.applied) === 0 && Array.isArray(result.rejected) && result.rejected.length) {
        return { ...result, ok: false, reason: result.rejected[0]?.errors?.[0] ?? '判决没有落地' }
      }
      return result
    },
  })
  tool({
    name: 'wiki_record_gap',
    description: '证据不够时记下内容缺口。这不是某一页的失败，也不能代替写过之后的 wiki_pass_check。materialIds 必须点名这些原料。kind 写明缺的是测量、值域、同指还是页面主张。缺口只能关闭审查项，关闭不了口径越界、断链和零命中链接。没有点名的缺口不会关闭原料。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      detail: { type: 'string', description: '缺口说明' },
      kind: { type: 'string', enum: ['measure', 'domain', 'identity', 'claim'], description: '缺口种类：measure、domain、identity 或 claim' },
      materialIds: { type: 'array', items: { type: 'string' }, description: '这条缺口涉及的原料 id' },
    },
    required: ['detail', 'kind'],
    run: async (svc, args, exec) => {
      const ids = Array.isArray(args.materialIds) ? args.materialIds.filter((id) => typeof id === 'string' && id) : []
      const binding = pipelineBindingFor(exec?.agent)
      if (ids.length === 0) return { ok: false, reason: '缺口要点名原料' }
      const kind = typeof args.kind === 'string' ? args.kind.trim() : ''
      if (!['measure', 'domain', 'identity', 'claim'].includes(kind)) {
        return { ok: false, reason: '缺口要写明缺的是测量、值域、同指还是页面主张' }
      }
      binding?.noteGap?.(ids)
      return svc.recordGap(boundBaseId(svc, args.knowledgeBaseId, exec), `${kind}：${args.detail}`, ids)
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
    description: '读取覆盖清单。compile_gap 是内容缺口，compile_flag 只是说明。只读当前覆盖事实，不据此改写页面。',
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
    run: async (svc, args, exec) => {
      const p = svc.page(args.slug, boundBaseId(svc, args.knowledgeBaseId, exec))
      if (!p) throw new Error(`page ${args.slug} not found`)
      const task = pipelineBindingFor(exec?.agent)?.task
      if (task?.kind === 'compile' && task.runId) nameCompilePage(task, p)
      return { slug: p.slug, title: p.title, pageType: p.pageType, status: p.status, version: p.version, links: p.links, published: p.published, draft: p.draft }
    },
  })
  tool({
    name: 'wiki_apply_decision',
    description: '提交一条 wiki 决策（new / update / delete），一次只写一页。已有同指页面用 update。相关但不相同不要再开一页。置信度高则发布，中等进草稿，低则只记日志。流水线里的 delete 会把页面撤出召回，旧正文留在修订里。人工删除仍只生成提议。new 必须给 body 与 pageType；update 只能给 body 或 patch 其一。',
    properties: {
      decision: { ...decisionSchema, description: '一次只写一页。new 要有 body 和 pageType；update 只能给 body 或 patch 其一' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['decision'],
    run: async (svc, args, exec) => {
      const checked = validateDecision(args.decision)
      if (!checked.ok) throw new Error(`decision invalid: ${checked.errors.join('; ')}`)
      if (typeof args.decision?.body === 'string') {
        const recall = validateRecallBody(args.decision.body)
        if (!recall.ok) throw new Error(`decision invalid: ${recall.errors.join('; ')}`)
      }
      const binding = pipelineBindingFor(exec?.agent)
      const runId = binding?.task?.runId
      const stepId = runId ? currentAuditStepId() : undefined
      const evidenceRefs = Array.isArray(args.decision?.evidenceRefs) ? args.decision.evidenceRefs.filter((id) => typeof id === 'string') : []
      const result = await svc.decide(args.decision, {
        source: runId ? 'pipeline' : 'agent',
        runId,
        stepId,
        knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
      })
      if (result?.outcome === 'published' || result?.outcome === 'draft' || result?.outcome === 'archived') {
        const page = svc.page(args.decision?.slug, boundBaseId(svc, args.knowledgeBaseId, exec))
        binding?.notePage?.(args.decision?.slug, {
          action: result.outcome,
          title: page?.title || args.decision?.slug,
          evidenceRefs,
        })
      }
      return result
    },
  })
  tool({
    name: 'wiki_pass_identity',
    description: '表本身以外的业务候选都已有对象时，点名这些原料。匹配看对象、别名、锚点、落地和页面，不要求抽取标题与对象标题逐字相同。仍未着落时返回候选和锚点。这不是缺口。空名单拒绝。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      materialIds: { type: 'array', items: { type: 'string' }, description: '这次确认的原料 id' },
    },
    run: async (svc, args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding) return { ok: false, reason: 'not the pipeline lead' }
      const materialIds = Array.isArray(args.materialIds) ? args.materialIds.filter((id) => typeof id === 'string' && id) : []
      if (materialIds.length === 0) return { ok: false, reason: 'wiki_pass_identity 要点名原料' }
      const scope = binding.task?.scopeMaterialIds ?? []
      if (scope.length && materialIds.some((id) => !scope.includes(id))) {
        return { ok: false, reason: '只能确认这次清单里的原料' }
      }
      const knowledgeBaseId = boundBaseId(svc, args.knowledgeBaseId, exec)
      const named = materialIds.map((id) => svc.materials.get(id)).filter(Boolean)
      const pending = unsettledCandidateRows(named, svc.listCanonical(knowledgeBaseId), svc.pages(knowledgeBaseId), binding.task)
      if (pending.length) {
        return {
          ok: false,
          reason: `这些业务候选还没有对象着落：${pending.map((item) => item.key).join('，')}`,
          pending,
        }
      }
      binding.notePass?.()
      return { ok: true, passed: true }
    },
  })
  tool({
    name: 'wiki_keep_page',
    description: '明确沿用已有页面。这一页引用了你打开的原料，但这次不改正文。reason 说明为什么沿用。',
    properties: {
      slug: { type: 'string', description: '页面 slug' },
      reason: { type: 'string', description: '这次为什么沿用，不超过 200 字' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['slug', 'reason'],
    run: async (svc, args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding) return { ok: false, reason: 'not the pipeline lead' }
      const slug = typeof args.slug === 'string' ? args.slug.trim() : ''
      const pages = binding.task.scopePages ?? []
      const named = (binding.task.namedPages ?? []).includes(slug)
      if (named) return { ok: false, reason: '点名要改的旧页必须改写或撤下，不能沿用' }
      if (pages.length > 0 && !pages.some((page) => page.slug === slug)) return { ok: false, reason: '这一页不在这次范围内' }
      const page = svc.page(slug, boundBaseId(svc, args.knowledgeBaseId, exec))
      if (!page) return { ok: false, reason: `page ${slug} not found` }
      if (binding.task?.runId && !page.subjectId) return { ok: false, reason: '这一页还没有对象，不能沿用' }
      const stale = keepBlocked(page, svc)
      if (stale) return { ok: false, reason: stale }
      const reason = typeof args.reason === 'string' ? args.reason.trim() : ''
      binding.noteKeep(slug, reason)
      return { ok: true, slug, action: 'kept' }
    },
  })
  tool({
    name: 'wiki_collect_more',
    description: '证据不够时拉起补充采集子代理。由你点名表、列、列对和原因。宿主不补列对。子代理只做点名范围内的采集，必须重交并封口被改过的抽取。返回子采集 runId、原料 id 和新指纹。补采之后要重新读原料并检查。',
    properties: {
      tables: { type: 'array', items: { type: 'string' }, description: '要点名补采的表' },
      columns: {
        type: 'array',
        description: '要点名读取全表值域的列',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['table', 'column'],
          properties: {
            table: { type: 'string', description: '表名' },
            column: { type: 'string', description: '列名' },
          },
        },
      },
      pairs: {
        type: 'array',
        description: '要点名测量的列对。可以跨本库已绑定的数据源',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['fromTable', 'fromColumn', 'toTable', 'toColumn'],
          properties: {
            fromTable: { type: 'string', description: '起点表' },
            fromColumn: { type: 'string', description: '起点列' },
            toTable: { type: 'string', description: '终点表' },
            toColumn: { type: 'string', description: '终点列' },
          },
        },
      },
      reason: { type: 'string', description: '为什么这次证据不够' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['reason'],
    run: async (svc, args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding || binding.task.kind !== 'compile') return { ok: false, reason: 'not a compile task' }
      try {
        return await runCollectMore(ctx, svc, binding.task, exec, args)
      } catch (err) {
        return { ok: false, failed: true, reason: String(err?.message ?? err) }
      }
    },
  })
  tool({
    name: 'wiki_inspect',
    concurrencySafe: true,
    description: '只读检查当前编译结果。返回问题列表，不改页面。每条问题有 code、severity、detail 和 next。next 只建议工具，不点名该测哪一对。审查项可以用点名缺口关闭，阻断项不能。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    run: async (svc, args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding || binding.task.kind !== 'compile') return { ok: false, reason: 'not a compile task' }
      const checked = inspectCompile(svc, binding.task, boundBaseId(svc, args.knowledgeBaseId, exec))
      binding.task.lastFindings = checked.findings
      await persistFindings(svc, binding.task)
      return checked
    },
  })
  tool({
    name: 'wiki_pass_check',
    description: '写过、沿用过或撤过页面之后，请宿主按 wiki_inspect 的同一套问题盖章。没有未关闭问题才通过。这不是缺口。不要为了收工编一个缺口。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    run: async (svc, args, exec) => {
      const binding = pipelineBindingFor(exec?.agent)
      if (!binding || binding.task.kind !== 'compile') return { ok: false, reason: 'not a compile task' }
      const checked = inspectCompileCheck(svc, binding.task, boundBaseId(svc, args.knowledgeBaseId, exec))
      binding.task.lastFindings = checked.findings
      await persistFindings(svc, binding.task)
      if (!checked.ok) return checked
      return { ok: true, passed: true, findings: [] }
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
    description: '读取一条原料的正文摘要和证据，用于核对页面出处。正文过长时带 offset 续读。省略 offset 时形状与 collect_evidence 相同。',
    properties: {
      id: { type: 'string', description: '原料 id，如 raw_xxx' },
      offset: { type: 'number', description: '续读起始偏移。省略时返回摘要' },
      limit: { type: 'number', description: '续读最多字符数' },
    },
    required: ['id'],
    run: (svc, args) => (args.offset != null || args.limit != null)
      ? svc.readContent(args.id, args.offset, args.limit)
      : svc.evidenceBrief(args.id),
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
        additionalProperties: true,
        description: 'code.module 证据：{kind:"code.module", module, path?, enums?, mappings?, flows?, apis?}',
      },
      sourceRef: { type: 'string', description: '来源引用，默认 code:<module>' },
    },
    required: ['evidence'],
    run: async (svc, args, exec) => {
      const task = pipelineBindingFor(exec?.agent)?.task
      if (!task?.runId || task.kind !== 'collect') return { ok: false, reason: '代码入库要在采集里进行' }
      const unread = unreadIngest(task, args)
      if (unread) return { ok: false, reason: unread }
      const stored = await api.ingestCode(args.evidence, {
        knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
        sourceRef: args.sourceRef,
      })
      await noteIngest(svc, task, 'ingest_code', args, stored)
      return stored
    },
  })
  tool({
    name: 'ingest_doc',
    description: '投递文档结构化证据（术语/流程/规则/场景）为粗加工原料，编译后投影为概念/流程/口径候选。',
    properties: {
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
      evidence: {
        type: 'object',
        additionalProperties: true,
        description: 'doc.artifact 证据：{kind:"doc.artifact", title, docUri, subtype, definitions?, processes?, policies?, scenarios?}',
      },
      sourceRef: { type: 'string', description: '来源引用，默认 doc:<docUri>' },
    },
    required: ['evidence'],
    run: async (svc, args, exec) => {
      const task = pipelineBindingFor(exec?.agent)?.task
      if (!task?.runId || task.kind !== 'collect') return { ok: false, reason: '文档入库要在采集里进行' }
      const unread = unreadIngest(task, args)
      if (unread) return { ok: false, reason: unread }
      const stored = await api.ingestDoc(args.evidence, {
        knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec),
        sourceRef: args.sourceRef,
      })
      await noteIngest(svc, task, 'ingest_doc', args, stored)
      return stored
    },
  })
  tool({
    name: 'wiki_graph_expand',
    concurrencySafe: true,
    description: '从一页向外看链接，供核对断链。最多 3 层，节点上限 80。先写成或沿用页面，再查邻接。',
    properties: {
      center: { type: 'string', description: '中心页 slug' },
      depth: { type: 'number', description: '展开层数，默认 1' },
      knowledgeBaseId: { type: 'string', description: baseIdHelp },
    },
    required: ['center'],
    run: async (svc, args, exec) => {
      const task = pipelineBindingFor(exec?.agent)?.task
      if (task?.mode === 'agent') {
        const wrote = (task.steps ?? []).some((step) => step.tool === 'wiki_apply_decision' || step.tool === 'wiki_keep_page')
        if (!wrote) return { ok: false, reason: '先写成或沿用页面，再查邻接' }
      }
      return svc.expand(args.center, { depth: args.depth ?? 1, knowledgeBaseId: boundBaseId(svc, args.knowledgeBaseId, exec) })
    },
  })

  // 命令服务是可选依赖，必须用 ctx.inject 而不是 ctx.get 一次性读：
  // ctx.get 在 apply 时求值一次，若 commands 那时还没提供（加载顺序因重启而变），
  // 就永远拿不到 —— /wiki 命令从不注册，面板全部操作都会报 "command unavailable"。
  // ctx.inject 会在服务上线时执行回调、下线时自动清理。
  registerSourceTools(tool, { ctx })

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

/**
 * 同一次采集里，一条原料的多次提交先攒在任务上。
 * @param {object|null|undefined} task
 * @param {string} materialId
 * @param {{nodes?: object[], links?: object[]}} args
 */
function previewExtract(task, materialId, args) {
  const nodes = Array.isArray(args.nodes) ? args.nodes : []
  const links = Array.isArray(args.links) ? args.links : []
  if (!task?.runId) return { nodes, links }
  const current = task.extractDrafts?.[materialId] ?? { nodes: [], links: [] }
  return {
    nodes: upsertById(current.nodes, nodes),
    links: upsertById(current.links, links),
  }
}

function stageExtract(task, materialId, args) {
  const next = previewExtract(task, materialId, args)
  if (!task?.runId) return next
  task.extractDrafts = { ...(task.extractDrafts ?? {}), [materialId]: next }
  return next
}

function quoteMissing(material, draft) {
  const content = String(material?.content ?? '')
  for (const item of [...(draft.nodes ?? []), ...(draft.links ?? [])]) {
    for (const anchor of item?.evidenceAnchors ?? []) {
      if (typeof anchor?.quote === 'string' && anchor.quote && !content.includes(anchor.quote)) {
        return `quote is not in material content: ${anchor.locator || item.id || ''}`
      }
    }
  }
  return null
}

function collectRunRows(svc, task) {
  const ids = Array.isArray(task?.datasourceIds) && task.datasourceIds.length
    ? task.datasourceIds.map(Number)
    : [task?.datasourceId]
  return svc.listMaterials(task.knowledgeBaseId).filter((row) => (
    ids.includes(row.datasourceId)
    || (row.datasourceId == null && BATCH_SOURCE_TYPES.has(row.sourceType))
  ))
}

async function persistFindings(svc, task) {
  if (!task?.runId || typeof svc?.noteRunFindings !== 'function') return
  await svc.noteRunFindings(task.runId, task.lastFindings ?? [])
}

const COLLECT_MUTATIONS = new Set([
  'collect_read_structure', 'collect_count_rows', 'collect_sample_table', 'collect_profile_column', 'collect_measure_link',
  'collect_read_domain', 'collect_extract_commit', 'collect_correct', 'collect_commit_code', 'collect_commit_doc',
])

function collectMutated(steps) {
  return (steps ?? []).some((step) => COLLECT_MUTATIONS.has(step.tool) && step.status !== 'refused' && step.status !== 'error')
}

function checkedAfter(steps, tool) {
  let last = -1
  let checked = false
  for (const step of steps ?? []) {
    if (step.status === 'refused' || step.status === 'error') continue
    if (COLLECT_MUTATIONS.has(step.tool) || step.tool === 'wiki_apply_decision' || step.tool === 'wiki_keep_page' || step.tool === 'wiki_collect_more' || step.tool === 'wiki_corroborate_apply') {
      last = step.seq
      checked = false
    }
    if (step.tool === tool && step.seq > last && last >= 0) checked = true
  }
  return checked
}

async function noteIngest(svc, _task, _tool, _args, stored) {
  const id = stored?.ids?.[0]
  if (id && typeof svc.scaffoldExtract === 'function') await svc.scaffoldExtract([id])
}

function upsertById(existing, incoming) {
  const map = new Map((existing ?? []).map((item) => [item.id, item]))
  for (const item of incoming ?? []) {
    if (item?.id) map.set(item.id, item)
  }
  return [...map.values()]
}

function nameCompilePage(task, page) {
  const pages = task.scopePages ?? []
  if (pages.some((item) => item.slug === page.slug)) return
  markNamedPage(task, page)
}

function markNamedPage(task, page) {
  const pages = task.scopePages ?? []
  task.namedPages = [...new Set([...(task.namedPages ?? []), page.slug])]
  if (pages.some((item) => item.slug === page.slug)) return
  task.scopePages = [...pages, { slug: page.slug, title: page.title || page.slug, sources: pageSourcesOf(page) }]
}

function pageSourcesOf(page) {
  const fromBuilt = (page?.builtFrom?.materials ?? []).map((item) => item?.id).filter((id) => typeof id === 'string' && id)
  const published = Array.isArray(page?.published?.sources) ? page.published.sources : []
  const draft = Array.isArray(page?.draft?.sources) ? page.draft.sources : []
  return [...new Set([...published, ...draft, ...fromBuilt])]
}

function keepBlocked(page, svc) {
  const built = page?.builtFrom?.materials ?? []
  for (const item of built) {
    const material = svc.materials.get(item.id)
    if (!material) continue
    const completeness = material.extractBundle?.completeness
    const abstain = Array.isArray(completeness?.abstainReasons) && completeness.abstainReasons.some((reason) => reason && reason !== 'no_model')
    if (abstain) return '引用的原料已经弃权，不能沿用这一页'
    const hash = material.artifacts?.extract?.hash ?? null
    if (item.hash && item.hash !== hash) return '原料代际已经变了，不能沿用这一页'
  }
  return null
}

function unreadExtract(task, material, draft) {
  if (task?.kind !== 'collect') return null
  if (material?.sourceType !== 'code' && material?.sourceType !== 'doc') return null
  const reads = task.reads ?? {}
  const paths = Object.keys(reads)
  if (paths.length === 0) return '先读过这个文件，再把抽取标成收工'
  const hint = String(material?.evidence?.path || material?.evidence?.docUri || material?.sourceRef || '')
  const matched = hint ? paths.filter((file) => hint.includes(file) || file.includes(hint) || material.sourceRef?.includes(file)) : paths
  if (hint && matched.length === 0) return '先读过这个文件，再把抽取标成收工'
  const pool = matched.map((file) => reads[file]).join('\n')
  const quotes = [...(draft?.nodes ?? []), ...(draft?.links ?? [])]
    .flatMap((item) => item?.evidenceAnchors ?? [])
    .map((anchor) => anchor?.quote)
    .filter((quote) => typeof quote === 'string' && quote)
  if (quotes.some((quote) => !pool.includes(quote))) return 'complete 的 quote 必须是这次读过的原文'
  return null
}

function unreadIngest(task, args) {
  const reads = task.reads ?? {}
  const paths = Object.keys(reads)
  if (paths.length === 0) return '先读过这个文件，再提交'
  const hint = String(args?.evidence?.path || args?.evidence?.docUri || args?.sourceRef || '')
  const matched = hint ? paths.filter((file) => hint.includes(file) || file.includes(hint)) : paths
  if (hint && matched.length === 0) return '先读过这个文件，再提交'
  const pool = matched.map((file) => reads[file]).join('\n')
  const quotes = []
  for (const key of ['enums', 'mappings', 'flows', 'apis', 'definitions', 'processes', 'policies', 'scenarios']) {
    for (const item of args?.evidence?.[key] ?? []) {
      if (typeof item?.quote === 'string' && item.quote) quotes.push(item.quote)
    }
  }
  if (quotes.some((quote) => !pool.includes(quote))) return '提交的 quote 必须是这次读过的原文'
  if (quotes.length === 0 && !pool) return '提交的正文必须对上这次读过的原文'
  return null
}
