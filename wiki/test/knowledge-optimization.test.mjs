import { planStage } from './knowledge-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { arrayKey } from '../../datasource/src/knowledge-mongo.js'
import { toolArgs, validatePlan, validReceipt, hasMappedPath } from '../src/knowledge/protocol.js'
import { installAgents } from '../src/knowledge/agent.js'
import { adjudicate } from '../src/knowledge/publication.js'
import { prepareCandidate } from '../src/knowledge/candidates.js'
import { digest } from '../src/knowledge/database.js'
import { exploreRounds } from '../src/knowledge/rounds.js'
import { profile } from '../src/knowledge/evidence.js'
import { topicsFor } from '../src/knowledge/understanding.js'
import { compileBook, projectBook } from '../src/knowledge/ontology.js'
import { coverage } from '../src/knowledge/coverage.js'
import { compileEdition, projectEdition, readContext } from '../src/knowledge/edition.js'
import { workOrders } from '../src/knowledge/work-orders.js'

const p = {
  id: 'source',
  asset: 'db.links',
  owner: 'b',
  sourceType: 'mysql',
  expires: Date.now() + 360000,
  grants: ['g'],
  data: {
    kind: 'profile',
    rows: 6,
    fields: [
      { path: 'key' },
      { path: 'state', comment: 'Y 正常 N 停用' },
      { path: 'memo', comment: 'other' },
    ],
  },
}
const s = {
  ...p,
  id: 's',
  plan: { op: 'summarize', left: { ref: p.id, keys: ['key'], filter: { state: 'Y' } } },
  deps: [p.id],
  data: { kind: 'summary', selected: 5, distinct: 3, duplicateGroups: 1 },
}
const evidence = new Map([
  [p.id, p],
  [s.id, s],
])
const raw = {
  topic: '分配',
  subject: '分配记录',
  subjectRef: p.id,
  text: '筛选后的键仍有重复，统计不同主体时应先去重。',
  type: 'rule',
  nature: 'observed',
  scope: '本次测量',
  predicate: 'describes',
  refs: [p.id, s.id],
  fact: { ref: s.id, stat: 'distinct' },
}
const vote = (c, index = 0) => ({
  index,
  verdict: 'accept',
  reason: '全量回执',
  countercheck: '排除样本',
  fingerprint: digest(c),
})
function judge(c, interpretation, es = evidence) {
  const verdict = { ...vote(c), interpretation }
  const decision = adjudicate('b', [c], [verdict], [...es.values()], [])
  assert.deepEqual(decision.gaps, [])
  return decision.approved[0]
}

