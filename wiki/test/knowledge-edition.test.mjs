import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { compileEdition, projectEdition, readContext, usageRule } from '../src/knowledge/edition.js'
import { chapterBatches, compileBook } from '../src/knowledge/ontology.js'
import { packageFiles, packWiki } from '../src/knowledge/package.js'
import { coverage } from '../src/knowledge/coverage.js'

const profile = (id, keys, pk = []) => ({
  id,
  owner: 'db',
  asset: 'db.' + id,
  sourceType: 'mysql',
  grants: ['grant'],
  data: {
    kind: 'profile',
    primaryKey: pk,
    fields: keys.map((path) => ({ path, declared: 'int', nonNull: 3, distinct: 2 })),
    rows: 3,
  },
})
const base = profile('people', ['id'], ['id'])
const links = profile('assignments', ['person_id', 'group_id'])
const pair = { ref: links.id, keys: ['person_id', 'group_id'] }
const summary = {
  id: 'summary',
  owner: 'db',
  deps: [links.id],
  plan: { op: 'summarize', left: pair },
  data: { kind: 'summary', selected: 3, duplicateGroups: 1, distinct: 2 },
}
const edge = {
  id: 'edge',
  owner: 'db',
  deps: [links.id, base.id],
  plan: {
    op: 'measure',
    left: { ref: links.id, keys: ['person_id'] },
    right: { ref: base.id, keys: ['id'] },
  },
  data: { kind: 'measure', a: 1, b: 2, i: 1, matchedLeft: 3, matchedRight: 1, joinRows: 3 },
}
const es = [base, links, summary, edge]
const row = {
  id: 'relationship',
  target: 'person',
  purposes: ['aggregate'],
  left: links.id,
  right: base.id,
  nature: 'declared',
  usage: 'reviewed',
  predicate: 'references',
  scope: '全部物理记录',
  measure: edge.id,
  model: { mappings: [{ ref: links.id, paths: pair.keys }] },
  refs: es.map((e) => e.id),
  expires: 20,
  section: 'relation',
  text: '分配记录引用主体',
  query: { fields: ['id'] },
}
const page = { id: 'page', title: '分配关系', facts: [row], inferences: [], past: [] }
function render(evidence = es, time = 10, missing = [], pages = [page]) {
  const { fieldStatus } = coverage(evidence, [])
  const edition = compileEdition('db', evidence, [], fieldStatus, {})
  const r = { observations: Object.fromEntries(evidence.map((x) => [x.id, { at: 'start', expires: 20 }])) }
  const catalog = projectEdition(
    edition,
    r,
    new Set(evidence.map((e) => e.id).filter((id) => !missing.includes(id))),
    pages,
    time,
  )
  return { version: 'release', snapshotId: 'snapshot', at: 'time', catalog, pages }
}
test('physical grain checks are generic, distinct and preserve parents with zero assignments', () => {
  const view = render()
  const context = readContext(view, { action: 'query_context', ref: base.id })
  const rule = context.items.find((x) => x.operation === 'distinct')
  assert.equal(rule.examples[0].claim, row.id)
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(
      "ATTACH DATABASE ':memory:' AS db; CREATE TABLE db.people (id INTEGER PRIMARY KEY); INSERT INTO db.people VALUES (1),(2); CREATE TABLE db.assignments (person_id INTEGER, group_id INTEGER); INSERT INTO db.assignments VALUES(1,11),(1,11),(1,12)",
    )
    assert.deepEqual(
      db
        .prepare(rule.example.sql)
        .all()
        .map((x) => Object.values(x)),
      [[1, 11, 2]],
    )
    assert.deepEqual(
      db
        .prepare(rule.examples[0].sql)
        .all()
        .map((x) => Object.values(x)),
      [
        [1, 2],
        [2, 0],
      ],
    )
  } finally {
    db.close()
  }
  for (const v of [
    render(es, 21),
    render(es, 10, ['edge'], []),
    render(es, 10, [], [{ ...page, facts: [{ ...row, target: undefined }] }]),
  ])
    assert.ok(!v.catalog.rules.some((x) => x.examples))
  const filtered = { ...summary, plan: { op: 'summarize', left: { ...pair, filter: { enabled: 'Y' } } } }
  assert.equal(usageRule(filtered, new Map([[links.id, links]])).example, undefined)
})
test('incompatible or missing evidence cannot grant a usage rule or prove identity', () => {
  const byId = new Map(es.map((e) => [e.id, e]))
  const stats = {
    ...edge.data,
    a: 328,
    b: 328,
    i: 328,
    matchedLeft: 8909,
    matchedRight: 6648,
    joinRows: 2081799,
  }
  const rule = usageRule({ ...edge, data: stats }, byId)
  assert.equal(rule.operation, 'fanout')
  assert.match(rule.limits.join(''), /左、右.*不能证明业务同指/)
  for (const data of [
    { ...stats, i: 329 },
    { ...stats, joinRows: 9000 },
    { ...stats, i: 0 },
    { ...stats, truncated: true },
  ])
    assert.equal(usageRule({ ...edge, data }, byId), undefined)
  assert.equal(usageRule({ ...edge, status: 'refused' }, byId), undefined)
  assert.throws(
    () =>
      compileEdition(
        'db',
        es,
        [{ objectModel: { mappings: [{ ref: base.id, paths: ['unknown'] }] } }],
        [],
        {},
      ),
    /映射/,
  )
})
test('domain and array details require active evidence and omit samples and rejected checks', () => {
  const asset = profile('accounts', ['state', 'items', 'api_token'])
  asset.data.fields[2].defaultValue = 'SECRET_ORIGINAL'
  const metric = (kind, field, data) => ({
    id: kind,
    owner: 'db',
    deps: [asset.id],
    plan: { op: kind, left: { ref: asset.id, keys: [field] } },
    data: { kind, field, ...data },
  })
  const domain = metric('domain', 'state', { rows: 3, values: [{ value: ['string', 'Y'], n: 3 }] })
  const array = metric('array', 'items', {
    arrays: 3,
    emptyArrays: 2,
    elements: 1,
    children: [{ _id: { path: 'code', type: 'string' }, n: 1 }],
  })
  const failed = { ...metric('presence', 'api_token', {}), status: 'refused' }
  const evidence = [asset, domain, array, failed]
  const schema = readContext(render(evidence, 10, [], []), { action: 'schema', ref: asset.id })
  const full = (index) =>
    readContext(render(evidence, 10, [], []), {
      action: 'measurement',
      ref: schema.items[index].checks[0].ref,
    })
  const stateNode = (v) => v.catalog.ontology.nodes.find((n) => n.name === 'state')
  assert.deepEqual(stateNode(render(evidence, 10, [], [])).domains, [domain.id])
  assert.equal(full(0).items[0].n, 3)
  assert.equal(full(1).items[0]._id.path, 'code')
  assert.equal(schema.items[2].check, 'profile')
  assert.ok(!JSON.stringify(schema).includes('SECRET_ORIGINAL'))
  for (const v of [
    render(evidence, 20, [], []),
    render(evidence, 10, ['domain'], []),
    render([asset, { ...domain, data: { ...domain.data, truncated: true } }], 10, [], []),
    render([asset, { ...domain, data: { ...domain.data, rows: 2 } }], 10, [], []),
  ]) {
    assert.deepEqual(v.catalog.assets[0].fields[0].checks, [])
    assert.equal(stateNode(v)?.domains, undefined)
  }
})
test('large chapters retain every fact, reuse approved sections and avoid writing technical counts', async () => {
  const claims = Array.from({ length: 78 }, (_, i) => ({
    id: String(i),
    entity: 'item',
    statement: { topic: '会话', nature: 'declared', type: 'event', text: '用户发起会话' },
    objectModel: { mappings: [{ asset: 'db.sessions' }] },
    revisions: { decision: String(i) },
  }))
  let calls = 0
  const compose = ({ items }) => {
    calls++
    assert.ok(items.length <= 24)
    return { lead: { text: '用户发起会话', claims: [items[0].id] } }
  }
  const verify = () => ({ accept: true, reason: '核对主体和范围' })
  const first = await compileBook('db', claims, compose, verify)
  assert.equal(calls, 4)
  assert.equal(first.rows[0].fragments.length, 78)
  const second = await compileBook('db', claims, compose, verify, first.rows, first.book)
  assert.equal(calls, 4)
  assert.deepEqual(second.book.pages, first.book.pages)
  assert.equal(second.rows.filter((x) => x.kind === 'page_rev').length, 0)
  const tech = claims.map((c) => ({
    ...c,
    statement: { ...c.statement, fact: { stat: 'distinct' }, predicate: 'describes' },
  }))
  assert.equal(chapterBatches(tech).flat().length, 0)
  await compileBook('db', tech, compose, verify)
  assert.equal(calls, 4)
  assert.ok(chapterBatches(claims.slice(0, 25)).every((b) => b.length <= 24 && b.length > 1))
})
test('offline tar is self-contained, has valid hashes and excludes grants and execution fields', async () => {
  const view = render()
  const files = packageFiles('kb', 'db', view)
  const manifest = JSON.parse(files.get('manifest.json'))
  const input = Buffer.from(await packWiki(files), 'base64')
  const listing = execFileSync('tar', ['-tzf', '-'], { input, encoding: 'utf8' }).trim().split('\n')
  assert.deepEqual(listing, [...files.keys()])
  for (const [name, hash] of Object.entries(manifest.files)) {
    const data = execFileSync('tar', ['-xOzf', '-', name], { input })
    assert.equal(hash, createHash('sha256').update(data).digest('hex'))
    assert.doesNotMatch(data.toString(), /"query":|"grants":/)
  }
  assert.deepEqual(
    JSON.parse(files.get('knowledge/rules.json')),
    JSON.parse(JSON.stringify(view.catalog.rules)),
  )
  assert.throws(() => packageFiles('kb', 'db', { ...view, history: true }), /授权/)
  assert.throws(
    () => packageFiles('kb', 'db', { ...view, pages: [{ ...page, lead: { claims: ['missing'] } }] }),
    /依赖/,
  )
})

