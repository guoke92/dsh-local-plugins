import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import { apply, name, inject } from '../src/plugin.js'
import { createDatasourceService } from '../src/service.js'

function stubCtx() {
  const registered = []
  const provided = new Map()
  const tables = new Map()
  const table = (n) => {
    if (!tables.has(n)) {
      const rows = new Map()
      tables.set(n, {
        get: (k) => rows.get(k),
        entries: () => rows.entries(),
        put: async (k, v) => { rows.set(k, structuredClone(v)) },
        delete: async (k) => rows.delete(k),
      })
    }
    return tables.get(n)
  }
  const stub = {
    registered,
    // 真 Cordis Context 一定有 get；桩补上它，测试才和运行时同形。
    get: () => undefined,
    logger: { error: () => {} },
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
    effect: (fn) => { fn() },
    // 记录 provide 出来的服务，测试才能拿到 api 直接调 check。
    provide: (name, value) => {
      provided.set(name, value)
      return () => { provided.delete(name) }
    },
    storageDomain: { open: async () => ({ table, close: async () => {} }) },
    tools: { register: (def) => { registered.push(def); return () => {} } },
  }
  stub.provided = provided
  return stub
}

test('plugin name and injections', () => {
  assert.equal(name, 'datasource')
  assert.deepEqual(inject, ['tools', 'storageDomain'])
})

test('the plugin publishes the reader on localDatasource', async () => {
  const ctx = stubCtx()
  const keyPath = join(tmpdir(), `datasource-test-${process.pid}-${Date.now()}.key`)
  await apply(ctx, { keyPath })
  const api = ctx.provided.get('localDatasource')
  for (const name of ['scanCatalog', 'readStructure', 'countRows', 'sampleTable', 'measurePair', 'measurePairAcross', 'readColumnDomain']) {
    assert.equal(typeof api[name], 'function', name)
  }
  assert.equal(api.datasources, undefined)
  assert.equal(api.reader, undefined)
  await rm(keyPath, { force: true })
})

test('registers management tools and lists an empty registry', async () => {
  const ctx = stubCtx()
  const keyPath = join(tmpdir(), `datasource-test-${process.pid}-${Date.now()}.key`)
  await apply(ctx, { keyPath })
  assert.deepEqual(ctx.registered.map((tool) => tool.name).sort(), ['datasource_add', 'datasource_list'])
  const listed = JSON.parse(await ctx.registered.find((tool) => tool.name === 'datasource_list').execute({}))
  assert.deepEqual(listed, [])
  await rm(keyPath, { force: true })
})

test('check writes ok when the probe matches the saved connection', async () => {
  const service = await createService(async (cfg) => {
    assert.equal(cfg.host, 'db.internal')
  })
  const added = await service.datasources.add({
    name: '订单库', type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw',
  })

  // 密码留空表示沿用已保存的凭据；参数与记录一致，可以回写状态。
  const result = await service.check(
    { type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw' },
    { id: added.id, probe: async () => {} },
  )
  assert.deepEqual(result, { ok: true, recorded: true })
  assert.equal(service.datasources.get(added.id).connection.status, 'ok')
  assert.ok(service.datasources.get(added.id).connection.checkedAt)
})

test('check writes failed with the reason when the probe throws', async () => {
  const service = await createService()
  const added = await service.datasources.add({
    name: '订单库', type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw',
  })

  await assert.rejects(() => service.check(
    { type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw' },
    { id: added.id, probe: async () => { throw new Error('connect refused') } },
  ), /connect refused/)

  const view = service.datasources.get(added.id)
  assert.equal(view.connection.status, 'failed')
  assert.equal(view.connection.error, 'connect refused')
})

test('check leaves the saved status alone when the probe is a different connection', async () => {
  const service = await createService()
  const added = await service.datasources.add({
    name: '订单库', type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'pw',
  })

  // 表单里把主机改成了另一台，还没保存：这次探测不代表已保存的记录。
  const result = await service.check(
    { type: 'mysql', host: 'other.internal', port: 3306, database: 'app', username: 'ro', password: 'pw' },
    { id: added.id, probe: async () => {} },
  )
  assert.deepEqual(result, { ok: true, recorded: false })
  assert.equal(service.datasources.get(added.id).connection.status, 'unknown')

  // 连的是已保存的库，但填了另一个密码：同样不写。
  const wrongPassword = await service.check(
    { type: 'mysql', host: 'db.internal', port: 3306, database: 'app', username: 'ro', password: 'nope' },
    { id: added.id, probe: async () => {} },
  )
  assert.equal(wrongPassword.recorded, false)
  assert.equal(service.datasources.get(added.id).connection.status, 'unknown')
})

/** 起一个只有存储与密钥的服务实例，连库全走注入的 probe。 */
async function createService(probe) {
  const rows = new Map()
  const table = () => ({
    get: (k) => (rows.has(k) ? structuredClone(rows.get(k)) : undefined),
    entries: () => [...rows.entries()].map(([k, v]) => [k, structuredClone(v)]),
    put: async (k, v) => { rows.set(k, structuredClone(v)) },
    delete: async (k) => rows.delete(k),
  })
  const keyPath = join(tmpdir(), `datasource-test-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.key`)
  const service = await createDatasourceService({
    domain: { table: () => table(), close: async () => {} },
    keyPath,
  })
  await rm(keyPath, { force: true })
  if (probe) {
    const check = service.check.bind(service)
    service.check = (cfg, opts = {}) => check(cfg, { ...opts, probe })
  }
  return service
}
