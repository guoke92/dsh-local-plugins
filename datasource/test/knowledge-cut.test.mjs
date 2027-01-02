import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { createSecretBox } from '../src/crypto.js'
import { sweepCuts } from '../src/knowledge-cut.js'

test('cleanup only removes expired or revoked legacy leases', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'old-lease-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const master = createSecretBox(randomBytes(32))
  const id = randomUUID()
  await mkdir(join(root, id))
  await writeFile(join(root, id, 'lease'), master.seal(JSON.stringify({ grant: 'a' })))
  await sweepCuts(root, Date.now(), { master, grant: 'b' })
  assert.deepEqual(await readdir(root), [id])
  await sweepCuts(root, Date.now(), { master, grant: 'a' })
  assert.deepEqual(await readdir(root), [])
  await mkdir(join(root, id))
  await sweepCuts(root, Date.now() + 7200000)
  assert.deepEqual(await readdir(root), [])
})
