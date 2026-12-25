import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import { createDatasourceService } from '../src/service.js'
import { createDatasourceApi } from '../src/api.js'

const meta = {
  tableKey: 'beedo.auth_user',
  comment: '用户',
  primaryKey: ['id'],
  foreignKeys: [],
  indexes: [],
  columns: [{ name: 'id', dataType: 'bigint', nullable: false, comment: '主键' }],
}

test('localDatasource is the reader wiki collect tools call', async () => {
  const service = await createService()
  const api = createDatasourceApi(service)
  assert.equal(api.datasources, undefined)
  assert.equal(api.reader, undefined)
  const names = Object.keys(service.reader)
  assert.deepEqual(names.sort(), ['countRows', 'knowledgeRead', 'measurePair', 'measurePairAcross', 'readColumnDomain', 'readColumnPresence', 'readStructure', 'sampleTable', 'scanCatalog'])
  for (const name of names) assert.equal(api[name], service.reader[name], name)
  const wiki = readFileSync(new URL('../../wiki/src/source-tools.js', import.meta.url), 'utf8')
  const plugin = readFileSync(new URL('../src/plugin.js', import.meta.url), 'utf8')
  assert.match(plugin, /createDatasourceApi\(service\)/)
  assert.doesNotMatch(plugin, /scanCatalog\s*:/)
  const called = [...wiki.matchAll(/\bsource\.([A-Za-z0-9_]+)/g)].map((match) => match[1])
  const engine = readFileSync(new URL('../../wiki/src/knowledge/engine.js', import.meta.url), 'utf8')
  called.push(...[...engine.matchAll(/\bsource\(\)\.([A-Za-z0-9_]+)/g)].map(match => match[1]))
  assert.ok(called.includes('knowledgeRead'))
  assert.ok(called.length >= names.length)
  for (const name of new Set(called)) assert.equal(typeof api[name], 'function', name)
})

test('scanCatalog reads the saved connection and does not mark progress or connectivity', async () => {
  const seen = []
  const service = await createService({
    listCatalog: async (cfg) => {
      seen.push(cfg.database)
      return [{ database: cfg.database, tables: ['auth_user'] }]
    },
  })
  const added = await service.datasources.add({
    name: '订单库', type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw',
  })
  const api = createDatasourceApi(service)
  const catalog = await api.scanCatalog(added.id)
  assert.deepEqual(seen, ['app'])
  assert.deepEqual(catalog, [{ database: 'app', tables: ['auth_user'] }])
  assert.equal(service.progress(added.id), undefined)
  assert.equal(service.datasources.get(added.id).connection.status, 'unknown')
})

test('catalog by id records connectivity, scanCatalog does not', async () => {
  const service = await createService({
    listCatalog: async () => [{ database: 'app', tables: ['auth_user'] }],
  })
  const added = await service.datasources.add({
    name: '订单库', type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw',
  })
  const api = createDatasourceApi(service)
  await api.catalog({ id: added.id })
  assert.equal(service.datasources.get(added.id).connection.status, 'ok')
  assert.equal(service.progress(added.id), undefined)
})

test('readStructure returns a material whose row count is still unknown', async () => {
  const service = await createService({
    readTableMetas: async () => [meta],
  })
  const added = await service.datasources.add({
    name: '订单库', type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw',
  })
  const api = createDatasourceApi(service)
  const produced = await api.readStructure(added.id, ['beedo.auth_user'])
  assert.equal(produced.materials.length, 1)
  assert.equal(produced.materials[0].sourceRef, `db:ds${added.id}/beedo.auth_user`)
  assert.match(produced.materials[0].content, /表总行数尚未计数/)
  assert.doesNotMatch(produced.materials[0].content, /表总行数 0/)
  assert.equal(service.progress(added.id), undefined)
})

async function createService(io) {
  const tables = new Map()
  const table = (name) => {
    if (!tables.has(name)) {
      const rows = new Map()
      tables.set(name, {
        get: (k) => (rows.has(k) ? structuredClone(rows.get(k)) : undefined),
        entries: () => [...rows.entries()].map(([k, v]) => [k, structuredClone(v)]),
        put: async (k, v) => { rows.set(k, structuredClone(v)) },
        delete: async (k) => rows.delete(k),
      })
    }
    return tables.get(name)
  }
  const keyPath = join(tmpdir(), `datasource-test-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.key`)
  const service = await createDatasourceService({
    domain: { table, close: async () => {} },
    keyPath,
    ...(io ? { io } : {}),
  })
  await rm(keyPath, { force: true })
  return service
}
