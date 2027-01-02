import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openStore } from '../src/knowledge/database.js'
import { arrayCheck } from '../src/knowledge/array-check.js'
import { usageRule } from '../src/knowledge/edition.js'
import { createKnowledge, usableCore } from '../src/knowledge/engine.js'
import { describeObject, resolveEndpoints } from '../src/knowledge/ontology.js'
import { inventory, cutGroups, applyInventory } from '../src/knowledge/cut-reader.js'
import { compare } from '../src/knowledge/evidence.js'
import { validatePlan, validGrain, validReceipt } from '../src/knowledge/protocol.js'
import { closure, restrictions } from '../src/knowledge/quality.js'
import { packageFiles } from '../src/knowledge/package.js'
const signal = new AbortController().signal
const profile = {
  owner: 'source',
  id: 'p',
  asset: 'trial.a',
  data: { kind: 'profile', fields: [{ path: 'id' }], primaryKey: ['id'] },
}
test('new descriptions cannot silently coalesce, independent axes remain distinct', () => {
  const object = (identity, condition, namespace = 'db') =>
    describeObject(
      'source',
      {
        subject: '公司',
        concept: {
          identity,
          condition,
          namespace,
          name: '公司',
          role: 'entity',
          mappings: [{ ref: 'p', paths: ['id'] }],
        },
      },
      [profile],
      profile,
    )
  assert.notEqual(object('id；code 唯一').entity, object('id；code 唯一业务键').entity)
  assert.notEqual(object('id').entity, object('id', '限定范围').entity)
  assert.notEqual(object('id').entity, object('id', undefined, 'other').entity)
})
test('physical labels cannot resolve even one reviewed row identity and cannot override explicit ids', () => {
  const evidence = new Map([
    ['p', profile],
    ['r', { plan: { right: { ref: 'p', keys: ['id'] } } }],
  ])
  const base = {
    id: 'row',
    entity: 'entity',
    objectModel: { anchor: 'p', name: 'row', role: 'entity', aliases: [], domain: { keys: ['id'] } },
    statement: { predicate: 'identifies' },
  }
  const edge = { id: 'edge', statement: { object: 'trial.a', right: 'p', measure: 'r' } }
  const resolve = (...targets) => resolveEndpoints([edge, ...targets], evidence).edge
  assert(!resolve(base))
  edge.entity = 'entity'
  Object.assign(edge.statement, {
    sourceClaim: 'row',
    targetClaim: 'row',
    targetEntityId: 'entity',
    left: 'p',
    dependsOn: ['row'],
  })
  assert.equal(resolve(base).claim, 'row')
  edge.statement.targetEntityId = 'other'
  assert(!resolve(base))
})
test('array measurement keeps document and item denominators, never multiplies amounts', async () => {
  const rows = [{ id: 1, x: [{ v: 'a' }, { v: 'a', rare: null }] }, { id: 2, x: [] }, { id: 1 }]
  const counter = inventory()
  for (const r of rows) counter.add(r)
  const data = applyInventory({ rows: 3, fields: [], sampled: 0 }, counter.finish())
  assert.equal(data.fields.find((f) => f.path === 'x.rare').missing, 1)
  const endpoint = { ref: 'p', keys: ['id', 'x.v'], expand: 'x' }
  assert(validGrain({ data }, endpoint))
  assert(!validGrain({ data }, { ...endpoint, expand: 'z' }))
  assert.throws(() =>
    validatePlan({ op: 'summarize', left: { ...endpoint, amount: { field: 'parentCost', scale: 2 } } }),
  )
  const job = { budget: { scanRows: 10, scanBytes: 1000 }, scanned: 0, bytes: 0 }
  const read = () => rows
  const left = await cutGroups({ endpoint, read, e: profile }, job)
  const right = await cutGroups(
    { endpoint, read: () => [{ id: 1, x: Array(3).fill({ v: 'a' }) }], e: profile },
    job,
  )
  const m = compare(left, right)
  assert.deepEqual([m.i, m.joinRows, m.left.selected, m.left.documents], [1, 6, 2, 3])
})
test('first usable local knowledge requires interpreted observations or semantic claims', () => {
  const c = { owner: 'b', statement: { fact: 'm', grain: 'order' }, objectModel: { mappings: [{}] } }
  assert(!usableCore(c, 'b'))
  assert(usableCore({ ...c, interpreted: true }, 'b'))
  assert(!usableCore({ ...c, interpreted: true, statement: { ...c.statement, nature: 'inferred' } }, 'b'))
})
test('parent check uses exact units, isolates incomplete documents and enforces scope', async () => {
  const job = { budget: { scanRows: 100, scanBytes: 5000 }, scanned: 0, bytes: 0 }
  const rows = [
    { total: '0.3', x: [{ n: '0.1' }, { n: '0.2' }] },
    { total: '10', x: [{ n: 2 }] },
    { total: 0, x: [] },
    { total: 0, x: [{}] },
    { total: 0.5, x: [{ n: '0.5' }] },
    { x: [{ n: 1 }] },
    { total: 0 },
    { total: '9007199254740993', x: [{ n: '9007199254740992' }, { n: 1 }] },
  ]
  const counter = inventory()
  for (const r of rows) counter.add(r)
  const e = {
    ...profile,
    data: {
      ...applyInventory({ rows: rows.length, fields: [], sampled: 0 }, counter.finish()),
      kind: 'profile',
    },
  }
  const endpoint = { ref: 'p', keys: ['total', 'x.n'], expand: 'x', reducer: 'sum' }
  const plan = { op: 'arrayCheck', left: endpoint }
  validatePlan(plan)
  assert.throws(() => validatePlan({ ...plan, left: { ...endpoint, filter: { total: 1 } } }))
  assert.throws(() => validatePlan({ ...plan, left: { ...endpoint, keys: ['total', 'z.n'] } }))
  const data = await arrayCheck({ endpoint, read: () => rows, e }, job)
  assert.deepEqual([data.checked, data.violations, data.unknown, data.emptyArrays], [3, 1, 5, 1])
  const profiles = new Map([['p', e]])
  assert(validReceipt({ plan, data }, profiles))
  assert(!validReceipt({ plan, data: { ...data, checked: 8 } }, profiles))
  assert.equal(usageRule({ plan, data }, profiles).stats.unknown, 5)
  const run = (reducer, total, n) =>
    arrayCheck(
      { endpoint: { ...endpoint, reducer }, read: () => [{ total, x: n.map((n) => ({ n })) }], e },
      job,
    )
  assert.equal((await run('maxTime', new Date(0), [new Date(-1), '1970-01-01T00:00:00Z'])).checked, 1)
  assert.equal((await run('minTime', new Date(0), ['2026-02-31T00:00:00Z'])).unknown, 1)
  assert.equal((await run('allEqual', '1', ['1', 1])).violations, 1)
  await assert.rejects(
    arrayCheck({ endpoint: { ...endpoint, keys: ['token', 'x.n'] }, read: () => rows, e }, job),
    /restricted/,
  )
  job.budget.scanRows = 0
  await assert.rejects(run('sum', 1, [1]), /budget/)
})
test('three-hop restrictions and cycles cannot escape to a dependent', () => {
  const claim = (id, ...dependsOn) => ({ id, deps: [], statement: { dependsOn } })
  const members = [claim('a'), claim('b', 'a'), claim('c', 'b'), claim('d', 'c'), claim('other')]
  assert.deepEqual([...closure(members, (c) => c.id !== 'a')], ['other'])
  assert.deepEqual(Object.keys(restrictions(members, [{ id: 'a', kind: 'unsafe', purpose: 'lookup' }], {})), [
    'a',
    'b',
    'c',
    'd',
  ])
  assert.equal(closure([claim('a', 'b'), claim('b', 'a')], () => true).size, 0)
})
test('controlled collection and compilation use independent reads, run reviews, and do not auto-pair', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'host-trial-')),
    db = await openStore(dir, 'demo')
  t.after(async () => {
    await db.close()
    await rm(dir, { recursive: true })
  })
  const calls = [],
    closed = [],
    cuts = []
  const datasource = {
    get: (id) => ({ id, type: id === 1 ? 'mysql' : 'mongodb', database: 'trial', scope: {} }),
    scanCatalog: (id) => ({ groups: [{ tables: [{ id: 'trial.t' + id }] }] }),
    knowledgeRead() {
      throw Error('live source was read')
    },
    async openKnowledgeObservation(id, args) {
      const receipt = { id: 'cut-' + cuts.length, at: new Date().toISOString() }
      cuts.push(receipt)
      return {
        receipt,
        metadata: () => ({ columns: [{ name: 'id', dataType: 'int' }], rows: 2, primaryKey: ['id'] }),
        async *scan() {
          yield { id: 1, ...(id === 2 ? { parts: [{ n: 1 }] } : {}) }
          yield { id: 2, ...(id === 2 ? { parts: [{ n: 2 }] } : {}) }
        },
        close: async () => closed.push(receipt.id),
      }
    },
  }
  const reason = async ({ stage, packet, explore, global }) => {
    calls.push(stage)
    if (stage === 'inventory')
      return { capture: packet.assets.map((asset) => ({ asset, sample: 1, window: 'prefix' })) }
    if (stage === 'control') {
      const refs = (packet.unseen ?? []).map((x) => x.id)
      const plans =
        global && refs.length
          ? [{ op: 'measure', left: { ref: refs[0], keys: ['id'] }, right: { ref: refs[1], keys: ['id'] } }]
          : packet.unseen?.[0]?.asset === 'trial.t2'
            ? [
                {
                  op: 'arrayCheck',
                  left: { ref: refs[0], expand: 'parts', keys: ['id', 'parts.n'], reducer: 'sum' },
                },
              ]
            : []
      return {
        summary: '未经确认的解释',
        tasks: refs.length ? [{ refs, goal: '查记录粒度', falsifier: '发现重复', plans }] : [],
        unknown: [],
      }
    }
    if (stage === 'discover') {
      const ref = packet.context[0].id
      if (global || packet.mission.receipts.length)
        assert.equal(packet.mission.receipts[0]?.status, 'measured', JSON.stringify(packet.mission.receipts))
      assert((await explore({ action: 'read', ref })).data.fields.length)
      return {
        claims: [
          {
            topic: '记录',
            subject: '实体',
            nature: 'observed',
            type: 'entity',
            scope: '本次观测',
            predicate: 'describes',
            text: '这里记录实体信息',
            refs: global ? packet.context.map((x) => x.id) : [ref],
            grain: '一行',
          },
        ],
        gaps: [],
      }
    }
    if (stage === 'review') {
      assert(!JSON.stringify(packet).includes('未经确认的解释'))
      return {
        reviews: packet.claims.map((c, index) => ({
          index,
          verdict: 'accept',
          reason: '确认',
          countercheck: '已检查',
        })),
      }
    }
    if (stage === 'audit') return { checked: packet.items.map((x) => x.id), issues: [] }
    throw Error(stage)
  }
  const kb = createKnowledge({ db, datasource, reason })
  const bindings = await Promise.all(
    [1, 2].map((datasourceId) =>
      kb.bind({
        datasourceId,
        type: datasource.get(datasourceId).type,
        name: 's' + datasourceId,
        mode: 'all',
        compare: true,
      }),
    ),
  )
  const runs = await Promise.all(bindings.map((b) => kb.start(b.id, { signal })))
  const sourceReceipts = await db.many('evidence', (await db.get('release', runs[1].release)).evidence)
  assert.equal(sourceReceipts.find((r) => r.data.kind === 'arrayCheck')?.data.checked, 2)
  assert.equal(cuts.length, 3)
  assert.equal(closed.length, 3)
  assert.equal((await kb.view({owner:bindings[1].id})).version, runs[1].release)
  const run = await kb.start('global', { signal })
  assert.equal(cuts.length, 5)
  assert.equal(closed.length, 5)
  assert.equal(run.summary.crossMeasurements, 1)
  assert.equal(run.summary.controllerRounds, 2)
  assert(calls.includes('audit'))
  const view = await kb.view({ includeCatalog: true })
  assert.equal(view.version, run.release)
  assert(view.quality)
  const files = packageFiles('demo', 'global', view)
  assert.equal(JSON.parse(files.get('manifest.json')).quality.state, view.quality.state)
  assert(!JSON.stringify([...files]).includes('未经确认的解释'))
  await assert.rejects(kb.view({ inferences: true, expectedSnapshot: view.snapshotId }))
  if (view.quality.state === 'passed') {
    assert.equal((await kb.verifiedView({ expectedVersion: view.version })).version, view.version)
  } else await assert.rejects(kb.verifiedView({ expectedVersion: view.version }), /达标版本/)
  assert.equal((await kb.view()).version, view.version)
  assert.equal(cuts.length, 5)
})

