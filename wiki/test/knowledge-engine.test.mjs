import { openKnowledgeObservation, planStage } from './knowledge-fixture.mjs'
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
  allRows: !!c.query,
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
    openKnowledgeObservation,
    async knowledgeRead(id, s) {
      calls++
      if (s.op === 'metadata')
        return {
          columns: Object.keys(rows[id][0]).map((name) => ({ name, dataType: 'text' })),
          rows: rows[id].length,
        }
      if (s.op === 'rows') return rows[id].slice(0, s.limit)
      if (s.op === 'presence') {
        const values = rows[id].map((row) => row[s.field]).filter((x) => x != null)
        return { rows: rows[id].length, nonNull: values.length, distinct: new Set(values).size }
      }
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
    reason: async (arg) => {
      const v = await (planStage(arg) ??
        (!arg.global && arg.packet.context?.[0]?.asset === 'support.md'
          ? { claims: [], gaps: [{ ref: arg.packet.context[0].id, reason: '无定义' }] }
          : !arg.global && arg.packet.blind?.[0]?.asset === 'support.md'
            ? { reviews: [] }
            : arg.stage === 'review'
              ? judge(arg)
              : author(arg)))
      if (arg.stage === 'discover')
        for (const x of arg.packet.context)
          if (
            !v.claims.some((c) => c.refs.includes(x.id)) &&
            !v.gaps.some((g) => g.ref === x.id) &&
            !v.reuse?.length
          )
            v.gaps.push({ ref: x.id, reason: '资料不足' })
      return v
    },
  })
  const bind = async (id, domain = false) =>
    kb.bind({
      name: 'db' + id,
      type: (await ds.get(id)).type,
      datasourceId: id,
      mode: 'all',
      domain,
      compare: true,
      allowQuery: true,
    })
  const reference = async () => {
    const dir = join(root, 'supplement')
    await mkdir(dir)
    await writeFile(join(dir, 'support.md'), '仅供参考')
    const b = await kb.bind({ name: '辅助材料', type: 'doc', root: dir })
    await kb.start(b.id)
  }
  return { root, kb, reference, db, rows, bind, calls: () => calls, ds }
}
test('manual cross-source release, evidence lineage, no circular association, scoped query and revocation', async (t) => {
  let comparisons = 0
  const { kb, bind } = await setup(t, async ({ packet, global, explore }) => {
    const all = await explore({ action: 'index' })
    if (!global) {
      const item = all[0]
      const fact = statement(item.id)
      if (item.asset === 'sample.t2') fact.query = { ref: item.id, scope: 'allRows', fields: ['id'] }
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
  assert.equal(local.global, g.release)
  assert.equal(local.relationsCurrent, true)
  assert.equal((await kb.status()).pending.reasons.length, 0)
  const current = await kb.view()
  assert.equal(current.pages.length, 3)
  const facts = current.pages.flatMap((p) => p.facts)
  assert.equal(facts.length, 3)
  const link = facts.find((x) => x.owner === 'global')
  const proof = await kb.explain('global', g.release, link.id)
  assert.equal(proof.evidence.length, 3)
  const args = {
    owner: 'global',
    version: g.release,
    claim: facts.find((x) => x.query).id,
    fields: ['id'],
    limit: 2,
    count: true,
  }
  await kb.query(args, { maxRows: 5 })
  await assert.rejects(kb.query({ ...args, fields: ['voucher'] }, { maxRows: 5 }))
  await kb.feedback('global', g.release, 'message', '待证')
  await kb.feedback('global', g.release, 'message', '待证')
  assert.equal((await kb.status()).pending.changes.length, 1)
  assert.match((await kb.status()).pending.reasons[0].text, /待核实/)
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
  const {
    kb,
    reference,
    root: storage,
  } = await setup(t, async ({ packet, global }) => {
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
  await reference()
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
      {
        id: 'z',
        data: { kind: 'measure', i: 1, a: 1, b: 1 },
        plan: { left: { ref: 'a' }, right: { ref: 'b' } },
      },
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
          async startActivation({ childId, name, prompt, label }) {
            assert.match(name, /^wiki-(collect|compile)-[0-9a-f]{8}$/)
            child = { agent: { id: childId } }
            if (label === '独立复核') {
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
      return {
        claims: [statement(packet.context[0].id, stage === 'repair' ? '已限定条件' : '待核验')],
        gaps: [],
      }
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
    {
      id: 'd',
      data: { kind: 'file', lines: 1, fragments: [{ start: 1, end: 1, text: '匹配凭证核对净额' }] },
    },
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
    if (!mongo)
      for (const field of ['posted', 'type'])
        await explore({ action: 'request', plan: { op: 'domain', left: { ref: item.id, keys: [field] } } })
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
    const b = await bind(id, true)
    const r = await kb.start(b.id)
    assert.equal(r.summary.facts, 1)
    assert.ok(r.gaps.some((g) => g.reason === 'metric differs from receipt'))
    assert.equal(r.summary.verifiedFields, id === 1 ? 0 : 2) // only authorized domains have column-wide verification
    assert.ok(r.summary.conditionalFields > 0)
  }
})

test('independent mapping survives withdrawal of the reversal rule while current reconciliation is suspended', async (t) => {
  const { kb, bind, root } = await setup(t, async ({ packet, global, explore }) => {
    if (!global)
      return {
        claims: packet.context.map((e) => ({ ...statement(e.id), grain: '单条记录' })),
        gaps: packet.context.map((e) => ({ ref: e.id, reason: '本源不定义跨源对账' })),
      }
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
  assert.equal((await kb.view()).pages.flatMap((p) => p.edges).length, 0)
  const folder = join(root, 'definitions')
  await mkdir(folder)
  await writeFile(join(folder, 'domain.md'), fixture.definitions.v2Additional[0])
  await writeFile(join(folder, 'sign.md'), fixture.definitions.v2Additional[1])
  const doc = await kb.bind({ type: 'doc', name: '业务定义', root: folder })
  await kb.start(doc.id)
  assert.equal((await kb.view()).pages.flatMap((p) => p.edges).length, 0)
  const g = await kb.start('global')
  assert.deepEqual(
    (await kb.view()).pages.flatMap((p) => p.edges).map((x) => x.predicate),
    ['references', 'reconciles'],
  )
  await rm(join(folder, 'sign.md'))
  await kb.start(doc.id)
  const edges = async () => (await kb.view()).pages.flatMap((p) => p.edges).map((x) => x.predicate)
  assert.deepEqual(await edges(), ['references'])
  await kb.start('global')
  assert.deepEqual(await edges(), ['references'])
  const history = await kb.view({ version: g.release })
  const old = history.pages.flatMap((p) => p.edges).find((x) => x.predicate === 'reconciles')
  assert.equal((await kb.explain('global', g.release, old.claim)).active, false)
})

test('a filtered positive count witnesses one typed value, without enabling enumeration or execution', async (t) => {
  const { kb, bind } = await setup(
    t,
    async ({ packet, explore }) => {
      const ref = packet.context[0].id
      const request = (filter) =>
        explore({ action: 'request', plan: { op: 'summarize', left: { ref, keys: ['id'], filter } } })
      await explore({ action: 'request', plan: { op: 'domain', left: { ref, keys: ['posted'] } } })
      const positive = await request({ posted: true })
      const absent = await request({ type: 'absent' })
      assert.equal(absent.status, 'refused')
      const witness = (e, field, value) => ({
        ...statement(ref),
        grain: '单条记录',
        refs: [ref, e.id],
        field,
        value,
        query: { ref, fields: ['id'] },
      })
      return {
        claims: [
          witness(positive, 'posted', true),
          witness(positive, 'posted', 'true'),
          witness(positive, 'other', true),
          witness(positive, 'type', 'absent'),
        ],
        gaps: [],
      }
    },
    (arg) => ({ reviews: arg.packet.claims.map((c, i) => ({ ...review(c, i), query: false })) }),
  )
  const b = await bind(2, true)
  const r = await kb.start(b.id)
  assert.equal(r.summary.facts, 1)
  assert.equal(r.summary.restrictedQueries, 1)
  assert.equal(r.summary.verifiedFields, 1)
  assert.equal(r.gaps.filter((x) => x.reason === 'unobserved code').length, 3)
  const x = (await kb.view({ owner: b.id })).pages[0].facts[0]
  assert.equal(x.query, undefined)
  await assert.rejects(
    kb.query({ owner: b.id, version: r.release, claim: x.id, fields: ['id'] }, { maxRows: 5 }),
    /not approved/,
  )
})
test('reused receipts stay under the original profile and reviewers receive measured results in bounded pages', async (t) => {
  let count = 0
  const { kb, bind } = await setup(
    t,
    async ({ packet, explore }) => {
      count++
      assert.equal(packet.count, 1)
      const ref = packet.context[0].id
      assert.equal(packet.context[0].receipts, count === 1 ? 0 : 21)
      if (count === 1) {
        for (let n = 0; n < 21; n++)
          await explore({
            action: 'request',
            plan: {
              op: 'analyze',
              source: ref,
              hypothesis: '检查字段依赖' + n,
              steps: [
                { op: 'derive', as: 'present' + n, expression: { op: 'present', field: 'id' } },
                { op: 'verify', condition: 'present' + n },
              ],
            },
          })
      }
      const a = await explore({ action: 'receipts', ref })
      const b = await explore({ action: 'receipts', ref, offset: a.next })
      assert.equal(a.receipts.length + b.receipts.length, 21)
      return {
        claims: [
          { ...statement(ref), refs: [ref, ...a.receipts.map((e) => e.id), ...b.receipts.map((e) => e.id)] },
        ],
        gaps: [],
      }
    },
    async ({ packet, explore }) => {
      const page = await explore({ action: 'draft' })
      assert.equal(page.total, 21)
      const next = await explore({ action: 'draft', offset: page.next })
      assert.equal(next.next, null)
      assert.equal(page.receipts.length + next.receipts.length, 21)
      return { reviews: packet.claims.map(review) }
    },
  )
  const b = await bind(2)
  await kb.start(b.id)
  const r = await kb.start(b.id)
  assert.equal(r.summary.discovered, 1)
  assert.equal(r.summary.facts, 1)
})
test('budget stops at the limit and preserves review progress for resumption', async (t) => {
  let authors = 0
  const { kb, bind } = await setup(
    t,
    async ({ packet, explore }) => {
      authors++
      await explore({ action: 'index' })
      return {
        claims: Array.from({ length: 14 }, (_, i) => statement(packet.context[0].id, String(i))),
        gaps: [],
      }
    },
    async ({ packet, explore }) => {
      await explore({ action: 'draft' })
      return { reviews: packet.claims.map(review) }
    },
  )
  const b = await bind(1)
  const partial = await kb.start(b.id, { budget: { actions: 2 } })
  assert.equal(partial.status, 'partial')
  assert.equal(partial.summary.facts, 12)
  assert.equal((await kb.view({ owner: b.id })).pages[0].facts.length, 12)
  const run = (await kb.status()).runs[0]
  assert.equal(run.cost.actions, 2)
  assert.deepEqual(run.reviewProgress, { total: 14, reviewed: 12 })
  assert.match(run.error, /预算/)
  const done = await kb.start(b.id, { resume: run.id, budget: { actions: 5 } })
  assert.equal(authors, 1)
  assert.equal(done.summary.facts, 14)
  assert.equal(done.cost.actions, 1)
})
test('large MySQL key checks open a separate read for the measurement', async (t) => {
  let operations = []
  const { kb, bind, ds } = await setup(t, async ({ packet, explore }) => {
    const ref = packet.context[0].id
    const e = await explore({
      action: 'request',
      plan: { op: 'measure', left: { ref, keys: ['id'] }, right: { ref, keys: ['link'] } },
    })
    assert.equal(e.data.method, 'remote-group')
    assert.equal(e.data.i, 100)
    return { claims: [statement(ref)], gaps: [] }
  })
  ds.knowledgeRead = async (id, q) => {
    operations.push(q.op)
    if (q.op === 'metadata')
      return { rows: 111147, columns: ['id', 'link'].map((name) => ({ name, dataType: 'bigint(20)' })) }
    if (q.op === 'presence') return { rows: 111147, nonNull: 111147, distinct: 111147 }
    if (q.op === 'keyStats') return { kind: 'measure', i: 100 }
    return Array.from({ length: 111147 }, (_, i) => ({ id: String(i), link: String(i % 100) }))
  }
  const b = await bind(2)
  await kb.start(b.id)
  assert.deepEqual(operations, ['metadata', 'rows', 'metadata', 'rows'])
})

test('business summaries lead technical observations, while explicit reuse avoids false coverage gaps', async (t) => {
  const { kb, bind } = await setup(t, async ({ packet }) => {
    if (packet.known.length) return { claims: [], gaps: [], reuse: packet.known.map((c) => c.id) }
    const ref = packet.context[0].id
    const first = {
      ...statement(ref),
      subject: '业务事件',
      concept: { name: '业务事件', role: 'event', grain: '单条事件', mappings: [{ ref, paths: [] }] },
      grain: '单条事件',
      subjectRef: ref,
      section: 'technical',
      scope: '本轮样本',
    }
    return {
      claims: [first, { ...first, section: 'overview', text: '事件的适用条件', scope: '当前版本' }],
      gaps: [],
    }
  })
  const b = await bind(2)
  await kb.start(b.id)
  const result = await kb.start(b.id)
  assert.equal(result.summary.newClaims, 0)
  assert.equal(result.gaps.length, 0)
  const facts = (await kb.view({ owner: b.id })).pages[0].facts
  assert.deepEqual(
    facts.map((x) => x.section),
    ['overview', 'technical'],
  )
  assert.notEqual(facts[0].entity, facts[1].entity)
})

test('v2 keeps authorized expired observations apart from live retrieval and renews only a real observation', async (t) => {
  const { kb, reference, db, bind } = await setup(t, async ({ packet }) => ({
    claims: [statement(packet.context[0].id)],
    gaps: [],
  }))
  await reference()
  const b = await bind(2)
  const original = Date.now
  t.after(() => {
    Date.now = original
  })
  const r1 = await kb.start(b.id)
  const r2 = await kb.start(b.id)
  const a = await db.get('release', r1.release)
  const b2 = await db.get('release', r2.release)
  assert.deepEqual(a.members, b2.members)
  assert.notEqual(a.observations[a.evidence[0]].id, b2.observations[b2.evidence[0]].id)
  assert.equal((await kb.diff(b.id, r1.release)).reobserved.length, 1)
  await kb.start('global')
  const global = await kb.release('global')
  Date.now = () => original() + 86400100
  const v = await kb.view()
  assert.equal(v.pages[0].facts.length, 0)
  assert.equal(v.pages[0].past.length, 1)
  assert.equal(v.pages[0].past[0].query, undefined)
  assert.ok(v.pages[0].past[0].observedAt)
  assert.deepEqual((await kb.view({ currentOnly: true })).pages, [])
  assert.equal((await kb.explain('global', v.version, v.pages[0].past[0].id)).active, false)
  await assert.rejects(kb.start('global'), /可用的单源版本/)
  assert.equal((await kb.release('global')).id, global.id)
  await kb.revoke(b.id)
  assert.deepEqual((await kb.view({ version: v.version })).pages, [])
  await assert.rejects(kb.evidence(a.evidence[0], b.id, r1.release))
})

test('v2 archives object mappings, guards lookup membership, and preserves identity on reviewed rename', async (t) => {
  let name = '交易',
    namespace = 'A'
  const { kb, bind, db } = await setup(t, async ({ packet }) => {
    const ref = packet.context[0].id
    const old = packet.known[0]
    return {
      claims: [
        {
          ...statement(ref),
          subject: name,
          subjectRef: ref,
          replaces: old?.id,
          concept: {
            name,
            role: 'event',
            namespace,
            previous: old?.entity,
            grain: '一条流水',
            identity: 'id',
            mappings: [{ ref, paths: ['id'] }],
            attribute: '流水标识',
          },
        },
      ],
      gaps: [],
    }
  })
  const b = await bind(2)
  const next = async () => {
    const r = await kb.start(b.id)
    const p = (await kb.view({ owner: b.id })).pages[0]
    const detail = await kb.explain(b.id, r.release, p.facts[0].id)
    assert.equal(p.title, '凭证') // The reviewed business topic survives object renames.
    assert.equal(p.facts[0].model.name, name)
    assert.equal(detail.ontology.properties[0].path, 'id')
    assert.ok((await db.get('release', r.release)).book)
    return detail
  }
  const a = await next()
  await assert.rejects(kb.evidence(a.evidence[0].id, 'global', a.version), /not in release/)
  name = '付款流水'
  const renamed = await next()
  assert.equal(a.claim.entity, renamed.claim.entity)
  assert.notEqual(a.ontology.concept.id, renamed.ontology.concept.id)
  assert.equal((await kb.view({ owner: b.id, version: a.version })).pages[0].facts[0].model.name, '交易')
  namespace = 'B'
  assert.notEqual((await next()).claim.entity, a.claim.entity)
})

test('a denied measurement is a scoped durable receipt, not a positive claim or a rolled back run', async (t) => {
  const { kb, bind, db } = await setup(t, async ({ packet, explore }) => {
    const ref = packet.context[0].id
    const request = { action: 'request', plan: { op: 'domain', left: { ref, keys: ['type'] } } }
    const failed = await explore(request)
    assert.equal(failed.status, 'refused')
    assert.equal(failed.id, (await explore(request)).id)
    assert.equal((await explore({ action: 'failures', ref })).failures[0].id, failed.id)
    return { claims: [statement(ref), statement(failed.id, '没有取值')], gaps: [] }
  })
  const b = await bind(2)
  const run = await kb.start(b.id)
  assert.equal(run.summary.facts, 1)
  const detail = await kb.inspect(run.release)
  assert.equal(detail.failures.length, 1)
  assert.ok((await db.get('receipt', detail.failures[0].id)).signature)
  assert.equal(detail.failures[0].endpoints.length, 0)
  await kb.revoke(b.id)
  assert.deepEqual((await kb.inspect(run.release)).failures, [])
})

test('compilation supplement leaves source knowledge pointer unchanged and retains exact dependencies', async (t) => {
  const { kb, reference, bind } = await setup(t, async ({ global, packet, explore }) => {
    const ref = packet.context[0].id
    if (!global) return { claims: [statement(ref)], gaps: [] }
    const m = await explore({ action: 'request', plan: { op: 'summarize', left: { ref, keys: ['tenant'] } } })
    return { claims: [{ ...statement(ref, '两类租户标识'), nature: 'derived', refs: [ref, m.id] }], gaps: [] }
  })
  await reference()
  const b = await bind(2)
  const a = await kb.start(b.id)
  await kb.start('global')
  assert.equal((await kb.release(b.id)).id, a.release)
  assert.equal((await kb.release('global')).supplements.length, 1)
  assert.equal((await kb.view()).pages.flatMap((p) => p.facts).length, 2)
})

test('an empty secondary index list does not mean the primary index is absent', () => {
  const c = statement('p', '主键是 id，无任何索引')
  const p = {
    id: 'p',
    owner: 's',
    data: { kind: 'profile', primaryKey: ['id'], indexes: [] },
    grants: ['s'],
    expires: Date.now() + 1000,
  }
  const verdict = adjudicate('s', [c], [{ ...review(c, 0), fingerprint: digest(c) }], [p], [])
  assert.match(verdict.gaps[0].reason, /主键/)
})

test('source-side domains withhold oversize groups and never convert a typed code to a number', async () => {
  const read = async () => ({ groups: [{ v: '001', n: '10' }], rows: 111147, truncated: false })
  const d = await domain(read, 'sample.table', 'state', 100000, true)
  assert.deepEqual(d.values, [{ value: ['string', '001'], n: 10 }])
  const truncated = await domain(
    async () => ({ ...(await read()), truncated: true }),
    'table',
    'state',
    100000,
    true,
  )
  assert.equal(truncated.distinct, null)
  assert.deepEqual(truncated.values, [])
})

test('prose needs independent approval and all cited fragments, invented numbers fall back to extracts', async () => {
  const { compileBook, projectBook } = await import('../src/knowledge/ontology.js')
  const claims = ['共 12 行', '有 3 个部门'].map((text, i) => ({
    id: 'claim' + i,
    statement: statement('source', text),
    objectModel: { mappings: [{ asset: 'table' }] },
    revisions: { concept: 'r' + i, decision: 'd' + i },
  }))
  const order = claims.map((c) => c.id)
  const compose = (text) => async () => ({ order, lead: { text, claims: order } })
  const verify = async () => ({ accept: true, reason: '核验通过' })
  const read = async (text, approve = verify) =>
    (await compileBook('global', claims, compose(text), approve)).rows[0]
  const page = await read('共 12 行，有 3 个部门')
  assert.equal(page.method, 'reviewed-wiki')
  assert.ok(projectBook(claims, [page])[0].lead)
  assert.equal(projectBook(claims.slice(1), [page])[0].lead, undefined)
  assert.equal((await read('共 13 行')).lead, undefined)
  assert.equal((await read('共 12 行', async () => ({ accept: false }))).lead, undefined)
})

test('global concept alignment only groups the reviewed members, restores independent local views on revoke', async (t) => {
  const { kb, bind, root } = await setup(t, async ({ packet, global, explore }) => {
    const make = (ref, name) => ({ name, role: 'event', grain: '一条记录', mappings: [{ ref, paths: [] }] })
    if (!global) {
      const item = packet.context[0]
      if (item.kind === 'file') return { claims: [], gaps: [{ ref: item.id, reason: '全局定义' }] }
      return { claims: [{ ...statement(item.id), concept: make(item.id, item.asset) }], gaps: [] }
    }
    const items = await explore({ action: 'index' })
    const [a, b] = items.filter((x) => x.kind === 'profile')
    const doc = items.find((x) => x.kind === 'file')
    const known = await explore({ action: 'claims' })
    return {
      claims: [
        {
          ...statement(a.id, '相同粒度的凭证记录'),
          concept: make(a.id, '业务凭证'),
          aligns: known.map((c) => c.id),
          refs: [a.id, b.id, doc.id],
          definition: doc.id,
          predicate: 'sameConcept',
          object: b.asset,
          left: a.id,
          right: b.id,
          grain: '一条记录',
          exceptions: '不证明实例对应',
          time: '本窗口',
          anchors: [{ ref: doc.id, line: 1, quote: '业务凭证' }],
        },
      ],
      gaps: [],
    }
  })
  const a = await bind(1),
    b = await bind(2)
  const folder = join(root, 'scope')
  await mkdir(folder)
  await writeFile(join(folder, 'rule.md'), '两来源均为业务凭证')
  const doc = await kb.bind({ name: '字典', type: 'doc', root: folder })
  for (const x of [a, b, doc]) await kb.start(x.id)
  await kb.start('global')
  const all = await kb.view()
  assert.equal(all.pages.length, 1)
  assert.equal(all.pages[0].title, '业务凭证')
  assert.equal(all.pages[0].facts.length, 3)
  assert.notEqual((await kb.view({ owner: a.id })).pages[0].title, '业务凭证')
  await kb.revoke(doc.id)
  assert.equal((await kb.view()).pages.length, 2)
  assert.ok((await kb.view()).pages.every((p) => p.title !== '业务凭证'))
})

test('a changed local definition invalidates a dependent global claim even when rows do not change', async (t) => {
  let withdrawal = false
  const { kb, reference, bind } = await setup(
    t,
    async ({ packet, global }) => {
      const ref = packet.context[0].id
      if (global)
        return {
          claims: [{ ...statement(ref, '基于本地粒度的统计'), dependsOn: [packet.known[0].id] }],
          gaps: [],
        }
      return { claims: withdrawal ? [] : [statement(ref, '一行一条流水')], gaps: [] }
    },
    ({ packet }) => ({ reviews: packet.claims.map(review), withdraw: withdrawal ? [previous] : [] }),
  )
  await reference()
  const b = await bind(2)
  await kb.start(b.id)
  const previous = (await kb.release(b.id)).members[0]
  await kb.start('global')
  assert.equal((await kb.view()).pages.flatMap((p) => p.facts).length, 2)
  withdrawal = true
  await kb.start(b.id)
  const current = await kb.view()
  assert.deepEqual(current.pages, [])
  assert.deepEqual(
    current.affected.map((x) => x.state),
    ['invalid', 'invalid'],
  )
  assert.ok(current.affected.every((x) => x.at && x.source === b.id && x.reason.includes('撤回')))
  assert.deepEqual((await kb.view({ currentOnly: true })).pages, [])
  assert.deepEqual((await kb.view({ query: '统计' })).affected, [])
})

test('snapshot failures do not reissue the same plan, technical failures are auditable across compilation', async (t) => {
  const { kb, reference, bind, ds } = await setup(t, async ({ packet, explore }) => {
    const ref = packet.context[0].id
    const m = await explore({ action: 'request', plan: { op: 'summarize', left: { ref, keys: ['key'] } } })
    assert.equal(m.status, 'failed')
    return { claims: [statement(ref)], gaps: [] }
  })
  let attempts = 0
  ds.observed = 0
  ds.openKnowledgeObservation = async function (id, options) {
    const cut = await openKnowledgeObservation.call(this, id, options)
    const rows = cut.scan
    let scans = ++this.observed > 1 ? 2 : 0
    cut.scan = async function* () {
      if (++scans > 2) {
        attempts++
        throw Error('snapshot read failure')
      }
      yield* rows()
    }
    return cut
  }
  ds.knowledgeRead = async (_, q) => {
    if (q.op === 'metadata') return { columns: [{ name: 'key', dataType: 'int' }], rows: 111147 }
    if (q.op === 'rows') return [{ key: 1 }]
    throw Error('Unexpected live read')
  }
  await reference()
  const b = await bind(2)
  const local = await kb.start(b.id)
  ds.global = true
  const global = await kb.start('global')
  assert.equal(attempts, 2)
  const failure = (await kb.inspect(global.release)).failures[0]
  assert.equal(failure.run, global.id)
  assert.equal((await kb.inspect(local.release)).failures[0].run, local.id)
  assert.equal(failure.precision, 'unknown')
  assert.equal(failure.endpoints[0].keys[0], 'key')
})

test('rejected release transaction keeps the paused run resumable without a phantom version', async (t) => {
  const { kb, db, bind, calls } = await setup(t, async ({ packet }) => ({
    claims: [statement(packet.context[0].id)],
    gaps: [],
  }))
  const binding = await bind(2)
  const commit = db.commit.bind(db)
  db.commit = async (rows, guards) => {
    if (rows.some((row) => row.kind === 'release')) throw Error('publish conflict')
    return commit(rows, guards)
  }
  await assert.rejects(kb.start(binding.id), /publish conflict/)
  const paused = (await kb.status()).runs[0]
  const count = calls()
  assert.equal(paused.status, 'paused')
  assert.equal(paused.release, undefined)
  assert.equal(paused.finished, undefined)
  assert.equal(await kb.release(binding.id), null)
  db.commit = commit
  const result = await kb.start(binding.id, { resume: paused.id })
  assert.equal(result.id, paused.id)
  assert.equal(result.release, (await kb.release(binding.id)).id)
  assert.equal(calls(), count)
})

test(
  'a source withdrawal during compile invalidates only that branch, including late global publications',
  { timeout: 5000 },
  async (t) => {
    const ready = Promise.withResolvers(),
      proceed = Promise.withResolvers()
    let removed,
      retract = false
    const { kb, bind, db } = await setup(
      t,
      async ({ global, packet }) => {
        const ref = packet.context[0].id
        if (!global) return { claims: retract ? [] : [statement(ref, '本源记录粒度')], gaps: [] }
        ready.resolve()
        await proceed.promise
        const local = packet.known.find((c) => c.id === removed)
        return {
          claims: [
            {
              ...statement((await db.get('claim', local.id)).deps[0], '依赖被撤回的粒度'),
              dependsOn: [removed],
            },
          ],
          gaps: [],
        }
      },
      ({ packet, global }) => ({
        reviews: packet.claims.map(review),
        withdraw: !global && retract ? [removed] : [],
      }),
    )
    const a = await bind(1),
      b = await bind(2)
    await Promise.all([kb.start(a.id), kb.start(b.id)])
    const before = await kb.release(b.id)
    removed = before.members[0]
    const compile = kb.start('global')
    await ready.promise
    retract = true
    await kb.start(b.id)
    proceed.resolve()
    const result = await compile
    const view = await kb.view()
    assert.equal(view.version, result.release)
    assert.equal(view.affected.length, 2)
    assert.ok(view.affected.every((x) => x.state === 'invalid' && x.source === b.id))
    const current = await kb.view({ currentOnly: true })
    assert.deepEqual(current.affected, [])
    assert.deepEqual(
      current.pages.flatMap((p) => p.facts.map((f) => f.owner)),
      [a.id],
    )
    assert.equal((await kb.explain('global', result.release, removed)).active, false)
    assert.ok(
      (await kb.view({ version: result.release })).pages
        .flatMap((p) => p.facts)
        .some((c) => c.id === removed),
    )
    assert.deepEqual((await kb.view({ version: result.release, currentOnly: true })).pages, current.pages)
    await assert.rejects(kb.rollback(b.id, before.id), /已失效/)
    await kb.revoke(b.id)
    assert.deepEqual((await kb.view({ version: result.release })).affected, [])
    await assert.rejects(kb.explain('global', result.release, removed), /access denied/)
  },
)

test('identical autonomous compilation retains the head and source topics require explicit approved inclusion', async (t) => {
  const { kb, bind } = await setup(t, async ({ packet, global }) => {
    const refs = packet.context.map((x) => x.id)
    const topics = [{ key: 'event', title: '同名主题' }]
    if (!global) return { claims: refs.map((ref) => ({ ...statement(ref), topics })), gaps: [] }
    return { claims: [], reuse: packet.known.map((x) => x.id), gaps: [] }
  })
  const sources = await Promise.all([1, 2].map(bind))
  await Promise.all(sources.map((s) => kb.start(s.id)))
  const first = await kb.start('global')
  const before = await kb.view({ includeCatalog: true })
  assert.equal(before.pages.filter((p) => p.title === '同名主题').length, 2)
  const second = await kb.start('global')
  assert.ok(first.release)
  assert.equal(second.unchanged, first.release)
  assert.equal((await kb.view({})).version, first.release)
  await kb.start(sources[0].id)
  const refreshed = await kb.start('global')
  assert.ok(refreshed.release)
  assert.notEqual(refreshed.release, first.release)
})