test('conditional inference requires review, constraints and aligned measurements and never enables execution', async () => {
  const { adjudicate } = await import('../src/knowledge/publication.js')
  const { digest } = await import('../src/knowledge/database.js')
  const draft = {
    topic: '分配',
    subject: '分配记录',
    subjectRef: links.id,
    scope: '完整观测范围',
    type: 'mapping',
    nature: 'inferred',
    text: '组合可能表示独立分配',
    predicate: 'describes',
    refs: [links.id, summary.id],
    alternative: '重试也可能重复写入',
    falsifier: '核实分配生效规则',
    time: '观测时点',
    exceptions: '不含空键',
    grain: '组合',
    concept: {
      name: '分配记录',
      role: 'mapping',
      grain: '组合',
      condition: '统计非空不同组合',
      mappings: [{ ref: links.id, paths: pair.keys }],
    },
  }
  const judge = (item, conditional, e = summary) => {
    const review = {
      verdict: 'accept',
      index: 0,
      fingerprint: digest(item),
      reason: '完整范围',
      countercheck: '核查重复项',
      conditional,
      query: true,
    }
    const result = adjudicate(
      'db',
      [item],
      [review],
      [links, { ...e, grants: ['grant'], asset: links.asset }].map((p) => ({
        ...p,
        expires: Date.now() + 120000,
      })),
      [],
      new Set(['grant']),
    )
    assert.equal(result.approved.length, 1, JSON.stringify(result.gaps))
    const [approved] = result.approved
    assert.deepEqual(approved.uses, ['explain'])
    return approved.guidance.mode
  }
  assert.equal(judge(draft, true), 'conditional')
  assert.equal(judge(draft, false), 'explain')
  assert.equal(judge({ ...draft, exceptions: undefined }, true), 'explain')
  assert.equal(judge(draft, true, { ...summary, data: { ...summary.data, truncated: true } }), 'explain')
  assert.equal(
    judge(draft, true, { ...summary, plan: { left: { ...pair, filter: { state: 'Y' } } } }),
    'explain',
  )
})

