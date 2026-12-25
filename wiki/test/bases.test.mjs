import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectTables, createWikiService } from '../src/service.js'
import { attachDatasourceCopies, datasourceCopyForBase, dropOrphanDatasourceCopies, isolateKnowledgeDatasources } from '../src/isolate-datasources.js'
import { baseRecord } from '../src/domain.js'
import { dispatchWiki } from '../src/panel.js'
import { createMemoryTable, createWikiStore, relocateOwnedKeys } from '../src/store.js'
import { applyDecisions } from '../src/apply.js'

function domain() {
  const tables = new Map()
  return {
    table(name) {
      if (!tables.has(name)) tables.set(name, createMemoryTable())
      return tables.get(name)
    },
  }
}

test('a knowledge base keeps its parent session when renamed', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  assert.equal(base.parentSessionId, undefined)
  const bound = await svc.bases.update(base.id, { parentSessionId: 'session-kb' })
  assert.equal(bound.parentSessionId, 'session-kb')
  const renamed = await svc.bases.update(bound.id, { name: '订单库' })
  assert.equal(renamed.name, '订单库')
  assert.equal(renamed.parentSessionId, 'session-kb')
  assert.equal(baseRecord.parse(renamed).parentSessionId, 'session-kb')
})

test('a knowledge base binds selected datasources and hides the others', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单', description: '费用' })
  await svc.bases.bind(base.id, 1)
  const bound = svc.requireBound(base.id, 1)
  assert.deepEqual(bound.datasourceIds, [1])
  assert.throws(() => svc.requireBound(base.id, 2), /not bound/)
  const unbound = await svc.bases.unbind(base.id, 1)
  assert.deepEqual(unbound.datasourceIds, [])
})

test('unowned pages and materials are not promoted into a knowledge base', async () => {
  const svc = createWikiService({ domain: domain() })
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order.amount', datasourceId: 1,
    content: '金额列', evidence: {},
  })
  await svc.decide({
    schemaVersion: 1, action: 'new', slug: 'concept/amount', pageType: 'concept',
    confidence: 0.9, rationale: '已测量', evidenceRefs: [svc.materials.list()[0].id],
    body: '# amount\n\n金额列。',
  }, { source: 'user', decisionId: 'dec_legacy' })
  const created = await svc.bases.create({ name: '新库' })
  assert.equal(await svc.adoptLegacy(), null)
  assert.equal(svc.bases.list().length, 1)
  assert.equal(svc.page('concept/amount', created.id), null)
  assert.equal(svc.pages(created.id).length, 0)
  const cleaned = await svc.reconcileOrphans()
  assert.ok(cleaned.materials >= 1)
  assert.ok(cleaned.pages >= 1)
  assert.equal(svc.materials.list().length, 0)
  assert.equal(svc.pages().length, 0)
  assert.equal(svc.bases.get(created.id).name, '新库')
})

test('owned bare page keys move under the knowledge base', async () => {
  const pages = createMemoryTable()
  const revisions = createMemoryTable()
  await pages.put('entity/orders', { slug: 'entity/orders', knowledgeBaseId: 'kb_a', title: 'A' })
  await revisions.put('entity/orders@1', { slug: 'entity/orders', version: 1, knowledgeBaseId: 'kb_a', snapshot: { body: 'a' } })
  const store = createWikiStore({
    pages, proposals: createMemoryTable(), revisions, logTable: createMemoryTable(),
    now: () => 't',
  })
  assert.equal(store.pages.get('entity/orders'), undefined)
  await relocateOwnedKeys(pages, revisions)
  assert.equal(pages.get('entity/orders'), undefined)
  assert.equal(store.pages.get('entity/orders', 'kb_a').title, 'A')
  assert.equal(store.revisions.get('entity/orders', 1, 'kb_a').body, 'a')
  await store.pages.put('entity/orders', { slug: 'entity/orders', knowledgeBaseId: 'kb_b', title: 'B' })
  assert.equal(store.pages.get('entity/orders', 'kb_a').title, 'A')
  assert.equal(store.pages.get('entity/orders', 'kb_b').title, 'B')
})

