import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/knowledge/database.js'
import { createKnowledge } from '../src/knowledge/engine.js'
import { readContext } from '../src/knowledge/edition.js'
import { packageFiles } from '../src/knowledge/package.js'
import { auditBook, restrictions } from '../src/knowledge/quality.js'
import { toolArgs } from '../src/knowledge/protocol.js'
import { policies } from '../src/knowledge/relations.js'
import { planStage } from './knowledge-fixture.mjs'

test('reviewed role membership is usable for existence checks, never for as-of attribution or assigning the same event twice', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'role-v6-'))
  const db = await openStore(root, 'points')
  t.after(async () => {
    await db.close()
    await rm(root, { recursive: true })
  })
  const tables = {
    'ledger.movements': [
      { user_id: 1, delta: 9 },
      { user_id: 1, delta: -2 },
      { user_id: 2, delta: 5 },
    ],
    'ledger.roles': [
      { user_id: 1, role_id: 31 },
      { user_id: 1, role_id: 44 },
    ],
  }
  let reviews = 0,
    repairs = 0
  const datasource = {
    get: (id) => ({ id, type: 'mysql', database: 'ledger', host: 'local', scope: {} }),
    scanCatalog: () => ({ groups: [{ tables: Object.keys(tables).map((id) => ({ id })) }] }),
    openKnowledgeObservation: async () => {
      const cut = structuredClone(tables)
      return {
        receipt: { id: randomUUID(), at: new Date().toISOString() },
        metadata: (table) => ({
          rows: cut[table].length,
          columns: Object.keys(cut[table][0]).map((name) => ({
            name,
            dataType: 'int',
            comment: name === 'user_id' ? '当前用户编号' : undefined,
          })),
        }),
        async *scan(table) {
          yield* cut[table]
        },
        async close() {},
      }
    },
  }
  const topics = [{ key: 'credit', title: '积分变动与成员范围', path: ['积分管理', '成员范围'] }]
  const reason = async (task) => {
    const { stage, packet, explore } = task
    if (stage === 'control') {
      if (packet.revisionRequests?.length) repairs++
      if (!packet.unseen.length && packet.known.length === 2) {
        const [a, b] = Object.keys(tables).map((asset) => packet.catalog.find((c) => c.asset === asset).id)
        return {
          summary: '按用户直接连接是否重复',
          unknown: [],
          tasks: [
            {
              refs: [a, b],
              goal: '验证角色展开',
              falsifier: '同用户多条角色',
              plans: [
                { op: 'measure', left: { ref: a, keys: ['user_id'] }, right: { ref: b, keys: ['user_id'] } },
              ],
            },
          ],
        }
      }
    }
    if (stage === 'discover') {
      if (!packet.mission.receipts.length)
        return {
          claims: packet.context.map(({ asset, id }, i) => {
            const name = asset.endsWith('roles') ? '角色成员' : '积分流水'
            return {
              subject: name,
              subjectRef: id,
              topic: name,
              topics:
                i === 0
                  ? [...topics, { key: 'events', title: '流水口径', path: ['积分管理', '变动明细'] }]
                  : topics,
              scope: '快照内',
              text: name + '按当前用户编号记录',
              nature: 'observed',
              predicate: 'describes',
              type: 'entity',
              refs: [id],
              concept: {
                name,
                role: 'entity',
                namespace: 'ledger',
                grain: name + '记录',
                mappings: [{ ref: id, paths: ['user_id'] }],
              },
            }
          }),
          gaps: [],
        }
      const [left, right] = packet.mission.refs
      const [a, b] = [left, right].map((ref) => packet.registry.find((x) => x.ref === ref))
      const measure = packet.mission.receipts[0].id
      const e = await explore({ action: 'read', ref: measure })
      assert.equal(e.data.joinRows, 4)
      const ids = [a.claim, b.claim]
      const shared = {
        topic: '积分',
        topics,
        scope: '快照时的成员',
        refs: [left, right, measure],
        nature: 'observed',
        dependsOn: ids,
        exceptions: '无历史有效期，不能还原发生时的角色',
      }
      return {
        claims: [
          {
            ...shared,
            subject: '积分流水',
            type: 'entity',
            text: '可按当前成员筛选流水，直接连接会重复计入。',
            object: '角色成员',
            predicate: 'references',
            concept: {
              name: a.name,
              role: 'entity',
              grain: a.grain,
              entityId: a.entity,
              namespace: a.namespace,
              mappings: [{ ref: left, paths: ['user_id'] }],
            },
            subjectRef: left,
            sourceClaim: a.claim,
            targetClaim: b.claim,
            targetEntityId: b.entity,
            left,
            right,
            measure,
            definition: left,
            definitionQuote: '当前用户编号',
            time: '当前',
            grain: '一条变动',
            namespace: 'ledger',
          },
          {
            ...shared,
            subject: '成员筛选',
            type: 'process',
            predicate: 'describes',
            text: '按成员是否存在筛选，保留原来的流水粒度。',
            process: {
              input: '积分流水',
              output: '入选流水',
              condition: '存在当前角色',
              exceptions: shared.exceptions,
              steps: [
                { role: '筛选范围', claim: b.claim, action: '确认角色成员', link: 'contains' },
                { role: '计量对象', claim: a.claim, action: '按成员存在性筛选', link: 'unknown' },
              ],
            },
          },
        ],
        gaps: [],
      }
    }
    if (stage === 'review') {
      reviews++
      return {
        reviews: packet.claims.map((c, index) => ({
          index,
          verdict: 'accept',
          reason: '已验证粒度',
          countercheck: '角色可重复',
          topics: true,
          purposes: ['lookup'],
          process: !!c.process,
        })),
      }
    }
    if (stage === 'audit') {
      const risk = packet.items.find((x) => x.process)
      return {
        checked: packet.items.map((x) => x.id),
        issues: risk && !repairs ? [{ id: risk.id, kind: 'omission', reason: '正文补充筛选限制' }] : [],
      }
    }
    if (stage === 'outline')
      return { chapters: [{ focus: '角色如何影响流水', refs: packet.items.map((x) => x.id) }] }
    return planStage(task)
  }
  reason.compose = ({ packet }) => ({
    lead: {
      text: repairs ? '按成员是否存在筛选，保留原来的流水粒度。' : '角色成员与积分流水',
      claims: packet.items.map((x) => x.id),
    },
  })
  reason.verify = () => ({ accept: true, reason: '已核对' })
  const kb = createKnowledge({ db, datasource, reason })
  const { id: owner } = await kb.bind({ name: '账户', type: 'mysql', datasourceId: 1, mode: 'all' })
  const run = await kb.start(owner)
  const view = await kb.view({ owner, includeCatalog: true })
  assert.equal(run.summary.facts, 4, JSON.stringify(run.gaps))
  assert.equal(reviews, 2)
  assert.equal(repairs, 1)
  assert.equal(view.quality.state, 'passed', JSON.stringify((await kb.inspect(view.version)).quality))
  assert.equal(view.pages.length, 2)
  const topic = view.pages.find((p) => p.title === topics[0].title)
  assert.match(topic.lead.text, /保留/)
  assert.equal(topic.facts.length, 4)
  const relation = topic.facts.find((x) => x.target)
  assert(relation)
  const query = (purpose) => readContext(view, { action: 'query_context', ref: relation.id, purpose })
  assert.equal(query('lookup').decision, 'conditional')
  assert.equal(query('lookup').execution, 'blocked')
  for (const key of ['time', 'scope', 'grain', 'sourceClaim', 'targetClaim']) {
    const conflict = readContext(view, {
      action: 'query_context',
      ref: relation.id,
      purpose: 'lookup',
      [key]: 'other',
    })
    assert.equal(conflict.decision, 'blocked', key)
    assert.equal(conflict.generation, 'insufficient')
  }
  assert.equal(view.quality.completeness.businessTotal, null)
  assert.equal(view.quality.completeness.processes, 1)
  for (const purpose of ['aggregate', 'identity', 'attribution'])
    assert.equal(query(purpose).decision, 'blocked')
  const files = packageFiles('points', owner, view)
  const hierarchy = view.catalog.hierarchy
  assert.deepEqual(hierarchy.sections.map((b) => b.title).sort(), ['积分管理', '成员范围', '变动明细'].sort())
  assert.equal(hierarchy.sections.filter((b) => !b.parent).length, 1)
  assert.equal(hierarchy.entries.length, 2)
  assert.notEqual(hierarchy.entries[0].parent, hierarchy.entries[1].parent)
  assert.deepEqual(JSON.parse(files.get('knowledge/hierarchy.json')), hierarchy)
  const browse = (ref) => readContext(view, { action: 'hierarchy', ref })
  const rootModule = browse().items.find((x) => x.kind === 'module')
  assert.equal(rootModule.title, '积分管理')
  assert.equal(browse(rootModule.id).total, 2)
  for (const entry of hierarchy.entries) {
    assert(browse(entry.parent).items.some((x) => x.kind === 'topic' && x.id === entry.page))
    const chapter = browse(entry.page)
    assert.deepEqual(
      chapter.items.map((n) => n.id),
      entry.nodes,
    )
    const ref = chapter.items[0].id
    assert(
      readContext(view, { action: 'ontology', ref }).items.some(
        (x) => x.kind === 'chapter' && x.id === entry.page,
      ),
    )
  }
  assert.throws(() => browse('invisible-module'), /可见/)
  assert.match(files.get('README.md'), /### 积分管理/)
  assert.doesNotMatch(files.get('README.md'), /## 本体对象/)
  const steps = JSON.parse(files.get('knowledge/processes.json'))[0].process.steps
  assert.equal(steps.length, 2)
  const rules = JSON.parse(files.get('knowledge/rules.json'))
  const rule = rules.find((x) => x.ref === relation.measure)
  assert.equal(rule.purposes.lookup.state, 'conditional')
  assert.equal(rule.purposes.attribution.state, 'blocked')
  const [left, right] = rule.ends
  // The consumer has only published names and keys. The test engine supplies rows for result comparison.
  const sql = new DatabaseSync(':memory:')
  try {
    sql.exec(
      "ATTACH DATABASE ':memory:' AS ledger; CREATE TABLE ledger.movements(user_id INTEGER, delta INTEGER);CREATE TABLE ledger.roles(user_id INTEGER,role_id INTEGER)",
    )
    for (const [table, rows] of Object.entries(tables))
      for (const row of rows) sql.prepare('INSERT INTO ' + table + ' VALUES(?,?)').run(...Object.values(row))
    const where = 'l.' + left.keys[0] + '=r.' + right.keys[0]
    const total = 'SELECT SUM(l.delta) n FROM ' + left.asset + ' l '
    assert.equal(
      sql.prepare(total + 'WHERE EXISTS (SELECT 1 FROM ' + right.asset + ' r WHERE ' + where + ')').get().n,
      7,
    )
    assert.equal(sql.prepare(total + 'JOIN ' + right.asset + ' r ON ' + where).get().n, 14)
  } finally {
    sql.close()
  }
})

