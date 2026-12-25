import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, compileBatch, enginesFor } from '../src/entry-v2.js'
import { createMemoryTable } from '../src/index.js'
import { COLLECT_LEAD_TOOL_ALLOW, COMPILE_LEAD_TOOL_ALLOW, clearPipelineBinding, setPipelineBinding } from '../src/pipeline-lead.js'
import { apply as applyLeadTools } from '../src/lead-tools.js'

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
const exec = (ctx, name, args, invocation) => ctx.registered.find((t) => t.name === name).execute(args, invocation)
const dec = (over = {}) => ({ schemaVersion: 1, action: 'new', slug: 'entity/ca_fee_order', pageType: 'entity', confidence: 0.92, rationale: '注释覆盖', evidenceRefs: ['raw_abc123'], body: '# ca_fee_order\n\n订单表。', ...over })

// apply 现在直接 await 存储：返回后工具面已注册，服务由 ctx.provide 暴露。
async function open(ctx) {
  await apply(ctx)
  const api = ctx.get('localWiki')
  await api.createBase({ name: '测试', description: '' })
  return api
}

async function kbId(ctx) {
  return (await ctx.get('localWiki').bases())[0].id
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
    'collect_commit_code', 'collect_commit_doc', 'collect_correct', 'collect_count_rows',
    'collect_evidence', 'collect_extract_commit', 'collect_finish', 'collect_inspect', 'collect_list_files',
    'collect_load_pack', 'collect_materials', 'collect_measure_link', 'collect_organize', 'collect_pass_check', 'collect_pass_table', 'collect_profile_column', 'collect_read',
    'collect_read_domain', 'collect_read_file', 'collect_read_structure', 'collect_report', 'collect_sample_table', 'collect_scan_catalog',
    'ingest_code', 'ingest_doc',
    'wiki_apply_decision', 'wiki_collect_more', 'wiki_compile', 'wiki_corroborate_apply', 'wiki_coverage', 'wiki_extracts',
    'wiki_get_material', 'wiki_graph_expand', 'wiki_inspect', 'wiki_keep_page', 'wiki_list_materials', 'wiki_organization', 'wiki_outline', 'wiki_pass_check', 'wiki_pass_identity',
    'wiki_pipeline_finish', 'wiki_pipeline_report', 'wiki_project_technical', 'wiki_read_page', 'wiki_record_gap', 'wiki_resolve', 'wiki_search',
  ])
})

test('apply_decision rejects evidence that is not a stored material', async () => {
  const ctx = stubCtx()
  await open(ctx)
  const knowledgeBaseId = await kbId(ctx)
  const out = JSON.parse(await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: dec() }))
  assert.equal(out.outcome, 'rejected')
  assert.match(out.reason, /unknown evidence refs: raw_abc123/)
  assert.equal(JSON.parse(await exec(ctx, 'wiki_outline', { knowledgeBaseId })), '')
})

test('apply_decision rejects an invalid decision and writes nothing', async () => {
  const ctx = stubCtx()
  await open(ctx)
  const knowledgeBaseId = await kbId(ctx)
  const out = JSON.parse(await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: dec({ slug: 'Bad Name' }) }))
  assert.match(out.error, /decision invalid/)
  assert.equal(JSON.parse(await exec(ctx, 'wiki_outline', { knowledgeBaseId })), '')
})

test('a high-confidence model decision publishes and becomes readable', async () => {
  const ctx = stubCtx()
  const id = await withMaterial(ctx)
  const knowledgeBaseId = await kbId(ctx)
  const r = JSON.parse(await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: dec({ evidenceRefs: [id] }) }))
  assert.equal(r.outcome, 'published')
  const page = JSON.parse(await exec(ctx, 'wiki_read_page', { knowledgeBaseId, slug: 'entity/ca_fee_order' }))
  assert.equal(page.status, 'published')
  assert.equal(page.version, 1)
})

test('a mid-confidence model decision lands as a draft only', async () => {
  const ctx = stubCtx()
  const id = await withMaterial(ctx)
  const knowledgeBaseId = await kbId(ctx)
  const r = JSON.parse(await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: dec({ confidence: 0.6, evidenceRefs: [id] }) }))
  assert.equal(r.outcome, 'draft')
  const page = JSON.parse(await exec(ctx, 'wiki_read_page', { knowledgeBaseId, slug: 'entity/ca_fee_order' }))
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
  const knowledgeBaseId = (await api.bases())[0].id
  await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: dec({ evidenceRefs: [id] }) })
  await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: { schemaVersion: 1, action: 'delete', slug: 'entity/ca_fee_order', confidence: 0.95, rationale: '下线', evidenceRefs: [id], body: null } })
  const proposal = (await api.proposals()).find((item) => item.kind === 'delete')
  await api.resolveProposal(proposal.id, 'accepted')
  assert.equal(JSON.parse(await exec(ctx, 'wiki_read_page', { knowledgeBaseId, slug: 'entity/ca_fee_order' })).status, 'published')
  assert.equal((await api.proposals()).find((item) => item.id === proposal.id).status, 'accepted')
})

