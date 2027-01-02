import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, validAnalysis } from '../src/knowledge/analysis.js'
import { validatePlan, validReceipt } from '../src/knowledge/protocol.js'
import { assessSource, dispositions, auditSource, sourceModel } from '../src/knowledge/source-model.js'
import { direct, planKey } from '../src/knowledge/controller.js'

const expression = { op: 'eq', left: 'total', right: { op: 'add', args: ['prev', 'delta'] } }
const verify = (condition) => ({ op: 'verify', condition })
const windowPlan = [
  { op: 'partition', by: ['id'], orderBy: ['seq'] },
  { op: 'derive', as: 'prev', expression: { op: 'lag', field: 'total' } },
  verify(expression),
]
const template = (steps, extra = {}) => ({
  op: 'analyze',
  source: 'p',
  steps,
  hypothesis: '测试仓储批次与库存变更',
  ...extra,
})
const run = async (rows, steps, extra = {}, types = {}, limit = 100000) => {
  const plan = validatePlan(template(steps, extra))
  const fields = plan.left.keys.map((path) => ({ path, declared: types[path] }))
  const data = await analyze(
    plan,
    { e: { asset: 'inventory', data: { fields } }, read: () => rows },
    { budget: { scanRows: limit, scanBytes: 50000000 }, scanned: 0, bytes: 0 },
  )
  assert(validAnalysis(data))
  assert(validReceipt({ plan, data }))
  assert(!validReceipt({ plan, data: { ...data, matched: data.matched + 1 } }))
  return data
}
test('ordered decimal ledger with separate unknown and private exceptions', async () => {
  const rows = [
    { id: 1, seq: 3, delta: '0.03', total: '999999999999999999.05', category: 'removed' },
    { id: 1, seq: 1, delta: '0.01', total: '999999999999999999.01', category: 'private' },
    { id: 1, seq: 2, delta: '0.02', total: '999999999999999999.03', category: 'private' },
  ]
  const types = { delta: 'decimal(25,2)', total: 'decimal(25,2)' }
  const d = await run(rows, windowPlan, { output: { breakdown: ['category'] } }, types)
  assert.deepEqual([d.matched, d.violations, d.unknown], [1, 1, 1])
  assert(!/private|removed|9999999/.test(JSON.stringify(d)))
  await assert.rejects(run([...rows, rows[0]], windowPlan, {}, types), /排序不唯一/)
  await assert.rejects(run(rows, windowPlan, {}, types, 1), /预算/)
})
test('array expansion, functional dependencies, aggregate and three-valued predicates', async () => {
  const rows = [
    {
      warehouse: 1,
      items: [
        { sku: 'x', n: 2 },
        { sku: 'x', n: 3 },
      ],
    },
    { warehouse: 2, items: [] },
  ]
  const d = await run(
    rows,
    [{ op: 'partition', by: ['warehouse'] }, verify({ op: 'dependent', field: 'items.sku' })],
    { expand: 'items' },
  )
  assert.equal(d.matched, 2)
  assert.equal(d.scope.empty, 1)
  const r = await run(
    rows,
    [
      { op: 'partition', by: ['warehouse'] },
      { op: 'derive', as: 'sumQty', expression: { op: 'sum', field: 'items.n' } },
      verify({ op: 'lt', left: 'items.n', right: 'sumQty' }),
    ],
    { expand: 'items' },
  )
  assert.equal(r.matched, 2)
  const q = await run(
    [{ x: 0 }, { x: 1 }, { x: null }, {}],
    [
      { op: 'filter', condition: { op: 'present', field: 'x' } },
      verify({ op: 'eq', left: 'x', right: { op: 'div', args: ['x', 'x'] } }),
    ],
  )
  assert.deepEqual([q.matched, q.filtered, q.unknown], [1, 2, 1])
})
test('anonymous distribution and conditional grouping contain no raw strings', async () => {
  const d = await run([{ k: 'abc' }, { k: 'abc' }, { k: 'a' }, { k: null }], [{ op: 'describe', field: 'k' }])
  assert.deepEqual(d.distribution.frequencies, [2, 1])
  assert.equal(d.unknown, 1)
  assert(!JSON.stringify(d).includes('abc'))
})
test('reject raw expressions, hidden endpoints, alias collision, unbounded windows and restricted fields', () => {
  for (const expr of [
    { op: 'sql', query: 'x' },
    { op: 'eq', left: 'name', right: 10 },
    { op: 'lag', field: 'x' },
    { op: 'present', field: 'a.password' },
    { op: 'present', field: 'constructor' },
  ])
    assert.throws(() => validatePlan(template([verify(expr)])))
  assert.throws(() => validatePlan(template(windowPlan, { left: { ref: 'p', keys: ['seq'] } })))
  assert.throws(() => validatePlan(template(windowPlan, { right: { ref: 'p' } })))
})

