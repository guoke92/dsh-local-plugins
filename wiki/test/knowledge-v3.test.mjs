import test from 'node:test'
import assert from 'node:assert/strict'
import { digest } from '../src/knowledge/database.js'
import { adjudicate } from '../src/knowledge/publication.js'
import { resolveEndpoints, describeObject } from '../src/knowledge/ontology.js'
import { stamped } from '../src/knowledge/reading.js'

const profile = (id, asset = id, owner = 'db') => ({
  id,
  asset,
  owner,
  grants: ['g'],
  expires: 500,
  data: {
    kind: 'profile',
    rows: 17,
    sampled: 17,
    fields: [
      { path: 'enable', comment: 'Y 正常 N 删除' },
      { path: 'id', nonNull: 17, distinct: 16 },
    ],
    primaryKey: ['id'],
  },
})
const a = profile('a'),
  b = profile('b')
const m = {
  id: 'm',
  owner: 'db',
  asset: 'a',
  grants: ['g'],
  deps: ['a', 'b'],
  expires: 500,
  plan: { op: 'measure', left: { ref: 'a', keys: ['id'] }, right: { ref: 'b', keys: ['id'] } },
  data: { kind: 'measure', i: 4, matchedRight: 5, matchedLeft: 13, joinRows: 15 },
}
const claim = {
  subject: '经理',
  topic: '机构经理',
  scope: '本次测量',
  type: 'entity',
  nature: 'observed',
  predicate: 'describes',
  text: '经理与账户键匹配',
  refs: ['a', 'b', 'm'],
}
function judge(x) {
  const c = { ...claim, ...x }
  return adjudicate(
    'db',
    [c],
    [{ index: 0, verdict: 'accept', reason: '查证', countercheck: '反例', fingerprint: digest(c) }],
    [a, b, m],
    [],
  )
}
test('4 matched keys are not 5 distinct names, negative metadata requires an observed scope', () => {
  for (const text of [
    '命中右侧 5 个不同名称',
    '该表没有字段注释或外键定义',
    '没有校验器',
    '数据库没有声明金额相等的约束',
  ])
    assert.equal(judge({ text }).approved.length, 0, text)
  const x = judge({ fact: { ref: 'm', stat: 'intersection' } }).approved[0]
  assert.match(x.statement.text, /4 个不同键.*5 行.*15 行/)
  assert.equal(judge({ fact: { ref: 'b', stat: 'distinct', field: 'id' } }).approved[0].assertion.value, 16)
})
test('only pure anchored definitions survive the observation window', () => {
  const common = { nature: 'declared', refs: ['a'], definition: 'a', definitionQuote: 'Y 正常 N 删除' }
  const r = { observations: { a: { at: '2026-12-26', expires: 500 } } }
  const mixed = judge({ ...common, text: '标识为 Y 正常 N 删除，当前有 17 行' }).approved[0]
  if (mixed) assert.equal(stamped(mixed, r).expires, 500)
  const def = judge({ ...common, text: 'Y 正常 N 删除' }).approved[0]
  assert.equal(stamped(def, r).expires, Number.MAX_SAFE_INTEGER)
})
test('supplements use the original object and UUID targets resolve uniquely', () => {
  const concept = {
    name: '账户',
    role: 'entity',
    grain: '一行',
    identity: 'id',
    namespace: '用户域',
    mappings: [{ ref: 'b', paths: ['id'] }],
  }
  const obj = (owner, grain) => ({
    owner,
    id: owner,
    statement: claim,
    ...describeObject(owner, { ...claim, concept: { ...concept, grain } }, [b], b),
  })
  const local = obj('db', '一个账户'),
    extra = obj('global', '账户表的一行')
  assert.equal(local.entity, extra.entity)
  const edge = { id: 'edge', statement: { object: 'b', right: 'b' } }
  assert.equal(resolveEndpoints([local, extra, edge]).edge.entity, local.entity)
})

import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/knowledge/database.js'
import { createKnowledge } from '../src/knowledge/engine.js'
import { compileBook, projectBook } from '../src/knowledge/ontology.js'
import { agenda } from '../src/knowledge/scheduler.js'
import { streamComparison } from '../src/knowledge/comparison.js'
import { ranking, excerpts, searchText } from '../src/knowledge/search.js'

