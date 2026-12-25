import { test } from 'node:test'
import assert from 'node:assert/strict'
import { associationObjectId, buildDbAssertions } from '../../contracts/src/index.js'
import { extractFp, stage } from '../src/invariants.js'
import { toRawMaterial } from '../../analyst/src/deposit.js'
import { createWikiService } from '../src/service.js'
import { createMemoryTable } from '../src/store.js'
import { codeMaterial, docMaterial } from '../src/ingest.js'

function domain() {
  const tables = new Map()
  return {
    table(name) {
      if (!tables.has(name)) tables.set(name, createMemoryTable())
      return tables.get(name)
    },
  }
}

function evidence(rowCount = 2) {
  return {
    kind: 'db.table',
    table: 'ca_fee_order',
    comment: '年费订单',
    rowCount,
    sampleRows: rowCount,
    sampleMode: 'physical-prefix',
    primaryKey: ['id'],
    indexes: [],
    declaredForeignKeys: [],
    columns: [
      {
        name: 'order_status', dataType: 'varchar(16)', nullable: false, defaultValue: null, comment: '订单状态',
        role: 'enum', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: rowCount,
        domain: { kind: 'values', values: [{ value: 'PAID', count: 1, share: 0.5 }, { value: 'CLOSED', count: 1, share: 0.5 }] },
        dictionary: true,
      },
    ],
    relations: [],
    terms: [{ term: '订单状态', column: 'order_status' }],
  }
}

async function openReview(svc, knowledgeBaseId, materialId, objectId) {
  const slug = 'relation/ca_fee_order_project_id_project_id_link'
  const body = '# project_id\n\n指向 project.id。'
  const page = {
    schemaVersion: 1, action: 'new', slug, pageType: 'relation', confidence: 0.9,
    rationale: '人工确认这层关联', evidenceRefs: [materialId], body,
  }
  const opened = await svc.decide({
    ...page,
    confidence: 0.6,
    rationale: '包含率未达到外键阈值',
    review: { reasons: ['包含率 62.0%，未达到外键阈值'], objectId, publish: page },
  }, { knowledgeBaseId, source: 'pipeline' })
  assert.equal(opened.outcome, 'proposal')
  return svc.proposals(knowledgeBaseId).find((item) => item.kind === 'review' && item.status === 'open' && item.objectId === objectId)
}

test('compile projects retrieval hits and resolve finds fields and terms', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const built = buildDbAssertions(evidence(2))
  await svc.materials.capture({
    sourceType: 'db',
    sourceRef: 'db:ds1/ca_fee_order',
    datasourceId: 1,
    knowledgeBaseId: base.id,
    content: '表文档',
    evidence: evidence(2),
    ...built,
  })
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  assert.equal(result.status, 'complete')
  assert.equal(svc.pages(base.id).length, 0)
  const resolved = svc.resolve('订单状态', { knowledgeBaseId: base.id })
  assert.ok(resolved.hits.length >= 1)
  assert.ok(resolved.hits.some((hit) => hit.facet === 'biz_label' || hit.display.includes('order_status')))
  assert.ok(resolved.generation >= 1)
  const cov = svc.coverage(base.id)
  assert.equal(cov.knowledgeBaseId, base.id)
})

test('code material compiles into enum and mapping retrieval hits', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '' })
  const material = codeMaterial({
    kind: 'code.module',
    module: 'order',
    path: 'src/order/status.ts',
    enums: [{ fqn: 'OrderStatus', members: [{ value: 'PAID', label: '已支付' }, { value: 'CLOSED', label: '已关闭' }] }],
    mappings: [{ from: 'statusCode', to: 'ca_fee_order.order_status' }],
    flows: [{ machine: 'pay', transitions: [{ from: 'INIT', to: 'PAID', trigger: 'pay' }] }],
  }, { knowledgeBaseId: base.id })
  await svc.materials.capture(material)
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  const resolved = svc.resolve('OrderStatus', { knowledgeBaseId: base.id })
  assert.ok(resolved.hits.some((hit) => hit.objectKind === 'enum' && hit.display === 'OrderStatus'))
  assert.ok(svc.resolve('已支付', { knowledgeBaseId: base.id }).hits.some((hit) => hit.facet === 'value'))
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'mapping'))
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'process' && row.title === 'pay'))
})

