import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { overlap } from '@local/contracts'
import { openStore, digest } from '../src/knowledge/database.js'
import { createKnowledge } from '../src/knowledge/engine.js'
import { profile, groupRows, compare, domain } from '../src/knowledge/evidence.js'
import { adjudicate } from '../src/knowledge/publication.js'
import { installAgents } from '../src/knowledge/agent.js'

const fixture = JSON.parse(
  await readFile(new URL('../docs/knowledge-system/reference/acceptance.json', import.meta.url)),
)
const statement = (ref, text = '时间窗口内的观测') => ({
  topic: '凭证',
  subject: '记录',
  nature: 'observed',
  type: 'event',
  scope: '本窗口',
  predicate: 'describes',
  text,
  refs: [ref],
})
const review = (c, index) => ({
  index,
  verdict: 'accept',
  reason: '命中原始记录',
  countercheck: '检查时间和重复',
  query: !!c.query,
})
const plan = (a, b) => ({
  op: 'measure',
  left: {
    ref: a,
    keys: ['tenant', 'receipt'],
    latest: { by: ['tenant', 'session'], version: 'version' },
    amount: { field: 'cost', scale: 2 },
  },
  right: {
    ref: b,
    keys: ['tenant', 'voucher'],
    filter: { posted: true },
    amount: { field: 'amountCents', scale: 0, sign: 'type', positive: 'charge', negative: 'reversal' },
  },
})
async function setup(t, author, judge = (arg) => ({ reviews: arg.packet.claims.map(review) })) {
  const root = await mkdtemp(join(tmpdir(), 'test-knowledge-'))
  const db = await openStore(root, 'base')
  t.after(async () => {
    await db.close()
    await rm(root, { recursive: true })
  })
  const rows = { 1: structuredClone(fixture.mongoEvents), 2: structuredClone(fixture.mysqlLedger) }
  let calls = 0
  const ds = {
    async get(id) {
      return { id, type: id === 1 ? 'mongodb' : 'mysql', database: 'sample', scope: {}, host: 'local' }
    },
    async scanCatalog(id) {
      return { groups: [{ tables: [{ id: 'sample.t' + id }] }] }
    },
    async knowledgeRead(id, s) {
      calls++
      if (s.op === 'metadata')
        return {
          columns: Object.keys(rows[id][0]).map((name) => ({ name, dataType: 'text' })),
          rows: rows[id].length,
        }
      if (s.op === 'rows') return rows[id].slice(0, s.limit)
      throw Error('not implemented')
    },
    async runReadonly(id, sql) {
      assert.equal(id, 2)
      assert.match(sql, /FROM `sample`\.`t2` LIMIT 3/)
      return { rows: [{ n: 6 }], truncated: false }
    },
  }
  const kb = createKnowledge({
    db,
    datasource: ds,
    reason: async (arg) => (arg.stage === 'review' ? judge(arg) : author(arg)),
  })
  const bind = async (id) =>
    kb.bind({
      name: 'db' + id,
      type: (await ds.get(id)).type,
      datasourceId: id,
      mode: 'all',
      compare: true,
      allowQuery: true,
    })
  return { root, kb, db, rows, bind, calls: () => calls, ds }
}
test('manual cross-source release, evidence lineage, no circular association, scoped query and revocation', async (t) => {
  let comparisons = 0
  const { kb, bind } = await setup(t, async ({ packet, global, explore }) => {
    const all = await explore({ action: 'index' })
    if (!global) {
      const item = all[0]
      const fact = statement(item.id)
      if (item.asset === 'sample.t2') fact.query = { ref: item.id, fields: ['id'] }
      return {
        claims: [
          fact,
          {
            ...statement(item.id, '需要进一步验证'),
            nature: 'inferred',
            alternative: '多个系统',
            falsifier: '补充规则',
          },
        ],
        gaps: [],
      }
    }
    const [a, b] = ['sample.t1', 'sample.t2'].map(
      (name) => all.find((x) => x.asset === name && x.kind === 'profile').id,
    )
    const e = await explore({ action: 'request', plan: plan(a, b) })
    assert.deepEqual([e.data.a, e.data.b, e.data.i, e.data.joinRows], [3, 4, 3, 4])
    assert.deepEqual(
      [e.data.leftMatched, e.data.rightMatched, e.data.right.total, e.data.mismatches],
      ['1700', '1700', '2100', 0],
    )
    comparisons++
    return { claims: [{ ...statement(a, '三组共同凭证'), nature: 'derived', refs: [a, b, e.id] }], gaps: [] }
  })
  const a = await bind(1),
    b = await bind(2)
  await kb.start(a.id)
  const first = await kb.release(a.id)
  await kb.start(b.id)
  assert.equal((await kb.view()).version, null)
  assert.equal((await kb.view({ owner: a.id })).pages[0].inferences.length, 0)
  assert.equal((await kb.view({ owner: a.id, inferences: true })).pages[0].inferences.length, 1)
  const g = await kb.start('global')
  assert.equal(comparisons, 1)
  assert.equal((await kb.status()).pending.changes.length, 0)
  const local = await kb.view({ owner: a.id })
  assert.equal(local.version, first.id)
  assert.equal(local.relations.length, 1)
  const current = await kb.view()
  assert.equal(current.pages[0].facts.length, 3)
  const link = current.pages[0].facts.find((x) => x.owner === 'global')
  const proof = await kb.explain('global', g.release, link.id)
  assert.equal(proof.evidence.length, 3)
  const args = {
    owner: 'global',
    version: g.release,
    claim: current.pages[0].facts.find((x) => x.query).id,
    fields: ['id'],
    limit: 2,
    count: true,
  }
  await kb.query(args, { maxRows: 5 })
  await assert.rejects(kb.query({ ...args, fields: ['voucher'] }, { maxRows: 5 }))
  await kb.feedback('global', g.release, 'message', '待证')
  await kb.feedback('global', g.release, 'message', '待证')
  assert.equal((await kb.status()).pending.changes.length, 1)
  await kb.start('global')
  assert.equal(comparisons, 2)
  await assert.rejects(kb.query(args, { maxRows: 5 }))
  await kb.revoke(b.id)
  assert.equal((await kb.view()).pages[0].facts.length, 1)
  assert.equal((await kb.view({ owner: a.id })).relations.length, 0)
  await assert.rejects(kb.explain('global', g.release, link.id))
  await assert.rejects(kb.rollback('global', g.release))
})
test('file anchors per statement, revision changes, rollback, and no stale current use', async (t) => {
  const { kb, root: storage } = await setup(t, async ({ packet, global }) => {
    if (global) return { claims: [], gaps: [] }
    const ref = packet.context[0].id
    return {
      claims: [
        statement(ref),
        { ...statement(ref), nature: 'declared', anchors: [{ ref, line: 1, quote: '规则' }] },
      ],
      gaps: [],
    }
  })
  const root = join(storage, 'docs')
  await mkdir(root)
  await writeFile(join(root, 'a.md'), '规则 A')
  const b = await kb.bind({ type: 'doc', name: '规则', root })
  const r = await kb.start(b.id)
  assert.equal(r.summary.facts, 1)
  assert.equal(r.gaps[0].reason, 'missing source anchor')
  await kb.start('global')
  await writeFile(join(root, 'a.md'), '规则 B')
  await kb.start(b.id)
  assert.equal((await kb.view()).pages.length, 0)
  const v = await kb.view({ owner: b.id, version: r.release })
  const p = await kb.explain(b.id, r.release, v.pages[0].facts[0].id)
  assert.equal(p.evidence[0].data.fragments[0].text, '规则 A')
  assert.equal(p.active, false)
  assert.notEqual(await kb.rollback(b.id, r.release), r.release)
})
test('resume recovers durable captures, empty scope fails closed, host changes suspend results', async (t) => {
  let fail = true
  const { kb, bind, calls, ds } = await setup(t, async ({ packet }) => {
    if (fail) throw Error('session gone')
    return { claims: [statement(packet.context[0].id)], gaps: [] }
  })
  await assert.rejects(kb.bind({ type: 'mysql', mode: 'selected', tables: [], name: 'db', datasourceId: 2 }))
  const b = await bind(2)
  await assert.rejects(kb.start(b.id), /session gone/)
  const status = await kb.status(),
    n = calls()
  assert.equal(status.runs[0].status, 'paused')
  assert.equal(await kb.release(b.id), null)
  fail = false
  await kb.start(b.id, { resume: status.runs[0].id })
  assert.equal(calls(), n)
  ds.get = async () => ({ host: 'different' })
  assert.equal((await kb.view({ owner: b.id })).pages.length, 0)
})
test('empty sample demands a population check and large domains never masquerade as complete', async () => {
  const p = await profile(
    async (s) =>
      s.op === 'metadata'
        ? { columns: [{ name: 'x' }], rows: 700 }
        : s.op === 'rows'
          ? [{ x: null }]
          : { rows: 700, nonNull: 550, distinct: 24 },
    'a',
  )
  assert.equal(p.fields[0].nonNull, 0)
  assert.equal(p.exact[0].nonNull, 550)
  for (const n of [0, 500, 501]) {
    const d = await domain(async () => Array.from({ length: n }, (_, x) => ({ x })), 'a', 'x', 999)
    assert.equal(d.truncated, n > 500)
  }
  assert.throws(() => overlap(110, 367, 5480))
  assert.equal(overlap(0, 0, 0).jaccard, null)
  const group = (rows) => groupRows(rows, { keys: ['x'] })
  assert.equal(compare(group([{ x: 1 }]), group([{ x: '1' }])).i, 0)
  assert.throws(() => groupRows([{ x: 1 }, { x: '1' }], { keys: ['x'], convert: 'text' }))
})
test('no proof borrowing, stale review, unsupported attachment and missing exact relation', () => {
  const c = {
    ...statement('a'),
    object: 'b',
    predicate: 'references',
    measure: 'z',
    refs: ['a', 'b', 'z'],
    left: 'a',
    right: 'b',
  }
  const proposals = [{ ...c, right: 'c' }, c]
  const decisions = proposals.map((s, i) => ({ ...review(s, i), fingerprint: digest(s) }))
  proposals[1].text = 'changed'
  const { approved, gaps } = adjudicate(
    'global',
    proposals,
    decisions,
    [
      { id: 'a', data: {} },
      { id: 'b', data: {} },
      { id: 'z', data: { kind: 'measure', i: 1, a: 1, b: 1 }, plan: { left: { ref: 'a' }, right: { ref: 'b' } } },
    ],
    [],
  )
  assert.equal(approved.length, 0)
  assert.deepEqual(
    gaps.map((x) => x.reason),
    ['wrong edge endpoints', 'stale review'],
  )
})
test('host activation scopes evidence access, rejects independent review without reading refs, disposes lease', async () => {
  const tools = {}
  let child
  const ctx = {
    tools: { register: (t) => (tools[t.name] = t) },
    get: (n) =>
      ({
        agents: { get: (id) => (id === 'parent' ? { id } : { id, async whenIdle() {} }) },
        agentDefaultModel: { currentSelection: () => ({ model: 'test', provider: 'local' }) },
        agentPresets: { resolve: (id) => ({ id }) },
        subagents: {
          async startActivation({ childId, name, prompt }) {
            assert.match(name, /^wiki-(collect|compile)-[0-9a-f]{8}$/)
            child = { agent: { id: childId } }
            if (prompt[0].text.includes('独立复核')) {
              assert.ok(!prompt[0].text.includes('隐藏的草稿'))
              const explore = (action, ref) => tools.knowledge_explore.execute({ action, ref }, child)
              const approve = () =>
                tools.knowledge_submit.execute(
                  { json: JSON.stringify({ reviews: [review({}, 0)], gaps: [] }) },
                  child,
                )
              assert.match(await explore('draft'), /先读取/)
              await explore('read', 'b')
              await explore('draft')
              assert.match(await approve(), /read evidence/)
              await explore('read', 'a')
              assert.match(await approve(), /accepted/)
              return { childId, dispose: async () => {} }
            }
            const submit = () =>
              tools.knowledge_submit.execute(
                { json: JSON.stringify({ claims: [statement('a')], gaps: [] }) },
                child,
              )
            assert.match(await submit(), /read each evidence/)
            await tools.knowledge_explore.execute({ action: 'read', ref: 'a' }, child)
            assert.match(await submit(), /accepted/)
            return { childId, dispose: async () => {} }
          },
        },
      })[n],
  }
  const call = installAgents(ctx)
  await call({
    stage: 'discover',
    session: 'parent',
    packet: {},
    signal: new AbortController().signal,
    explore: async () => ({ id: 'a' }),
  })
  await call({
    stage: 'review',
    session: 'parent',
    packet: { claims: [statement('a', '隐藏的草稿')], blind: [{ id: 'b' }] },
    signal: new AbortController().signal,
    explore: async ({ ref }) => ({ id: ref }),
  })
  assert.match(await tools.knowledge_explore.execute({ action: 'read' }, child), /inactive/)
})

