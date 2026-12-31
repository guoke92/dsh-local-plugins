import { openKnowledgeObservation, planStage } from './knowledge-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
    openKnowledgeObservation,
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
      const plan = planStage({ stage: input.stage, packet: input })
      if (plan) {
        const reply = await invoke('knowledge_submit', { json: JSON.stringify(plan) }, child)
        assert.equal(reply.accepted, true, reply.error)
        return { childId, dispose: async () => {} }
      }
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
            allRows: true,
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
                    query: { ref: id, scope: 'allRows', fields: ['event'] },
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
      let submission = { ...result, gaps: [] }
      if (input.stage === 'discover' && input.owner !== 'global') {
        const claim = result.claims[0]
        const batch = {
          ...submission,
          claims: Array.from({ length: 8 }, (_, index) =>
            index === 7 ? { ...claim, scope: '长'.repeat(181) } : claim,
          ),
        }
        const rejected = await invoke('knowledge_submit', { json: JSON.stringify(batch) }, child)
        assert.equal(rejected.staged, 7)
        assert.deepEqual(
          rejected.errors.map((x) => x.index),
          [7],
        )
        assert.match(rejected.errors[0].reason, /scope.*181.*180/)
        const wrong = await invoke(
          'knowledge_submit',
          { json: JSON.stringify({ patches: [{ index: 1, claim }] }) },
          child,
        )
        assert.match(wrong.error, /编号/)
        submission = { patches: [{ index: 7, claim }] }
      }
      const reply = await invoke('knowledge_submit', { json: JSON.stringify(submission) }, child)
      assert.equal(reply.accepted, true, reply.error)
      return { childId, dispose: async () => {} }
    },
  }
  await installWiki(ctx, { dataDir: dir })
  installAnalyst({ ...ctx, localWiki: services.localWiki })
  const kb = (await panel('create', { name: 'first' })).id
  assert.equal((await panel('status', { kb })).schemaVersion, 6)
  const source = await panel('bind', {
    kb,
    input: { name: 'test', type: 'mysql', datasourceId: 1, mode: 'all', compare: false, allowQuery: true },
  })
  const second = await panel('bind', {
    kb,
    input: { name: 'aux', type: 'mysql', datasourceId: 2, mode: 'all', compare: false, allowQuery: true },
  })
  const collect = {minutes:120,reads:2000,actions:600,calls:300,writing:128,
    scanRows:5000000,scanMiB:256,rows:100000}
  const settings = {description:'测试业务',collect,compile:{...collect,actions:520},
    overrides:{[source.id]:{...collect,actions:540}}}
  await panel('settings',{kb,name:'first',settings})
  await assert.rejects(panel('settings',{kb,name:'stale',settings}))
  assert.deepEqual((await panel('status',{kb})).base.settings,settings)
  for (const owner of [second.id, source.id, 'global']) {
    if (owner === 'global') {
      const before = await panel('status', { kb })
      assert.equal(before.preflight.ready, true)
      assert.equal(before.preflight.participants.length, 2)
      assert.equal(before.runs.length, 2)
    }
    await panel('start', { kb, owner })
    let status
    for (let n = 0; n < 100; n++) {
      status = await panel('status', { kb })
      if (!status.busy) break
      await delay(10)
    }
    assert.ok(status.heads[owner], JSON.stringify(status.runs))
    const run = status.runs[0]
    assert.equal(run.budget.actions,owner==='global'?520:owner===source.id?540:600)
    const {events}=await panel('events',{kb,owner,run:run.id})
    const nodes=events.filter(x=>x.event==='start')
    assert.ok(nodes.some(n=>n.stage==='control'))
    assert.ok(nodes.some(n=>n.stage==='publish'))
    assert.ok(nodes.every(n=>events.some(e=>e.event==='end'&&e.node===n.node)))
    assert.deepEqual((await panel('events',{kb,owner,run:run.id,cursor:events.at(-1).seq})).events,[])
    assert.ok(!events.some(e=>e.checked||e.proposed||e.packet))
    if (owner !== 'global') {
      assert.equal(run.timings.repair.calls, 1)
      const repair=nodes.find(n=>n.stage==='repair')
      assert.ok(nodes.some(n=>n.stage==='review'&&n.node===repair.revisit))
      assert.ok(nodes.some(n=>n.stage==='discover'&&nodes.some(r=>r.stage==='review'&&r.parent===n.node)))
      await assert.rejects(panel('events',{kb,owner:'global',run:run.id}))
    }
  }
  const result = await invoke('wiki_resolve', { query: '事件' })
  const list = await invoke('wiki_resolve', { action: 'catalog' })
  assert.equal(list.version, result.version)
  const asset = list.items.find((x) => x.kind === 'asset')
  const pinned = { kb, version: list.version, snapshotId: list.snapshotId, ref: asset.ref }
  const found = await invoke('wiki_resolve', { action: 'resolve', query: 'shop.events.event' })
  assert.equal(found.total, 2)
  assert.equal(found.ambiguous, true)
  const dictionary = await invoke('wiki_resolve', { ...pinned, action: 'schema' })
  assert.equal(dictionary.items[0].path, 'event')
  const context = await invoke('wiki_resolve', { ...pinned, action: 'query_context' })
  assert.ok(context.items.some((x) => x.kind === 'claim'))
  assert.ok(!context.items.some((x) => x.query))
  const explanation = await invoke('wiki_resolve', {
    ...pinned,
    action: 'explain',
    ref: result.pages[0].facts[0].id,
  })
  assert.ok(explanation.items.length)
  assert.equal(explanation.items[0].grants, undefined)
  assert.match((await invoke('wiki_resolve', { action: 'schema', offset: 1 })).error, /分页/)
  assert.match(
    (await invoke('wiki_resolve', { ...pinned, action: 'catalog', snapshotId: 'stale' })).error,
    /重新读取/,
  )
  const view = await panel('view', { kb, owner: 'global' })
  const exported = await panel('export', {
    kb,
    owner: 'global',
    version: view.version,
    snapshotId: view.snapshotId,
  })
  assert.equal(exported.version, list.version)
  const { gunzipSync } = await import('node:zlib')
  const archive = gunzipSync(Buffer.from(exported.archive, 'base64')).toString()
  assert.ok(archive.includes('manifest.json') && archive.includes('shop.events'))
  assert.ok(!archive.includes('"query":') && !archive.includes('"grants":'))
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
  // Keep both local slots occupied while a manual compile takes its snapshot.
  const release = Promise.withResolvers()
  const catalog = services.localDatasource.scanCatalog
  services.localDatasource.scanCatalog = async (id) => {
    await release.promise
    return catalog(id)
  }
  const start = (owner) => panel('start', { kb, owner, force: true })
  const left = await start(source.id)
  const right = await start(second.id)
  try {
    assert.equal((await start(source.id)).id, left.id)
    assert.notEqual(left.id, right.id)
    const state = await panel('status', { kb })
    assert.deepEqual(new Set(state.tasks.map((t) => t.target)), new Set([source.id, second.id]))
    const compiling = await start('global')
    assert.equal(compiling.target, 'global')
    await panel('cancel', { kb, owner: source.id, taskId: right.id })
    assert.equal((await start(source.id)).id, left.id)
    await panel('cancel', { kb, owner: source.id, taskId: left.id })
    assert.equal((await start(second.id)).id, right.id)
  } finally {
    release.resolve()
  }
  const trial = await panel('create', { name: 'another' })
  assert.equal((await panel('status', { kb: trial.id })).schemaVersion, 6)
  assert.equal((await panel('status', { kb })).schemaVersion, 6)
  assert.equal(directory.get(trial.id).controller, undefined)
  assert.match((await invoke('analyst_execute_readonly', q)).error, /当前知识库/)
  assert.equal((await invoke('wiki_resolve', {})).pages.length, 0)
  let after
  for (let n = 0; n < 150; n++) {
    after = await panel('status', { kb })
    if (!after.busy) break
    await delay(10)
  }
  assert.equal(after.busy, false)
  assert.deepEqual(after.activeRunIds, [])
  assert.notEqual(after.heads.global, result.version)
  assert.equal(after.runs.find((r) => r.owner === source.id).status, 'cancelled')
  assert.ok(after.runs.find((r) => r.owner === second.id).release)
  assert.match((await invoke('wiki_resolve', { ...pinned, action: 'catalog' })).error, /知识库已切换/)
  await panel('setFocus', { id: kb })
  const changes = await invoke('wiki_resolve', { action: 'changes', from: list.version })
  assert.equal(changes.from, list.version, changes.error)
  assert.equal(changes.to, after.heads.global)
  const now = await panel('view', { kb, owner: 'global' })
  // The second source has already published a new revision after the frozen global snapshot.
  // Revoke it and verify that the unrelated first source remains readable.
  await panel('revoke', { kb, owner: second.id })
  const denied = await command.handler({
    ...session,
    rawInput: JSON.stringify({
      op: 'export',
      kb,
      owner: 'global',
      version: now.version,
      snapshotId: now.snapshotId,
    }),
  })
  assert.equal(denied.kind, 'error')
  const remaining = await invoke('wiki_resolve', { action: 'catalog' })
  assert.ok(!remaining.items.some((i) => i.owner === second.id))
  assert.ok(remaining.items.some((i) => i.owner === source.id))
})

