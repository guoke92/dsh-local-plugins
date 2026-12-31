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
    connection: { query() { return { stream() { return [] } } } },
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