function model({ stage, packet }) {
  if (stage === 'review')
    return {
      reviews: packet.claims.map((c, index) => ({
        index,
        verdict: 'accept',
        reason: '查证',
        countercheck: '例外',
      })),
    }
  if (stage === 'survey') return { claims: [], gaps: [] }
  const ref = packet.context[0].id
  return { claims: [{ ...claim, text: '本次范围', refs: [ref], subjectRef: ref }], gaps: [] }
}
async function environment(t, reason) {
  const root = await mkdtemp(join(tmpdir(), 'explore-'))
  const db = await openStore(root, 'v3')
  t.after(async () => {
    await db.close()
    await rm(root, { recursive: true })
  })
  const values = [9007199254740993n, 9007199254740994n, 9007199254740995n]
  const reads = []
  const datasource = {
    get: (id) => ({ id, type: id === 1 ? 'mongodb' : 'mysql', database: 'scope', host: 'local', scope: {} }),
    scanCatalog: (id) => ({ groups: [{ tables: [{ id: 'scope.' + (id === 1 ? 'dialogs' : 'users') }] }] }),
    knowledgeRead: async (id, q) => {
      reads.push([id, q.op])
      const field = id === 1 ? 'createBy' : 'id'
      const rows = id === 1 ? [null, values[0], values[0], values[2]] : values.slice(0, 2).map(String)
      if (q.op === 'metadata')
        return {
          rows: rows.length,
          columns: [{ name: field, dataType: id === 2 ? 'bigint' : undefined }],
          primaryKey: id === 2 ? ['id'] : [],
        }
      if (q.op === 'rows') return rows.map((v) => ({ [field]: v }))
      if (q.op === 'presence') return { rows: rows.length, nonNull: rows.filter(Boolean).length, distinct: 2 }
      if (q.op === 'orderedKeys') {
        assert.deepEqual(q.fields, [field])
        return (async function* () {
          for (const v of rows) yield [v]
        })()
      }
      throw Error('unexpected read')
    },
  }
  const kb = createKnowledge({ db, datasource, reason })
  const bind = (id, compare = true) =>
    kb.bind({ type: datasource.get(id).type, name: 's' + id, datasourceId: id, mode: 'all', compare })
  return { kb, db, bind, reads, root }
}
test('automatic global measurement is required, ordered, scoped, reusable and never persists raw ids', async (t) => {
  const packets = []
  const reason = async (task) => {
    packets.push(task.packet)
    if (!task.global || task.stage !== 'discover') return model(task)
    const refs = task.packet.context.map((x) => x.id)
    const proof = (await task.explore({ action: 'receipts', ref: refs[0] })).receipts.find(
      (x) => x.data.kind === 'measure',
    )
    assert.deepEqual(
      [
        proof.data.i,
        proof.data.left.duplicateGroups,
        proof.data.left.sharedRows,
        proof.data.left.missing,
        proof.data.matchedLeft,
        proof.data.joinRows,
      ],
      [1, 1, 2, 1, 2, 2],
    )
    return {
      claims: [{ ...claim, refs: [...refs, proof.id], fact: { ref: proof.id, stat: 'intersection' } }],
      gaps: [],
    }
  }
  reason.survey = true
  const { kb, bind, reads, root } = await environment(t, reason)
  const l = await bind(1)
  const initial = await kb.start(l.id)
  await assert.rejects(kb.start('global'), /两个已采集来源/)
  const r = await bind(2)
  await kb.start(r.id)
  assert.ok(!reads.some((x) => x[1] === 'orderedKeys'))
  const global = await kb.start('global')
  assert.equal(global.summary.crossClaims, 1)
  assert.equal(global.summary.crossMeasurements, 1)
  assert.equal((await kb.release(l.id)).id, initial.release)
  const repeat = await kb.start('global')
  assert.equal(repeat.cost.reads, 0)
  assert.equal(reads.filter((x) => x[1] === 'orderedKeys').length, 2)
  assert.ok(!JSON.stringify(packets).includes('900719925474099'))
  for (const ext of ['', '-wal']) {
    const raw = await readFile(join(root, 'v3', 'knowledge.sqlite' + ext)).catch((e) => {
      if (e.code !== 'ENOENT' || !ext) throw e
    })
    assert.ok(!raw?.includes('900719925474099'))
  }
  await kb.revoke(l.id)
  assert.ok(!(await kb.view()).pages.flatMap((p) => p.facts).some((f) => f.assertion.stat === 'intersection'))
})
test('missing comparison grant blocks compile without interfering with collection', async (t) => {
  const { kb, bind, reads } = await environment(t, model)
  for (const id of [1, 2]) await kb.start((await bind(id, id === 1)).id)
  assert.equal((await kb.status()).preflight.ready, false)
  await assert.rejects(kb.start('global'), /核对授权/)
  assert.ok(!reads.some((x) => x[1] === 'orderedKeys'))
})
test('resume reviews 24 remaining claims, repairs the original rejection and independently surveys omissions', async (t) => {
  const stages = []
  const reason = async (task) => {
    const { stage, packet } = task
    stages.push([stage, packet.claims?.length])
    const result = model(task)
    if (stage === 'discover')
      return {
        claims: Array.from({ length: 36 }, (_, i) => ({ ...result.claims[0], text: '草稿' + i })),
        gaps: [],
      }
    if (stage === 'review' && packet.claims[0]?.text === '草稿13') throw Error('wrong batch')
    if (stage === 'review' && packet.claims[0]?.text === '草稿12') result.reviews[1].verdict = 'repair'
    if (stage === 'repair') {
      assert.equal(packet.requests[0].claim.text, '草稿13')
      return { claims: [{ ...packet.requests[0].claim, text: '修订后' }], gaps: [] }
    }
    return result
  }
  reason.survey = true
  const { kb, bind } = await environment(t, reason)
  const s = await bind(2)
  const start = await kb.start(s.id, { budget: { calls: 2 } })
  assert.equal(start.summary.facts, 12)
  assert.equal(start.incomplete, true)
  const next = await kb.start(s.id, { resume: start.id })
  assert.equal(next.summary.facts, 36)
  assert.equal(next.status, 'done', JSON.stringify(next.gaps))
  assert.deepEqual(
    stages.map((x) => x[0]),
    ['discover', 'review', 'review', 'review', 'repair', 'review', 'survey'],
  )
  assert.deepEqual(
    stages.filter((x) => x[0] === 'review').map((x) => x[1]),
    [12, 12, 12, 1],
  )
})
test('no fixed 48-item cutoff, no automatic tenant crossing or name-only identity', () => {
  const p = profile('p', 'users', 'one')
  p.sourceType = 'mysql'
  p.data.fields = Array.from({ length: 81 }, (_, i) => ({ path: 'key' + i + 'Id', declared: 'BIGINT' }))
  assert.equal(agenda(false, [p], [{ id: 'one' }]).length, 81)
  const q = profile('q', 'org', 'two')
  q.data.fields = [
    { path: 'key2Id', declared: 'BIGINT' },
    { path: 'tenantId', declared: 'BIGINT' },
  ]
  const items = agenda(
    true,
    [p, q],
    [
      { id: 'one', compare: true },
      { id: 'two', compare: true },
    ],
  )
  assert.equal(items.length, 1)
  assert.match(items[0].reason, /租户/)
})
test('stream aborts safely on precision errors and budget ceilings, closing both iterators', async () => {
  for (const bad of [true, false]) {
    let closed = 0
    const side = (keys) => ({
      e: { asset: 't' },
      endpoint: { keys: ['id'] },
      read: async function* () {
        try {
          for (const v of keys) yield [v]
        } finally {
          closed++
        }
      },
    })
    const job = {
      signal: new AbortController().signal,
      scanned: 0,
      bytes: 0,
      budget: { scanRows: bad ? 100 : 3, scanBytes: 500 },
    }
    await assert.rejects(
      streamComparison(
        side([1, 2, 3]),
        side([1, bad ? Number.MAX_SAFE_INTEGER + 1 : 2]),
        ['integer'],
        job,
        () => true,
      ),
      bad ? /unsafe/ : /budget/,
    )
    assert.equal(closed, 2)
  }
})
test('article paragraphs are independently checked, reusable only with unchanged citations', async () => {
  const facts = ['会话有创建人', '记录来源于会话'].map((text, i) => ({
    id: 'a' + i,
    statement: { ...claim, text },
    objectModel: { mappings: [{ asset: 'a' }] },
    revisions: { decision: 'd' + i },
  }))
  const ids = facts.map((x) => x.id)
  const compose = () => ({
    order: ids,
    paragraphs: [
      { section: 'overview', text: '会话记录有创建人', claims: ids },
      { section: 'rule', text: '会话有 20 人', claims: ids },
    ],
  })
  const book = await compileBook('db', facts, compose, () => ({ accept: true, reason: '有依据' }))
  const page = book.rows[0]
  assert.equal(page.paragraphs.length, 1)
  assert.equal(projectBook([{ ...facts[0], expired: true }, facts[1]], [page])[1].paragraphs.length, 0)
  assert.equal((await compileBook('db', facts, () => assert.fail(), null, [page])).book.pages[0], page.id)
})
test('retrieval finds field aliases and exposes bounded claim pagination', () => {
  const s = { ...claim, concept: { mappings: [{ paths: ['conversationId'] }] } }
  const c = { id: 'a', statement: s, search: searchText(s, []) }
  assert.ok(ranking([c], '请问会话编号是什么').has('a'))
  assert.equal(ranking([c], '天气预报').size, 0)
  const result = {
    pages: [
      { id: 'p', edges: [], facts: Array.from({ length: 50 }, (_, i) => ({ id: 'f' + i })), inferences: [] },
    ],
    relations: [],
  }
  const first = excerpts(result, {})
  assert.equal(first.next, 24)
  assert.equal(excerpts(result, { offset: first.next }).pages[0].facts[0].id, 'f24')
})

