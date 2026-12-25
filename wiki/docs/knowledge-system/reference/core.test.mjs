import test from 'node:test'
import assert from 'node:assert/strict'
import { compare, ratios, store, observe, read, digest, publish } from './core.mjs'

function fixture(t) {
  const db = store()
  t.after(() => db.close())
  const endpoints = [{asset:'events',revision:'e1',field:'receipt'}, {asset:'ledger',revision:'l1',field:'receipt'}]
  const scope = 'one-tenant'
  const profile = {kind:'profile', field:'events.session', nonNull:4, distinct:3, precision:'exact'}
  const measurement = {kind:'measurement', scope, endpoints, precision:'exact', ...compare([1,1,2],[1,2,3])}
  observe(db,'profile','events','e1',profile)
  observe(db,'measure','pair','p1',measurement)
  observe(db,'rule','manual','d1',{kind:'mapping',scope,endpoints,approved:true})
  const first = {
    id:'one',parent:null,inputs:{events:'e1',ledger:'l1',manual:'d1',pair:'p1'},
    claims:[
      {id:'count',predicate:'distinctCount',field:'events.session',decision:'supported',evidence:['profile']},
      {id:'link',predicate:'lookup',endpoints,scope,decision:'unknown',evidence:[]}
    ],
    blocks:[{page:'sessions',claim:'count'}]
  }
  const second = structuredClone(first)
  second.id = 'two'
  second.parent = 'one'
  Object.assign(second.claims[1],{decision:'supported',evidence:['measure','rule']})
  second.blocks.push({page:'sessions',claim:'link'})
  publish(db,first,digest(first))
  return {db,first,second,measurement,profile}
}

test('命中文档数、集合交集、连接行数分开计算', () => {
  const m = compare([1,2],[1,1,1,3])
  assert.deepEqual(ratios(m),[0.5,0.5,1/3])
  assert.deepEqual([m.i,m.joinRows,m.targetUnique],[1,3,false])
  assert.equal(compare([1],['1']).i,0)
  assert.deepEqual(ratios(compare([],[])),[null,null,null])
  assert.throws(() => ratios({a:110,b:367,i:5480}),/invalid intersection/)
})
test('无提问也能发布，缺少映射不阻塞独立结论，补证后可查，旧版可重放', t => {
  const {db,second} = fixture(t)
  assert.equal(read(db,'link'),null)
  assert.match(read(db,'count').content,/3 个/)
  publish(db,second,digest(second))
  assert.deepEqual(read(db,'link').evidence.map(e => e.id),['measure','rule'])
  assert.equal(read(db,'link','one'),null)
  assert.equal(read(db,'count','one').evidence[0].revision,'e1')
  assert.throws(() => db.exec("UPDATE observation SET revision='changed'"),/immutable/)
})
test('同一主张可跨页复用，无需预设问法，证据只返回一次', t => {
  const {db,second} = fixture(t)
  second.blocks.push({page:'overview',claim:'count'})
  publish(db,second,digest(second))
  assert.deepEqual(read(db,'count').evidence.map(e => e.id),['profile'])
  assert.equal(read(db,'unpublished'),null)
})
test('未裁决主张不能被段落引用', t => {
  const {db,second} = fixture(t)
  second.claims[1].decision = 'unknown'
  assert.throws(() => publish(db,second,digest(second)),/unverified block/)
})
test('检查后任何改写都会使检查记录失效', t => {
  const {db,second} = fixture(t)
  const stamp = digest(second)
  second.blocks[0].page = 'new'
  assert.throws(() => publish(db,second,stamp),/review invalidated/)
})
test('切换中断整批回滚，重试成功，并发旧父版本不能覆盖新版本', t => {
  const {db,second} = fixture(t)
  assert.throws(() => publish(db,second,digest(second),() => {throw new Error('crash')}),/crash/)
  assert.equal(read(db,'count').release,'one')
  assert.equal(read(db,'link','two'),null)
  publish(db,second,digest(second))
  const late = {...second,id:'late'}
  assert.throws(() => publish(db,late,digest(late)),/stale parent/)
})
test('仅目标端换代也要废弃旧测量', t => {
  const {db,second} = fixture(t)
  second.inputs.ledger = 'l2'
  assert.throws(() => publish(db,second,digest(second)),/stale endpoint/)
})
test('同名字段但不同来源不能借用别处测量', t => {
  const {db,second} = fixture(t)
  second.claims[1].endpoints[1].asset = 'otherLedger'
  assert.throws(() => publish(db,second,digest(second)),/missing mapping/)
})
test('测量命中不能替代业务定义', t => {
  const {db,second} = fixture(t)
  second.claims[1].evidence = ['measure']
  assert.throws(() => publish(db,second,digest(second)),/missing mapping/)
})
for (const [name, patch, reason] of [
  ['样本完全命中不授予查找能力',{precision:'window'},/exact measurement/],
  ['精确零命中不能获准',{...compare([1],[2])},/unsafe lookup/],
  ['目标重复键导致放大，禁止直接查找',{...compare([1],[1,1])},/unsafe lookup/],
]) test(name, t => {
  const {db,second,measurement} = fixture(t)
  observe(db,'alternative','pair','p2',{...measurement,...patch})
  second.inputs.pair = 'p2'
  second.claims[1].evidence = ['alternative','rule']
  assert.throws(() => publish(db,second,digest(second)),reason)
  assert.equal(read(db,'link'),null)
})
