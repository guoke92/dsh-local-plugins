import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildProcessRun, documentAudit, knowledgeTrace, legacyMaterialTrace, presentMaterialTrace, recordedMaterialSpans, recordedPageSpans, releaseSettledPageLead, spansForMaterial } from '../src/trace.js'

const material = {
  id: 'raw_abc123',
  sourceRef: 'ca_fee_order',
  datasourceId: 4,
  status: 'decided',
  createdAt: '2026-11-10T09:33:37.000Z',
  updatedAt: '2026-11-10T09:33:38.000Z',
  structureHash: 'a'.repeat(64),
  profileHash: 'b'.repeat(64),
  emphasis: 'db.schema',
  assertions: [{ key: 'table' }],
  evidence: {
    table: 'ca_fee_order',
    comment: '年费订单',
    rowCount: 1622,
    sampleMode: 'physical-prefix',
    primaryKey: ['id'],
    columns: [{ name: 'id', comment: '主键' }, { name: 'amount', comment: '' }],
  },
  extractBundle: {
    sealed: true,
    nodes: [{ kind: 'domain' }, { kind: 'metric' }],
    links: [],
    completeness: {
      complete: false,
      score: 0.2,
      abstainReasons: ['no_model'],
      gaps: [{ detail: 'rule_scaffold: domain' }],
    },
  },
}

test('a page trace keeps collect evidence and marks model extract as not run', () => {
  const tree = knowledgeTrace({
    slug: 'entity/ca_fee_order',
    title: '年费订单',
    pageType: 'entity',
    status: 'published',
    version: 1,
    published: {
      confidence: 0.85,
      editSource: 'pipeline',
      sources: ['raw_abc123'],
      editedAt: '2026-11-10T09:37:00.000Z',
    },
  }, [material])
  const flat = []
  const walk = (nodes) => { for (const node of nodes) { flat.push(node); walk(node.children ?? []) } }
  walk(tree)
  const l0 = flat.find((node) => node.name === 'collect.l0')
  const lead = flat.find((node) => node.name === 'extract.lead')
  const project = flat.find((node) => node.name === 'compile.project')
  assert.equal(l0.output.rowCount, 1622)
  assert.equal(l0.output.structureHash, 'a'.repeat(64))
  assert.equal(l0.output.commented, 1)
  assert.equal(lead.status, 'skipped')
  assert.equal(lead.output.reason, 'no_model')
  assert.equal(project.output.confidence, 0.85)
  assert.deepEqual(project.output.evidenceRefs, ['raw_abc123'])
  assert.equal(l0.parentId, 'collect:raw_abc123')
  assert.equal(flat.find((node) => node.id === 'collect:raw_abc123').parentId, 'page:entity/ca_fee_order')
})

test('a recorded lead failure replaces the skipped extract span', () => {
  const spans = recordedMaterialSpans(material, {
    startedAt: '2026-11-12T01:00:00.000Z',
    finishedAt: '2026-11-12T01:00:01.000Z',
    lead: { status: 'done_partial', degraded: true, reason: 'lead_idle_without_finish', sessionId: 'wiki-collect-1' },
  })
  const lead = spans.find((span) => span.name === 'extract.lead')
  const l0 = spans.find((span) => span.name === 'collect.l0')
  assert.equal(lead.status, 'failed')
  assert.equal(lead.input.sessionId, 'wiki-collect-1')
  assert.equal(lead.errorMessage, 'lead_idle_without_finish')
  assert.equal(l0.startedAt, '2026-11-12T01:00:00.000Z')
  assert.equal(l0.finishedAt, '2026-11-12T01:00:01.000Z')
  assert.equal(spansForMaterial(material).some((span) => span.name === 'extract.scaffold'), true)
  assert.equal(spansForMaterial(material).find((span) => span.name === 'collect.l0').startedAt, material.updatedAt)
})

test('a re-collect does not stretch structure profiling across the material lifetime', () => {
  const born = '2026-12-10T03:43:00.212Z'
  const touched = '2026-12-15T02:32:57.498Z'
  const leadStart = '2026-12-15T02:32:14.000Z'
  const leadEnd = '2026-12-15T02:32:57.498Z'
  const row = {
    ...material,
    createdAt: born,
    updatedAt: touched,
    processingTrace: [
      { id: 'collect.l0:raw_abc123', name: 'collect.l0', kind: 'subspan', status: 'done', startedAt: born, finishedAt: touched, durationMs: 712997000, input: {}, output: {} },
      { id: 'extract.lead:raw_abc123', name: 'extract.lead', kind: 'generation', status: 'done', startedAt: leadStart, finishedAt: leadEnd, durationMs: 43500, input: {}, output: {} },
    ],
  }
  const view = presentMaterialTrace(row)
  const flat = []
  const walk = (nodes) => { for (const node of nodes) { flat.push(node); walk(node.children ?? []) } }
  walk(view.trace)
  const l0 = flat.find((node) => node.name === 'collect.l0')
  assert.ok(l0.durationMs < 60_000)
  assert.ok(view.runs[0].durationMs < 60_000)
})