test('one receipt has no implicit shared grant, purpose denials flow across multiple dependencies', () => {
  const rule = { ref: 'r', ends: [{ ref: 'a' }, { ref: 'b' }] }
  const item = { id: 'x', measure: 'r', left: 'a', right: 'b', target: 'role', purposes: ['lookup'] }
  assert.equal(policies(rule, [item, item]).lookup.state, 'conditional')
  assert.equal(
    policies(rule, [item, { ...item, id: 'y', target: 'other', purposes: [] }]).lookup.state,
    'ambiguous',
  )
  const members = ['x', 'y', 'z'].map((id, i) => ({
    id,
    deps: [],
    statement: i
      ? {
          dependsOn: [i === 1 ? 'x' : 'y'],
          requires: [
            {
              claim: i === 1 ? 'x' : 'y',
              purpose: i === 1 ? 'lookup' : 'aggregate',
              for: i === 1 ? 'aggregate' : 'attribution',
            },
          ],
        }
      : {},
  }))
  const denied = restrictions(members, [{ kind: 'unsafe', id: 'x', purpose: 'lookup' }], {})
  assert.deepEqual(denied, { x: ['lookup'], y: ['aggregate'], z: ['attribution'] })
  assert.equal(toolArgs({ action: 'registry', ref: 'asset' }).ref, 'asset')
  assert.equal(toolArgs({ action: 'obligations', offset: 32 }).offset, 32)
})