test('a partially published checkpoint reuses valid evidence, resumes review and retains its first claim', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'resume-host-')),
    db = await openStore(dir, 'demo')
  t.after(async () => {
    await db.close()
    await rm(dir, { recursive: true })
  })
  const closes = [],
    limits = [],
    requests = []
  const datasource = {
    get: () => ({ id: 1, type: 'mysql', database: 'trial', scope: {} }),
    scanCatalog: () => ({ groups: [{ tables: [{ id: 'trial.asset' }] }] }),
    async openKnowledgeObservation(id, args) {
      requests.push(args.previous?.id)
      limits.push(args.limit)
      return {
        receipt: args.previous ?? { id: 'fixed', at: new Date().toISOString() },
        metadata: () => ({ columns: [{ name: 'id', dataType: 'int' }], rows: 1, primaryKey: ['id'] }),
        async *scan() {
          yield { id: 1 }
        },
        close: async (pause) => closes.push(pause),
      }
    },
  }
  let inspected = 0
  const reason = async ({ stage, packet }) => {
    if (stage === 'inventory') return { capture: [{ asset: 'trial.asset', sample: 1, window: 'prefix' }] }
    if (stage === 'control') {
      const refs = packet.unseen.map((x) => x.id)
      return {
        summary: '已查资产',
        tasks: refs.length ? [{ refs, goal: '记录粒度', falsifier: '主键可空', plans: [] }] : [],
        unknown: [],
      }
    }
    if (stage === 'discover') {
      inspected++
      return {
        claims: [
          {
            topic: '资产',
            subject: '资产',
            nature: 'observed',
            type: 'entity',
            scope: '本次观测',
            predicate: 'describes',
            text: '资产以一行表示一条记录',
            concept: { name: '资产', role: 'entity', grain: '一行', mappings: [{ ref: packet.context[0].id, paths: [] }] },
            refs: [packet.context[0].id],
            grain: '一行',
          },
        ],
        gaps: [],
      }
    }
    if (stage === 'review')
      return {
        reviews: packet.claims.map((c, index) => ({
          index,
          verdict: 'accept',
          reason: '确认',
          countercheck: '已检查',
        })),
      }
    if (stage === 'audit') return { checked: packet.items.map((x) => x.id), issues: [] }
    throw Error(stage)
  }
  const kb = createKnowledge({ db, datasource, reason })
  const { id } = await kb.bind({ datasourceId: 1, type: 'mysql', name: 's', mode: 'all' })
  const first = await kb.start(id, { signal, budget: { calls: 4 } })
  assert.equal(first.incomplete, true)
  assert(first.release)
  const before = await kb.view({ owner: id })
  assert.equal(before.quality.state, 'pending')
  assert.equal(before.pages.length, 1)
  const last = await kb.start(id, { signal, resume: first.id, budget: { scanBytes: 1024 } })
  assert.deepEqual(limits, [undefined])
  assert(last.release)
  assert.equal(inspected, 1)
  assert.deepEqual(closes, [undefined])
  assert.deepEqual(requests, [undefined])
  const current = await kb.view({ owner: id })
  assert.equal(current.pages[0].facts[0].id, before.pages[0].facts[0].id)
  assert.equal(current.quality.state, 'passed')
  const ready = await kb.verifiedView({ owner: id, expectedVersion: last.release, includeCatalog: true })
  assert.equal(ready.version, last.release)
  await kb.revoke(id)
  await assert.rejects(kb.verifiedView({ owner: id, expectedVersion: last.release }))
})

