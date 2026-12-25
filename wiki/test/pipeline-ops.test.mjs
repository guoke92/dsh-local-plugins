import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDbAssertions } from '../../contracts/src/index.js'
import { createWikiService } from '../src/service.js'
import { createMemoryTable } from '../src/store.js'
import {
  appendExtractSection, commitExtractDelta, sealExtractBundle, sealNoModelExtract,
} from '../src/pipeline-ops.js'
import { extractArtifactHash, extractFp, stage } from '../src/invariants.js'
import { settleRound } from '../src/settle.js'

function domain() {
  const tables = new Map()
  return {
    table(name) {
      if (!tables.has(name)) tables.set(name, createMemoryTable())
      return tables.get(name)
    },
  }
}

function evidence() {
  return {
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
}

test('commitExtractDelta merges validated nodes and sealExtractBundle seals', () => {
  const material = {
    id: 'raw_abc123',
    structureHash: 'a'.repeat(64),
    profileHash: 'b'.repeat(64),
    assertions: [{ kind: 'column', key: 'column:order_status', payload: { name: 'order_status' } }],
    evidence: { kind: 'db.table', table: 'ca_fee_order' },
  }
  const { bundle, addedNodes } = commitExtractDelta(material, {
    nodes: [{
      id: 'ext_status',
      kind: 'concept',
      title: '订单状态',
      support: 'direct',
      confidence: 0.9,
      evidenceAnchors: [{ assertionKey: 'column:order_status' }],
    }],
    roundIndex: 1,
    completeness: { complete: false, score: 0.4, gaps: [] },
  })
  assert.equal(addedNodes, 1)
  assert.equal(bundle.nodes.length, 1)
  const sealed = sealExtractBundle({ ...material, extractBundle: bundle }, {
    complete: true, score: 0.95, gaps: [],
  })
  assert.equal(sealed.sealed, true)
  assert.equal(sealed.completeness.complete, true)
})

test('evidence abstain finishes a collect and a no_model seal does not', () => {
  const row = (completeness) => ({ id: 'raw_abc123', extractBundle: { sealed: true, nodes: [], links: [], completeness } })
  const abstained = settleRound({
    kind: 'collect',
    materials: [row({ complete: false, score: 0.2, gaps: [], abstainReasons: ['insufficient_evidence'] })],
  })
  assert.equal(abstained.ok, true)
  const scaffold = settleRound({
    kind: 'collect',
    materials: [row({ complete: false, score: 0.2, gaps: [], abstainReasons: ['no_model'] })],
  })
  assert.equal(scaffold.ok, false)
  assert.match(scaffold.reasons.join(' '), /尚未收工/)
})

test('sealNoModelExtract marks abstainReasons', () => {
  const sealed = sealNoModelExtract({
    id: 'raw_abc123',
    structureHash: 'a'.repeat(64),
    profileHash: 'b'.repeat(64),
    assertions: [],
    evidence: { table: 't' },
  })
  assert.equal(sealed.sealed, true)
  assert.ok(sealed.completeness.abstainReasons.includes('no_model'))
})

test('service projectTechnical and applyJudgements write without host corroborate loop', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const built = buildDbAssertions(evidence())
  const captured = await svc.materials.capture({
    sourceType: 'db',
    sourceRef: 'db:ds1/ca_fee_order',
    datasourceId: 1,
    knowledgeBaseId: base.id,
    content: '表文档 订单状态',
    evidence: evidence(),
    ...built,
  })
  await svc.commitExtract(captured.id, {
    nodes: [{
      id: 'ext_order_status',
      kind: 'concept',
      title: '订单状态',
      support: 'direct',
      confidence: 0.9,
      evidenceAnchors: [{ assertionKey: 'column:order_status', materialId: captured.id, locator: 'order_status', quote: '订单状态' }],
    }],
  })
  await svc.commitExtract(captured.id, { completeness: { complete: true, score: 1, gaps: [] } })
  const projected = await svc.projectTechnical({ knowledgeBaseId: base.id })
  assert.equal(projected.decided, 1)
  assert.equal(svc.materials.get(captured.id).status, 'captured')
  assert.equal(svc.pages(base.id).length, 0)
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'table'))
  const applied = await svc.applyJudgements(base.id, [{
    action: 'upsert_canonical',
    confidence: 0.9,
    evidenceAnchors: [{ assertionKey: 'column:order_status', materialId: captured.id, locator: 'ca_fee_order.order_status', quote: '表文档' }],
    object: { kind: 'concept', title: '订单状态', caliber: 'accepted', support: 'direct' },
  }])
  assert.equal(applied.applied, 1)
  assert.equal(svc.listCanonical(base.id).find((row) => row.kind === 'concept' && row.title === '订单状态').caliber, 'accepted')
  assert.equal(svc.listCanonical(base.id).some((row) => row.kind === 'term'), false)
})

