import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTaskRunner } from '../src/tasks.js'
import { runDecisionBatch } from '../src/pipeline.js'

test('a task can pause, resume, and cancel between steps', async () => {
  const tasks = createTaskRunner()
  let release
  const started = tasks.start('collect', async (task) => {
    await new Promise((resolve) => { release = resolve })
    await task.gate()
    return { captured: 1 }
  })
  assert.equal(started.status, 'running')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(tasks.pause().status, 'paused')
  release()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(tasks.current().status, 'paused')
  tasks.resume()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(tasks.current().status, 'done')
  assert.equal(tasks.current().result.captured, 1)
})

test('a degraded result stays done but records done_partial', async () => {
  const tasks = createTaskRunner()
  tasks.start('collect', async () => ({ status: 'done_partial', degraded: true, reason: 'lead idle', captured: 2 }))
  await new Promise((resolve) => setImmediate(resolve))
  const current = tasks.current()
  assert.equal(current.status, 'done')
  assert.equal(current.phase, 'done_partial')
  assert.equal(current.message, 'lead idle')
  assert.equal(current.result.captured, 2)
})

test('cancel rejects the paused step and keeps the task cancelled', async () => {
  const tasks = createTaskRunner()
  let reached
  tasks.start('compile', async (task) => {
    task.status = 'paused'
    reached = true
    await task.gate()
    return { decided: 1 }
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(reached, true)
  assert.equal(tasks.cancel().status, 'cancelled')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(tasks.current().status, 'cancelled')
})

test('an aborted compile does not mark the material failed', async () => {
  const transitions = []
  await assert.rejects(() => runDecisionBatch([{ id: 'raw_abc123', status: 'captured' }], {
    signal: AbortSignal.abort(),
    decide: async () => [],
    context: () => ({}),
    materials: { transition: async (id, status) => { transitions.push([id, status]) } },
    env: {},
  }), (error) => error.code === 'cancelled')
  assert.deepEqual(transitions, [])
})

test('settleRound reports terminal state, not call counts', async () => {
  const { settleRound } = await import('../src/settle.js')
  const sealed = (origin) => ({
    id: 'raw_a1', sourceType: 'db', status: 'decided',
    evidence: { table: 't', columns: [] }, artifacts: {},
    extractBundle: { sealed: true, nodes: [{ id: 'n', origin }], links: [], completeness: { complete: true, score: 1, abstainReasons: [] } },
  })
  const material = sealed('model')
  material.artifacts = { extract: { fp: '', hash: '', verdict: 'complete' } }
  const fresh = (await import('../src/invariants.js')).extractFp(material)
  material.artifacts.extract.fp = fresh

  const ok = settleRound({ kind: 'collect', materials: [material] })
  assert.equal(ok.ok, true)

  const unsealed = { ...material, extractBundle: { ...material.extractBundle, sealed: false } }
  assert.equal(settleRound({ kind: 'collect', materials: [unsealed] }).ok, false)

  const incomplete = {
    ...material,
    extractBundle: { ...material.extractBundle, completeness: { complete: false, score: 0.2, abstainReasons: ['no_model'] } },
  }
  const verdict = settleRound({ kind: 'collect', materials: [incomplete] })
  assert.equal(verdict.ok, false)
  assert.match(verdict.reasons.join(';'), /完整性结论未达成/)

  const compile = settleRound({ kind: 'compile', materials: [material], effectiveWrites: 0 })
  assert.equal(compile.ok, false)
  assert.match(compile.reasons.join(';'), /没有实际写入/)
  assert.equal(settleRound({ kind: 'compile', materials: [material], effectiveWrites: 1 }).ok, true)
  // 空批不是失败：没有过期原料时，本轮产出是 lead 的印证写入
  assert.equal(settleRound({ kind: 'compile', materials: [], effectiveWrites: 1 }).ok, true)
})

test('settleTask reads real writes and only the round batch', async () => {
  const { createWikiService } = await import('../src/service.js')
  const { createMemoryTable } = await import('../src/store.js')
  const { buildDbAssertions } = await import('../../contracts/src/index.js')
  const domain = () => {
    const tables = new Map()
    return { table: (name) => { if (!tables.has(name)) tables.set(name, createMemoryTable()); return tables.get(name) } }
  }
  const evidence = (table) => ({
    kind: 'db.table', table, comment: table, rowCount: 2, sampleRows: 2, sampleMode: 'full',
    primaryKey: ['id'], indexes: [], declaredForeignKeys: [],
    columns: [{
      name: 'id', dataType: 'bigint', nullable: false, comment: 'ID', role: 'identifier',
      domain: { kind: 'range', min: '1', max: '2' }, dictionary: false,
    }],
    relations: [], terms: [],
  })
  const svc = createWikiService({ domain: domain() })
  const base = await svc.bases.create({ name: '库', description: '', datasourceIds: [1] })
  const captured = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/t1', datasourceId: 1, knowledgeBaseId: base.id,
    content: 't1', evidence: evidence('t1'), ...buildDbAssertions(evidence('t1')),
  })

  // 编译判定读真实写盘次数：编译前取基线，编译后应为成功
  const mark = svc.writeMark()
  await svc.compile({ knowledgeBaseId: base.id })
  const withWrites = await svc.settleTask({ kind: 'compile', knowledgeBaseId: base.id, materialIds: [captured.id], writeMark: mark })
  assert.equal(withWrites.ok, true, withWrites.reasons.join('; '))

  // 同一基线再判定一次：这一轮确实没有新写入
  const settledMark = svc.writeMark()
  const noWrites = await svc.settleTask({ kind: 'compile', knowledgeBaseId: base.id, materialIds: [captured.id], writeMark: settledMark })
  assert.equal(noWrites.ok, false)
  assert.match(noWrites.reasons.join(';'), /没有实际写入/)

  // 本批已封印，库外另一条未封印原料不该拖累它
  await svc.scaffoldExtract([captured.id])
  await svc.sealExtract(captured.id, { complete: true, score: 1, gaps: [], abstainReasons: [] })
  const outsider = await svc.materials.capture({
    sourceType: 'db', sourceRef: 'db:ds1/t2', datasourceId: 1, knowledgeBaseId: base.id,
    content: 't2', evidence: evidence('t2'), ...buildDbAssertions(evidence('t2')),
  })
  const scoped = await svc.settleTask({ kind: 'collect', knowledgeBaseId: base.id, materialIds: [captured.id] })
  assert.equal(scoped.ok, true, `a material outside this round does not fail the batch: ${scoped.reasons.join('; ')}`)

  // 同一轮里带上那条未封印原料，判定必须失败——这才是范围真正的差别
  const widened = await svc.settleTask({
    kind: 'collect', knowledgeBaseId: base.id, materialIds: [captured.id, outsider.id],
  })
  assert.equal(widened.ok, false, 'an unsealed material inside the round fails it')
  assert.match(widened.reasons.join(';'), /尚未封印/)

  // 没有 materialIds 时范围是空的：失败原因是「没有可判定的原料」，不是整库里的未封印原料
  const unscoped = await svc.settleTask({ kind: 'collect', knowledgeBaseId: base.id })
  assert.equal(unscoped.ok, false)
  assert.match(unscoped.reasons.join(';'), /没有可判定的原料/)
})
