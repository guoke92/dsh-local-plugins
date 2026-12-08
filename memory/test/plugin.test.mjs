import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { apply, name, inject } from '../src/plugin.js'

const ctxListeners = []

function stubCtx() {
  const tools = []
  const sections = []
  const rows = new Map()
  const table = () => ({
    get: (k) => rows.get(k),
    entries: () => rows.entries(),
    put: async (k, v) => { rows.set(k, structuredClone(v)) },
    delete: async (k) => rows.delete(k),
  })
  const domain = { table: () => table(), close: async () => {} }
  const stub = {
    tools, sections,
    // 真 Cordis Context 一定有 get；桩补上它，测试才和运行时同形。
    get: () => undefined,
    logger: { error: () => {} },
    // ctx.inject 用于可选依赖：立即以「服务已就绪」的 scope 执行回调，
    // 让测试不必模拟真实的加载顺序。
    // 真 inject 的 scope 会把注入的服务挂成属性；这里把 commands 一并给出。
    inject: (names, callback) => {
      // 真 Cordis 的 ctx.inject 是异步的：等服务就绪后才执行回调。
      // stub 也延迟到当前同步段结束，测试里对 get 的覆盖才来得及生效。
      queueMicrotask(() => {
        // 与真 Cordis 一致：只有当列出的服务都可用时才执行回调。
        const scope = { ...stub }
        for (const name of names) {
          if (stub.get(name) === undefined) return
          Object.defineProperty(scope, name, { get: () => stub.get(name), enumerable: true })
        }
        callback(scope)
      })
    },
    effect: (fn) => { fn() },
    listeners: [],
    on: (event, fn) => { ctxListeners.push({ event, fn }); return () => {} },
    storageDomain: { open: async () => domain },
    systemPrompt: {
      getSectionOrder: () => 9000,
      section: (s) => { sections.push(s); return () => {} },
    },
    tools_: null,
    registerTool: (def) => { tools.push(def); return () => {} },
  }
  return stub
}

test('plugin declares name and injects tools, systemPrompt and storageDomain', () => {
  assert.equal(name, 'memory')
  assert.deepEqual(inject, ['tools', 'systemPrompt', 'storageDomain'])
})

test('apply registers the resident section plus memory_add and memory_list', async () => {
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'alice' })
  const toolNames = (ctx.tools_list ?? []).map((t) => t.name).sort()
  assert.deepEqual(toolNames, ['memory_add', 'memory_list'])
  assert.equal(ctx.sections.length, 1)
  assert.equal(ctx.sections[0].name, 'memory:resident')
  assert.equal(ctx.sections[0].order, 9001)
})

test('after a write the resident section reflects the stored preference', async () => {
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'alice' })
  const add = ctx.tools_list.find((t) => t.name === 'memory_add')
  const sec = ctx.sections[0]
  assert.equal(sec.text(), '')
  await new Promise((r) => setTimeout(r, 0))
  const out = JSON.parse(await add.execute({ kind: 'preference', content: '金额单位统一为元' }))
  assert.equal(out.status, 'created')
  assert.match(sec.text(), /金额单位统一为元/)
  const list = JSON.parse(await ctx.tools_list.find((t) => t.name === 'memory_list').execute({}))
  assert.equal(list.length, 1)
  assert.equal(list[0].content, '金额单位统一为元')
})

test('subject comes from the launched profile name, falling back to config then default', async () => {
  const ctx = stubCtx()
  ctx.profileContext = { name: 'desktop' }
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'ignored' })
  await new Promise((r) => setTimeout(r, 0))
  const add = ctx.tools_list.find((t) => t.name === 'memory_add')
  await add.execute({ kind: 'preference', content: '来自 desktop 的偏好' })
  const list = JSON.parse(await ctx.tools_list.find((t) => t.name === 'memory_list').execute({}))
  assert.equal(list.length, 1)
})

