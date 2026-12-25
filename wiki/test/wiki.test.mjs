import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyDecision, promoteDraft, revertTo, createWikiStore, createMemoryTable, graphOverview, graphExpand, deadLinks, runDecisionBatch, mergeItems, parseItems } from '../src/index.js'
import { contentHashOf } from '@local/contracts'

const iso = '2026-10-16T10:00:00+08:00'
let clock = 0
const now = () => new Date(Date.parse(iso) + clock++ * 1000).toISOString()

function world() {
  const pages = createMemoryTable()
  const proposals = createMemoryTable()
  const revisions = createMemoryTable()
  const logTable = createMemoryTable()
  const store = createWikiStore({ pages, proposals, revisions, logTable, now })
  const env = { pages: store.pages, proposals: store.proposals, revisions: store.revisions, log: store.log, now, knowledgeBaseId: 'kb' }
  return { store, env }
}

const newDec = (over = {}) => ({
  schemaVersion: 1, action: 'new', slug: 'entity/ca_fee_order', pageType: 'entity',
  confidence: 0.9, rationale: '注释覆盖率高', evidenceRefs: ['raw_abc123'],
  body: '# ca_fee_order\n\n订单表，见 [[concept/order_status]]。', ...over,
})

test('a review decision opens a proposal and does not create a page', async () => {
  const { store, env } = world()
  const r = await applyDecision(newDec({ review: { reasons: ['样本不足'] }, confidence: 0.4, body: '# ca_fee_order\n\n待核。' }), env)
  assert.equal(r.outcome, 'proposal')
  assert.equal(store.pages.get('entity/ca_fee_order', 'kb'), undefined)
  const proposal = store.proposals.list()[0]
  assert.equal(proposal.kind, 'review')
  assert.equal(proposal.status, 'open')
})

test('high confidence new decision publishes version 1 and records links', async () => {
  const { store, env } = world()
  const r = await applyDecision(newDec(), env)
  assert.equal(r.outcome, 'published')
  const p = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(p.status, 'published')
  assert.equal(p.version, 1)
  assert.equal(p.draft, null)
  assert.deepEqual(p.links, ['concept/order_status'])
  assert.equal(p.title, 'ca_fee_order')
})

test('mid confidence new decision lands as a draft only; published content is not touched', async () => {
  const { store, env } = world()
  const r = await applyDecision(newDec({ confidence: 0.6 }), env)
  assert.equal(r.outcome, 'draft')
  const p = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(p.status, 'draft_only')
  assert.equal(p.published, null)
  assert.equal(p.version, 0)
})

test('low confidence decision is logged and writes nothing', async () => {
  const { store, env } = world()
  const r = await applyDecision(newDec({ confidence: 0.2 }), env)
  assert.equal(r.outcome, 'log')
  assert.equal(store.pages.get('entity/ca_fee_order', 'kb'), undefined)
  assert.equal(store.logLines().length, 1)
})

test('a low-confidence update writes a draft while the published body keeps being served', async () => {
  const { store, env } = world()
  await applyDecision(newDec(), env)
  const before = store.pages.get('entity/ca_fee_order', 'kb')
  const r = await applyDecision({ schemaVersion: 1, action: 'update', slug: 'entity/ca_fee_order', confidence: 0.6, rationale: '补充', evidenceRefs: ['raw_bbbbbb'], body: null, patch: { upsert: { 'CLOSED': '已关闭' } } }, env)
  assert.equal(r.outcome, 'draft')
  const after = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(after.status, 'published_with_draft')
  assert.deepEqual(after.published, before.published)
  assert.match(after.draft.body, /CLOSED：已关闭/)
  assert.equal(store.pages.list().length, 1, 'draft and published share one record')
})