test('misplaced predicates never pass validation, access a connector or become reusable receipts', async () => {
  const plan = { ...s.plan, filter: { state: 'N' } }
  for (const bad of [
    plan,
    { ...s.plan, right: {} },
    { ...s.plan, left: { ...s.plan.left, where: {} } },
    { op: 'presence', left: s.plan.left },
  ]) {
    assert.throws(() => validatePlan(bad))
    assert.equal(validReceipt({ plan: bad }), false)
  }
  assert.equal(validatePlan(s.plan), s.plan)
  const saved = []
  const run = { owner: 'b', id: 'run', gaps: [] }
  let reads = 0
  const { executeRequest } = await workOrders({
    db: { many: async () => [] },
    run,
    job: { signal: new AbortController().signal },
    save: async (rows) => saved.push(...rows),
    sources: [{ id: 'b', rev: 'g' }],
    valid: async () => true,
    reader: () => {
      reads++
    },
    evidence,
    frozen: [],
  })
  const failure = await executeRequest({ plan }, 'discover')
  assert.equal(failure.status, 'failed')
  assert.match(failure.reason, /left.filter/)
  assert.equal(reads, 0)
  assert.ok(saved.some((e) => e.id === failure.id))
  assert.equal(run.gaps[0].receipt, failure.id)
})
test('malformed review reads terminate even if the agent never becomes idle', async () => {
  const tools = {}
  let disposed = false,
    explored = 0
  const bad = { action: 'read', plan: '{"ref":"source"}' }
  assert.throws(() => toolArgs(bad), /顶层/)
  assert.deepEqual(toolArgs({ action: 'request', plan: JSON.stringify(s.plan) }), {
    action: 'request',
    plan: s.plan,
  })
  const ctx = {
    tools: { register: (t) => (tools[t.name] = t) },
    get: (key) =>
      ({
        agents: { get: () => ({ whenIdle: () => new Promise(() => {}) }) },
        agentDefaultModel: { currentSelection: () => ({ provider: 'local', model: 'test' }) },
        agentPresets: { resolve: (id) => ({ id }) },
        subagents: {
          async startActivation({ childId, prompt }) {
            assert.match(prompt[0].text, /firstRead/)
            const call = (args) => tools.knowledge_explore.execute(args, { agent: { id: childId } })
            for (let i = 0; i < 4; i++) assert.match(await call(bad), /顶层/)
            assert.match(await call({ action: 'read', ref: p.id }), /inactive/)
            return {
              childId,
              dispose: () => {
                disposed = true
              },
            }
          },
        },
      })[key],
  }
  await assert.rejects(
    installAgents(ctx)({
      session: 'parent',
      stage: 'review',
      packet: { claims: [raw], blind: [p] },
      signal: new AbortController().signal,
      explore: () => {
        explored++
      },
    }),
    /连续工具错误/,
  )
  assert.equal(explored, 0)
  assert.equal(disposed, true)
})
test('measurement and interpretation are separately reviewed and bound to the filter scope', () => {
  const c = prepareCandidate({ ...raw, interpreted: true }, evidence)
  assert.equal(c.text, raw.text)
  assert.equal(c.interpreted, undefined)
  assert.equal(c.measurement.value, 3)
  assert.equal(c.measurement.conditionLabel, 'state="Y"')
  const approved = judge(c, true)
  assert.equal(approved.statement.text, raw.text)
  assert.equal(approved.interpreted, true)
  assert.notEqual(approved.statement.type, 'rule')
  assert.equal(approved.assertion.value, 3)
  for (const claim of [
    judge(c, false),
    judge({ ...c, text: '全部共有五种，共12条' }, true),
    judge({ ...c, text: 'Y 表示已删除' }, true),
  ]) {
    assert.equal(claim.statement.section, 'technical')
    assert.equal(claim.statement.text, c.measurement.text)
    assert.equal(claim.interpreted, false)
  }
  const secret = { ...s, plan: { ...s.plan, left: { ...s.plan.left, filter: { memo: 'the' } } } }
  const by = new Map([
    [p.id, p],
    [s.id, secret],
  ])
  const hidden = judge(prepareCandidate(raw, by), true, by)
  assert.equal(hidden.interpreted, false)
  assert.equal(hidden.assertion.conditions[0].withheld, true)
  assert.doesNotMatch(JSON.stringify(hidden.assertion), /the/)
  const rule = { ...raw, refs: [p.id], fact: undefined }
  assert.equal(adjudicate('b', [rule], [vote(rule)], [p], []).gaps[0].reason, 'missing rule definition')
})
test('technical query restrictions remain readable without authorizing execution', () => {
  const claim = {
    id: 'usage',
    section: 'technical',
    text: '不得合并这两类标识',
    model: { mappings: [{ ref: p.id, paths: ['key'] }] },
    refs: [p.id],
    query: { fields: ['key'] },
  }
  const ctx = readContext(
    { catalog: { assets: [{ ref: p.id, fields: [] }] }, pages: [{ facts: [claim], inferences: [] }] },
    { action: 'query_context', ref: p.id },
  )
  assert.equal(ctx.items[0].text, claim.text)
  assert.ok(!ctx.items[0].query)
})
test('review workers run in pairs, commit in order and never skip a failed batch', async () => {
  const published = []
  async function exercise(failAt) {
    const run = { owner: 'b', id: 'test', gaps: [] }
    const discovery = [{ id: p.id }],
      reviews = [],
      candidates = []
    let live = 0,
      peak = 0
    const ask = async (stage, packet) => {
      if (stage === 'control') return planStage({ stage, packet })
      if (stage === 'discover')
        return {
          claims: Array.from({ length: 25 }, (_, i) => ({
            ...raw,
            type: 'entity',
            text: '分配' + i,
            fact: undefined,
            refs: [p.id],
          })),
          gaps: [],
        }
      const start = Number(packet.claims[0].text.slice(2))
      peak = Math.max(peak, ++live)
      await new Promise((resolve) => setTimeout(resolve, start ? 1 : 12))
      live--
      if (start === failAt) throw Error('模型调用预算耗尽')
      return { reviews: packet.claims.map(vote), gaps: [] }
    }
    const result = await exploreRounds({
      onStage: async (approved, q) => {
        published.push(approved.length)
        q.published = approved.length
      },
      run,
      job: {
        signal: new AbortController().signal,
        actions: 0,
        calls: 0,
        budget: { actions: 300, calls: 30 },
      },
      save: async () => {},
      discovery,
      work: discovery,
      priorClaims: [],
      evidence,
      failed: new Map(),
      ask,
      reason: { parallelReview: true },
      candidates,
      reviews,
      withdraw: new Set(),
      sources: [],
    })
    assert.equal(peak, 2)
    assert.deepEqual(
      reviews.map((x) => x.index),
      Array.from({ length: reviews.length }, (_, i) => i),
    )
    assert.equal(result.approved.length, reviews.length)
    return run
  }
  assert.equal((await exercise()).reviewProgress.reviewed, 25)
  published.length = 0
  const partial = await exercise(12)
  assert.deepEqual(published, [12])
  assert.equal(partial.reviewProgress.reviewed, 12)
  assert.equal(partial.incomplete, true)
  assert.equal(partial.queue.candidates.length, 25)
})
test('Mongo array keys retain document and element grains through model requests and catalog', async () => {
  const data = await profile(async ({ op }) => {
    if (op === 'metadata') return { rows: 2, columns: [], indexes: [{ columns: ['events.dialogKey'] }] }
    if (op === 'rows')
      return [{ events: [{ dialogKey: 'x' }, { dialogKey: 'x' }] }, { events: [{ dialogKey: 'x' }, {}] }]
    assert.fail('unexpected ' + op)
  }, 'db.events')
  assert.equal(data.fields.find((f) => f.path === 'events.dialogKey').arrayParent, 'events')
  const source = { ...p, data, sourceType: 'mongodb' },
    es = new Map([[p.id, source]])
  const stats = {
    elements: 4,
    missing: 1,
    nulls: 0,
    keyed: 3,
    distinct: 1,
    duplicateGroups: 1,
    repeatedWithinParent: 1,
    acrossParents: 1,
  }
  const db = {
    aggregate(pipeline, options) {
      assert.equal(options.allowDiskUse, false)
      assert.ok(pipeline.some((x) => x.$unwind === '$entries'))
      assert.equal(pipeline.filter((x) => x.$group).length, 3)
      return { toArray: async () => [stats] }
    },
  }
  const result = await arrayKey(db, 'events.dialogKey')
  assert.equal(result.acrossParents, 1)
  await assert.rejects(
    arrayKey({ aggregate: () => ({ toArray: async () => [{ ...stats, elements: 6 }] }) }, 'events.dialogKey'),
    /unsupported/,
  )
  const run = { id: 'run', owner: 'b', gaps: [] }
  const orders = await workOrders({
    db: { many: async () => [] },
    run,
    job: {
      signal: new AbortController().signal,
      actions: 0,
      budget: { rows: 20, actions: 20 },
      async measure([side], execute) {
        side.read = async ({ op, field }) =>
          op === 'metadata'
            ? {}
            : op === 'array'
              ? { kind: 'array', field, children: [{ _id: { path: 'dialogKey', type: 'string' }, n: 3 }] }
              : result
        return { data: await execute(), boundaries: [] }
      },
    },
    save: async () => {},
    sources: [{ id: 'b', type: 'mongodb', rev: 'g' }],
    valid: async () => true,
    evidence: es,
    frozen: [],
    newProof: async (b, asset, data, extra) => {
      const e = { ...source, ...extra, id: data.kind, data }
      es.set(e.id, e)
      return e
    },
  })
  for (const [op, key] of [
    ['array', 'events'],
    ['arrayKey', 'events.dialogKey'],
  ]) {
    const measurement = await orders.executeRequest(
      { plan: { op, left: { ref: p.id, keys: [key] } } },
      'control',
    )
    assert.equal(measurement.data.kind, op)
  }
  assert.equal(es.get('arrayKey').data.repeatedWithinParent, 1)
  assert.ok(hasMappedPath(source, 'events.dialogKey', [es.get('arrayKey')]))
  assert.ok(!hasMappedPath(source, 'events.unknown', [es.get('array')]))
  const wrong = { op: 'summarize', left: { ref: p.id, keys: ['events.dialogKey'] } }
  assert.equal(validReceipt({ plan: wrong }, es), false)
  assert.equal((await orders.executeRequest({ plan: wrong }, 'discover')).status, 'failed')
  const all = [...es.values()]
  const edition = compileEdition('b', all, [], coverage(all, []).fieldStatus, {})
  const r = { observations: Object.fromEntries(all.map((e) => [e.id, { expires: 100 }])) }
  const catalog = projectEdition(edition, r, new Set(es.keys()), [], 1)
  const ctx = readContext({ catalog, pages: [] }, { action: 'query_context', ref: p.id })
  assert.equal(ctx.items.find((x) => x.kind === 'arrayKey').path, 'events.dialogKey')
})