test('compile stays inside the selected knowledge base', async () => {
  const svc = createWikiService({ domain: domain() })
  const orders = await svc.bases.create({ name: '订单' })
  const customers = await svc.bases.create({ name: '客户' })
  const table = {
    kind: 'db.table', table: 'orders', comment: null, rowCount: 2, sampleRows: 2, sampleMode: 'physical-prefix',
    primaryKey: ['id'], indexes: [], declaredForeignKeys: [], relations: [], terms: [],
    columns: [{
      name: 'amount', dataType: 'decimal(10,2)', nullable: true, defaultValue: null, comment: '金额',
      role: 'measure', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: 2,
      domain: { kind: 'range', min: '1', max: '2' }, dictionary: false,
    }],
  }
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/orders', datasourceId: 1, knowledgeBaseId: orders.id,
    content: '订单金额', evidence: table,
  })
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/orders', datasourceId: 1, knowledgeBaseId: customers.id,
    content: '客户侧订单', evidence: table,
  })
  const result = await svc.compile({ knowledgeBaseId: orders.id })
  assert.equal(result.decided, 1)
  assert.equal(svc.pages(orders.id).length, 0)
  assert.equal(svc.pages(customers.id).length, 0)
  assert.equal(svc.listCanonical(orders.id).length > 0, true)
  assert.equal(svc.listCanonical(customers.id).length, 0)
  assert.equal(svc.listMaterials(customers.id)[0].status, 'captured')
  const second = await svc.compile({ knowledgeBaseId: customers.id })
  assert.equal(second.decided, 1)
  assert.equal(svc.listCanonical(orders.id).every((row) => row.knowledgeBaseId === orders.id), true)
  assert.equal(svc.listCanonical(customers.id).every((row) => row.knowledgeBaseId === customers.id), true)
  assert.equal(svc.listCanonical(orders.id).length, svc.listCanonical(customers.id).length)
})

test('a rejected decision in a batch writes no page', async () => {
  const store = createWikiStore({
    pages: createMemoryTable(),
    proposals: createMemoryTable(),
    revisions: createMemoryTable(),
    logTable: createMemoryTable(),
    now: () => '2026-01-01T00:00:00.000Z',
  })
  const env = {
    pages: store.pages,
    proposals: store.proposals,
    revisions: store.revisions,
    log: store.log,
    now: () => '2026-01-01T00:00:00.000Z',
    knowledgeBaseId: 'kb_a',
  }
  const result = await applyDecisions([
    {
      schemaVersion: 1, action: 'new', slug: 'entity/orders', pageType: 'entity',
      confidence: 0.95, rationale: '表', evidenceRefs: ['m1'], body: '# orders\n\n订单。',
    },
    {
      schemaVersion: 1, action: 'new', slug: 'Not A Slug', pageType: 'entity',
      confidence: 0.95, rationale: '坏', evidenceRefs: ['m1'], body: '# x\n\n坏。',
    },
  ], env)
  assert.equal(result.rejected.outcome, 'rejected')
  assert.equal(store.pages.list().length, 0)
  assert.equal(store.proposals.list().length, 0)
})

test('shared datasource bindings become private copies and deletion keeps the other base', async () => {
  const svc = createWikiService({ domain: domain() })
  const left = await svc.bases.create({ name: '甲' })
  const right = await svc.bases.create({ name: '乙' })
  await svc.bases.bind(left.id, 1)
  await svc.bases.bind(right.id, 1)
  await svc.bases.setScope(left.id, 1, ['db.orders'])
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:1/orders', datasourceId: 1, knowledgeBaseId: left.id,
    content: '甲的订单', evidence: {},
  })
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:1/orders', datasourceId: 1, knowledgeBaseId: right.id,
    content: '乙的订单', evidence: {},
  })
  const rows = new Map([[1, { id: 1, name: '平台库' }]])
  let next = 2
  const datasource = {
    get: async (id) => rows.get(Number(id)) ?? null,
    list: async () => [...rows.values()],
    clone: async (id, opts) => {
      const copy = { id: next++, name: rows.get(Number(id)).name, ownerBaseId: opts.ownerBaseId, clonedFrom: rows.get(Number(id)).clonedFrom ?? Number(id) }
      rows.set(copy.id, copy)
      return copy
    },
  }
  const isolated = await isolateKnowledgeDatasources(svc, datasource)
  assert.equal(isolated.cloned, 2)
  const leftIds = svc.bases.get(left.id).datasourceIds
  const rightIds = svc.bases.get(right.id).datasourceIds
  assert.equal(leftIds.length, 1)
  assert.equal(rightIds.length, 1)
  assert.notEqual(leftIds[0], rightIds[0])
  assert.deepEqual(svc.bases.get(left.id).scopes[String(leftIds[0])].tables, ['db.orders'])
  assert.equal(svc.listMaterials(left.id)[0].datasourceId, leftIds[0])
  assert.equal(svc.listMaterials(right.id)[0].datasourceId, rightIds[0])
  const again = await datasourceCopyForBase(datasource, left.id, 1)
  assert.equal(again.id, leftIds[0])
  await svc.bases.remove(left.id)
  assert.equal(svc.bases.list().some((base) => base.id === left.id), false)
  assert.equal(svc.listMaterials(left.id).length, 0)
  assert.equal(svc.listMaterials(right.id).length, 1)
  assert.equal(svc.listMaterials(right.id)[0].content, '乙的订单')
})