test('reject extract commit without valid anchors still requires contract shape', () => {
  assert.throws(() => sealExtractBundle({
    id: 'raw_abc123',
    structureHash: 'a'.repeat(64),
    profileHash: 'b'.repeat(64),
    assertions: [],
    evidence: {},
  }, { complete: true }), /completeness invalid/)
})

test('a decided material re-projects instead of throwing, and a failed projection records the reason', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1,
    knowledgeBaseId: base.id, content: '第一版 订单状态', evidence: evidence(), ...buildDbAssertions(evidence()),
  })
  await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(svc.materials.get(captured.id).status, 'captured')

  const again = await svc.projectTechnical({ knowledgeBaseId: base.id, materialId: captured.id })
  assert.equal(again.outcomes[0].outcome, 'projected')
  assert.equal(svc.materials.get(captured.id).status, 'captured')

  // 失败路径要如实写下状态，不能因为迁移表抛错而把错误留在 decided
  await svc.materials.transition(captured.id, 'failed', { failureReason: '重投影失败' })
  assert.equal(svc.materials.get(captured.id).status, 'failed')
  assert.equal(svc.materials.get(captured.id).failureReason, '重投影失败')
})

test('an invalid extract delta is rejected as a whole instead of being silently dropped', async () => {
  const svc = createWikiService({ domain: domain() })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1,
    content: '第一版 订单状态', evidence: evidence(), ...buildDbAssertions(evidence()),
  })
  assert.throws(() => commitExtractDelta(svc.materials.get(captured.id), {
    nodes: [
      { id: 'n1', kind: 'concept', title: '订单状态', support: 'direct', confidence: 0.8, evidenceAnchors: [{ ref: 'unknown' }] },
      { id: 'n2', kind: 'not-a-kind', title: '坏节点', support: 'direct', confidence: 0.8, evidenceAnchors: [{ assertionKey: 'col:order_status', locator: 'order_status', quote: '订单状态' }] },
    ],
    links: [{ id: 'l1', fromRef: 'n1', toRef: 'n2' }],
  }), /extract delta rejected: \d+ problem\(s\) across 3 item\(s\)/)

  const good = commitExtractDelta(svc.materials.get(captured.id), {
    nodes: [{ id: 'n3', kind: 'concept', title: '订单状态', support: 'direct', confidence: 0.8, evidenceAnchors: [{ assertionKey: 'col:order_status', locator: 'order_status', quote: '订单状态' }] }],
    links: [],
    roundIndex: 1,
  })
  assert.equal(good.addedNodes, 1)
  assert.equal(good.bundle.nodes.find((node) => node.id === 'n3').origin, 'model')
})