test('only cited identifiers and actual observation minutes are exempt from the count check', () => {
  const receipt = { ...s, id: 'abc12467-1223', at: '2026-12-28T10:03:10.000Z' }
  const by = new Map([
    [p.id, p],
    [receipt.id, receipt],
  ])
  const draft = {
    ...raw,
    refs: [p.id, receipt.id],
    fact: { ...raw.fact, ref: receipt.id },
    text: '在 10:03 仍有重复（回执 abc12467），应先去重。',
  }
  const c = prepareCandidate(draft, by)
  assert.ok(judge(c, true, by).interpreted)
  for (const text of [
    c.text.replace('10:03', '10:05'),
    c.text.replace('abc12467', 'abc12567'),
    c.text + '查到 1234 组。',
  ])
    assert.ok(!judge({ ...c, text }, true, by).interpreted)
})
test('two writing workers preserve page order and check scoped interpretation sources', async () => {
  const claims = Array.from({ length: 6 }, (_, i) => ({
    id: 'id' + i,
    entity: 'object' + Math.floor(i / 2),
    statement: {
      topic: '主题' + Math.floor(i / 2),
      nature: 'observed',
      type: 'entity',
      text: raw.text,
      section: 'exception',
      fact: raw.fact,
      predicate: 'describes',
    },
    objectModel: { mappings: [{ asset: p.asset }] },
    revisions: { decision: 'd' + i },
    interpreted: true,
    assertion: { text: '限条件测量', conditionLabel: 'state="Y"' },
  }))
  let live = 0,
    peak = 0
  const compose = async ({ items }) => {
    peak = Math.max(peak, ++live)
    await new Promise((resolve) => setTimeout(resolve, items[0].id === 'id0' ? 12 : 1))
    live--
    assert.equal(items[0].conditions, 'state="Y"')
    return { lead: { text: raw.text, claims: [items[0].id] } }
  }
  const { rows, book } = await compileBook(
    'b',
    claims,
    compose,
    async ({ source }) => ({
      accept: source.every((x) => x.measurement === '限条件测量'),
      reason: '核对范围',
    }),
    [],
    null,
    [],
    () => true,
  )
  assert.equal(peak, 2)
  assert.deepEqual(
    rows.filter((x) => x.kind === 'page_rev').map((x) => x.fragments[0].claim),
    claims.filter((_, i) => i % 2 === 0).map((x) => x.id),
  )
  assert.equal(book.reviewed, 3)
})