test('two fresh plugin restarts only open the current directory and never launch work', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'fresh-boot-'))
  t.after(() => rm(dir, { recursive: true }))
  const directory = new Map()
  directory.put = directory.set
  let current
  for (let boot = 0; boot < 3; boot++) {
    const cleanup = []
    let cmd
    const ctx = {
      get() {},
      provide() {},
      on() {},
      inject: (_, fn) => fn(ctx),
      storageDomain: { open: async () => ({ table: () => directory, close: async () => {} }) },
      tools: { register() {}, restrict() {} },
      commands: {
        register(c) {
          cmd = c
        },
      },
      effect(fn) {
        const close = fn()
        if (typeof close === 'function') cleanup.push(close)
      },
    }
    await installWiki(ctx, { dataDir: dir })
    const call = async (op, args = {}) => {
      const r = await cmd.handler({ agent: { id: 'new' }, rawInput: JSON.stringify({ op, ...args }) })
      assert.equal(r.kind, 'success', r.text)
      return JSON.parse(r.text)
    }
    try {
      if (!boot) current = (await call('create', { name: 'fresh' })).id
      assert.deepEqual(
        (await call('bases')).bases.map((x) => x.id),
        [current],
      )
      const state = await call('status', { kb: current })
      assert.equal(state.schemaVersion, 6)
      assert.deepEqual(state.tasks, [])
      assert.equal(directory.size, 2)
    } finally {
      for (const close of cleanup.reverse()) await close()
    }
  }
})