const profile = {
  id: 'p',
  asset: 'inventory',
  data: {
    kind: 'profile',
    basicComplete: true,
    fields: [{ path: 'total', basicComplete: true }],
    primaryKey: [],
  },
}
const rule = {
  id: 'r',
  plan: validatePlan(template(windowPlan)),
  deps: ['p'],
  data: { kind: 'analyze', checked: 3, violations: 1, unknown: 2 },
}
const claim = {
  id: 'c',
  entity: 'warehouse',
  deps: ['p', 'r'],
  statement: {
    subject: '库存',
    text: '按仓库记录库存变动',
    type: 'rule',
    grain: '单笔',
    nature: 'observed',
    refs: ['p', 'r'],
  },
  objectModel: { mappings: [{ ref: 'p', paths: ['total'] }] },
}
const evidence = new Map([
  ['p', profile],
  ['r', rule],
])
test('measurement, reviewed explanation and knowledge usability remain separate', async () => {
  const run = {
    owner: 'a',
    understanding: { priority: [{ ref: 'p', path: 'total' }], covered: ['p'], unknown: [] },
  }
  const a = assessSource(run, evidence, [])
  assert.equal(a.dimensions.structure.pending, 0)
  assert.equal(a.dimensions.semantic.pending, 2)
  assert.equal(a.dimensions.analysis.pending, 1)
  const receipt = a.pending.find((i) => i.receipt)
  const d = { ids: [receipt.id], evidence: ['r'], reason: '推断与反例矛盾', reopen: '排序口径发生变化' }
  assert.throws(() => dispositions([{ ...d, kind: 'technical' }], a.pending, evidence))
  run.understanding.dispositions = dispositions([{ ...d, kind: 'refuted' }], a.pending, evidence)
  assert.equal(assessSource(run, evidence, []).dimensions.analysis.pending, 1)
  assert.equal(assessSource(run, evidence, [claim]).dimensions.semantic.pending, 1)
  const event = {
    ...claim, id:'event', deps:['p'],
    statement:{...claim.statement,refs:['p'],concept:{name:'变动',role:'event'},type:'event'},
    objectModel:{...claim.objectModel,role:'event',anchor:'p',name:'变动',domain:{grain:'单笔'}},
  }
  const full = assessSource(run, evidence, [claim,event])
  assert.equal(full.pending.length, 0)
  await auditSource(
    run,
    full,
    [claim,event],
    async (stage, p) => ({ checked: p.items.map((x) => x.id), issues: [] }),
    async () => {},
  )
  run.understanding.done = true
  const saved = sourceModel(run, evidence, [claim,event])
  assert.equal(saved.complete, true)
  assert.equal(saved.entities[0].rules[0].validation.violations, 1)
})
test('empty plans with unresolved knowledge cannot mark a source complete', async () => {
  const run = { owner: 'a', gaps: [] }
  for (let i = 0; i < 3; i++)
    await direct({
      run,
      sources: [{ id: 'a', type: 'mysql' }],
      evidence,
      discovery: [profile],
      known: [],
      save: async () => {},
      ask: async () => ({ tasks: [], unknown: [], summary: '未核实' }),
    })
  assert.equal(run.incomplete, true)
  assert.equal(run.understanding.done, false)
})

