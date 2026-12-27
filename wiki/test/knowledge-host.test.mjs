import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { apply as installWiki } from '../src/knowledge.js'
import { apply as installAnalyst } from '../../analyst/src/knowledge.js'

test('panel, staged tools, retrieval and actual user feedback share a single session scope', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'knowledge-host-'))
  const directory = new Map()
  directory.put = directory.set
  const tools = {},
    services = {},
    hooks = {},
    cleanup = []
  const session = { agent: { id: 'root' } }
  let command
  const invoke = async (name, args, exec = session) => JSON.parse(await tools[name].execute(args, exec))
  const panel = async (op, args = {}) => {
    const response = await command.handler({ ...session, rawInput: JSON.stringify({ op, ...args }) })
    assert.equal(response.kind, 'success', response.text)
    return JSON.parse(response.text)
  }
  const ctx = {
    get: (k) => services[k],
    provide: (k, v) => {
      services[k] = v
    },
    inject: (_, fn) => fn(ctx),
    on: (name, fn) => {
      hooks[name] = fn
    },
    storageDomain: { open: async () => ({ table: () => directory, close: async () => {} }) },
    tools: {
      register: (tool) => {
        tools[tool.name] = tool
      },
      restrict: () => {},
    },
    commands: {
      register: (c) => {
        command = c
      },
    },
    effect: (fn) => {
      const close = fn()
      if (typeof close === 'function') cleanup.push(close)
    },
  }
  t.after(async () => {
    for (const fn of cleanup.reverse()) await fn()
    await rm(dir, { recursive: true })
  })
  services.localDatasource = {
    get: async (id) => ({ id, type: 'mysql', database: 'shop' }),
    scanCatalog: async () => ({ groups: [{ tables: [{ id: 'shop.events' }] }] }),
    knowledgeRead: async (id, q) =>
      q.op === 'metadata' ? { rows: 1, columns: [{ name: 'event', dataType: 'INT' }] } : [{ event: 1 }],
    runReadonly: async () => ({ rows: [{ event: 1 }], truncated: false }),
  }
  services.agentDefaultModel = { currentSelection: () => ({ model: 'test', provider: 'local' }) }
  services.agentPresets = { resolve: async (id) => ({ id }) }
  services.agents = { get: (id) => ({ id, whenIdle: async () => {} }) }
  services.subagents = {
    async startActivation({ childId, name, prompt }) {
      assert.match(name, /^wiki-(collect|compile)-[0-9a-f]{8}$/)
      const input = JSON.parse(prompt[0].text.split('\n').at(-1))
      const child = { agent: { id: childId } }
      const explore = (action, ref) => invoke('knowledge_explore', { action, ref }, child)
      const { id } = input.stage === 'review' ? input.blind[0] : input.context[0]
      assert.equal((await explore('read', id)).id, id)
      let result
      if (input.stage === 'review') {
        const draft = await explore('draft')
        result = {
          reviews: draft.claims.map((c, index) => ({
            index,
            reason: '匹配',
            countercheck: '核对范围',
            verdict: 'accept',
            query: true,
          })),
        }
      } else {
        result = {
          claims:
            input.owner === 'global'
              ? []
              : [
                  {
                    topic: '事件',
                    subject: '事件记录',
                    type: 'event',
                    nature: 'observed',
                    predicate: 'describes',
                    text: '观察到事件',
                    scope: '本次采集',
                    refs: [id],
                    query: { ref: id, fields: ['event'] },
                  },
                ],
        }
      }
      if (input.stage === 'discover' && input.owner !== 'global')
        result.followUps = [{ ref: id, field: 'event', kind: 'identity', reason: '验证事件粒度' }]
      if (input.stage === 'repair') {
        assert.equal(input.requests.length, 1)
        const invalid = await invoke(
          'knowledge_submit',
          { json: JSON.stringify({ claims: [], gaps: [] }) },
          child,
        )
        assert.match(invalid.error, /index/)
        result = { results: [{ index: 0, claims: [], gaps: [{ ref: id, reason: '事件粒度缺少定义' }] }] }
      }
      const reply = await invoke('knowledge_submit', { json: JSON.stringify({ ...result, gaps: [] }) }, child)
      assert.equal(reply.accepted, true, reply.error)
      return { childId, dispose: async () => {} }
    },
  }
  await installWiki(ctx, { dataDir: dir })
  installAnalyst({ ...ctx, localWiki: services.localWiki })
  const kb = (await panel('create', { name: 'first' })).id
  const source = await panel('bind', {
    kb,
    input: { name: 'test', type: 'mysql', datasourceId: 1, mode: 'all', compare: true, allowQuery: true },
  })
  const second = await panel('bind', {
    kb,
    input: { name: 'aux', type: 'mysql', datasourceId: 2, mode: 'all', compare: true, allowQuery: true },
  })
  for (const owner of [second.id, source.id, 'global']) {
    await panel('start', { kb, owner })
    let status
    for (let n = 0; n < 100; n++) {
      status = await panel('status', { kb })
      if (!status.busy) break
      await delay(10)
    }
    assert.ok(status.heads[owner], JSON.stringify(status.runs))
    if (owner !== 'global') assert.equal(status.runs[0].timings.repair.calls, 1)
  }
  const result = await invoke('wiki_resolve', { query: '事件' })
  const q = {
    kb,
    owner: 'global',
    version: result.version,
    claim: result.pages[0].facts[0].id,
    fields: ['event'],
  }
  assert.ok((await invoke('analyst_execute_readonly', q)).receipt)
  const send = (kind, id, text) =>
    hooks['agent/pre-step'](
      { ...session, messages: [{ id, role: 'user', source: { kind }, content: [{ type: 'text', text }] }] },
      async () => ({ kind: 'enter' }),
    )
  await send('tool', '1', '确认口径')
  assert.equal((await panel('status', { kb })).pending.changes.length, 0)
  await send('user', '2', '确认口径')
  await send('user', '3', '还有其他事件吗')
  assert.deepEqual(
    (await panel('status', { kb })).pending.changes.map((c) => c.reason),
    ['question', 'feedback'],
  )
  await panel('create', { name: 'another' })
  assert.match((await invoke('analyst_execute_readonly', q)).error, /当前知识库/)
  assert.equal((await invoke('wiki_resolve', {})).pages.length, 0)
})
