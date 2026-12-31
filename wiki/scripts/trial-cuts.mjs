import { knowledgeRead } from '../../datasource/src/knowledge.js'
import { openStore } from '../src/knowledge/database.js'
import { createKnowledge } from '../src/knowledge/engine.js'
import { packageFiles } from '../src/knowledge/package.js'
// Deliberately isolated test harness. The caller supplies disposable localhost ports.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { openCut } from '../../datasource/src/knowledge-cut.js'
import { createSecretBox } from '../../datasource/src/crypto.js'
import { openMysql } from '../../datasource/src/connector.js'
import { readCut, cutGroups, applyInventory } from '../src/knowledge/cut-reader.js'
import { profile, compare } from '../src/knowledge/evidence.js'
import { validatePlan, validGrain } from '../src/knowledge/protocol.js'
const { MongoClient, Decimal128 } = createRequire(new URL('../../datasource/package.json', import.meta.url))(
  'mongodb',
)
const [mysql, mongodb] = process.argv.slice(2).map(Number)
assert(mysql > 30000 && mongodb > 30000)
const database = 'cut_' + randomBytes(9).toString('hex')
const config = (type) => ({
  host: '127.0.0.1',
  type,
  database,
  username: type === 'mysql' ? 'root' : '',
  port: type === 'mysql' ? mysql : mongodb,
  scope: {},
})
const db = await openMysql({ ...config('mysql'), database: undefined }),
  client = new MongoClient('mongodb://127.0.0.1:' + mongodb + '/?directConnection=true')
const root = await mkdtemp(join(tmpdir(), 'cut-integration-')),
  secret = createSecretBox(randomBytes(32))
const signal = new AbortController().signal
const opts = (t) => ({
  tables: [database + '.' + t],
  run: 'trial',
  binding: t,
  grant: 'granted',
  limit: 1e8,
  signal,
})
const open = (type, t, previous) =>
  openCut({ connectionFor: config }, root, secret, type, { ...opts(t), previous })
const collection = client.db(database).collection('events')
let created = false,
  createdMongo = false