test('panel summary counts only the bound base', async () => {
  const svc = createWikiService({ domain: domain() })
  const api = {
    bases: () => svc.bases.list(),
    pages: (id) => svc.pages(id),
    listMaterials: (id) => svc.listMaterials(id),
    createBase: (input) => svc.bases.create(input),
    updateBase: (id, patch) => svc.bases.update(id, patch),
    removeBase: (id) => svc.bases.remove(id),
    bindDatasource: (id, datasourceId) => svc.bases.bind(id, datasourceId),
    unbindDatasource: (id, datasourceId) => svc.bases.unbind(id, datasourceId),
  }
  await dispatchWiki(api, { op: 'baseCreate', name: '订单' })
  const listed = await dispatchWiki(api, { op: 'bases' })
  assert.equal(listed.bases.length, 1)
  assert.equal(listed.bases[0].pageCount, 0)
  const bound = await dispatchWiki(api, { op: 'bind', id: listed.bases[0].id, datasourceId: 3 })
  assert.deepEqual(bound.base.datasourceIds, [3])
})

test('accepting a relation review publishes its page', async () => {
  const svc = createWikiService({ domain: domain() })
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/orders', datasourceId: 1,
    content: '订单', evidence: {},
  })
  const materialId = svc.materials.list()[0].id
  const slug = 'concept/orders_project_company_link'
  const body = '# orders.project_id → company.id\n\n关联。\n'
  const decided = await svc.decide({
    schemaVersion: 1, action: 'new', slug, pageType: 'concept',
    confidence: 0.6, rationale: '包含率未达到外键阈值', evidenceRefs: [materialId], body,
    review: {
      reasons: ['采样'],
      brief: '## 要判断的事\n\n请确认是不是同一个编号',
      publish: {
        schemaVersion: 1, action: 'new', slug, pageType: 'concept',
        confidence: 0.95, rationale: '包含率未达到外键阈值', evidenceRefs: [materialId], body,
      },
    },
  }, { source: 'pipeline', decisionId: 'dec_review' })
  assert.equal(decided.outcome, 'proposal')
  assert.equal(svc.pages().length, 0)
  const proposal = svc.proposals().find((item) => item.slug === slug)
  assert.match(proposal.brief, /要判断的事/)
  const accepted = await svc.resolveProposal(proposal.id, 'accepted')
  assert.equal(accepted.status, 'accepted')
  assert.equal(svc.pages()[0].slug, slug)
  assert.match(svc.pages()[0].published.body, /关联/)
})

test('collect outcome stays on the knowledge base and leaves the binding', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.bases.bind(base.id, 3)
  const noted = await svc.bases.noteCollect(base.id, 3, { state: 'done', error: null })
  assert.equal(noted.collects['3'].state, 'done')
  const partial = await svc.bases.noteCollect(base.id, 3, { state: 'partial', error: 'lead_finished_without_model_extract' })
  assert.equal(partial.collects['3'].state, 'partial')
  assert.equal(partial.collects['3'].error, 'lead_finished_without_model_extract')
  const scoped = await svc.bases.setScope(base.id, 3, ['app.orders'])
  assert.equal(scoped.collects['3'].state, 'partial')
  const cleared = await svc.bases.unbind(base.id, 3)
  assert.equal(cleared.collects['3'], undefined)
})

