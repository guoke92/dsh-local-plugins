import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createTaskRunner } from '../src/tasks.js'

const source = readFileSync(fileURLToPath(new URL('../src/tasks.js', import.meta.url)), 'utf8')

/** 记录 jobs.start 收到的 spec，用来断言 owner 传对了。 */
function fakeJobs() {
  const started = []
  return {
    started,
    get: () => null,
    kill: () => {},
    start(spec) {
      started.push(spec)
      return { id: 'job1' }
    },
  }
}

test('a task is owned by the session that started it', async () => {
  /**
   * 回归：不传 owner 会创建"无主任务"，而 jobs-local 的可见性规则是
   * `job.owner === undefined || job.owner.id === caller` —— 于是知识库采集
   * 会出现在**每个对话**的后台任务列表里，任何会话都能 kill 它，
   * 发起会话销毁时也不会被取消。
   */
  const jobs = fakeJobs()
  const ctx = { get: (name) => (name === 'jobs' ? jobs : undefined) }
  const runner = createTaskRunner(ctx)
  runner.start('collect', async () => ({ ok: true }), { sessionId: 'session-A' })
  assert.equal(jobs.started.length, 1)
  assert.equal(jobs.started[0].owner, 'session-A', 'the job must be fenced to its originating session')
})

test('without a session the job stays unowned rather than inventing one', () => {
  // 无会话场景（例如 headless 调用工具）没有 owner 可用，此时不该伪造一个。
  const jobs = fakeJobs()
  const ctx = { get: (name) => (name === 'jobs' ? jobs : undefined) }
  const runner = createTaskRunner(ctx)
  runner.start('compile', async () => ({}), { knowledgeBaseId: 'kb' })
  assert.equal('owner' in jobs.started[0], false, 'no session means no owner field')
})

test('a rejected jobs.start leaves no active task behind', async () => {
  /**
   * 回归：active 曾在 jobs.start 之前置位。start 抛错（上限/控制器不可用）后
   * current() 永远 running、start() 永远拒绝，只能重启插件才能恢复。
   */
  const failing = {
    get: () => null,
    kill: () => {},
    start() { throw new Error('JOB_LIMIT_REACHED') },
  }
  const ctx = { get: (name) => (name === 'jobs' ? failing : undefined) }
  const runner = createTaskRunner(ctx)
  assert.throws(() => runner.start('collect', async () => ({}), { sessionId: 's' }), /JOB_LIMIT_REACHED/)
  assert.equal(runner.current(), null, 'a failed start must not leave a phantom running task')
  // 第二次启动不该被"已有任务在跑"挡住。
  assert.throws(() => runner.start('collect', async () => ({}), { sessionId: 's' }), /JOB_LIMIT_REACHED/)
})

test('the command handler forwards its session, so the client needs no extra field', () => {
  // 客户端走 commands.execute(agentId, ...)，服务端据此构造 invocation.agent；
  // handler 把 invocation.agent.id 注入 body.sessionId 即可，调用点无需改动。
  const entry = readFileSync(fileURLToPath(new URL('../src/entry-v2.js', import.meta.url)), 'utf8')
  assert.match(entry, /invocation\?\.agent\?\.id/)
  assert.match(entry, /sessionId\s*\}\s*:?\s*body/)
})