import { readPage } from '../src/knowledge/packets.js'
import { anchorClaim } from '../src/knowledge/agent.js'
import { measureOnce } from '../src/knowledge/observation.js'
import { inventory, applyInventory } from '../src/knowledge/cut-reader.js'

test('wide profile pages contain complete rows and fit the tool budget', () => {
  const fields = Array.from({ length: 782 }, (_, i) => ({
    path: 'dialog.parts.key' + i,
    steps: ['dialog', 'parts', null, 'key' + i],
    documents: i + 1,
    types: { string: i },
    arrays: 0,
    missing: 782 - i,
  }))
  const profile = { ...p, data: { ...p.data, fields } }
  const rows = []
  let offset = 0
  do {
    const page = readPage(profile, offset)
    assert(Buffer.byteLength(JSON.stringify(page)) < 23 * 1024)
    assert(page.partial)
    for (const row of page.rows)
      rows.push({ ...page.defaults, ...Object.fromEntries(row.map((v, i) => [page.columns[i], v])) })
    offset = page.next
  } while (offset != null)
  assert.deepEqual(rows, fields)
})

test('unique anchored mappings need no retyping, ambiguous anchors remain unresolved', () => {
  const c = { concept: { mappings: [{ ref: 'a', paths: ['id'] }] }, refs: ['a', 'b'] }
  const primary = (id) => ['a', 'b'].includes(id)
  anchorClaim(c, primary)
  assert.equal(c.subjectRef, 'a')
  const ambiguous = { ...c, subjectRef: undefined, concept: { mappings: [{ ref: 'a' }, { ref: 'b' }] } }
  anchorClaim(ambiguous, primary)
  assert.equal(ambiguous.subjectRef, undefined)
  const unrelated = { ...c, subjectRef: undefined, refs: ['b'] }
  anchorClaim(unrelated, primary)
  assert.equal(unrelated.subjectRef, undefined)
})