test('two stagnant attempts on one hypothesis do not suppress another asset or survey', async (t) => {
  const stages = []
  const reason = async (task) => {
    stages.push(task.stage)
    if (task.stage === 'repair') return { claims: [], gaps: [] }
    const result = model(task)
    if (task.stage === 'discover')
      result.followUps = [
        { ref: task.packet.context[0].id, kind: 'identity', field: 'id', reason: '尚无业务定义' },
      ]
    return result
  }
  reason.survey = true
  const { kb, bind } = await environment(t, reason)
  const local = await kb.start((await bind(2)).id)
  assert.equal(local.status, 'partial')
  assert.deepEqual(stages, ['discover', 'review', 'repair', 'repair', 'survey'])
  const details = await kb.inspect(local.release)
  assert.equal(details.attempts.length, 2)
  assert.equal(details.attempts[0].id, details.attempts[1].id)
  assert.ok(details.gaps.some((x) => x.reason === '尚无业务定义'))
})

test('receipt field redundancy is safe only for the exact single key, and identity needs complete uniqueness', () => {
  const p = {
    id: 'p',
    owner: 'db',
    grants: ['g'],
    expires: 500,
    asset: 'a',
    deps: ['a'],
    plan: { op: 'presence', left: { ref: 'a', keys: ['id'] } },
    data: { kind: 'presence', field: 'id', rows: 17, distinct: 17, nonNull: 17 },
  }
  function evaluate(c) {
    const item = {
      ...claim,
      subjectRef: 'a',
      refs: ['a', 'p'],
      fact: { ref: 'p', field: 'id', stat: 'distinct' },
      ...c,
    }
    return adjudicate(
      'db',
      [item],
      [{ index: 0, verdict: 'accept', reason: '已查', countercheck: '完整', fingerprint: digest(item) }],
      [a, p],
      [],
    ).approved
  }
  assert.equal(evaluate({}).length, 1)
  assert.equal(evaluate({ fact: { ref: 'p', field: 'enable', stat: 'distinct' } }).length, 0)
  const id = { predicate: 'identifies', field: 'id' }
  assert.match(evaluate(id)[0].statement.text, /非空且唯一/)
  assert.equal(evaluate({ ...id, field: 'enable' }).length, 0)
  assert.equal(evaluate({ ...id, nature: 'declared' }).length, 0)
  p.data.nonNull = 16
  assert.equal(evaluate(id).length, 0)
  p.data.nonNull = 17
  p.data.distinct = 16
  assert.equal(evaluate(id).length, 0)
})

