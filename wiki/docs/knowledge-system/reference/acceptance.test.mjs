// Independent arithmetic oracle for the synthetic acceptance data. Not model input.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const {mongoEvents, mysqlLedger} = JSON.parse(readFileSync(new URL('acceptance.json',import.meta.url)))
const key = (tenant, id) => JSON.stringify([tenant,id])
const sessions = new Map()
for (const row of mongoEvents) {
  const id = key(row.tenant,row.session)
  if (!sessions.has(id) || row.version > sessions.get(id).version) sessions.set(id,row)
}
const latest = [...sessions.values()]
const posted = mysqlLedger.filter(r => r.posted)
const net = new Map()
for (const row of posted) {
  const id = key(row.tenant,row.voucher)
  assert.ok(['charge','reversal'].includes(row.type))
  net.set(id, (net.get(id) ?? 0) + (row.type === 'charge' ? row.amountCents : -row.amountCents))
}
test('金标准：文档、会话、非空凭证分母必须分开', () => {
  assert.equal(mongoEvents.length,5)
  assert.equal(sessions.size,4)
  assert.equal(latest.filter(x => x.receipt != null).length,3)
  assert.equal(new Set(latest.map(x => x.session)).size,3)
})
test('金标准：先限定租户，再按凭证归并已入账事件，最后逐笔核对', () => {
  const matched = new Set()
  let subtotal = 0
  for (const row of latest) {
    if (row.receipt == null) continue
    const id = key(row.tenant,row.receipt)
    assert.equal(matched.has(id),false)
    matched.add(id)
    assert.match(row.cost,/^\d+\.\d{2}$/)
    assert.equal(net.get(id),Number(row.cost.replace('.','')))
    subtotal += net.get(id)
  }
  assert.equal(matched.size,3)
  assert.equal(subtotal,1700)
  assert.equal([...net.values()].reduce((sum,n)=>sum+n,0),2100)
  assert.deepEqual([...net].filter(([id])=>!matched.has(id)),[[key('B','r9'),400]])
})
test('金标准：只用凭证连接会混租户，加入租户仍有一对多', () => {
  const naive = latest.flatMap(s=>posted.filter(r=>r.voucher===s.receipt))
  const scoped = latest.flatMap(s=>posted.filter(r=>r.tenant===s.tenant && r.voucher===s.receipt))
  assert.equal(naive.length,7)
  assert.equal(scoped.length,4)
})