test('doc material compiles glossary terms into proposed concepts', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '' })
  const material = docMaterial({
    kind: 'doc.artifact',
    title: '订单术语表',
    docUri: 'docs/glossary.md',
    subtype: 'glossary',
    definitions: [{
      term: '确权',
      aliases: ['资产确权'],
      text: '核心企业确认应付责任',
      fieldHints: ['ca_fee_order.confirm_status'],
    }],
    processes: [{
      name: '融资申请',
      steps: [{ activity: '提交申请', seq: 1, role: '供应商' }, { activity: '审批', seq: 2, role: '资金方' }],
    }],
  }, { knowledgeBaseId: base.id })
  await svc.materials.capture(material)
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  const resolved = svc.resolve('确权', { knowledgeBaseId: base.id })
  assert.ok(resolved.hits.some((hit) => hit.facet === 'biz_label' && hit.caliber === 'proposed'))
  assert.ok(svc.resolve('融资申请', { knowledgeBaseId: base.id }).hits.some((hit) => hit.facet === 'process'))
  const cov = svc.coverage(base.id)
  assert.ok((cov.items ?? []).some((item) => item.severity === 'term_proposed'))
})

test('extract tools then projectTechnical then corroborate_apply promote concepts', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const built = buildDbAssertions(evidence(2))
  const captured = await svc.materials.capture({
    sourceType: 'db',
    sourceRef: 'db:ds1/ca_fee_order',
    datasourceId: 1,
    knowledgeBaseId: base.id,
    content: '表文档 订单状态',
    evidence: evidence(2),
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
    links: [{
      id: 'lnk_1',
      fromRef: 'ext_order_status',
      toRef: 'tech_col',
      predicate: 'grounds',
      support: 'direct',
      confidence: 0.8,
      evidenceAnchors: [{ assertionKey: 'column:order_status', locator: 'order_status', quote: '订单状态' }],
    }],
  })
  await svc.commitExtract(captured.id, { completeness: { complete: true, score: 0.95, gaps: [] } })
  const material = svc.materials.get(captured.id)
  assert.equal(material.extractBundle.sealed, true)
  assert.ok(material.extractBundle.nodes.some((node) => node.title === '订单状态'))

  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  const applied = await svc.applyJudgements(base.id, [{
    action: 'upsert_canonical',
    confidence: 0.9,
    evidenceAnchors: [{ assertionKey: 'column:order_status', materialId: captured.id, locator: 'ca_fee_order.order_status', quote: '表文档' }],
    object: { kind: 'concept', title: '订单状态', support: 'direct' },
  }])
  assert.equal(applied.applied, 1)
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'concept' && row.title === '订单状态'))
})

test('an entity object is recalled with objectKind entity and its title in the haystack', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/shop_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '门店订单 主键', evidence: evidence(2), ...buildDbAssertions(evidence(2)),
  })
  const applied = await svc.applyJudgements(base.id, [{
    action: 'upsert_canonical',
    confidence: 0.9,
    evidenceAnchors: [{ materialId: captured.id, ref: 'shop_order.id', locator: 'shop_order.id', quote: '主键' }],
    object: { kind: 'entity', title: '门店订单', support: 'direct', definition: '一笔成交' },
  }])
  assert.equal(applied.applied, 1)
  const hit = svc.resolve('门店订单', { knowledgeBaseId: base.id }).hits.find((row) => row.display === '门店订单')
  assert.equal(hit?.objectKind, 'entity')
  assert.match(String(hit?.haystack ?? ''), /门店订单/)
})

