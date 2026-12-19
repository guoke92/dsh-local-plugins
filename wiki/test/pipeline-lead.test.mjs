import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  COLLECT_LEAD_TOOL_ALLOW, COMPILE_LEAD_TOOL_ALLOW, buildCollectPrompt, buildCompilePrompt,
  leadToolsFor, retightenLeadTools, tightenLeadTools,
  currentPipelineBinding, isActivePipelineLead, isPipelineLeadSession,
  pipelineBindingFor,
  pipelineLeadRequestAction, pipelineLeadStopsOnRequestError,
  runPipelineLead, setPipelineBinding, settleLeadOutcome,
} from '../src/pipeline-lead.js'

const wikiRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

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
        ...(agent?.result ? { result: agent.result } : {}),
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

test('runPipelineLead returns idle when the agent stops without collect_finish', async () => {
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

  const idle = await runPipelineLead(ctx, {
    kind: 'collect',
    presetId: 'wiki-collect',
    prompt: 'collect now',
    task: taskWithParent(task),
    knowledgeBaseId: 'kb_test',
  })
  assert.equal(idle.ended, 'idle')
  // 停下来也必须释放子代理，否则它会在后台继续持有资源。
  assert.equal(ctx.disposals.length, 1, 'the idle lead must be disposed')
  assert.equal(currentPipelineBinding(), null, 'the binding must be cleared')
  // prompt 只投递一次：整段文本作为一个 text block。
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].type, 'text')
  assert.equal(prompts[0].text, 'collect now')
})

test('a model stream error is kept when the lead goes idle before collect_finish', async () => {
  const task = taskStub()
  const modelError = new Error('DeepSeek Messages stream: tool input is invalid JSON')
  modelError.code = 'MALFORMED_RESPONSE'
  const result = Promise.reject(modelError)
  result.catch(() => {})
  const ctx = leadCtx(() => ({
    whenIdle: () => Promise.resolve(),
    cancel() {},
    result,
  }))
  await assert.rejects(
    () => runPipelineLead(ctx, {
      kind: 'collect',
      presetId: 'wiki-collect',
      prompt: 'collect now',
      task: taskWithParent(task),
      knowledgeBaseId: 'kb_test',
    }),
    (err) => err?.code === 'MALFORMED_RESPONSE' && /invalid JSON/.test(err.message),
  )
})

test('a turn/end error is kept while the activation result is still pending', async () => {
  const task = taskStub()
  let resolveResult = () => {}
  const result = new Promise((resolve) => { resolveResult = resolve })
  const ctx = leadCtx(() => ({
    whenIdle: () => Promise.resolve(),
    cancel() {},
    result,
    session: {
      snapshotEvents() {
        return [{
          type: 'turn/end',
          data: {
            reason: {
              kind: 'error',
              error: { message: 'DeepSeek Messages stream: tool input is invalid JSON', code: 'MALFORMED_RESPONSE' },
            },
          },
        }]
      },
    },
  }))
  await assert.rejects(
    () => runPipelineLead(ctx, {
      kind: 'compile',
      presetId: 'wiki-compile',
      prompt: 'compile now',
      task: taskWithParent(task),
      knowledgeBaseId: 'kb_test',
    }),
    (err) => err?.code === 'MALFORMED_RESPONSE' && /invalid JSON/.test(err.message),
  )
  resolveResult({ output: [], stopReason: 'error' })
})

