import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  compileBatches, compileCheckStep, compileRoundPlan, compileWriteStep, isProcessInterruption, runCompileRounds,
} from '../src/compile-rounds.js'
import { buildCompilePrompt } from '../src/pipeline-lead.js'
import { leadToolsFor } from '../src/source-profiles.js'
import { extractFp, needsCompile, needsDeepExtract } from '../src/invariants.js'

const materials = Array.from({ length: 11 }, (_, index) => ({ id: `raw_${index}` }))

test('batches stay in source order and do not group by column comments', () => {
  const batches = compileBatches([
    { id: 'a', extractBundle: { nodes: [{ kind: 'concept', title: '创建时间' }] } },
    { id: 'b', extractBundle: { nodes: [{ kind: 'concept', title: '用户' }] } },
    { id: 'c', extractBundle: { nodes: [{ kind: 'concept', title: '创建时间' }, { kind: 'concept', title: '用户' }] } },
    { id: 'd', extractBundle: { nodes: [{ kind: 'column', title: 'user_id' }] } },
  ])
  assert.equal(batches.length, 1)
  assert.equal(batches[0].title, '本批')
  assert.deepEqual(batches[0].materialIds, ['a', 'b', 'c', 'd'])
})

test('materials are chunked in order once they pass the batch limit', () => {
  const batches = compileBatches(materials)
  assert.equal(batches.length, 2)
  assert.deepEqual(batches[0].materialIds, materials.slice(0, 8).map((item) => item.id))
  assert.deepEqual(batches[1].materialIds, ['raw_8', 'raw_9', 'raw_10'])
  assert.equal(batches[0].title, '第 1 批')
  assert.equal(batches.some((batch) => batch.title.includes('权限')), false)
})

test('the compile plan is identity batches only', () => {
  const plan = compileRoundPlan(materials.slice(0, 2))
  assert.deepEqual(plan.map((step) => step.phase), ['identity'])
  assert.equal(plan[0].title, '本批同指')
  assert.deepEqual(plan[0].batch.materialIds, ['raw_0', 'raw_1'])
  assert.equal(compileRoundPlan([]).length, 0)
  const write = compileWriteStep(plan[0].batch, [{ action: 'upsert_canonical', title: '用户' }])
  assert.equal(write.phase, 'write')
  assert.equal(write.decisions[0].title, '用户')
  assert.equal(compileCheckStep().phase, 'check')
})

test('a stopped round does not cancel the rounds after it', async () => {
  const plan = compileRoundPlan(materials.slice(0, 2))
  const extra = { phase: 'identity', title: '第 2 批同指', batch: { id: 'batch:2', materialIds: ['raw_2'] } }
  const seen = []
  const rounds = await runCompileRounds([plan[0], extra], async (step) => {
    seen.push(step.title)
    if (step.title === '本批同指') throw new Error('pipeline lead idle without wiki_pipeline_finish')
    return { status: 'done', addressed: ['raw_2'], decisions: [] }
  })
  assert.deepEqual(seen, ['本批同指', '第 2 批同指'])
  assert.equal(rounds[0].finished, false)
  assert.match(rounds[0].reason, /wiki_pipeline_finish/)
  assert.equal(rounds[1].finished, true)
  assert.equal(rounds[1].lead.addressed[0], 'raw_2')
})

test('cancellation still stops the remaining rounds', async () => {
  const plan = compileRoundPlan(materials.slice(0, 1))
  await assert.rejects(
    () => runCompileRounds(plan, async () => {
      const err = new Error('cancelled')
      err.code = 'cancelled'
      throw err
    }),
    (err) => err?.code === 'cancelled',
  )
})

test('a process interruption is not a content gap, and each round says its own job', () => {
  assert.equal(isProcessInterruption('pipeline lead unavailable (pipeline lead idle without wiki_pipeline_finish)'), true)
  assert.equal(isProcessInterruption('auth_menu 没有列注释，不建字典'), false)
  const identity = buildCompilePrompt({
    knowledgeBaseId: 'kb',
    phase: 'identity',
    batch: { title: '用户', materialIds: ['raw_0'] },
    sourceTypes: ['db'],
  })
  const write = buildCompilePrompt({
    knowledgeBaseId: 'kb',
    phase: 'write',
    batch: { title: '用户', materialIds: ['raw_0'] },
    decisions: [{ action: 'merge_identity', title: '用户', materialIds: ['raw_0'] }],
    sourceTypes: ['db'],
  })
  const check = buildCompilePrompt({ knowledgeBaseId: 'kb', phase: 'check', sourceTypes: ['db'] })
  assert.match(identity, /这一轮只判断同指/)
  assert.match(identity, /materialIds=raw_0/)
  assert.match(identity, /不写页面/)
  assert.match(identity, /wiki_get_material/)
  assert.match(identity, /upsert_canonical/)
  assert.doesNotMatch(identity, /wiki_apply_decision/)
  assert.doesNotMatch(identity, /wiki_graph_expand/)
  assert.match(write, /一次 wiki_apply_decision 只提交一页/)
  assert.match(write, /merge_identity 用户/)
  assert.match(write, /concept 写/)
  assert.match(write, /relation 写/)
  assert.doesNotMatch(identity, /创建时间/)
  assert.match(check, /不要改页面/)
  assert.match(check, /wiki_graph_expand/)
  assert.equal(leadToolsFor('compile', ['db'], 'identity').includes('wiki_corroborate_apply'), true)
  assert.equal(leadToolsFor('compile', ['db'], 'identity').includes('wiki_pass_identity'), true)
  assert.match(identity, /wiki_pass_identity/)
  assert.equal(leadToolsFor('compile', ['db'], 'identity').includes('wiki_apply_decision'), false)
  assert.equal(leadToolsFor('compile', ['db'], 'check').includes('wiki_coverage'), true)
  assert.equal(leadToolsFor('compile', ['db'], 'check').includes('wiki_apply_decision'), false)
})

test('a finished extract is skipped until that generation changes', () => {
  const material = {
    evidence: { table: 'auth_user', columns: [{ name: 'create_time', comment: '创建时间' }] },
    extractBundle: { completeness: { complete: true } },
  }
  const fp = extractFp(material)
  const ready = { ...material, artifacts: { extract: { fp, hash: 'h1' } } }
  assert.equal(needsDeepExtract(ready), false)
  assert.equal(needsCompile(ready), true)
  const compiled = { ...ready, artifacts: { extract: { fp, hash: 'h1' }, closed: { fp, hash: 'h1', outcome: 'closed' } } }
  assert.equal(needsCompile(compiled), false)
  const revised = { ...compiled, artifacts: { extract: { fp, hash: 'h2' }, closed: { fp, hash: 'h1', outcome: 'closed' } } }
  assert.equal(needsCompile(revised), true)
  const scaffold = { ...material, extractBundle: { completeness: { complete: false, abstainReasons: ['no_model'] } } }
  assert.equal(needsDeepExtract(scaffold), true)
  assert.equal(needsCompile(scaffold), false)
})
