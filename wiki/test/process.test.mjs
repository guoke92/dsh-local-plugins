import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assignPages, collectMaterialChange, compileLedger, scopePagesFor } from '../src/process.js'
import { compileWritePlan } from '../src/compile-rounds.js'

test('an unchanged recapture is kept, a changed one is refreshed', () => {
  const row = { id: 'raw_abc123', sourceRef: 'db:ds1/orders', contentHash: 'a', structureHash: 'b', profileHash: 'c' }
  assert.equal(collectMaterialChange(null, row, false).action, 'captured')
  assert.equal(collectMaterialChange({ contentHash: 'a', structureHash: 'b', profileHash: 'c' }, row, true).action, 'kept')
  assert.equal(collectMaterialChange({ contentHash: 'a', structureHash: 'b', profileHash: 'c' }, row, true).note, 'kept')
  assert.equal(collectMaterialChange({ contentHash: 'z', structureHash: 'b', profileHash: 'c' }, row, false).action, 'refreshed')
  const evidenceChanged = {
    ...row,
    evidence: { relations: [{ verdict: 'accepted' }] },
    assertions: null,
  }
  assert.equal(collectMaterialChange({
    contentHash: 'a', structureHash: 'b', profileHash: 'c', evidence: { relations: [{ verdict: 'candidate' }] }, assertions: null,
  }, evidenceChanged, false).action, 'refreshed')
})

test('a page cited by two batches is assigned only to the earlier one', () => {
  const pages = [{ slug: 'concept/user', sources: ['raw_a', 'raw_b'] }, { slug: 'entity/order', sources: ['raw_b'] }]
  const assigned = assignPages([
    { materialIds: ['raw_a'] },
    { materialIds: ['raw_b'] },
  ], pages)
  assert.deepEqual(assigned.get('raw_a').map((page) => page.slug), ['concept/user'])
  assert.deepEqual(assigned.get('raw_b').map((page) => page.slug), ['entity/order'])
})

test('a citing page left untouched keeps the material open', () => {
  const pages = [{
    slug: 'concept/user',
    title: '用户',
    published: { sources: ['raw_menu'] },
  }, {
    slug: 'entity/menu',
    title: '菜单',
    published: { sources: ['raw_other'] },
  }]
  const scope = scopePagesFor(pages, ['raw_menu'])
  assert.deepEqual(scope.map((page) => page.slug), ['concept/user'])
  const ledger = compileLedger({
    materials: [{ id: 'raw_menu', sourceRef: 'auth_menu' }],
    scopePages: scope,
    written: [{ slug: 'entity/auth_menu', action: 'published', title: '菜单', evidenceRefs: ['raw_menu'] }],
    kept: [],
  })
  assert.equal(ledger.changes.find((change) => change.ref === 'concept/user').action, 'open')
  assert.equal(ledger.changes.find((change) => change.ref === 'raw_menu').action, 'open')
  assert.deepEqual(ledger.closedIds, [])
})

test('writing the new page and keeping the concept closes the generation', () => {
  const scope = [{ slug: 'concept/user', title: '用户', sources: ['raw_menu'] }]
  const ledger = compileLedger({
    materials: [{ id: 'raw_menu', sourceRef: 'auth_menu' }],
    scopePages: scope,
    written: [{ slug: 'entity/auth_menu', action: 'published', title: '菜单', evidenceRefs: ['raw_menu'] }],
    kept: [{ slug: 'concept/user', note: '口径未变' }],
  })
  assert.equal(ledger.changes.find((change) => change.ref === 'concept/user').action, 'kept')
  assert.equal(ledger.changes.find((change) => change.ref === 'entity/auth_menu').action, 'published')
  assert.equal(ledger.changes.find((change) => change.ref === 'raw_menu').action, 'closed')
  assert.deepEqual(ledger.closedIds, ['raw_menu'])
})

test('a gap or an unfinished batch leaves the material open', () => {
  const ledger = compileLedger({
    materials: [{ id: 'raw_menu', sourceRef: 'auth_menu' }],
    scopePages: [],
    written: [{ slug: 'entity/auth_menu', action: 'published', evidenceRefs: ['raw_menu'] }],
    kept: [],
    gaps: ['raw_menu'],
    forceOpen: [],
  })
  assert.equal(ledger.changes.find((change) => change.ref === 'raw_menu').action, 'open')
  assert.equal(ledger.changes.find((change) => change.ref === 'raw_menu').note, 'gap')
})

test('citing pages schedule a write round even without a new identity', () => {
  const plan = compileWritePlan({ title: '本批' }, [], [{ slug: 'concept/user', title: '用户' }])
  assert.equal(plan.length, 1)
  assert.equal(plan[0].phase, 'write')
  assert.equal(plan[0].pages[0].slug, 'concept/user')
  assert.equal(compileWritePlan({ title: '本批' }, [], []).length, 0)
})