test('single observation lookup preaggregates repeats and does not invent a value for unmatched rows', async () => {
  const lookup = {
    op: 'lookup',
    ref: 'items',
    by: ['order'],
    keys: ['parent'],
    field: 'qty',
    reduce: 'sum',
    as: 'qtySum',
  }
  const stmt = validatePlan(template([lookup, verify({ op: 'eq', left: 'units', right: 'qtySum' })]))
  const side = (fields, rows) => ({
    e: { data: { fields: fields.map((path) => ({ path })) } },
    read: () => rows,
  })
  const orders = side(
    ['order', 'units'],
    [
      { order: 1, units: 5 },
      { order: 2, units: 99 },
      { order: 3, units: 1 },
    ],
  )
  const items = side(
    ['parent', 'qty'],
    [
      { parent: 1, qty: 2 },
      { parent: 1, qty: 3 },
      { parent: 2, qty: 2 },
    ],
  )
  const execute = () =>
    analyze(stmt, orders, { budget: { scanRows: 20, scanBytes: 1e5 }, scanned: 0, bytes: 0 }, items)
  const d = await execute()
  assert.deepEqual([d.population, d.matched, d.violations, d.unknown], [3, 1, 1, 1])
  assert.equal(d.scope.lookup.maxMultiplicity, 2)
  lookup.reduce = 'single'
  await assert.rejects(execute(), /不唯一/)
})

test('source review can independently reject a proposed material limitation', async () => {
  const state = { owner: 'a', understanding: { covered: ['p'], unknown: [], rounds: [] } }
  const only = new Map([['p', profile]])
  const pending = assessSource(state, only, []).pending
  state.understanding.dispositions = dispositions(
    [
      {
        ids: [pending[0].id],
        kind: 'material',
        reason: '缺少定义',
        reopen: '收到业务资料后',
        evidence: ['p'],
      },
    ],
    pending,
    only,
  )
  const failed = await auditSource(
    state,
    assessSource(state, only, []),
    [],
    async (stage, p) => ({
      checked: p.items.map((i) => i.id),
      issues: [{ id: pending[0].id, reason: '仍有可核实的约束', kind: 'omission' }],
    }),
    async () => {},
  )
  assert.equal(failed, false)
  assert.equal(assessSource(state, only, []).dimensions.semantic.pending, 1)
  assert.equal(state.understanding.auditIssues.length, 1)
})