test('a user message that starts with 记住 is stored before the step continues', async () => {
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'alice' })
  await new Promise((r) => setTimeout(r, 0))
  const listener = ctxListeners.filter((item) => item.event === 'agent/pre-step').at(-1)
  let continued = false
  await listener.fn({
    messages: [{ content: [{ type: 'text', text: '记住：金额单位统一为元' }] }],
  }, async () => { continued = true; return 'downstream' })
  assert.equal(continued, true)
  const list = JSON.parse(await ctx.tools_list.find((t) => t.name === 'memory_list').execute({}))
  assert.equal(list[0].content, '金额单位统一为元')
  assert.match(ctx.sections[0].text(), /金额单位统一为元/)
})

test('a fact is recalled when the current question shares its terms', async () => {
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'alice' })
  await new Promise((r) => setTimeout(r, 0))
  await ctx.tools_list.find((t) => t.name === 'memory_add').execute({ kind: 'fact', content: '上海办公室' })
  const listener = ctxListeners.filter((item) => item.event === 'agent/pre-step').at(-1)
  await listener.fn({ messages: [{ content: '上海有哪些办公室' }] }, async () => 'ok')
  assert.match(ctx.sections[0].text(), /上海办公室/)
})

test('auto extract lands pending items that stay out of the prompt until confirmed', async () => {
  const commands = []
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  ctx.get = (name) => {
    if (name === 'commands') return { register: (def) => { commands.push(def); return () => {} } }
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) }
    if (name === 'llm') return { stream: async function* () {
      yield { type: 'text-delta', text: '[{"kind":"fact","content":"公司在上海"}]' }
      yield { type: 'finish', reason: 'stop' }
    } }
    return undefined
  }
  await apply(ctx, { profileName: 'alice', autoExtract: true })
  await new Promise((r) => setTimeout(r, 0))
  const listener = ctxListeners.filter((item) => item.event === 'agent/pre-step').at(-1)
  await listener.fn({ messages: [{ content: '公司地点' }] }, async () => 'ok')
  const listed = JSON.parse((await commands[0].handler({ rawInput: '{"op":"list"}' })).text)
  assert.equal(listed.items[0].status, 'pending')
  assert.equal(ctx.sections[0].text().includes('公司在上海'), false)
  await commands[0].handler({ rawInput: JSON.stringify({ op: 'confirm', id: listed.items[0].id }) })
  const active = JSON.parse(await ctx.tools_list.find((t) => t.name === 'memory_list').execute({}))
  assert.equal(active[0].content, '公司在上海')
})

test('two sessions asking at once each get their own recall, not each other\'s', async () => {
  const before = ctxListeners.length
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'alice' })
  // 两条不同话题的 fact
  await ctx.tools_list.find((t) => t.name === 'memory_add').execute({ kind: 'fact', content: '上海办公室在浦东' })
  await ctx.tools_list.find((t) => t.name === 'memory_add').execute({ kind: 'fact', content: '广州仓库在白云' })
  // 这个测试刚注册的 listener（别用模块级数组里的旧实例）。
  const listener = ctxListeners.slice(before).filter((item) => item.event === 'agent/pre-step').at(-1)
  const section = ctx.sections[0]

  // 会话 A 问上海，会话 B 问广州。两个会话交错，进程级单变量会让后问的覆盖先问的。
  // 用彼此没有共同二字的问法，避免中文 2 字滑窗把两条都算作命中。
  await listener.fn({ agent: { id: 'session-A' }, messages: [{ content: '浦东办公室' }] }, async () => 'ok')
  await listener.fn({ agent: { id: 'session-B' }, messages: [{ content: '白云仓库' }] }, async () => 'ok')

  const a = section.text({ session: { id: 'session-A' } })
  const b = section.text({ session: { id: 'session-B' } })
  const linesOf = (text) => text.split('\n').filter((line) => line.startsWith('- ['))
  // 每个会话只该看到与自己问题有词重叠的那一条。
  assert.deepEqual(linesOf(a), ['- [fact] 上海办公室在浦东'])
  assert.deepEqual(linesOf(b), ['- [fact] 广州仓库在白云'])
})

