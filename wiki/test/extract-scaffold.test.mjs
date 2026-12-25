import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDbAssertions, validateExtractBundle } from '../../contracts/src/index.js'
import { buildMaterialBrief } from '../src/extract-rounds.js'
import {
  buildExtractScaffoldDelta, buildScaffoldedExtractBundle, extractBundleMatchesEvidence, shouldSkipExtractScaffold,
} from '../src/extract-scaffold.js'

function material() {
  const evidence = {
    kind: 'db.table',
    table: 'ca_fee_order',
    comment: '年费订单',
    rowCount: 6,
    sampleRows: 6,
    sampleMode: 'latest-by-primary-key',
    primaryKey: ['id'],
    indexes: [],
    declaredForeignKeys: [],
    columns: [
      {
        name: 'id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '主键',
        role: 'identifier', nullCount: 0, nonNullCount: 6, distinctCount: 6, distinctApprox: false,
        sampleRows: 6, domain: { kind: 'range', min: '1', max: '6' }, dictionary: false,
      },
      {
        name: 'order_status', dataType: 'varchar(16)', nullable: false, defaultValue: null, comment: '订单状态',
        role: 'enum', nullCount: 0, nonNullCount: 6, distinctCount: 2, distinctApprox: false, sampleRows: 6,
        domain: { kind: 'values', values: [{ value: 'PAID', count: 4, share: 0.667 }] },
        dictionary: true,
      },
      {
        name: 'company_name', dataType: 'varchar(64)', nullable: true, defaultValue: null, comment: '公司名称',
        role: 'text', nullCount: 0, nonNullCount: 6, distinctCount: 6, distinctApprox: false, sampleRows: 6,
        domain: { kind: 'range', min: 'a', max: 'f' }, dictionary: false,
      },
      {
        name: 'annual_fee', dataType: 'decimal(10,2)', nullable: true, defaultValue: null, comment: '年费',
        role: 'measure', nullCount: 0, nonNullCount: 6, distinctCount: 6, distinctApprox: false, sampleRows: 6,
        domain: { kind: 'range', min: '1.50', max: '6.50' }, dictionary: false,
      },
    ],
    relations: [{
      kind: 'directed', fromTable: 'ca_fee_order', fromColumn: 'company_id', toTable: 'ca_fee_company', toColumn: 'id',
      containment: 0.98, reverseContainment: 0.4, jaccard: 0.37, fromDistinct: 40, toDistinct: 100, toUniqueness: 1,
      verdict: 'accepted',
    }],
    terms: [],
  }
  const built = buildDbAssertions(evidence)
  return {
    id: 'raw_abc123',
    structureHash: built.structureHash,
    profileHash: built.profileHash,
    assertions: built.assertions,
    evidence,
  }
}

test('buildExtractScaffoldDelta keeps the table and declared primary key, and leaves column meanings to the model', () => {
  const { nodes, links } = buildExtractScaffoldDelta(material())
  assert.ok(nodes.some((n) => n.kind === 'domain' && n.title === 'ca_fee_order'))
  assert.ok(nodes.some((n) => n.kind === 'role' && n.title === 'id'))
  assert.equal(nodes.some((n) => n.kind === 'concept'), false)
  assert.equal(nodes.some((n) => n.kind === 'metric'), false)
  assert.equal(links.length, 1)
  assert.equal(links[0].support, 'direct')
  for (const node of nodes) {
    assert.ok(node.evidenceAnchors?.length)
  }
})

test('buildScaffoldedExtractBundle seals with no_model and validates', () => {
  const bundle = buildScaffoldedExtractBundle(material())
  assert.ok(bundle)
  assert.equal(bundle.sealed, true)
  assert.ok(bundle.completeness.abstainReasons.includes('no_model'))
  assert.match(bundle.completeness.gaps[0].detail, /rule_scaffold/)
  assert.equal(validateExtractBundle(bundle).ok, true)
})

