import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PIPELINE_LEAD_TOOL_ALLOW, currentPipelineBinding, isActivePipelineLead, isPipelineLeadSession,
  pipelineBindingFor,
  pipelineLeadStopsOnRequestError,
  runPipelineLead, setPipelineBinding, settleLeadOutcome,
} from '../src/pipeline-lead.js'

function taskStub() {
  return {
    status: 'running',
    phase: 'start',
    message: '',
    controller: new AbortController(),
  }
}

/**
 * 给 task 补上 parentSessionId —— 真实环境里它由 tasks.start 的 owner 写入。
 * @param {object} task
 * @returns {object}
 */
function taskWithParent(task) {
  return { ...task, parentSessionId: 'parent-session' }
}

function leadCtx(agentFactory) {
  const registry = new Map()
  // 父 agent 必须真实存在于注册表：新实现从 parentSessionId 反查它。
  const parentAgent = { id: 'parent-session', ctx: {}, cancel() {}, whenIdle: () => Promise.resolve() }
  registry.set('parent-session', parentAgent)

  // 服务对象缓存：真 Cordis 里同一个服务多次 get 返回同一实例。
  const disposals = []
  const subagentsService = {
    startActivation: async (spec) => {
      const agent = agentFactory(spec)
      // 真实实现里 agent 在 start 返回前就登记好了，handle 靠 childId 反查。
      registry.set(spec.childId, agent)
      return {
        childId: spec.childId,
        name: 'wiki',
        dispose: async () => { disposals.push(spec.childId) },
      }
    },
  }
  const agentsService = { get: (id) => registry.get(id) }
  const presetsService = { resolve: async (id) => ({ id }), mount: async () => {} }
  const defaultsService = { currentSelection: () => ({ provider: 'mock', model: 'mock' }) }

  const ctx = {
    // 供测试断言"失败路径也释放了子代理"。
    disposals,
    get(name) {
      // 走 subagents.startActivation：唯一会写 subagent/descriptor 的路径。
      // agents.create 建出来的会话读历史会被判 "descriptor is corrupt"。
      if (name === 'subagents') return subagentsService
      if (name === 'agents') return agentsService
      if (name === 'agentPresets') return presetsService
      if (name === 'agentDefaultModel') return defaultsService
      return undefined
    },
    logger: { warn() {}, error() {} },
  }
  return ctx
}

test('runPipelineLead rejects when the agent goes idle without wiki_pipeline_finish', async () => {
  const task = taskStub()
  const prompts = []
  // 工具收窄与 preset 挂载改由 startActivation 内部完成
  // （composition.toolFilter + applyChildComposition），不再走 setup 回调。
  // prompt 也由 startActivation({ prompt }) 投递，不再 followup。
  const ctx = leadCtx((spec) => {
    prompts.push(...spec.prompt)
    return {
      followup() {},
      whenIdle: () => Promise.resolve(),
      cancel() {},
    }
  })

  await assert.rejects(
    () => runPipelineLead(ctx, {
      kind: 'collect',
      presetId: 'wiki-collect',
      prompt: 'collect now',
      task: taskWithParent(task),
      knowledgeBaseId: 'kb_test',
    }),
    (err) => err?.code === 'lead_idle_without_finish',
  )
  // 失败路径也必须释放子代理，否则它会在后台继续持有资源。
  assert.equal(ctx.disposals.length, 1, 'the failed lead must be disposed')
  assert.equal(currentPipelineBinding(), null, 'the binding must be cleared')
  // prompt 只投递一次：整段文本作为一个 text block。
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].type, 'text')
  assert.equal(prompts[0].text, 'collect now')
})

test('runPipelineLead resolves when wiki_pipeline_finish settles before idle', async () => {
  const task = taskStub()
  // factory 现在返回 Agent 本身：prompt 由 startActivation({ prompt }) 投递，
  // 所以"开始工作"要在创建时就触发，而不是等 followup。
  const ctx = leadCtx(async () => {
    queueMicrotask(() => {
      currentPipelineBinding()?.finish({ ok: true, status: 'done' })
    })
    return {
      followup() {},
      whenIdle: () => new Promise(() => {}),
      cancel() {},
    }
  })

  const result = await runPipelineLead(ctx, {
    kind: 'collect',
    presetId: 'wiki-collect',
    prompt: 'collect now',
    task: taskWithParent(task),
  })
  assert.equal(result.status, 'done')
  assert.equal(result.appliedJudgements, 0)
  assert.match(result.sessionId, /^wiki-collect-/)
  assert.equal(currentPipelineBinding(), null)
})

