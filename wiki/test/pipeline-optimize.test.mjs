import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/entry-v2.js'
import { createMemoryTable } from '../src/index.js'
import { createWikiService } from '../src/service.js'
import { clearPipelineBinding, pipelineBindingFor, setPipelineBinding } from '../src/pipeline-lead.js'
import { refuseCompleteExtract, sampleLimitFor } from '../src/extract-gate.js'
import { dispatchWiki } from '../src/panel.js'
import { basisFor, recordPipelineCall } from '../src/run-ledger.js'
import { needsDeepExtract } from '../src/invariants.js'
import { shouldSkipExtractScaffold } from '../src/extract-scaffold.js'
import { buildDbAssertions, measurementQuote, renderDbTable } from '@local/contracts'
import { inspectCompileCheck, unsettledCandidates } from '../src/compile-check.js'
import { finishVerdict } from '../src/run-ledger.js'

function stubCtx() {
  const registered = []
  const tables = new Map()
  const table = (n) => {
    if (!tables.has(n)) tables.set(n, createMemoryTable())
    return tables.get(n)
  }
  const provided = new Map()
  const stub = {
    tables,
    registered,
    logger: { error: () => {} },
    inject: (names, callback) => {
      queueMicrotask(() => {
        const scope = { ...stub }
        for (const name of names) {
          if (stub.get(name) === undefined) return
          Object.defineProperty(scope, name, { get: () => stub.get(name), enumerable: true })
        }
        callback(scope)
      })
    },
    effect: (fn) => { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    provide: (key, value) => { provided.set(key, value); return () => { provided.delete(key) } },
    get: (key) => provided.get(key),
    storageDomain: { open: async () => ({ table, close: async () => {} }) },
    tools: { register: (def) => { registered.push(def); return () => {} } },
  }
  return stub
}

const exec = (ctx, name, args, invocation) => ctx.registered.find((tool) => tool.name === name).execute(args, invocation)

async function open(ctx) {
  await apply(ctx)
  const api = ctx.get('localWiki')
  await api.createBase({ name: '测试', description: '' })
  return api
}

function domain() {
  const tables = new Map()
  return {
    table(name) {
      if (!tables.has(name)) tables.set(name, createMemoryTable())
      return tables.get(name)
    },
  }
}

const tableEvidence = (over = {}) => ({
  kind: 'db.table',
  table: 'auth_user',
  comment: '',
  rowCount: null,
  rowCountKnown: false,
  sampleRows: 0,
  sampleMode: 'structure-only',
  primaryKey: ['id'],
  indexes: [],
  declaredForeignKeys: [],
  columns: [{
    name: 'id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '',
    role: 'identifier', nullCount: 0, nonNullCount: 0, distinctCount: 0, distinctApprox: false,
    sampleRows: 0, domain: { kind: 'summary', note: 'unsampled' }, dictionary: false,
  }],
  relations: [],
  terms: [],
  ...over,
})

test('complete is refused without comments or samples, table-name quotes, or an uncounted row gap', () => {
  const bare = {
    sourceType: 'db',
    title: 'auth_user',
    content: '# auth_user\n\n表名：auth_user\n',
    evidence: tableEvidence(),
  }
  const node = { evidenceAnchors: [{ quote: 'auth_user' }] }
  assert.match(refuseCompleteExtract(bare, { complete: true, gaps: [] }, { nodes: [node] }), /行数尚未计数/)
  const commented = {
    ...bare,
    content: '# 用户\n\n表名：auth_user\n字段注释：登录名\n',
    evidence: tableEvidence({
      comment: '用户',
      rowCount: 0,
      rowCountKnown: true,
      columns: [{ ...tableEvidence().columns[0], comment: '登录名' }],
    }),
  }
  assert.match(refuseCompleteExtract(commented, { complete: true, gaps: [] }, { nodes: [node] }), /只引用表名/)
  assert.match(
    refuseCompleteExtract({ ...commented, evidence: tableEvidence({ comment: '用户', columns: [{ ...tableEvidence().columns[0], comment: '登录名' }] }) }, { complete: true, gaps: [] }, { nodes: [{ evidenceAnchors: [{ quote: '字段注释：登录名' }] }] }),
    /行数尚未计数/,
  )
  const counted = {
    ...commented,
    evidence: tableEvidence({
      comment: '用户',
      rowCount: 2,
      rowCountKnown: true,
      sampleRows: 0,
      columns: [{ ...tableEvidence().columns[0], comment: '登录名' }],
    }),
  }
  assert.match(
    refuseCompleteExtract(counted, { complete: true, gaps: [] }, { nodes: [{ evidenceAnchors: [{ quote: '字段注释：登录名' }] }] }),
    /还没有采样/,
  )
  const undersampled = {
    ...commented,
    content: '# 用户\n\n表名：auth_user\n字段注释：登录名\n',
    evidence: tableEvidence({
      comment: '用户',
      rowCount: 400,
      rowCountKnown: true,
      sampleRows: 10,
      sampleLimit: 10,
      columns: [{ ...tableEvidence().columns[0], comment: '登录名' }],
    }),
  }
  assert.equal(
    refuseCompleteExtract(undersampled, { complete: true, gaps: [] }, { nodes: [{ evidenceAnchors: [{ quote: '字段注释：登录名' }] }] }),
    null,
  )
  assert.equal(sampleLimitFor(undefined), 200)
  assert.equal(sampleLimitFor(10), 10)
  assert.equal(sampleLimitFor(500), 200)
  const empty = {
    ...commented,
    evidence: tableEvidence({
      comment: '用户',
      rowCount: 0,
      rowCountKnown: true,
      sampleRows: 0,
      columns: [{ ...tableEvidence().columns[0], comment: '登录名' }],
    }),
  }
  assert.equal(
    refuseCompleteExtract(empty, { complete: true, gaps: [] }, { nodes: [{ evidenceAnchors: [{ quote: '字段注释：登录名' }] }] }),
    null,
  )
})

test('a sealed extract replace drops nodes that were not submitted again', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const evidence = tableEvidence({
    comment: '用户',
    rowCount: 2,
    rowCountKnown: true,
    sampleRows: 2,
    columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
  })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: base.id,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  })
  await svc.commitExtract(captured.id, {
    nodes: [
      { id: 'n1', kind: 'concept', title: '用户', support: 'direct', confidence: 0.8, evidenceAnchors: [{ materialId: captured.id, ref: 'auth_user', locator: 'auth_user', quote: '主键' }] },
      { id: 'n2', kind: 'role', title: '主键', support: 'direct', confidence: 0.8, evidenceAnchors: [{ materialId: captured.id, ref: 'auth_user.id', locator: 'auth_user.id', quote: '主键' }] },
    ],
  })
  const replaced = await svc.commitExtract(captured.id, {
    nodes: [{ id: 'n1', kind: 'concept', title: '用户', support: 'direct', confidence: 0.8, evidenceAnchors: [{ materialId: captured.id, ref: 'auth_user', locator: 'auth_user', quote: '主键' }] }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
    replaceGeneration: true,
  })
  assert.equal(replaced.nodes, 1)
  assert.equal(svc.materials.get(captured.id).extractBundle.nodes.some((node) => node.id === 'n2'), false)
})

test('more than 12 nodes can be staged across commits and then replace the generation', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const evidence = tableEvidence({
    comment: '用户',
    rowCount: 2,
    rowCountKnown: true,
    sampleRows: 2,
    columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
  })
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1,
    content: `${renderDbTable(evidence)}\n节点原文`, evidence, ...buildDbAssertions(evidence),
  }])
  const id = stored.ids[0]
  const task = { id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: (await api.bases())[0].id, engine: 'mysql', steps: [] }
  setPipelineBinding({ task, sessionId: 'wiki-collect-1', finish() {}, fail() {} })
  const node = (index) => ({
    id: `n${index}`, kind: 'concept', title: `节点${index}`, support: 'direct', confidence: 0.7,
    evidenceAnchors: [{ materialId: id, ref: 'auth_user', locator: 'auth_user', quote: '节点原文' }],
  })
  const first = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: Array.from({ length: 12 }, (_, index) => node(index + 1)),
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(first.nodes, 12)
  const sealed = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [node(13)],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(sealed.nodes, 13)
  assert.equal(sealed.verdict, 'complete')
  clearPipelineBinding(task)
})

