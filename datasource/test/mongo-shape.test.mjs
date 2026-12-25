import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inferMongoColumns, plainMongoDocument } from '../src/mongo-shape.js'

test('inferMongoColumns keeps _id as the primary key and widens mixed types', () => {
  const columns = inferMongoColumns([
    { _id: { toHexString: () => 'a'.repeat(24), _bsontype: 'ObjectId' }, title: 'hello', score: 1 },
    { _id: { toHexString: () => 'b'.repeat(24), _bsontype: 'ObjectId' }, title: null, score: 'two', extra: { nested: true } },
  ])
  const byName = Object.fromEntries(columns.map((column) => [column.name, column]))
  assert.equal(columns[0].name, '_id')
  assert.equal(byName._id.primary, true)
  assert.equal(byName._id.nullable, false)
  assert.equal(byName._id.dataType, 'objectId')
  assert.equal(byName.title.dataType, 'varchar')
  assert.equal(byName.title.nullable, true)
  assert.equal(byName.score.dataType, 'json')
  assert.equal(byName.extra.dataType, 'json')
})

test('inferMongoColumns keeps an all-null field unknown', () => {
  const columns = inferMongoColumns([
    { _id: { toHexString: () => 'a'.repeat(24), _bsontype: 'ObjectId' }, orgId: null, title: 'hello' },
    { _id: { toHexString: () => 'b'.repeat(24), _bsontype: 'ObjectId' }, title: 'world' },
  ])
  const byName = Object.fromEntries(columns.map((column) => [column.name, column]))
  assert.equal(byName.orgId.dataType, 'unknown')
  assert.equal(byName.orgId.nullable, true)
  assert.equal(byName.title.dataType, 'varchar')
})

test('plainMongoDocument turns ObjectId and nested values into scalars', () => {
  const plain = plainMongoDocument({
    _id: { toHexString: () => 'c'.repeat(24), _bsontype: 'ObjectId' },
    when: new Date('2026-01-02T00:00:00.000Z'),
    meta: { ok: true },
    'not ok': 1,
  })
  assert.equal(plain._id, 'c'.repeat(24))
  assert.equal(plain.when, '2026-01-02T00:00:00.000Z')
  assert.equal(plain.meta, '{"ok":true}')
  assert.equal(plain['not ok'], undefined)
})
