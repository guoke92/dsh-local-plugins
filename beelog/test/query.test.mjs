import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildQueryString, buildSearchBody, presentHit, presentSearch } from '../src/query.js'

const defaults = { cluster: 'dev-lls-core', env: 'qa', envInstance: 'gptlearning' }
const now = Date.parse('2026-11-30T03:49:29Z')

test('query_string keeps the Lucene text and service is a must filter', () => {
  assert.equal(buildQueryString('"2126"'), '"2126"')
  assert.throws(() => buildQueryString('  '), /query is empty/)
  const body = buildSearchBody({ query: '"2126"', service: 'gptlearning-web' }, defaults, now)
  assert.equal(body.query_string, '"2126"')
  assert.deepEqual(body.must, [{ key: 'service', value: 'gptlearning-web', operator: 'is' }])
  const serviceOnly = buildSearchBody({ service: 'gptlearning-web' }, defaults, now)
  assert.equal(serviceOnly.query_string, undefined)
  assert.throws(() => buildSearchBody({}, defaults, now), /query or service is required/)
})

test('search body uses a 30 minute window and newest-first order', () => {
  const body = buildSearchBody({ query: '"abc"' }, defaults, now)
  assert.equal(body.order, false)
  assert.equal(body.size, 20)
  assert.equal(body.env, 'qa')
  assert.equal(body.cluster, 'dev-lls-core')
  assert.equal(body.query_string, '"abc"')
  assert.equal(body.time_range.lte, '2026-11-30T03:49:29.000Z')
  assert.equal(body.time_range.gte, '2026-11-30T03:19:29.000Z')
  assert.equal(body.time_range.format, 'strict_date_optional_time')
})

test('search body accepts an explicit range, env, and search_after', () => {
  const body = buildSearchBody({
    query: 'ERROR',
    gte: '2026-11-27T11:11:08+08:00',
    lte: '2026-11-27T11:11:10+08:00',
    env: 'uat',
    size: 80,
    order: 'asc',
    searchAfter: [1, 2],
    excludeId: 'hit-1',
  }, defaults, now)
  assert.equal(body.order, true)
  assert.equal(body.size, 50)
  assert.equal(body.env, 'uat')
  assert.equal(body.time_range.gte, '2026-11-27T03:11:08.000Z')
  assert.equal(body.time_range.lte, '2026-11-27T03:11:10.000Z')
  assert.deepEqual(body.search_after, [1, 2])
  assert.deepEqual(body.must_not, [{ key: '_id', value: 'hit-1', operator: 'is not' }])
})

test('presented hits drop highlight markers and keep a page cursor', () => {
  const hit = presentHit({
    _id: 'abc',
    sort: [10, 2],
    _source: {
      '@timestamp': '2026-11-27T03:11:08.500Z',
      service: 'gptlearning-web',
      env: 'qa',
      message: 'id @/beecloud-highlighted-start-field@2126@/beecloud-highlighted-end-field@ end',
    },
  })
  assert.equal(hit.message, 'id 2126 end')
  assert.equal(hit.truncated, undefined)
  const page = presentSearch({
    took: 12,
    hits: { total: { value: 3, relation: 'eq' }, hits: [
      { _id: 'a', sort: [2, 1], _source: { message: 'a', '@timestamp': 't' } },
      { _id: 'b', sort: [1, 1], _source: { message: 'b'.repeat(1300), '@timestamp': 't' } },
    ] },
  }, 1)
  assert.equal(page.returned, 1)
  assert.deepEqual(page.nextSearchAfter, [2, 1])
  assert.equal(page.total, 3)
})