test('measurement keeps model nodes and expires the extract conclusion', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const evidence = tableEvidence({
    comment: '用户',
    rowCount: 2,
    rowCountKnown: true,
    sampleRows: 2,
    columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
  })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: base.id,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  })
  await svc.commitExtract(captured.id, {
    nodes: [{ id: 'n1', kind: 'concept', title: '用户', support: 'direct', confidence: 0.8, evidenceAnchors: [{ materialId: captured.id, ref: 'auth_user', locator: 'auth_user', quote: '主键' }] }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  })
  const measured = {
    ...evidence,
    relations: [{
      kind: 'directed', fromTable: 'auth_user', fromColumn: 'id', toTable: 'auth_user', toColumn: 'id',
      hits: 2, sampleSize: 2, sourceDistinct: 2, targetDistinct: 2, capped: false, verdict: 'review',
    }],
  }
  await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: base.id,
    content: renderDbTable(measured), evidence: measured, ...buildDbAssertions(measured),
  })
  const row = svc.materials.get(captured.id)
  assert.equal(row.extractBundle.nodes.some((node) => node.id === 'n1'), true)
  assert.equal(row.extractBundle.completeness.complete, false)
  assert.equal(needsDeepExtract(row), true)
  assert.equal(shouldSkipExtractScaffold(row), true)
})

test('empty wiki_pass_identity is refused and a stale page cannot be kept', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  const evidence = tableEvidence({
    comment: '用户', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
  })
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  }])
  const id = stored.ids[0]
  const committed = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [{
      id: 'n1', kind: 'concept', title: '用户', support: 'direct', confidence: 0.8,
      evidenceAnchors: [{ materialId: id, ref: 'auth_user.id', locator: 'auth_user.id', quote: '主键' }],
    }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  }))
  assert.equal(committed.verdict, 'complete')
  const task = {
    id: 'job_compile', kind: 'compile', runId: 'run_compile', knowledgeBaseId: kb, steps: [],
    scopeMaterialIds: [id],
    scopePages: [{ slug: 'concept/user', sources: [id] }],
    namedPages: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-compile-1', finish() {}, fail() {}, notePass() {}, noteKeep() {}, noteJudgement() {}, noteAddressed() {}, noteDecisions() {} })
  const upserted = JSON.parse(await exec(ctx, 'wiki_corroborate_apply', {
    knowledgeBaseId: kb,
    judgements: [{
      action: 'upsert_canonical',
      confidence: 0.9,
      evidenceAnchors: [{ materialId: id, ref: 'auth_user', locator: 'auth_user', quote: '主键' }],
      object: { id: 'biz_user', kind: 'concept', title: '用户', support: 'direct' },
    }],
  }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(upserted.applied, 1)
  const empty = JSON.parse(await exec(ctx, 'wiki_pass_identity', { knowledgeBaseId: kb, materialIds: [] }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(empty.ok, false)
  const written = JSON.parse(await exec(ctx, 'wiki_apply_decision', {
    knowledgeBaseId: kb,
    decision: {
      schemaVersion: 1, action: 'new', slug: 'concept/user', pageType: 'concept', confidence: 0.9,
      rationale: '用户表', evidenceRefs: [id], body: '# 用户\n\n登录账号。',
    },
  }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(written.outcome, 'published')
  const changed = {
    ...evidence,
    comment: '登录用户',
    columns: [{ ...evidence.columns[0], comment: '用户主键' }],
  }
  await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1,
    content: renderDbTable(changed), evidence: changed, ...buildDbAssertions(changed),
  }])
  const kept = JSON.parse(await exec(ctx, 'wiki_keep_page', {
    knowledgeBaseId: kb, slug: 'concept/user', reason: '口径未变',
  }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(kept.ok, false)
  assert.match(kept.reason, /代际/)
  clearPipelineBinding(task)
})

test('pipeline delete archives the page and search no longer returns it', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: base.id,
    content: '用户表', evidence: { table: 'auth_user' },
  })
  const published = await svc.decide({
    schemaVersion: 1, action: 'new', slug: 'concept/user', pageType: 'concept', confidence: 0.9,
    rationale: '用户', evidenceRefs: [captured.id], body: '# 用户\n\n登录账号。',
  }, { knowledgeBaseId: base.id, source: 'user' })
  assert.equal(published.outcome, 'published')
  const archived = await svc.decide({
    schemaVersion: 1, action: 'delete', slug: 'concept/user', confidence: 0.99,
    rationale: '不再使用', evidenceRefs: [captured.id], body: null,
  }, { knowledgeBaseId: base.id, source: 'pipeline', runId: 'run_compile', stepId: 'step_archive' })
  assert.equal(archived.outcome, 'archived')
  assert.equal(svc.search('登录账号', { knowledgeBaseId: base.id }).length, 0)
  const revision = svc.revisions('concept/user').find((row) => row.knowledgeBaseId === base.id)
  assert.match(revision.snapshot.body, /登录账号/)
  const proposed = await svc.decide({
    schemaVersion: 1, action: 'new', slug: 'concept/role', pageType: 'concept', confidence: 0.9,
    rationale: '角色', evidenceRefs: [captured.id], body: '# 角色\n\n权限角色。',
  }, { knowledgeBaseId: base.id, source: 'user' })
  assert.equal(proposed.outcome, 'published')
  const human = await svc.decide({
    schemaVersion: 1, action: 'delete', slug: 'concept/role', confidence: 0.99,
    rationale: '人工删除', evidenceRefs: [captured.id], body: null,
  }, { knowledgeBaseId: base.id, source: 'user' })
  assert.equal(human.outcome, 'proposal')
  assert.equal(svc.page('concept/role', base.id).status, 'published')
})

test('unread files cannot be committed', async () => {
  const ctx = stubCtx()
  await open(ctx)
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: 'kb',
    packs: ['code'], reads: {}, steps: [], parentCwd: process.cwd(),
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-1', finish() {}, fail() {} })
  const refused = JSON.parse(await exec(ctx, 'collect_commit_code', {
    evidence: { kind: 'code.module', module: 'order', path: 'src/order.ts', enums: [{ name: 'OrderStatus', quote: 'enum OrderStatus' }] },
    sourceRef: 'code:src/order.ts',
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /先读过/)
  clearPipelineBinding(task)
})

test('a readable table cannot be passed, and collect steps keep basis beyond eight earlier steps', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  ctx.provide('localDatasource', {
    scanCatalog: async () => ({ groups: [{ tables: [{ id: 'auth_user', label: 'auth_user' }] }] }),
    readStructure: async () => ({ materials: [] }),
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', fence: ['auth_user'], packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-1', finish() {}, fail() {} })
  const refused = JSON.parse(await exec(ctx, 'collect_pass_table', {
    table: 'auth_user', reason: '先跳过',
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /读得开/)
  for (let index = 0; index < 10; index++) {
    task.steps.push({ id: `s${index}`, tool: 'collect_read_structure', target: { ref: 'raw_user' }, wrote: { ref: 'raw_user' } })
  }
  const basis = basisFor(task, ['raw_user'])
  assert.equal(basis.stepIds.length, 10)
  assert.equal(basis.stepIds[0], 's0')
  clearPipelineBinding(task)
  void api
})

test('a bad extract quote does not stay in the draft', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const evidence = tableEvidence({
    comment: '用户', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
  })
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  }])
  const id = stored.ids[0]
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: (await api.bases())[0].id,
    engine: 'mysql', steps: [], extractDrafts: {},
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-1', finish() {}, fail() {} })
  const node = (quote) => ({
    id: 'n1', kind: 'concept', title: '用户', support: 'direct', confidence: 0.8,
    evidenceAnchors: [{ materialId: id, ref: 'auth_user.id', locator: 'auth_user.id', quote }],
  })
  const bad = JSON.parse(await exec(ctx, 'collect_extract_commit', { materialId: id, nodes: [node('不在正文里')] }, { agent: { id: 'wiki-collect-1' } }))
  assert.match(bad.error, /not in material content/)
  assert.equal(task.extractDrafts[id], undefined)
  const sealed = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [node('主键')],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(sealed.verdict, 'complete')
  assert.equal(sealed.nodes, 1)
  clearPipelineBinding(task)
})

