import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { collectionRecord, datasourceDomainSpec } from '../src/domain.js'

/**
 * 回归：`collectionRecord.state` 曾只列 idle/running/done/failed，
 * 但 service.js 在用户取消时会写 'cancelled'。
 * 一条取消的采集就写入非法记录 -> 下次启动 storage-domain 拒绝整个 open
 * -> datasource 插件异常（插件页显示「异常」）-> 依赖它的知识库页面报
 * "command unavailable"。
 *
 * 核心教训：schema 的枚举必须覆盖代码实际写入的所有值。
 * 这条测试直接从 service.js 提取写入的 state 字面量来比对，
 * 而不是再手抄一份 —— 手抄的清单会和 schema 一起写错。
 */
const serviceSource = readFileSync(fileURLToPath(new URL('../src/service.js', import.meta.url)), 'utf8')

test('the state enum covers every value the service actually writes', () => {
  const written = new Set()
  for (const m of serviceSource.matchAll(/state:\s*'([a-z_]+)'/g)) written.add(m[1])
  // 三元写法的另一半：`state: cancelled ? 'cancelled' : 'failed'`
  for (const m of serviceSource.matchAll(/\?\s*'([a-z_]+)'\s*:\s*'([a-z_]+)'/g)) {
    if (m[1] !== 'cancelled' && m[1] !== 'failed' && m[1] !== 'done') continue
    written.add(m[1])
    written.add(m[2])
  }
  assert.ok(written.size > 0, 'failed to discover written states from service.js')
  for (const state of written) {
    const parsed = collectionRecord.safeParse({
      datasourceId: 1, state, phase: 'x', done: 0, total: 0,
      startedAt: null, finishedAt: null, error: null,
    })
    assert.ok(parsed.success, `state "${state}" is written by service.js but rejected by the schema`)
  }
})

test('a cancelled collection record still parses', () => {
  // 这条正是线上坏记录的形状。
  const record = {
    datasourceId: 8, state: 'cancelled', phase: 'cancelled', done: 0, total: 0,
    startedAt: 't', finishedAt: 't', error: null,
  }
  assert.equal(collectionRecord.safeParse(record).success, true)
})

test('the domain skips bad records instead of refusing to open', () => {
  // 采集进度是可再生的派生数据：一条坏记录不该把整个插件拖挂。
  assert.equal(datasourceDomainSpec.invalidRecords, 'backup-and-skip')
})