test('all inherited obligations receive independent review and material-only limits remain visible', async () => {
  const ledger = Array.from({ length: 79 }, (_, i) => ({ id: 'g' + i, state: 'pending', refs: ['x'] }))
  const unknown = ledger.map((g) => ({
    ref: 'x',
    kind: 'material',
    reason: '无规范',
    reopen: '取得规范',
    obligation: g.id,
  }))
  const seen = []
  const report = await auditBook({
    ledger,
    members: [
      {
        id: 's',
        deps: ['x'],
        statement: { refs: ['x'] },
        objectModel: { mappings: [{ ref: 'x' }], domain: {} },
        revisions: { decision: 'd' },
      },
    ],
    book: { overview: [] },
    contents: [],
    edition: { assets: [{ ref: 'x', fields: [] }], rules: [] },
    summary: { facts: 1 },
    endpoints: {},
    run: { manifest: 'm', coverage: [], understanding: { unknown, done: true } },
    ask: async (stage, p) => {
      seen.push(...p.obligations)
      return { checked: p.items.map((x) => x.id), issues: [] }
    },
  })
  assert.deepEqual(seen, ledger)
  assert.equal(report.state, 'passed')
  assert.equal(report.unknown, 79)
})

import { completeChanges, validateEvolution, topicsFor } from '../src/knowledge/understanding.js'
import { record } from '../src/knowledge/database.js'