test('a completeness-only replace cannot seal an empty complete extract', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const evidence = tableEvidence({
    comment: '用户', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
  })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: base.id,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  })
  await svc.scaffoldExtract([captured.id])
  await assert.rejects(
    () => svc.commitExtract(captured.id, {
      completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
      replaceGeneration: true,
    }),
    /complete 需要正文里的原文 quote/,
  )
  assert.equal(svc.materials.get(captured.id).extractBundle.nodes.length > 0, true)
})

test('catalog scan failure does not pass a table', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  ctx.provide('localDatasource', {
    scanCatalog: async () => { throw new Error('catalog down') },
    readStructure: async () => ({ materials: [] }),
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', fence: ['beedo.auth_user'], packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-1', finish() {}, fail() {} })
  const refused = JSON.parse(await exec(ctx, 'collect_pass_table', {
    table: 'auth_user', reason: '读失败',
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /catalog down/)
  const other = JSON.parse(await exec(ctx, 'collect_read_structure', {
    table: 'other.auth_user',
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(other.ok, false)
  assert.match(other.reason, /不在这次范围内/)
  clearPipelineBinding(task)
})

test('mongo measure records the source sample distinct count', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  const evidence = {
    kind: 'db.table', table: 'users', comment: '用户', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    sampleMode: 'physical-prefix', primaryKey: ['_id'], indexes: [], declaredForeignKeys: [],
    columns: [{ name: 'id', dataType: 'string', nullable: false, defaultValue: null, comment: '主键', role: 'identifier', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: 2, domain: { kind: 'summary', note: 'sampled' }, dictionary: false }],
    relations: [], terms: [],
  }
  await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds8/users', datasourceId: 8, knowledgeBaseId: kb,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  }])
  ctx.provide('localDatasource', {
    measurePair: async () => ({ hits: 2, distinct: 2, valueCount: 2, sample: true }),
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: kb,
    datasourceId: 8, engine: 'mongodb', packs: ['mongodb'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-1', finish() {}, fail() {} })
  const measured = JSON.parse(await exec(ctx, 'collect_measure_link', {
    fromTable: 'users', fromColumn: 'id', toTable: 'roles', toColumn: 'id',
  }, { agent: { id: 'wiki-collect-1' } }))
  assert.equal(measured.ok, true)
  assert.equal(measured.measured.sampleSize, 2)
  const row = (await api.listMaterials(kb)).find((item) => item.sourceRef === 'db:ds8/users')
  assert.equal(row.evidence.relations[0].sampleSize, 2)
  clearPipelineBinding(task)
})

test('split_identity drops the split materials from the kept object and names citing pages', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1,
    content: '用户 主键', evidence: { kind: 'db.table', table: 'auth_user' },
  }, {
    sourceType: 'db', sourceRef: 'db:ds1/auth_role', datasourceId: 1,
    content: '角色 主键', evidence: { kind: 'db.table', table: 'auth_role' },
  }])
  const userId = stored.ids[0]
  const roleId = stored.ids[1]
  const task = {
    id: 'job_compile', kind: 'compile', runId: 'run_compile', knowledgeBaseId: kb, steps: [],
    scopePages: [{ slug: 'concept/account', sources: [userId, roleId] }],
    namedPages: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-compile-1', finish() {}, fail() {}, noteJudgement() {}, noteAddressed() {}, noteDecisions() {}, noteGap() {}, noteKeep() {} })
  const upserted = JSON.parse(await exec(ctx, 'wiki_corroborate_apply', {
    knowledgeBaseId: kb,
    judgements: [{
      action: 'upsert_canonical',
      confidence: 0.9,
      evidenceAnchors: [
        { materialId: userId, ref: 'auth_user', locator: 'auth_user', quote: '用户' },
        { materialId: roleId, ref: 'auth_role', locator: 'auth_role', quote: '角色' },
      ],
      object: { id: 'biz_keep', kind: 'concept', title: '账号', support: 'direct' },
    }],
  }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(upserted.applied, 1)
  const written = JSON.parse(await exec(ctx, 'wiki_apply_decision', {
    knowledgeBaseId: kb,
    decision: {
      schemaVersion: 1, action: 'new', slug: 'concept/account', pageType: 'concept', confidence: 0.9,
      rationale: '账号', evidenceRefs: [userId, roleId], body: '# 账号\n\n登录账号。',
    },
  }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(written.outcome, 'published')
  const split = JSON.parse(await exec(ctx, 'wiki_corroborate_apply', {
    knowledgeBaseId: kb,
    judgements: [{
      action: 'split_identity',
      confidence: 0.8,
      keepId: 'biz_keep',
      object: { id: 'biz_role', title: '角色' },
      evidenceAnchors: [{ materialId: roleId, ref: 'auth_role', locator: 'auth_role', quote: '角色' }],
    }],
  }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(split.applied, 1)
  const keep = [...ctx.tables.get('canonical').entries()].map(([, row]) => row).find((row) => row.id === 'biz_keep')
  assert.equal(keep.evidenceIds.includes(roleId), false)
  assert.equal(keep.evidenceIds.includes(userId), true)
  assert.equal(task.namedPages.includes('concept/account'), true)
  const kept = JSON.parse(await exec(ctx, 'wiki_keep_page', {
    knowledgeBaseId: kb, slug: 'concept/account', reason: '口径未变',
  }, { agent: { id: 'wiki-compile-1' } }))
  assert.equal(kept.ok, false)
  assert.match(kept.reason, /点名/)
  clearPipelineBinding(task)
})

test('pipeline reads are recorded and listRuns is on the wiki api', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: kb,
    content: '用户 主键', evidence: { kind: 'db.table', table: 'auth_user', rowCount: 0, rowCountKnown: true, sampleRows: 0 },
  }])
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_audit', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', fence: ['auth_user'], packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-audit', finish() {}, fail() {} })
  const listed = JSON.parse(await exec(ctx, 'collect_materials', { knowledgeBaseId: kb }, { agent: { id: 'wiki-collect-audit' } }))
  assert.equal(Array.isArray(listed), true)
  assert.equal(listed.length, 1)
  assert.equal(task.steps.some((step) => step.tool === 'collect_materials' && step.status === 'ok'), true)
  assert.equal(Array.isArray(await api.listRuns(kb)), true)
  const listedMaterials = await dispatchWiki(api, { op: 'materials', knowledgeBaseId: kb })
  assert.equal(listedMaterials.materials.length, 1)
  assert.equal(Array.isArray(listedMaterials.materials[0].runs), true)
  clearPipelineBinding(task)
})

test('omitted sample limit reads 200 rows', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  let seen = null
  ctx.provide('localDatasource', {
    sampleTable: async (_id, table, limit) => {
      seen = limit
      return {
        material: {
          sourceType: 'db',
          sourceRef: `db:ds1/${table}`,
          datasourceId: 1,
          content: '# auth_user\n字段注释：登录名',
          evidence: {
            kind: 'db.table', table, rowCount: 400, rowCountKnown: true,
            sampleRows: Math.min(limit, 400), sampleLimit: limit,
          },
        },
        sampleRows: Math.min(limit, 400),
        sampleMode: 'latest-by-primary-key',
        sampleLimit: limit,
        truncated: true,
        rowCount: 400,
        rowCountKnown: true,
      }
    },
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_sample', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', fence: ['auth_user'], packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-sample', finish() {}, fail() {} })
  const sampled = JSON.parse(await exec(ctx, 'collect_sample_table', { table: 'auth_user' }, { agent: { id: 'wiki-collect-sample' } }))
  assert.equal(sampled.ok, true)
  assert.equal(seen, 200)
  const smaller = JSON.parse(await exec(ctx, 'collect_sample_table', { table: 'auth_user', limit: 10 }, { agent: { id: 'wiki-collect-sample' } }))
  assert.equal(smaller.ok, true)
  assert.equal(seen, 10)
  clearPipelineBinding(task)
})

test('a failed collect read keeps the error text on the step', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  ctx.provide('localDatasource', {
    readStructure: async () => { throw new Error('structure down') },
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', fence: ['auth_user'], packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-fail', finish() {}, fail() {} })
  const failed = JSON.parse(await exec(ctx, 'collect_read_structure', { table: 'auth_user' }, { agent: { id: 'wiki-collect-fail' } }))
  assert.equal(failed.failed, true)
  assert.match(failed.reason, /structure down/)
  const step = task.steps.find((row) => row.tool === 'collect_read_structure')
  assert.equal(step.status, 'error')
  assert.match(step.error, /structure down/)
  clearPipelineBinding(task)
})

test('parallel reads keep separate step ids', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: kb,
    content: '用户 主键', evidence: { kind: 'db.table', table: 'auth_user', rowCount: 0, rowCountKnown: true, sampleRows: 0 },
  }, {
    sourceType: 'db', sourceRef: 'db:ds1/auth_role', datasourceId: 1, knowledgeBaseId: kb,
    content: '角色 主键', evidence: { kind: 'db.table', table: 'auth_role', rowCount: 0, rowCountKnown: true, sampleRows: 0 },
  }])
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_parallel', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', fence: ['auth_user', 'auth_role'], packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-parallel', finish() {}, fail() {} })
  await Promise.all([
    exec(ctx, 'collect_evidence', { materialId: stored.ids[0] }, { agent: { id: 'wiki-collect-parallel' } }),
    exec(ctx, 'collect_evidence', { materialId: stored.ids[1] }, { agent: { id: 'wiki-collect-parallel' } }),
  ])
  const ids = task.steps.filter((step) => step.tool === 'collect_evidence').map((step) => step.id)
  assert.equal(ids.length, 2)
  assert.equal(new Set(ids).size, 2)
  clearPipelineBinding(task)
})

test('keeping a citing page counts as the material citation', () => {
  const verdict = finishVerdict('compile', [
    { id: 's1', seq: 1, tool: 'wiki_pass_identity', status: 'ok', wrote: { materialIds: ['raw_a'] } },
    { id: 's2', seq: 2, tool: 'wiki_keep_page', status: 'ok', target: { ref: 'concept/user' } },
    { id: 's3', seq: 3, tool: 'wiki_pass_check', status: 'ok', target: { ref: 'run' } },
  ], {
    materials: [{ id: 'raw_a', extractBundle: { completeness: { complete: true, abstainReasons: [] } } }],
    pages: [{ slug: 'concept/user', sources: ['raw_a'] }],
  })
  assert.equal(verdict.ok, true)
  assert.equal(verdict.status, 'done')
})

test('pass_check refuses an open scope page and a business object without a page', async () => {
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: base.id,
    content: '用户 主键', evidence: { kind: 'db.table', table: 'auth_user' },
  })
  await svc.applyJudgements(base.id, [{
    action: 'upsert_canonical',
    confidence: 0.9,
    evidenceAnchors: [{ materialId: captured.id, ref: 'auth_user', locator: 'auth_user', quote: '主键' }],
    object: { id: 'biz_user', kind: 'concept', title: '用户', support: 'direct' },
  }])
  const openPage = inspectCompileCheck(svc, {
    steps: [],
    scopePages: [{ slug: 'concept/user', sources: [captured.id] }],
    scopeMaterials: [svc.materials.get(captured.id)],
  }, base.id)
  assert.equal(openPage.ok, false)
  assert.match(openPage.reason, /页面还要写成/)
  assert.match(openPage.reason, /业务对象还没有页面/)
  const pending = unsettledCandidates(
    [{ id: captured.id, evidence: { table: 'auth_user' }, extractBundle: { nodes: [{ id: 'n1', kind: 'concept', title: '登录用户' }] } }],
    [{ id: 'tech', kind: 'table', title: 'auth_user', evidenceIds: [captured.id] }],
  )
  assert.deepEqual(pending, [`${captured.id}:登录用户`])
})

