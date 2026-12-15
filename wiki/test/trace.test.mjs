import { test } from 'node:test'
import assert from 'node:assert/strict'
import { knowledgeTrace, recordedMaterialSpans, recordedPageSpans, releaseSettledPageLead, spansForMaterial } from '../src/trace.js'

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
  assert.equal(l0.startedAt, material.createdAt)
  assert.equal(spansForMaterial(material).some((span) => span.name === 'extract.scaffold'), true)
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
