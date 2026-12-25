import { test } from 'node:test'
import assert from 'node:assert/strict'
import { profileNamedColumn } from '../src/profile-column.js'
import { inspectCollect } from '../src/collect-check.js'
import { extractFresh, extractFp } from '../src/invariants.js'
import { measurementQuote, overlapStats, renderDbTable } from '@local/contracts'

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

test('a named column profile records full-table null rate, cardinality and selectivity', async () => {
  const row = material(column('org_ref', { dataType: 'unknown' }))
  const svc = service(row)
  const read = await profileNamedColumn(svc, {
    readColumnPresence: async () => ({ nonNull: 4, distinct: 2 }),
    readColumnDomain: async () => { throw new Error('profile must not list values') },
  }, 'kb', { table: 'shop_flow', column: 'org_ref', datasourceId: 1 })
  assert.equal(read.ok, true)
  assert.equal(read.nonNull, 4)
  assert.equal(read.distinct, 2)
  assert.equal(read.nullRate, 2 / 6)
  assert.equal(read.selectivity, 0.5)
  assert.equal(read.caliber, 'distinct')
  const saved = svc.stored()
  const org = saved.evidence.columns.find((item) => item.name === 'org_ref')
  assert.equal(org.profile.nonNull, 4)
  assert.equal(org.nonNullCount, 0)
  assert.match(saved.content, /## 列统计/)
  assert.match(saved.content, /\| org_ref \| 4 \| 2 \|/)
  assert.match(saved.content, /空值率、基数和区分度按采样行计算/)
  assert.equal(renderDbTable(saved.evidence).includes('## 列统计'), true)
})

test('collect inspect closes an empty sample after a column profile', () => {
  const row = {
    id: 'raw_flow', sourceRef: 'db:ds1/shop_flow', sourceType: 'db', datasourceId: 1,
    extractBundle: {
      completeness: { complete: true, gaps: [], abstainReasons: [] },
      nodes: [{ title: '流水机构', definition: '机构列在采样窗口为空', evidenceAnchors: [{ quote: 'org_ref' }] }],
    },
    evidence: {
      kind: 'db.table', table: 'shop_flow', rowCount: 6, rowCountKnown: true, sampleRows: 2,
      columns: [{
        name: 'org_ref', dataType: 'unknown', nonNullCount: 0,
        profile: { caliber: 'distinct', nonNull: 4, distinct: 2, nullRate: 2 / 6, selectivity: 0.5 },
      }],
      relations: [],
    },
  }
  const checked = inspectCollect({}, { steps: [], fence: ['shop_flow'] }, [row])
  assert.equal(checked.findings.some((item) => item.code === 'empty_sample_unconfirmed'), false)
})

test('a column profile after the extract seal makes the extract stale', () => {
  const materialRow = {
    evidence: {
      table: 'shop_flow',
      columns: [{ name: 'org_ref', profileAt: '2026-12-25T02:00:00.000Z', profile: { caliber: 'distinct', nonNull: 4, distinct: 2 } }],
    },
    artifacts: { extract: { fp: 'pending', sealedAt: '2026-12-25T01:00:00.000Z' } },
  }
  materialRow.artifacts.extract.fp = extractFp(materialRow)
  assert.equal(extractFresh(materialRow), false)
  materialRow.artifacts.extract.sealedAt = '2026-12-25T03:00:00.000Z'
  assert.equal(extractFresh(materialRow), true)
})

test('a full-table measurement quote includes containment and jaccard', () => {
  const rel = {
    fromTable: 'shop_flow', fromColumn: 'org_ref', toTable: 'shop_org', toColumn: 'id',
    hits: 2, sampleSize: 2, sourceDistinct: 2, targetDistinct: 4, capped: false, caliber: 'distinct',
  }
  const stats = overlapStats(rel)
  assert.equal(stats.containment, 1)
  assert.equal(stats.reverseContainment, 0.5)
  assert.equal(stats.jaccard, 0.5)
  assert.match(measurementQuote(rel), /包含率 100\.0%，反向包含率 50\.0%，Jaccard 0\.50/)
  assert.equal(overlapStats({ ...rel, caliber: 'sample', capped: true, sourceDistinct: null }), null)
})