test('a failed extract commit does not accept the measured relation', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const rel = {
    kind: 'directed', fromTable: 'auth_user', fromColumn: 'id', toTable: 'auth_role', toColumn: 'id',
    hits: 2, sampleSize: 2, sourceDistinct: 2, targetDistinct: 2, capped: false, verdict: 'review',
  }
  const evidence = tableEvidence({
    comment: '用户', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
    relations: [rel],
  })
  const kb = (await api.bases())[0].id
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_user', datasourceId: 1, knowledgeBaseId: kb,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  }])
  const id = stored.ids[0]
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: kb,
    engine: 'mysql', steps: [], extractDrafts: {},
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-accept', finish() {}, fail() {} })
  const quote = measurementQuote(rel)
  const refused = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [{
      id: 'n1', kind: 'concept', title: '用户', support: 'direct', confidence: 0.8,
      evidenceAnchors: [{ materialId: id, ref: 'auth_user.id', locator: 'auth_user.id', quote: '主键' }],
    }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
    acceptRelations: [{ fromTable: 'auth_user', fromColumn: 'id', toTable: 'auth_role', toColumn: 'id' }],
  }, { agent: { id: 'wiki-collect-accept' } }))
  assert.equal(refused.ok, false)
  const row = (await api.listMaterials(kb)).find((item) => item.id === id)
  assert.equal(row.evidence.relations[0].verdict, 'review')
  const sealed = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [{
      id: 'n1', kind: 'concept', title: '用户', support: 'direct', confidence: 0.8,
      evidenceAnchors: [
        { materialId: id, ref: 'auth_user.id', locator: 'auth_user.id', quote: '主键' },
        { materialId: id, ref: 'auth_user.id', locator: 'auth_user.id', quote },
      ],
    }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
    acceptRelations: [{ fromTable: 'auth_user', fromColumn: 'id', toTable: 'auth_role', toColumn: 'id' }],
  }, { agent: { id: 'wiki-collect-accept' } }))
  assert.equal(sealed.verdict, 'complete')
  const accepted = (await api.listMaterials(kb)).find((item) => item.id === id)
  assert.equal(accepted.evidence.relations[0].verdict, 'accepted')
  assert.equal(accepted.extractBundle.completeness.complete, true)
  clearPipelineBinding(task)
})

test('code complete quotes must come from the file read this run', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  const stored = await api.captureAll([{
    sourceType: 'code', sourceRef: 'code:src/order.ts', datasourceId: null, knowledgeBaseId: kb,
    content: 'export enum OrderStatus { Open }',
    evidence: { kind: 'code.module', module: 'order', path: 'src/order.ts' },
  }])
  const id = stored.ids[0]
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_code', knowledgeBaseId: kb,
    packs: ['code'], reads: { 'src/other.ts': 'export enum OrderStatus { Open }' }, steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-code', finish() {}, fail() {} })
  const refused = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [{
      id: 'n1', kind: 'concept', title: '订单状态', support: 'direct', confidence: 0.8,
      evidenceAnchors: [{ materialId: id, ref: 'OrderStatus', locator: 'src/order.ts#OrderStatus', quote: 'export enum OrderStatus { Open }' }],
    }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  }, { agent: { id: 'wiki-collect-code' } }))
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /先读过这个文件/)
  task.reads = { 'src/order.ts': 'export enum OrderStatus { Open }' }
  const sealed = JSON.parse(await exec(ctx, 'collect_extract_commit', {
    materialId: id,
    nodes: [{
      id: 'n1', kind: 'concept', title: '订单状态', support: 'direct', confidence: 0.8,
      evidenceAnchors: [{ materialId: id, ref: 'OrderStatus', locator: 'src/order.ts#OrderStatus', quote: 'export enum OrderStatus { Open }' }],
    }],
    completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
  }, { agent: { id: 'wiki-collect-code' } }))
  assert.equal(sealed.verdict, 'complete')
  clearPipelineBinding(task)
})