test('shouldSkipExtractScaffold keeps a model seal and rebuilds only a scaffold', () => {
  const withVerdict = (verdict) => {
    // 端点列必须真的在 columns 里，否则脚手架锚点 `col:company_id` 无法落到断言上，
    // 这份包在证据完全没变时也会被判为不一致。
    const baseEvidence = material().evidence
    const columns = baseEvidence.columns.some((column) => column.name === 'company_id')
      ? baseEvidence.columns
      : [...baseEvidence.columns, {
        name: 'company_id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '公司',
        role: 'identifier', nullCount: 0, nonNullCount: 6, distinctCount: 6, distinctApprox: false,
        sampleRows: 6, domain: { kind: 'range', min: '1', max: '6' }, dictionary: false,
      }]
    const evidence = {
      ...baseEvidence,
      columns,
      relations: [{ kind: 'directed', fromTable: 'ca_fee_order', fromColumn: 'company_id', toTable: 'ca_fee_company', toColumn: 'id',
        containment: 0.98, reverseContainment: 0.4, jaccard: 0.37, fromDistinct: 40, toDistinct: 100, toUniqueness: 1,
        verdict }],
    }
    const built = buildDbAssertions(evidence)
    return { ...material(), evidence, assertions: built.assertions, structureHash: built.structureHash, profileHash: built.profileHash }
  }
  const sealed = (base) => {
    const delta = buildExtractScaffoldDelta(base)
    return {
      ...base,
      extractBundle: {
        sealed: true,
        nodes: [
          ...delta.nodes.map((node) => ({ ...node, origin: 'scaffold' })),
          { id: 'model:n1', origin: 'model', evidenceAnchors: [{ assertionKey: 'col:id' }] },
        ],
        links: delta.links.map((link) => ({ ...link, origin: 'scaffold' })),
        completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
      },
    }
  }

  assert.equal(shouldSkipExtractScaffold(material()), false, 'an unsealed material always scaffolds')

  // 证据没变、锚点仍可解析：保留，避免覆盖已完成的深挖
  assert.equal(shouldSkipExtractScaffold(sealed(withVerdict('accepted'))), true)

  // 判定变了，模型节点还在：骨架不再盖回
  const rebuiltForAccepted = sealed(withVerdict('accepted'))
  assert.equal(
    shouldSkipExtractScaffold({ ...rebuiltForAccepted, evidence: withVerdict('review').evidence,
      assertions: withVerdict('review').assertions }),
    true,
    'model nodes stay even when the scaffold fingerprint no longer matches',
  )

  // 锚点指向已消失的断言：模型节点仍不让骨架盖回，过期由抽取指纹判断
  const gone = sealed(withVerdict('accepted'))
  gone.extractBundle = {
    ...gone.extractBundle,
    nodes: [{ id: 'model:n1', origin: 'model', evidenceAnchors: [{ assertionKey: 'col:gone' }] }],
  }
  assert.equal(shouldSkipExtractScaffold(gone), true)

  // 脚手架封印按当前证据重建，不保留旧版本
  const scaffolded = sealed(withVerdict('accepted'))
  scaffolded.extractBundle = {
    ...scaffolded.extractBundle,
    nodes: scaffolded.extractBundle.nodes.filter((node) => node.origin === 'scaffold'),
    completeness: { complete: false, score: 0, gaps: [], abstainReasons: ['no_model'] },
  }
  assert.equal(shouldSkipExtractScaffold(scaffolded), false)
})

test('buildMaterialBrief returns the body and every assertion kind', () => {
  const content = '模块路径 src/order.ts\n枚举 OrderStatus'
  const brief = buildMaterialBrief({
    id: 'raw_code01',
    sourceType: 'code',
    sourceRef: 'code:order',
    content,
    assertions: [
      { key: 'module', kind: 'module', stance: 'observed', payload: { module: 'order', path: 'src/order.ts' } },
      { key: 'enum:OrderStatus', kind: 'enum', stance: 'observed', payload: { fqn: 'OrderStatus' } },
      { key: 'def:订单', kind: 'definition', stance: 'rejected', payload: { term: '订单', text: '一笔年费' } },
    ],
  })
  assert.equal(brief.sourceType, 'code')
  assert.equal(brief.content, content)
  assert.equal(brief.contentTruncated, false)
  assert.equal(brief.assertions.length, 3)
  assert.equal(brief.assertions[2].stance, 'rejected')
  assert.match(brief.assertions[0].summary, /order/)
  assert.deepEqual(brief.windows, { countedAt: null, sampledAt: null, measuredAt: null, domainAt: null, profileAt: null })
})

test('an upgrade-era bundle without origin is still checked against the scaffold for its verdict', () => {
  const withVerdict = (verdict) => {
    const baseEvidence = material().evidence
    const columns = baseEvidence.columns.some((column) => column.name === 'company_id')
      ? baseEvidence.columns
      : [...baseEvidence.columns, {
        name: 'company_id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '公司',
        role: 'identifier', nullCount: 0, nonNullCount: 6, distinctCount: 6, distinctApprox: false,
        sampleRows: 6, domain: { kind: 'range', min: '1', max: '6' }, dictionary: false,
      }]
    const evidence = {
      ...baseEvidence,
      columns,
      relations: [{
        kind: 'directed', fromTable: 'ca_fee_order', fromColumn: 'company_id', toTable: 'ca_fee_company', toColumn: 'id',
        containment: 0.98, reverseContainment: 0.4, jaccard: 0.37, fromDistinct: 40, toDistinct: 100, toUniqueness: 1,
        verdict,
      }],
    }
    const built = buildDbAssertions(evidence)
    return { ...material(), evidence, assertions: built.assertions, structureHash: built.structureHash, profileHash: built.profileHash }
  }
  // 升级前的包：节点和边都没有 origin
  const strip = (value) => {
    const { origin, ...rest } = value
    return rest
  }
  const legacyBundle = (base) => {
    const delta = buildExtractScaffoldDelta(base)
    return {
      schemaVersion: 1,
      sealed: true,
      nodes: delta.nodes.map(strip),
      links: delta.links.map(strip),
      completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
      extractHash: 'f'.repeat(64),
    }
  }

  const builtForReview = withVerdict('review')
  const bundle = legacyBundle(builtForReview)
  assert.equal(extractBundleMatchesEvidence({ ...builtForReview, extractBundle: bundle }), true)
  // 判定变了，锚点 key 一个没变：没有 origin 也不能跳过脚手架比对
  assert.equal(
    extractBundleMatchesEvidence({ ...withVerdict('accepted'), extractBundle: bundle }),
    false,
    'a verdict change must invalidate an origin-less bundle',
  )
})

test('a pure model bundle without origin is checked by anchors, not by the scaffold', () => {
  const base = material()
  const bundle = (anchors) => ({
    schemaVersion: 1, sealed: true, links: [],
    nodes: [{ id: 'n1', evidenceAnchors: anchors }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  })
  assert.equal(extractBundleMatchesEvidence({ ...base, extractBundle: bundle([{ materialId: 'raw_abc123', ref: 't' }]) }), true)
  assert.equal(extractBundleMatchesEvidence({ ...base, extractBundle: bundle([{ assertionKey: 'col:gone' }]) }), false)
})