test('label deposit compiles into a proposed value hit and open proposal', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '' })
  const deposited = toRawMaterial({
    kind: 'label_corrected',
    field: 'ca_fee_order.order_status',
    value: 'PAIDING',
    label: '待支付',
  }, { sessionId: 'sess_1' })
  assert.equal(deposited.ok, true, deposited.reason)
  await svc.materials.capture({ ...deposited.material, knowledgeBaseId: base.id })
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  assert.ok(svc.resolve('待支付', { knowledgeBaseId: base.id }).hits.some((hit) => hit.facet === 'value'))
  assert.ok(svc.proposals(base.id).some((item) => item.kind === 'label' && item.status === 'open'))
})

test('deposit sql compiles into an accepted case hit', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const deposited = toRawMaterial({
    kind: 'sql_confirmed',
    executed: true,
    rowCount: 3,
    sql: 'SELECT order_status FROM ca_fee_order',
    question: '订单状态有哪些',
    fields: ['ca_fee_order.order_status'],
  }, { datasourceId: 1, sessionId: 'sess_1' })
  assert.equal(deposited.ok, true, deposited.reason)
  await svc.materials.capture({ ...deposited.material, knowledgeBaseId: base.id })
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  const resolved = svc.resolve('订单状态有哪些', { knowledgeBaseId: base.id })
  assert.ok(resolved.hits.some((hit) => hit.facet === 'case' && hit.caliber === 'accepted'))
  assert.ok(svc.listCanonical(base.id).some((row) => row.kind === 'case'))
})

test('profile-only refresh reprojects without requiring page decisions', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const first = evidence(2)
  const built1 = buildDbAssertions(first)
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'v1', evidence: first, ...built1,
  })
  await svc.compile({ knowledgeBaseId: base.id })
  const second = evidence(9)
  const built2 = buildDbAssertions(second)
  assert.equal(built1.structureHash, built2.structureHash)
  assert.notEqual(built1.profileHash, built2.profileHash)
  const again = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'v2-profile', evidence: second, ...built2,
  })
  assert.equal(again.created, false)
  const material = svc.materials.get(again.id)
  assert.equal(material.status, 'captured')
  const before = extractFp(material)
  const result = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(result.decided, 1)
  assert.equal(svc.materials.get(again.id).status, 'captured')
  // 画像变化只换页面正文，抽取指纹不动
  assert.equal(extractFp(svc.materials.get(again.id)), before)
  assert.equal(svc.pages(base.id).length, 0)
})

test('identical collect keeps a decided generation', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const first = evidence(2)
  const built = buildDbAssertions(first)
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'same', evidence: first, ...built,
  })
  await svc.compile({ knowledgeBaseId: base.id })
  await svc.materials.transition(captured.id, 'decided', { decisionId: 'run:test' })
  assert.equal(svc.materials.get(captured.id).status, 'decided')
  const again = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'same', evidence: first, ...built,
  })
  assert.equal(again.unchanged, true)
  assert.equal(svc.materials.get(again.id).status, 'decided')
})