test('a model delete decision creates a proposal and never removes the page', async () => {
  const ctx = stubCtx()
  const id = await withMaterial(ctx)
  const knowledgeBaseId = await kbId(ctx)
  await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: dec({ evidenceRefs: [id] }) })
  const d = JSON.parse(await exec(ctx, 'wiki_apply_decision', { knowledgeBaseId, decision: { schemaVersion: 1, action: 'delete', slug: 'entity/ca_fee_order', confidence: 0.95, rationale: '下线', evidenceRefs: [id], body: null } }))
  assert.equal(d.outcome, 'proposal')
  assert.equal(JSON.parse(await exec(ctx, 'wiki_read_page', { knowledgeBaseId, slug: 'entity/ca_fee_order' })).status, 'published')
})

test('compile batch keeps bound sources and drops a detached datasource', () => {
  const rows = compileBatch({ datasourceIds: [7] }, [
    { id: 'db', sourceType: 'db', datasourceId: 7 },
    { id: 'gone', sourceType: 'db', datasourceId: 3 },
    { id: 'talk', sourceType: 'conversation', datasourceId: null },
    { id: 'code', sourceType: 'code' },
    { id: 'blank', sourceType: 'db', datasourceId: null },
  ])
  assert.deepEqual(rows.map((item) => item.id), ['db', 'talk', 'code'])
})

test('engine notes ignore a missing datasource id', async () => {
  const ctx = { get: () => ({ list: async () => [{ id: 7, type: 'mysql' }, { id: 0, type: 'postgresql' }] }) }
  const engines = await enginesFor(ctx, [
    { datasourceId: null },
    { datasourceId: 7 },
    { datasourceId: 0 },
  ])
  assert.deepEqual(engines, ['mysql'])
})

test('wiki tools use the bound knowledge base and reject a missing or foreign id', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const first = (await api.bases())[0]
  const second = await api.createBase({ name: '另一个', description: '' })
  await api.setFocus(second.id)
  const missing = JSON.parse(await exec(ctx, 'wiki_outline', {}))
  assert.match(missing.error, /knowledgeBaseId is required/)
  setPipelineBinding({ sessionId: 'wiki-compile-1', task: { id: 'task-1', knowledgeBaseId: first.id }, finish() {}, fail() {} })
  const outlined = JSON.parse(await exec(ctx, 'wiki_outline', {}, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(outlined, '')
  const mismatched = JSON.parse(await exec(ctx, 'wiki_search', { query: '订单', knowledgeBaseId: second.id }, { agent: { id: 'wiki-compile-1' } }))
  assert.match(mismatched.error, /knowledge base mismatch/)
  clearPipelineBinding({ id: 'task-1' })
})

test('collect writes must cite a quote that is in the material', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const stored = await api.captureAll([{
    sourceType: 'db',
    sourceRef: 'db:ds1/ca_fee_order',
    datasourceId: 1,
    content: '订单状态 PAID',
    evidence: { kind: 'db.table', table: 'ca_fee_order' },
    assertions: [{ key: 'column:order_status', kind: 'column', stance: 'observed', payload: { name: 'order_status' } }],
  }])
  const id = stored.ids[0]
  const node = {
    id: 'n1', kind: 'concept', title: '订单状态', support: 'direct', confidence: 0.8,
    evidenceAnchors: [{ assertionKey: 'column:order_status' }],
  }
  const missing = JSON.parse(await exec(ctx, 'collect_extract_commit', { materialId: id, nodes: [node] }))
  assert.match(missing.error, /locator and quote/)
  const absent = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [{ ...node, evidenceAnchors: [{ locator: 'ca_fee_order.order_status', quote: '不在正文里' }] }],
  }))
  assert.match(absent.error, /not in material content/)
  const corrected = JSON.parse(await exec(ctx, 'collect_correct', {
    materialId: id,
    corrections: [{ key: 'column:order_status', reason: '注释与取值不符', locator: 'ca_fee_order.order_status', quote: '订单状态 PAID' }],
  }))
  assert.deepEqual(corrected.retracted, ['column:order_status'])
  const saved = JSON.parse(await exec(ctx, 'wiki_get_material', { id }))
  const rejected = (saved.assertions ?? []).find((item) => item.key === 'column:order_status')
  assert.equal(rejected?.stance, 'rejected')
  const slice = JSON.parse(await exec(ctx, 'wiki_get_material', { id, offset: 0, limit: 8 }))
  assert.equal(typeof slice.text, 'string')
  assert.equal(slice.offset, 0)
})

