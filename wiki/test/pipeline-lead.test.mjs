import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PIPELINE_LEAD_TOOL_ALLOW, currentPipelineBinding, isActivePipelineLead, isPipelineLeadSession,
  pipelineLeadStopsOnRequestError,
  restrictPipelineLeadTools, runPipelineLead, setPipelineBinding, settleLeadOutcome,
} from '../src/pipeline-lead.js'

function taskStub() {
  return {
    status: 'running',
    phase: 'start',
    message: '',
    controller: new AbortController(),
  }
}

function leadCtx(agentFactory) {
  return {
    get(name) {
      if (name === 'agents') return { create: agentFactory }
      if (name === 'agentPresets') {
        return {
          resolve: async (id) => ({ id }),
          mount: async () => {},
          acquireScope: async () => ({ dispose: async () => {} }),
        }
      }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'mock', model: 'mock' }) }
      }
      return undefined
    },
  }
}

test('runPipelineLead rejects when the agent goes idle without wiki_pipeline_finish', async () => {
  const task = taskStub()
  const disposeCalls = []
  const restrictCalls = []
  const prompts = []
  const ctx = leadCtx(async ({ setup }) => {
    const agent = { id: 'a1' }
    const agentCtx = {
      tools: {
        schemas: () => PIPELINE_LEAD_TOOL_ALLOW.map((name) => ({ name })),
        restrict: (filter) => { restrictCalls.push(filter) },
      },
    }
    await setup(agentCtx, agent)
    return {
      agent: {
        followup(message) { prompts.push(message) },
        whenIdle: () => Promise.resolve(),
        cancel() {},
      },
      dispose: async () => { disposeCalls.push(1) },
    }
  })

  await assert.rejects(
    () => runPipelineLead(ctx, {
      kind: 'collect',
      presetId: 'wiki-collect',
      prompt: 'collect now',
      task,
      knowledgeBaseId: 'kb_test',
    }),
    (err) => err?.code === 'lead_idle_without_finish',
  )
  assert.equal(disposeCalls.length, 1)
  assert.equal(currentPipelineBinding(), null)
  assert.deepEqual(restrictCalls[0]?.allow, [...PIPELINE_LEAD_TOOL_ALLOW])
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].role, 'user')
  assert.equal(typeof prompts[0].id, 'string')
  assert.deepEqual(prompts[0].content, [{ type: 'text', text: 'collect now' }])
})

test('runPipelineLead resolves when wiki_pipeline_finish settles before idle', async () => {
  const task = taskStub()
  const ctx = leadCtx(async ({ setup }) => {
    await setup({ tools: { restrict() {} } }, { id: 'a1' })
    return {
      agent: {
        followup() {
          queueMicrotask(() => {
            currentPipelineBinding()?.finish({ ok: true, status: 'done' })
          })
        },
        whenIdle: () => new Promise(() => {}),
        cancel() {},
      },
      dispose: async () => {},
    }
  })

  const result = await runPipelineLead(ctx, {
    kind: 'collect',
    presetId: 'wiki-collect',
    prompt: 'collect now',
    task,
  })
  assert.equal(result.status, 'done')
  assert.equal(result.appliedJudgements, 0)
  assert.match(result.sessionId, /^wiki-collect-/)
  assert.equal(currentPipelineBinding(), null)
})

test('runPipelineLead counts corroboration written before finish', async () => {
  const task = taskStub()
  const ctx = leadCtx(async ({ setup }) => {
    await setup({ tools: { restrict() {} } }, { id: 'a1' })
    return {
      agent: {
        followup() {
          queueMicrotask(() => {
            currentPipelineBinding()?.noteJudgement(1)
            currentPipelineBinding()?.noteJudgement(1)
            currentPipelineBinding()?.finish({ ok: true, status: 'done' })
          })
        },
        whenIdle: () => new Promise(() => {}),
        cancel() {},
      },
      dispose: async () => {},
    }
  })
  const result = await runPipelineLead(ctx, {
    kind: 'compile',
    presetId: 'wiki-compile',
    prompt: 'compile now',
    task,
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
  // a 先结束：只清自己的键，b 的 lead 会话仍然是活动 lead。
  clearPipelineBinding(a)
  assert.equal(isActivePipelineLead({ id: 'wiki-collect-a' }), false)
  assert.equal(isActivePipelineLead({ id: 'wiki-compile-b' }), true)
  clearPipelineBinding(b)
})

test('restrictPipelineLeadTools allows only visible global wiki tools', () => {
  const calls = []
  const agentCtx = {
    tools: {
      schemas: () => [
        { name: 'wiki_pipeline_finish' },
        { name: 'subagent' },
        { name: 'wiki_extract_seal' },
        { name: 'datasource_list' },
      ],
      restrict(filter) { calls.push(filter) },
    },
  }
  restrictPipelineLeadTools(agentCtx, { id: 'a1' })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].allow, ['wiki_pipeline_finish', 'wiki_extract_seal'])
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