test('a measurement with no non-null values is refused and does not rewrite the material', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  const evidence = {
    kind: 'db.table', table: 'auth_org', comment: '机构', rowCount: 7, rowCountKnown: true, sampleRows: 7,
    sampleMode: 'physical-prefix', primaryKey: ['id'], indexes: [], declaredForeignKeys: [],
    columns: [{ name: 'parent_id', dataType: 'bigint', nullable: true, defaultValue: null, comment: '父机构', role: 'identifier', nullCount: 7, nonNullCount: 0, distinctCount: 0, distinctApprox: false, sampleRows: 7, domain: { kind: 'range', min: null, max: null }, dictionary: false }],
    relations: [], terms: [],
  }
  await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/auth_org', datasourceId: 1, knowledgeBaseId: kb,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  }])
  ctx.provide('localDatasource', {
    measurePair: async () => ({ hits: 0, distinct: 0, valueCount: 0, sample: false }),
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-empty', finish() {}, fail() {} })
  const measured = JSON.parse(await exec(ctx, 'collect_measure_link', {
    fromTable: 'auth_org', fromColumn: 'parent_id', toTable: 'auth_org', toColumn: 'id',
  }, { agent: { id: 'wiki-collect-empty' } }))
  assert.equal(measured.ok, false)
  assert.match(measured.reason, /没有可测的非空值/)
  const row = (await api.listMaterials(kb)).find((item) => item.sourceRef === 'db:ds1/auth_org')
  assert.equal((row.evidence.relations ?? []).length, 0)
  clearPipelineBinding(task)
})

test('supplementary collect can measure a pair across materials and write the quote back', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  await api.updateBase(kb, { datasourceIds: [7, 8] })
  const mongo = {
    kind: 'db.table', table: 'gpt_learn.conversation', comment: null, rowCount: 10, rowCountKnown: true, sampleRows: 10,
    sampleMode: 'physical-prefix', primaryKey: ['_id'], indexes: [], declaredForeignKeys: [],
    columns: [{ name: 'createBy', dataType: 'string', nullable: true, defaultValue: null, comment: '', role: 'text', nullCount: 0, nonNullCount: 10, distinctCount: 4, distinctApprox: false, sampleRows: 10, domain: { kind: 'summary' }, dictionary: false }],
    relations: [], terms: [],
  }
  const user = {
    kind: 'db.table', table: 'beedo.auth_user', comment: '用户', rowCount: 10, rowCountKnown: true, sampleRows: 10,
    sampleMode: 'latest-by-primary-key', primaryKey: ['id'], indexes: [], declaredForeignKeys: [],
    columns: [{ name: 'id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '主键', role: 'identifier', nullCount: 0, nonNullCount: 10, distinctCount: 10, distinctApprox: false, sampleRows: 10, domain: { kind: 'range', min: '1', max: '10' }, dictionary: false }],
    relations: [], terms: [],
  }
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds8/conversation', datasourceId: 8, knowledgeBaseId: kb,
    content: renderDbTable(mongo), evidence: mongo, ...buildDbAssertions(mongo),
  }, {
    sourceType: 'db', sourceRef: 'db:ds7/auth_user', datasourceId: 7, knowledgeBaseId: kb,
    content: renderDbTable(user), evidence: user, ...buildDbAssertions(user),
  }])
  ctx.provide('localDatasource', {
    get: async (id) => ({ id, type: id === 8 ? 'mongodb' : 'mysql' }),
    measurePairAcross: async () => ({ hits: 4, distinct: 10, valueCount: 4, sample: true }),
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_collect', knowledgeBaseId: kb, steps: [],
    datasourceId: 8, datasourceIds: [7, 8], engine: 'mongodb', packs: ['mysql', 'mongodb'],
    fence: ['conversation', 'auth_user'],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-measure', finish() {}, fail() {} })
  const measured = JSON.parse(await exec(ctx, 'collect_measure_link', {
    fromTable: 'conversation', fromColumn: 'createBy', toTable: 'auth_user', toColumn: 'id',
  }, { agent: { id: 'wiki-collect-measure' } }))
  assert.equal(measured.ok, true)
  assert.match(measured.quote, /口径 采样重叠/)
  const row = await api.getMaterial(stored.ids[0])
  assert.equal(row.evidence.relations[0].verdict, 'review')
  assert.match(row.content, /采样重叠/)
  clearPipelineBinding(task)
})

test('pass_check refuses a zero-hit link and a cross-source page without a measurement', () => {
  const flow = {
    id: 'raw_flow', datasourceId: 7, sourceRef: 'db:ds7/gpt_user_score_flow',
    evidence: {
      table: 'beedo.gpt_user_score_flow',
      relations: [{
        fromTable: 'beedo.gpt_user_score_flow', fromColumn: 'org_id', toTable: 'beedo.auth_org', toColumn: 'id',
        hits: 0, sampleSize: 3, verdict: 'review',
      }],
    },
  }
  const org = { id: 'raw_org', datasourceId: 7, sourceRef: 'db:ds7/auth_org', evidence: { table: 'beedo.auth_org', relations: [] } }
  const user = { id: 'raw_user', datasourceId: 7, sourceRef: 'db:ds7/auth_user', evidence: { table: 'beedo.auth_user', relations: [] } }
  const conversation = {
    id: 'raw_conv', datasourceId: 8, sourceRef: 'db:ds8/gpt_beelink_conversation',
    evidence: { table: 'gpt_learn.gpt_beelink_conversation', relations: [] },
  }
  const pages = [
    { slug: 'table/score_flow', status: 'published', subjectId: 't_flow', published: { body: '积分流水见 [[table/auth_org]]', sources: ['raw_flow'] } },
    { slug: 'table/auth_org', status: 'published', subjectId: 't_org', published: { body: '机构', sources: ['raw_org'] } },
    { slug: 'entity/user', status: 'published', subjectId: 'biz_user', published: { body: '用户', sources: ['raw_user', 'raw_conv'] }, builtFrom: { materials: [{ id: 'raw_user' }, { id: 'raw_conv' }] } },
  ]
  const objects = [
    { id: 't_flow', kind: 'table', identity: { table: 'beedo.gpt_user_score_flow' }, refs: { pageSlug: 'table/score_flow' } },
    { id: 't_org', kind: 'table', identity: { table: 'beedo.auth_org' }, refs: { pageSlug: 'table/auth_org' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects }
  const task = {
    steps: [
      { id: 's1', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'table/score_flow', action: 'published' } },
      { id: 's2', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'table/auth_org', action: 'published' } },
      { id: 's3', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/user', action: 'published' } },
    ],
    scopePages: [],
    scopeMaterials: [flow, org, user, conversation],
  }
  const refused = inspectCompileCheck(svc, task, 'kb')
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /测量未命中的关联不能写成页面链接/)
  assert.match(refused.reason, /跨数据源的页面还没有测量/)
  conversation.evidence.relations = [{
    fromTable: 'gpt_learn.gpt_beelink_conversation', fromColumn: 'createBy', toTable: 'beedo.auth_user', toColumn: 'id',
    hits: 32, sampleSize: 32, verdict: 'review',
  }]
  pages[0].published.body = '积分流水'
  const passed = inspectCompileCheck(svc, task, 'kb')
  assert.equal(passed.ok, true)
})

test('corroborate and measure steps keep the material ids they touched', async () => {
  const task = {
    runId: 'run_audit',
    knowledgeBaseId: 'kb',
    steps: [{
      id: 's1', seq: 1, tool: 'collect_sample_table', status: 'ok',
      target: { ref: 'raw_user' }, wrote: { ref: 'raw_user' },
    }],
  }
  const service = {
    listMaterials: () => [
      { id: 'raw_user', sourceRef: 'db:ds7/auth_user', evidence: { table: 'beedo.auth_user' } },
      { id: 'raw_conv', sourceRef: 'db:ds8/gpt_beelink_conversation', evidence: { table: 'gpt_learn.gpt_beelink_conversation' } },
    ],
    materials: { get: (id) => service.listMaterials().find((row) => row.id === id) },
  }
  await recordPipelineCall(service, task, 'wiki_corroborate_apply', {
    judgements: [{ evidenceAnchors: [{ materialId: 'raw_user', quote: '用户' }] }],
  }, { ok: true, addressed: ['raw_user'] })
  const corroborate = task.steps.find((step) => step.tool === 'wiki_corroborate_apply')
  assert.deepEqual(corroborate.basis.stepIds, ['s1'])
  await recordPipelineCall(service, task, 'wiki_collect_more', {
    tables: ['gpt_beelink_conversation', 'auth_user'], reason: '跨源还没有测量',
  }, { ok: false, reason: '补充采集没有通过检查' })
  const measured = task.steps.find((step) => step.tool === 'wiki_collect_more')
  assert.equal(measured.basis.stepIds.includes('s1'), true)
  assert.equal(measured.target.kind, 'collect_more')
})

test('a rejected corroborate call is refused and a later success recovers it', async () => {
  const task = { runId: 'run_judge', knowledgeBaseId: 'kb', steps: [] }
  const service = { listMaterials: () => [], materials: { get: () => null } }
  await recordPipelineCall(service, task, 'wiki_corroborate_apply', {
    judgements: [{ evidenceAnchors: [{ materialId: 'raw_typo', quote: '用户' }] }],
  }, { applied: 0, rejected: [{ errors: ['unknown material raw_typo'] }], addressed: [] })
  assert.equal(task.steps[0].status, 'refused')
  await recordPipelineCall(service, task, 'wiki_corroborate_apply', {
    judgements: [{ evidenceAnchors: [{ materialId: 'raw_user', quote: '用户' }] }],
  }, { ok: true, applied: 1, addressed: ['raw_user'] })
  const { assessCollect } = await import('../src/run-ledger.js')
  const row = {
    id: 'raw_user', sourceRef: 'db:ds1/users', sourceType: 'db', datasourceId: 1,
    extractBundle: { completeness: { complete: true, gaps: [], abstainReasons: [] } },
    evidence: { kind: 'db.table', table: 'users', rowCount: 1, rowCountKnown: true, sampleRows: 1 },
  }
  const settled = assessCollect([row], new Map(), task.steps)
  assert.equal(settled.status, 'done')
})

test('collect finish accepts counted and sampled tables without a host measure list', async () => {
  const { assessCollect } = await import('../src/run-ledger.js')
  const user = {
    id: 'raw_user', sourceRef: 'db:ds1/auth_user', sourceType: 'db', datasourceId: 1,
    extractBundle: { completeness: { complete: true, gaps: [], abstainReasons: [] } },
    evidence: {
      kind: 'db.table', table: 'auth_user', rowCount: 2, rowCountKnown: true, sampleRows: 2, primaryKey: ['id'],
      columns: [{ name: 'id', role: 'identifier', nonNullCount: 2 }],
      relations: [],
    },
  }
  const ext = {
    id: 'raw_ext', sourceRef: 'db:ds1/auth_user_ext', sourceType: 'db', datasourceId: 1,
    extractBundle: { completeness: { complete: true, gaps: [], abstainReasons: [] } },
    evidence: {
      kind: 'db.table', table: 'auth_user_ext', rowCount: 2, rowCountKnown: true, sampleRows: 2, primaryKey: ['id'],
      columns: [
        { name: 'id', role: 'identifier', nonNullCount: 2 },
        { name: 'user_id', role: 'identifier', nonNullCount: 2 },
      ],
      relations: [],
    },
  }
  const settled = assessCollect([user, ext], new Map(), [])
  assert.equal(settled.accept, true)
})

test('pass_check allows unlinked pages and refuses a written link without a measurement', () => {
  const user = {
    id: 'raw_user', sourceType: 'db', datasourceId: 7, sourceRef: 'db:ds7/auth_user',
    evidence: {
      table: 'beedo.auth_user', rowCount: 2, rowCountKnown: true, sampleRows: 2, primaryKey: ['id'],
      columns: [{ name: 'id', role: 'identifier', nonNullCount: 2 }],
      relations: [],
    },
  }
  const conversation = {
    id: 'raw_conv', sourceType: 'db', datasourceId: 8, sourceRef: 'db:ds8/gpt_beelink_conversation',
    evidence: {
      table: 'gpt_learn.gpt_beelink_conversation', rowCount: 2, rowCountKnown: true, sampleRows: 2, primaryKey: ['_id'],
      columns: [
        { name: '_id', role: 'identifier', nonNullCount: 2 },
        { name: 'createBy', role: 'identifier', nonNullCount: 2 },
      ],
      relations: [],
    },
  }
  const pages = [
    { slug: 'entity/auth_user', status: 'published', subjectId: 't_user', published: { body: '用户', sources: ['raw_user'] } },
    { slug: 'entity/conversation', status: 'published', subjectId: 't_conv', published: { body: '会话', sources: ['raw_conv'] } },
  ]
  const objects = [
    { id: 't_user', kind: 'table', identity: { table: 'beedo.auth_user' }, refs: { pageSlug: 'entity/auth_user' } },
    { id: 't_conv', kind: 'table', identity: { table: 'gpt_learn.gpt_beelink_conversation' }, refs: { pageSlug: 'entity/conversation' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects }
  const task = {
    steps: [
      { id: 's1', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/auth_user', action: 'published' } },
      { id: 's2', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/conversation', action: 'published' } },
    ],
    scopePages: [],
    scopeMaterials: [user, conversation],
  }
  assert.equal(inspectCompileCheck(svc, task, 'kb').ok, true)
  pages[1].published.body = '会话见 [[entity/auth_user]]'
  const refused = inspectCompileCheck(svc, task, 'kb')
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /还没有测量/)
  conversation.evidence.relations = [{
    fromTable: 'gpt_learn.gpt_beelink_conversation', fromColumn: 'createBy', toTable: 'beedo.auth_user', toColumn: 'id',
    hits: 2, sampleSize: 2, verdict: 'review',
  }]
  pages[0].published.body = '用户见 [[entity/conversation]]'
  assert.equal(inspectCompileCheck(svc, task, 'kb').ok, true)
})

test('pass_check uses the same link rule on a shop fixture', () => {
  const order = {
    id: 'raw_order', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_order',
    evidence: {
      table: 'shop.shop_order', rowCount: 2, rowCountKnown: true, sampleRows: 2, primaryKey: ['id'],
      columns: [{ name: 'id', role: 'identifier', nonNullCount: 2 }],
      relations: [],
    },
  }
  const invoice = {
    id: 'raw_invoice', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/invoice',
    evidence: {
      table: 'shop.invoice', rowCount: 2, rowCountKnown: true, sampleRows: 2, primaryKey: ['id'],
      columns: [
        { name: 'id', role: 'identifier', nonNullCount: 2 },
        { name: 'order_ref', role: 'identifier', nonNullCount: 2 },
      ],
      relations: [],
    },
  }
  const pages = [
    { slug: 'entity/shop_order', status: 'published', subjectId: 't_order', published: { body: '订单', sources: ['raw_order'] } },
    { slug: 'entity/invoice', status: 'published', subjectId: 't_invoice', published: { body: '发票', sources: ['raw_invoice'] } },
  ]
  const objects = [
    { id: 't_order', kind: 'table', identity: { table: 'shop.shop_order' }, refs: { pageSlug: 'entity/shop_order' } },
    { id: 't_invoice', kind: 'table', identity: { table: 'shop.invoice' }, refs: { pageSlug: 'entity/invoice' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects }
  const task = {
    steps: [
      { id: 's1', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/shop_order', action: 'published' } },
      { id: 's2', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/invoice', action: 'published' } },
    ],
    scopePages: [],
    scopeMaterials: [order, invoice],
  }
  assert.equal(inspectCompileCheck(svc, task, 'kb').ok, true)
  pages[1].published.body = '发票见 [[entity/shop_order]]'
  const refused = inspectCompileCheck(svc, task, 'kb')
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /还没有测量/)
  invoice.evidence.relations = [{
    fromTable: 'shop.invoice', fromColumn: 'order_ref', toTable: 'shop.shop_order', toColumn: 'id',
    hits: 2, sampleSize: 2, verdict: 'review',
  }]
  pages[0].published.body = '订单见 [[entity/invoice]]'
  assert.equal(inspectCompileCheck(svc, task, 'kb').ok, true)
})

test('pass_check reads value domains from the column, not from another column token', () => {
  const order = {
    id: 'raw_order', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_order',
    content: 'shop_order status PAID note CLOSED',
    evidence: {
      table: 'shop.shop_order', rowCount: 2, rowCountKnown: true, sampleRows: 2,
      columns: [
        {
          name: 'status', comment: 'PAID-已支付,CLOSED-已关闭',
          domain: { kind: 'values', values: [{ value: 'PAID', count: 2, share: 1 }] },
        },
        {
          name: 'note', comment: '备注',
          domain: { kind: 'values', values: [{ value: 'CLOSED', count: 1, share: 0.5 }] },
        },
      ],
      relations: [],
    },
  }
  const pages = [
    { slug: 'entity/shop_order', status: 'published', subjectId: 't_order', pageType: 'entity', published: { body: '订单状态写 CLOSED', sources: ['raw_order'] } },
  ]
  const objects = [
    { id: 't_order', kind: 'table', identity: { table: 'shop.shop_order' }, refs: { pageSlug: 'entity/shop_order' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects }
  const task = {
    steps: [{ id: 's1', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/shop_order', action: 'published' } }],
    scopePages: [],
    scopeMaterials: [order],
  }
  const refused = inspectCompileCheck(svc, task, 'kb')
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /status=CLOSED/)
  pages[0].published.body = '订单状态写 PAID'
  assert.equal(inspectCompileCheck(svc, task, 'kb').ok, true)
})

test('pass_check requires a measurement for ungrounded entity pages that cite tables', () => {
  const order = {
    id: 'raw_order', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/shop_order',
    evidence: { table: 'shop.shop_order', rowCount: 2, rowCountKnown: true, sampleRows: 2, relations: [] },
  }
  const invoice = {
    id: 'raw_invoice', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/invoice',
    evidence: { table: 'shop.invoice', rowCount: 2, rowCountKnown: true, sampleRows: 2, relations: [] },
  }
  const pages = [
    { slug: 'entity/order', status: 'published', subjectId: 'biz_order', pageType: 'entity', published: { body: '订单', sources: ['raw_order'] } },
    { slug: 'entity/invoice', status: 'published', subjectId: 'biz_invoice', pageType: 'entity', published: { body: '发票见 [[entity/order]]', sources: ['raw_invoice'] } },
  ]
  const objects = [
    { id: 'biz_order', kind: 'entity', title: '订单', evidenceIds: ['raw_order'] },
    { id: 'biz_invoice', kind: 'entity', title: '发票', evidenceIds: ['raw_invoice'] },
    { id: 't_order', kind: 'table', identity: { table: 'shop.shop_order' } },
    { id: 't_invoice', kind: 'table', identity: { table: 'shop.invoice' } },
    { id: 'g_order', kind: 'grounding', identity: { bizId: 'biz_order', techId: 't_order' } },
    { id: 'g_invoice', kind: 'grounding', identity: { bizId: 'biz_invoice', techId: 't_invoice' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects }
  const task = {
    steps: [
      { id: 's1', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/order', action: 'published' } },
      { id: 's2', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/invoice', action: 'published' } },
    ],
    scopePages: [],
    scopeMaterials: [order, invoice],
  }
  const refused = inspectCompileCheck(svc, task, 'kb')
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /还没有测量/)
  invoice.evidence.relations = [{
    fromTable: 'shop.invoice', fromColumn: 'order_ref', toTable: 'shop.shop_order', toColumn: 'id',
    hits: 2, sampleSize: 2, verdict: 'review',
  }]
  pages[0].published.body = '订单见 [[entity/invoice]]'
  assert.equal(inspectCompileCheck(svc, task, 'kb').ok, true)
})

test('pass_check judges the column pair the page names', () => {
  const invoice = {
    id: 'raw_invoice', sourceType: 'db', datasourceId: 3, sourceRef: 'db:ds3/invoice',
    evidence: {
      table: 'shop.invoice', rowCount: 2, rowCountKnown: true, sampleRows: 2,
      relations: [
        { fromTable: 'shop.invoice', fromColumn: 'order_ref', toTable: 'shop.shop_order', toColumn: 'id', hits: 2, sampleSize: 2, verdict: 'review' },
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
    { slug: 'entity/invoice', status: 'published', subjectId: 't_invoice', pageType: 'entity', published: { body: '发票按 invoice.order_ref 与 shop_order.id 关联，见 [[entity/shop_order]]', sources: ['raw_invoice'] } },
  ]
  const objects = [
    { id: 't_order', kind: 'table', identity: { table: 'shop.shop_order' }, refs: { pageSlug: 'entity/shop_order' } },
    { id: 't_invoice', kind: 'table', identity: { table: 'shop.invoice' }, refs: { pageSlug: 'entity/invoice' } },
  ]
  const svc = { pages: () => pages, listCanonical: () => objects }
  const task = {
    steps: [
      { id: 's1', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/shop_order', action: 'published' } },
      { id: 's2', tool: 'wiki_apply_decision', status: 'ok', wrote: { ref: 'entity/invoice', action: 'published' } },
    ],
    scopePages: [],
    scopeMaterials: [order, invoice],
  }
  assert.equal(inspectCompileCheck(svc, task, 'kb').ok, true)
  pages[1].published.body = '发票按 invoice.buyer_ref 与 shop_order.buyer_id 关联，见 [[entity/shop_order]]'
  const refused = inspectCompileCheck(svc, task, 'kb')
  assert.equal(refused.ok, false)
  assert.match(refused.reason, /测量未命中/)
})

test('sample keeps the earlier count time and writes both windows into the material', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  const countedAt = '2026-12-24T01:00:00.000Z'
  const evidence = tableEvidence({
    comment: '订单', table: 'shop_order', rowCount: 2, rowCountKnown: true, sampleRows: 0, countedAt,
    columns: [{ ...tableEvidence().columns[0], comment: '主键' }],
  })
  await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/shop_order', datasourceId: 1, knowledgeBaseId: kb,
    content: renderDbTable(evidence), evidence, ...buildDbAssertions(evidence),
  }])
  ctx.provide('localDatasource', {
    sampleTable: async (_id, table, limit) => {
      const sampled = tableEvidence({
        comment: '订单', table, rowCount: 2, rowCountKnown: true, sampleRows: 2, sampleMode: 'physical-prefix',
        columns: [{ ...tableEvidence().columns[0], comment: '主键', sampleRows: 2, nonNullCount: 2, distinctCount: 2 }],
      })
      return {
        material: {
          sourceType: 'db', sourceRef: `db:ds1/${table}`, datasourceId: 1,
          content: renderDbTable(sampled), evidence: sampled, ...buildDbAssertions(sampled),
        },
        sampleRows: 2, sampleMode: 'physical-prefix', sampleLimit: limit, truncated: false, rowCount: 2, rowCountKnown: true,
      }
    },
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_window', knowledgeBaseId: kb,
    datasourceId: 1, engine: 'mysql', fence: ['shop_order'], packs: ['mysql'], steps: [],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-window', finish() {}, fail() {} })
  const sampled = JSON.parse(await exec(ctx, 'collect_sample_table', { table: 'shop_order' }, { agent: { id: 'wiki-collect-window' } }))
  assert.equal(sampled.ok, true)
  const row = (await api.listMaterials(kb)).find((item) => item.sourceRef === 'db:ds1/shop_order')
  assert.equal(row.evidence.countedAt, countedAt)
  assert.equal(typeof row.evidence.sampledAt, 'string')
  assert.match(row.content, new RegExp(`计数时间 ${countedAt}`))
  assert.match(row.content, /采样时间 /)
  const brief = JSON.parse(await exec(ctx, 'collect_evidence', { materialId: row.id }, { agent: { id: 'wiki-collect-window' } }))
  assert.equal(brief.windows.countedAt, countedAt)
  assert.equal(brief.windows.sampledAt, row.evidence.sampledAt)
  clearPipelineBinding(task)
})

test('supplementary collect reuses a full-table measurement instead of writing a sample caliber', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  await api.updateBase(kb, { datasourceIds: [3, 8] })
  const relation = {
    kind: 'directed', fromTable: 'shop.invoice', fromColumn: 'order_ref', toTable: 'shop.shop_order', toColumn: 'id',
    hits: 2, sampleSize: 2, sourceDistinct: 2, targetDistinct: 2, capped: false, verdict: 'review',
    caliber: 'distinct', measuredAt: '2026-12-24T01:02:00.000Z',
  }
  const invoice = {
    kind: 'db.table', table: 'shop.invoice', comment: '发票', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    sampleMode: 'physical-prefix', primaryKey: ['id'], indexes: [], declaredForeignKeys: [],
    columns: [{ name: 'order_ref', dataType: 'bigint', nullable: false, defaultValue: null, comment: '订单', role: 'identifier', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: 2, domain: { kind: 'range', min: '1', max: '2' }, dictionary: false }],
    relations: [relation], terms: [],
  }
  const order = {
    kind: 'db.table', table: 'shop.shop_order', comment: '订单', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    sampleMode: 'physical-prefix', primaryKey: ['id'], indexes: [], declaredForeignKeys: [],
    columns: [{ name: 'id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '主键', role: 'identifier', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: 2, domain: { kind: 'range', min: '1', max: '2' }, dictionary: false }],
    relations: [], terms: [],
  }
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds3/invoice', datasourceId: 3, knowledgeBaseId: kb,
    content: renderDbTable(invoice), evidence: invoice, ...buildDbAssertions(invoice),
  }, {
    sourceType: 'db', sourceRef: 'db:ds8/shop_order', datasourceId: 8, knowledgeBaseId: kb,
    content: renderDbTable(order), evidence: order, ...buildDbAssertions(order),
  }])
  let measured = 0
  ctx.provide('localDatasource', {
    get: async (id) => ({ id, type: id === 8 ? 'mongodb' : 'mysql' }),
    measurePairAcross: async () => {
      measured += 1
      return { hits: 1, distinct: 1, valueCount: 1, sample: true }
    },
  })
  const task = {
    id: 'job_collect', kind: 'collect', runId: 'run_reuse', knowledgeBaseId: kb, steps: [],
    datasourceId: 3, datasourceIds: [3, 8], engine: 'mysql', packs: ['mysql', 'mongodb'],
    fence: ['invoice', 'shop_order'],
  }
  setPipelineBinding({ task, sessionId: 'wiki-collect-reuse', finish() {}, fail() {} })
  const reused = JSON.parse(await exec(ctx, 'collect_measure_link', {
    fromTable: 'invoice', fromColumn: 'order_ref', toTable: 'shop_order', toColumn: 'id',
  }, { agent: { id: 'wiki-collect-reuse' } }))
  assert.equal(reused.ok, true)
  assert.equal(reused.reused, true)
  assert.equal(measured, 0)
  assert.match(reused.quote, /口径 不同值重叠/)
  const row = await api.getMaterial(stored.ids[0])
  assert.equal(row.evidence.relations[0].caliber, 'distinct')
  clearPipelineBinding(task)
})

test('wiki_collect_more starts a collect child and clears extract_stale after reseal', async () => {
  const ctx = stubCtx()
  const api = await open(ctx)
  const kb = (await api.bases())[0].id
  await api.updateBase(kb, { datasourceIds: [1] })
  const evidence = {
    kind: 'db.table', table: 'shop_order', comment: '订单', rowCount: 2, rowCountKnown: true, sampleRows: 2,
    sampleMode: 'physical-prefix', primaryKey: ['id'], indexes: [], declaredForeignKeys: [],
    columns: [{ name: 'id', dataType: 'bigint', nullable: false, defaultValue: null, comment: '主键', role: 'identifier', nullCount: 0, nonNullCount: 2, distinctCount: 2, distinctApprox: false, sampleRows: 2, domain: { kind: 'range', min: '1', max: '2', caliber: 'distinct' }, dictionary: false }],
    relations: [], terms: [],
  }
  const stored = await api.captureAll([{
    sourceType: 'db', sourceRef: 'db:ds1/shop_order', datasourceId: 1, knowledgeBaseId: kb,
    content: `${renderDbTable(evidence)}\n订单原文`, evidence, ...buildDbAssertions(evidence),
  }])
  const id = stored.ids[0]
  const agents = new Map()
  const compileAgent = { id: 'wiki-compile-more', session: { id: 'wiki-compile-more' } }
  agents.set(compileAgent.id, compileAgent)
  ctx.provide('agents', { get: (sessionId) => agents.get(sessionId) })
  ctx.provide('agentPresets', { resolve: async (presetId) => ({ id: presetId }) })
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'test', model: 'test' }) })
  ctx.provide('localDatasource', { get: async () => ({ id: 1, type: 'mysql' }) })
  ctx.provide('subagents', {
    startActivation: async (opts) => {
      assert.equal(String(opts.childId).startsWith('wiki-collect-'), true)
      assert.equal(opts.provider, 'spawn')
      assert.equal(opts.parent, compileAgent)
      let idleResolve
      const idle = new Promise((resolve) => { idleResolve = resolve })
      const child = { id: opts.childId, session: { id: opts.childId }, whenIdle: () => idle, cancel() {} }
      agents.set(opts.childId, child)
      queueMicrotask(async () => {
        for (let i = 0; i < 20 && !pipelineBindingFor(child); i += 1) await Promise.resolve()
        const sealed = JSON.parse(await exec(ctx, 'collect_extract_commit', {
          materialId: id,
          nodes: [{
            id: 'n1', kind: 'concept', title: '订单', support: 'direct', confidence: 0.8,
            evidenceAnchors: [{ materialId: id, ref: 'shop_order', locator: 'shop_order', quote: '订单原文' }],
          }],
          completeness: { complete: true, score: 1, gaps: [], abstainReasons: [] },
        }, { agent: child }))
        if (sealed.verdict !== 'complete') {
          pipelineBindingFor(child)?.fail(new Error(sealed.reason || sealed.error || 'reseal failed'))
          idleResolve()
          return
        }
        pipelineBindingFor(child)?.finish({ ok: true, status: 'done' })
        idleResolve()
      })
      return { childId: opts.childId, result: Promise.resolve({}), dispose: async () => { agents.delete(opts.childId) } }
    },
  })
  const task = {
    id: 'job_compile', kind: 'compile', runId: 'run_more', knowledgeBaseId: kb, steps: [],
    scopeMaterialIds: [id], sessionId: compileAgent.id, controller: new AbortController(),
  }
  setPipelineBinding({ task, sessionId: compileAgent.id, finish() {}, fail() {} })
  const before = await api.getMaterial(id)
  before.artifacts = { extract: { fp: 'stale', hash: 'h0' } }
  const more = JSON.parse(await exec(ctx, 'wiki_collect_more', {
    knowledgeBaseId: kb, tables: ['shop_order'], reason: '抽取过期',
  }, { agent: compileAgent }))
  assert.equal(more.ok, true, more.reason)
  assert.equal(typeof more.runId, 'string')
  const after = await api.getMaterial(id)
  assert.equal(after.extractBundle?.sealed, true)
  assert.notEqual(after.artifacts?.extract?.fp, 'stale')
  const checked = inspectCompileCheck({
    pages: () => [],
    listCanonical: () => [],
    listMaterials: () => [after],
  }, { ...task, scopeMaterials: [after], steps: [] }, kb)
  assert.equal(checked.findings.some((item) => item.code === 'extract_stale'), false)
  clearPipelineBinding(task)
})
