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
const directorySpec = {
  name: 'knowledge',
  version: 1,
  tables: {
    directory: { valueSchema: z.object({ id: z.string().uuid(), name: z.string() }) },
  },
}
export async function apply(ctx, config = {}) {
  const reason = installAgents(ctx)
  const domain = await ctx.storageDomain.open(directorySpec)
  const directory = domain.table('directory')
  if (!directory.get('namespace')) await directory.put('namespace', { id: uid(), name: 'profile' })
  const root = join(config.dataDir ?? join(homedir(), '.dsh-knowledge'), directory.get('namespace').id, 'v3')
  const jobs = ctx.get('jobs')
  if (jobs?.attachController) ctx.effect(() => jobs.attachController('wiki-panel'), 'knowledge.jobs')
  const runner = createTaskRunner(ctx)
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
        openStore(root, id)
          .then((db) => ({
            db,
            kb: createKnowledge({
              db,
              datasource,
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
    if (op === 'bases')
      return { bases: list().map((b, i) => ({ ...b, focused: select(session) === b.id, isDefault: i === 0 })) }
    if (op === 'create') {
      const name = String(args.name ?? '').trim()
      check(name && name.length <= 100, '请输入库名')
      const id = uid()
      await directory.put(id, { id, name })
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
    switch (op) {
      case 'bind':
        return kb.bind(args.input)
      case 'revoke':
        return kb.revoke(owner)
      case 'status': {
        const busy = !!runner.current(id)
        return { ...(await kb.status(args)), busy: busy || !!runner.current(id) }
      }
      case 'view':
        return kb.view(args)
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
        return runner.cancel(id)
      case 'start': {
        check(!runner.current(id), '该知识库已有任务运行中')
        if (owner === 'global') {
          const { preflight } = await kb.status()
          check(preflight.ready, preflight.reason)
        }
        const kind = owner === 'global' ? 'compile' : 'collect'
        return runner.start(
          kind,
          async (task) => {
            task.phase = 'explore'
            const r = await kb.start(owner, {
              session,
              signal: task.controller.signal,
              resume: args.resume,
              force: args.force === true,
              budget: args.budget,
            })
            return { status: r.status, run: r.id, release: r.release, ...r.summary }
          },
          {
            knowledgeBaseId: id,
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
      const data = await kb.view({
        currentOnly: true,
        owner: args.owner,
        query: args.page ? undefined : args.query,
        inferences: args.inferences === true,
      })
      check(select(session) === id, '知识库已切换')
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
      return kb.feedback(ctx.owner, ctx.version, id, text, { session, receipt: ctx.receipt, claim: ctx.claim })
    },
  }
  ctx.effect(() => ctx.provide('localWiki', api), 'wiki.provide')
  const str = { type: 'string' }
  ctx.tools.register({
    name: 'wiki_resolve',
    description:
      '查当前知识库已发布的事实与来源。默认统一库。指定 owner 为绑定 ID 可查单源。仅在用户要求推断时传 inferences。默认返回相关片段。用 page 传页面 id 展开正文，offset 传 next 续读。检索结果是候选材料，答复前核对问题与证据范围。',
    parameters: {
      type: 'object',
      properties: {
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