test('a weak relation is not proposed, and an existing review still changes assoc caliber', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const relation = {
    kind: 'directed', fromTable: 'ca_fee_order', fromColumn: 'project_id', toTable: 'project', toColumn: 'id',
    containment: 0.62, reverseContainment: 0.2, jaccard: 0.18, fromDistinct: 30, toDistinct: 80, toUniqueness: 1,
    verdict: 'review', reason: '包含率 62.0%，未达到外键阈值',
  }
  const withReview = { ...evidence(2), relations: [relation] }
  const built = buildDbAssertions(withReview)
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '表', evidence: withReview, ...built,
  })
  await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(svc.proposals(base.id).some((item) => item.kind === 'review'), false)
  const objectId = associationObjectId(base.id, relation)
  assert.equal(svc.listCanonical(base.id).find((row) => row.id === objectId)?.caliber, 'proposed')
  const proposal = await openReview(svc, base.id, captured.id, objectId)
  assert.ok(svc.resolve('project_id', { knowledgeBaseId: base.id, facets: ['assoc'] }).hits.some((hit) => hit.caliber === 'proposed'))

  await svc.resolveProposal(proposal.id, 'accepted')
  assert.equal(svc.listCanonical(base.id).find((row) => row.id === objectId)?.caliber, 'accepted')
  assert.ok(svc.resolve('project_id', { knowledgeBaseId: base.id, facets: ['assoc'] }).hits.some((hit) => (
    hit.objectId === objectId && hit.caliber === 'accepted'
  )))
  assert.equal(svc.page(proposal.slug, base.id)?.status, 'published')

  const base2 = await svc.bases.create({ name: '拒审库', description: '', datasourceIds: [1] })
  const captured2 = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base2.id,
    content: '表', evidence: withReview, ...built,
  })
  await svc.compile({ knowledgeBaseId: base2.id })
  assert.equal(svc.proposals(base2.id).some((item) => item.kind === 'review'), false)
  const rejectedId = associationObjectId(base2.id, relation)
  const rejected = await openReview(svc, base2.id, captured2.id, rejectedId)
  await svc.resolveProposal(rejected.id, 'rejected')
  const obj = svc.listCanonical(base2.id).find((row) => row.id === rejectedId)
  // 拒绝要把对象口径降到 hypothesized，命中随之折叠成 proposed，默认检索不再返回它。
  assert.equal(obj?.caliber, 'hypothesized')
  assert.equal(obj?.reviewStatus, 'rejected')
  const hits = svc.resolve('project_id', { knowledgeBaseId: base2.id, facets: ['assoc'] }).hits
  assert.equal(hits.some((hit) => hit.objectId === rejectedId && hit.caliber === 'accepted'), false)
  assert.equal(svc.pages(base2.id).some((page) => page.slug === rejected.slug), false)
})

test('removing a knowledge base cascades pages proposals materials and projections', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const built = buildDbAssertions(evidence(2))
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '表', evidence: evidence(2), ...built,
  })
  await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(svc.pages(base.id).length, 0)
  assert.ok(svc.listMaterials(base.id).length > 0)
  assert.ok(svc.listCanonical(base.id).length > 0)
  await svc.bases.remove(base.id)
  assert.equal(svc.bases.get(base.id), undefined)
  assert.equal(svc.pages(base.id).length, 0)
  assert.equal(svc.proposals(base.id).length, 0)
  assert.equal(svc.listMaterials(base.id).length, 0)
  assert.equal(svc.listCanonical(base.id).length, 0)
  assert.deepEqual(svc.coverage(base.id).items ?? [], [])
})

test('startup orphan reconcile drops proposals for missing bases', async () => {
  const shared = domain()
  const svc = createWikiService({ domain: shared })
  const base = await svc.bases.create({ name: '临时库', description: '' })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/orphan', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'orphan', evidence: {},
  })
  const decided = await svc.decide({
    schemaVersion: 1, action: 'new', slug: 'relation/orphan_link', pageType: 'relation',
    confidence: 0.6, rationale: '采样', evidenceRefs: [captured.id], body: '# orphan\n\n待核。\n',
    review: {
      reasons: ['采样'],
      objectId: `tech_rel:${base.id}:a.id->b.id`,
      publish: {
        schemaVersion: 1, action: 'new', slug: 'relation/orphan_link', pageType: 'relation',
        confidence: 0.95, rationale: '采样', evidenceRefs: [captured.id], body: '# orphan\n\n待核。\n',
      },
    },
  }, { source: 'pipeline', decisionId: 'dec_orphan', knowledgeBaseId: base.id })
  assert.equal(decided.outcome, 'proposal')
  assert.equal(svc.proposals(base.id).length, 1)
  // 直接删 base 行模拟旧版未级联残留
  await shared.table('bases').delete(base.id)
  assert.equal(svc.proposals().filter((item) => item.knowledgeBaseId === base.id).length, 1)
  const cleaned = await svc.reconcileOrphans()
  assert.ok(cleaned.proposals >= 1)
  assert.ok(cleaned.materials >= 1)
  assert.equal(svc.proposals().filter((item) => item.knowledgeBaseId === base.id).length, 0)
  assert.equal(svc.listMaterials().filter((item) => item.knowledgeBaseId === base.id).length, 0)
})