test('twelve scoped follow-ups run in two bounded batches, each reviewed before further dispatch', async (t) => {
  const stages = []
  const reason = async (task) => {
    const { stage, packet } = task
    stages.push(stage)
    const result = model(task)
    if (stage === 'discover') {
      const ref = packet.context[0].id
      result.followUps = Array.from({ length: 12 }, (_, i) => ({
        ref,
        field: 'id',
        kind: 'check' + i,
        reason: '检查' + i,
      }))
    }
    if (stage === 'repair') {
      assert.equal(packet.requests.length, 6)
      assert.ok(packet.examined.length)
      assert.ok(packet.remaining.actions <= 30)
      return {
        results: packet.requests.map((item) => ({
          index: item.index,
          claims: [{ ...result.claims[0], text: '针对' + item.reason }],
          gaps: [],
        })),
        followUps: [{ ref: packet.context[0].id, field: 'id', kind: 'unrelated', reason: '不应派发' }],
      }
    }
    return result
  }
  reason.survey = true
  const { kb, bind } = await environment(t, reason)
  const s = await bind(2)
  const r = await kb.start(s.id)
  assert.equal(r.summary.facts, 13)
  assert.equal(r.timings.repair.calls, 2)
  assert.deepEqual(stages, ['discover', 'review', 'repair', 'review', 'repair', 'review', 'survey'])
  const status = await kb.status()
  assert.equal(status.activeRunId, null)
  assert.equal(status.runs[0].timings.review.calls, 3)
  assert.equal(status.runs[0].resumable, false)
})

