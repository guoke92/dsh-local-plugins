import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWikiService } from '../src/service.js'
import { createMemoryTable } from '../src/store.js'

function domain() {
  const tables = new Map()
  return {
    table(name) {
      if (!tables.has(name)) tables.set(name, createMemoryTable())
      return tables.get(name)
    },
  }
}

function evidence(rowCount) {
  return {
    kind: 'db.table',
    table: 'ca_fee_order',
    comment: '年费订单',
    rowCount,
    sampleRows: rowCount,
    sampleMode: 'physical-prefix',
    primaryKey: ['id'],
    indexes: [],
    declaredForeignKeys: [],
    columns: [
      {
        name: 'order_status', dataType: 'varchar(16)', nullable: false, defaultValue: null, comment: '订单状态',
        role: 'enum', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: rowCount,
        domain: { kind: 'values', values: [{ value: 'PAID', count: 1, share: 0.5 }, { value: 'CLOSED', count: 1, share: 0.5 }] },
        dictionary: true,
      },
      {
        name: 'annual_fee', dataType: 'decimal(10,2)', nullable: true, defaultValue: null, comment: '年费',
        role: 'measure', nullCount: 0, nonNullCount: rowCount, distinctCount: rowCount, distinctApprox: false, sampleRows: rowCount,
        domain: { kind: 'range', min: '1', max: String(rowCount) }, dictionary: false,
      },
    ],
    relations: [{
      kind: 'directed', fromTable: 'ca_fee_order', fromColumn: 'project_id', toTable: 'project', toColumn: 'id',
      containment: 0.62, reverseContainment: 0.2, jaccard: 0.18, fromDistinct: 30, toDistinct: 80, toUniqueness: 1,
      verdict: 'review', reason: '包含率 62.0%，未达到外键阈值',
    }],
    terms: [{ term: '订单状态', column: 'order_status' }],
  }
}

test('compile indexes a measured table and does not publish evidence pages', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.bases.bind(base.id, 1)
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '第一版', evidence: evidence(2),
  })
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  assert.equal(svc.pages(base.id).length, 0)
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'table' && row.identity?.table === 'ca_fee_order'))
  assert.equal(svc.materials.get(captured.id).status, 'captured')
  assert.equal(svc.proposals(base.id).some((item) => item.kind === 'review'), false)
  assert.deepEqual(svc.search('表总行数', { knowledgeBaseId: base.id }).map((hit) => hit.slug), [])
  assert.deepEqual(svc.search('PAID', { knowledgeBaseId: base.id }).map((hit) => hit.slug), [])
})

test('compile replays a failed table document and leaves other sources captured', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.bases.bind(base.id, 1)
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '公司列', evidence: evidence(2),
  })
  await svc.materials.capture({
    sourceType: 'conversation', sourceRef: 'conversation:conv_1', datasourceId: null, knowledgeBaseId: base.id,
    content: '对话', evidence: {},
  })
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/legacy.amount', datasourceId: 1, knowledgeBaseId: base.id,
    content: '旧列原料', evidence: {},
  })
  await svc.materials.transition(captured.id, 'failed', { failureReason: 'schema invalid' })
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  assert.equal(result.skipped, 2)
  assert.equal(svc.pages(base.id).length, 0)
  assert.equal(svc.listMaterials(base.id).filter((item) => item.status === 'captured').length, 3)
})

test('a later document refreshes the index and still does not write a page', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '订单' })
  await svc.bases.bind(base.id, 1)
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '第一版', evidence: evidence(2),
  })
  await svc.compile({ knowledgeBaseId: base.id })
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '第二版', evidence: evidence(4),
  })
  const again = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(again.decided, 1)
  assert.equal(svc.pages(base.id).length, 0)
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'table'))
})
