import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basicCounts, mongoDetails } from '../src/knowledge-profile.js'
import { groupTableMeta } from '../src/table-meta.js'

test('wide table null counts split on timeout and never infer unknown counts', async () => {
  const fields = Array.from({ length: 140 }, (_, i) => 'x' + i)
  let calls = 0
  const db = {
    query: async (sql) => {
      calls++
      const names = [...sql.matchAll(/COUNT\(`(x\d+)`\) AS (v\d+)/g)]
      if (names.length > 32 || names.some(([_, k]) => k === 'x2'))
        throw Object.assign(Error(), { errno: 3024 })
      return [[{ n: '1000000', ...Object.fromEntries(names.map(([_, k, a]) => [a, '700000'])) }]]
    },
  }
  const data = await basicCounts(db, 't', fields, new AbortController().signal)
  assert.equal(data.columns.length, 140)
  assert.equal(data.columns[2].status, 'failed')
  assert.equal(data.columns[139].nulls, 300000)
  assert(calls < 25)
})
test('metadata preserves actual ordered keys and nested validator without predicate literals', () => {
  const columns = ['a', 'b'].map((name, i) => ({ tableKey: 't', name, primary: true, ordinal: i }))
  const [t] = groupTableMeta(
    columns,
    [],
    ['b', 'a'].map((column, seq) => ({ tableKey: 't', name: 'PRIMARY', column, seq })),
  )
  assert.deepEqual(t.primaryKey, ['b', 'a'])
  const info = mongoDetails(
    {
      options: {
        validator: { $jsonSchema: { properties: { details: { bsonType: 'object', required: ['x'] } } } },
      },
    },
    [
      {
        name: 'ix',
        key: { b: -1, a: 1 },
        expireAfterSeconds: 30,
        partialFilterExpression: { flag: 'private-value' },
        sparse: true,
      },
    ],
  )
  assert.deepEqual(info.indexes[0].order, [-1, 1])
  assert.equal(info.details.schema.$jsonSchema.properties.details.bsonType, 'object')
  assert.equal(info.indexes[0].ttl, 30)
  assert(!JSON.stringify(info).includes('private-value'))
})