test('each collect run stays as its own record', () => {
  const first = recordedMaterialSpans(material, {
    runId: 'r1',
    startedAt: '2026-12-10T03:43:00.000Z',
    l0At: '2026-12-10T03:43:02.000Z',
    scaffoldAt: '2026-12-10T03:43:03.000Z',
    finishedAt: '2026-12-10T03:44:00.000Z',
    lead: { status: 'done', sessionId: 'wiki-collect-a' },
  })
  const second = recordedMaterialSpans(material, {
    runId: 'r2',
    startedAt: '2026-12-15T02:32:00.000Z',
    l0At: '2026-12-15T02:32:04.000Z',
    scaffoldAt: '2026-12-15T02:32:05.000Z',
    finishedAt: '2026-12-15T02:32:48.000Z',
    lead: { status: 'done', sessionId: 'wiki-collect-b' },
  })
  const view = presentMaterialTrace({ ...material, processingTrace: [...first, ...second] })
  assert.equal(view.runs.length, 2)
  assert.equal(view.runs[0].id, 'r2')
  assert.equal(view.runs[1].id, 'r1')
  assert.ok(view.runs[0].durationMs < 60_000)
  assert.ok(view.runs[1].durationMs < 120_000)
  const flat = []
  const walk = (nodes) => { for (const node of nodes) { flat.push(node); walk(node.children ?? []) } }
  walk(view.trace)
  assert.equal(flat.find((node) => node.name === 'extract.lead').input.sessionId, 'wiki-collect-b')
})

test('a process run is its own commit and stays attached to every file it changed', () => {
  const run = buildProcessRun({
    id: 'r1',
    kind: 'collect',
    knowledgeBaseId: 'kb',
    title: '采集 beedo',
    startedAt: '2026-12-15T02:32:00.000Z',
    l0At: '2026-12-15T02:32:04.000Z',
    scaffoldAt: '2026-12-15T02:32:05.000Z',
    finishedAt: '2026-12-15T02:32:48.000Z',
    status: 'done',
    lead: { status: 'done', sessionId: 'wiki-collect-b' },
    changes: [
      { ref: 'raw_abc123', kind: 'material', action: 'updated', title: 'ca_fee_order' },
      { ref: 'raw_other1', kind: 'material', action: 'captured', title: 'users' },
    ],
  })
  const l0 = run.spans.find((span) => span.name === 'collect.l0')
  assert.equal(l0.startedAt, '2026-12-15T02:32:00.000Z')
  assert.ok(l0.durationMs < 10_000)
  const later = { ...material, updatedAt: '2026-12-20T00:00:00.000Z' }
  const audit = documentAudit(later.id, [run], legacyMaterialTrace(later))
  assert.equal(audit.runs[0].id, 'r1')
  assert.equal(audit.runs[0].durationMs, 48_000)
  assert.equal(audit.runs[0].changes.length, 2)
  assert.equal(documentAudit('raw_other1', [run], { trace: [], runs: [] }).runs[0].id, 'r1')
  assert.equal(documentAudit('raw_missing', [run], { trace: [], runs: [] }).runs.length, 0)
})

test('an old material trace does not grow when the material is updated again', () => {
  const row = {
    ...material,
    createdAt: '2026-12-10T03:43:00.212Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    processingTrace: [
      { id: 'collect.l0:raw_abc123', name: 'collect.l0', kind: 'subspan', status: 'done', startedAt: '2026-12-10T03:43:00.212Z', finishedAt: '2026-12-15T02:32:57.498Z', input: {}, output: {} },
      { id: 'extract.lead:raw_abc123', name: 'extract.lead', kind: 'generation', status: 'done', startedAt: '2026-12-15T02:32:14.000Z', finishedAt: '2026-12-15T02:32:57.498Z', input: {}, output: {} },
    ],
  }
  const view = legacyMaterialTrace(row)
  assert.ok(view.runs[0].durationMs < 60_000)
  assert.equal(view.runs[0].title, '此前的加工')
})