try {
  await db.query('CREATE DATABASE ' + database)
  created = true
  await db.query('USE ' + database)
  await db.query(
    'CREATE TABLE ledger(id bigint primary key, biz_no varchar(64), biz_type int, amount decimal(20,2)) ENGINE=InnoDB',
  )
  for (let id = 1; id <= 111182; id += 2000) {
    const values = Array.from({ length: Math.min(2000, 111183 - id) }, (_, i) => [
      id + i,
      'key' + (id + i),
      1,
      '2.10',
    ])
    await db.query('INSERT INTO ledger VALUES ?', [values])
  }
  await client.db(database).createCollection('events')
  createdMongo = true
  const [[{ n }]] = await db.query('SELECT COUNT(*) n FROM ledger')
  assert.equal(Number(n), 111182)
  if (!(await collection.countDocuments())) {
    await collection.insertMany(
      Array.from({ length: 7442 }, (_, i) => ({
        _id: i,
        tenant: 1,
        rounds: [
          {
            key: 'key' + (i + 1),
            fee: Decimal128.fromString('2.10'),
            ...(i === 3100 ? { rare: { value: null } } : {}),
          },
        ],
      })),
    )
  }
  for (let round = 1; round <= 3; round++) {
    const start = Date.now()
    const results = await Promise.allSettled([open('mysql', 'ledger'), open('mongodb', 'events')])
    for (const r of results) if (r.status === 'rejected') throw r.reason
    const [sql, mongo] = results.map((r) => r.value)
    const ms = Date.now() - start
    await collection.updateOne({ _id: 3100 }, { $unset: { rounds: '' } })
    await db.query('UPDATE ledger SET amount=0 WHERE id=1')
    await sql.close(true)
    const resumed = await open('mysql', 'ledger', sql.receipt)
    const tableName = database + '.ledger'
    const liveMeta = await knowledgeRead({ connectionFor: () => config('mysql') }, 1, {
      op: 'metadata',
      table: tableName,
      allowed: [tableName],
    })
    assert.ok(liveMeta.generation)
    assert.equal(liveMeta.generation, resumed.metadata(tableName).generation)
    const job = { scanned: 0, bytes: 0, budget: { scanRows: 200000, scanBytes: 1e8 } }
    const read = (req) => readCut(mongo, req, signal)
    const shape = await read({ op: 'structure', table: database + '.events' })
    const data = applyInventory(await profile(read, database + '.events'), shape)
    assert(data.fields.some((f) => f.path === 'rounds.rare.value' && f.nulls === 1))
    const plan = validatePlan({
      op: 'measure',
      left: {
        ref: 'a',
        keys: ['tenant', 'rounds.key'],
        expand: 'rounds',
        amount: { field: 'rounds.fee', scale: 2 },
      },
      right: {
        ref: 'b',
        keys: ['biz_type', 'biz_no'],
        filter: { biz_type: 1 },
        amount: { field: 'amount', scale: 2 },
      },
    })
    assert(validGrain({ data }, plan.left))
    const a = await cutGroups({ read, e: { asset: database + '.events' }, endpoint: plan.left }, job)
    const b = await cutGroups(
      {
        read: (req) => readCut(resumed, req, signal),
        e: { asset: database + '.ledger' },
        endpoint: plan.right,
      },
      job,
    )
    const r = compare(a, b)
    assert.equal(r.i, 7442)
    assert.equal(r.mismatches, 0)
    assert.equal(r.leftMatched, '1562820')
    await collection.insertOne({ _id: 999999, tenant: 1 })
    await collection.updateOne({ _id: 999999 }, { $set: { tenant: 2 } })
    await collection.deleteOne({ _id: 999999 })
    const delta = await mongo.supplement('child-' + round)
    assert.equal(delta.receipt.changes, 4)
    assert.equal(delta.receipt.assets[0].rows, 7442)
    const updated = await readCut(delta, { op: 'structure', table: database + '.events' }, signal)
    assert(!updated.fields.some((f) => f.path === 'rounds.rare.value'))
    await Promise.all([resumed.close(), mongo.close(), delta.close()])
    assert.deepEqual(await readdir(root), [])
    console.log({
      round,
      ms,
      total: Date.now() - start,
      matched: r.i,
      mismatches: r.mismatches,
      scan: job.scanned,
    })
    await reset()
  }
  if (process.argv.includes('--pipeline')) {
    const matrix = process.argv.includes('--matrix')
    for (let n = 1; n <= (matrix ? 3 : 1); n++) {
      await verifyPipeline(n, matrix)
    }
  }
} finally {
  if (created) await db.query('DROP DATABASE ' + database)
  if (createdMongo) await collection.drop()
  await client.close()
  db.destroy()
  await rm(root, { recursive: true, force: true })
}
async function reset() {
  await db.query('UPDATE ledger SET amount=2.10 WHERE id=1')
  await collection.updateOne(
    { _id: 3100 },
    { $set: { rounds: [{ key: 'key3101', fee: Decimal128.fromString('2.10'), rare: { value: null } }] } },
  )
}