test('collect and compile leads see disjoint tool sets with their own prefixes', async () => {
  const ctx = stubCtx()
  await apply(ctx)
  const names = new Set(ctx.registered.map((item) => item.name))
  for (const name of COLLECT_LEAD_TOOL_ALLOW) {
    assert.equal(name.startsWith('collect_'), true, name)
    assert.equal(names.has(name), true, name)
  }
  for (const name of COMPILE_LEAD_TOOL_ALLOW) {
    assert.equal(name.startsWith('wiki_'), true, name)
    assert.equal(names.has(name), true, name)
  }
  const overlap = COLLECT_LEAD_TOOL_ALLOW.filter((name) => COMPILE_LEAD_TOOL_ALLOW.includes(name))
  assert.deepEqual(overlap, [])
  const restricted = []
  applyLeadTools({
    effect: (fn) => fn(),
    tools: { restrict: (filter) => { restricted.push(filter); return () => {} } },
  }, { kind: 'collect' })
  assert.deepEqual(restricted[0].allow, [...COLLECT_LEAD_TOOL_ALLOW])
  assert.throws(() => applyLeadTools({ effect: (fn) => fn(), tools: { restrict() {} } }, {}), /config\.kind/)
})

test('lead allow-list waits until inherited tool names exist', () => {
  const restricted = []
  let seen = 0
  let listener = null
  const ctx = {
    effect: (fn) => fn(),
    on(name, fn) {
      assert.equal(name, 'tools/change')
      listener = fn
      return () => { listener = null }
    },
    tools: {
      restrict(filter) {
        seen += 1
        if (seen === 1) {
          throw new Error('tools.restrict() names unknown inherited tools "collect_report"; known inherited tools: team_task_list')
        }
        restricted.push(filter)
        listener?.()
        return () => {}
      },
    },
  }
  assert.doesNotThrow(() => applyLeadTools(ctx, { kind: 'collect' }))
  assert.equal(restricted.length, 0)
  listener()
  assert.equal(seen, 2)
  assert.deepEqual(restricted.map((filter) => filter.allow), [[...COLLECT_LEAD_TOOL_ALLOW]])
  assert.equal(listener, null)
  assert.throws(() => applyLeadTools({
    effect: (fn) => fn(),
    tools: { restrict() { throw new Error('tools.restrict() requires a scoped context') } },
  }, { kind: 'compile' }), /scoped context/)
})

test('collect_finish does not settle a compile task', async () => {
  const ctx = stubCtx()
  await apply(ctx)
  const task = { id: 'job_compile', kind: 'compile', status: 'running', knowledgeBaseId: 'kb', gate: async () => {} }
  let finished = 0
  setPipelineBinding({
    task,
    sessionId: 'wiki-compile-1',
    finish() { finished += 1 },
    fail() {},
  })
  const execAgent = { agent: { id: 'wiki-compile-1' } }
  const wrong = JSON.parse(await exec(ctx, 'collect_finish', { status: 'done_partial' }, execAgent))
  assert.equal(wrong.ok, false)
  assert.equal(wrong.reason, 'not a collect task')
  assert.equal(finished, 0)
  const right = JSON.parse(await exec(ctx, 'wiki_pipeline_finish', { status: 'done_partial' }, execAgent))
  assert.equal(right.ok, true)
  assert.equal(right.status, 'done')
  assert.equal(finished, 1)
  clearPipelineBinding(task)
})

test('collect_finish keeps done when the summary object also has a status field', async () => {
  const ctx = stubCtx()
  await apply(ctx)
  const task = { id: 'job_collect', kind: 'collect', status: 'running', knowledgeBaseId: 'kb', leadPhase: 'check', gate: async () => {} }
  let payload = null
  setPipelineBinding({
    task,
    sessionId: 'wiki-collect-1',
    finish(value) { payload = value },
    fail() {},
  })
  const result = JSON.parse(await exec(ctx, 'collect_finish', {
    status: 'done',
    result: { materials: 1, status: 'complete', ledger: { nodes: 21 } },
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(result.status, 'done')
  assert.equal(result.materials, 1)
  assert.equal(payload.status, 'done')
  assert.equal(payload.ledger.nodes, 21)
  clearPipelineBinding(task)
})

test('thresholds come from config and a bad config fails at load', async () => {
  const { resolveConfig } = await import('../src/config.js')
  assert.deepEqual(resolveConfig({}), { autoPublishThreshold: 0.85, draftThreshold: 0.5 })
  assert.throws(() => resolveConfig({ draftThreshold: 0.9, autoPublishThreshold: 0.5 }), /must not exceed/)
  assert.throws(() => resolveConfig({ autoPublishThreshold: 2 }), /must be a number in/)
  assert.throws(() => resolveConfig({ draftThreshold: -1 }), /must be a number in/)
})