test('source-only engine persists a reviewed model before writing, resumes independent audit and enforces revocation', async (t) => {
  const { openStore } = await import('../src/knowledge/database.js')
  const { createKnowledge } = await import('../src/knowledge/engine.js')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { openKnowledgeObservation } = await import('./knowledge-fixture.mjs')
  const dir = await mkdtemp(join(tmpdir(), 'inventory-workspace-'))
  const db = await openStore(dir, 'demo')
  t.after(async () => {
    await db.close()
    await rm(dir, { recursive: true, force: true })
  })
  const rows = [
    { id: 1, seq: 2, delta: 4, total: 6 },
    { id: 1, seq: 1, delta: 2, total: 2 },
  ]
  const datasource = {
    get: (id) => ({ type: 'mysql', id, database: 'inventory', scope: {} }),
    scanCatalog: async () => ({ groups: [{ tables: [{ id: 'inventory.movements' }] }] }),
    openKnowledgeObservation,
    knowledgeRead: async (_, q) =>
      q.op === 'metadata'
        ? { columns: Object.keys(rows[0]).map((name) => ({ name, dataType: 'int' })), rows: 2 }
        : rows,
  }
  const idle = createKnowledge({
    db,
    datasource,
    reason: async ({ packet }) => {
      const inventory = await idle.sourceAnalysis(first.id, packet.run)
      assert.equal(inventory.analysis.phase, 'inventory')
      assert.deepEqual(inventory.analysis.entities, [])
      assert.equal(inventory.profiles[0].profile.fields.length, 4)
      return { tasks: [], unknown: [], summary: '尚未分析' }
    },
  })
  const first = await idle.bind({ type: 'mysql', name: '未完成的采集', datasourceId: 1, mode: 'all' })
  await assert.rejects(idle.start(first.id), /连续两轮/)
  const partial = await idle.sourceAnalysis(first.id, (await idle.status()).runs[0].id)
  assert.equal(partial.analysis.complete, false)
  assert.equal(partial.analysis.dimensions.semantic.pending, 1)
  assert.equal(partial.profiles.length, 1)
  await idle.revoke(first.id)
  let audits = 0,
    discovered = 0,
    controls = 0
  const movement = {
    objectKey: 'movement',
    name: '库存变动',
    role: 'event',
    grain: '单次变动',
    keys: ['id', 'seq'],
  }
  const reason = async ({ stage, packet, explore }) => {
    if (stage === 'control') {
      controls++
      assert.equal(packet.ontology.length, controls === 1 ? 0 : 1)
      if (controls === 2) assert.equal(packet.ontology[0].claims, 2)

      const ref = packet.catalog[0].id
      assert.equal(packet.catalog[0].basicComplete, true)
      return {
        summary: '核对仓储变动',
        tasks: packet.unseen.length
          ? [
              {
                refs: [ref],
                goal: '核验库存连续性',
                focus: { ...movement, ref },
                falsifier: '库存变化不一致',
                plans: [{ ...template(windowPlan), source: ref }],
              },
            ]
          : [],
        unknown: [],
        priority: [{ ref, path: 'total', reason: '库存量' }],
      }
    }
    if (stage === 'discover') {
      discovered++
      const ref = packet.context[0].id
      const m = await explore({ action: 'read', ref: packet.mission.receipts[0].id })
      const concept = { ...movement, mappings: [{ ref, paths: Object.keys(rows[0]) }] }
      assert.equal(m.data.matched, 1)
      assert.equal(m.data.unknown, 1)
      const blocked = await explore({
        action: 'request',
        plan: { op: 'summarize', left: { ref, keys: ['id'], filter: { seq: 2 } } },
      })
      assert.equal(blocked.status, 'refused')
      return {
        claims: [
          {
            subjectRef: ref,
            topic: '库存',
            subject: '变动',
            concept,
            nature: 'observed',
            type: 'event',
            scope: '本次记录',
            predicate: 'describes',
            text: '按仓储变动记录',
            refs: [ref],
            grain: '单次变动',
          },
          {
            subjectRef: ref,
            topic: '库存',
            subject: '变动',
            concept,
            nature: 'observed',
            type: 'rule',
            fact: { ref: m.id, stat: 'violations' },
            exceptions: '无法比较首条',
            scope: '可比较的相邻记录',
            predicate: 'describes',
            text: '相邻记录的库存差与增量一致，首条无法比较',
            refs: [ref, m.id],
            important: [{ ref, path: 'total', reason: '库存' }],
            grain: '单次变动',
          },
        ],
        gaps: [],
      }
    }
    if (stage === 'review')
      return {
        reviews: packet.claims.map((_, index) => ({
          index,
          verdict: 'accept',
          interpretation: true,
          confirmObject: true,
          reason: '核对过范围',
          countercheck: '首条不可比',
        })),
      }
    if (stage === 'audit') {
      if (packet.sourceAssessment && ++audits === 1) throw Error('audit interrupted')
      return { checked: packet.items.map((x) => x.id), issues: [] }
    }
    throw Error(stage)
  }
  const kb = createKnowledge({ db, datasource, reason })
  const binding = await kb.bind({ type: 'mysql', name: '库存', datasourceId: 1, mode: 'all' })
  await assert.rejects(kb.start(binding.id), /audit interrupted/)
  const paused = (await kb.status()).runs[0]
  const checkpoint = await kb.sourceAnalysis(binding.id, paused.id)
  assert.equal(checkpoint.analysis.complete, false)
  assert.equal(checkpoint.analysis.phase, 'exploration')
  assert.equal(checkpoint.profiles[0].profile.fields.length, 4)
  assert.equal(checkpoint.measurements.length, 1)
  const result = await kb.start(binding.id, { resume: paused.id })
  const report = await kb.sourceAnalysis(binding.id, result.id)
  assert.equal(discovered, 1)
  assert.equal(controls, 2)
  assert.equal(audits, 2)
  assert.equal(report.analysis.complete, true, JSON.stringify(report.analysis.items))
  assert.equal(report.analysis.objects.length, 1)
  const [object] = report.analysis.objects
  assert.equal(object.claims.length, 2)
  assert.equal(object.model.name, movement.name)
  assert.equal(object.model.rules.length, 1)
  assert.equal(report.analysis.entities.find((c) => c.kind === 'rule').rules[0].validation.unknown, 1)
  assert.equal(report.analysis.fieldStatus[0].fields.find((f) => f.path === 'total').hypothesisVerified, true)
  assert.equal(report.measurements.length, 1)
  assert.equal(report.failures[0].status, 'refused')
  assert.equal(report.profiles[0].profile.fields[0].nonNull, 2)
  assert.deepEqual((await kb.inspect(result.release)).analysis, report.analysis)
  await kb.revoke(binding.id)
  await assert.rejects(kb.sourceAnalysis(binding.id, result.id), /授权/)
})