test('expired receipts downgrade field verification even if the schema remains valid', () => {
  const data = {
    id: 'check',
    owner: 'db',
    deps: [base.id],
    plan: { op: 'presence', left: { ref: base.id, keys: ['id'] } },
    data: { kind: 'presence', field: 'id', rows: 3, nonNull: 3, distinct: 3 },
  }
  const es = [base, data]
  const edition = compileEdition(
    'db',
    es,
    [],
    coverage(es, [], [{ ref: base.id, path: 'id' }]).fieldStatus,
    {},
  )
  const release = { observations: { [base.id]: { expires: 100 }, check: { expires: 20 } } }
  const read = (time) => projectEdition(edition, release, new Set([base.id, data.id]), [], time)
  assert.equal(read(10).assets[0].fields[0].check, 'full')
  assert.equal(read(21).assets[0].fields[0].check, 'profile')
  assert.ok(read(21).issues.some((x) => x.fields?.includes('id')))
})

test('an offline consumer can execute only the projected example and retains zero groups', () => {
  const snapshot = render()
  const files = packageFiles('kb', 'db', snapshot)
  const offline = JSON.parse(files.get('knowledge/rules.json'))
  const rule = offline.find((r) => r.operation === 'distinct')
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`ATTACH DATABASE ':memory:' AS db;
      CREATE TABLE db.people (id INTEGER PRIMARY KEY);
      INSERT INTO db.people VALUES (3),(7),(8);
      CREATE TABLE db.assignments (person_id INTEGER, group_id INTEGER);
      INSERT INTO db.assignments VALUES(3,1),(3,1),(7,1),(7,2),(7,3)`)
    assert.deepEqual(
      db
        .prepare(rule.examples[0].sql)
        .all()
        .map((row) => Object.values(row))
        .sort(),
      [
        [3, 1],
        [7, 3],
        [8, 0],
      ],
    )
    const expired = packageFiles('kb', 'db', render(es, 21))
    assert(!JSON.parse(expired.get('knowledge/rules.json')).some((r) => r.examples?.length))
  } finally {
    db.close()
  }
})

