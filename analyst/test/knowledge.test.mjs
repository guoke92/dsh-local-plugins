import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/knowledge.js'

const input = { kb: 'k', owner: 's', claim: 'c', version: 'v', fields: ['amount'] }
function setup() {
  const hooks = {},
    calls = [],
    feedback = [],
    questions = []
  let tool, api
  apply({
    localWiki: {
      async execute(...args) {
        calls.push(args)
        return { receipt: 'r' }
      },
      async feedback(...args) {
        feedback.push(args)
      },
      async noteQuestion(...args) {
        questions.push(args)
      },
    },
    tools: {
      register(t) {
        tool = t
      },
      restrict() {},
    },
    on(k, f) {
      hooks[k] = f
    },
    provide(k, s) {
      api = s
    },
    effect(fn) {
      fn()
    },
  })
  const send = (text, kind = 'user', id = 'one') =>
    hooks['agent/pre-step'](
      { agent: { id }, messages: [{ id: 'm', role: 'user', source: { kind }, content: text }] },
      async () => ({ kind: 'accept' }),
    )
  return { api, tool, hooks, calls, feedback, questions, send }
}
test('only explicit versioned projections reach the host', async () => {
  const { api, tool, calls } = setup()
  for (const patch of [
    { limit: -1 },
    { fields: [] },
    { fields: ['amount', 'amount'] },
    { fields: ['*'] },
    { kb: null },
    { version: '' },
    { count: 1 },
    { time: 'then' },
    { purpose: 'aggregate' },
    { sql: 'SELECT 1' },
    { where: {} },
  ]) {
    await assert.rejects(api.execute('s', { ...input, ...patch }))
  }
  assert.equal(calls.length, 0)
  assert.equal(tool.name, 'analyst_execute_readonly')
  const response = JSON.parse(await tool.execute({ ...input, limit: 4, count: true }, { agent: { id: 's' } }))
  assert.equal(response.receipt, 'r')
  assert.equal(calls[0][1].limit, 4)
  assert.ok(calls[0][2].maxRows > 0)
})
test('answers link feedback only to a single receipt in the same active user session', async () => {
  const { api, send, feedback, questions, hooks } = setup()
  await api.execute('one', input)
  await send('确认口径', 'system')
  await send('确认口径', 'user', 'two')
  assert.equal(feedback.length, 0)
  await send('确认口径')
  assert.equal(feedback[0][1].receipt, 'r')
  await api.execute('one', input)
  await api.execute('one', input)
  await send('确认口径')
  await api.execute('one', input)
  hooks['agent/disposed']({ agent: { id: 'one' } })
  await send('纠正标签')
  assert.equal(feedback.length, 1)
  await send('统计范围？')
  assert.equal(questions.length, 1)
})
