import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeDraft, scalarKey, gapIndex } from '../src/knowledge/candidates.js'
import { createCapacity } from '../src/knowledge/capacity.js'
import { resolveEndpoints, compileBook, lineage } from '../src/knowledge/ontology.js'
import { assertion } from '../src/knowledge/assertions.js'
import { corrections } from '../src/knowledge/validity.js'

const source = { name: 'qa', database: 'shop', id: 'binding' }
const profile = {
  id: 'a',
  owner: source.id,
  asset: 'shop.users',
  grants: ['g'],
  data: { kind: 'profile', rows: 30, fields: [{ path: 'id' }, { path: 'enabled', comment: '是否有效' }] },
}
const receipt = {
  ...profile,
  id: 'r',
  deps: ['a'],
  plan: { op: 'presence', left: { ref: 'a', keys: ['id'] } },
  data: { kind: 'presence', rows: 30, nonNull: 30, distinct: 30, field: 'id' },
  expires: 200,
}
const draft = {
  subject: '用户',
  subjectRef: 'a',
  topic: '用户',
  text: '用户主键',
  type: 'entity',
  nature: 'observed',
  predicate: 'describes',
  scope: '本次',
  refs: ['a'],
  important: [{ ref: 'a', path: 'id', reason: '身份' }],
}
const normalize = (c, ...proofs) =>
  normalizeDraft(c, new Map([profile, ...proofs].map((e) => [e.id, e])), [source], [], 100)