test('observation identity ignores wording, calendar intervals retain microseconds', async () => {
  const steps = [
    { op: 'derive', as: 'ms', expression: { op: 'elapsedMs', args: ['end', 'start'] } },
    verify({ op: 'positive', field: 'ms' }),
  ]
  const a = template(steps)
  assert.equal(planKey(a), planKey({ ...a, hypothesis: '不同的解释' }))
  const start = '2024-02-29 10:59:59.999999'
  const result = await run(
    [
      { start, end: '2024-02-29 11:00:00' },
      { start, end: start },
      { start, end: '2024-02-30' },
    ],
    steps,
    { output: { breakdown: ['ms'] } },
    { start: 'datetime(6)', end: 'datetime(6)' },
  )
  assert.deepEqual([result.matched, result.violations, result.unknown], [1, 1, 1])
  assert(!validAnalysis({ ...result, breakdown: [{ eligible: 2, violations: 0 }] }))
})

test('failed measurements need an explicitly resolved and independently reviewed replacement', () => {
  const task = {
    key: 't',
    goal: '库存是否连续',
    refs: ['p'],
    receipts: [{ id: 'failed', status: 'refused' }],
  }
  const run = { owner: 'a', understanding: { tasks: { t: task }, closed: [] } }
  assert.equal(assessSource(run, evidence, [claim]).dimensions.understanding.pending, 1)
  run.understanding.closed.push({ id: 't', claim: claim.id })
  assert.equal(assessSource(run, evidence, [claim]).dimensions.understanding.pending, 0)
  assert.equal(assessSource(run, evidence, []).dimensions.understanding.pending, 1)
})

