import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDatasourceReader } from '../src/read.js'

test('mongo measure treats Long and string ids as the same value', async () => {
  const reader = createDatasourceReader({
    connectionFor: () => ({ type: 'mongodb' }),
  }, {
    readTableMetas: async (_cfg, tables) => tables.map((tableKey) => ({ tableKey })),
    distinctColumnValues: async (_cfg, table) => table === 'conversation' ? ['42', '7'] : ['42', '7'],
    measureOverlaps: async (_cfg, jobs) => {
      const values = new Set(jobs[0].values)
      return [{ hits: ['42', '7'].filter((value) => values.has(value)).length, distinct: 2, nonNull: 2 }]
    },
  })
  const measured = await reader.measurePair(1, {
    fromTable: 'conversation', fromColumn: 'createBy', toTable: 'users', toColumn: 'id',
  })
  assert.equal(measured.hits, 2)
  assert.equal(measured.valueCount, 2)
  assert.equal(measured.sample, false)
})

test('cross-source measure unwraps mongo ids before comparing with sql values', async () => {
  const reader = createDatasourceReader({
    connectionFor: (id) => ({ type: id === 8 ? 'mongodb' : 'mysql', database: 'beedo' }),
  }, {
    readTableMetas: async () => [{ tableKey: 'conversation' }],
    distinctColumnValues: async () => ['42', '9'],
    measureOverlaps: async (_cfg, jobs) => {
      const values = new Set(jobs[0].values)
      return [{ hits: ['42', '9'].filter((value) => values.has(value)).length, distinct: 111064, nonNull: 111064 }]
    },
  })
  const measured = await reader.measurePairAcross(8, 7, {
    fromTable: 'conversation', fromColumn: 'createBy', toTable: 'auth_user', toColumn: 'id',
  })
  assert.equal(measured.hits, 2)
  assert.equal(measured.valueCount, 2)
  assert.equal(measured.distinct, 111064)
  assert.equal(measured.sample, false)
})

test('mongo measure finds one collection when both ends use the scoped name', async () => {
  const seen = []
  const reader = createDatasourceReader({
    connectionFor: () => ({ type: 'mongodb', database: 'gpt_learn' }),
  }, {
    readTableMetas: async (_cfg, tables) => {
      seen.push(tables)
      return [{ tableKey: 'gpt_learn.gpt_beelink_conversation' }]
    },
    distinctColumnValues: async (_cfg, _table, column) => column === 'outsideChildOrgCode' ? ['LLS', 'ORG1'] : ['LLS'],
    measureOverlaps: async (_cfg, jobs) => {
      const values = new Set(jobs[0].values)
      return [{ hits: ['LLS'].filter((value) => values.has(value)).length, distinct: 1, nonNull: 2 }]
    },
  })
  const measured = await reader.measurePair(12, {
    fromTable: 'gpt_learn.gpt_beelink_conversation',
    fromColumn: 'outsideChildOrgCode',
    toTable: 'gpt_learn.gpt_beelink_conversation',
    toColumn: 'outsideParentOrgCode',
  })
  assert.deepEqual(seen, [['gpt_learn.gpt_beelink_conversation']])
  assert.equal(measured.hits, 1)
  assert.equal(measured.valueCount, 2)
  assert.equal(measured.sample, false)
})

test('mongo measure accepts a scoped name on one end and the collection key on the other', async () => {
  const reader = createDatasourceReader({
    connectionFor: () => ({ type: 'mongodb', database: 'gpt_learn' }),
  }, {
    readTableMetas: async (_cfg, tables) => {
      assert.deepEqual(tables, ['gpt_learn.gpt_beelink_conversation'])
      return [{ tableKey: 'gpt_learn.gpt_beelink_conversation' }]
    },
    distinctColumnValues: async (_cfg, _table, column) => column === 'outsideChildOrgCode' ? ['LLS', 'ORG1'] : ['LLS'],
    measureOverlaps: async () => [{ hits: 1, distinct: 1, nonNull: 2 }],
  })
  const measured = await reader.measurePair(14, {
    fromTable: 'gpt_learn.gpt_beelink_conversation',
    fromColumn: 'outsideChildOrgCode',
    toTable: 'gpt_beelink_conversation',
    toColumn: 'outsideParentOrgCode',
  })
  assert.equal(measured.hits, 1)
  assert.equal(measured.valueCount, 2)
})

test('mongo measure names the collection when metadata is missing', async () => {
  const reader = createDatasourceReader({
    connectionFor: () => ({ type: 'mongodb', database: 'gpt_learn' }),
  }, {
    readTableMetas: async () => [],
    distinctColumnValues: async () => [],
    measureOverlaps: async () => [{ hits: 0, distinct: 0, nonNull: 0 }],
  })
  await assert.rejects(
    () => reader.measurePair(14, {
      fromTable: 'gpt_learn.gpt_beelink_conversation',
      fromColumn: 'createBy',
      toTable: 'gpt_learn.gpt_beelink_conversation',
      toColumn: '_id',
    }),
    /collection gpt_learn\.gpt_beelink_conversation not found/,
  )
})

test('column presence returns non-null and distinct counts without values', async () => {
  const reader = createDatasourceReader({
    connectionFor: () => ({ type: 'mongodb' }),
  }, {
    readColumnPresence: async () => ({ nonNull: 4730, distinct: 9 }),
  })
  const presence = await reader.readColumnPresence(20, 'conversation', 'org_ref')
  assert.equal(presence.nonNull, 4730)
  assert.equal(presence.distinct, 9)
  assert.equal(presence.values, undefined)
})

test('mongo measure stays sample caliber when distinct values hit the cap', async () => {
  const reader = createDatasourceReader({
    connectionFor: () => ({ type: 'mongodb' }),
  }, {
    readTableMetas: async (_cfg, tables) => tables.map((tableKey) => ({ tableKey })),
    distinctColumnValues: async () => Array.from({ length: 500 }, (_, index) => String(index)),
    measureOverlaps: async () => [{ hits: 10, distinct: 800, nonNull: 800 }],
  })
  const measured = await reader.measurePair(3, {
    fromTable: 'events', fromColumn: 'code', toTable: 'events', toColumn: 'parent',
  })
  assert.equal(measured.sample, true)
  assert.equal(measured.valueCount, 500)
})