test('only one fresh, exact, authorized receipt can complete a missing verification', () => {
  assert.deepEqual(normalize(draft, receipt).refs, ['a', 'r'])
  assert.deepEqual(draft.refs, ['a'])
  for (const change of [
    { expires: 99 },
    { data: { ...receipt.data, rows: 31 } },
    { owner: 'other' },
    { grants: ['old'] },
    { grants: [] },
    { plan: undefined },
    { plan: { op: 'presence', left: { ...receipt.plan.left, filter: { enabled: true } } } },
    { status: 'failed' },
  ]) {
    assert.deepEqual(normalize(draft, { ...receipt, ...change }).refs, ['a'])
  }
  assert.deepEqual(normalize(draft, receipt, { ...receipt, id: 'r2' }).refs, ['a'])
})
test('a nested citation must match the actual field, and object keys remain separate', () => {
  const definition = { ref: 'a', definitionQuote: '是否有效' }
  const c = { ...draft, field: 'enabled', definition }
  assert.equal(normalize(c).definition, 'a')
  assert.deepEqual(normalize({ ...c, field: 'id' }).definition, definition)
  const m = {
    name: '用户',
    namespace: 'qa.users',
    grain: '账号',
    role: 'entity',
    identity: 'id',
    mappings: [{ ref: 'a', paths: ['id'] }],
  }
  const fact = normalize(
    { ...draft, refs: ['a', 'r'], fact: { ref: 'r', stat: 'distinct' }, concept: m },
    receipt,
  )
  assert.equal(fact.concept.namespace, 'qa.users')
  assert.ok(scalarKey(fact))
  assert.notEqual(scalarKey({ ...fact, scope: '1 月' }), scalarKey({ ...fact, scope: '2 月' }))
  assert.equal(scalarKey({ ...fact, concept: { ...m, objectKey: 'tenant' } }), undefined)
  assert.equal(scalarKey({ ...fact, query: { ref: 'a' } }), undefined)
})
test('an edge label cannot disambiguate a measured identity on the cited source', () => {
  const edge = { id: 'f', statement: { object: '档案所属用户', right: 'a', measure: 'm' } }
  const account = {
    id: 'id',
    entity: 'users',
    statement: draft,
    objectModel: { anchor: 'a', name: '用户', role: 'entity', aliases: [], domain: { identity: 'id' } },
  }
  const evidence = new Map([['m', { plan: { right: { ref: 'a', keys: ['id'] } } }]])
  assert.deepEqual(resolveEndpoints([edge, account], evidence), {})
  assert.deepEqual(resolveEndpoints([edge, account]), {})
  assert.deepEqual(
    resolveEndpoints(
      [edge, account, { ...account, entity: 'other', objectModel: { ...account.objectModel, name: '会员' } }],
      evidence,
    ),
    {},
  )
  assert.deepEqual(resolveEndpoints([edge, account, { ...account, entity: 'other' }], evidence), {})
  assert.deepEqual(
    resolveEndpoints(
      [{ ...edge, statement: { ...edge.statement, targetEntityId: 'unknown' } }, account],
      evidence,
    ),
    {},
  )
})
test('a change in row count alone never contradicts a historical observation', () => {
  const prior = {
    owner: source.id,
    id: 'i',
    grants: ['g'],
    statement: { ...draft, predicate: 'identifies', field: 'id' },
    objectModel: { anchor: 'a', mappings: [{ asset: profile.asset, ref: 'a' }] },
  }
  const compare = (r) => corrections([prior], [], new Set(), new Map([[r.id, r]]), { id: 'v2' })
  assert.equal(
    compare({ ...receipt, data: { ...receipt.data, rows: 35, nonNull: 35, distinct: 35 } }).length,
    0,
  )
  assert.equal(compare({ ...receipt, data: { ...receipt.data, distinct: 29 } })[0].before, 'i')
  assert.deepEqual(compare({ ...receipt, grants: ['old'], data: { ...receipt.data, distinct: 1 } }), [])
  assert.deepEqual(
    compare({
      ...receipt,
      plan: { op: 'presence', left: { ref: 'a', keys: ['other'] } },
      data: { ...receipt.data, distinct: 1 },
    }),
    [],
  )
})
test('arithmetic statements describe the calculation, ordering, denominator, and excluded records', () => {
  const render = (kind, keys) =>
    assertion({ fact: { stat: 'violations', ref: 'r' }, nature: 'observed', predicate: 'describes' }, [
      {
        id: 'r',
        asset: '积分',
        plan: { left: { keys } },
        data: { kind, checked: 23, rows: 30, unknown: 7, violations: 1 },
      },
    ]).text
  assert.match(
    render('balance', ['account', 'seq', 'delta', 'balance']),
    /account.*seq.*上次 balance.*delta.*23 组.*1 项.*7 行/,
  )
  assert.match(render('equation', ['total', 'a', 'b']), /total = a \+ b.*23 行/)
})
test('one proofreading request serves multiple paragraphs, retaining only individual approvals', async () => {
  const claims = ['a', 'b'].map((id) => ({
    id,
    entity: 'x',
    statement: { ...draft, text: '用户主档' },
    objectModel: { mappings: [{ asset: 'x' }] },
    revisions: { decision: id },
  }))
  let calls = 0
  const result = await compileBook(
    'db',
    claims,
    () => ({
      order: ['a', 'b'],
      lead: { text: '用户主档', claims: ['a'] },
      paragraphs: [{ section: 'overview', text: '用户主档', claims: ['b'] }],
    }),
    ({ checks }) => {
      calls++
      return { decisions: checks.map((x) => ({ index: x.index, accept: x.index === 1, reason: '逐项核对' })) }
    },
  )
  assert.equal(calls, 1)
  assert.equal(result.rows[0].lead, undefined)
  assert.equal(result.rows[0].paragraphs.length, 1)
})
test('distinct checks do not collapse and repeated observations retain all reasons', () => {
  const g = { ref: 'a', field: 'id', goal: '唯一性', reason: '需要验证' }
  const result = gapIndex(
    [g, { ...g, reason: '缺少回执' }, { ...g, scope: '不同时间' }],
    new Map([['a', profile]]),
  )
  assert.equal(result.length, 2)
  assert.deepEqual(result[0].notes, ['缺少回执'])
})
test('shared scheduling reserves comparison endpoints together and cleans up an aborted waiter', async () => {
  const reserve = createCapacity({ connections: 1, models: 1, scans: 1 })
  const held = Promise.withResolvers(),
    started = Promise.withResolvers(),
    cancel = new AbortController()
  const job = { signal: new AbortController().signal, waitMs: 0 }
  const first = reserve(job, ['db:a', 'db:b'], () => {
    started.resolve()
    return held.promise
  })
  await started.promise
  const second = reserve({ ...job, signal: cancel.signal }, ['db:b', 'db:a'], () => assert.fail())
  assert.equal(await reserve(job, ['db:c'], () => 42), 42)
  cancel.abort()
  await assert.rejects(second, /abort/i)
  held.resolve()
  await first
  assert.equal(await reserve(job, ['db:b', 'db:a'], () => true), true)
})