test('a plan with reordered keys reuses the receipt and cannot restart exploration', async () => {
  const { direct } = await import('../src/knowledge/controller.js')
  const run = { manifest: 'fixed', gaps: [] }
  const evidence = new Map([['p', profile]])
  let turn = 0,
    requests = 0
  const input = {
    run,
    evidence,
    known: [],
    discovery: [profile],
    save: async () => {},
    executeRequest: async () => {
      requests++
      const r = { id: 'receipt', deps: ['p'] }
      evidence.set(r.id, r)
      return r
    },
    ask: async () => ({
      summary: '待核对',
      unknown: [],
      tasks: [
        {
          refs: ['p'],
          goal: '检查' + ++turn,
          falsifier: '出现空值',
          plans: [
            turn === 1
              ? { op: 'presence', left: { ref: 'p', keys: ['id'] } }
              : { left: { keys: ['id'], ref: 'p' }, op: 'presence' },
          ],
        },
      ],
    }),
  }
  await direct(input)
  run.understanding.queue = []
  await direct(input)
  assert.equal(requests, 1)
  assert.equal(run.understanding.done, true)
  assert.equal(run.understanding.stalled, true)
})

test('the controller retains nominated paths and independent gaps before any claim is written', async () => {
  const { direct, planningContract } = await import('../src/knowledge/controller.js')
  const { coverage } = await import('../src/knowledge/coverage.js')
  const evidence = new Map([['p', profile]])
  const run = { manifest: 'cut', gaps: [] }
  const plan = {
    summary: 'open',
    priority: [{ ref: 'p', path: 'id', reason: 'grain' }],
    unknown: [{ ref: 'p', kind: 'material', reason: 'missing definition', reopen: 'doc' }],
    tasks: [{ refs: ['p'], goal: 'find owner', falsifier: 'counterexample', plans: [] }],
  }
  const input = {
    run,
    evidence,
    known: [],
    discovery: [profile],
    ask: async () => plan,
    save: async () => {},
  }
  await direct(input)
  plan.tasks[0].goal = 'verify new issue'
  plan.priority = []
  plan.unknown = []
  await direct(input)
  assert.equal(run.understanding.unknown.length, 1)
  const f = coverage([profile], [], run.understanding.priority).fieldStatus[0].fields[0]
  assert(f.priority && !f.verified)
  assert.throws(() =>
    planningContract(new Set(['p']), evidence).parse({
      ...plan,
      priority: [{ ref: 'p', path: 'invalid', reason: 'grain' }],
    }),
  )
})
test('auditors see every path, including unsafe fields beyond the first slice', async () => {
  const { auditBook } = await import('../src/knowledge/quality.js')
  const fields = Array.from({ length: 71 }, (_, i) => ({ path: 'x' + i }))
  const seen = []
  const report = await auditBook({
    members: [
      {
        id: 'c',
        deps: ['p'],
        objectModel: { mappings: [{ ref: 'p' }], domain: {} },
        statement: { refs: ['p'] },
        revisions: { decision: 'd' },
      },
    ],
    book: { overview: [] },
    contents: [],
    edition: { assets: [{ ref: 'p', fields }], rules: [] },
    run: { manifest: 'cut', coverage: [], understanding: { done: true, unknown: [] } },
    summary: { facts: 1 },
    endpoints: {},
    ask: async (stage, { items }) => {
      seen.push(...items.flatMap((x) => x.paths ?? []))
      return {
        checked: items.map((x) => x.id),
        issues: items
          .filter((x) => x.paths?.includes('x70'))
          .map((x) => ({ id: x.id, kind: 'unsafe', reason: 'risk' })),
      }
    },
  })
  assert.deepEqual(
    seen,
    fields.map((x) => x.path),
  )
  assert.equal(report.issues[0].id, 'p')
  assert.deepEqual(report.denied.c, ['*'])
})
test('the outline is limited to reviewed facts, exposes neither technical counters nor speculative labels', async () => {
  const { planOverview } = await import('../src/knowledge/controller.js')
  const fact = (id, extra = {}) => ({
    id,
    entity: 'item',
    objectModel: { domain: { grain: 'item' }, mappings: [{ source: 'a' }] },
    statement: { text: id, nature: 'declared', ...extra },
  })
  const rows = [
    fact('a'),
    fact('b'),
    fact('draft', { nature: 'inferred' }),
    fact('counter', { fact: { stat: 'distinct' } }),
  ]
  const chapters = await planOverview(rows, async (stage, { items, contract }) => {
    assert.equal(stage, 'outline')
    assert.deepEqual(
      items.map((x) => x.id),
      ['a', 'b'],
    )
    assert.throws(() => contract.parse({ chapters: [{ focus: '错误引用', refs: ['a', 'draft'] }] }))
    return { chapters: [{ focus: '过程', refs: ['a', 'b'] }] }
  })
  assert.equal(chapters[0].focus, '过程')
})

