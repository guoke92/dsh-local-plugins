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
  const entry = readFileSync(fileURLToPath(new URL('../src/knowledge.js', import.meta.url)), 'utf8')
  assert.ok(entry.includes('panel(invocation.agent?.id,'))
})

test('the /wiki command registers even when the commands service arrives late', async () => {
  /**
   * 回归：重启后知识库页面报 "command unavailable"。
   * 根因是 `const commands = ctx.get('commands')` 在 apply 时求值一次，
   * 若命令服务那时还没提供（加载顺序随重启变化），`if (commands?.register)` 直接跳过，
   * `/wiki` 命令永远不注册 —— 面板的每个操作都拿到 undefined。
   * 必须用 ctx.inject（服务上线时回调），而不是 ctx.get 一次性读。
   */
  const entry = readFileSync(fileURLToPath(new URL('../src/knowledge.js', import.meta.url)), 'utf8')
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
  const lead = readFileSync(fileURLToPath(new URL('../src/knowledge/agent.js', import.meta.url)), 'utf8')
  assert.match(lead,/manager.startActivation/)
  assert.match(lead,/provider: 'spawn'/)
  assert.match(lead,/delivery: 'caller'/)
  assert.doesNotMatch(lead,/agents.create\(/)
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