test('scope is stored on the binding and cleared when unbound', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await assert.rejects(() => svc.bases.setScope(base.id, 2, ['app.orders']), /not bound/)
  await svc.bases.bind(base.id, 2)
  const scoped = await svc.bases.setScope(base.id, 2, ['app.orders', 'app.orders', 'bad name'])
  assert.deepEqual(scoped.scopes['2'].tables, ['app.orders'])
  assert.deepEqual(collectTables(scoped, 2, null), ['app.orders'])
  assert.deepEqual(collectTables(scoped, 2, ['billing.invoices']), ['billing.invoices'])
  const cleared = await svc.bases.unbind(base.id, 2)
  assert.equal(cleared.scopes['2'], undefined)
  assert.equal(collectTables(cleared, 2, null), null)
  assert.deepEqual(collectTables(cleared, 2, null, ['app.keep']), ['app.keep'])
  assert.equal(collectTables(cleared, 2, null, []), null)
  assert.deepEqual(collectTables(scoped, 2, null, ['other.t']), ['app.orders'])
})

test('a knowledge base can be the default and the focused base independently of table count', async () => {
  const svc = createWikiService({ domain: domain() })
  const first = await svc.bases.create({ name: '订单' })
  assert.equal(first.isDefault, true)
  assert.equal(first.focused, true)
  assert.equal(baseRecord.parse(first).isDefault, true)
  const second = await svc.bases.create({ name: '客户' })
  assert.equal(second.isDefault, undefined)
  const marked = await svc.bases.setDefault(second.id)
  assert.equal(marked.isDefault, true)
  assert.equal(svc.bases.get(first.id).isDefault, undefined)
  assert.equal(svc.resolveBase().id, first.id)
  await svc.bases.setFocus(second.id)
  assert.equal(svc.resolveBase().id, second.id)
  assert.equal(svc.resolveBase(first.id).id, first.id)
  const many = Array.from({ length: 401 }, (_, index) => `app.t${index}`)
  await svc.bases.bind(first.id, 2)
  const wide = await svc.bases.setScope(first.id, 2, many)
  assert.equal(wide.scopes['2'].tables.length, 401)
  assert.equal(baseRecord.parse(wide).scopes['2'].tables.length, 401)
  assert.equal(svc.bases.get(first.id).isDefault, undefined)
})

function memoryDatasource(seed) {
  const rows = new Map(seed.map((row) => [row.id, row]))
  let next = Math.max(...seed.map((row) => row.id)) + 1
  return {
    rows,
    get: async (id) => rows.get(Number(id)) ?? null,
    list: async () => [...rows.values()],
    remove: async (id) => { rows.delete(Number(id)) },
    clone: async (id, opts) => {
      const source = rows.get(Number(id))
      const copy = {
        id: next++,
        name: source.name,
        ownerBaseId: opts.ownerBaseId,
        clonedFrom: source.clonedFrom ?? source.id,
        ...(source.scope ? { scope: source.scope } : {}),
      }
      rows.set(copy.id, copy)
      return copy
    },
  }
}

test('a new knowledge base keeps copies, and deleting it drops those copies without the template', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  const datasource = memoryDatasource([{ id: 1, name: '平台库' }])
  const attached = await attachDatasourceCopies(svc, datasource, base.id, [
    { datasourceId: 1, tables: ['app.orders'] },
  ])
  assert.deepEqual(attached.base.datasourceIds, [attached.copies['1']])
  assert.notEqual(attached.copies['1'], 1)
  assert.deepEqual(attached.base.scopes[String(attached.copies['1'])].tables, ['app.orders'])
  assert.equal(datasource.rows.get(1).ownerBaseId, undefined)
  await svc.bases.remove(base.id)
  const dropped = await dropOrphanDatasourceCopies(svc, datasource)
  assert.equal(dropped.removed, 1)
  assert.equal(datasource.rows.has(1), true)
  assert.equal(datasource.rows.has(attached.copies['1']), false)
  const again = await svc.bases.create({ name: '下一库' })
  assert.equal(svc.pages(again.id).length, 0)
  assert.equal(svc.listMaterials(again.id).length, 0)
})

test('an empty binding table list keeps the copy default scope', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  const datasource = memoryDatasource([{ id: 1, name: '平台库', scope: { tables: ['shop.orders'] } }])
  const attached = await attachDatasourceCopies(svc, datasource, base.id, [
    { datasourceId: 1, tables: [] },
  ])
  assert.deepEqual(attached.base.scopes[String(attached.copies['1'])].tables, ['shop.orders'])
})