test('value substitutions with the same shape invalidate the old claim and appear in version diffs', async (t) => {
  const { kb, bind, rows } = await setup(t, async ({ packet }) => ({
    claims: [statement(packet.context[0].id)],
    gaps: [],
  }))
  const b = await bind(2)
  const { release } = await kb.start(b.id)
  rows[2][0].amountCents = 1010
  const next = await kb.start(b.id)
  const diff = await kb.diff(b.id, release)
  assert.equal(diff.added.length, 1)
  assert.equal(diff.removed.length, 1)
  assert.equal(next.summary.changed, 1)
  await assert.rejects(kb.rollback(b.id, release, release), /当前版本已改变/)
  await kb.revoke(b.id)
  assert.equal((await kb.diff(b.id, release)).removed.length, 0)
})
test('revoking a binding while the model works discards late actions and prevents publication', async (t) => {
  const { kb, bind } = await setup(t, async ({ packet, explore }) => {
    await kb.revoke(packet.owner)
    await assert.rejects(explore({ action: 'index' }), /grant changed/)
    return { claims: [statement(packet.context[0].id)], gaps: [] }
  })
  const b = await bind(1)
  await assert.rejects(kb.start(b.id), /grant changed/)
  assert.equal(await kb.release(b.id), null)
})
test('repair returns to a clean reviewer and preserves the checkpoints for completed model calls', async (t) => {
  const stages = []
  let fail = true
  const { kb, bind } = await setup(
    t,
    async ({ stage, packet }) => {
      stages.push(stage)
      return { claims: [statement(packet.context[0].id, stage === 'repair' ? '已限定条件' : '待核验')], gaps: [] }
    },
    async ({ packet }) => {
      stages.push('review')
      if (fail) {
        fail = false
        throw Error('lost session')
      }
      return {
        reviews: packet.claims.map((c, i) => ({
          ...review(c, i),
          verdict: c.text === '待核验' ? 'repair' : 'accept',
        })),
      }
    },
  )
  const b = await bind(1)
  await assert.rejects(kb.start(b.id), /lost session/)
  await kb.start(b.id, { resume: (await kb.status()).runs[0].id })
  assert.deepEqual(stages, ['discover', 'review', 'review', 'repair', 'review'])
  assert.equal((await kb.view({ owner: b.id })).pages[0].facts[0].text, '已限定条件')
})
test('reconciliation requires definition and per-key equality even when totals coincide', () => {
  const p = plan('a', 'b')
  const l = groupRows(fixture.mongoEvents, p.left)
  const r = structuredClone(fixture.mysqlLedger)
  const measurement = () => compare(l, groupRows(r, p.right))
  const proofs = [
    { id: 'a', data: { kind: 'profile', fields: [] } },
    { id: 'b', data: { kind: 'profile', fields: [] } },
    { id: 'm', data: measurement(), plan: p },
    { id: 'd', data: { kind: 'file', lines: 1, fragments: [{ start: 1, end: 1, text: '匹配凭证核对净额' }] } },
  ].map((e) => ({ ...e, owner: e.id, expires: Date.now() + 9999, grants: [e.id] }))
  const c = {
    ...statement('a'),
    predicate: 'reconciles',
    nature: 'derived',
    object: '流水',
    refs: ['a', 'b', 'm', 'd'],
    measure: 'm',
    left: 'a',
    right: 'b',
    definition: 'd',
    anchors: [{ ref: 'd', line: 1, quote: '匹配凭证核对净额' }],
    grain: '分组',
    namespace: '租户',
    time: '一月',
    exceptions: '排除缺凭证',
    unit: '分',
  }
  const evaluate = (claim) =>
    adjudicate('global', [claim], [{ ...review(claim, 0), fingerprint: digest(claim) }], proofs, [])
  assert.equal(evaluate(c).approved.length, 1)
  assert.equal(evaluate({ ...c, definition: 'a' }).approved.length, 0)
  r[0].amountCents -= 10
  r[2].amountCents += 10
  proofs[2].data = measurement()
  assert.equal(proofs[2].data.leftMatched, proofs[2].data.rightMatched)
  assert.equal(proofs[2].data.mismatches, 2)
  assert.equal(evaluate(c).approved.length, 0)
})