test('runPipelineLead resolves when collect_finish settles before idle', async () => {
  const task = taskStub()
  // factory 现在返回 Agent 本身：prompt 由 startActivation({ prompt }) 投递，
  // 所以"开始工作"要在创建时就触发，而不是等 followup。
  // finish 兑现后还要等子代理把工具结果写完并停下来，才能拆掉它。
  const order = []
  let releaseIdle = () => {}
  const idle = new Promise((resolve) => { releaseIdle = resolve })
  const ctx = leadCtx(async () => {
    queueMicrotask(() => {
      currentPipelineBinding()?.finish({ ok: true, status: 'done' })
      order.push('finish')
      queueMicrotask(() => {
        order.push('idle')
        releaseIdle()
      })
    })
    return {
      followup() {},
      whenIdle: () => idle,
      cancel() { order.push('cancel') },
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
  assert.deepEqual(order, ['finish', 'idle'])
  assert.equal(ctx.disposals.length, 1, 'the lead is disposed after it goes idle')
})

test('runPipelineLead counts corroboration written before finish', async () => {
  const task = taskStub()
  let releaseIdle = () => {}
  const idle = new Promise((resolve) => { releaseIdle = resolve })
  const ctx = leadCtx(async () => {
    queueMicrotask(() => {
      currentPipelineBinding()?.noteJudgement(1)
      currentPipelineBinding()?.noteJudgement(1)
      currentPipelineBinding()?.finish({ ok: true, status: 'done' })
      queueMicrotask(releaseIdle)
    })
    return {
      followup() {},
      whenIdle: () => idle,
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
  assert.equal(pipelineBindingFor(), null)
  setPipelineBinding(null)
  assert.equal(pipelineBindingFor({ id: 'wiki-compile-b' }).task, b)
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
  assert.equal(pipelineLeadStopsOnRequestError('wiki-collect-abc', 'MALFORMED_RESPONSE'), false)
  assert.equal(pipelineLeadStopsOnRequestError('wiki-collect-abc', 'INVALID_TOOL_ARGUMENTS'), false)
  assert.equal(pipelineLeadStopsOnRequestError('wiki-collect-abc', 'AUTH'), true)
  assert.equal(pipelineLeadStopsOnRequestError('session-abc', 'AUTH'), false)
  const sessionId = 'wiki-compile-retry-slot'
  assert.equal(pipelineLeadRequestAction(sessionId, 'MALFORMED_RESPONSE', '1:43'), 'retry')
  assert.equal(pipelineLeadRequestAction(sessionId, 'MALFORMED_RESPONSE', '1:43'), 'retry')
  assert.equal(pipelineLeadRequestAction(sessionId, 'MALFORMED_RESPONSE', '1:43'), 'stop')
  assert.equal(pipelineLeadRequestAction(sessionId, 'INVALID_TOOL_ARGUMENTS', '1:44'), 'retry')
  assert.equal(pipelineLeadRequestAction(sessionId, 'TRANSPORT', '1:43'), 'defer')
  assert.equal(pipelineLeadRequestAction('session-abc', 'MALFORMED_RESPONSE', '1:43'), 'defer')
  const partial = settleLeadOutcome('collect', { status: 'done', sessionId: 'wiki-collect-abc' }, { captured: 1 }, false)
  assert.equal(partial.degraded, true)
  assert.equal(partial.reason, 'lead_finished_without_model_extract')
  const done = settleLeadOutcome('compile', { status: 'done' }, { decided: 1 }, true)
  assert.equal(done.degraded, undefined)
  assert.equal(done.decided, 1)
})

test('lead prompts, persona, and skills assign finish to this session', () => {
  const collect = buildCollectPrompt({ knowledgeBaseId: 'kb', datasourceId: 1, materialIds: ['a'], sourceTypes: ['db'], engines: ['mysql'] })
  const compile = buildCompilePrompt({ knowledgeBaseId: 'kb', sourceTypes: ['db', 'doc'], phase: 'identity', batch: { title: '第 1 批', materialIds: ['raw_0'] } })
  for (const text of [collect, compile]) {
    assert.match(text, /delegated subagent/)
    assert.match(text, /文字回复、以及给别的代理发消息，都不会结算这批/)
    assert.match(text, /参数必须是完整 JSON/)
    assert.doesNotMatch(text, /子任务/)
    assert.doesNotMatch(text, /不能调用/)
    assert.doesNotMatch(text, /不能收尾/)
  }
  assert.match(collect, /调用 collect_finish/)
  assert.match(collect, /数据库：记录本条/)
  assert.doesNotMatch(collect, /创建时间/)
  assert.match(compile, /调用 wiki_pipeline_finish/)
  assert.doesNotMatch(compile, /wiki_apply_decision/)
  assert.match(compile, /这一轮只判断同指/)
  assert.doesNotMatch(compile, /技术投影已由宿主/)
  assert.doesNotMatch(compile, /页面是投影/)
  const files = [
    'cordis.patch.yml',
    'skills/wiki-collect/SKILL.md',
    'skills/wiki-compile/SKILL.md',
  ].map((name) => readFileSync(join(wikiRoot, name), 'utf8'))
  for (const text of files) {
    assert.match(text, /delegated subagent/)
    assert.match(text, /文字回复不能代替这次调用/)
    assert.doesNotMatch(text, /子任务不能/)
    assert.doesNotMatch(text, /可委派/)
    assert.doesNotMatch(text, /tool-subagent/)
  }
  assert.match(files[0], /collect_finish/)
  assert.match(files[0], /wiki_pipeline_finish/)
  assert.match(files[0], /wiki_apply_decision/)
  assert.match(files[2], /wiki_apply_decision/)
  assert.doesNotMatch(files[2], /页面是投影/)
  assert.match(collect, /MySQL/)
  assert.match(collect, /数据库：记录本条/)
  assert.doesNotMatch(collect, /创建时间/)
  assert.match(collect, /本批加载的工具/)
  const code = buildCollectPrompt({ knowledgeBaseId: 'kb', datasourceId: 1, materialIds: ['a'], sourceTypes: ['code'] })
  assert.match(code, /枚举/)
  assert.doesNotMatch(code, /批次号/)
  assert.match(compile, /冲突两边都留锚点/)
  assert.match(compile, /拿不准就分开/)
  assert.doesNotMatch(compile, /wiki_graph_expand/)
  assert.doesNotMatch(compile, /wiki_organization/)
  assert.doesNotMatch(compile, /collect_organize/)
  const write = buildCompilePrompt({
    knowledgeBaseId: 'kb',
    phase: 'write',
    batch: { title: '第 1 批', materialIds: ['raw_0'] },
    decisions: [{ action: 'upsert_canonical', title: '用户', materialIds: ['raw_0'] }],
  })
  assert.match(write, /一次 wiki_apply_decision 只提交一页/)
  assert.match(write, /upsert_canonical 用户/)
  assert.doesNotMatch(write, /wiki_corroborate_apply/)
  const review = buildCompilePrompt({ knowledgeBaseId: 'kb', sourceTypes: ['db'], phase: 'check' })
  assert.match(review, /不要改页面/)
  assert.match(review, /wiki_graph_expand/)
  assert.match(review, /wiki_record_gap/)
  assert.doesNotMatch(review, /wiki_apply_decision/)
  const talk = buildCompilePrompt({ knowledgeBaseId: 'kb', sourceTypes: ['conversation'], phase: 'identity' })
  assert.doesNotMatch(talk, /wiki_graph_expand/)
  assert.equal(leadToolsFor('compile', ['conversation'], 'identity').includes('wiki_graph_expand'), false)
  assert.equal(leadToolsFor('compile', ['db'], 'identity').includes('wiki_get_material'), true)
  assert.equal(leadToolsFor('compile', ['db'], 'identity').includes('wiki_apply_decision'), false)
  assert.equal(leadToolsFor('compile', ['db'], 'write').includes('wiki_apply_decision'), true)
  assert.equal(leadToolsFor('compile', ['db'], 'write').includes('wiki_corroborate_apply'), false)
  assert.equal(leadToolsFor('compile', ['db'], 'check').includes('wiki_graph_expand'), true)
  assert.equal(leadToolsFor('compile', ['db'], 'check').includes('wiki_apply_decision'), false)
  assert.equal(leadToolsFor('compile', ['db']).includes('wiki_graph_expand'), true)
  assert.equal(COMPILE_LEAD_TOOL_ALLOW.includes('wiki_graph_expand'), true)
  assert.equal(COMPILE_LEAD_TOOL_ALLOW.includes('wiki_organization'), false)
  assert.equal(COMPILE_LEAD_TOOL_ALLOW.includes('wiki_outline'), false)
  assert.doesNotMatch(collect, /collect_organize/)
  const restricted = []
  const dbTools = leadToolsFor('collect', ['db'])
  tightenLeadTools({
    ctx: {
      tools: { restrict(filter) { restricted.push(filter); return () => {} } },
    },
  }, dbTools)
  assert.deepEqual(restricted[0].allow, [...dbTools])
  assert.equal(COLLECT_LEAD_TOOL_ALLOW.includes('collect_sample_table'), true)
  assert.equal(COLLECT_LEAD_TOOL_ALLOW.includes('wiki_apply_decision'), false)
  const layers = []
  const agent = {
    ctx: {
      tools: {
        restrict({ allow }) {
          const layer = { allow: [...allow] }
          layers.push(layer)
          return () => {
            const index = layers.indexOf(layer)
            if (index >= 0) layers.splice(index, 1)
          }
        },
      },
    },
  }
  tightenLeadTools(agent, ['collect_scan_catalog'])
  const widened = retightenLeadTools(agent, ['collect_scan_catalog', 'collect_read_file'], ['collect_scan_catalog'])
  assert.equal(widened.ok, true)
  assert.equal(layers.length, 1)
  assert.equal(layers[0].allow.includes('collect_read_file'), true)
})
