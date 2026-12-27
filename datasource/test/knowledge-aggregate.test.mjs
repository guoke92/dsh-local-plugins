import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateKeys } from '../src/knowledge-aggregate.js'
import { knowledgeRead } from '../src/knowledge.js'

const left = { database: 'test', table: 'events' }
const right = { database: 'test', table: 'headers' }
const keys = ['tenant', 'id']

test('source aggregates preserve distinct denominators, missing keys and fan-out separately', async () => {
  const db = {
    query: async (sql) => {
      assert.match(sql, /GROUP BY 1,2/)
      assert.match(sql, /USING \(k0,k1\)/)
      assert.doesNotMatch(sql, /active/)
      return [
        {
          aread: '111147',
          aselected: '111147',
          amissing: '1',
          amax: '1112',
          adistinct: '100',
          bread: '111147',
          bselected: '111147',
          bmissing: '0',
          bmax: '1',
          bdistinct: '111147',
          common_keys: '100',
          ml: '111146',
          mr: '100',
          pairs: '111146',
        },
      ]
    },
  }
  const e = await aggregateKeys(db, { keys, filter: { state: 'active' } }, left, { keys }, right)
  assert.deepEqual([e.i, e.joinRows, e.left.missing, e.left.duplicates, e.forward], [100, 111146, 1, 111046, 1])
  assert.equal(e.jaccard, 100 / 111147)
  await assert.rejects(
    aggregateKeys({ query: async () => [{ aread: '9007199254740993' }] }, { keys }, left),
    /unsafe precision/,
  )
})
test('both aggregate endpoints must belong to the data source and the selected scope', async () => {
  const cfg = { type: 'mysql', database: 'test', scope: { tables: ['test.events'] } }
  const registry = { connectionFor: () => cfg }
  // The second endpoint must be checked before any network I/O.
  const q = {
    op: 'keyStats',
    table: 'test.events',
    allowed: ['test.events', 'test.headers'],
    left: { keys, table: 'test.events' },
    right: { keys, table: 'test.headers' },
  }
  await assert.rejects(knowledgeRead(registry, 1, q), /outside table grant/)
  cfg.scope = {}
  await assert.rejects(knowledgeRead(registry, 1, { ...q, allowed: ['test.events'] }), /outside binding/)
})

test('derived groups work without WITH, cache the probe and never retry query timeouts', async () => {
  const cfg = {}
  const log = []
  const db = {
    query: async (sql) => {
      log.push(sql)
      if (sql.startsWith('WITH')) throw Object.assign(Error('syntax'), { errno: 1064 })
      assert.match(sql, /FROM \(SELECT CAST/)
      assert.doesNotMatch(sql, /\bWITH\b/)
      return [
        {
          aread: 3,
          aselected: 3,
          amissing: 1,
          amax: 1,
          adistinct: 2,
          bread: 3,
          bselected: 3,
          bmissing: 0,
          bmax: 1,
          bdistinct: 3,
          common_keys: 2,
          ml: 2,
          mr: 2,
          pairs: 2,
        },
      ]
    },
  }
  assert.equal((await aggregateKeys(db, { keys }, left, { keys }, right, cfg)).i, 2)
  assert.match(log[1], /JOIN \(SELECT CAST.*\) b USING/)
  assert.equal((await aggregateKeys(db, { keys }, left, null, null, cfg)).missing, 1)
  assert.equal(log.length, 3)
  let n = 0
  await assert.rejects(
    aggregateKeys(
      {
        query: async () => {
          n++
          throw Error('timeout')
        },
      },
      { keys },
      left,
    ),
    /timeout/,
  )
  assert.equal(n, 1)
})

test('both MongoDB collections must be in the binding before any union can run', async () => {
  const cfg = { type: 'mongodb', database: 'test', scope: {} }
  await assert.rejects(
    knowledgeRead({ connectionFor: () => cfg }, 1, {
      op: 'keyStats',
      table: 'test.events',
      allowed: ['test.events'],
      left: { table: 'test.events', keys: ['key'] },
      right: { table: 'test.secret', keys: ['id'] },
    }),
    /outside binding/,
  )
})

test('MongoDB key aggregation rejects nested arrays and preserves type tags, fanout and missing keys', async () => {
  const { mongoKeys, mongoDomain } = await import('../src/knowledge-mongo.js')
  const spec = { table: 'test.events', keys: ['a.id'] }
  const foreign = { table: 'test.roles', keys: ['id'] }
  const fake = (rows) => ({
    aggregate: (pipeline, options) => {
      assert.equal(options.allowDiskUse, false)
      if (pipeline[1]) {
        assert.equal(pipeline[1].$unionWith.coll, 'roles')
        assert.deepEqual(pipeline[0].$project.key.$cond[1][0].t, { $type: '$a.id' })
      }
      return { toArray: async () => rows }
    },
  })
  await assert.rejects(mongoKeys(fake([{ invalid: true }]), spec, foreign, 'roles'), /grain/)
  await assert.rejects(mongoKeys(fake([]), { ...spec, filter: { k: 1 } }, foreign, 'roles'), /unsupported/)
  const d = await mongoKeys(
    fake([
      {
        aread: 110000,
        amissing: 11,
        adistinct: 2,
        amax: 55000,
        bread: 5,
        bmissing: 1,
        bdistinct: 2,
        bmax: 3,
        i: 2,
        ml: 109989,
        mr: 4,
        pairs: 219989,
      },
    ]),
    spec,
    foreign,
    'roles',
  )
  assert.deepEqual([d.i, d.matchedLeft, d.joinRows, d.left.duplicates], [2, 109989, 219989, 109987])
  const oversized = await mongoDomain(fake([{ total: [{ n: 501 }], groups: Array(501).fill({}) }]), 'code')
  assert.deepEqual(oversized, { rows: 501, groups: [], truncated: true })
})