test('malformed retries salvage only validated drafts, never review votes', async () => {
  const tools = {}
  const ctx = {
    tools: { register: (t) => (tools[t.name] = t) },
    get: (n) =>
      ({
        agents: { get: () => ({ whenIdle: async () => {} }) },
        agentDefaultModel: { currentSelection: () => ({ model: 'stub', provider: 'test' }) },
        agentPresets: { resolve: (id) => ({ id }) },
        subagents: {
          async startActivation({ childId }) {
            const exec = { agent: { id: childId } }
            const submit = (json) => tools.knowledge_submit.execute({ json }, exec)
            await tools.knowledge_explore.execute({ action: 'read', ref: p.id }, exec)
            await tools.knowledge_explore.execute({ action: 'read', ref: s.id }, exec)
            const held = JSON.parse(
              await submit(
                JSON.stringify({
                  claims: [raw, { ...raw, refs: ['unread'], fact: undefined, subjectRef: undefined }],
                  gaps: [],
                }),
              ),
            )
            assert.equal(held.staged, 1)
            for (let i = 0; i < 3; i++) await submit('{"patches":[')
            return { childId, dispose: async () => {} }
          },
        },
      })[n],
  }
  const result = await installAgents(ctx)({
    session: 'p',
    stage: 'discover',
    packet: {},
    signal: new AbortController().signal,
    explore: async ({ ref }) => ({ id: ref }),
  })
  assert.deepEqual(result.claims, [raw])
  assert.equal(result.gaps.length, 1)
  assert.match(result.gaps[0].reason, /read each evidence/)
})

