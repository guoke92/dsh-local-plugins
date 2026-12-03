/**
 * 面板采集/编译：启动对等 lead agent Session，进度经 wiki_pipeline_report 回写任务条。
 * 宿主已跑完 L0/技术投影；lead 仅深挖或印证，工具面经 restrict 收窄。
 */
import { randomUUID } from 'node:crypto'

export const PRESET_COLLECT = 'wiki-collect'
export const PRESET_COMPILE = 'wiki-compile'

/**
 * 面板 lead 允许继承的全局 wiki 工具。
 * subagent 等工具由 preset 作用域注册，不放进 allow，否则 restrict 会把它们当成未知全局工具。
 */
export const PIPELINE_LEAD_TOOL_ALLOW = Object.freeze([
  'wiki_pipeline_report', 'wiki_pipeline_finish',
  'wiki_list_pipeline_materials', 'wiki_get_material',
  'wiki_evidence_brief', 'wiki_extract_commit', 'wiki_extract_seal', 'wiki_extract_unseal',
  'wiki_corroborate_apply', 'wiki_note_no_model', 'wiki_coverage',
  'wiki_list_materials', 'wiki_outline', 'wiki_search',
])

/**
 * 正在跑 lead 的任务，按任务 id 索引。
 * 单变量会在两个采集/编译并发时互相覆盖：先结束的那个把后一个的绑定也清掉，
 * 于是后一个的 wiki_pipeline_* 工具会认为「没有活动任务」。
 * @type {Map<string, {task: object, finish: Function, fail: Function}>}
 */
const bindings = new Map()

/** 每个任务绑定的稳定键；没有 id 的任务退化为单一键，保持旧行为。 */
function keyOf(task) {
  return String(task?.id ?? 'default')
}

/**
 * 当前活动绑定。多个任务并发时取最近注册的那个——工具调用没有任务 id，
 * lead 也只能是"当前这个"，这是契约的上限。
 * @returns {{task: object, finish: Function, fail: Function}|null}
 */
export function currentPipelineBinding() {
  let latest = null
  for (const binding of bindings.values()) latest = binding
  return latest
}

/**
 * 注册一个任务的绑定。
 * @param {{task: object, sessionId: string, finish: Function, fail: Function}|null} binding
 *       传 null 表示清空当前绑定（旧实现直接把 null 当绑定用，会抛 TypeError）
 */
export function setPipelineBinding(binding) {
  // 兼容"用 null 清空"这个旧写法：以前 activeBinding = null 是合法的公开操作。
  if (!binding) {
    bindings.clear()
    return
  }
  bindings.set(keyOf(binding.task), binding)
}

/** 清除一个任务的绑定（任务结束时调用，只影响它自己）。 */
export function clearPipelineBinding(task) {
  bindings.delete(keyOf(task))
}

/**
 * 收窄 lead 继承的全局工具；预设作用域内注册的工具（如 subagent）不受 allow 名单限制。
 * @param {object} agentCtx
 * @param {object} [agent]
 */
export function restrictPipelineLeadTools(agentCtx, agent) {
  const tools = agentCtx?.tools
  if (typeof tools?.restrict !== 'function') return
  let allow = [...PIPELINE_LEAD_TOOL_ALLOW]
  if (typeof tools.schemas === 'function' && agent) {
    const visible = new Set((tools.schemas(agent) ?? []).map((item) => item.name))
    allow = allow.filter((name) => visible.has(name))
  }
  if (!allow.length) return
  tools.restrict({ allow })
}

/**
 * 面板 lead 会话。不可重试的模型错误会结束本轮；连接失败和超时仍交给 llm-retry。
 * @param {string} sessionId
 */
export function isPipelineLeadSession(sessionId) {
  return sessionId.startsWith('wiki-collect-') || sessionId.startsWith('wiki-compile-')
}

/**
 * 当前调用方是不是这次面板 lead。子 agent 不能代替它收尾。
 * @param {object} [agent]
 */
export function isActivePipelineLead(agent) {
  const id = String(agent?.id ?? agent?.session?.id ?? '')
  if (id === '') return false
  for (const binding of bindings.values()) {
    if (binding.sessionId === id) return true
  }
  return false
}