test('global dependencies include indirect local alignments regardless of order', () => {
  const global = (id, statement) => ({ owner: 'global', id, statement, deps: [] })
  const local = { id: 'a', owner: 'db', statement: {}, objectModel: { anchor: 'p' } }
  const map = lineage(
    [global('summary', { dependsOn: ['match'] }), global('match', { aligns: ['a'] })],
    [local],
  )
  assert.deepEqual(map.summary, ['a'])
})

test('review all valid paragraphs including the tail of a long chapter in bounded batches', async () => {
  const claims = ['a', 'b'].map((id) => ({
    id,
    entity: 'x',
    statement: { ...draft, text: '用户主档' },
    objectModel: { mappings: [{ asset: 'x' }] },
    revisions: { decision: id },
  }))
  const seen = []
  const { rows } = await compileBook(
    'db',
    claims,
    () => ({
      paragraphs: Array.from({ length: 9 }, (_, i) => ({
        section: i === 1 ? 'bad' : 'overview',
        text: '用户主档',
        claims: [i === 8 ? 'b' : 'a'],
      })),
    }),
    ({ checks }) => {
      seen.push(checks.map((x) => x.index))
      return { decisions: checks.map((x) => ({ index: x.index, accept: x.index === 9, reason: '复核' })) }
    },
  )
  assert.deepEqual(seen, [
    [1, 3, 4, 5, 6, 7],
    [8, 9],
  ])
  assert.deepEqual(
    rows[0].paragraphs.map((x) => x.claims),
    [['b']],
  )
})

test('an unresolved or mismatched endpoint overrides a reviewer lookup approval', async () => {
  const { policies } = await import('../src/knowledge/relations.js')
  const rule = { ref: 'measure', ends: [{ ref: 'x' }, { ref: 'y' }] }
  const item = { id: 'approved', measure: 'measure', purposes: ['lookup'], left: 'x', right: 'y' }
  assert.equal(policies(rule, [item]).lookup.state, 'blocked')
  assert.equal(policies(rule, [{ ...item, target: 'resolved', right: 'other' }]).lookup.state, 'blocked')
  assert.equal(policies(rule, [{ ...item, target: 'resolved' }]).lookup.state, 'conditional')
})

test('permission words in business names do not block verification; a reviewed measurement only partially addresses semantics', async () => {
  const { sourceObligations, disposition } = await import('../src/knowledge/obligations.js')
  const evidence = new Map([
    ['x', profile],
    ['receipt', receipt],
  ])
  const items = sourceObligations(
    [
      {
        owner: 'db',
        id: 'v',
        gaps: [
          { ref: 'x', reason: '角色菜单授权表与用户角色的关联未确认' },
          { ref: 'x', kind: 'permission', reason: '未授权枚举' },
        ],
      },
    ],
    evidence,
  )
  assert.deepEqual(
    items.map((x) => x.state),
    ['verify', 'blocked'],
  )
  const id = items[0].id
  const c = {
    id: 'claim',
    owner: 'global',
    interpreted: true,
    deps: ['x', 'receipt'],
    statement: { fact: { ref: 'receipt' }, resolves: [id] },
    review: { resolved: [id] },
  }
  const status = (claim) => disposition(items, [claim], evidence)[0].state
  assert.equal(status(c), 'partial')
  assert.equal(status({ ...c, review: {} }), 'pending')
  assert.equal(status({ ...c, interpreted: false }), 'pending')
  assert.equal(status({ ...c, statement: { resolves: [id], nature: 'declared' } }), 'resolved')
})