test('object splits and merges are explicit, reviewed and atomic even with dependent claims', () => {
  const old = ['a', 'b'].map((id) => ({ id, entity: id, owner: 's', statement: {} }))
  const prior = new Map(old.map((c) => [c.id, c]))
  const split = {
    kind: 'split',
    group: 'p',
    size: 2,
    before: ['a'],
    effective: '本期',
    reason: '历史和当前范围不同',
  }
  const merge = { ...split, kind: 'merge', size: 1, before: ['a', 'b'], group: 'm' }
  const draft = (id, evolution) => ({ id, entity: id, statement: { concept: {}, evolution } })
  const a = draft('x', split),
    b = draft('y', split),
    c = draft('z', merge)
  for (const row of [a, c]) {
    validateEvolution(row.statement, { evolution: true }, prior, 's')
    assert.throws(() => validateEvolution(row.statement, {}, prior, 's'))
    assert.throws(() => validateEvolution(row.statement, { evolution: true }, prior, 'other'))
  }
  const linked = { id: 'd', statement: { dependsOn: ['x'] } }
  assert.deepEqual(completeChanges([a, linked], old), new Set(['x', 'd']))
  assert.equal(completeChanges([a, b, linked], old).size, 0)
  assert.equal(completeChanges([c], old).size, 0)
  assert.equal(completeChanges([a, b, c, linked], old).size, 4)
  const s = {
    topics: [
      { key: 'account', title: '账户' },
      { key: 'pay', title: '支付' },
    ],
  }
  assert.equal(new Set(topicsFor(s, 'a').map((t) => t.id)).size, 2)
  assert.notEqual(topicsFor(s, 'a')[0].id, topicsFor(s, 'b')[0].id)
  assert.throws(() => topicsFor({ topics: [s.topics[0], s.topics[0]] }, 'a'))
})
test('two concurrent submissions cannot materialize different revisions under one request', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'requests-v6-'))
  const db = await openStore(root, 'fresh')
  t.after(async () => {
    await db.close()
    await rm(root, { recursive: true })
  })
  const add = (scope) =>
    db.commit([record('claim', 's', { proposalScope: scope, statement: { proposalId: 'same' } })])
  const results = await Promise.allSettled([add('a'), add('a')])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  await add('b')
})

