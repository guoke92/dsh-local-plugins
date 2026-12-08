import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/entry-v2.js'
import { createMemoryTable } from '../src/index.js'

function stubCtx() {
  const registered = []
  const tables = new Map()
  const table = (n) => {
    if (!tables.has(n)) tables.set(n, createMemoryTable())
    return tables.get(n)
  }
  const provided = new Map()
  const stub = {
    registered,
    provided,
    logger: { error: () => {} },
    // 真 fiber 里 effect 立即执行并保留 disposer；stub 保持同样的「立刻生效」语义。
    // ctx.inject 用于可选依赖：立即以「服务已就绪」的 scope 执行回调，
    // 让测试不必模拟真实的加载顺序。
    // 真 inject 的 scope 会把注入的服务挂成属性；这里把 commands 一并给出。
    inject: (names, callback) => {
      // 真 Cordis 的 ctx.inject 是异步的：等服务就绪后才执行回调。
      // stub 也延迟到当前同步段结束，测试里对 get 的覆盖才来得及生效。
      queueMicrotask(() => {
        // 与真 Cordis 一致：只有当列出的服务都可用时才执行回调。
        const scope = { ...stub }
        for (const name of names) {
          if (stub.get(name) === undefined) return
          Object.defineProperty(scope, name, { get: () => stub.get(name), enumerable: true })
        }
        callback(scope)
      })
    },
    effect: (fn) => { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    provide: (key, value) => { provided.set(key, value); return () => { provided.delete(key) } },
    get: (key) => provided.get(key),
    storageDomain: { open: async () => ({ table, close: async () => {} }) },
    tools: { register: (def) => { registered.push(def); return () => {} } },
  }
  return stub
}
const exec = (ctx, name, args) => ctx.registered.find((t) => t.name === name).execute(args)
const dec = (over = {}) => ({ schemaVersion: 1, action: 'new', slug: 'entity/ca_fee_order', pageType: 'entity', confidence: 0.92, rationale: '注释覆盖', evidenceRefs: ['raw_abc123'], body: '# ca_fee_order\n\n订单表。', ...over })

// apply 现在直接 await 存储：返回后工具面已注册，服务由 ctx.provide 暴露。
async function open(ctx) {
  await apply(ctx)
  const api = ctx.get('localWiki')
  await api.createBase({ name: '测试', description: '' })
  return api
}

async function withMaterial(ctx) {
  const api = await open(ctx)
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order.amount', datasourceId: 1,
    content: 'ca_fee_order.amount', evidence: {},
  }])
  return stored.ids[0]
}

test('the model sees wiki read tools, material tools, collect, and one gated decision writer', async () => {
  const ctx = stubCtx()
  await apply(ctx)
  const names = ctx.registered.map((t) => t.name).sort()
  assert.deepEqual(names, [
    'wiki_apply_decision', 'wiki_collect', 'wiki_collect_l0', 'wiki_compile', 'wiki_corroborate_apply',
    'wiki_coverage', 'wiki_evidence_brief', 'wiki_extract_commit', 'wiki_extract_seal', 'wiki_extract_unseal',
    'wiki_get_material', 'wiki_graph_expand', 'wiki_ingest_code', 'wiki_ingest_doc', 'wiki_list_materials',
    'wiki_list_pipeline_materials', 'wiki_note_no_model', 'wiki_outline', 'wiki_pipeline_finish',
    'wiki_pipeline_report', 'wiki_project_technical', 'wiki_read_page', 'wiki_resolve', 'wiki_search',
  ])
})

test('apply_decision rejects evidence that is not a stored material', async () => {
  const ctx = stubCtx()
  await open(ctx)
  const out = JSON.parse(await exec(ctx, 'wiki_apply_decision', { decision: dec() }))
  assert.equal(out.outcome, 'rejected')
  assert.match(out.reason, /unknown evidence refs: raw_abc123/)
  assert.equal(JSON.parse(await exec(ctx, 'wiki_outline', {})), '')
})

test('apply_decision rejects an invalid decision and writes nothing', async () => {
  const ctx = stubCtx()
  await open(ctx)
  const out = JSON.parse(await exec(ctx, 'wiki_apply_decision', { decision: dec({ slug: 'Bad Name' }) }))
  assert.match(out.error, /decision invalid/)
  assert.equal(JSON.parse(await exec(ctx, 'wiki_outline', {})), '')
})

test('a high-confidence model decision publishes and becomes readable', async () => {
  const ctx = stubCtx()
  const id = await withMaterial(ctx)
  const r = JSON.parse(await exec(ctx, 'wiki_apply_decision', { decision: dec({ evidenceRefs: [id] }) }))
  assert.equal(r.outcome, 'published')
  const page = JSON.parse(await exec(ctx, 'wiki_read_page', { slug: 'entity/ca_fee_order' }))
  assert.equal(page.status, 'published')
  assert.equal(page.version, 1)
})

test('a mid-confidence model decision lands as a draft only', async () => {
  const ctx = stubCtx()
  const id = await withMaterial(ctx)
  const r = JSON.parse(await exec(ctx, 'wiki_apply_decision', { decision: dec({ confidence: 0.6, evidenceRefs: [id] }) }))
  assert.equal(r.outcome, 'draft')
  const page = JSON.parse(await exec(ctx, 'wiki_read_page', { slug: 'entity/ca_fee_order' }))
  assert.equal(page.status, 'draft_only')
})

test('accepting a delete proposal does not remove the page', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order.amount', datasourceId: 1,
    content: 'ca_fee_order.amount', evidence: {},
  }])
  const id = stored.ids[0]
  await exec(ctx, 'wiki_apply_decision', { decision: dec({ evidenceRefs: [id] }) })
  await exec(ctx, 'wiki_apply_decision', { decision: { schemaVersion: 1, action: 'delete', slug: 'entity/ca_fee_order', confidence: 0.95, rationale: '下线', evidenceRefs: [id], body: null } })
  const proposal = (await api.proposals()).find((item) => item.kind === 'delete')
  await api.resolveProposal(proposal.id, 'accepted')
  assert.equal(JSON.parse(await exec(ctx, 'wiki_read_page', { slug: 'entity/ca_fee_order' })).status, 'published')
  assert.equal((await api.proposals()).find((item) => item.id === proposal.id).status, 'accepted')
})

test('a model delete decision creates a proposal and never removes the page', async () => {
  const ctx = stubCtx()
  const id = await withMaterial(ctx)
  await exec(ctx, 'wiki_apply_decision', { decision: dec({ evidenceRefs: [id] }) })
  const d = JSON.parse(await exec(ctx, 'wiki_apply_decision', { decision: { schemaVersion: 1, action: 'delete', slug: 'entity/ca_fee_order', confidence: 0.95, rationale: '下线', evidenceRefs: [id], body: null } }))
  assert.equal(d.outcome, 'proposal')
  assert.equal(JSON.parse(await exec(ctx, 'wiki_read_page', { slug: 'entity/ca_fee_order' })).status, 'published')
})

test('thresholds come from config and a bad config fails at load', async () => {
  const { resolveConfig } = await import('../src/config.js')
  assert.deepEqual(resolveConfig({}), { autoPublishThreshold: 0.85, draftThreshold: 0.5 })
  assert.throws(() => resolveConfig({ draftThreshold: 0.9, autoPublishThreshold: 0.5 }), /must not exceed/)
  assert.throws(() => resolveConfig({ autoPublishThreshold: 2 }), /must be a number in/)
  assert.throws(() => resolveConfig({ draftThreshold: -1 }), /must be a number in/)
})