test('paired keys keep direction, scope and independent visibility across graph, agent and export', () => {
  const a = profile('departures', ['sku', 'place'])
  const b = profile('stock', ['site', 'item'])
  a.data.foreignKeys = [{ columns: ['place', 'sku'], refTable: 'stock', refColumns: ['site', 'item'] }]
  const measure = {
    ...edge,
    deps: [a.id, b.id],
    plan: {
      op: 'measure',
      left: { ref: a.id, keys: ['place', 'sku'] },
      right: { ref: b.id, keys: ['site', 'item'] },
    },
  }
  const evidence = [a, b, measure]
  const v = render(evidence, 10, [], [])
  const graph = v.catalog.ontology
  const field = (name) => graph.nodes.find((n) => n.name === name).id
  const c = graph.edges.find((e) => e.kind === 'comparison')
  assert.deepEqual(c.fields, [field('place'), field('sku')])
  assert.deepEqual(c.targetFields, [field('site'), field('item')])
  assert.equal(c.rule, v.catalog.rules.find((r) => r.ref === measure.id).id)
  assert(readContext(v, { action: 'ontology', ref: field('item') }).items.some((e) => e.rule === c.rule))
  assert.deepEqual(
    JSON.parse(packageFiles('demo', 'db', v).get('knowledge/ontology.json')).edges,
    graph.edges,
  )
  const edges = (missing, time = 10) =>
    render(evidence, time, missing, []).catalog.ontology.edges.map((e) => e.kind)
  assert.deepEqual(edges([measure.id]), ['foreignKey'])
  assert.deepEqual(edges([b.id]), [])
  assert.deepEqual(edges([], 20), [])
})

test('a priority verification needs both a live measurement and its reviewed interpretation', () => {
  const claim = {
    id: row.id,
    statement: {
      type: 'mapping',
      nature: 'observed',
      measure: edge.id,
      refs: row.refs,
      important: [{ ref: links.id, path: 'person_id' }],
    },
    objectModel: row.model,
  }
  const { fieldStatus } = coverage(es, [claim])
  const edition = compileEdition('db', es, [], fieldStatus, {})
  const observations = Object.fromEntries(es.map((e) => [e.id, { expires: e === edge ? 20 : 50 }]))
  const at = (time, pages = [page]) =>
    projectEdition(edition, { observations }, new Set(row.refs), pages, time)
  assert.equal(at(10).coverage.verifiedPriority, 1)
  assert.equal(at(10, []).coverage.verifiedPriority, 0)
  assert.equal(at(10, [{ ...page, facts: [{ ...row, expired: true }] }]).coverage.verifiedPriority, 0)
  assert.equal(at(25).coverage.verifiedPriority, 0)
  assert.equal(at(25).coverage.priority, 1)
})
