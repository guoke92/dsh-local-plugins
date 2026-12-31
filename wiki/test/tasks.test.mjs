import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTaskRunner } from '../src/tasks.js'

/**
 * `ctx.jobs` 的最小桩：只实现 tasks.js 用到的 start/get/kill。
 * 行为对齐 jobs-local：`start` 同步返回 id，`run(job)` 拿 handle，cancel 走 hooks。
 * @returns {{ctx: object, jobs: object, settle: () => Promise<void>}}
 */
function stubJobs() {
  const records = new Map()
  let ordinal = 0
  const jobs = {
    start(spec) {
      const id = `collect-${String(++ordinal).padStart(4, '0')}`
      const record = { id, kind: spec.kind, status: 'running', progress: '', label: spec.label, output: { total: 0, earliest: 0 } }
      records.set(id, record)
      const appended = []
      const hooks = spec.run({
        id,
        append(text, options) { appended.push({ text, ...options }); record.output.total += text.length },
        updateProgress(line) { record.progress = line },
      })
      record.hooks = hooks
      record.appended = appended
      void hooks.done.then((outcome) => { record.status = outcome.status }, () => { record.status = 'failed' })
      return id
    },
    get(id) {
      const record = records.get(id)
      if (!record) throw new Error(`unknown job ${id}`)
      return record
    },
    kill(id) {
      const record = records.get(id)
      if (!record) throw new Error(`unknown job ${id}`)
      if (record.status !== 'running') return 'already-finished'
      record.status = 'stopping'
      record.hooks.cancel('killed')
      return 'requested'
    },
    records,
  }
  return { ctx: { get: (name) => (name === 'jobs' ? jobs : undefined) }, jobs }
}

/** 让已排入微任务的 run 推进一轮。 */
const tick = () => new Promise((resolve) => setImmediate(resolve))

test('a started task projects a running snapshot and settles done', async () => {
  const { ctx, jobs } = stubJobs()
  const settled = []
  let statusDuringSettle = null
  const tasks = createTaskRunner(ctx, {
    onSettle: async (snapshot) => {
      statusDuringSettle = [...jobs.records.values()][0].status
      settled.push(snapshot)
    },
  })
  const started = tasks.start('collect', async (task) => {
    task.phase = 'l0'
    task.message = 'L0 collect'
    task.done = 1
    task.total = 2
    return { captured: 1 }
  })
  assert.equal(started.kind, 'collect')
  assert.equal(started.status, 'running')
  await tick()
  await tick()
  assert.equal(tasks.current(), null)
  assert.equal(settled.length, 1)
  assert.equal(settled[0].status, 'done')
  assert.equal(settled[0].phase, 'done')
  assert.deepEqual(settled[0].result, { captured: 1 })
  // 结论写完之后 job 才离开 running，页面醒来时卡片和角标已经落盘。
  assert.equal(statusDuringSettle, 'running')
  const record = [...jobs.records.values()][0]
  assert.equal(record.status, 'completed')
  assert.equal(record.progress, '1/2 l0 · L0 collect')
})

test('a degraded result stays done but records done_partial', async () => {
  const { ctx } = stubJobs()
  const settled = []
  const tasks = createTaskRunner(ctx, { onSettle: (snapshot) => { settled.push(snapshot) } })
  tasks.start('collect', async () => ({ status: 'done_partial', degraded: true, reason: 'lead idle', captured: 2 }))
  await tick()
  await tick()
  assert.equal(tasks.current(), null)
  assert.equal(settled[0].status, 'done')
  assert.equal(settled[0].phase, 'done_partial')
  assert.equal(settled[0].message, 'lead idle')
  assert.equal(settled[0].result.captured, 2)
})

test('a settled failure marks the job failed', async () => {
  const { ctx } = stubJobs()
  const settled = []
  const tasks = createTaskRunner(ctx, { onSettle: (snapshot) => { settled.push(snapshot) } })
  tasks.start('collect', async () => ({ status: 'failed', reason: '这些原料还没有抽取结论：db:ds1/users' }))
  await tick()
  await tick()
  assert.equal(settled[0].status, 'failed')
  assert.equal(settled[0].phase, 'failed')
  assert.match(settled[0].error, /db:ds1\/users/)
})

test('cancel kills the job and the task settles cancelled', async () => {
  const { ctx } = stubJobs()
  const settled = []
  const tasks = createTaskRunner(ctx, { onSettle: (snapshot) => { settled.push(snapshot) } })
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  tasks.start('compile', async (task) => {
    started.resolve()
    await release.promise
    await task.gate()
    return { decided: 1 }
  }, { knowledgeBaseId: 'kb' })
  await started.promise
  assert.equal(tasks.cancel(), null)
  assert.equal(tasks.current('kb').status, 'running')
  assert.equal(tasks.cancel('kb').status, 'cancelled')
  release.resolve()
  await [...ctx.get('jobs').records.values()][0].hooks.done
  assert.equal(tasks.current('kb'), null)
  assert.equal(settled[0].status, 'cancelled')
  assert.equal(settled[0].kind, 'compile')
})