test('typed cohorts keep missing, null and numeric-looking text distinct and prevent derived-value filters', async () => {
  const data = [{ cost: '9' }, { cost: 9 }, { cost: null }, {}]
  for (const kind of ['missing', 'null', 'number', 'string']) {
    const r = await run(data, [verify({ op: 'isType', field: 'cost', kind })])
    assert.equal(r.matched, 1)
  }
  const plan = template([
    { op: 'filter', condition: { op: 'eq', left: 'cost', right: { op: 'div', args: ['cost', 'cost'] } } },
    verify({ op: 'positive', field: 'cost' }),
  ])
  assert.throws(() => validatePlan(plan), /过滤原值/)
})
test('an expired profile or failed index privilege blocks structural completeness', () => {
  const run = { owner: 'a', coverage: [{ state: 'observed', ref: 'p' }], understanding: {} }
  for (const p of [
    { ...profile, expires: 1 },
    {
      ...profile,
      data: { ...profile.data, details: { missing: [{ property: 'indexes', reason: 'Unauthorized' }] } },
    },
  ]) {
    assert.equal(assessSource(run, new Map([['p', p]]), []).dimensions.structure.pending, 1)
  }
})
test('descriptive distributions stay evidence and never become a validated formula', () => {
  const descriptive = { ...rule, plan: validatePlan(template([{ op: 'describe', field: 'total' }])) }
  const result = sourceModel(
    { owner: 'a', understanding: {} },
    new Map([
      ['p', profile],
      ['r', descriptive],
    ]),
    [claim],
  )
  assert.deepEqual(result.entities[0].rules, [])
})

test('mixed decimal text needs explicit conversion, grouped violations never count rows as people', async () => {
  const rows = [
    { id: 1, qty: '1.01' },
    { id: 1, qty: '0' },
    { id: 2, qty: 'invalid' },
    { id: 3, qty: 0 },
  ]
  const steps = [
    { op: 'partition', by: ['id'] },
    { op: 'derive', as: 'num', expression: { op: 'decimal', field: 'qty' } },
    verify({ op: 'zero', field: 'num' }),
  ]
  const d = await run(rows, steps)
  assert.deepEqual([d.checked, d.violations, d.unknown, d.groupsWithViolations], [3, 1, 1, 1])
  const dup = await run(rows, [{ op: 'partition', by: ['id'] }, verify({ op: 'unique' })])
  assert.deepEqual([dup.violations, dup.groupsWithViolations], [2, 1])
  assert(!validAnalysis({ ...dup, groupsWithViolations: 3 }))
})
test('per-measure local byte limit releases between attempts while row usage remains cumulative', async () => {
  const { withMeter } = await import('../src/knowledge/work-orders.js')
  const { reviewReserve } = await import('../src/knowledge/agent-session.js')
  const job = { budget: { actions: 600, scanBytes: 10 }, scanned: 0, bytes: 0 }
  const run = (fail) =>
    withMeter(job, false, async (meter) => {
      assert.equal(meter.bytes, 0)
      meter.bytes += 9
      meter.scanned += 2
      if (fail) throw Error('failed')
    })
  await assert.rejects(run(true), /failed/)
  await run(false)
  assert.deepEqual([job.bytes, job.peakMeasurementBytes, job.scanned], [18, 9, 4])
  assert.equal(await withMeter(job, true, (m) => m.bytes), 18)
  assert(reviewReserve(job, 'control', true) < reviewReserve(job, 'control', true, 48))
  assert.equal(reviewReserve(job, 'review', true, 48), 0)
  assert.equal(reviewReserve(job, 'control', false), 180)
})
test('wide review packet contains cited endpoints and parents with a path back to the full inventory', async () => {
  const { reviewEvidence } = await import('../src/knowledge/packets.js')
  const p = {
    id: 'p',
    data: {
      kind: 'profile',
      fields: ['lines', 'lines.key', ...Array.from({ length: 80 }, (_, i) => 'p' + i)].map((path) => ({
        path,
      })),
    },
  }
  const m = { id: 'm', data: { kind: 'analyze' }, plan: { left: { ref: 'p', keys: ['lines.key'] } } }
  const evidence = new Map([
    ['p', p],
    ['m', m],
  ])
  const c = { refs: ['p', 'm'], fact: { ref: 'm' }, predicate: 'describes' }
  const partial = reviewEvidence(evidence, [c]).get('p')
  assert.deepEqual(
    partial.data.fields.map((f) => f.path),
    ['lines', 'lines.key'],
  )
  assert.equal(partial.data.selection.total, 82)
  assert.equal(reviewEvidence(evidence, [c, { ...c, definition: 'p' }]).get('p'), p)
  assert.equal(p.data.fields.length, 82)
})
test('result projection excludes hidden evidence, expired inputs, raw filters, aliases and hypotheses', async () => {
  const { projectResults } = await import('../src/knowledge/reading.js')
  const plan = validatePlan(
    template([
      { op: 'derive', as: 'internalAlias', expression: { op: 'decimal', field: 'qty' } },
      verify({ op: 'zero', field: 'internalAlias' }),
    ]),
  )
  const e = {
    id: 'x',
    deps: ['p'],
    plan,
    data: { kind: 'analyze', checked: 4, violations: 1, values: ['private'] },
  }
  const cat = { assets: [{ ref: 'p', fields: [{ path: 'qty' }] }], sources: [{ ref: 'x' }, { ref: 'p' }] }
  const results = projectResults(cat, [e, { ...e, id: 'y' }, { ...e, status: 'failed' }])
  assert.equal(results.length, 1)
  assert.match(results[0].check, /decimal\(qty\)/)
  assert(!/private|internalAlias|仓储/.test(JSON.stringify(results)))
  cat.sources[1].expired = true
  assert.deepEqual(projectResults(cat, [e]), [])
})

