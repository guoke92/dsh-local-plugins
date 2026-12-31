import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { createSecretBox } from '../src/crypto.js'
import { localCut, sweepCuts } from '../src/knowledge-cut.js'

test('snapshot lease checks scope, locks, expiry, tampering and revocation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lease-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const master = createSecretBox(randomBytes(32))
  const scope = { run: 'first', binding: 'a', grant: 'v1', tables: ['one'], type: 'mysql', limit: 10240 }
  const value = 'ROW_CANARY_67'
  const create = async () => {
    const first = await localCut(root, master, scope)
    await first.stage('one', {}, [{ id: 1, value }])
    const receipt = await first.seal(new Date().toISOString())
    await first.close(true)
    return receipt
  }
  const r = await create()
  const dir = join(root, r.id)
  for (const name of await readdir(dir)) assert(!(await readFile(join(dir, name), 'utf8')).includes(value))
  await assert.rejects(localCut(root, master, { ...scope, grant: 'v2' }, r), /授权范围/)
  await assert.rejects(localCut(root, master, scope, { ...r, checksum: 'changed' }), /校验失败/)
  const resumed = await localCut(root, master, scope, r)
  await assert.rejects(localCut(root, master, scope, r), /busy/)
  await sweepCuts(root, Date.now() + 7200000)
  assert.deepEqual(await Array.fromAsync(resumed.scan('one')), [{ id: 1, value }])
  await writeFile(join(dir, '0-0'), 'bad')
  await assert.rejects(Array.fromAsync(resumed.scan('one')))
  await resumed.close(true)
  await sweepCuts(root, Date.now(), { master, grant: 'v2' })
  assert.deepEqual(await readdir(root), [r.id])
  await sweepCuts(root, Date.now(), { master, grant: 'v1' })
  assert.deepEqual(await readdir(root), [])
  await create()
  await sweepCuts(root, Date.now() + 7200000)
  assert.deepEqual(await readdir(root), [])
})

test('snapshot quotas apply before compression and a sealed MongoDB cut reopens without losing BSON types', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'quota-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const secret = createSecretBox(randomBytes(32))
  const { BSON } = await import('mongodb')
  const scope = { type: 'mongodb', tables: ['events'], grant: 'g', run: 'r', binding: 'b', limit: 1024 ** 2 }
  const row = { v: BSON.Decimal128.fromString('2.10'), a: 'abc'.repeat(30000) }
  const rows = Array.from({ length: 24 }, (_, i) => ({ _id: i, ...row }))
  const small = await localCut(root, secret, scope)
  await assert.rejects(small.stage('events', {}, rows), /单源上限 1 MiB/)
  await small.close()
  assert.deepEqual(await readdir(root), [])
  scope.limit *= 4
  const ok = await localCut(root, secret, scope)
  await ok.stage('events', {}, rows)
  const receipt = await ok.seal(new Date().toISOString())
  assert.equal(receipt.limit, scope.limit)
  assert.ok(receipt.storedBytes > 0 && receipt.storedBytes < receipt.bytes)
  assert.ok(receipt.assets[0].parts > 1)
  await ok.close(true)
  const resumed = await localCut(root, secret, scope, receipt)
  const read = await Array.fromAsync(resumed.scan('events'))
  assert.deepEqual(
    read.map((r) => r._id),
    rows.map((r) => r._id),
  )
  assert.ok(read.every((r) => r.a === row.a && r.v.toString() === '2.10'))
  await resumed.close()
  assert.deepEqual(await readdir(root), [])
})