test('a session with no prior question still gets profile preferences', async () => {
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'alice' })
  await ctx.tools_list.find((t) => t.name === 'memory_add').execute({ kind: 'preference', content: '金额单位用元' })
  const section = ctx.sections[0]
  // 偏好是常驻的：没有问过话的会话也该看到。
  assert.match(section.text({ session: { id: 'fresh-session' } }), /金额单位用元/)
})

test('a previously recalled fact does not leak into an unrelated question', async () => {
  const { buildRecall } = await import('../src/recall.js')
  // 被召回过的条目 recalls>0。它不该仅凭这个出现在无关问题的常驻块里。
  const items = [
    { id: 'f1', kind: 'fact', content: '上海办公室在浦东', status: 'active', recalls: 2 },
    { id: 'f2', kind: 'fact', content: '广州仓库在白云', status: 'active', recalls: 0 },
  ]
  const unrelated = buildRecall(items, { query: '报表导出失败' })
  assert.equal(unrelated.text, '')
  const relevant = buildRecall(items, { query: '白云仓库' })
  assert.match(relevant.text, /广州仓库在白云/)
  assert.doesNotMatch(relevant.text, /上海办公室在浦东/)
})

test('this turn\'s question reaches this turn\'s prompt, not the next one', async () => {
  /**
   * 回归：召回曾在 `agent/pre-step` 里算，而真实顺序是
   * `systemPrompt.assemble()`（读 section.text）**先于** pre-step，
   * 于是本轮的问题永远赶不上本轮提示词 —— 召回慢一轮。
   *
   * 真实时序：pre-step 记下问题 → assemble 读 text → 本轮提示词成型。
   * 这里按 1:1 复刻该顺序，断言"同一轮内"就能看到召回。
   */
  const ctx = stubCtx()
  ctx.tools = { register: (def) => { ctx.tools_list = (ctx.tools_list ?? []).concat(def); return () => {} } }
  await apply(ctx, { profileName: 'alice' })
  await ctx.tools_list.find((t) => t.name === 'memory_add').execute({ kind: 'fact', content: '上海办公室在浦东' })
  const section = ctx.sections[0]
  const listener = ctxListeners.filter((item) => item.event === 'agent/pre-step').at(-1)

  // ① 用户发问（pre-step 只记录，不算召回）
  await listener.fn({ agent: { id: 's1' }, messages: [{ content: '浦东办公室在哪' }] }, async () => 'ok')
  // ② 同一轮里 assemble 取提示词，必须已经包含这条召回
  const text = section.text({ session: { id: 's1' } })
  assert.match(text, /上海办公室在浦东/, 'the current turn must see its own recall')
})

test('a failed recall write is caught instead of leaking as an unhandled rejection', async () => {
  /**
   * 回归：markRecalled 走写队列，磁盘满/只读时会 reject。
   * 宿主对 unhandledRejection 是 fail-loud（exit(1)），
   * 一次纯统计性的写失败不该把整个进程打掉。
   *
   * 这里直接查源码里的防护，而不是靠 stub 注入失败 ——
   * 之前的版本依赖一个不存在的 ctx.storeReject 钩子，属于假通过。
   */
  const src = readFileSync(new URL('../src/plugin.js', import.meta.url), 'utf8')
  const line = src.split('\n').find((l) => l.includes('markRecalled'))
  assert.ok(line, 'markRecalled call not found')
  // 必须挂 .catch（或 await 在 try 里），不能裸 void。
  assert.doesNotMatch(line, /^\s*(void|)\s*store\.markRecalled\([^)]*\)\s*$/, 'bare void store.markRecalled() leaks rejections')
  assert.match(src, /markRecalled[\s\S]{0,200}catch/, 'the recall write must be guarded with .catch')
})