// Deterministic reasoning stub. This exercises both real source adapters,
// the publication transaction and the offline projection, without model calls.
async function verifyPipeline(iteration, matrix) {
  const work = await mkdtemp(join(tmpdir(), 'pipeline-integration-'))
  const store = await openStore(work, 'example')
  const kind = (id) => (id === 1 ? 'mysql' : 'mongodb')
  const asset = (id) => database + (id === 1 ? '.ledger' : '.events')
  const datasource = {
    get: (id) => ({ id, ...config(kind(id)) }),
    scanCatalog: (id) => ({ groups: [{ tables: [{ id: asset(id) }] }] }),
    openKnowledgeCut: (id, options) => openCut({ connectionFor: config }, root, secret, kind(id), options),
  }
  let reuse = false
  const reason = async ({ stage, global, packet, explore }) => {
    if (stage === 'inventory')
      return { capture: packet.assets.map((asset) => ({ asset, sample: 24, window: 'ends' })) }
    if (stage === 'control') {
      const refs = packet.unseen.map((x) => x.id)
      const plans = []
      if (global && !reuse && refs.length) {
        const [left, right] = [2, 1].map((id) => packet.catalog.find((x) => x.asset === asset(id)).id)
        plans.push({
          op: 'measure',
          left: {
            ref: left,
            keys: ['tenant', 'rounds.key'],
            expand: 'rounds',
            amount: { field: 'rounds.fee', scale: 2 },
          },
          right: {
            ref: right,
            keys: ['biz_type', 'biz_no'],
            filter: { biz_type: 1 },
            amount: { field: 'amount', scale: 2 },
          },
        })
      }
      return {
        summary: '验证轮次与凭证粒度',
        unknown: [],
        tasks: refs.length ? [{ refs, goal: '核对范围', falsifier: '金额或主键不一致', plans }] : [],
      }
    }
    if (stage === 'review')
      return {
        reviews: packet.claims.map((x, index) => ({
          index,
          verdict: 'accept',
          reason: '观测范围一致',
          countercheck: '只陈述本次独立观测',
          topics: true,
          interpretation: true,
        })),
      }
    if (stage === 'audit') return { checked: packet.items.map((x) => x.id), issues: [] }
    if (stage === 'outline') return { chapters: [{ focus: '核对边界', refs: packet.items.map((x) => x.id) }] }
    assert.equal(stage, 'discover')
    if (global && reuse) return { claims: [], gaps: [], reuse: packet.known.map((c) => c.id) }
    const [first] = packet.context
    const row = {
      topic: '费用与流水',
      topics: [{ key: 'fee', title: '费用与流水' }],
      subject: '费用记录',
      scope: '本次独立观测',
      type: 'event',
      nature: 'observed',
      predicate: 'describes',
      refs: packet.context.map((x) => x.id),
    }
    if (global) {
      const [m] = packet.mission.receipts
      assert.equal(m.status, 'measured', m.reason)
      const proof = await explore({ action: 'read', ref: m.id })
      assert.equal(proof.data.i, 7442)
      assert.equal(proof.data.mismatches, 0)
      row.refs.push(m.id)
      row.dependsOn = packet.context.map((x) => packet.registry.find((r) => r.ref === x.id).claim)
      row.topics[0].members = row.dependsOn
      row.fact = { ref: m.id, stat: 'intersection' }
      row.text = '键相交不能单独证明费用的事件归属。'
    } else {
      row.grain = first.asset === asset(1) ? '流水行' : '事件文档'
      row.text =
        first.asset === asset(1)
          ? '流水按业务号和业务类型记录金额。'
          : '每份事件文档包含轮次，费用按轮次记录。'
    }
    return { claims: [row], gaps: [] }
  }
  reason.compose = ({ packet }) => ({
    lead: { text: '轮次与流水需要分别确认，键匹配不能证明事件归属。', claims: packet.items.map((i) => i.id) },
  })
  reason.verify = () => ({ accept: true, reason: '保留独立观测限制' })
  const kb = createKnowledge({ db: store, datasource, reason })
  try {
    const sources = await Promise.all(
      [1, 2].map((datasourceId) =>
        kb.bind({
          name: kind(datasourceId),
          type: kind(datasourceId),
          datasourceId,
          compare: true,
          mode: 'all',
        }),
      ),
    )
    for (let round = 1; round <= (matrix ? 2 : 3); round++) {
      if (matrix && round === 2) {
        await collection.updateOne({ _id: 2 }, { $set: { newAttribute: iteration } })
      }
      const started = Date.now()
      const targets = matrix && round === 2 ? sources.slice(1) : sources
      const locals = await Promise.all(targets.map((s) => kb.start(s.id)))
      const frozen = Date.now()
      const global = await kb.start('global')
      const view = await kb.view({ includeCatalog: true })
      assert(view.version && global.summary.crossMeasurements === 1, JSON.stringify(global.gaps))
      const files = packageFiles('example', 'global', view)
      assert(
        view.pages.some((p) => p.facts.some((c) => c.owner === 'global')),
        JSON.stringify(global.gaps),
      )
      assert.equal(view.catalog.coverage.usableRelations, 0)
      assert.equal(view.pages.find((p) => p.facts.some((c) => c.owner === 'global')).facts.length, 3)
      assert.equal(view.quality.state, 'passed')
      assert.deepEqual(await readdir(root), [])
      if (matrix) {
        const mongo = view.catalog.assets.find((a) => a.asset === asset(2))
        assert.equal(
          mongo.fields.some((f) => f.path === 'newAttribute'),
          round === 2,
        )
      }
      const end = Date.now()
      if (matrix && round === 1) {
        reuse = true
        const repeat = await kb.start('global')
        reuse = false
        assert.equal(repeat.unchanged, view.version)
        assert.deepEqual(await readdir(root), [])
      }
      console.log(
        JSON.stringify({
          iteration,
          pipeline: round,
          sources: frozen - started,
          compileAndExport: end - frozen,
          recompile: matrix && round === 1 ? Date.now() - end : undefined,
          claims: global.summary.facts,
          quality: view.quality.state,
          local: locals.map((x) => x.summary.facts),
          files: files.size,
        }),
      )
    }
  } finally {
    if (matrix) await collection.updateOne({ _id: 2 }, { $unset: { newAttribute: '' } })
    await store.close()
    await rm(work, { recursive: true, force: true })
  }
}