test('runPipelineLead counts corroboration written before finish', async () => {
  const task = taskStub()
  const ctx = leadCtx(async ({ setup }) => {
    queueMicrotask(() => {
      currentPipelineBinding()?.noteJudgement(1)
      currentPipelineBinding()?.noteJudgement(1)
      currentPipelineBinding()?.finish({ ok: true, status: 'done' })
    })
    return {
      followup() {},
      whenIdle: () => new Promise(() => {}),
      cancel() {},
    }
  })
  const result = await runPipelineLead(ctx, {
    kind: 'compile',
    presetId: 'wiki-compile',
    prompt: 'compile now',
    task: taskWithParent(task),
  })
  assert.equal(result.appliedJudgements, 2)
})

test('isActivePipelineLead matches only the lead session', async () => {
  const { clearPipelineBinding } = await import('../src/pipeline-lead.js')
  const task = { id: 'task-1' }
  setPipelineBinding({ sessionId: 'wiki-collect-1', task, finish() {}, fail() {} })
  assert.equal(isActivePipelineLead({ id: 'wiki-collect-1' }), true)
  assert.equal(isActivePipelineLead({ session: { id: 'wiki-collect-1' } }), true)
  assert.equal(isActivePipelineLead({ id: 'child' }), false)
  clearPipelineBinding(task)
  assert.equal(isActivePipelineLead({ id: 'wiki-collect-1' }), false)
})

test('two concurrent tasks keep their own binding instead of clearing each other', async () => {
  const { clearPipelineBinding } = await import('../src/pipeline-lead.js')
  const a = { id: 'task-a' }
  const b = { id: 'task-b' }
  setPipelineBinding({ sessionId: 'wiki-collect-a', task: a, finish() {}, fail() {} })
  setPipelineBinding({ sessionId: 'wiki-compile-b', task: b, finish() {}, fail() {} })
  assert.equal(pipelineBindingFor({ id: 'wiki-collect-a' }).task, a)
  assert.equal(pipelineBindingFor({ id: 'wiki-compile-b' }).task, b)
  assert.equal(pipelineBindingFor({ id: 'someone-else' }), null)
  // a 先结束：只清自己的键，b 的 lead 会话仍然是活动 lead。
  clearPipelineBinding(a)
  assert.equal(isActivePipelineLead({ id: 'wiki-collect-a' }), false)
  assert.equal(isActivePipelineLead({ id: 'wiki-compile-b' }), true)
  clearPipelineBinding(b)
})

test('pipeline lead sessions retry transport failures and unfinished leads stay partial', () => {
  assert.equal(isPipelineLeadSession('wiki-collect-abc'), true)
  assert.equal(isPipelineLeadSession('wiki-compile-abc'), true)
  assert.equal(isPipelineLeadSession('session-abc'), false)
  assert.equal(pipelineLeadStopsOnRequestError('wiki-collect-abc', 'TRANSPORT'), false)
  assert.equal(pipelineLeadStopsOnRequestError('wiki-collect-abc', 'TIMEOUT'), false)
  assert.equal(pipelineLeadStopsOnRequestError('wiki-collect-abc', 'AUTH'), true)
  assert.equal(pipelineLeadStopsOnRequestError('session-abc', 'AUTH'), false)
  const partial = settleLeadOutcome('collect', { status: 'done', sessionId: 'wiki-collect-abc' }, { captured: 1 }, false)
  assert.equal(partial.degraded, true)
  assert.equal(partial.reason, 'lead_finished_without_model_extract')
  const done = settleLeadOutcome('compile', { status: 'done' }, { decided: 1 }, true)
  assert.equal(done.degraded, undefined)
  assert.equal(done.decided, 1)
})
