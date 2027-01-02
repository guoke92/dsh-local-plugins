import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTableRef } from '../src/catalog.js'
import { openObservation } from '../src/knowledge-observation.js'

test('observation matches MySQL table metadata by the full grant name', async () => {
  const db = {
    async query(sql) {
      if (String(sql).includes('information_schema.TABLES')) {
        return [[{ ENGINE: 'InnoDB', CREATE_TIME: '2026-01-01 00:00:00' }]]
      }
      return [[]]
    },
    destroy() {},
    connection: {
      query() {
        return {
          stream() {
            return []
          },
        }
      },
    },
  }
  const handle = await openObservation(
    {
      connectionFor: () => ({ type: 'mysql', database: 'beedo', scope: { tables: ['beedo.auth_user'] } }),
    },
    2,
    { tables: ['beedo.auth_user'], signal: AbortSignal.timeout(5000) },
    {
      openMysql: async () => db,
      mongoClient: () => {
        throw new Error('unused')
      },
      readTableMetas: async (_cfg, tables) =>
        tables.map((name) => ({
          tableKey: parseTableRef(name, 'mysql', 'beedo').key,
          columns: [{ name: 'id' }],
          indexes: [],
          primaryKey: ['id'],
          foreignKeys: [],
        })),
    },
  )
  assert.equal(handle.metadata('beedo.auth_user').tableKey, 'beedo.auth_user')
  handle.close()
})

test('Mongo observations have native session or explicit window and project only required paths', async () => {
  for (const native of [false, true]) {
    let projection,
      sessionClosed = 0,
      clientClosed = 0
    const session = {
      snapshotTime: 123,
      async endSession() {
        sessionClosed++
      },
    }
    const db = {
      command: async () => (native ? { setName: 'rs', maxWireVersion: 17 } : { maxWireVersion: 17 }),
      listCollections: () => ({ toArray: async () => [{ type: 'collection', info: { uuid: 'u' } }] }),
      collection: () => ({
        indexes: async () => [],
        find(_, options) {
          projection = options.projection
          assert.equal(options.session, native ? session : undefined)
          return {
            async *[Symbol.asyncIterator]() {
              yield { cost: 1, items: [{ cost: 1 }] }
            },
            async close() {},
          }
        },
      }),
    }
    const client = {
      async connect() {},
      db: () => db,
      startSession: ({ snapshot }) => {
        assert.equal(snapshot, true)
        return session
      },
      async close() {
        clientClosed++
      },
    }
    const handle = await openObservation(
      { connectionFor: () => ({ type: 'mongodb', database: 'x', scope: { tables: ['x.a'] } }) },
      1,
      { tables: ['x.a'], signal: AbortSignal.timeout(1000) },
      { mongoClient: () => client },
    )
    assert.equal(handle.receipt.mode, native ? 'mongo-snapshot' : 'window')
    const records = await Array.fromAsync(handle.scan('x.a', ['cost', 'items.cost']))
    assert.deepEqual(projection, { _id: 0, cost: 1, 'items.cost': 1 })
    assert.equal(records.length, 1)
    await assert.rejects(Array.fromAsync(handle.scan('x.b', ['cost'])), /outside/)
    await handle.verify()
    await handle.close()
    assert.equal(clientClosed, 1)
    assert.equal(sessionClosed, Number(native))
  }
})