test('budget interruption between repair batches preserves unreviewed drafts without manufacturing failed reviews', async (t) => {
  const stages = []
  const reason = async (task) => {
    const { stage, packet } = task
    const result = model(task)
    stages.push(stage)
    if (stage === 'discover')
      result.followUps = [{ ref: packet.context[0].id, field: 'id', kind: 'check', reason: '检查' }]
    if (stage === 'repair')
      return { results: [{ index: 0, claims: [{ ...result.claims[0], text: '补证' }], gaps: [] }] }
    return result
  }
  reason.survey = true
  const { kb, bind } = await environment(t, reason)
  const s = await bind(2)
  const partial = await kb.start(s.id, { budget: { calls: 3 } })
  assert.equal(partial.summary.facts, 1)
  assert.equal(partial.progressInfo.pendingReview, 1)
  assert.ok(partial.gaps.every((x) => x.reason !== 'missing review'))
  assert.equal((await kb.status()).runs[0].resumable, true)
  const next = await kb.start(s.id, { resume: partial.id })
  assert.equal(next.summary.facts, 2)
  assert.deepEqual(stages, ['discover', 'review', 'repair', 'review', 'survey'])
})

test('an over-budget batch becomes a gap, with no recursive domain enumeration or fabricated decisions', async (t) => {
  const stages = []
  const reason = async (task) => {
    const { stage, packet } = task
    stages.push(stage)
    const result = model(task)
    if (stage === 'discover')
      result.followUps = ['domain', 'check'].map((kind) => ({
        ref: packet.context[0].id,
        field: 'id',
        kind,
        reason: '测试',
      }))
    if (stage === 'repair') {
      assert.equal(packet.requests.length, 1)
      assert.equal(packet.requests[0].kind, 'check')
      for (let i = 0; i <= 10; i++) await task.explore({ action: 'index' })
      assert.fail('per-batch allowance bypassed')
    }
    return result
  }
  reason.survey = true
  const { kb, bind } = await environment(t, reason)
  const result = await kb.start((await bind(2)).id)
  assert.equal(result.cost.actions, 10)
  assert.equal(result.summary.facts, 1)
  assert.ok(result.gaps.some((g) => g.reason.includes('值域授权')))
  assert.ok(result.gaps.some((g) => g.reason.includes('工具额度')))
  assert.deepEqual(stages, ['discover', 'review', 'repair', 'survey'])
})
