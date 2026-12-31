import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupCatalog, parseTableRef } from '../src/catalog.js'

test('catalog groups databases and skips system schemas', () => {
  const mysql = groupCatalog([
    { schema_name: 'app', table_name: 'orders', table_comment: '订单表' },
    { schema_name: 'billing', table_name: 'invoices' },
    { schema_name: 'mysql', table_name: 'user' },
    { schema_name: 'bad-name', table_name: 't' },
  ], { type: 'mysql', database: 'app', databaseComment: '业务库' })
  assert.deepEqual(mysql.map((group) => group.id), ['app', 'billing'])
  assert.equal(mysql[0].tables[0].id, 'app.orders')
  assert.equal(mysql[0].description, '业务库')
  assert.equal(mysql[0].tables[0].description, '订单表')
  assert.equal(mysql[1].description, '')

  const pg = groupCatalog([
    { schema_name: 'public', table_name: 'orders', table_comment: 'Orders' },
    { schema_name: 'pg_catalog', table_name: 'pg_class' },
  ], { type: 'postgresql', database: 'analytics', databaseComment: '分析库' })
  assert.equal(pg[0].id, 'analytics.public')
  assert.equal(pg[0].tables[0].id, 'analytics.public.orders')
  assert.equal(pg[0].description, '分析库')
  assert.equal(pg[0].tables[0].description, 'Orders')
})

test('table keys always use the full catalog name', () => {
  assert.equal(parseTableRef('app.orders', 'mysql', 'app').key, 'app.orders')
  assert.equal(parseTableRef('orders', 'mysql', 'app').key, 'app.orders')
  assert.equal(parseTableRef('billing.invoices', 'mysql', 'app').key, 'billing.invoices')
  assert.equal(parseTableRef('analytics.public.orders', 'postgresql', 'analytics').key, 'analytics.public.orders')
  assert.equal(parseTableRef('public.orders', 'postgresql', 'analytics').key, 'analytics.public.orders')
  assert.equal(parseTableRef('orders', 'postgresql', 'analytics').key, 'analytics.public.orders')
  assert.equal(parseTableRef('analytics.audit.orders', 'postgresql', 'analytics').key, 'analytics.audit.orders')
  assert.equal(parseTableRef('gpt_learn.gpt_beelink_skill', 'mysql', 'gpt_learn').key, 'gpt_learn.gpt_beelink_skill')
  assert.equal(parseTableRef('gpt_sys.auth_user', 'mysql', 'gpt_learn').key, 'gpt_sys.auth_user')
  assert.equal(parseTableRef('app.gpt_beelink_conversation', 'mongodb', 'app').key, 'app.gpt_beelink_conversation')
  assert.equal(parseTableRef('gpt_beelink_conversation', 'mongodb', 'app').key, 'app.gpt_beelink_conversation')
  assert.throws(() => parseTableRef('app.bad-name', 'mysql', 'app'), /invalid table ref/)
})

test('mongodb collections group like a document database', () => {
  const mongo = groupCatalog([
    { schema_name: 'app', table_name: 'gpt_beelink_conversation' },
    { schema_name: 'app', table_name: 'system.indexes' },
  ], { type: 'mongodb', database: 'app' })
  assert.deepEqual(mongo.map((group) => group.id), ['app'])
  assert.equal(mongo[0].kind, 'database')
  assert.deepEqual(mongo[0].tables.map((table) => table.id), ['app.gpt_beelink_conversation'])
})
