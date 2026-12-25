import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectCompile, unsettledCandidates } from '../src/compile-check.js'
import { inspectCollect } from '../src/collect-check.js'
import { finishVerdict } from '../src/run-ledger.js'
import { extractFp, needsCompileBatch } from '../src/invariants.js'

function compileTask(pages, materials, extra = {}) {
  return {
    steps: pages.map((page, index) => ({
      id: `s${index + 1}`,
      seq: index + 1,
      tool: 'wiki_apply_decision',
      status: 'ok',
      wrote: { ref: page.slug, action: 'published' },
    })),
    scopePages: [],
    scopeMaterials: materials,
    ...extra,
  }
}

test('pass_check refuses a sample domain written as a complete value list', () => {
  const order = {
    id: 'raw_order', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_order',
    evidence: {
      table: 'shop.shop_order', rowCount: 40, rowCountKnown: true, sampleRows: 20, sampleTruncated: true,
      columns: [{
        name: 'order_status',
        comment: '订单状态',
        distinctApprox: true,
        domain: { kind: 'values', caliber: 'sample', values: [{ value: 'PAID', count: 12 }, { value: 'OPEN', count: 8 }] },
      }],
      relations: [],
    },
  }
  const pages = [{
    slug: 'concept/order_status', status: 'published', subjectId: 'biz_status', pageType: 'concept',
    published: { body: '订单状态取值 PAID、OPEN', sources: ['raw_order'] },
  }]
  const objects = [
    { id: 'biz_status', kind: 'concept', title: '订单状态', evidenceIds: ['raw_order'] },
    { id: 't_order', kind: 'table', identity: { table: 'shop.shop_order' } },
    { id: 'g_status', kind: 'grounding', identity: { bizId: 'biz_status', techId: 't_order' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects, listMaterials: () => [order] }
  const refused = inspectCompile(svc, compileTask(pages, [order]), 'kb')
  assert.equal(refused.ok, false)
  assert.equal(refused.findings.some((item) => item.code === 'domain_overclaim'), true)
  assert.equal(refused.findings.find((item) => item.code === 'domain_overclaim').next.includes('wiki_collect_more'), true)
  pages[0].published.body = '采样窗口里的订单状态取值 PAID、OPEN'
  assert.equal(inspectCompile(svc, compileTask(pages, [order]), 'kb').ok, true)
  pages[0].published.body = '采样窗口里的订单状态取值 PAID、OPEN。全表取值也是 PAID、OPEN'
  assert.equal(inspectCompile(svc, compileTask(pages, [order]), 'kb').findings.some((item) => item.code === 'domain_overclaim'), true)
  order.evidence.sampleRows = 40
  order.evidence.sampleTruncated = false
  order.evidence.columns[0].distinctApprox = false
  order.evidence.columns[0].domain = { kind: 'values', caliber: 'distinct', values: [{ value: 'PAID', count: 24 }, { value: 'OPEN', count: 16 }] }
  pages[0].published.body = '订单状态取值 PAID、OPEN'
  assert.equal(inspectCompile(svc, compileTask(pages, [order]), 'kb').findings.some((item) => item.code === 'domain_overclaim'), false)
})

test('pass_check refuses a sample-caliber measurement written as a full-table conclusion', () => {
  const conversation = {
    id: 'raw_conv', sourceType: 'db', datasourceId: 8, sourceRef: 'db:ds8/thread',
    evidence: {
      table: 'learn.thread', rowCount: 20, rowCountKnown: true, sampleRows: 8,
      columns: [{ name: 'child_code', role: 'text' }, { name: 'parent_code', role: 'text' }],
      relations: [{
        fromTable: 'learn.thread', fromColumn: 'child_code', toTable: 'learn.thread', toColumn: 'parent_code',
        hits: 8, sampleSize: 8, verdict: 'review', caliber: 'sample',
      }],
    },
  }
  const pages = [{
    slug: 'entity/thread', status: 'published', subjectId: 't_thread', pageType: 'entity',
    published: { body: 'child_code 与 parent_code 全表都对得上', sources: ['raw_conv'] },
  }]
  const objects = [{ id: 't_thread', kind: 'table', identity: { table: 'learn.thread' }, refs: { pageSlug: 'entity/thread' } }]
  const svc = { pages: () => pages, listCanonical: () => objects, listMaterials: () => [conversation] }
  const refused = inspectCompile(svc, compileTask(pages, [conversation]), 'kb')
  assert.equal(refused.ok, false)
  assert.equal(refused.findings.some((item) => item.code === 'caliber_overclaim'), true)
  pages[0].published.body = '采样窗口里 child_code 与 parent_code 对得上'
  assert.equal(inspectCompile(svc, compileTask(pages, [conversation]), 'kb').ok, true)
})

test('inspect reports an unresolved cross-source mention without naming a column pair', () => {
  const user = {
    id: 'raw_user', sourceType: 'db', datasourceId: 7, sourceRef: 'db:ds7/shop_user',
    evidence: { table: 'shop.shop_user', rowCount: 2, rowCountKnown: true, sampleRows: 2, relations: [] },
  }
  const thread = {
    id: 'raw_thread', sourceType: 'db', datasourceId: 8, sourceRef: 'db:ds8/shop_thread',
    evidence: { table: 'learn.shop_thread', rowCount: 2, rowCountKnown: true, sampleRows: 2, relations: [] },
  }
  const pages = [
    { slug: 'entity/shop_user', status: 'published', subjectId: 't_user', pageType: 'entity', published: { body: '用户', sources: ['raw_user'] } },
    { slug: 'entity/shop_thread', status: 'published', subjectId: 't_thread', pageType: 'entity', published: { body: '会话提到 shop_user', sources: ['raw_thread'] } },
  ]
  const objects = [
    { id: 't_user', kind: 'table', identity: { table: 'shop.shop_user' }, refs: { pageSlug: 'entity/shop_user' } },
    { id: 't_thread', kind: 'table', identity: { table: 'learn.shop_thread' }, refs: { pageSlug: 'entity/shop_thread' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects, listMaterials: () => [user, thread] }
  const found = inspectCompile(svc, compileTask(pages, [user, thread]), 'kb')
  assert.equal(found.ok, false)
  const review = found.findings.find((item) => item.code === 'cross_source_unresolved')
  assert.equal(Boolean(review), true)
  assert.equal(review.next.includes('wiki_collect_more'), true)
  assert.equal(JSON.stringify(review).includes('fromColumn'), false)
  const gapped = inspectCompile(svc, compileTask(pages, [user, thread], {
    steps: [
      ...compileTask(pages, [user, thread]).steps,
      { id: 'g1', seq: 3, tool: 'wiki_record_gap', status: 'ok', wrote: { materialIds: ['raw_user', 'raw_thread'] } },
    ],
  }), 'kb')
  assert.equal(gapped.findings.find((item) => item.code === 'cross_source_unresolved')?.closed, true)
})

test('pass_identity matches a candidate by anchor when titles differ', () => {
  const material = {
    id: 'raw_user',
    evidence: { table: 'shop_user' },
    extractBundle: {
      nodes: [{
        id: 'n1', kind: 'concept', title: '登录用户类型',
        evidenceAnchors: [{ materialId: 'raw_user', locator: 'shop_user.user_type', quote: 'user_type 用户类型' }],
      }],
    },
  }
  const pending = unsettledCandidates(
    [material],
    [{
      id: 'biz_type', kind: 'concept', title: '用户类型',
      evidenceIds: ['raw_user'],
      evidenceAnchors: [{ materialId: 'raw_user', locator: 'shop_user.user_type', quote: 'user_type 用户类型' }],
    }],
  )
  assert.deepEqual(pending, [])
})

test('inspect refuses a complete material whose business candidate is still unsettled', () => {
  const material = {
    id: 'raw_user', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_user',
    evidence: { table: 'shop.shop_user', rowCount: 2, rowCountKnown: true, sampleRows: 2, relations: [] },
    extractBundle: {
      completeness: { complete: true, abstainReasons: [] },
      nodes: [{ id: 'n1', kind: 'concept', title: '登录用户类型' }],
    },
  }
  const pages = [{
    slug: 'entity/shop_user', status: 'published', subjectId: 't_user', pageType: 'entity',
    published: { body: '用户', sources: ['raw_user'] },
  }]
  const objects = [{ id: 't_user', kind: 'table', identity: { table: 'shop.shop_user' }, refs: { pageSlug: 'entity/shop_user' } }]
  const svc = { pages: () => pages, listCanonical: () => objects, listMaterials: () => [material] }
  const refused = inspectCompile(svc, compileTask(pages, [material]), 'kb')
  assert.equal(refused.ok, false)
  assert.equal(refused.findings.some((item) => item.code === 'candidate_unsettled'), true)
})

test('compile finish still requires identity settlement on a complete material', () => {
  const verdict = finishVerdict('compile', [
    { id: 's1', seq: 1, tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'concept/user', action: 'published', evidenceRefs: ['raw_a'] } },
    { id: 's2', seq: 2, tool: 'wiki_pass_check', status: 'ok', target: { ref: 'run' } },
  ], {
    materials: [{ id: 'raw_a', extractBundle: { completeness: { complete: true, abstainReasons: [] } } }],
    pages: [{ slug: 'concept/user', sources: ['raw_a'] }],
  })
  assert.equal(verdict.ok, false)
  assert.match(verdict.reason, /同指判决/)
})

test('a named zero-hit pair still cannot be written as a page link', () => {
  const invoice = {
    id: 'raw_invoice', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/invoice',
    evidence: {
      table: 'shop.invoice', rowCount: 2, rowCountKnown: true, sampleRows: 2,
      relations: [
        { fromTable: 'shop.invoice', fromColumn: 'buyer_ref', toTable: 'shop.shop_order', toColumn: 'buyer_id', hits: 0, sampleSize: 2, verdict: 'review' },
      ],
    },
  }
  const order = {
    id: 'raw_order', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_order',
    evidence: { table: 'shop.shop_order', rowCount: 2, rowCountKnown: true, sampleRows: 2, relations: [] },
  }
  const pages = [
    { slug: 'entity/shop_order', status: 'published', subjectId: 't_order', pageType: 'entity', published: { body: '订单见 [[entity/invoice]]', sources: ['raw_order'] } },
    { slug: 'entity/invoice', status: 'published', subjectId: 't_invoice', pageType: 'entity', published: { body: '发票按 invoice.buyer_ref 与 shop_order.buyer_id 关联，见 [[entity/shop_order]]', sources: ['raw_invoice'] } },
  ]
  const objects = [
    { id: 't_order', kind: 'table', identity: { table: 'shop.shop_order' }, refs: { pageSlug: 'entity/shop_order' } },
    { id: 't_invoice', kind: 'table', identity: { table: 'shop.invoice' }, refs: { pageSlug: 'entity/invoice' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects, listMaterials: () => [order, invoice] }
  const refused = inspectCompile(svc, compileTask(pages, [order, invoice]), 'kb')
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /测量未命中/)
})

test('collect inspect refuses an extract that writes an empty sample as a full-table absence', () => {
  const row = {
    id: 'raw_flow', sourceRef: 'db:ds1/shop_flow', sourceType: 'db', datasourceId: 1,
    extractBundle: {
      completeness: { complete: true, gaps: [], abstainReasons: [] },
      nodes: [{ title: '流水机构', definition: 'org_ref 全表没有值', evidenceAnchors: [{ quote: 'org_ref' }] }],
    },
    evidence: {
      kind: 'db.table', table: 'shop_flow', rowCount: 6, rowCountKnown: true, sampleRows: 2,
      columns: [{ name: 'org_ref', nonNullCount: 0, domain: { kind: 'summary', caliber: 'sample' } }],
      relations: [],
    },
  }
  const checked = inspectCollect({}, { steps: [], fence: ['shop_flow'] }, [row])
  assert.equal(checked.ok, false)
  assert.equal(checked.findings.some((item) => item.code === 'empty_sample_overclaim'), true)
  assert.equal(checked.findings.some((item) => item.code === 'empty_sample_unconfirmed'), true)
  assert.equal(checked.findings.find((item) => item.code === 'empty_sample_unconfirmed').next.includes('collect_profile_column'), true)
})

test('collect inspect closes an empty sample after a full-table presence count', () => {
  const row = {
    id: 'raw_flow', sourceRef: 'db:ds1/shop_flow', sourceType: 'db', datasourceId: 1,
    extractBundle: {
      completeness: { complete: true, gaps: [], abstainReasons: [] },
      nodes: [{ title: '流水机构', definition: '机构列在采样窗口为空', evidenceAnchors: [{ quote: 'org_ref' }] }],
    },
    evidence: {
      kind: 'db.table', table: 'shop_flow', rowCount: 6, rowCountKnown: true, sampleRows: 2,
      columns: [{
        name: 'org_ref', role: 'large', dataType: 'json', nonNullCount: 0,
        domain: { kind: 'count', caliber: 'distinct', nonNull: 4, distinct: 2 },
      }],
      relations: [],
    },
  }
  const checked = inspectCollect({}, { steps: [], fence: ['shop_flow'] }, [row])
  assert.equal(checked.findings.some((item) => item.code === 'empty_sample_unconfirmed'), false)
})

test('collect inspect asks for a full-table domain when a dictionary column only has a sample window', () => {
  const row = {
    id: 'raw_order', sourceRef: 'db:ds1/shop_order', sourceType: 'db', datasourceId: 1,
    extractBundle: {
      completeness: { complete: true, gaps: [], abstainReasons: [] },
      nodes: [{ title: '订单', definition: '订单状态见注释', evidenceAnchors: [{ quote: 'order_status' }] }],
    },
    evidence: {
      kind: 'db.table', table: 'shop_order', rowCount: 40, rowCountKnown: true, sampleRows: 20, sampleTruncated: true,
      columns: [{
        name: 'order_status', comment: '状态：PAID-已支付,OPEN-待支付', dictionary: true, distinctApprox: true,
        domain: { kind: 'values', caliber: 'sample', values: [{ value: 'PAID', count: 12 }, { value: 'OPEN', count: 8 }] },
      }],
      relations: [],
    },
  }
  const checked = inspectCollect({}, { steps: [], fence: ['shop_order'] }, [row])
  assert.equal(checked.findings.some((item) => item.code === 'domain_window_incomplete'), true)
  row.evidence.columns[0].domain = { kind: 'values', caliber: 'distinct', values: [{ value: 'PAID', count: 24 }, { value: 'OPEN', count: 16 }] }
  row.evidence.sampleTruncated = false
  row.evidence.sampleRows = 40
  const passed = inspectCollect({}, { steps: [], fence: ['shop_order'] }, [row])
  assert.equal(passed.findings.some((item) => item.code === 'domain_window_incomplete'), false)
  assert.equal(passed.ok, true)
})

test('collect inspect only checks tables inside the collect fence', () => {
  const order = {
    id: 'raw_order', sourceRef: 'db:ds1/shop_order', sourceType: 'db', datasourceId: 1,
    extractBundle: {
      completeness: { complete: true, gaps: [], abstainReasons: [] },
      nodes: [{ title: '订单', definition: '订单', evidenceAnchors: [{ quote: 'shop_order' }] }],
    },
    evidence: {
      kind: 'db.table', table: 'shop_order', rowCount: 2, rowCountKnown: true, sampleRows: 2,
      columns: [{ name: 'id', role: 'identifier' }],
      relations: [],
    },
  }
  const user = {
    id: 'raw_user', sourceRef: 'db:ds1/shop_user', sourceType: 'db', datasourceId: 1,
    extractBundle: { sealed: false, completeness: { complete: true, gaps: [], abstainReasons: [] }, nodes: [] },
    artifacts: { extract: { fp: 'old', hash: 'h1' } },
    evidence: {
      kind: 'db.table', table: 'shop_user', rowCount: 2, rowCountKnown: true, sampleRows: 2,
      columns: [{ name: 'id', role: 'identifier' }],
      relations: [],
    },
  }
  const checked = inspectCollect({}, { steps: [], fence: ['shop_order'] }, [order, user])
  assert.equal(checked.findings.some((item) => String(item.subject).includes('raw_user')), false)
  assert.equal(checked.findings.some((item) => item.code === 'extract_stale' && item.subject === 'raw_user'), false)
})

test('collect inspect reports an in-scope declared foreign key that has not been measured', () => {
  const order = {
    id: 'raw_order', sourceRef: 'db:ds1/shop_order', sourceType: 'db', datasourceId: 1,
    extractBundle: { completeness: { complete: true, gaps: [], abstainReasons: [] }, nodes: [{ title: '订单', definition: '订单', evidenceAnchors: [{ quote: 'shop_order' }] }] },
    evidence: {
      kind: 'db.table', table: 'shop_order', rowCount: 2, rowCountKnown: true, sampleRows: 2,
      declaredForeignKeys: [{ fromTable: 'shop_order', fromColumns: ['buyer_id'], toTable: 'shop_user', toColumns: ['id'] }],
      columns: [{ name: 'buyer_id', role: 'identifier' }],
      relations: [],
    },
  }
  const user = {
    id: 'raw_user', sourceRef: 'db:ds1/shop_user', sourceType: 'db', datasourceId: 1,
    extractBundle: { completeness: { complete: true, gaps: [], abstainReasons: [] }, nodes: [{ title: '用户', definition: '用户', evidenceAnchors: [{ quote: 'shop_user' }] }] },
    evidence: { kind: 'db.table', table: 'shop_user', rowCount: 2, rowCountKnown: true, sampleRows: 2, declaredForeignKeys: [], columns: [{ name: 'id' }], relations: [] },
  }
  const checked = inspectCollect({}, { steps: [], fence: ['shop_order', 'shop_user'] }, [order, user])
  const review = checked.findings.find((item) => item.code === 'declared_fk_unmeasured')
  assert.equal(Boolean(review), true)
  assert.equal(JSON.stringify(review.next).includes('buyer_id'), false)
})

test('a named gap cannot close candidate settlement or a stale extract', () => {
  const material = {
    id: 'raw_user', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_user',
    evidence: { table: 'shop.shop_user', rowCount: 2, rowCountKnown: true, sampleRows: 2, relations: [] },
    extractBundle: {
      sealed: false,
      completeness: { complete: true, abstainReasons: [] },
      nodes: [{ id: 'n1', kind: 'concept', title: '登录用户类型' }],
    },
    artifacts: { extract: { fp: 'old', hash: 'h1' } },
  }
  const pages = [{
    slug: 'entity/shop_user', status: 'published', subjectId: 't_user', pageType: 'entity',
    published: { body: '用户', sources: ['raw_user'] },
  }]
  const objects = [{ id: 't_user', kind: 'table', identity: { table: 'shop.shop_user' }, refs: { pageSlug: 'entity/shop_user' } }]
  const svc = { pages: () => pages, listCanonical: () => objects, listMaterials: () => [material] }
  const gapped = inspectCompile(svc, compileTask(pages, [material], {
    steps: [
      ...compileTask(pages, [material]).steps,
      { id: 'g1', seq: 2, tool: 'wiki_record_gap', status: 'ok', wrote: { materialIds: ['raw_user'] } },
    ],
  }), 'kb')
  assert.equal(gapped.findings.some((item) => item.code === 'candidate_unsettled' && item.closed !== true), true)
  assert.equal(gapped.findings.some((item) => item.code === 'extract_stale' && item.closed !== true), true)
})

test('a concept page may name an enum type when values still come from the current domain', () => {
  const material = {
    id: 'raw_cert', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_cert',
    evidence: {
      table: 'shop.shop_cert', rowCount: 2, rowCountKnown: true, sampleRows: 2,
      columns: [{
        name: 'cert_status',
        comment: '证件状态 CertStatusEnum',
        domain: { kind: 'values', caliber: 'distinct', values: [{ value: 'VALID', count: 1 }, { value: 'EXPIRED', count: 1 }] },
      }],
      relations: [],
    },
  }
  const pages = [{
    slug: 'concept/cert_status', status: 'published', subjectId: 'biz_cert', pageType: 'concept',
    published: { body: '证件状态 CertStatusEnum 取值 VALID、EXPIRED', sources: ['raw_cert'] },
  }]
  const objects = [
    { id: 'biz_cert', kind: 'concept', title: '证件状态', evidenceIds: ['raw_cert'] },
    { id: 't_cert', kind: 'table', identity: { table: 'shop.shop_cert' } },
    { id: 'g_cert', kind: 'grounding', identity: { bizId: 'biz_cert', techId: 't_cert' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects, listMaterials: () => [material] }
  const checked = inspectCompile(svc, compileTask(pages, [material]), 'kb')
  assert.equal(checked.findings.some((item) => item.code === 'value_not_observed'), false)
})

test('stale extracts enter the compile batch instead of a successful no-op', () => {
  const material = {
    evidence: { table: 'shop_order', columns: [{ name: 'placed_at', comment: '下单时间' }] },
    extractBundle: { completeness: { complete: true }, sealed: false },
    artifacts: { extract: { fp: 'old', hash: 'h1' }, closed: { fp: 'old', hash: 'h1', outcome: 'closed' } },
  }
  assert.equal(needsCompileBatch(material), true)
  const fresh = {
    ...material,
    extractBundle: { completeness: { complete: true }, sealed: true },
    artifacts: { extract: { fp: extractFp(material), hash: 'h1' }, closed: { fp: extractFp(material), hash: 'h1', outcome: 'closed' } },
  }
  assert.equal(needsCompileBatch(fresh), false)
})