/**
 * 采集/编译 lead 遇到不可重试的模型错误时结束本轮。
 * TRANSPORT 和 TIMEOUT 仍交给 llm-retry，避免一次连接闪断就把规则脚手架留成 no_model。
 * @param {string} sessionId
 * @param {string} [code]
 * @returns {boolean}
 */
export function pipelineLeadStopsOnRequestError(sessionId, code) {
  if (!isPipelineLeadSession(String(sessionId ?? ''))) return false
  return code !== 'TRANSPORT' && code !== 'TIMEOUT'
}

/**
 * lead 正常返回后，只有深挖/印证真正完成才算成功。
 * @param {'collect'|'compile'} kind
 * @param {object} lead
 * @param {object} extras
 * @param {boolean} upgraded collect 时是否已有非 no_model 封印
 */
export function settleLeadOutcome(kind, lead, extras, upgraded) {
  if (lead?.status === 'done' && upgraded) return { ...lead, ...extras }
  const reason = lead?.status === 'done'
    ? (kind === 'compile' ? 'lead_finished_without_corroboration' : 'lead_finished_without_model_extract')
    : (lead?.reason || 'lead_done_partial')
  return buildDegradedResult(kind, { ...lead, ...extras }, reason)
}

/**
 * @param {object} ctx Cordis
 * @param {{
 *   kind: 'collect'|'compile',
 *   presetId: string,
 *   prompt: string,
 *   task: object,
 *   knowledgeBaseId?: string,
 * }} opts
 * @returns {Promise<object>}
 */
export async function runPipelineLead(ctx, opts) {
  const agents = ctx.get('agents')
  const agentPresets = ctx.get('agentPresets')
  const defaults = ctx.get('agentDefaultModel')
  if (!agents?.create || !agentPresets?.resolve || !agentPresets?.mount) {
    throw new Error('pipeline lead requires agents and agentPresets')
  }
  const selection = defaults?.currentSelection?.()
  if (!selection?.provider || !selection?.model) {
    throw new Error('pipeline lead requires agentDefaultModel selection')
  }

  const preset = await agentPresets.resolve(opts.presetId)
  const presetScope = typeof agentPresets.acquireScope === 'function'
    ? await agentPresets.acquireScope(preset.id)
    : null

  let settle
  let settled = false
  const finished = new Promise((resolve, reject) => {
    settle = { resolve, reject }
  })
  const sessionId = `wiki-${opts.kind}-${randomUUID()}`

  const binding = {
    task: opts.task,
    sessionId,
    appliedJudgements: 0,
    noteJudgement(count) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      binding.appliedJudgements += Number(count) || 0
    },
    finish(result) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task || settled || opts.task.status === 'cancelled') return
      settled = true
      settle.resolve({
        ...(result ?? { ok: true, status: 'done' }),
        appliedJudgements: binding.appliedJudgements,
      })
    },
    fail(err) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task || settled) return
      settled = true
      settle.reject(err instanceof Error ? err : new Error(String(err)))
    },
  }
  setPipelineBinding(binding)

  let handle
  try {
    handle = await agents.create({
      sessionId,
      signal: opts.task.controller.signal,
      meta: {
        agentPreset: preset.id,
        ...(opts.knowledgeBaseId ? { wikiKnowledgeBaseId: opts.knowledgeBaseId } : {}),
      },
      agentOptions: {
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
      },
      setup: async (agentCtx, agent) => {
        await agentPresets.mount(agentCtx, preset.id)
        restrictPipelineLeadTools(agentCtx, agent)
      },
    })
  } catch (err) {
    clearPipelineBinding(opts.task)
    if (presetScope && typeof presetScope[Symbol.asyncDispose] === 'function') {
      await presetScope[Symbol.asyncDispose]()
    } else if (presetScope && typeof presetScope.dispose === 'function') {
      await presetScope.dispose()
    }
    throw err
  }

  opts.task.sessionId = sessionId
  opts.task.phase = opts.kind
  opts.task.message = `lead ${preset.id}`

  const onAbort = () => {
    try {
      handle.agent.cancel?.('wiki-pipeline-cancelled')
    } catch {
      /* cancel best-effort */
    }
  }
  opts.task.controller.signal.addEventListener('abort', onAbort, { once: true })

  try {
    handle.agent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: opts.prompt }],
      source: { kind: 'user' },
    })
    const idle = typeof handle.agent.whenIdle === 'function'
      ? handle.agent.whenIdle()
      : Promise.resolve()
    const result = await Promise.race([
      finished,
      idle.then(() => {
        if (settled) return finished
        if (opts.task.status === 'cancelled') {
          const err = new Error('cancelled')
          err.code = 'cancelled'
          throw err
        }
        settled = true
        const err = new Error('pipeline lead idle without wiki_pipeline_finish')
        err.code = 'lead_idle_without_finish'
        throw err
      }),
    ])
    return { ...result, sessionId }
  } finally {
    opts.task.controller.signal.removeEventListener('abort', onAbort)
    clearPipelineBinding(opts.task)
    try {
      await handle.dispose?.()
    } catch {
      /* dispose best-effort */
    }
    if (presetScope && typeof presetScope[Symbol.asyncDispose] === 'function') {
      await presetScope[Symbol.asyncDispose]()
    } else if (presetScope && typeof presetScope.dispose === 'function') {
      await presetScope.dispose()
    }
  }
}