test('unbinding a copy removes its materials and the pages that only cite them', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  const other = await svc.bases.create({ name: '客户' })
  await svc.bases.bind(base.id, 2)
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:2/orders', datasourceId: 2, knowledgeBaseId: base.id,
    content: '订单', evidence: {},
  })
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:2/customers', datasourceId: 2, knowledgeBaseId: other.id,
    content: '客户', evidence: {},
  })
  await svc.decide({
    schemaVersion: 1, action: 'new', slug: 'entity/orders', pageType: 'entity',
    confidence: 0.95, rationale: '表', evidenceRefs: [captured.id], body: '# orders\n\n订单。\n',
  }, { source: 'pipeline', decisionId: 'dec_orders', knowledgeBaseId: base.id })
  assert.equal(svc.page('entity/orders', other.id), null)
  const cleared = await svc.bases.unbind(base.id, 2)
  assert.deepEqual(cleared.datasourceIds, [])
  assert.equal(svc.listMaterials(base.id).length, 0)
  assert.equal(svc.pages(base.id).length, 0)
  assert.equal(svc.listMaterials(other.id).length, 1)
})

test('removing a knowledge base clears its completion marks', async () => {
  // 回归：marks 按知识库记录，删除知识库时若不清理，
  // 侧栏会永远挂着一个点不掉的角标（对应的知识库已不存在）。
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.marks.replace([{
    key: `${base.id}:wiki`, knowledgeBaseId: base.id, slot: 'wiki',
    count: 3, tone: 'ok', taskId: 't', createdAt: 'c1', seenAt: null,
  }])
  assert.equal((await svc.marks.list()).length, 1)

  await svc.bases.remove(base.id)
  assert.deepEqual(await svc.marks.list(), [])
})

/**
 * 走真实的 panel 命令层，而不是直接调 service —— 参数校验就在那一层。
 * @param {object} body 命令体
 * @returns {Promise<object>}
 */
async function dispatchWith(svc, body) {
  const api = {
    marks: () => svc.marks.list(),
    markSlotSeen: (kb, slot) => svc.marks.seen(kb, slot),
  }
  return dispatchWiki(api, body)
}

test('replacing one task\'s marks leaves the other tabs alone', async () => {
  /**
   * 回归：replace 曾按 knowledgeBaseId 全删，于是跑一次采集会把上一轮编译
   * 留下的 wiki 角标一起抹掉 —— 用户永远看不到"有 5 个新页面"。
   * 覆盖关系只应成立于本次任务产出的 slot。
   */
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.marks.replace([{
    key: `${base.id}:wiki`, knowledgeBaseId: base.id, slot: 'wiki',
    count: 5, tone: 'ok', taskId: 't1', createdAt: 'c1', seenAt: null,
  }])
  assert.equal((await svc.marks.list()).length, 1)

  // 一次采集只产 sources + materials
  await svc.marks.replace([
    { key: `${base.id}:sources`, knowledgeBaseId: base.id, slot: 'sources', count: 0, tone: 'ok', taskId: 't2', createdAt: 'c2', seenAt: null },
    { key: `${base.id}:materials`, knowledgeBaseId: base.id, slot: 'materials', count: 4, tone: 'ok', taskId: 't2', createdAt: 'c2', seenAt: null },
  ])
  const slots = (await svc.marks.list()).map((m) => m.slot).sort()
  assert.deepEqual(slots, ['materials', 'sources', 'wiki'], 'the compile badge must survive a later collect')
})

test('replace([]) does not clear; clear() is the explicit way', async () => {
  // 空数组连 knowledgeBaseId 都取不到，用它表达"清空"是无效的。
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.marks.replace([{
    key: `${base.id}:wiki`, knowledgeBaseId: base.id, slot: 'wiki',
    count: 2, tone: 'ok', taskId: 't', createdAt: 'c1', seenAt: null,
  }])
  await svc.marks.replace([])
  assert.equal((await svc.marks.list()).length, 1, 'replace([]) must not silently wipe')

  await svc.marks.clear(base.id)
  assert.equal((await svc.marks.list()).length, 0)
})