test('unsuccessful receipts can be read by id without becoming positive evidence', async () => {
  const { agentSession } = await import('../src/knowledge/agent-session.js')
  const failed = new Map([['sig', { id: 'failure-id', status: 'failed', deps: ['p'], reason: '尝试失败' }]])
  const job = {
    signal: new AbortController().signal,
    actions: 0,
    scanned: 0,
    reads: 0,
    toolMs: 0,
    calls: 0,
    inputBytes: 0,
    outputBytes: 0,
    budget: { actions: 50, calls: 9 },
    schedule: async (_, execute) => execute(),
  }
  const ask = agentSession({
    db: { get: async () => ({ rev: 'rev', until: Date.now() + 60000 }) },
    run: { owner: 'a', rev: 'rev' },
    job,
    save: async () => {},
    sources: [{ type: 'mysql', id: 'a' }],
    valid: () => true,
    evidence,
    failed,
    priorClaims: [],
    discovery: [profile],
    signals: [],
    candidates: [],
    reason: async (input) => {
      const result = await input.explore({ action: 'read', ref: 'failure-id' })
      assert.equal(result.negativeReceipt, true)
      assert.equal(result.reason, '尝试失败')
      await assert.rejects(input.explore({ action: 'read', ref: 'not-present' }), /unknown evidence/)
      assert(!evidence.has('failure-id'))
      return { claims: [], gaps: [] }
    },
  })
  await ask('discover', {})
})
test('early controller activation keeps measured backlog when there are no new tasks', async () => {
  const task = { key: 'old', priority: 4, goal: '检查批次关系', refs: ['p'], receipts: [{ id: 'r' }] }
  const state = { seen: ['old'], queue: [task], replan: true, rounds: [], covered: [], unknown: [] }
  const run = { owner: 'a', understanding: state, gaps: [] }
  await direct({
    run,
    sources: [{ id: 'a', type: 'mysql' }],
    discovery: [profile],
    evidence,
    known: [],
    save: async () => {},
    ask: async (stage, p) => {
      assert.equal(stage, 'control')
      assert.equal(p.backlog[0].goal, task.goal)
      return { summary: '沿用原计划', tasks: [], unknown: [] }
    },
  })
  assert.deepEqual(state.queue, [task])
  assert.equal(state.done, false)
  assert.equal(state.replan, undefined)
  assert.equal(state.rounds.at(-1).issued, 0)
})