test('a published page does not inherit a compile-run interruption', () => {
  const spans = recordedPageSpans({
    slug: 'entity/auth_user',
    status: 'published',
    published: { body: '用户主表', editedAt: '2026-12-10T03:48:45.748Z' },
  }, null, {
    outcome: 'published',
    startedAt: '2026-12-10T03:47:27.192Z',
    finishedAt: '2026-12-10T03:53:25.768Z',
    lead: { status: 'done_partial', degraded: true, reason: 'pipeline lead idle without wiki_pipeline_finish' },
  })
  const lead = spans.find((span) => span.name === 'compile.lead')
  const compile = spans.find((span) => span.name === 'compile')
  assert.equal(compile.status, 'done')
  assert.equal(lead.status, 'done')
  assert.equal(lead.errorMessage, undefined)
  assert.equal(lead.output.reason, null)
})

test('a recovered failed step stays on the chain and does not mark the artifact partial', () => {
  const run = buildProcessRun({
    id: 'r-recover',
    kind: 'collect',
    knowledgeBaseId: 'kb',
    title: '采集',
    status: 'done',
    startedAt: '2026-12-23T01:00:00.000Z',
    finishedAt: '2026-12-23T01:00:08.000Z',
    steps: [
      { id: 's1', seq: 1, tool: 'collect_extract_commit', status: 'error', at: '2026-12-23T01:00:02.000Z', target: { ref: 'raw_abc123' }, error: 'quote missing' },
      { id: 's2', seq: 2, tool: 'collect_extract_commit', status: 'ok', at: '2026-12-23T01:00:05.000Z', target: { ref: 'raw_abc123' }, wrote: { ref: 'raw_abc123' } },
    ],
  })
  const failed = run.spans.find((span) => span.name === 'collect_extract_commit' && span.status === 'failed')
  const ok = run.spans.find((span) => span.name === 'collect_extract_commit' && span.status === 'done')
  assert.equal(run.spans[0].status, 'done')
  assert.equal(failed.durationMs, 2000)
  assert.equal(ok.durationMs, 3000)
  const audit = documentAudit('raw_abc123', [run], { trace: [], runs: [] })
  assert.equal(audit.runs[0].status, 'done')
  assert.equal(audit.runs[0].title, '加工链')
})

test('an already published page drops a stored compile-run failure', () => {
  const next = releaseSettledPageLead({
    status: 'published',
    published: { body: '用户主表' },
    processingTrace: [{
      id: 'compile.lead:entity/auth_user',
      name: 'compile.lead',
      status: 'failed',
      errorMessage: 'pipeline lead idle without wiki_pipeline_finish',
      output: { status: 'done_partial', reason: 'pipeline lead idle without wiki_pipeline_finish' },
    }],
  })
  assert.equal(next[0].status, 'done')
  assert.equal(next[0].errorMessage, undefined)
  assert.equal(next[0].output.reason, null)
  assert.equal(releaseSettledPageLead({ status: 'published', processingTrace: [{ name: 'compile.lead', status: 'done' }] }), null)
})

test('a later finished run closes an earlier partial chain, and idle gaps stay off the next tool', () => {
  const collect = buildProcessRun({
    id: 'r-collect',
    kind: 'collect',
    knowledgeBaseId: 'kb',
    title: '采集',
    status: 'partial',
    startedAt: '2026-12-23T01:00:00.000Z',
    finishedAt: '2026-12-23T01:00:04.000Z',
    steps: [
      { id: 'c1', seq: 1, tool: 'collect_sample_table', status: 'ok', at: '2026-12-23T01:00:04.000Z', target: { ref: 'raw_abc123' }, wrote: { ref: 'raw_abc123' } },
    ],
  })
  const compile = buildProcessRun({
    id: 'r-compile',
    kind: 'compile',
    knowledgeBaseId: 'kb',
    title: '编译',
    status: 'done',
    startedAt: '2026-12-23T02:00:00.000Z',
    finishedAt: '2026-12-23T02:00:03.000Z',
    steps: [
      { id: 'w1', seq: 1, tool: 'wiki_get_material', status: 'ok', at: '2026-12-23T02:00:03.000Z', startedAt: '2026-12-23T02:00:02.000Z', target: { ref: 'raw_abc123' } },
    ],
  })
  const audit = documentAudit('raw_abc123', [collect, compile], { trace: [], runs: [] })
  assert.equal(audit.runs[0].status, 'done')
  const read = audit.trace[0].children.find((span) => span.name === 'wiki_get_material')
  assert.equal(read.durationMs, 1000)
})