test('the /wiki command registers even when the commands service arrives late', async () => {
  /**
   * 回归：重启后知识库页面报 "command unavailable"。
   * 根因是 `const commands = ctx.get('commands')` 在 apply 时求值一次，
   * 若命令服务那时还没提供（加载顺序随重启变化），`if (commands?.register)` 直接跳过，
   * `/wiki` 命令永远不注册 —— 面板的每个操作都拿到 undefined。
   * 必须用 ctx.inject（服务上线时回调），而不是 ctx.get 一次性读。
   */
  const entry = readFileSync(fileURLToPath(new URL('../src/entry-v2.js', import.meta.url)), 'utf8')
  assert.match(entry, /ctx\.inject\(\['commands'\]/, 'the command service must be injected, not read once')
  assert.doesNotMatch(entry, /const commands = ctx\.get\('commands'\)/, 'a one-shot get cannot see a late service')
})

test('memory and datasource use the same late-service-safe registration', () => {
  for (const pkg of ['memory', 'datasource']) {
    const file = readFileSync(fileURLToPath(new URL(`../../${pkg}/src/plugin.js`, import.meta.url)), 'utf8')
    assert.match(file, /ctx\.inject\(\['commands'\]/, `${pkg} must inject commands`)
    assert.doesNotMatch(file, /const commands = ctx\.get\('commands'\)/, `${pkg} must not read commands once`)
  }
})

test('the lead is created through the subagents service, not agents.create', () => {
  /**
   * 回归：曾经用 agents.create 建 lead 会话。它只写 header 的 origin 字段，
   * 不会 append `subagent/descriptor` 事件，于是 subagentIdentity 投影为 null，
   * 读历史直接被判 "subagent descriptor is corrupt（subagent/catalog-diagnostic）"。
   *
   * descriptor 由 subagent manager 内部生成（manager.ts 的 snapshotSubagentDescriptor），
   * 所以必须走 subagents.startActivation —— 它同时也把子代理登记进父会话的 catalog。
   */
  const lead = readFileSync(fileURLToPath(new URL('../src/pipeline-lead.js', import.meta.url)), 'utf8')
  assert.match(lead, /subagents\.startActivation/, 'the lead must be created through startActivation')
  assert.doesNotMatch(lead, /agents\.create\(/, 'agents.create cannot establish a subagent identity')
  // descriptor 由 manager 生成，插件不该自己拼 meta。
  assert.doesNotMatch(lead, /wikiKnowledgeBaseId:/, 'meta rejects unknown fields silently')
  // 父链来自真实的 Agent 对象：startActivation 的 spec.parent 必须有它。
  assert.match(lead, /agents\?\.get\?\.\(parentSessionId\)/, 'the spawning agent must be resolved from the parent session')

  // provider 名必须是 'spawn'：DSH 的 fork provider 声明 agentPreset:false 且
  // inheritsParentContext:true，传 agentPreset 会抛 UNSUPPORTED_CAPABILITY；
  // 只有 spawn（subagent-spawn-in-process）支持独立选 preset。
  assert.match(lead, /provider: 'spawn'/, 'the spawn provider is the only one accepting agentPreset')
  assert.doesNotMatch(lead, /provider: 'local'/, "'local' is not a registered provider name")

  // 父会话 id 必须从 task 带进来，且与 lead 自己的 sessionId 分开存。
  const tasks = readFileSync(fileURLToPath(new URL('../src/tasks.js', import.meta.url)), 'utf8')
  assert.match(tasks, /state\.parentSessionId = owner/, 'the parent session must be kept apart from the lead id')
})

test('opening a lead passes a full SubagentAddress, not a bare id', () => {
  // 裸 id 只有在会话已加载或已在摘要里时才可用；历史会话必须带 parentSessionId。
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('const retainLead = (entry) =>')
  const body = source.slice(start, start + 900)
  assert.match(body, /parentSessionId/, 'the address must carry the parent session')
  assert.match(body, /childSessionId/, 'the address must carry the child session')
})

test('the handle exposes parentSessionId, not just state', async () => {
  /**
   * 回归：state.parentSessionId 有值，但 handle 的 accessor 列表里没有它，
   * 所以 `task.parentSessionId` 在 pipeline-lead 里读到 undefined
   * → agents.create 的 meta 拿不到 parentSession
   * → 子代理会话没有父链 → 点开报 session/not-found。
   *
   * 与之前 sessionId 缺失是同一类错误：state 有值 ≠ handle 能读到。
   */
  const jobs = { get: () => null, kill: () => {}, start: (spec) => { spec.run({ id: 'j1', updateProgress() {}, append() {} }); return { id: 'j1' } } }
  const ctx = { get: (name) => (name === 'jobs' ? jobs : undefined) }
  const runner = createTaskRunner(ctx)
  let seen = null
  const snapshot = runner.start('collect', async (task) => {
    seen = task.parentSessionId
    return {}
  }, { sessionId: 'parent-A' })
  assert.equal(seen, 'parent-A', 'the running task must see parentSessionId')
  assert.equal(snapshot.parentSessionId, 'parent-A', 'the snapshot must expose parentSessionId')
  // 与 lead 自己的 sessionId 分开：后者由 pipeline-lead 另行写入。
  assert.equal(snapshot.sessionId, undefined, 'parentSessionId must not leak into sessionId')
})

test('the lead inherits the parent working directory', () => {
  /**
   * 回归：子代理会话被落到 `_no-cwd` 工作区，而服务端按工作区定位会话，
   * 于是读历史报 "subagent/not-found" —— 磁盘上文件明明存在，就是找不到。
   *
   * agents.create 的 meta.cwd 不传就是 undefined，persistence 会把它归到
   * `_no-cwd`（session-persistence 的 paths.ts:74）。父会话在具体工作区，
   * 两者分处不同目录，按父链找回自然失败。
   */
  const lead = readFileSync(fileURLToPath(new URL('../src/pipeline-lead.js', import.meta.url)), 'utf8')
  assert.match(lead, /cwd/, 'the lead must pass a cwd')
  assert.match(lead, /\.\.\.\(cwd \? \{ cwd \} : \{\}\)/, 'cwd must reach agents.create meta')

  // parentCwd 必须能从客户端一路传到宿主。
  const client = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  assert.match(client, /parentCwd/, 'the client must supply the parent cwd')
  const entry = readFileSync(fileURLToPath(new URL('../src/entry-v2.js', import.meta.url)), 'utf8')
  assert.match(entry, /parentCwd: opts\.parentCwd/, 'the host must forward parentCwd into the task')
})