/**
 * L0 已由宿主完成；lead 只深挖。
 * @param {{knowledgeBaseId: string, datasourceId: number, materialIds?: string[]}} args
 */
export function buildCollectPrompt(args) {
  const ids = args.materialIds?.length ? args.materialIds.join(',') : '（wiki_list_pipeline_materials）'
  return [
    '你是知识库采集 lead。宿主已完成 L0 和规则脚手架。',
    '每条 materialId 都封印后才能 wiki_pipeline_finish。只有你能调用 wiki_pipeline_finish。',
    `knowledgeBaseId=${args.knowledgeBaseId}`,
    `datasourceId=${args.datasourceId}`,
    `materialIds=${ids}`,
    '',
    '对每个 materialId：wiki_evidence_brief，再 wiki_extract_commit，最后 wiki_extract_seal。',
    'completeness 不要包含 no_model。省略 completeness 会记成未深挖。',
    '修正脚手架节点时沿用 wiki_list_pipeline_materials 返回的 id。',
    '子任务可以提交抽取，不能调用 wiki_pipeline_finish、wiki_collect_l0 或 wiki_collect。',
    '不要改写 L0 断言，不要写 Wiki 页面正文。',
  ].join('\n')
}

/**
 * 技术投影已由宿主完成；lead 只印证。
 * @param {{knowledgeBaseId: string}} args
 */
export function buildCompilePrompt(args) {
  return [
    '你是知识库编译 lead。宿主已完成规则页和技术投影。',
    '至少写入一条 upsert_canonical、merge_identity、ground 或 judge_association 后，才能以 done 调用 wiki_pipeline_finish。只有你能调用它。',
    `knowledgeBaseId=${args.knowledgeBaseId}`,
    '',
    '用 wiki_list_pipeline_materials 看 extractBundle。缺封印时用 wiki_extract_* 补，不要重跑 L0。',
    '用 wiki_corroborate_apply 写入。带 evidenceAnchors 的 accepted 会保留。',
    '没有可印证对象时用 wiki_note_no_model，并以 done_partial 结束。',
    '子任务可以提交印证，不能调用 wiki_pipeline_finish、wiki_project_technical 或 wiki_compile。',
    '不要把 Markdown 页面 Decision 当主产物。',
  ].join('\n')
}

/**
 * 宿主确定性段已完成、lead 不可用或失败时的结果。
 * @param {'collect'|'compile'} kind
 * @param {object} payload
 * @param {string} [reason]
 */
export function buildDegradedResult(kind, payload, reason = 'no_pipeline_lead') {
  return {
    ok: true,
    status: 'done_partial',
    reason,
    degraded: true,
    leadFailed: reason !== 'no_pipeline_lead',
    kind,
    ...payload,
  }
}
