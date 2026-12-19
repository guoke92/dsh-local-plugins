import assert from 'node:assert/strict'
import test from 'node:test'
import { agentPrompt, resolvePacks } from '../src/tool-packs.js'
import { assessCollect, chainFor, finishVerdict, nextStepId, unabsorbedGenerations } from '../src/run-ledger.js'
import { diffCollect } from '../src/agent-run.js'
import { materialInputOf } from '../src/process.js'
import { createWikiService } from '../src/service.js'
import { uuidv7 } from '../src/uuidv7.js'
import { buildDbAssertions } from '@local/contracts'
import { createMemoryTable } from '../src/store.js'

test('mysql collect loads the mysql pack and not the compile writer', () => {
  const packs = resolvePacks({ kind: 'collect', engine: 'mysql' })
  assert.equal(packs.tools.includes('collect_sample_table'), true)
  assert.equal(packs.tools.includes('wiki_apply_decision'), false)
  assert.equal(packs.ids.includes('mongodb'), false)
  const prompt = agentPrompt('collect', packs, { engine: 'mysql', fence: ['auth_user'] })
  assert.match(prompt, /围栏以外的表不能读/)
  assert.match(prompt, /auth_user/)
})

test('compile does not load scan or sample tools', () => {
  const packs = resolvePacks({ kind: 'compile', sourceTypes: ['db', 'doc'] })
  assert.equal(packs.tools.includes('collect_sample_table'), false)
  assert.equal(packs.tools.includes('wiki_pass_check'), true)
  assert.equal(packs.tools.includes('wiki_graph_expand'), true)
  assert.match(agentPrompt('compile', packs, {}), /wiki_pass_check/)
})

test('finish rejects an opened material whose citing page was neither written nor kept', () => {
  const steps = [{
    id: 's1', seq: 1, tool: 'wiki_pass_identity', status: 'ok',
    wrote: { materialIds: ['raw_a'] },
  }]
  const verdict = finishVerdict('compile', steps, {
    pages: [{ slug: 'concept/user', sources: ['raw_a'] }],
  })
  assert.equal(verdict.ok, false)
  assert.match(verdict.reason, /concept\/user/)
})

test('pass_check after a write is enough and a gap is not required', () => {
  const steps = [
    { id: 's1', seq: 1, tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'concept/user', action: 'published', evidenceRefs: ['raw_a'] } },
    { id: 's2', seq: 2, tool: 'wiki_pass_check', status: 'ok', target: { ref: 'run' } },
  ]
  const verdict = finishVerdict('compile', steps, {
    pages: [{ slug: 'concept/user', sources: ['raw_a'] }],
  })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.status, 'done')
})

test('a gap without material ids does not count as the check', () => {
  const steps = [
    { id: 's1', seq: 1, tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'concept/user', action: 'published', evidenceRefs: ['raw_a'] } },
    { id: 's2', seq: 2, tool: 'wiki_record_gap', status: 'ok', wrote: { materialIds: [] } },
  ]
  const verdict = finishVerdict('compile', steps, {
    pages: [{ slug: 'concept/user', sources: ['raw_a'] }],
  })
  assert.equal(verdict.ok, false)
})

test('a named gap after a write keeps that material open', () => {
  const steps = [
    { id: 's1', seq: 1, tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'concept/user', action: 'published', evidenceRefs: ['raw_a'] } },
    { id: 's2', seq: 2, tool: 'wiki_record_gap', status: 'ok', wrote: { materialIds: ['raw_a'] } },
  ]
  const verdict = finishVerdict('compile', steps, {
    pages: [{ slug: 'concept/user', sources: ['raw_a'] }],
  })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.status, 'partial')
  assert.deepEqual(verdict.gaps, ['raw_a'])
})