test('re-projection keeps corroboration hits and drops only what it no longer produces', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const first = evidence(2)
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: 'v1', evidence: first, ...buildDbAssertions(first),
  })
  await svc.compile({ knowledgeBaseId: base.id })
  const tables = svc.projectTables
  const techId = `tech_col:${base.id}:ca_fee_order.order_status`
  const bizId = `biz_cpt:${base.id}:doc:status_meaning`
  await tables.canonical.put(bizId, {
    id: bizId, kind: 'concept', knowledgeBaseId: base.id, title: '状态含义',
    identity: { preferred: '状态含义' }, evidenceIds: [captured.id], caliber: 'proposed',
  })
  const groundingId = `gnd:${bizId}:means:${techId}`
  await tables.canonical.put(groundingId, {
    id: groundingId, kind: 'grounding', knowledgeBaseId: base.id, title: 'means',
    identity: { bizId, techId, predicate: 'means' }, evidenceIds: [captured.id],
    caliber: 'accepted', evidenceAnchors: [{ assertionKey: 'col:order_status' }],
  })
  await tables.retrieval.put(`hit:${groundingId}`, {
    id: `hit:${groundingId}`, facet: 'biz_label', objectKind: 'concept', objectId: groundingId,
    score: 0, display: '状态含义', aliases: [], evidenceIds: [captured.id],
    caliber: 'accepted', knowledgeBaseId: base.id,
  })
  const countGrounding = () => tables.retrieval.entries()
    .filter(([, row]) => row.objectId === groundingId).length
  assert.equal(countGrounding(), 1)

  await svc.projectTechnical({ knowledgeBaseId: base.id, materialId: captured.id })
  assert.equal(countGrounding(), 1, 'corroboration hit survives re-projection')
})

test('merge_identity refuses self-merge, cross-base merge, and missing ids', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '甲', description: '', datasourceIds: [1] })
  const other = await svc.bases.create({ name: '乙', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '订单状态', evidence: evidence(2), ...buildDbAssertions(evidence(2)),
  })
  const anchor = { materialId: captured.id, locator: 'ca_fee_order.order_status', quote: '订单状态', assertionKey: 'col:order_status' }
  const tables = svc.projectTables
  const mk = (id, kb, title) => ({
    id, kind: 'concept', knowledgeBaseId: kb, title, identity: { preferred: title },
    evidenceIds: ['raw_x'], caliber: 'proposed',
  })
  await tables.canonical.put('c1', mk('c1', base.id, '甲'))
  await tables.canonical.put('c2', mk('c2', other.id, '乙'))

  await assert.rejects(() => svc.applyJudgements(base.id, [
    { schemaVersion: 1, action: 'merge_identity', keepId: 'c1', dropId: 'c1', confidence: 0.9, rationale: '自身', evidenceAnchors: [anchor] },
  ]), /two different ids/)
  assert.ok(tables.canonical.get('c1'), 'self-merge must not delete the surviving object')

  await assert.rejects(() => svc.applyJudgements(base.id, [
    { schemaVersion: 1, action: 'merge_identity', keepId: 'c1', dropId: 'c2', confidence: 0.9, rationale: '跨库', evidenceAnchors: [anchor] },
  ]), /cannot cross knowledge bases/)
  assert.ok(tables.canonical.get('c2'), 'cross-base merge must not delete the other base object')

  await assert.rejects(() => svc.applyJudgements(base.id, [
    { schemaVersion: 1, action: 'merge_identity', keepId: 'c1', dropId: 'nope', confidence: 0.9, rationale: '缺', evidenceAnchors: [anchor] },
  ]), /is not a canonical object/)
})

