// Run with node wiki/scripts/trial-source.mjs. Never connect to a configured source.
import { spawn, execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { openObservation } from '../../datasource/src/knowledge-observation.js'
import { readTableMetas } from '../../datasource/src/connector.js'
import { profile } from '../src/knowledge/evidence.js'
import { readCut } from '../src/knowledge/cut-reader.js'
const mysql = createRequire(new URL('../../datasource/package.json', import.meta.url))('mysql2/promise')
const root = await mkdtemp(join(tmpdir(), 'source-trial-'))
const socketPath = join(root, 'db.sock')
const options = [
  '--no-defaults',
  '--datadir=' + join(root, 'data'),
  '--skip-networking',
  '--mysqlx=0',
  '--skip-log-bin',
  '--socket=' + socketPath,
  '--log-error=' + join(root, 'server.log'),
]
let processHandle, exited, observation, db
const connect = () =>
  mysql.createConnection({ socketPath, user: 'root', bigNumberStrings: true, supportBigNumbers: true })
try {
  execFileSync('mysqld', [...options, '--initialize-insecure'])
  processHandle = spawn('mysqld', options, { stdio: 'inherit' })
  exited = new Promise((resolve) => processHandle.once('exit', resolve))
  for (let n = 0; n < 100 && !db; n++) {
    try {
      db = await connect()
    } catch {
      await sleep(150)
    }
  }
  assert.ok(db, 'temporary MySQL failed to start')
  await db.query('CREATE DATABASE sample')
  await db.query('USE sample')
  await db.query(
    'CREATE TABLE inventory (sku BIGINT, site INT, qty DECIMAL(24,4) NULL, total DECIMAL(25,4) GENERATED ALWAYS AS (qty+qty) STORED, PRIMARY KEY(site,sku), CHECK(qty>=0))',
  )
  await db.query('CREATE TABLE digits (d int primary key)')
  await db.query('INSERT INTO digits VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9)')
  await db.query(
    'INSERT INTO inventory(sku,site,qty) SELECT a.d+10*b.d+100*c.d+1000*d.d+10000*e.d,f.d,IF(a.d=0,NULL,123456789012345678.0001) FROM digits a,digits b,digits c,digits d,digits e,digits f',
  )
  const table = 'sample.inventory'
  const signal = AbortSignal.timeout(120000)
  observation = await openObservation(
    { connectionFor: () => ({ type: 'mysql', scope: { tables: [table] }, database: 'sample' }) },
    1,
    { tables: [table], signal },
    { openMysql: connect, readTableMetas },
  )
  const read = (req) => readCut(observation, req, signal)
  const start = Date.now()
  const result = await profile(read, table, { sample: 12, window: 'ends', fullBasic: true })
  assert.equal(result.rows, 1000000)
  assert.deepEqual(result.primaryKey, ['site', 'sku'])
  assert.ok(result.basicComplete)
  assert.equal(result.details.checks.length, 1)
  assert.ok(result.fields[3].definition.generated)
  assert.equal(result.fields[2].nulls, 100000)
  const basicMs = Date.now() - start
  const stats = await read({ op: 'keyStats', table, left: { table, keys: ['site', 'sku'] } })
  assert.equal(stats.distinct, 1000000)
  console.log({
    population: result.rows,
    basicMs,
    distinct: stats.distinct,
    aggregateMs: Date.now() - start - basicMs,
  })
} finally {
  observation?.close()
  db?.destroy()
  if (processHandle) {
    processHandle.kill('SIGTERM')
    await exited
  }
  await rm(root, { recursive: true, force: true })
}