test('a finished extract stays open for a later correction', async () => {
  const svc = createWikiService({ domain: domain() })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1,
    content: '第一版 订单状态', evidence: evidence(), ...buildDbAssertions(evidence()),
  })
  await svc.scaffoldExtract([captured.id])
  const scaffolded = svc.materials.get(captured.id)
  assert.equal(scaffolded.extractBundle.completeness.abstainReasons.includes('no_model'), true)
  assert.equal(scaffolded.extractBundle.nodes.every((node) => node.origin === 'scaffold'), true)

  const first = await svc.commitExtract(captured.id, {
    nodes: [{ id: 'n3', kind: 'concept', title: '首个', support: 'direct', confidence: 0.8, evidenceAnchors: [{ assertionKey: 'col:order_status', locator: 'order_status', quote: '订单状态' }] }],
    roundIndex: 1,
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  })
  assert.equal(first.addedNodes, 1)
  assert.equal(svc.materials.get(captured.id).extractBundle.sealed, true)

  const again = await svc.commitExtract(captured.id, {
    nodes: [{ id: 'n4', kind: 'concept', title: '再次', support: 'direct', confidence: 0.8, evidenceAnchors: [{ assertionKey: 'col:order_status', locator: 'order_status', quote: '订单状态' }] }],
    roundIndex: 2,
  })
  assert.equal(again.addedNodes, 1)
  assert.equal(svc.materials.get(captured.id).extractBundle.completeness.complete, true)
})

test('appending the extract section twice keeps exactly one section', () => {
  const body = '# t\n\n表总行数 2。\n'
  const bundle = {
    nodes: [{ id: 'n1', kind: 'concept', title: '订单状态' }],
    completeness: { complete: true, score: 0.9, abstainReasons: [] },
  }
  const once = appendExtractSection(body, bundle)
  const twice = appendExtractSection(once, bundle)
  assert.equal((twice.match(/^## 抽取$/gm) ?? []).length, 1)
  assert.equal(twice, once)
})

test('the model sees per-item reasons when an extract delta is rejected', async () => {
  const svc = createWikiService({ domain: domain() })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1,
    content: '第一版 订单状态', evidence: evidence(), ...buildDbAssertions(evidence()),
  })
  let error
  try {
    await svc.commitExtract(captured.id, { links: [{ id: 'l1', fromRef: 'a', toRef: 'b' }] })
  } catch (err) {
    error = err
  }
  assert.ok(error)
  assert.equal(Array.isArray(error.rejected), true)
  assert.match(error.message, /extract delta rejected/)
  assert.equal(error.rejected[0].kind, 'link')
  assert.equal(error.rejected[0].errors.some((msg) => /predicate/.test(msg)), true)
})

test('the panel order L0 → scaffold → lead commit → seal converges in one compile', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1,
    knowledgeBaseId: base.id, content: '第一版 订单状态', evidence: evidence(), ...buildDbAssertions(evidence()),
  })
  await svc.scaffoldExtract([captured.id])
  // lead 的第一步就是提交：脚手架封印不能挡住它
  await svc.commitExtract(captured.id, {
    nodes: [{ id: 'n1', kind: 'concept', title: '订单状态', support: 'direct', confidence: 0.8, evidenceAnchors: [{ assertionKey: 'col:order_status', locator: 'order_status', quote: '订单状态' }] }],
    roundIndex: 1,
  })
  await svc.commitExtract(captured.id, { completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] } })

  const first = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(first.decided, 1)
  const settled = svc.materials.get(captured.id)
  assert.equal(settled.artifacts.extract.hash, settled.artifacts.projection.extractHash)

  assert.equal(svc.pages(base.id).length, 0)
  const second = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(second.decided, 0, 'a settled material is not re-projected')
})