test('ground refuses ids that are not canonical and leaves no orphan', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '甲', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '订单状态', evidence: evidence(2), ...buildDbAssertions(evidence(2)),
  })
  const tables = svc.projectTables
  await tables.canonical.put('biz1', {
    id: 'biz1', kind: 'concept', knowledgeBaseId: base.id, title: '概念',
    identity: { preferred: '概念' }, evidenceIds: ['raw_x'], caliber: 'proposed',
  })
  await assert.rejects(() => svc.applyJudgements(base.id, [{
    schemaVersion: 1, action: 'ground', bizId: 'biz1', predicate: 'means', techId: 'missing_col',
    confidence: 0.9, rationale: '悬空', evidenceAnchors: [{ assertionKey: 'col:x', materialId: captured.id, locator: 'ca_fee_order.order_status', quote: '订单状态' }],
  }]), /is not a canonical object/)
  assert.equal(svc.lint(base.id).identity.orphanGroundings.length, 0)
})

test('identity backfill is a dry run by default and reports what it would write', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const built = buildDbAssertions(evidence(2))
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '表', evidence: evidence(2), ...built,
  })
  await svc.compile({ knowledgeBaseId: base.id })
  const materialId = svc.listMaterials(base.id)[0].id
  await svc.decide({
    schemaVersion: 1, action: 'new', slug: 'entity/ca_fee_order', pageType: 'entity',
    confidence: 0.95, rationale: '表', evidenceRefs: [materialId], body: '# ca_fee_order\n\n年费订单。',
  }, { source: 'agent', knowledgeBaseId: base.id })
  // 模拟旧数据：清掉 subjectId 与对象回填
  const page = svc.pages(base.id)[0]
  await svc.store.pages.put(page.slug, { ...page, subjectId: undefined })
  const before = svc.pages(base.id).filter((row) => row.subjectId).length

  const preview = await svc.backfillIdentity({ knowledgeBaseId: base.id })
  assert.equal(preview.dryRun, true)
  assert.equal(preview.pagesResolved >= 1, true)
  assert.equal(svc.pages(base.id).filter((row) => row.subjectId).length, before, 'dry run writes nothing')

  const applied = await svc.backfillIdentity({ knowledgeBaseId: base.id, dryRun: false })
  assert.equal(applied.dryRun, false)
  assert.equal(svc.pages(base.id).filter((row) => row.subjectId).length >= 1, true)
  assert.equal(svc.lint(base.id).identity.missingSubject.length, 0)
})

test('reject closes the open proposal and implicit support keeps its hit', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '隐式', evidence: evidence(2), ...buildDbAssertions(evidence(2)),
  })
  const tables = svc.projectTables
  await svc.applyJudgements(base.id, [{
    action: 'upsert_canonical', confidence: 0.7,
    evidenceAnchors: [{ assertionKey: 'col:x', materialId: captured.id, locator: 'ca_fee_order.order_status', quote: '隐式' }],
    object: { id: 'biz_imp', kind: 'concept', title: '隐式', caliber: 'accepted', support: 'implicit' },
  }])
  // 隐式支撑：对象口径降到 hypothesized，命中随之折叠成 proposed，但命中本身必须写下去
  assert.equal(tables.canonical.get('biz_imp').caliber, 'hypothesized')
  const hit = [...tables.retrieval.entries()].map(([, row]) => row).find((row) => row.objectId === 'biz_imp')
  assert.ok(hit, 'an implicit support still produces a retrieval hit')
  assert.equal(hit.caliber, 'proposed')

  await tables.proposals.add({
    id: 'rv_reject_1', kind: 'review', status: 'open', objectId: 'biz_imp',
    knowledgeBaseId: base.id, slug: 'relation/x',
  })
  await svc.applyJudgements(base.id, [{
    action: 'reject', confidence: 0.8, rationale: '大概率巧合',
    evidenceAnchors: [{ assertionKey: 'col:x', materialId: 'raw_x' }], objectId: 'biz_imp',
  }])
  assert.equal(tables.proposals.get('rv_reject_1').status, 'rejected')
  assert.equal(tables.canonical.get('biz_imp').reviewStatus, 'rejected')
  assert.equal(tables.canonical.get('biz_imp').caliber, 'hypothesized')
  const after = [...tables.retrieval.entries()].map(([, row]) => row).find((row) => row.objectId === 'biz_imp')
  assert.equal(after.caliber, 'proposed', 'a rejected object leaves default search')
})

