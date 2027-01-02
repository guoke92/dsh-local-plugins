import { packageFiles, packWiki } from './knowledge/package.js'
import { readContext } from './knowledge/edition.js'
import { createCapacity } from './knowledge/capacity.js'
import { excerpts } from './knowledge/search.js'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { z } from 'zod'
import { check } from '@local/contracts'
import { uid, openStore } from './knowledge/database.js'
import { createKnowledge } from './knowledge/engine.js'
import { installAgents } from './knowledge/agent.js'
import { createTaskRunner } from './tasks.js'

export const name = 'wiki'
export const inject = ['tools', 'storageDomain']
const limit = (max) => z.number().int().positive().max(max)
const budgetConfig = z
  .object({
    minutes: limit(480),
    reads: limit(2000),
    actions: limit(2000),
    calls: limit(2000),
    writing: limit(1000),
    scanRows: limit(20000000),
    scanMiB: limit(1024),
    rows: limit(100000),
  })
  .strict()
const settingsConfig = z
  .object({
    description: z.string().max(300),
    collect: budgetConfig,
    compile: budgetConfig,
    overrides: z.record(z.string().uuid(), budgetConfig),
    expiry: limit(720).optional(),
  })
  .strict()
function taskBudget(config) {
  if (!config) return {}
  const { minutes, scanMiB, ...rest } = config
  return { ...rest, ms: minutes * 60000, scanBytes: scanMiB * 1048576 }
}
const directorySpec = {
  name: 'knowledge',
  version: 1,
  tables: {
    directory: {
      valueSchema: z.object({
        id: z.string().uuid(),
        name: z.string(),
        settings: settingsConfig.optional(),
        revision: z.string().optional(),
      }),
    },
  },
}
export async function apply(ctx, config = {}) {
  const reason = installAgents(ctx)
  const domain = await ctx.storageDomain.open(directorySpec)
  const directory = domain.table('directory')
  if (!directory.get('namespace')) await directory.put('namespace', { id: uid(), name: 'profile' })
  const root = () =>
    join(config.dataDir ?? join(homedir(), '.dsh-knowledge'), directory.get('namespace').id, 'v6')
  const jobs = ctx.get('jobs')
  if (jobs?.attachController) ctx.effect(() => jobs.attachController('wiki-panel'), 'knowledge.jobs')
  const runner = createTaskRunner(ctx)
  const schedule = createCapacity(config.knowledgeCapacity)
  const engines = new Map(),
    focus = new Map()
  const list = () => [...directory.entries()].filter(([k]) => k !== 'namespace').map(([, v]) => v)
  const select = (session) => focus.get(session) ?? list()[0]?.id
  const datasource = () => ctx.get('localDatasource')
  async function open(id) {
    check(id && id !== 'namespace' && directory.get(id), '请先创建或选择知识库')
    if (!engines.has(id))
      engines.set(
        id,
        openStore(root(), id)
          .then((db) => ({
            db,
            kb: createKnowledge({
              db,
              datasource,
              schedule: (job, keys, work) => schedule(job, keys, work, id),
              reason,
              freshness:
                Number.isSafeInteger(config.freshnessMs) && config.freshnessMs > 0
                  ? config.freshnessMs
                  : undefined,
            }),
          }))
          .catch((e) => {
            engines.delete(id)
            throw e
          }),
      )
    return engines.get(id)
  }
  ctx.effect(
    () => async () => {
      runner.dispose()
      for (const engine of engines.values()) {
        const { kb, db } = await engine
        kb.shutdown()
        await db.close()
      }
      await domain.close()
    },
    'knowledge.close',
  )
  async function panel(session, args) {
    check(session && !/^wiki-(collect|compile)-/.test(session), '需要主会话')
    const { op, owner = 'global' } = args
    check(typeof owner === 'string' && owner.length && !owner.includes('\0'), '无效的任务目标')
    if (op === 'bases')
      return {
        bases: list().map((b, i) => ({ ...b, focused: select(session) === b.id, isDefault: i === 0 })),
      }
    if (op === 'create') {
      const name = String(args.name ?? '').trim()
      check(name && name.length <= 100, '请输入库名')
      const id = uid()
      await directory.put(id, {
        id,
        name,
        ...(args.settings ? { settings: settingsConfig.parse(args.settings), revision: uid() } : {}),
      })
      focus.set(session, id)
      return { id }
    }
    if (op === 'setFocus') {
      check(
        list().some((b) => b.id === args.id),
        '未知知识库',
      )
      focus.set(session, args.id)
      return { id: args.id }
    }
    const id = args.kb
    const { db, kb } = await open(id)
    const visibleTask = ({
      id,
      kind,
      status,
      target,
      children,
      waiting,
      knowledgeBaseId,
      parentSessionId,
      label,
    }) => ({
      id,
      kind,
      status,
      target,
      knowledgeBaseId,
      label,
      waiting,
      ...(session === parentSessionId ? { children, parentSessionId } : {}),
    })
    switch (op) {
      case 'bind':
        return kb.bind(args.input)
      case 'events':
        return kb.executionEvents(owner, args.run, args.cursor)
      case 'settings': {
        const name = String(args.name ?? '').trim()
        check(name && name.length <= 100, '请输入库名')
        const settings = settingsConfig.parse(args.settings)
        const current = directory.get(id)
        check(current.revision === args.revision, '知识库设置已变化，请重新打开')
        const next = { id, name, settings, revision: uid() }
        await directory.put(id, next)
        return next
      }
      case 'revoke':
        return kb.revoke(owner)
      case 'status': {
        const wasRunning = !!runner.current(id)
        const state = await kb.status(args)
        const tasks = runner
          .list()
          .filter((t) => t.knowledgeBaseId === id)
          .map(visibleTask)
        return {
          ...state,
          base: directory.get(id),

          tasks,
          busy: wasRunning || !!tasks.length || !!state.activeRunIds.length,
        }
      }
      case 'view':
        return kb.view({ ...args, includeCatalog: !args.version && !args.query, includeResults: true })
      case 'export': {
        check(args.version && args.snapshotId, '请刷新并核对导出版本')
        const params = {
          owner,
          expectedVersion: args.version,
          includeCatalog: true,
          expectedSnapshot: args.snapshotId,
          inferences: args.inferences === true,
        }
        const read = args.certified === true ? kb.verifiedView : kb.view
        if (args.certified === true) {
          await kb.view({ ...params, includeCatalog: false })
          delete params.expectedSnapshot
        }
        const view = await read(params)
        const archive = await packWiki(packageFiles(id, owner, view))
        // A revocation, time boundary or new head during compression cancels delivery.
        await read({ ...params, expectedSnapshot: view.snapshotId, includeCatalog: false })
        return { archive, version: view.version }
      }
      case 'sourceAnalysis':
        return kb.sourceAnalysis(owner, args.run)
      case 'inspect':
        return kb.inspect(args.version)
      case 'explain':
        return kb.explain(owner, args.version, args.id)
      case 'evidence':
        return kb.evidence(args.id, owner, args.version)
      case 'diff':
        return kb.diff(owner, args.version, args.against)
      case 'rollback':
        return kb.rollback(owner, args.version, args.expected)
      case 'backup':
        return db.backup()
      case 'cancel':
        return runner.cancel(id, { target: owner, id: args.taskId })
      case 'start': {
        const active = runner.list().find((t) => t.knowledgeBaseId === id && t.target === owner)
        if (active) return visibleTask(active)
        const settings = directory.get(id).settings
        const budget = {
          ...taskBudget(
            owner === 'global' ? settings?.compile : (settings?.overrides[owner] ?? settings?.collect),
          ),
          ...args.budget,
        }
        const pin = owner === 'global' && !args.resume ? await kb.pin(args.selection) : undefined
        const kind = owner === 'global' ? 'compile' : 'collect'
        const duplicate = runner.list().find((t) => t.knowledgeBaseId === id && t.target === owner)
        if (duplicate) return visibleTask(duplicate)
        return runner.start(
          kind,
          async (task) => {
            task.phase = 'explore'
            const r = await kb.start(owner, {
              session,
              pin,
              onChild: (child) => task.state.children.push(child),
              onWait: (reason) => {
                task.state.waiting = reason
              },
              signal: task.controller.signal,
              resume: args.resume,
              force: args.force === true,
              budget,
              freshnessMs: settings?.expiry ? settings.expiry * 3600000 : undefined,
            })
            return { status: r.status, run: r.id, release: r.release, ...r.summary }
          },
          {
            knowledgeBaseId: id,
            target: owner,
            sessionId: session,
            label: directory.get(id).name + ' · ' + (kind === 'collect' ? '单源构建' : '全局编译'),
          },
        )
      }
      default:
        throw Error('unknown knowledge operation')
    }
  }
  const api = {
    async lookup(session, args) {
      const id = select(session)
      const { kb } = await open(id)
      if (args.kb) check(id === args.kb, '知识库已切换')
      if (args.offset !== undefined) check(Number.isSafeInteger(args.offset) && args.offset >= 0, '无效分页')
      if (args.offset > 0)
        check(args.kb && args.version && args.snapshotId, '分页请带上 kb、version 和 snapshotId')
      const data = await kb.view({
        currentOnly: args.action !== 'changes',
        expectedVersion: args.version,
        expectedSnapshot: args.snapshotId,
        includeCatalog: Boolean(args.action),
        owner: args.owner,
        query: args.page || args.action ? undefined : args.query,
        inferences: args.inferences === true,
      })
      check(select(session) === id, '知识库已切换')
      if (args.action === 'changes') {
        check(args.from && data.version, '请提供同范围的历史版本 from')
        data.delta = await kb.diff(args.owner ?? 'global', args.from, data.version)
        if (!args.inferences) for (const p of [...data.delta.added, ...data.delta.removed]) p.inferences = []
        await kb.view({
          owner: args.owner,
          expectedVersion: data.version,
          expectedSnapshot: data.snapshotId,
          inferences: args.inferences === true,
        })
        check(select(session) === id, '知识库已切换')
      }
      if (args.action) {
        check(data.version && data.catalog, '当前范围还没有发布版本')
        return {
          kb: id,
          owner: args.owner ?? 'global',
          version: data.version,
          snapshotId: data.snapshotId,
          ...readContext(data, args),
        }
      }
      return { kb: id, owner: args.owner ?? 'global', ...data }
    },
    async execute(session, args, safety) {
      check(args.kb === select(session), '请重新检索当前知识库')
      const { kb } = await open(args.kb)
      const result = await kb.query(args, safety, session)
      check(args.kb === select(session), '知识库已切换')
      return result
    },
    async noteQuestion(session, text, id) {
      const base = select(session)
      if (!base) return
      const { kb } = await open(base)
      const current = await kb.release('global')
      if (current && select(session) === base)
        await kb.feedback('global', current.id, id, text, { session, kind: 'question' })
    },
    async feedback(session, ctx, text, id) {
      check(select(session) === ctx.kb, 'stale answer')
      const { kb } = await open(ctx.kb)
      return kb.feedback(ctx.owner, ctx.version, id, text, {
        session,
        receipt: ctx.receipt,
        claim: ctx.claim,
      })
    },
  }
  ctx.effect(() => ctx.provide('localWiki', api), 'wiki.provide')
  const str = { type: 'string' }
  ctx.tools.register({
    name: 'wiki_resolve',
    description:
      '查当前知识库已发布的事实与来源。默认统一库。指定 owner 为绑定 ID 可查单源。可传 inferences 读取独立推断，仅 conditional 可按适用条件参与计算并披露风险。默认返回相关片段。用 action=resolve 和 query 精确查路径、标识或别名，changes 和 from 查历史版本与当前版的差异，overview 阅读业务全景，hierarchy 从根目录按模块和章节逐级查阅，传模块 id 为 ref 查下一级，传章节 id 查本章关联对象，ontology 分页列出本体对象，带 ref 查对象定义引用、结构层级、字段映射与已审关系，catalog 列资产与主题，schema 按 ref 读字段，measurement 按字段检查 ref 读值域或子路径，query_context 传入资产、字段、对象、主题或结论 ref，可加 targetRef、grain、time、scope、sourceClaim、targetClaim 和 purpose（lookup、aggregate、identity、attribution）查关联条件与限制，explain 查结论来源。相同测量用于多个角色时返回 ambiguous，改用关系结论 id 缩小范围。generation 是 SQL 条件完整性，execution 只允许明确复核的整表投影。编写查询前读完相关限制和字段。续读时传入同一 kb、owner、version、snapshotId 和选项。用 page 传页面 id 展开正文，offset 传 next 续读。检索结果是候选材料，答复前核对问题与证据范围。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'resolve',
            'changes',
            'overview',
            'ontology',
            'hierarchy',
            'catalog',
            'measurement',
            'schema',
            'query_context',
            'explain',
          ],
        },
        kb: str,
        from: str,
        version: str,
        snapshotId: str,
        targetRef: str,
        grain: str,
        scope: str,
        time: str,
        sourceClaim: str,
        targetClaim: str,
        purpose: { type: 'string', enum: ['lookup', 'aggregate', 'identity', 'attribution'] },
        ref: str,
        page: str,
        query: str,
        owner: str,
        offset: { type: 'integer' },
        inferences: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    output: { schema: str, render: (_args, v) => [{ type: 'text', text: v }] },
    async execute(args, exec) {
      try {
        const session = exec.agent.id
        const result = await api.lookup(session, args)
        if (args.action) return JSON.stringify(result)
        const { kb } = await open(result.kb)
        const info = await kb.status()

        return JSON.stringify({
          ...excerpts(result, args),
          sources: info.bindings.filter((x) => x.available).map(({ id, name, type }) => ({ id, name, type })),
        })
      } catch (e) {
        return JSON.stringify({ error: e.message })
      }
    },
  })
  ctx.inject(['commands'], (scope) =>
    scope.effect(
      () =>
        scope.commands.register({
          name: 'wiki',
          description: '知识库管理',
          recordInput: false,
          recordResult: false,
          recordLifecycle: false,
          listed: false,
          async handler(invocation) {
            try {
              const data = await panel(invocation.agent?.id, JSON.parse(invocation.rawInput || '{}'))
              return { kind: 'success', text: JSON.stringify(data ?? {}) }
            } catch (e) {
              return { kind: 'error', text: e.message }
            }
          },
        }),
      'knowledge.panel',
    ),
  )
}
