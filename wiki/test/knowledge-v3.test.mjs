import { openKnowledgeObservation, planStage } from './knowledge-fixture.mjs'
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
test('supplement identities require reviewed continuity and explicit endpoints', () => {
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
  assert.notEqual(local.entity, extra.entity)
  const edge = { id: 'edge', statement: { object: 'b', right: 'b' } }
  assert.deepEqual(resolveEndpoints([local, extra, edge]), {})
})

import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/knowledge/database.js'
import { createKnowledge } from '../src/knowledge/engine.js'
import { compileBook, projectBook } from '../src/knowledge/ontology.js'
import { streamComparison } from '../src/knowledge/comparison.js'
import { ranking, excerpts, searchText } from '../src/knowledge/search.js'

function recordConcept(ref, grain) {
  return { name: '经理', role: 'entity', grain, mappings: [{ ref, paths: [] }] }
}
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
    openKnowledgeObservation,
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
  const kb = createKnowledge({
    db,
    datasource,
    reason: Object.assign(async (arg) => {
      const result = planStage(arg)
      if (arg.stage === 'control' && arg.packet.workspace) await reason.afterReview?.(arg)
      if (arg.stage === 'control' && arg.global && result.tasks.length && arg.packet.unseen.length === 2) {
        const [a, b] = ['scope.dialogs', 'scope.users'].map(
          (asset) => arg.packet.unseen.find((x) => x.asset === asset).id,
        )
        result.tasks[0].refs = [a, b]
        result.tasks[0].plans = [
          { op: 'measure', left: { ref: a, keys: ['createBy'] }, right: { ref: b, keys: ['id'] } },
        ]
      }
      return result ?? reason(arg)
    }, reason),
  })
  const bind = (id, compare = true) =>
    kb.bind({ type: datasource.get(id).type, name: 's' + id, datasourceId: id, mode: 'all', compare })
  return { kb, db, bind, reads, root }
}
test('model-selected global measurement is ordered, scoped, snapshot-bound and never persists raw ids', async (t) => {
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
  reason.repair = true
  const { kb, bind, reads, root } = await environment(t, reason)
  const l = await bind(1)
  const initial = await kb.start(l.id)
  assert.equal((await kb.status()).preflight.code, 'ready')
  const r = await bind(2)
  await kb.start(r.id)
  assert.ok(!reads.some((x) => x[1] === 'orderedKeys'))
  const global = await kb.start('global')
  assert.equal(global.summary.crossClaims, 1)
  assert.equal(global.summary.crossMeasurements, 1)
  assert.equal((await kb.release(l.id)).id, initial.release)
  const repeat = await kb.start('global')
  assert.equal(repeat.summary.crossMeasurements, 1)
  assert.equal(reads.filter((x) => x[1] === 'orderedKeys').length, 0)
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
test('published inputs need no second comparison grant', async (t) => {
  const { kb, bind, reads } = await environment(t, model)
  for (const id of [1, 2]) await kb.start((await bind(id, false)).id)
  assert.ok(!reads.some((x) => x[1] === 'orderedKeys'))
  assert.equal((await kb.status()).preflight.ready, true)
  assert.equal((await kb.start('global')).summary.crossMeasurements, 1)
})
test('resume reviews 24 remaining claims, repairs the original rejection and independently surveys omissions', async (t) => {
  const stages = []
  const reason = async (task) => {
    const { stage, packet } = task
    stages.push([stage, packet.claims?.length])
    const result = model(task)
    if (stage === 'discover')
      return {
        claims: Array.from({ length: 36 }, (_, i) => ({ ...result.claims[0], concept:recordConcept(packet.context[0].id,'单条记录'), grain:'单条记录', text: '草稿' + i })),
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
  reason.repair = true
  const { kb, bind } = await environment(t, reason)
  const s = await bind(2)
  const start = await kb.start(s.id, { budget: { calls: 3 } })
  assert.equal(start.summary.facts, 12)
  assert.equal(start.incomplete, true)
  const next = await kb.start(s.id, { resume: start.id })
  assert.equal(next.summary.facts, 36)
  const {events}=await kb.executionEvents(s.id,next.id)
  assert.deepEqual([...new Set(events.map(e=>e.attempt))],[1,2])
  const repairs=events.filter(e=>e.stage==='repair'&&e.event==='start')
  const review=events.filter(e=>e.stage==='review'&&e.event==='start')
  assert.equal(repairs.length,1)
  const returned = events.find(e=>e.stage==='review' && e.repairs===1)
  assert.equal(returned.attempt,2)
  assert.equal(review.find(e=>e.node===returned.node).revisit,review[1].node)
  assert.equal(repairs[0].revisit,returned.node)
  assert.equal(review.at(-1).parent,repairs[0].node)
  assert.equal(review.at(-1).revisit,returned.node)
  assert.equal(next.elapsed.attempts, 2)
  assert.equal(next.elapsed.activeMs, next.attemptsLog[0].cost.ms + next.cost.ms)
  assert.equal(next.elapsed.elapsedMs, next.elapsed.activeMs + next.elapsed.pausedMs)
  assert.equal(next.attemptsLog[0].status, 'partial')
  assert.equal(next.status, 'done', JSON.stringify(next.gaps))
  assert.deepEqual(
    stages.map((x) => x[0]),
    ['discover', 'review', 'review', 'review', 'repair', 'review'],
  )
  assert.deepEqual(
    stages.filter((x) => x[0] === 'review').map((x) => x[1]),
    [12, 12, 12, 1],
  )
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
  reason.repair = true
  const { kb, bind } = await environment(t, reason)
  const local = await kb.start((await bind(2)).id)
  assert.equal(local.status, 'partial')
  assert.deepEqual(stages, ['discover', 'review', 'repair', 'repair'])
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
      result.claims[0].grain='单条记录'
      result.claims[0].concept=recordConcept(ref,'单条记录')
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
  reason.repair = true
  const { kb, bind } = await environment(t, reason)
  const s = await bind(2)
  const r = await kb.start(s.id)
  assert.equal(r.summary.facts, 13)
  assert.equal(r.timings.repair.calls, 2)
  assert.deepEqual(stages, ['discover', 'review', 'repair', 'review', 'repair', 'review'])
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
  reason.repair = true
  const { kb, bind } = await environment(t, reason)
  const s = await bind(2)
  const partial = await kb.start(s.id, { budget: { calls: 4 } })
  assert.equal(partial.summary.facts, 1)
  assert.equal(partial.progressInfo.pendingReview, 0) // stop before authoring if no review slot remains
  assert.ok(partial.gaps.every((x) => x.reason !== 'missing review'))
  assert.equal((await kb.status()).runs[0].resumable, true)
  const next = await kb.start(s.id, { resume: partial.id })
  assert.equal(next.summary.facts, 2)
  assert.deepEqual(stages, ['discover', 'review', 'repair', 'review'])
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
  reason.repair = true
  const { kb, bind } = await environment(t, reason)
  const result = await kb.start((await bind(2)).id)
  assert.equal(result.cost.actions, 10)
  assert.equal(result.summary.facts, 1)
  assert.ok(result.gaps.some((g) => g.reason.includes('值域授权')))
  assert.ok(result.gaps.some((g) => g.reason.includes('工具额度')))
  assert.deepEqual(stages, ['discover', 'review', 'repair'])
})

test(
  'source leases overlap across stores and owners; a cancelled owner cannot cut off another run',
  { timeout: 5000 },
  async (t) => {
    const gate = Promise.withResolvers(),
      ready = Promise.withResolvers()
    let entered = 0
    const reason = async (task) => {
      if (task.stage === 'discover') {
        if (++entered === 3) ready.resolve()
        await gate.promise
      }
      return model(task)
    }
    const a = await environment(t, reason),
      b = await environment(t, reason)
    const [x, y, z] = await Promise.all([a.bind(1), a.bind(2), b.bind(1)])
    const jobs = [a.kb.start(x.id), a.kb.start(y.id), b.kb.start(z.id)]
    await ready.promise
    const state = await a.kb.status({ limit: 1 })
    assert.equal(state.activeRunIds.length, 2)
    assert.equal(state.runs.length, 2)
    await assert.rejects(a.kb.start(x.id), /busy/)
    a.kb.cancel(state.runs.find((r) => r.owner === x.id).id)
    gate.resolve()
    const result = await Promise.allSettled(jobs)
    assert.deepEqual(
      result.map((x) => x.status),
      ['rejected', 'fulfilled', 'fulfilled'],
    )
    assert.equal(await a.kb.release(x.id), null)
    assert.ok(await a.kb.release(y.id))
    assert.ok(await b.kb.release(z.id))
  },
)

test(
  'global publish uses pinned versions and consumes only events from its start cut',
  { timeout: 5000 },
  async (t) => {
    const gate = Promise.withResolvers(),
      ready = Promise.withResolvers()
    const { kb, bind } = await environment(t, async (task) => {
      if (task.global && task.stage === 'discover') {
        ready.resolve()
        await gate.promise
      }
      return model(task)
    })
    const left = await bind(1),
      right = await bind(2)
    const [a, b] = await Promise.all([kb.start(left.id), kb.start(right.id)])
    const compiling = kb.start('global')
    await ready.promise
    const newer = await kb.start(right.id, { force: true })
    gate.resolve()
    const result = await compiling
    const release = await kb.release('global')
    assert.equal(result.release, release.id)
    assert.deepEqual(release.input, { [left.id]: a.release, [right.id]: b.release })
    assert.notEqual(newer.release, b.release)
    assert.deepEqual(
      (await kb.status()).pending.changes.map((x) => x.owner),
      [right.id],
    )
    await kb.start('global')
    assert.equal((await kb.release('global')).input[right.id], newer.release)
  },
)

test('expired writer cannot heartbeat or publish after another attempt takes its slot', async (t) => {
  const { db } = await environment(t, model)
  const row = { id: 'a', kind: 'lease', owner: 'a', at: 'now', rev: 'old', until: Date.now() - 1 }
  await db.commit([row])
  const heartbeat = { ...row, until: Date.now() + 10000 }
  const guards = [['lease', 'a', 'old', true]]
  await assert.rejects(db.commit([heartbeat], guards), /expired lease/)
  await db.commit([{ ...heartbeat, rev: 'new' }], [['lease', 'a', 'old']])
  await assert.rejects(db.commit([row], guards), /version conflict/)
  assert.equal((await db.get('lease', 'a')).rev, 'new')
})

test('several small repairs are reviewed together with no unrelated blind assets', async (t) => {
  const sizes = []
  const reason = async (task) => {
    const { packet, stage } = task
    if (stage === 'review') {
      sizes.push(packet.claims.length)
      assert.ok(packet.blind.every((p) => packet.claims.some((c) => c.refs.includes(p.id))))
    }
    if (stage === 'discover') {
      const refs = packet.context.map((p) => p.id)
      return {
        claims: refs.map((ref) => ({ ...claim, refs: [ref] })),
        gaps: [],
        followUps: refs.map((ref) => ({ ref, kind: 'attribute', reason: '属性核验' })),
      }
    }
    if (stage === 'repair')
      return {
        results: packet.requests.map((r) => ({
          index: r.index,
          claims: [{ ...claim, text: '核验属性', refs: [r.ref] }],
          gaps: [],
        })),
      }
    return model(task)
  }
  reason.repair = true
  const { kb, bind } = await environment(t, reason)
  await kb.start((await bind(1)).id)
  await kb.start((await bind(2)).id)
  sizes.length = 0
  await kb.start('global')
  assert.deepEqual(sizes, [2, 2])
})

test('a partial release still composes reviewed objects and leaves pending exploration resumable', async (t) => {
  const reason = async (task) => {
    if (task.stage !== 'discover') return model(task)
    const {
      claims: [c],
    } = model(task)
    return {
      claims: [c, { ...c, text: '独立属性' }],
      gaps: [],
      followUps: [{ kind: 'check', ref: c.refs[0], reason: '核实范围' }],
    }
  }
  reason.repair = true
  reason.compose = async ({ packet }) => ({ order: packet.items.map((x) => x.id) })
  const { kb, bind } = await environment(t, reason)
  const r = await kb.start((await bind(2)).id, { budget: { calls: 4 } })
  assert.ok(r.incomplete)
  assert.equal(r.summary.writerCalls, 1)
  assert.equal(r.summary.facts, 2)
  assert.equal(r.remaining.queue.todo.length, 1)
})

test('retrying a failed article publishes the verified text even with no new facts', async (t) => {
  let retry = false
  const reason = async (task) => {
    if (task.stage !== 'discover') return model(task)
    const {
      claims: [c],
    } = model(task)
    return { claims: [c, { ...c, text: '独立属性' }], gaps: [] }
  }
  reason.compose = ({ packet }) => {
    if (!retry) throw Error('writer unavailable')
    return {
      order: packet.items.map((x) => x.id),
      lead: { text: packet.items[0].text, claims: [packet.items[0].id] },
    }
  }
  reason.verify = () => ({ accept: true, reason: '核对通过' })
  const { kb, bind } = await environment(t, reason)
  const source = await bind(2)
  const first = await kb.start(source.id)
  assert.equal(first.summary.pagesToRewrite, 1)
  retry = true
  const second = await kb.start(source.id)
  assert.equal(second.summary.reviewedPages, 1)
  assert.equal(second.summary.pagesToRewrite, 0)
  assert.equal(second.summary.newClaims, 0)
  assert.ok(second.release && second.release !== first.release)
  const third = await kb.start(source.id)
  assert.equal(third.summary.writerCalls, 0)
  assert.equal(third.summary.reviewedPages, 1)
})

test('a paused global attempt retains its original source revisions and leaves subsequent changes pending', async (t) => {
  let pause = true
  const { kb, bind } = await environment(t, (task) => {
    if (task.global && pause && task.stage === 'review') throw Error('review interrupted')
    return model(task)
  })
  const left = await bind(1),
    right = await bind(2)
  const versions = await Promise.all([kb.start(left.id), kb.start(right.id)])
  await assert.rejects(kb.start('global'), /review interrupted/)
  const paused = (await kb.status()).runs.find((r) => r.owner === 'global')
  const next = await kb.start(right.id, { force: true })
  assert.notEqual(next.release, versions[1].release)
  pause = false
  await kb.start('global', { resume: paused.id })
  assert.equal((await kb.release('global')).input[right.id], versions[1].release)
  assert.deepEqual(
    (await kb.status()).pending.changes.map((x) => x.owner),
    [right.id],
  )
})

test('separate review chunks keep the same subject together and retain a decision per candidate', async (t) => {
  const groups = []
  const { kb, bind } = await environment(t, (task) => {
    const result = model(task)
    if (task.stage === 'discover') {
      result.claims = Array.from({ length: 24 }, (_, i) => ({
        ...result.claims[0],
        subject: i % 2 ? '账户' : '流水',
        text: '核对' + i,
      }))
    }
    if (task.stage === 'review') groups.push([...new Set(task.packet.claims.map((c) => c.subject))])
    return result
  })
  const r = await kb.start((await bind(2)).id)
  assert.deepEqual(groups, [['流水'], ['账户']])
  assert.equal(r.summary.reviewed, 24)
  assert.equal(r.summary.reviewBatches, 2)
})

test('revoking access during a comparison closes both streams without publishing', async (t) => {
  let closed = 0
  const side = () => ({
    b: {},
    e: { asset: 'scope.x' },
    endpoint: { keys: ['id'] },
    async *read() {
      try {
        for (let n = 0; n < 4500; n++) yield [n]
      } finally {
        closed++
      }
    },
  })
  const job = {
    signal: new AbortController().signal,
    scanned: 0,
    bytes: 0,
    budget: { scanRows: 10000, scanBytes: 100000 },
  }
  await assert.rejects(
    streamComparison(side(), side(), ['integer'], job, async () => false),
    /grant changed/,
  )
  assert.equal(closed, 2)
  assert.ok(job.scanned < 9000)
})

test('compile choices restrict the snapshot and reject stale versions, duplicates and empty inputs', async (t) => {
  const { kb, bind } = await environment(t, model)
  const left = await bind(1, false), right = await bind(2, false)
  await Promise.all([kb.start(left.id), kb.start(right.id)])
  const before = await kb.status()
  const choice = { id: left.id, version: before.heads[left.id] }
  for (const selection of [[], [choice,choice], [{ ...choice, version:'stale' }]])
    await assert.rejects(kb.pin(selection))
  const pin = await kb.pin([choice])
  assert.deepEqual(pin.bindings.map(x=>x.id), [left.id])
  assert.deepEqual(pin.locals.map(x=>x.owner), [left.id])
  assert.deepEqual(pin.localProof, new Set(pin.locals[0].evidence))
  await kb.start('global')
  const restricted = await kb.start('global', {pin: await kb.pin([choice])})
  assert.equal(restricted.summary.crossMeasurements, 0)
  assert.deepEqual((await kb.release('global')).input, { [left.id]:choice.version })
  assert.ok(before.bindings.every(b=>!b.allowQuery && !b.domain))
  await kb.revoke(right.id)
  await assert.rejects(kb.pin(before.preflight.participants))
  assert.ok(await kb.pin([choice]))
})

test('V6 core is formally readable during exploration and a crashed controller resumes on the same input', async (t) => {
  let interrupt = true,
    discovered = 0,
    observed
  const reason = async (task) => {
    if (task.stage === 'discover') {
      discovered++
      const r = model(task)
      r.claims[0].grain = '一条用户记录'
      r.claims[0].concept = recordConcept(task.packet.context[0].id, r.claims[0].grain)
      return r
    }
    if (task.stage === 'control') {
      observed = await kb.view({ owner: b.id, currentOnly: true, includeCatalog: true })
      if (interrupt) throw Error('survey interrupted')
      return { claims: [], gaps: [] }
    }
    return model(task)
  }
  reason.afterReview = reason
  const { kb, bind, db } = await environment(t, reason)
  const b = await bind(2)
  await assert.rejects(kb.start(b.id), /survey interrupted/)
  assert.equal(observed.stage, 'core')
  assert.ok(observed.pages.length)
  const paused = (await kb.status()).runs[0]
  assert.equal(paused.latestStage, observed.version)
  assert.ok(paused.resumable)
  interrupt = false
  const done = await kb.start(b.id, { resume: paused.id })
  assert.equal(done.id, paused.id)
  assert.equal(discovered, 1)
  assert.equal(done.stageNumber, 2)
  const last = await kb.release(b.id)
  assert.equal(last.parent, paused.latestStage)
  assert.equal(last.members.length, 1)
  assert.equal(last.stage, 'completed')
  assert.equal((await db.list('publicationStage', b.id)).length, 2)
})

test('V6 no-delta global compilation rechecks the full scope and unrelated update preserves source snapshot', async (t) => {
  const { kb, bind } = await environment(t, model)
  const a = await bind(1),
    b = await bind(2)
  await kb.start(a.id)
  const v = await kb.view({ owner: a.id, includeCatalog: true })
  await kb.start(b.id)
  await kb.view({ owner: a.id, expectedSnapshot: v.snapshotId })
  const first = await kb.start('global')
  const repeat = await kb.start('global')
  assert.notEqual(repeat.release, first.release)
  assert.ok(repeat.cost.calls > 0)
  assert.equal(repeat.cost.writing, 0)
})

test('a reviewed cross-source restriction can publish before survey without enabling joins', async (t) => {
  let interim
  const reason = async (task) => {
    if (!task.global) {
      const result = model(task)
      if (task.stage === 'discover') result.claims[0].grain = '一条业务记录'
      return result
    }
    if (task.stage === 'review') {
      const answer = model(task)
      for (const row of answer.reviews) row.interpretation = true
      return answer
    }
    if (task.stage === 'control') {
      interim = await kb.view({ currentOnly: true, includeCatalog: true })
      return
    }
    const refs = task.packet.context.map((x) => x.id)
    const proof = (await task.explore({ action: 'receipts', ref: refs[0] })).receipts.find(
      (x) => x.data.kind === 'measure',
    )
    return {
      claims: [{ ...claim, refs: [...refs, proof.id], fact: { ref: proof.id, stat: 'intersection' } }],
      gaps: [],
    }
  }
  reason.afterReview = (task) => (task.global ? reason(task) : undefined)
  const { kb, bind } = await environment(t, reason)
  for (const id of [1, 2]) await kb.start((await bind(id)).id)
  const run = await kb.start('global')
  assert.equal(interim.stage, 'core')
  assert.equal(interim.catalog.coverage.usableRelations, 0)
  assert.ok(interim.pages.some((p) => p.facts.some((f) => f.owner === 'global' && f.interpreted)))
  assert.equal((await kb.release('global')).parent, interim.version)
  assert.equal(run.stageNumber, 2)
})
