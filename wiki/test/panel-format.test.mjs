import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  materialName, tableShort, sameTableName, ownsRelation,
  shareText, liftZeroShares, formatWhen, withoutTitle, cell, valueTable,
} from '../src/panel-format.js'

/**
 * panel-format.js 是可 import 的模块版；client.js 里另有一份 bundle 版
 * （静态 client bundle 不能 import 包内 ESM）。两者必须行为一致，
 * 否则"改了一处忘了另一处"会变成静默的 UI 差异。
 */
const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
function bundleVersion() {
  const start = source.indexOf('function createFormatView()')
  assert.ok(start > 0, 'createFormatView not found in the bundle')
  const end = source.indexOf('\n    }\n', start)
  // new Function 返回 createFormatView 本身；再调用一次得到 view。
  return new Function(`${source.slice(start, end + 6)}; return createFormatView`)()()
}

test('material name strips the source prefix', () => {
  assert.equal(materialName('db:ds1/ca_fee_order.amount'), 'ca_fee_order.amount')
  assert.equal(materialName('database_profile:foo'), 'foo')
  assert.equal(materialName(''), '')
})

test('table short name keeps only the last segment', () => {
  assert.equal(tableShort('db.schema.table'), 'table')
  assert.equal(tableShort('table'), 'table')
  assert.equal(tableShort(''), '')
})

test('table names match across a missing prefix', () => {
  assert.equal(sameTableName('t', 'db.t'), true)
  assert.equal(sameTableName('a', 'b'), false)
})

test('share text keeps significant digits for small ratios', () => {
  assert.equal(shareText(0.5, 10), '50.0%')
  assert.equal(shareText(0, 5), '<0.1%')
  assert.equal(shareText(0, 0), '0%')
  // 0.00001*100 恰好等于 0.001，落在 >= 0.001 分支。
  assert.equal(shareText(0.00001, 1), '0.001%')
  assert.equal(shareText(1e-7, 1), '<0.001%')
  // Number(null) === 0，所以 null 走「有 count 就示 <0.1%」分支；非数值才是 '—'。
  assert.equal(shareText(null, 1), '<0.1%')
  assert.equal(shareText(undefined, 1), '—')
  assert.equal(shareText('abc', 1), '—')
})

test('overlap relations belong to the lexicographically first side', () => {
  const rel = { kind: 'overlap', fromTable: 'a', fromColumn: 'x', toTable: 'b', toColumn: 'y' }
  assert.equal(ownsRelation('a', rel), true)
  assert.equal(ownsRelation('b', rel), false)
})

test('formatWhen renders local time and tolerates garbage', () => {
  assert.match(formatWhen('2026-12-01T15:38:00'), /^2026\/12\/01 \d{2}:38$/)
  assert.equal(formatWhen('bad'), '')
})

test('withoutTitle drops a heading that repeats the title', () => {
  assert.equal(withoutTitle('# T\n\nbody', 'T'), 'body')
  assert.equal(withoutTitle('plain', 'T'), 'plain')
})

test('cell escapes table-breaking characters', () => {
  assert.equal(cell('a|b\nc'), 'a\\|b c')
})

test('valueTable renders one row per value', () => {
  const table = valueTable({ domain: { values: [{ value: 'x', count: 2, share: 0.5 }] } })
  assert.match(table, /\| x \| 2 \| 50\.0% \|/)
})

test('the bundle copy behaves exactly like this module', () => {
  // 回归：两份实现漂移会让面板与单测对不上。
  const bundle = bundleVersion()
  const cases = [
    ['materialName', ['db:ds1/t.c']],
    ['tableShort', ['db.s.t']],
    ['sameTableName', ['t', 'db.t']],
    ['shareText', [0.5, 10]],
    ['shareText', [0, 5]],
    ['formatWhen', ['2026-12-01T15:38:00']],
    ['withoutTitle', ['# T\n\nbody', 'T']],
    ['cell', ['a|b\nc']],
  ]
  const module = { materialName, tableShort, sameTableName, shareText, formatWhen, withoutTitle, cell }
  for (const [name, args] of cases) {
    assert.equal(bundle[name](...args), module[name](...args), `${name} drifted between module and bundle`)
  }
  assert.equal(
    bundle.valueTable({ domain: { values: [{ value: 'x', count: 2, share: 0.5 }] } }),
    valueTable({ domain: { values: [{ value: 'x', count: 2, share: 0.5 }] } }),
  )
  assert.equal(
    bundle.liftZeroShares('| a | 0.0% |'),
    liftZeroShares('| a | 0.0% |'),
  )
})