test('reject without an open proposal leaves the object untouched', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const tables = svc.projectTables
  await tables.canonical.put('biz_keep', {
    id: 'biz_keep', kind: 'concept', knowledgeBaseId: base.id, title: '保留',
    identity: { preferred: '保留' }, evidenceIds: ['raw_x'], caliber: 'proposed',
  })
  await svc.applyJudgements(base.id, [{
    action: 'reject', confidence: 0.8, rationale: '没有待审项',
    evidenceAnchors: [{ assertionKey: 'col:x', materialId: 'raw_x' }], objectId: 'biz_keep',
  }])
  // 没有开放提议可拒时，对象不该被降级
  assert.equal(tables.canonical.get('biz_keep').caliber, 'proposed')
  assert.equal(tables.canonical.get('biz_keep').reviewStatus, undefined)
})

test('slug collisions and truncation still resolve a subject', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const dict = (name) => ({
    name, dataType: 'varchar', nullable: false, comment: name, role: 'enum', dictionary: true,
    domain: { kind: 'values', values: [{ value: 'A', count: 2 }] },
  })
  const evidence = (table, columns) => ({
    kind: 'db.table', table, comment: 'T', rowCount: 2, sampleRows: 2, sampleMode: 'full',
    primaryKey: ['id'], indexes: [], declaredForeignKeys: [], columns, relations: [], terms: [],
  })
  // `a-b` 与 `a_b` 归一后撞名，第二个 slug 带 `_2`
  const colliding = evidence('t1', [dict('a-b'), dict('a_b')])
  const first = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/t1', datasourceId: 1, knowledgeBaseId: base.id,
    content: 't1', evidence: colliding, ...buildDbAssertions(colliding),
  })
  const r1 = await svc.projectTechnical({ knowledgeBaseId: base.id, materialId: first.id })
  assert.equal(r1.outcomes[0].outcome, 'projected', r1.outcomes[0].reason)

  // 超长表名会让 slug 被截断
  const longTable = `a_very_long_table_name_that_will_exceed_the_slug_limit_${'x'.repeat(90)}`
  const long = evidence(longTable, [{
    name: 'id', dataType: 'bigint', nullable: false, comment: 'ID', role: 'identifier',
    domain: { kind: 'range', min: '1', max: '2' }, dictionary: false,
  }])
  const second = await svc.materials.capture({
    sourceType: 'db', sourceRef: `db:ds1/${longTable}`, datasourceId: 1, knowledgeBaseId: base.id,
    content: longTable, evidence: long, ...buildDbAssertions(long),
  })
  const r2 = await svc.projectTechnical({ knowledgeBaseId: base.id, materialId: second.id })
  assert.equal(r2.outcomes[0].outcome, 'projected', r2.outcomes[0].reason)
  assert.equal(svc.lint(base.id).identity.missingSubject.length, 0)
})

test('a projected material without an extract fingerprint waits for re-extraction instead of looping', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '演示库', description: '', datasourceIds: [1] })
  const built = buildDbAssertions(evidence(2))
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/ca_fee_order', datasourceId: 1, knowledgeBaseId: base.id,
    content: '表', evidence: evidence(2), ...built,
  })
  // 模拟升级前的包：有旧哈希，没有 artifacts.extract；投影会留下 projection 但没有指纹
  await svc.materials.setExtractBundle(captured.id, {
    schemaVersion: 1, nodes: [], links: [], sealed: true,
    extractHash: 'f'.repeat(64),
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  })
  await svc.compile({ knowledgeBaseId: base.id })
  const material = svc.materials.get(captured.id)
  assert.equal(material.artifacts?.extract, undefined, 'projection must not invent a fingerprint')
  assert.equal(stage(material, (slug, kb) => svc.page(slug, kb), base.id), 'needs-extract')

  // 再编译一次不能重复投影同一条
  const again = await svc.compile({ knowledgeBaseId: base.id })
  assert.equal(again.decided, 0, 'a projected material without a fingerprint does not re-project')
})