test('an update keeps the previous step on the old version, and a draft does not replace the published generation', async () => {
  const { store, env } = world()
  const generation = (stepId) => () => ({
    runId: '019b0000-0000-7000-8000-000000000001',
    stepId,
    materials: [{ id: 'raw_abc123', fp: 'fp', hash: 'h1' }],
  })
  await applyDecision(newDec(), { ...env, stampBuiltFrom: generation('019b0000-0000-7000-8000-00000000000a') })
  await applyDecision({
    schemaVersion: 1, action: 'update', slug: 'entity/ca_fee_order', confidence: 0.95, rationale: '确认',
    evidenceRefs: ['raw_bbbbbb'], body: null, patch: { upsert: { PAID: '已缴费' } },
  }, { ...env, stampBuiltFrom: generation('019b0000-0000-7000-8000-00000000000b') })
  const published = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(published.builtFrom.stepId, '019b0000-0000-7000-8000-00000000000b')
  const history = store.revisions.list('entity/ca_fee_order', 'kb')
  assert.equal(history[0].stepId, '019b0000-0000-7000-8000-00000000000a')
  assert.equal(history[0].builtFrom.stepId, '019b0000-0000-7000-8000-00000000000a')
  await applyDecision({
    schemaVersion: 1, action: 'update', slug: 'entity/ca_fee_order', confidence: 0.6, rationale: '草稿',
    evidenceRefs: ['raw_bbbbbb'], body: null, patch: { upsert: { CLOSED: '已关闭' } },
  }, { ...env, stampBuiltFrom: generation('019b0000-0000-7000-8000-00000000000c') })
  const drafted = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(drafted.builtFrom.stepId, '019b0000-0000-7000-8000-00000000000b')
  assert.equal(drafted.draftBuiltFrom.stepId, '019b0000-0000-7000-8000-00000000000c')
  await promoteDraft('entity/ca_fee_order', env)
  const promoted = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(promoted.builtFrom.stepId, '019b0000-0000-7000-8000-00000000000c')
  assert.equal(promoted.draftBuiltFrom, undefined)
})

test('a high-confidence update publishes, bumps version and snapshots the previous published body', async () => {
  const { store, env } = world()
  await applyDecision(newDec(), env)
  const r = await applyDecision({ schemaVersion: 1, action: 'update', slug: 'entity/ca_fee_order', confidence: 0.95, rationale: '确认', evidenceRefs: ['raw_bbbbbb'], body: null, patch: { upsert: { 'PAID': '已缴费' } } }, env)
  assert.equal(r.outcome, 'published')
  const p = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(p.version, 2)
  assert.equal(p.draft, null)
  assert.equal(store.revisions.get('entity/ca_fee_order', 1, 'kb').body, '# ca_fee_order\n\n订单表，见 [[concept/order_status]]。')
})

test('new on an existing page and update on a missing page are rejected, not silently merged', async () => {
  const { env } = world()
  await applyDecision(newDec(), env)
  assert.equal((await applyDecision(newDec(), env)).outcome, 'rejected')
  assert.equal((await applyDecision({ ...newDec(), action: 'update', body: null, patch: { upsert: { A: 'b' } }, slug: 'concept/none' }, env)).outcome, 'rejected')
})

test('delete decisions only create a delete proposal, the page stays published', async () => {
  const { store, env } = world()
  await applyDecision(newDec(), env)
  const r = await applyDecision({ schemaVersion: 1, action: 'delete', slug: 'entity/ca_fee_order', confidence: 0.99, rationale: '源表已下线', evidenceRefs: ['raw_abc123'], body: null }, { ...env, decisionId: 'dec_1' })
  assert.equal(r.outcome, 'proposal')
  assert.equal(store.pages.get('entity/ca_fee_order', 'kb').status, 'published')
  const props = store.proposals.list()
  assert.equal(props.length, 1)
  assert.equal(props[0].kind, 'delete')
  assert.equal(props[0].status, 'open')
})

test('a pipeline archive keeps the old body in revisions and marks the page archived', async () => {
  const { store, env } = world()
  await applyDecision(newDec(), env)
  const r = await applyDecision({ schemaVersion: 1, action: 'delete', slug: 'entity/ca_fee_order', confidence: 0.99, rationale: '源表已下线', evidenceRefs: ['raw_abc123'], body: null }, { ...env, decisionId: 'dec_2', archiveDelete: true, source: 'pipeline' })
  assert.equal(r.outcome, 'archived')
  assert.equal(store.pages.get('entity/ca_fee_order', 'kb').status, 'archived')
  assert.equal(store.proposals.list().length, 0)
  const revision = store.revisions.list('entity/ca_fee_order', 'kb')[0]
  assert.match(revision.snapshot.body, /订单表/)
})