test('a single source can establish current counts and scoped totals without inventing a comparison', async (t) => {
  const { kb, bind } = await setup(t, async ({ packet, explore }) => {
    const item = packet.context[0]
    const mongo = item.asset === 'sample.t1'
    const p = plan(item.id, item.id)
    const e = await explore({ action: 'request', plan: { op: 'summarize', left: mongo ? p.left : p.right } })
    if (mongo) {
      assert.deepEqual([e.data.read, e.data.selected, e.data.missing, e.data.distinct], [5, 4, 1, 3])
      assert.equal(e.data.unkeyedAmount, undefined)
    } else {
      assert.deepEqual([e.data.read, e.data.selected, e.data.distinct, e.data.total], [6, 5, 4, '2100'])
    }
    const c = {
      ...statement(item.id),
      refs: [item.id, e.id],
      type: 'metric',
      nature: 'derived',
      grain: '按租户及凭证',
      formula: '去重计数',
      time: '一月',
      unit: '组',
      calculation: { ref: e.id, stat: 'distinct', value: e.data.distinct },
    }
    return { claims: [c, { ...c, calculation: { ...c.calculation, value: 99 } }], gaps: [] }
  })
  for (const id of [1, 2]) {
    const b = await bind(id)
    const r = await kb.start(b.id)
    assert.equal(r.summary.facts, 1)
    assert.equal(r.gaps[0].reason, 'metric differs from receipt')
    assert.ok(r.summary.verifiedFields > 0)
  }
})