test('step ids are uuid v7 and stay ordered across a burst', () => {
  const ids = Array.from({ length: 5000 }, () => nextStepId())
  assert.deepEqual(ids, [...ids].sort())
  assert.equal(new Set(ids).size, ids.length)
  assert.match(ids[0], /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.match(uuidv7(), /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('a page chain walks back to the datasource and a later sample is not part of that version', () => {
  const runs = [
    {
      id: 'collect',
      steps: [
        { id: 's1', seq: 1, at: '2026-01-01T00:00:00.000Z', tool: 'collect_read_structure', target: { ref: 'ds:7' }, wrote: { ref: 'raw_a' } },
        { id: 's2', seq: 2, at: '2026-01-01T00:01:00.000Z', tool: 'collect_sample_table', basis: { stepIds: ['s1'] }, wrote: { ref: 'raw_a' } },
      ],
    },
    {
      id: 'compile',
      steps: [
        { id: 's3', seq: 1, at: '2026-01-01T00:02:00.000Z', tool: 'wiki_apply_decision', basis: { stepIds: ['s2'] }, wrote: { ref: 'concept/user', action: 'published', evidenceRefs: ['raw_a'] } },
      ],
    },
    {
      id: 'later',
      steps: [
        { id: 's4', seq: 1, at: '2026-01-02T00:00:00.000Z', tool: 'collect_sample_table', wrote: { ref: 'raw_a' } },
      ],
    },
  ]
  const chain = chainFor('concept/user', runs, { also: ['raw_a'], stepId: 's3' })
  assert.deepEqual(chain.map((step) => step.id), ['s1', 's2', 's3'])
  const page = { builtFrom: { runId: 'compile', stepId: 's3', materials: [{ id: 'raw_a', fp: 'fp', hash: 'old' }] } }
  const newer = unabsorbedGenerations(page, [{ id: 'raw_a', artifacts: { extract: { hash: 'new' } } }])
  assert.equal(newer.length, 1)
  assert.equal(newer[0].currentHash, 'new')
})

function domain() {
  const tables = new Map()
  return {
    table(name) {
      if (!tables.has(name)) tables.set(name, createMemoryTable())
      return tables.get(name)
    },
  }
}

test('projectTechnical indexes a material without marking the generation decided', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const evidence = {
    kind: 'db.table',
    table: 'ca_fee_order',
    comment: '年费订单',
    rowCount: 2,
    sampleRows: 2,
    sampleMode: 'physical-prefix',
    primaryKey: ['id'],
    indexes: [],
    declaredForeignKeys: [],
    columns: [{
      name: 'order_status', dataType: 'varchar(16)', nullable: false, defaultValue: null, comment: '订单状态',
      role: 'enum', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: 2,
      domain: { kind: 'values', values: [{ value: 'PAID', count: 1, share: 0.5 }, { value: 'CLOSED', count: 1, share: 0.5 }] },
      dictionary: true,
    }],
    relations: [],
    terms: [{ term: '订单状态', column: 'order_status' }],
  }
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/users', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'users', evidence, ...buildDbAssertions(evidence),
  })
  await svc.scaffoldExtract([captured.id])
  const committed = await svc.commitExtract(captured.id, { completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] } })
  assert.equal(committed.verdict, 'complete')
  assert.equal(svc.materials.get(captured.id).artifacts?.extract?.verdict, 'complete')
  const projected = await svc.projectTechnical({ knowledgeBaseId: base.id, materialId: captured.id })
  assert.equal(projected.decided, 1)
  assert.equal(svc.materials.get(captured.id).status, 'captured')
  assert.equal(svc.materials.get(captured.id).artifacts?.closed, undefined)
})

const sealed = (id, sourceRef, completeness) => ({
  id,
  sourceRef,
  extractBundle: { completeness },
})