test('a decided material recaptured unchanged, then re-verdicted, is not stamped as fresh', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  // 端点列必须真的出现在 columns 里：否则脚手架锚点落空，这条测试就会用错原因通过。
  const evidenceWith = (verdict) => {
    const table = evidence()
    const columns = table.columns.some((column) => column.name === 'project_id')
      ? table.columns
      : [...table.columns, {
        name: 'project_id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '项目',
        role: 'identifier', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false,
        sampleRows: 2, domain: { kind: 'range', min: '1', max: '2' }, dictionary: false,
      }]
    return {
      ...table,
      columns,
      relations: [{
        kind: 'directed', fromTable: 'ca_fee_order', fromColumn: 'project_id', toTable: 'project', toColumn: 'id',
        containment: 0.97, reverseContainment: 0.2, jaccard: 0.3, fromDistinct: 30, toDistinct: 80,
        fromUniqueness: 0.5, toUniqueness: 1, fromRows: 2, toRows: 2, verdict,
      }],
    }
  }
  const captureWith = async (verdict) => {
    const table = evidenceWith(verdict)
    return svc.materials.capture({
      sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1,
      knowledgeBaseId: base.id, content: '同一份正文 订单状态', evidence: table, ...buildDbAssertions(table),
    })
  }

  const captured = await captureWith('review')
  await svc.scaffoldExtract([captured.id])
  const endpointOf = (material) => material.extractBundle.nodes.find((node) => node.id.includes('project.id'))

  // 1) 一次完整深挖后编译，端点来自 review 判定
  await svc.commitExtract(captured.id, {
    nodes: [{ id: 'n1', kind: 'concept', title: '订单状态', support: 'direct', confidence: 0.8, evidenceAnchors: [{ assertionKey: 'col:order_status', locator: 'order_status', quote: '订单状态' }] }],
    roundIndex: 1,
  })
  await svc.commitExtract(captured.id, { completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] } })
  await svc.compile({ knowledgeBaseId: base.id })
  await svc.materials.transition(captured.id, 'decided', { decisionId: 'run:test' })
  const settled = svc.materials.get(captured.id)
  assert.equal(stage(settled, (slug, kb) => svc.page(slug, kb), base.id), 'settled')
  assert.equal(endpointOf(settled).support, 'indirect')
  assert.equal(settled.artifacts.extract.fp, extractFp(settled))

  // 2) 原样再采集：输入没变，代际和抽取都留着
  await captureWith('review')
  const kept = svc.materials.get(captured.id)
  assert.equal(kept.status, 'decided')
  assert.equal(kept.artifacts.extract.fp, extractFp(kept))
  assert.ok(kept.extractBundle, 'the bundle survives an unchanged recapture')

  // 3) 只改判定：证据写回库里，模型节点留下，收工结论过期
  await captureWith('accepted')
  const drifted = svc.materials.get(captured.id)
  assert.equal(drifted.evidence.relations[0].verdict, 'accepted', 'the new evidence reaches the stored material')
  assert.ok(drifted.extractBundle, 'model nodes stay after the evidence changes')
  assert.equal(drifted.extractBundle.nodes.some((node) => node.id === 'n1'), true)
  assert.equal(drifted.extractBundle.completeness.complete, false)
  assert.equal(drifted.artifacts?.extract, undefined)
  assert.equal(endpointOf(settled).support, 'indirect', 'the old endpoint cannot silently become direct')

  // 4) 已有模型节点时，骨架不再整包盖回
  const scaffolded = await svc.scaffoldExtract([captured.id])
  assert.deepEqual(scaffolded.skipped, [captured.id], 'model nodes block a scaffold rebuild')
  assert.equal(svc.materials.get(captured.id).extractBundle.nodes.some((node) => node.id === 'n1'), true)

  // 5) 真正投影库里的这条原料，结论不能是「盖成新鲜」
  await svc.commitExtract(captured.id, { completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] } })
  const result = await svc.projectTechnical({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  const done = svc.materials.get(captured.id)
  assert.notEqual(done.artifacts.extract.legacy, true, 'it was re-extracted, not stamped as a legacy package')
  assert.equal(stage(done, (slug, kb) => svc.page(slug, kb), base.id), 'settled')

  // 6) 过期的包不许被盖章：settled 的包是按 review 建的，换成 accepted 证据后
  //    `stampLegacyExtract` 必须拒绝，否则缺掉的端点会被永久判为已深挖。
  const { stampLegacyExtract } = await import('../src/invariants.js')
  const { extractBundleMatchesEvidence } = await import('../src/extract-scaffold.js')
  const accepted = evidenceWith('accepted')
  const stalePackage = {
    ...settled,
    artifacts: undefined,
    evidence: accepted,
    assertions: buildDbAssertions(accepted).assertions,
  }
  assert.equal(extractBundleMatchesEvidence(stalePackage), true, 'model anchors still resolve after a verdict change')
  assert.equal(stampLegacyExtract(stalePackage, () => false), null)
  // 证据一致时仍然允许盖章，避免误伤升级路径
  const same = { ...settled, artifacts: undefined }
  assert.equal(extractBundleMatchesEvidence(same), true)
  assert.ok(stampLegacyExtract(same, extractBundleMatchesEvidence), 'a current legacy package still gets stamped')
})