test('independent mapping survives withdrawal of the reversal rule while current reconciliation is suspended', async (t) => {
  const { kb, bind, root } = await setup(t, async ({ packet, global, explore }) => {
    if (!global)
      return { claims: [], gaps: packet.context.map((e) => ({ ref: e.id, reason: '本源不定义跨源对账' })) }
    const all = await explore({ action: 'index' })
    const ref = (asset, kind = 'file') => all.find((x) => x.asset === asset && x.kind === kind)?.id
    const a = ref('sample.t1', 'profile'),
      b = ref('sample.t2', 'profile')
    const p = plan(a, b)
    delete p.left.amount
    delete p.right.amount
    const keys = await explore({ action: 'request', plan: p })
    const link = ref('domain.md'),
      sign = ref('sign.md')
    const c = { ...statement(a, '本次有三组键重叠'), nature: 'derived', refs: [a, b, keys.id] }
    if (!link) return { claims: [c], gaps: [] }
    const mapping = {
      ...c,
      object: '账务凭证',
      predicate: 'references',
      measure: keys.id,
      left: a,
      right: b,
      definition: link,
      refs: [...c.refs, link],
      anchors: [{ ref: link, line: 1, quote: '双方租户同域' }],
      grain: '租户与凭证',
      namespace: '同租户',
      time: '一月',
      exceptions: '不含缺凭证',
      text: '当前会话与账务匹配三组凭证',
    }
    const claims = [mapping]
    if (sign) {
      const sums = await explore({ action: 'request', plan: plan(a, b) })
      claims.push({
        ...mapping,
        predicate: 'reconciles',
        measure: sums.id,
        definition: sign,
        refs: [a, b, link, sign, sums.id],
        anchors: [...mapping.anchors, { ref: sign, line: 1, quote: '冲正为负' }],
        unit: '元',
        text: '匹配三组的净额均为17元',
      })
    }
    return { claims, gaps: [] }
  })
  for (const id of [1, 2]) await kb.start((await bind(id)).id)
  await kb.start('global')
  assert.equal((await kb.view()).pages[0].edges.length, 0)
  const folder = join(root, 'definitions')
  await mkdir(folder)
  await writeFile(join(folder, 'domain.md'), fixture.definitions.v2Additional[0])
  await writeFile(join(folder, 'sign.md'), fixture.definitions.v2Additional[1])
  const doc = await kb.bind({ type: 'doc', name: '业务定义', root: folder })
  await kb.start(doc.id)
  assert.equal((await kb.view()).pages[0].edges.length, 0)
  const g = await kb.start('global')
  assert.deepEqual(
    (await kb.view()).pages[0].edges.map((x) => x.predicate),
    ['references', 'reconciles'],
  )
  await rm(join(folder, 'sign.md'))
  await kb.start(doc.id)
  const edges = async () => (await kb.view()).pages[0].edges.map((x) => x.predicate)
  assert.deepEqual(await edges(), ['references'])
  await kb.start('global')
  assert.deepEqual(await edges(), ['references'])
  const history = await kb.view({ version: g.release })
  const old = history.pages[0].edges.find((x) => x.predicate === 'reconciles')
  assert.equal((await kb.explain('global', g.release, old.claim)).active, false)
})