test('an earlier incomplete step does not block a sealed material', () => {
  const row = sealed('raw_a', 'db:ds1/users', { complete: true, gaps: [], abstainReasons: [] })
  const settled = assessCollect([row], new Map(), [
    { status: 'ok', tool: 'collect_extract_commit', target: { ref: 'raw_a' }, wrote: { verdict: 'incomplete' } },
    { status: 'ok', tool: 'collect_extract_commit', target: { ref: 'raw_a' }, wrote: { verdict: 'complete' } },
  ])
  assert.equal(settled.accept, true)
  assert.equal(settled.status, 'done')
  assert.equal(settled.pending.length, 0)
})

test('an evidence abstain is a sealed conclusion', () => {
  const row = sealed('raw_a', 'db:ds7/auth_menu', {
    complete: false, gaps: [], abstainReasons: ['insufficient_evidence'],
  })
  const settled = assessCollect([row], new Map(), [
    { status: 'ok', tool: 'collect_extract_commit', target: { ref: 'raw_a' }, wrote: { verdict: 'incomplete' } },
  ])
  assert.equal(settled.accept, true)
  assert.equal(settled.status, 'done')
})

test('a scaffold still blocks collect finish', () => {
  const row = sealed('raw_a', 'db:ds1/users', { complete: false, gaps: [], abstainReasons: ['no_model'] })
  const settled = assessCollect([row], new Map(), [])
  assert.equal(settled.accept, false)
  assert.equal(settled.status, 'failed')
  assert.match(settled.error, /db:ds1\/users/)
})

test('a material this run did not change is not an obligation', () => {
  const row = sealed('raw_a', 'db:ds1/users', { complete: false, gaps: [], abstainReasons: ['no_model'] })
  const settled = assessCollect([row], new Map([[row.sourceRef, materialInputOf(row)]]), [])
  assert.equal(settled.accept, true)
  assert.equal(settled.status, 'done')
})

test('a read error with nothing stored cannot finish', () => {
  const settled = assessCollect([], new Map(), [
    { status: 'error', error: 'source.scanCatalog is not a function', target: { ref: 'ds:7' }, tool: 'collect_scan_catalog' },
    { status: 'ok', tool: 'collect_finish', target: { ref: 'run' } },
  ])
  assert.equal(settled.accept, false)
  assert.equal(settled.status, 'failed')
  assert.equal(settled.error, 'source.scanCatalog is not a function')
})

test('a later success clears that target and a stored material stays partial only while an error remains', () => {
  const row = sealed('raw_a', 'db:ds1/users', { complete: true, gaps: [], abstainReasons: [] })
  const recovered = assessCollect([row], new Map(), [
    { status: 'error', error: 'timeout', target: { ref: 'db:ds1/users' }, tool: 'collect_sample_table' },
    { status: 'ok', target: { ref: 'db:ds1/users' }, tool: 'collect_sample_table' },
  ])
  assert.equal(recovered.accept, true)
  assert.equal(recovered.status, 'done')
  const still = assessCollect([row], new Map(), [
    { status: 'error', error: 'timeout', target: { ref: 'db:ds1/orders' }, tool: 'collect_sample_table' },
  ])
  assert.equal(still.accept, true)
  assert.equal(still.status, 'partial')
  assert.equal(still.error, 'timeout')
})

test('a collect that only scanned is done', () => {
  const settled = assessCollect([], new Map(), [
    { status: 'ok', tool: 'collect_scan_catalog', target: { ref: 'ds:7' } },
  ])
  assert.equal(settled.accept, true)
  assert.equal(settled.status, 'done')
  assert.equal(settled.error, null)
})

test('a stopped collect still lists materials stored before it stopped', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/users', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'users', evidence: { table: 'users' },
  })
  const fresh = diffCollect(svc, base.id, 1, new Map())
  assert.equal(fresh.length, 1)
  assert.equal(fresh[0].action, 'captured')
  assert.equal(fresh[0].ref, captured.id)
  const same = diffCollect(svc, base.id, 1, new Map([['db:ds1/users', materialInputOf(svc.materials.get(captured.id))]]))
  assert.equal(same.length, 0)
})