test('single-source array checks validate schema and results in one cursor and refuse type drift', async () => {
  const doc = { cost: 2, parts: [{ cost: 2 }] }
  const shape = inventory()
  shape.add(doc)
  const source = {
    ...p,
    sourceType: 'mongodb',
    data: applyInventory({ kind: 'profile', rows: 1, fields: [] }, shape.finish()),
  }
  for (const changed of [false, true]) {
    const store = new Map([[p.id, source]])
    let scans = 0,
      closes = 0
    const job = {
      signal: new AbortController().signal,
      reads: 0,
      actions: 0,
      scanned: 0,
      bytes: 0,
      budget: { reads: 4, actions: 40, scanRows: 30, scanBytes: 4000 },
      schedule: (_, fn) => fn(),
    }
    const open = async () => ({
      receipt: { id: 'read-1', mode: 'window', at: new Date().toISOString() },
      metadata: () => ({}),
      async *scan(table, fields) {
        scans++
        assert.deepEqual(fields, ['cost', 'parts.cost'])
        yield changed ? { ...doc, cost: '2' } : doc
      },
      close() {
        closes++
      },
    })
    job.measure = (sides, fn) => measureOnce(job, sides, open, () => true, fn)
    const orders = await workOrders({
      db: { many: async () => [] },
      run: { id: 'r', owner: 'b', gaps: [] },
      job,
      save: async () => {},
      sources: [{ id: 'b', type: 'mongodb', rev: 'g' }],
      valid: () => true,
      evidence: store,
      frozen: [],
      newProof: async (b, asset, data, extra) => ({ id: 'measured', data, ...extra }),
    })
    const out = await orders.executeRequest(
      {
        plan: {
          op: 'arrayCheck',
          left: { ref: p.id, keys: ['cost', 'parts.cost'], expand: 'parts', reducer: 'sum' },
        },
      },
      'control',
    )
    assert.equal(scans, 1)
    assert.equal(closes, 1)
    if (changed) assert.match(out.reason, /字段已变化/)
    else {
      assert.equal(out.data.checked, 1)
      assert.equal(out.data.snapshot, 'window')
    }
  }
})

import { collectionSignals } from '../src/knowledge/controller.js'
test('processed assets and bare measurements remain visible as unexplained to the planner', () => {
  const receipt = {
    ...s,
    plan: { op: 'arrayCheck', left: { ref: p.id } },
    data: { kind: 'arrayCheck', unknown: 2, violations: 1 },
  }
  const refs = new Map([
    [p.id, p],
    [s.id, receipt],
  ])
  const known = [{ statement: raw, deps: [p.id, s.id], objectModel: { mappings: [{ ref: p.id }] } }]
  const pending = collectionSignals(refs, known, [p.id])
  assert.deepEqual(pending.withoutExplanation, [p.id])
  assert.deepEqual(pending.unexplainedChecks[0].signals, ['counterexample', 'unchecked cases'])
  known[0].interpreted = true
  assert.deepEqual(collectionSignals(refs, known, [p.id]), {
    processed: 1,
    withoutExplanation: [],
    unexplainedChecks: [],
  })
})

test('a single-source topic can connect independently reviewed objects without coalescing their identity', async () => {
  const members = ['账户', '流水'].map((name, i) => ({
    id: 'claim' + i,
    owner: 'b',
    entity: 'entity' + i,
    statement: {
      topic: '余额和变动',
      subject: name,
      concept: { name },
      nature: 'observed',
      type: 'entity',
      text: name + '粒度',
      section: 'overview',
    },
    objectModel: { name, mappings: [{ asset: 'db.t' + i }] },
    revisions: { decision: 'decision' + i },
  }))
  const { rows } = await compileBook('b', members)
  const pages = rows.filter((x) => x.kind === 'page_rev')
  assert.equal(pages.length, 1)
  assert.equal(pages[0].title, '余额和变动')
  assert.deepEqual(
    pages[0].fragments.map((f) => f.entity),
    ['entity0', 'entity1'],
  )
})