test('long chapters and overview are fully reviewed in bounded pages', async () => {
  const paragraphs = Array.from({ length: 97 }, (_, i) => ({ text: String(i), claims: ['a'] }))
  const seen = [],
    overview = new Set()
  const report = await auditBook({
    members: [
      {
        id: 'a',
        deps: [],
        statement: { refs: [] },
        objectModel: { mappings: [], domain: {} },
        revisions: { decision: 'd' },
      },
    ],
    book: { overview: [{ paragraphs }] },
    contents: [{ paragraphs }],
    edition: { assets: [], rules: [] },
    summary: { facts: 1 },
    endpoints: {},
    run: { manifest: 'm', coverage: [], understanding: { unknown: [], done: true } },
    ask: async (stage, p) => {
      if (p.paragraphs) {
        assert.ok(p.paragraphs.length <= 32)
        seen.push(...p.paragraphs)
      } else {
        assert.ok(p.overview.length <= 13)
        for (const item of p.overview) overview.add(item.text)
      }
      return { checked: p.items.map((x) => x.id), issues: [] }
    },
  })
  assert.deepEqual(seen, paragraphs)
  assert.equal(overview.size, 97)
  assert.equal(report.state, 'passed')
})

test('topic membership disappears when the supporting global decision expires', async () => {
  const { projectBook } = await import('../src/knowledge/ontology.js')
  const member = { id: 's', entity: 'source', revisions: { decision: 'd' }, statement: { text: '内容' } }
  const group = {
    fragments: [{ claim: 's', decision: 'd', text: '内容', curatedBy: ['g'] }],
    title: '跨源主题',
    object: 't',
  }
  assert.equal(projectBook([member, { id: 'g' }], [group]).length, 1)
  assert.equal(projectBook([member, { id: 'g', expired: true }], [group]).length, 0)
  assert.equal(projectBook([member], [group]).length, 0)
  assert.throws(() => topicsFor({ topics: [{ title: '跨源主题', key: 'key', members: ['s'] }] }, 'global'))
})

test('recovering a multi-measure dispatch retains the first mission and retries only the interrupted check', async () => {
  const { direct, planningContract } = await import('../src/knowledge/controller.js')
  const requests = [],
    evidence = new Map([['p', { id: 'p' }]])
  let stored,
    planned = 0
  const result = {
    summary: 'check',
    unknown: [],
    tasks: ['a', 'b'].map((key, i) => ({
      goal: key,
      priority: i,
      alternatives: ['other'],
      refs: ['p'],
      falsifier: 'duplicate',
      plans: [{ op: 'presence', left: { ref: 'p', keys: [key] } }],
    })),
  }
  const inputs = {
    run: { manifest: 'cut', gaps: [] },
    known: [],
    discovery: [{ id: 'p' }],
    evidence,
    ask: async () => {
      planned++
      return result
    },
    save: async () => {
      stored = structuredClone(inputs.run)
    },
    executeRequest: async ({ plan }) => {
      requests.push(plan.left.keys[0])
      if (requests.length === 2) throw Error('interrupted')
      return { id: plan.left.keys[0] }
    },
  }
  await assert.rejects(direct(inputs), /interrupted/)
  inputs.run = stored
  const queue = await direct(inputs)
  assert.equal(planned, 1)
  assert.deepEqual(
    queue.map((t) => t.receipts[0].id),
    ['b', 'a'],
  )
  assert.deepEqual(requests, ['b', 'a', 'a'])
  assert.equal(inputs.run.understanding.dispatch, undefined)
  const task = { ...result.tasks[0], prerequisites: ['draft'] }
  assert.throws(() => planningContract(new Set(['p']), evidence).parse({ ...result, tasks: [task] }))
})

test('model slots rotate across libraries with an independent review priority', async () => {
  const { createCapacity } = await import('../src/knowledge/capacity.js')
  const schedule = createCapacity({ models: 1 })
  const hold = Promise.withResolvers(),
    order = []
  const issue = (library, review = false) =>
    schedule(
      { signal: new AbortController().signal, waitMs: 0 },
      review ? ['model', 'review'] : ['model'],
      () => {
        order.push(library)
        if (order.length === 1) return hold.promise
      },
      library,
    )
  const active = [issue('a'), issue('a'), issue('b'), issue('b'), issue('c'), issue('a', true)]
  hold.resolve()
  await Promise.all(active)
  assert.deepEqual(order, ['a', 'a', 'b', 'c', 'a', 'b'])
})
