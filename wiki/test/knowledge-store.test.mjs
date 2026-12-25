import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, record } from '../src/knowledge/database.js'

test('file database, transaction rollback, competing workers, profile isolation and backup', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'kb-'))
  const stores = []
  async function open(profile) {
    const db = await openStore(join(root, profile), 'kb1')
    stores.push(db)
    return db
  }
  t.after(async () => {
    await Promise.all(stores.map((db) => db.close()))
    await rm(root, { recursive: true })
  })
  const a = await open('A'),
    b = await open('A')
  const v = record('evidence', 's', { n: 1 })
  await assert.rejects(a.commit([v, v]))
  assert.equal(await b.get('evidence', v.id), null)
  const both = await Promise.allSettled(
    [a, b].map((d, i) => d.commit([v, record('head', 's', { rev: String(i) }, 's')], [['head', 's', null]])),
  )
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1)
  await a.backup()
  await Promise.all([a.close(), b.close()])
  assert.deepEqual(await (await open('A')).get('evidence', v.id), v)
  assert.equal(await (await open('B')).get('evidence', v.id), null)
})