test('promote draft overwrites published content, bumps version and keeps history', async () => {
  const { store, env } = world()
  await applyDecision(newDec(), env)
  await applyDecision({ schemaVersion: 1, action: 'update', slug: 'entity/ca_fee_order', confidence: 0.6, rationale: '草稿', evidenceRefs: ['raw_bbbbbb'], body: null, patch: { upsert: { CLOSED: '已关闭' } } }, env)
  const r = await promoteDraft('entity/ca_fee_order', env)
  assert.equal(r.ok, true)
  const p = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(p.status, 'published')
  assert.equal(p.version, 2)
  assert.match(p.published.body, /CLOSED：已关闭/)
  assert.equal(p.draft, null)
  assert.equal(store.revisions.list('entity/ca_fee_order').length, 1)
})

test('revert writes the old snapshot as a new version and keeps every earlier version', async () => {
  const { store, env } = world()
  await applyDecision(newDec(), env)
  await applyDecision({ schemaVersion: 1, action: 'update', slug: 'entity/ca_fee_order', confidence: 0.95, rationale: '确认', evidenceRefs: ['raw_bbbbbb'], body: null, patch: { upsert: { PAID: '已缴费' } } }, env)
  const r = await revertTo('entity/ca_fee_order', 1, env)
  assert.equal(r.ok, true)
  const p = store.pages.get('entity/ca_fee_order', 'kb')
  assert.equal(p.version, 3)
  assert.equal(p.published.editSource, 'revert')
  assert.doesNotMatch(p.published.body, /PAID/)
  assert.equal(store.revisions.list('entity/ca_fee_order').length, 2)
})

test('a missing page or version refuses revert and promotion', async () => {
  const { env } = world()
  assert.equal((await revertTo('entity/none', 1, env)).ok, false)
  assert.equal((await promoteDraft('entity/none', env)).ok, false)
})

test('log lines follow the log.md format and every decision is logged', async () => {
  const { store, env } = world()
  await applyDecision(newDec(), env)
  const lines = store.logLines()
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^## \[.+\] publish \| entity\/ca_fee_order \| /)
})

test('items merge keeps unmentioned entries and text outside the items section', async () => {
  const body = '# 字段\n\n说明段。\n\n## 条目\n- PAID：已缴费\n- CLOSED：已关闭\n\n尾注。'
  const out = mergeItems(body, { upsert: { PAID: '已付款', NEW: '新码' }, remove: ['CLOSED'] })
  const { prelude, items, tail } = parseItems(out)
  assert.equal(prelude, '# 字段\n\n说明段。')
  assert.deepEqual([...items.entries()], [['PAID', '已付款'], ['NEW', '新码']])
  assert.deepEqual(tail, ['尾注。'])
})

test('items merge keeps the position of an overwritten key', async () => {
  const out = mergeItems('## 条目\n- A：1\n- B：2\n- C：3', { upsert: { B: '二' } })
  assert.deepEqual([...parseItems(out).items.keys()], ['A', 'B', 'C'])
  assert.equal(parseItems(out).items.get('B'), '二')
})

test('link read model: dead links and graph overview with trace edges between summary and entity pages', async () => {
  const pages = [
    { slug: 'summary/ds3', pageType: 'summary', title: 'ds3', status: 'published', published: { body: '见 [[entity/a]] 与 [[entity/missing]]', sources: ['raw_1'] } },
    { slug: 'entity/a', pageType: 'entity', title: 'a', status: 'published', published: { body: '指向 [[concept/c]]', sources: ['raw_1'] } },
    { slug: 'concept/c', pageType: 'concept', title: 'c', status: 'published', published: { body: '无链接', sources: [] } },
  ]
  assert.deepEqual(deadLinks(pages), [{ from: 'summary/ds3', to: 'entity/missing' }])
  const g = graphOverview(pages)
  assert.equal(g.nodes.length, 3)
  assert.ok(g.edges.some((e) => e.kind === 'link' && e.source === 'summary/ds3' && e.target === 'entity/a'))
  assert.ok(g.edges.some((e) => e.kind === 'trace' && e.source === 'summary/ds3' && e.target === 'entity/a'))
  const ex = graphExpand(pages, 'concept/c', { depth: 1 })
  assert.deepEqual(ex.nodes.map((n) => n.id).sort(), ['concept/c', 'entity/a'])
  assert.equal(graphExpand(pages, 'nope').nodes.length, 0)
})