test('a failing run settles the task failed with the error text', async () => {
  const { ctx } = stubJobs()
  const settled = []
  const tasks = createTaskRunner(ctx, { onSettle: (snapshot) => { settled.push(snapshot) } })
  tasks.start('collect', async () => { throw new Error('datasource unreachable') })
  await tick()
  await tick()
  assert.equal(tasks.current(), null)
  assert.equal(settled[0].status, 'failed')
  assert.equal(settled[0].error, 'datasource unreachable')
})

test('a second start is refused while one task is running', async () => {
  const { ctx } = stubJobs()
  const tasks = createTaskRunner(ctx)
  tasks.start('collect', () => new Promise(() => {}))
  await tick()
  assert.throws(() => tasks.start('compile', async () => ({})), /a task is already running/)
})

test('two knowledge bases run side by side and cancel only hits one', async () => {
  const { ctx } = stubJobs()
  const tasks = createTaskRunner(ctx)
  tasks.start('collect', () => new Promise(() => {}), { knowledgeBaseId: 'base-a' })
  tasks.start('compile', () => new Promise(() => {}), { knowledgeBaseId: 'base-b' })
  await tick()
  assert.equal(tasks.current(), null)
  assert.equal(tasks.cancel(), null)
  assert.equal(tasks.current('base-a').kind, 'collect')
  assert.equal(tasks.current('base-a').status, 'running')
  assert.equal(tasks.current('base-b').kind, 'compile')
  assert.equal(tasks.list().filter((item) => item.status === 'running').length, 2)
  assert.throws(() => tasks.start('compile', async () => ({}), { knowledgeBaseId: 'base-a' }), /a task is already running/)
  assert.equal(tasks.cancel('base-a').status, 'cancelled')
  assert.equal(tasks.current('base-b').status, 'running')
  assert.equal(tasks.current('base-a'), null)
  assert.throws(() => tasks.start('collect', async () => ({}), { knowledgeBaseId: 'base-a' }), /a task is already running/)
})

test('two datasources of one knowledge base collect at the same time', async () => {
  const { ctx } = stubJobs()
  const tasks = createTaskRunner(ctx)
  const first = tasks.start('collect', () => new Promise(() => {}), { knowledgeBaseId: 'kb', datasourceId: 1, label: '采集 beedo-QA' })
  const second = tasks.start('collect', () => new Promise(() => {}), { knowledgeBaseId: 'kb', datasourceId: 2, label: '采集 beedo-QA MongoDB' })
  await tick()
  assert.equal(first.datasourceId, 1)
  assert.equal(first.label, '采集 beedo-QA')
  assert.equal(second.datasourceId, 2)
  assert.equal(tasks.list().length, 2)
  assert.throws(() => tasks.start('collect', async () => ({}), { knowledgeBaseId: 'kb', datasourceId: 1 }), /a task is already running/)
  assert.throws(() => tasks.start('compile', async () => ({}), { knowledgeBaseId: 'kb' }), /a task is already running/)
  assert.equal(tasks.cancel('kb', 1).datasourceId, 1)
  assert.equal(tasks.current('kb').datasourceId, 2)
  assert.equal(tasks.list().length, 1)
})

test('without a job registry the runner still settles the snapshot', async () => {
  const settled = []
  const tasks = createTaskRunner({ get: () => undefined }, { onSettle: (snapshot) => { settled.push(snapshot) } })
  tasks.start('collect', async (task) => {
    task.phase = 'l0'
    return { captured: 3 }
  })
  await tick()
  await tick()
  assert.equal(tasks.current(), null)
  assert.equal(settled[0].status, 'done')
  assert.equal(settled[0].result.captured, 3)
})

test('knowledge task slots use explicit target and execution id, not the human label', async()=>{
  const runner=createTaskRunner({get:()=>null})
  const jobs=[]
  const start=(target,kb='alpha')=>{
    const gate=Promise.withResolvers()
    const snap=runner.start(target==='global'?'compile':'collect',task=>{
      jobs.push({gate,task})
      return gate.promise
    },{knowledgeBaseId:kb,target,label:'同名来源'})
    return snap
  }
  const x=start('A')
  const y=start('B')
  start('global')
  start('A','beta')
  assert.throws(()=>start('A'),/already running/)
  assert.equal(runner.list().length,4)
  assert.equal(runner.cancel('alpha',{target:'B',id:x.id}),null)
  assert.equal(runner.cancel('alpha',{target:'B',id:y.id}).status,'cancelled')
  assert.deepEqual(jobs.map(j=>j.task.controller.signal.aborted),[false,true,false,false])
  jobs.forEach(j=>j.gate.resolve({}))
  await new Promise(resolve=>setImmediate(resolve))
  start('B')
  assert.equal(runner.cancel('alpha',{target:'B',id:y.id}),null)
  jobs.at(-1).gate.resolve({})
  runner.dispose()
})
