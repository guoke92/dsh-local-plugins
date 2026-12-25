import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isProcessInterruption } from '../src/compile-rounds.js'
import { agentPrompt, resolvePacks } from '../src/tool-packs.js'
import { extractFp, needsCompile, needsDeepExtract } from '../src/invariants.js'

test('a process interruption is not a content gap, and compile loads one session of tools', () => {
  assert.equal(isProcessInterruption('pipeline lead unavailable (pipeline lead idle without wiki_pipeline_finish)'), true)
  assert.equal(isProcessInterruption('auth_menu 没有列注释，不建字典'), false)
  const packs = resolvePacks({ kind: 'compile', sourceTypes: ['db'] })
  const prompt = agentPrompt('compile', packs, { sourceTypes: ['db'], materials: [{ id: 'raw_0' }] })
  assert.match(prompt, /raw_0/)
  assert.match(prompt, /wiki_get_material/)
  assert.match(prompt, /wiki_apply_decision/)
  assert.match(prompt, /wiki_corroborate_apply/)
  assert.match(prompt, /wiki_pass_identity/)
  assert.match(prompt, /wiki_coverage/)
  assert.equal(packs.tools.includes('wiki_corroborate_apply'), true)
  assert.equal(packs.tools.includes('wiki_apply_decision'), true)
  assert.equal(packs.tools.includes('wiki_coverage'), true)
  assert.equal(packs.tools.includes('wiki_graph_expand'), true)
  assert.doesNotMatch(prompt, /这一轮只判断同指/)
  assert.doesNotMatch(prompt, /create_by/)
})

test('a finished extract is skipped until that generation changes', () => {
  const material = {
    evidence: { table: 'shop_order', columns: [{ name: 'placed_at', comment: '下单时间' }] },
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
