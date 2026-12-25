import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readNamedDomain } from '../src/read-domain.js'
import { extractVerdictOf } from '../src/invariants.js'
import { normalizeExtractCompleteness } from '../src/extract-gate.js'

function column(name, patch = {}) {
  return {
    name,
    dataType: 'varchar',
    nullable: true,
    defaultValue: null,
    comment: null,
    role: 'text',
    nullCount: 2,
    nonNullCount: 0,
    distinctCount: 0,
    distinctApprox: true,
    nullRate: 1,
    cardinality: 0,
    selectivity: null,
    dictionary: false,
    sampleRows: 2,
    domain: { kind: 'summary', caliber: 'sample' },
    ...patch,
  }
}

function material(org) {
  return {
    id: 'raw_flow',
    knowledgeBaseId: 'kb',
    sourceType: 'db',
    sourceRef: 'db:ds1/shop_flow',
    datasourceId: 1,
    evidence: {
      kind: 'db.table',
      table: 'shop_flow',
      comment: null,
      rowCount: 6,
      rowCountKnown: true,
      sampleRows: 2,
      sampleMode: 'latest-by-primary-key',
      primaryKey: ['id'],
      indexes: [],
      declaredForeignKeys: [],
      relations: [],
      terms: [],
      columns: [
        column('id', { dataType: 'bigint', nullable: false, role: 'identifier', nullCount: 0, nonNullCount: 2, domain: { kind: 'range', min: '1', max: '2', caliber: 'sample' } }),
        org,
      ],
    },
  }
}

function service(row) {
  let stored = null
  return {
    stored: () => stored,
    listMaterials: () => [row],
    captureAll: async (rows) => {
      stored = rows[0]
      return { ids: [row.id] }
    },
  }
}

test('a large empty column records a full-table presence count without listing values', async () => {
  const row = material(column('org_ref', { role: 'large', dataType: 'json', domain: { kind: 'length', maxLength: 0, caliber: 'sample' } }))
  const svc = service(row)
  const read = await readNamedDomain(svc, {
    readColumnPresence: async () => ({ nonNull: 4, distinct: 2 }),
    readColumnDomain: async () => { throw new Error('should not list values') },
  }, 'kb', { table: 'shop_flow', column: 'org_ref', datasourceId: 1 })
  assert.equal(read.ok, true)
  assert.equal(read.listed, false)
  assert.equal(read.nonNull, 4)
  assert.deepEqual(read.values, [])
  const saved = svc.stored().evidence.columns.find((item) => item.name === 'org_ref')
  assert.equal(saved.domain.kind, 'count')
  assert.equal(saved.domain.caliber, 'distinct')
  assert.equal(saved.domain.nonNull, 4)
  assert.equal(saved.profile.nonNull, 4)
  assert.equal(saved.profile.distinct, 2)
  assert.match(svc.stored().content, /全表非空 4/)
  assert.match(svc.stored().content, /## 列统计/)
})

test('an unknown empty column also records presence instead of becoming a value list', async () => {
  const row = material(column('org_ref', { dataType: 'unknown' }))
  const svc = service(row)
  const read = await readNamedDomain(svc, {
    readColumnPresence: async () => ({ nonNull: 0, distinct: 0 }),
  }, 'kb', { table: 'shop_flow', column: 'org_ref' })
  assert.equal(read.listed, false)
  assert.equal(read.nonNull, 0)
})

test('extract verdict follows the stored completeness', () => {
  assert.equal(extractVerdictOf({ complete: true, gaps: [], abstainReasons: [] }), 'complete')
  assert.equal(extractVerdictOf({ complete: false, gaps: [], abstainReasons: ['insufficient_evidence'] }), 'abstain')
  assert.equal(extractVerdictOf({ complete: false, gaps: [], abstainReasons: [] }), 'incomplete')
  assert.equal(extractVerdictOf({ complete: false, gaps: [], abstainReasons: ['no_model'] }), 'incomplete')
})

test('top-level abstain reasons are folded into completeness', () => {
  const folded = normalizeExtractCompleteness(
    { complete: false, score: 0.4, gaps: [] },
    ['insufficient_evidence'],
  )
  assert.equal(folded.ok, true)
  assert.deepEqual(folded.completeness.abstainReasons, ['insufficient_evidence'])
  const missing = normalizeExtractCompleteness({ complete: false, score: 0.4, gaps: [] }, [])
  assert.equal(missing.ok, false)
  assert.match(missing.reason, /insufficient_evidence/)
})