test('stamping a legacy package requires a consistency checker and a matching bundle', async () => {
  const { stampLegacyExtract, extractArtifactHash } = await import('../src/invariants.js')
  const { extractBundleMatchesEvidence } = await import('../src/extract-scaffold.js')
  const built = buildDbAssertions(evidence())
  const base = {
    schemaVersion: 1, id: 'raw_legacy9', sourceType: 'db', sourceRef: 'db:ds1/x', datasourceId: 1,
    knowledgeBaseId: 'kb', content: 'c', contentHash: 'a'.repeat(64), evidence: evidence(),
    status: 'decided', decisionId: 'd', createdAt: 'T', updatedAt: 'T',
    assertions: built.assertions, structureHash: built.structureHash, profileHash: built.profileHash,
    extractBundle: {
      schemaVersion: 1, sealed: true, nodes: [], links: [],
      completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
      extractHash: 'f'.repeat(64),
    },
  }
  assert.ok(extractArtifactHash(base.extractBundle))
  // 缺核对函数：不盖章（注释与实现一致）
  assert.equal(stampLegacyExtract(base), null)
  // 核对函数说一致：盖章
  assert.ok(stampLegacyExtract(base, () => true))
  // 核对函数说不一致：不盖章
  assert.equal(stampLegacyExtract(base, () => false), null)
  // 空节点包没有可核对的产物，按「无产物即无过期」处理；锚点为空自然通过
  assert.equal(extractBundleMatchesEvidence(base), true)
})

test('a retracted relation leaves the index and writes no page', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const table = {
    ...evidence(),
    relations: [{
      kind: 'directed', fromTable: 'ca_fee_order', fromColumn: 'company_id', toTable: 'ca_fee_company', toColumn: 'id',
      containment: 0.98, reverseContainment: 0.4, jaccard: 0.37, fromDistinct: 40, toDistinct: 100, toUniqueness: 1,
      verdict: 'accepted',
    }],
  }
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '推断关系 company_id → ca_fee_company.id',
    evidence: table, ...buildDbAssertions(table),
  })
  await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(svc.pages(base.id).length, 0)
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'association'))
  await svc.correctAssertions(captured.id, [{
    key: 'assoc:ca_fee_order.company_id->ca_fee_company.id',
    reason: '列并不存在',
    locator: 'ca_fee_order.company_id',
    quote: 'company_id → ca_fee_company.id',
  }])
  await svc.projectTechnical({ knowledgeBaseId: base.id, materialId: captured.id })
  assert.equal(svc.pages(base.id).length, 0)
  assert.equal(svc.listCanonical(base.id).some((row) => row.kind === 'association'), false)
})

test('compile settlement covers each finished material or records a gap', () => {
  const finished = (id) => ({
    id, status: 'decided', extractBundle: { nodes: [], links: [], completeness: { complete: true, score: 1, gaps: [] } },
  })
  const missed = settleRound({
    kind: 'compile',
    materials: [finished('raw_aaa111'), finished('raw_bbb222')],
    addressed: ['raw_aaa111'],
  })
  assert.equal(missed.ok, false)
  assert.match(missed.reasons.join(' '), /没有被对齐/)
  const covered = settleRound({
    kind: 'compile',
    materials: [finished('raw_aaa111'), finished('raw_bbb222')],
    addressed: ['raw_aaa111'],
    gaps: ['raw_bbb222'],
  })
  assert.equal(covered.ok, true)
  const abstained = settleRound({
    kind: 'compile',
    materials: [{ id: 'raw_aaa111', extractBundle: { completeness: { complete: false, score: 0.2, gaps: [], abstainReasons: ['insufficient_evidence'] } } }],
    notedGap: true,
  })
  assert.equal(abstained.ok, true)
})