test('expansion respects node cap and reports truncation', async () => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    slug: `concept/n${i}`, pageType: 'concept', title: `n${i}`, status: 'published',
    published: { body: i < 5 ? `[[concept/n${i + 1}]]` : '', sources: [] },
  }))
  const ex = graphExpand(pages, 'concept/n0', { depth: 3, maxNodes: 3 })
  assert.equal(ex.nodes.length, 3)
  assert.equal(ex.truncated, true)
})

test('decision batch: valid decisions are applied and the material moves to decided', async () => {
  const { store, env } = world()
  const materialsRecs = new Map([['raw_abc123', { id: 'raw_abc123', status: 'captured' }]])
  const transitions = []
  const materials = {
    transition: async (id, to, extra) => { transitions.push({ id, to, extra }); materialsRecs.get(id).status = to },
  }
  const r = await runDecisionBatch([{ id: 'raw_abc123', status: 'captured' }], {
    decide: async () => [newDec()],
    context: () => ({}),
    materials,
    env,
  })
  assert.equal(r.decided, 1)
  assert.equal(transitions[0].to, 'decided')
  assert.equal(transitions[0].extra.decisionId, 'dec_raw_abc123')
  assert.equal(store.pages.get('entity/ca_fee_order', 'kb').status, 'published')
})

test('schema-invalid output is retried once, then the material fails with its reason and is replayable', async () => {
  const { store, env } = world()
  const transitions = []
  const materials = { transition: async (id, to, extra) => transitions.push({ id, to, extra }) }
  let calls = 0
  const r = await runDecisionBatch([{ id: 'raw_bad111', status: 'captured' }], {
    decide: async () => { calls++; return [{ action: 'new', slug: 'Bad Name' }] },
    context: () => ({}),
    materials,
    env,
  })
  assert.equal(calls, 2)
  assert.equal(r.failed, 1)
  assert.equal(transitions[0].to, 'failed')
  assert.match(transitions[0].extra.failureReason, /schema invalid/)
  assert.equal(store.pages.list().length, 0)
})

test('a thrown decide call counts as an attempt and does not leave a half-written page', async () => {
  const { store, env } = world()
  const transitions = []
  const materials = { transition: async (id, to, extra) => transitions.push({ id, to, extra }) }
  const r = await runDecisionBatch([{ id: 'raw_err222', status: 'captured' }], {
    decide: async () => { throw new Error('model down') },
    context: () => ({}),
    materials,
    env,
  })
  assert.equal(r.failed, 1)
  assert.match(transitions[0].extra.failureReason, /model down/)
  assert.equal(store.pages.list().length, 0)
})

test('replay of the same fixed material produces the same page content hash', async () => {
  const run = async () => {
    const { store, env } = world()
    const materials = { transition: async () => {} }
    await runDecisionBatch([{ id: 'raw_fixed1', status: 'captured' }], { decide: async () => [newDec()], context: () => ({}), materials, env })
    return contentHashOf(store.pages.get('entity/ca_fee_order', 'kb').published.body)
  }
  assert.equal(await run(), await run())
})

test('a heading-only body still gets a non-empty summary and publishes', async () => {
  const { store, env } = world()
  const r = await applyDecision(newDec({ body: '# 只有标题' }), env)
  assert.equal(r.outcome, 'published')
  assert.equal(store.pages.get('entity/ca_fee_order', 'kb').published.summary, '只有标题')
})

test('log keys stay contiguous after an existing run, not colliding on size', async () => {
  const { store, env } = world()
  for (let i = 0; i < 70; i++) {
    await applyDecision(newDec({ confidence: 0.2, rationale: `低 ${i}` }), env)
  }
  const keys = [...store.logLines()]
  assert.equal(keys.length, 70)
  const stored = createMemoryTable()
  const second = createWikiStore({ pages: createMemoryTable(), proposals: createMemoryTable(), revisions: createMemoryTable(), logTable: stored, now })
  await second.log({ type: 'decide', ref: 'x', summary: 'y' })
  const [first] = stored.entries()
  assert.equal(first[0], '000000000')
})

test('a page write failure surfaces as a rejection instead of a silent publish', async () => {
  const { env } = world()
  const failing = {
    ...env,
    pages: { get: () => undefined, put: async () => { throw new Error('storage offline') } },
  }
  const result = await applyDecision(newDec(), failing)
  assert.equal(result.outcome, 'rejected')
  assert.match(result.reason, /storage offline/)
})