test('datasource state and badges come from the latest finished runs', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.bases.bind(base.id, 3)
  await svc.bases.bind(base.id, 8)
  await svc.marks.replace([{
    key: `${base.id}:wiki`, knowledgeBaseId: base.id, slot: 'wiki',
    count: 5, tone: 'ok', taskId: 'old', createdAt: 'c0', seenAt: null,
  }])
  const stamp = (finishedAt, extra) => ({
    knowledgeBaseId: base.id,
    startedAt: '2026-12-17T08:11:00.000Z',
    finishedAt,
    phases: [],
    scope: { materials: [], pages: [] },
    ...extra,
  })
  await svc.recordRun(stamp('2026-12-17T08:13:16.000Z', {
    id: 'r-mysql', kind: 'collect', title: '采集 mysql', datasourceId: 3,
    status: 'failed', error: 'Connection lost: The server closed the connection.', changes: [],
  }))
  await svc.recordRun(stamp('2026-12-17T08:13:19.000Z', {
    id: 'r-mongo', kind: 'collect', title: '采集 mongo', datasourceId: 8,
    status: 'done', changes: [{ ref: 'raw_1', kind: 'material', action: 'captured' }],
  }))
  const afterCollect = svc.resolveBase(base.id)
  assert.equal(afterCollect.collects['3'].state, 'failed')
  assert.equal(afterCollect.collects['3'].error, 'Connection lost: The server closed the connection.')
  assert.equal(afterCollect.collects['8'].state, 'done')
  const collectSlots = (await svc.marks.list()).map((row) => `${row.slot}:${row.count}:${row.tone}`).sort()
  assert.deepEqual(collectSlots, ['materials:1:error', 'sources:0:error', 'wiki:5:ok'])

  await svc.recordRun(stamp('2026-12-17T09:00:00.000Z', {
    id: 'r-compile', kind: 'compile', title: '编译', status: 'done',
    changes: [
      { ref: 'entity/a', kind: 'page', action: 'published' },
      { ref: 'entity/b', kind: 'page', action: 'published' },
      { ref: 'entity/c', kind: 'page', action: 'draft' },
      { ref: 'concept/d', kind: 'page', action: 'kept' },
    ],
  }))
  assert.equal(svc.resolveBase(base.id).collects['3'].state, 'failed')
  const compileSlots = (await svc.marks.list()).map((row) => `${row.slot}:${row.count}:${row.tone}`).sort()
  assert.deepEqual(compileSlots, ['materials:1:error', 'sources:0:error', 'wiki:3:ok'])

  await svc.recordRun(stamp('2026-12-17T10:00:00.000Z', {
    id: 'r-cancel', kind: 'collect', title: '采集 mysql', datasourceId: 3,
    status: 'cancelled', changes: [],
  }))
  assert.equal(svc.resolveBase(base.id).collects['3'].state, 'cancelled')
  assert.equal(svc.resolveBase(base.id).collects['8'].state, 'done')
  const cancelled = (await svc.marks.list()).find((row) => row.slot === 'sources')
  assert.equal(cancelled.tone, 'error')
  assert.equal(cancelled.count, 0)
})

test('a partial collect is recorded once, with the reason on the card', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.bases.bind(base.id, 3)
  await svc.recordRun({
    id: 'r-partial', kind: 'collect', knowledgeBaseId: base.id, datasourceId: 3,
    status: 'partial', error: 'lead idle',
    startedAt: '2026-12-17T08:11:00.000Z', finishedAt: '2026-12-17T08:13:00.000Z',
    changes: [{ ref: 'raw_1', kind: 'material', action: 'captured' }],
  })
  const saved = svc.resolveBase(base.id).collects['3']
  assert.equal(saved.state, 'partial')
  assert.equal(saved.error, 'lead idle')
  const materials = (await svc.marks.list()).find((row) => row.slot === 'materials')
  assert.equal(materials.count, 1)
  assert.equal(materials.tone, 'warn')
})

test('markSeen with a missing slot is rejected instead of silently succeeding', async () => {
  // key 由 knowledgeBaseId + slot 拼成；缺一个就会生成 undefined:undefined 的 key，
  // 前端收到 ok 以为清了，角标其实还在。
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await assert.rejects(() => dispatchWith(svc, { op: 'markSeen', knowledgeBaseId: base.id }), /slot/)
})