test('control preserves valid checks, rejects unauthorized domains and accepts only addressed measurement repairs', async () => {
  const { installAgents } = await import('../src/knowledge/agent.js')
  const { planningContract, direct } = await import('../src/knowledge/controller.js')
  const evidence = new Map([['p', { id: 'p', owner: 's', data: { fields: [{ path: 'id' }] } }]])
  const sources = [{ id: 's', domain: false }]
  const contract = planningContract(new Set(['p']), evidence, [], new Set(), sources)
  const plan = (op, keys = ['id']) => ({ op, left: { ref: 'p', keys } })
  const proposal = {
    summary: '检查',
    priority: [{ ref: 'p', path: 'id', reason: '身份' }],
    unknown: [],
    tasks: [
      {
        refs: ['p'],
        goal: '范围',
        falsifier: '反例',
        plans: [
          plan('presence'),
          plan('domain'),
          plan('measure'),
          plan('presence', ['id', 'value']),
          { ...plan('equation'), right: { ref: 'p', keys: ['id'] } },
        ],
      },
    ],
  }
  const tools = {}
  let staged
  const ctx = {
    tools: { register: (t) => (tools[t.name] = t) },
    get: (k) =>
      ({
        agents: { get: () => ({ whenIdle: async () => {} }) },
        agentDefaultModel: { currentSelection: () => ({ model: 'stub', provider: 'test' }) },
        agentPresets: { resolve: (id) => ({ id }) },
        subagents: {
          async startActivation({ childId, prompt }) {
            assert.match(prompt[0].text, /domain=false/)
            const exec = { agent: { id: childId } }
            const submit = async (v) =>
              JSON.parse(await tools.knowledge_submit.execute({ json: JSON.stringify(v) }, exec))
            if (!staged) {
              const bad = await tools.knowledge_explore.execute({ action: 'request', plan: '{}' }, exec)
              assert.match(bad, /主控阶段/)
              const r = await submit(proposal)
              assert.equal(r.stagedPlan, true)
              assert.equal(r.errors.length, 4)
              assert.match(r.errors[0].reason, /未授权/)
              assert.match(r.errors[1].reason, /right/)
              assert.equal(staged.result.tasks[0].plans[1], null)
              assert.ok(
                (await submit({ fixes: [{ path: 'tasks[0].plans[0]', plan: plan('domain') }] })).error,
              )
            } else {
              assert.match(prompt[0].text, /fixes/)
              assert.equal(
                (await submit({ fixes: [{ path: 'tasks[0].plans[2]', plan: plan('summarize') }] })).accepted,
                true,
              )
            }
            return { childId, dispose: async () => {} }
          },
        },
      })[k],
  }
  const execute = installAgents(ctx)
  const task = {
    session: 'a',
    stage: 'control',
    contract,
    packet: {},
    signal: new AbortController().signal,
    saveBatch: async (b) => {
      staged = structuredClone(b)
    },
  }
  const first = await execute(task)
  assert.deepEqual(first.tasks[0].plans, [plan('presence')])
  assert.equal(first.planErrors.length, 4)
  assert.equal(first.priority.length, 1)
  const answer = await execute({ ...task, pendingBatch: staged })
  assert.equal(answer.planErrors.length, 3)
  const ops = []
  const run = { manifest: 'frozen', gaps: [] }
  const missions = await direct({
    run,
    evidence,
    discovery: [{ id: 'p' }],
    known: [],
    ask: async () => answer,
    save: async () => {},
    sources,
    executeRequest: async ({ plan }) => {
      ops.push(plan.op)
      return { id: plan.op }
    },
  })
  assert.deepEqual(ops, ['presence', 'summarize'])
  assert.equal(missions[0].rejectedPlans.length, 3)
  assert.equal(run.understanding.rejectedPlans.length, 3)
  assert.throws(() => contract.inspect({ ...proposal, tasks: [{ ...proposal.tasks[0], refs: ['other'] }] }))
})