test('interpretations render only independently reviewed placeholders from the asserted receipt', () => {
  const draft = prepareCandidate(
    { ...raw, text: '当前范围有 {{value}} 个不同键，需避免重复统计。' },
    evidence,
  )
  assert.equal(judge(draft, true).statement.text, '当前范围有 3 个不同键，需避免重复统计。')
  assert.equal(judge(draft, false).interpreted, false)
  for (const text of [
    '{{unknown}} 条未知',
    '{{value}}%',
    '{{value}}{{value}}',
    '-{{value}}',
    '{{selected}}',
    '{{value}}0',
  ]) {
    assert.equal(judge({ ...draft, text }, true).interpreted, false)
  }
})

test('only explicit reviewed object boundaries group, and an ambiguous existing handle needs an exact revision', () => {
  const concept = {
    role: 'entity',
    name: '分配',
    namespace: 'db',
    grain: '一条分配',
    keys: ['key'],
    objectKey: 'allocation',
    mappings: [{ ref: p.id, paths: ['key'] }],
  }
  const drafts = [raw.text, '键有重复，不能直接当成唯一记录。', '仅有键不足以确定记录。'].map((text) =>
    prepareCandidate({ ...raw, text, type: 'dimension', concept }, evidence),
  )
  const { approved, gaps } = adjudicate(
    'b',
    drafts,
    drafts.map((d, i) => ({ ...vote(d, i), interpretation: true, confirmObject: i !== 2 })),
    [p, s],
    [],
    new Set(),
    'one',
  )
  assert.deepEqual(gaps, [])
  assert.equal(approved[0].entity, approved[1].entity)
  assert.notEqual(approved[0].entity, approved[2].entity)
  const entity = approved[0].entity
  const past = { ...p, id: 'prior', expires: Date.now() + 60000 }
  const env = new Map([...evidence, [past.id, past]])
  const reg = approved.map((c) => ({ entity: c.entity, claim: c.id, ref: p.id, evidenceRefs: [past.id] }))
  const candidate = { ...raw, concept: { ...concept, entityId: entity } }
  const sources = [{ type: 'mysql' }]
  assert.throws(() => prepareCandidate(candidate, env, sources, reg), /sourceClaim/)
  const c = prepareCandidate({ ...candidate, dependsOn: [approved[1].id] }, env, sources, reg)
  assert.equal(c.sourceClaim, approved[1].id)
  assert(c.refs.includes('prior'))
  assert(!candidate.refs.includes('prior'))
})

test('a single-source topic only borrows members with explicit review and the same owner', () => {
  const prior = judge(prepareCandidate(raw, evidence), true)
  const c = prepareCandidate(
    {
      ...raw,
      topics: [{ key: 'usage', title: '使用边界', members: [prior.id] }],
      dependsOn: [prior.id],
    },
    evidence,
  )
  const decide = (topics, previous = prior) =>
    adjudicate('b', [c], [{ ...vote(c), topics, interpretation: true }], [p, s], [previous])
  assert.equal(decide(true).approved.length, 1)
  assert.equal(decide(false).approved.length, 0)
  assert.equal(decide(true, { ...prior, owner: 'elsewhere' }).approved.length, 0)
})

test('a new chapter path requires independent confirmation before it can shape the Wiki', () => {
  const claim = prepareCandidate(
    { ...raw, topics: [{ key: 'usage', title: '使用边界', path: ['运营', '履约'] }] },
    evidence,
  )
  const decide = (topics) =>
    adjudicate('b', [claim], [{ ...vote(claim), topics, interpretation: true }], [p, s], [])
  assert.equal(decide(true).approved.length, 1)
  assert.equal(decide(false).approved.length, 1)
  for (const confirmed of [true, false]) {
    const [c] = decide(confirmed).approved
    c.revisions = { decision: 'approved' }
    const [topic] = topicsFor(c.statement, c.owner)
    const stored = [
      {
        object: topic.id,
        fragments: [{ claim: c.id, decision: c.revisions.decision, text: c.statement.text }],
      },
    ]
    const [item] = projectBook([c], stored)
    assert.equal(item.id, c.id)
    assert.deepEqual(item.modulePath, confirmed ? ['运营', '履约'] : undefined)
  }
})