test('object missions preserve proposed roles, allow a reviewed revision and keep independent scopes apart', async () => {
  const model = {
    name: '库存',
    role: 'entity',
    anchor: 'p',
    domain: { grain: '单批', keys: ['total'] },
    mappings: claim.objectModel.mappings,
  }
  const approved = {
    ...claim,
    objectModel: model,
    statement: { ...claim.statement, type:'entity', concept: model, topic: '入库' },
  }
  const run = { owner: 'a', gaps: [] }
  const task = { refs: ['p'], goal: '解释库存与记录粒度', falsifier: '发现多种记录粒度', plans: [] }
  const focus = { ref: 'p', objectKey: 'lot', name: '库存', role: 'entity', grain: '单批', keys: ['total'] }
  await direct({
    run,
    sources: [{ id: 'a', type: 'mysql' }],
    discovery: [profile],
    evidence,
    known: [approved],
    save: async () => {},
    ask: async (stage, p) => {
      assert.equal(stage, 'control')
      assert.equal(p.ontology[0].entity, 'warehouse')
      const tasks = [
        { ...task, focus },
        { ...task, focus: { ...focus, role: 'event', objectKey: 'change' } },
        { ...task, focus: { ref: 'p', claim: 'c' } },
      ]
      for (const invalid of [
        { ...focus, ref: 'else' },
        { ...focus, keys: ['missing'] },
        { ref: 'p', claim: 'ghost' },
      ]) {
        assert.throws(() =>
          p.contract.parse({ summary: '探索', unknown: [], tasks: [{ ...task, focus: invalid }] }),
        )
      }
      return p.contract.inspect({ summary: '探索', tasks, unknown: [] }).valid
    },
  })
  const q = run.understanding.queue
  assert.equal(q.length, 3)
  assert.equal(new Set(q.map((t) => t.key)).size, 3)
  assert.equal(q[2].focus.entity, 'warehouse')
  assert.deepEqual(q[2].prerequisites, ['c'])
  assert(!q[0].focus.entity)
})

test('same asset and same receipt cannot close an unrelated focus or supply an unreviewed identity', () => {
  const focus = { ref: 'p', objectKey: 'lot', name: '库存', role: 'entity', grain: '单批', keys: ['total'] }
  const task = {
    focus,
    key: 'task',
    goal: '理解库存身份',
    refs: ['p'],
    receipts: [{ id: 'r', status: 'measured' }],
    fingerprints: ['approved'],
  }
  const run = { owner: 'a', understanding: { tasks: { task } } }
  const model = { ...claim.objectModel, ...focus, anchor: 'p', domain: { grain: '单批', keys: ['total'] } }
  const c = {
    ...claim,
    statement: { ...claim.statement, topic: '入库', concept: focus },
    objectModel: model,
    review: { confirmObject: true, fingerprint: 'approved' },
  }
  const pending = (cs) => assessSource(run, evidence, cs).pending.some((x) => x.kind === 'hypothesis')
  assert(!pending([c]))
  assert(pending([{ ...c, objectModel: { ...model, role: 'event' } }]))
  assert(pending([{ ...c, review: { ...c.review, fingerprint: 'not-in-task' } }]))
  assert(pending([{ ...c, review: { ...c.review, confirmObject: false } }]))
  assert(pending([{ ...c, statement: { ...c.statement, nature: 'inferred' } }]))
  const saved = sourceModel(run, evidence, [c])
  assert.equal(saved.objects[0].model.name, '库存')
  assert.deepEqual(saved.objects[0].model.rules, ['c'])
  assert.equal(saved.hypotheses[0].focus.objectKey, 'lot')
  assert.equal(assessSource(run, new Map([['p', profile]]), [c]).ontology.length, 0)
})
