/**
 * 面板采集/编译：启动对等 lead agent Session。
 * 采集进度经 collect_report 回写，编译进度经 wiki_pipeline_report 回写。
 * 采集 lead 在 L0 之后深挖。编译 lead 自己完成语义整理并写页。两套工具由预设里的 restrict 分开。
 */
import { randomUUID } from 'node:crypto'
import { packToolNames } from './tool-packs.js'

export const PRESET_COLLECT = 'wiki-collect'
export const PRESET_COMPILE = 'wiki-compile'

/**
 * 采集 lead 的预设上限，全部以 collect_ 开头。
 * 预设不挂委派工具。整库剖析不在工具列表里。
 * 单次采集再按本批来源收成子集。
 */
export const COLLECT_LEAD_TOOL_ALLOW = Object.freeze(packToolNames('collect'))

/**
 * 编译 lead 的预设上限，全部以 wiki_ 开头。
 * 不包含采集工具，也不包含显式的规则投影（wiki_project_technical / wiki_compile）。
 * 单次编译再按本批来源收成子集。写页用 wiki_apply_decision。
 */
export const COMPILE_LEAD_TOOL_ALLOW = Object.freeze(packToolNames('compile'))

/**
 * 正在跑 lead 的任务，按任务 id 索引。
 * 单变量会在两个采集/编译并发时互相覆盖：先结束的那个把后一个的绑定也清掉，
 * 于是后一个的 collect_* / wiki_pipeline_* 工具会认为「没有活动任务」。
 * @type {Map<string, {task: object, finish: Function, fail: Function}>}
 */
const bindings = new Map()

/** 每个任务绑定的稳定键；没有 id 的任务退化为单一键，保持旧行为。 */
function keyOf(task) {
  return String(task?.id ?? 'default')
}

/**
 * 最近注册的绑定。测试用来收尾；工具调用不走这里。
 * @returns {{task: object, finish: Function, fail: Function}|null}
 */
export function currentPipelineBinding() {
  let latest = null
  for (const binding of bindings.values()) latest = binding
  return latest
}

/**
 * 按正在调用工具的 lead 找到它自己的任务。
 * 对不上会话就返回空，不退回还挂着的那一个。
 * @param {object} [agent]
 * @returns {{task: object, finish: Function, fail: Function}|null}
 */
export function pipelineBindingFor(agent) {
  const id = String(agent?.id ?? agent?.session?.id ?? '')
  if (!id) return null
  for (const binding of bindings.values()) {
    if (binding.sessionId === id) return binding
  }
  return null
}

/**
 * 注册一个任务的绑定。空值不清空其他任务。
 * @param {{task: object, sessionId: string, finish: Function, fail: Function}|null} binding
 */
export function setPipelineBinding(binding) {
  if (!binding?.task) return
  bindings.set(keyOf(binding.task), binding)
}

/** 清除一个任务的绑定（任务结束时调用，只影响它自己）。 */
export function clearPipelineBinding(task) {
  bindings.delete(keyOf(task))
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

/** 工具参数 JSON 不合法时，同一轮最多再采样这么多次。 */
const TOOL_ARGUMENT_RETRY_LIMIT = 2

/** @type {Map<string, number>} */
const toolArgumentRetries = new Map()

/**
 * 这条模型错误对流水线 lead 意味着什么。
 * 传输和超时交给宿主重试。工具参数不是合法 JSON 时同一轮再采样。
 * 其余错误结束本轮，避免把认证失败重试成死循环。不是 lead 会话的不插手。
 * @param {string} sessionId
 * @param {string} [code]
 * @returns {'defer'|'retry'|'stop'}
 */
function leadErrorDisposition(sessionId, code) {
  if (!isPipelineLeadSession(String(sessionId ?? ''))) return 'defer'
  if (code === 'TRANSPORT' || code === 'TIMEOUT') return 'defer'
  if (code === 'MALFORMED_RESPONSE' || code === 'INVALID_TOOL_ARGUMENTS') return 'retry'
  return 'stop'
}

/**
 * 采集/编译 lead 遇到不可重试的模型错误时结束本轮。
 * 传输、超时，以及工具参数 JSON 错误都不在这里结束：前者交给宿主，后者由 pipelineLeadRequestAction 限次重试。
 * @param {string} sessionId
 * @param {string} [code]
 * @returns {boolean}
 */
export function pipelineLeadStopsOnRequestError(sessionId, code) {
  return leadErrorDisposition(sessionId, code) === 'stop'
}

/**
 * 本步工具参数不是合法 JSON 时，允许再采样。同一会话的同一步超过两次就结束。
 * @param {string} sessionId
 * @param {string} [code]
 * @param {string} [slot] 回合与步骤，用来把重试次数关在这一步里
 * @returns {'defer'|'retry'|'stop'}
 */
export function pipelineLeadRequestAction(sessionId, code, slot = '') {
  const disposition = leadErrorDisposition(sessionId, code)
  if (disposition !== 'retry') return disposition
  const key = `${sessionId}\0${slot}`
  const used = toolArgumentRetries.get(key) ?? 0
  if (used >= TOOL_ARGUMENT_RETRY_LIMIT) return 'stop'
  toolArgumentRetries.set(key, used + 1)
  return 'retry'
}

/**
 * lead 正常返回后，只有深挖/印证真正完成才算成功。
 * @param {'collect'|'compile'} kind
 * @param {object} lead
 * @param {object} extras
 * @param {boolean} upgraded 本轮判据是否成立
 */
export function settleLeadOutcome(kind, lead, extras, upgraded) {
  if (lead?.status === 'done' && upgraded) return { ...lead, ...extras }
  const reason = lead?.status === 'done'
    ? (kind === 'compile' ? 'lead_finished_without_corroboration' : 'lead_finished_without_model_extract')
    : (lead?.reason || 'lead_done_partial')
  return buildDegradedResult(kind, { ...lead, ...extras }, reason)
}

/**
 * 预设已经放开全部来源的工具。这里把当前子会话收成这一批来源的工具。
 * 名字还没出现在继承层时，等 tools/change 再收。收紧失败不打断 lead，任务消息里仍写明本批工具。
 * @param {object} agent
 * @param {string[]|undefined} allow
 */
/**
 * 回合已经写入会话的模型错误。激活结果要等子代理被拆掉才结算，
 * 模型流失败时它还悬着，不能靠它判断这一轮为什么停。
 * @param {object|undefined} agent
 * @returns {Error|null}
 */
function errorFromTurnEnd(agent) {
  const read = agent?.session?.snapshotEvents
  if (typeof read !== 'function') return null
  let events
  try {
    events = read.call(agent.session)
  } catch {
    return null
  }
  if (!Array.isArray(events)) return null
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event?.type !== 'turn/end') continue
    const reason = event.data?.reason
    if (!reason || reason.kind !== 'error') return null
    const failure = reason.error ?? {}
    const message = typeof failure.message === 'string' && failure.message
      ? failure.message
      : 'model request failed'
    const err = new Error(message)
    if (typeof failure.code === 'string' && failure.code) err.code = failure.code
    return err
  }
  return null
}

/**
 * 子会话已经停、收尾工具还没被调用时，留下模型流错误。
 * 会话里的回合结论优先。没有回合记录时再看激活结果；结果还悬着就不等，仍按未收尾处理。
 * @param {{result?: Promise<unknown>}|undefined} activation
 * @param {object|undefined} agent
 * @returns {Promise<Error|null>}
 */
async function leadModelFailure(activation, agent) {
  const fromLog = errorFromTurnEnd(agent)
  if (fromLog) return fromLog
  const result = activation?.result
  if (!result || typeof result.then !== 'function') return null
  const peeked = await Promise.race([
    result.then(() => null, (err) => err),
    new Promise((resolve) => setTimeout(resolve, 0, null)),
  ])
  if (!peeked) return null
  return peeked instanceof Error ? peeked : new Error(String(peeked))
}

const leadRestrict = Symbol.for('wiki.leadToolRestrict')

export function tightenLeadTools(agent, allow) {
  const names = Array.isArray(allow) ? [...allow] : []
  const tools = agent?.ctx?.tools
  if (names.length === 0 || typeof tools?.restrict !== 'function') return
  let dispose = null
  const install = () => {
    if (dispose) return true
    try {
      dispose = tools.restrict({ allow: names })
      if (agent && typeof dispose === 'function') agent[leadRestrict] = dispose
      return true
    } catch (err) {
      const message = String(err?.message ?? err)
      if (message.includes('unknown inherited tool')) return false
      return true
    }
  }
  if (install()) return
  if (typeof agent.ctx?.on !== 'function') return
  let stop = () => {}
  stop = agent.ctx.on('tools/change', () => {
    if (!install()) return
    if (typeof stop === 'function') stop()
  }, { global: true }) ?? (() => {})
}

/**
 * 解除这次采集已经收窄的一层，再按新的允许列表收紧。
 * 宿主的 restrict 层层取交集，不先解除就加不回源码或文档工具。
 * 新列表失败时恢复原来的允许列表。
 * @param {object|null|undefined} agent
 * @param {string[]} allow
 * @param {string[]} [fallback]
 * @returns {{ok: true}|{ok: false, reason: string}}
 */
export function retightenLeadTools(agent, allow, fallback = []) {
  const names = Array.isArray(allow) ? [...allow] : []
  const tools = agent?.ctx?.tools
  const previous = agent?.[leadRestrict]
  if (typeof previous === 'function') {
    try { previous() } catch { /* already lifted */ }
    agent[leadRestrict] = undefined
  }
  if (names.length === 0 || typeof tools?.restrict !== 'function') return { ok: true }
  try {
    const dispose = tools.restrict({ allow: names })
    if (agent && typeof dispose === 'function') agent[leadRestrict] = dispose
    return { ok: true }
  } catch (err) {
    const restore = Array.isArray(fallback) ? [...fallback] : []
    if (restore.length > 0 && typeof tools.restrict === 'function') {
      try {
        const dispose = tools.restrict({ allow: restore })
        if (agent && typeof dispose === 'function') agent[leadRestrict] = dispose
      } catch { /* parent ceiling remains */ }
    }
    return { ok: false, reason: String(err?.message ?? err) }
  }
}

/**
 * @param {object} ctx Cordis
 * @param {{
 *   kind: 'collect'|'compile',
 *   presetId: string,
 *   prompt: string,
 *   task: object,
 *   knowledgeBaseId?: string,
 *   tools?: string[],
 * }} opts
 * @returns {Promise<object>}
 */
export async function runPipelineLead(ctx, opts) {
  const agents = ctx.get('agents')
  const subagents = ctx.get('subagents')
  const agentPresets = ctx.get('agentPresets')
  const defaults = ctx.get('agentDefaultModel')
  if (!subagents?.startActivation || !agentPresets?.resolve) {
    throw new Error('pipeline lead requires the subagents service and agentPresets')
  }
  const selection = defaults?.currentSelection?.()
  if (!selection?.provider || !selection?.model) {
    throw new Error('pipeline lead requires agentDefaultModel selection')
  }

  const preset = await agentPresets.resolve(opts.presetId)
  // 不再手动 acquireScope：startActivation({ agentPreset }) 会在子上下文里
  // 调用 presets.mount，作用域随子会话的生命周期管理。

  let settle
  let settled = false
  const finished = new Promise((resolve, reject) => {
    settle = { resolve, reject }
  })
  const sessionId = `wiki-${opts.kind}-${randomUUID()}`
  // 发起采集的会话：agent 身份由调用方经 task.parentSessionId 带进来。
  // 它是 lead 会话的父会话，缺了它子代理历史无法重新打开。
  const parentSessionId = typeof opts.parentSessionId === 'string' && opts.parentSessionId
    ? opts.parentSessionId
    : (typeof opts.task?.parentSessionId === 'string' && opts.task.parentSessionId
      ? opts.task.parentSessionId
      : undefined)
  // 父会话的工作目录。采集由面板发起时可能拿不到（宿主侧没有会话元数据），
  // 那时退回进程自己的 cwd —— 总比落进 _no-cwd 强。
  const cwd = (typeof opts.task?.parentCwd === 'string' && opts.task.parentCwd)
    || (typeof process !== 'undefined' && process.cwd ? process.cwd() : undefined)

  const binding = {
    task: opts.task,
    sessionId,
    appliedJudgements: 0,
    addressed: new Set(),
    gaps: new Set(),
    notedGap: false,
    decisions: [],
    writtenSlugs: new Set(),
    keptSlugs: new Set(),
    passedIdentity: false,
    noteJudgement(count) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      binding.appliedJudgements += Number(count) || 0
    },
    noteAddressed(ids) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      for (const id of ids ?? []) if (typeof id === 'string' && id) binding.addressed.add(id)
    },
    noteGap(ids) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      binding.notedGap = true
      for (const id of ids ?? []) if (typeof id === 'string' && id) binding.gaps.add(id)
    },
    noteDecisions(rows) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      for (const row of rows ?? []) binding.decisions.push(row)
    },
    notePage(slug, detail = {}) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      if (typeof slug !== 'string' || !slug) return
      binding.writtenSlugs.add(slug)
      const ledger = binding.task.ledger ?? (binding.task.ledger = { written: [], kept: [] })
      ledger.written.push({
        slug,
        action: detail.action === 'draft' ? 'draft' : 'published',
        title: typeof detail.title === 'string' && detail.title ? detail.title : slug,
        evidenceRefs: Array.isArray(detail.evidenceRefs) ? detail.evidenceRefs.filter((id) => typeof id === 'string') : [],
      })
    },
    notePass() {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      binding.passedIdentity = true
    },
    noteKeep(slug, note) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task) return
      if (typeof slug !== 'string' || !slug) return
      binding.keptSlugs.add(slug)
      const ledger = binding.task.ledger ?? (binding.task.ledger = { written: [], kept: [] })
      ledger.kept.push({ slug, note: typeof note === 'string' ? note : '' })
    },
    finish(result) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task || settled || opts.task.status === 'cancelled') return
      settled = true
      settle.resolve({
        ...(result ?? { ok: true, status: 'done' }),
        appliedJudgements: binding.appliedJudgements,
        addressed: [...binding.addressed],
        gaps: [...binding.gaps],
        notedGap: binding.notedGap,
        decisions: binding.decisions,
        writtenSlugs: [...binding.writtenSlugs],
      })
    },
    fail(err) {
      if (bindings.get(keyOf(opts.task))?.task !== opts.task || settled) return
      settled = true
      settle.reject(err instanceof Error ? err : new Error(String(err)))
    },
  }
  setPipelineBinding(binding)

  // 必须走 subagents.startActivation 而不是 agents.create：
  // 后者只写 header 的 origin 字段，不会 append `subagent/descriptor` 事件，
  // 于是 subagentIdentity 投影为 null，读历史直接被判 "descriptor is corrupt"。
  // descriptor 由 subagent manager 内部生成（manager.ts 的 snapshotSubagentDescriptor），
  // 这条路径同时也把子代理登记进父会话的 catalog。
  const parent = parentSessionId ? agents?.get?.(parentSessionId) : undefined
  if (!parent) throw new Error('pipeline lead requires the spawning agent (parent session not live)')

  let handle
  let activation
  try {
    activation = await subagents.startActivation({
      // provider 名不是 'local'：DSH 有三个 in-process/external 实现，
      // 只有 `spawn`（@deepseek-ai/dsh-subagent-spawn-in-process）同时满足
      // agentPreset 支持 且 inheritsParentContext=false —— 这是能独立选 preset 的前提。
      // 写成 'local' 会命中错误的 provider 或直接报 not found。
      provider: 'spawn',
      // 名字决定 catalog 里的展示名；重复会被 manager 拒绝，所以带上短随机后缀。
      name: `wiki-${opts.kind}-${randomUUID().slice(0, 8)}`,
      label: typeof opts.label === 'string' && opts.label.trim() ? opts.label.trim() : `wiki ${opts.kind}`,
      // 预留子会话 id，这样面板能提前用 wiki-collect-/wiki-compile- 前缀识别它。
      childId: sessionId,
      parent,
      prompt: [{ type: 'text', text: opts.prompt }],
      signal: opts.task.controller.signal,
      // caller：结果只回给调用方，不往父会话的对话流里塞消息。
      delivery: 'caller',
      agentPreset: preset.id,
      // cwd 沿用父 agent 的有效目录（manager 会以 parent 的目录为默认）。
      ...(cwd ? { cwd } : {}),
      agentOptions: {
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
      },
    })
    // SubagentActivation 只暴露 childId/result/dispose，没有 agent 句柄；
    // 用 childId 从注册表反查（manager 在 start 返回前就把 agent 登记好了）。
    const childAgent = agents?.get?.(activation.childId)
    if (!childAgent) throw new Error('pipeline lead started but its agent is not registered')
    // 按既有的 handle 形状取用，后续 followup/whenIdle/cancel 代码不用改。
    handle = {
      sessionId: activation.childId,
      agent: childAgent,
      dispose: async () => { await activation.dispose() },
    }
  } catch (err) {
    clearPipelineBinding(opts.task)
    throw err
  }

    opts.task.sessionId = sessionId
    tightenLeadTools(handle.agent, opts.tools)

  const onAbort = () => {
    try {
      handle.agent.cancel?.('wiki-pipeline-cancelled')
    } catch {
      /* cancel best-effort */
    }
  }
  opts.task.controller.signal.addEventListener('abort', onAbort, { once: true })

  try {
    // 首条 prompt 已由 startActivation({ prompt }) 投递，这里不再 followup —— 
    // 否则子代理会收到两条相同的任务消息，重复深挖同一批原料。
    const idle = typeof handle.agent.whenIdle === 'function'
      ? handle.agent.whenIdle()
      : Promise.resolve()
    // 模型流在收尾前断开时，whenIdle 也会兑现。优先留下流本身的错误，
    // 避免一律记成 idle without finish。
    const stop = new Promise((resolve, reject) => {
      idle.then(async () => {
        if (settled) return
        const modelError = await leadModelFailure(activation, handle.agent)
        if (settled) return
        if (opts.task.status === 'cancelled') {
          const err = new Error('cancelled')
          err.code = 'cancelled'
          reject(err)
          return
        }
        if (!modelError && !opts.task.continued && typeof handle.agent.followup === 'function') {
          opts.task.continued = true
          try {
            handle.agent.followup({
              id: randomUUID(),
              role: 'user',
              content: [{ type: 'text', text: continuePrompt(opts.kind, opts.task) }],
              source: { kind: 'user' },
            })
            if (typeof handle.agent.whenIdle === 'function') await handle.agent.whenIdle()
          } catch {
            /* 续跑失败时仍按停手结算 */
          }
          if (settled) return
        }
        const laterError = modelError ?? await leadModelFailure(activation, handle.agent)
        if (settled) return
        settled = true
        if (laterError) {
          if (!laterError.code) laterError.code = 'lead_model_error'
          reject(laterError)
          return
        }
        // 停下来不是另一种失败。调用方用和收工工具同一套结算关闭记录。
        resolve({ ended: 'idle' })
      }).catch(reject)
    })
    const result = await Promise.race([
      finished,
      stop,
    ])
    // finish 先兑现了任务，但收尾工具还要把结果写回子会话，模型也可能再补一句收尾。
    // 这时就拆子代理的话，dispose 会用 parent 原因取消仍在跑的回合，
    // 对话里最后一步就变成 tool call aborted。等它自然停下来再拆：idle 之后 cancel 不会改写回合结论。
    if (typeof handle.agent.whenIdle === 'function') await handle.agent.whenIdle()
    return { ...result, sessionId }
  } finally {
    opts.task.controller.signal.removeEventListener('abort', onAbort)
    clearPipelineBinding(opts.task)
    try {
      await handle.dispose?.()
    } catch {
      /* dispose best-effort */
    }

  }
}

/**
 * lead 停手且还没调用 finish 时，提醒一次任务仍在。
 * @param {'collect'|'compile'} kind
 * @returns {string}
 */
function continuePrompt(kind, task) {
  const open = (task?.lastFindings ?? []).filter((item) => item.closed !== true)
  const summary = open.slice(0, 8).map((item) => `${item.code}：${item.detail}`).join('；')
  const next = [...new Set(open.flatMap((item) => item.next ?? []))].slice(0, 6)
  const nextText = next.length ? `可走的下一步：${next.join('、')}。` : ''
  if (kind === 'collect') {
    return summary
      ? `这次采集还没有调用 collect_finish。任务仍在。未关闭的问题：${summary}。${nextText}先 collect_inspect，按问题补观察或改抽取，再 collect_pass_check，然后 collect_finish。`
      : '这次采集还没有调用 collect_finish。任务仍在。你可以继续读目录、结构和原料，判断下一步。收工前先 collect_inspect，没有问题就 collect_pass_check，再调用 collect_finish。'
  }
  return summary
    ? `这次编译还没有调用 wiki_pipeline_finish。任务仍在。未关闭的问题：${summary}。先 wiki_inspect，按问题补采、改页或记缺口，再 wiki_pass_check，然后 wiki_pipeline_finish。`
    : '这次编译还没有调用 wiki_pipeline_finish。任务仍在。你可以继续读原料和页面，判断下一步。收工前先 wiki_inspect，没有问题就 wiki_pass_check，再调用 wiki_pipeline_finish。'
}

/**
 * 宿主确定性段已完成、lead 不可用或失败时的结果。
 * @param {'collect'|'compile'} kind
 * @param {object} payload
 * @param {string} [reason]
 */
export function buildDegradedResult(kind, payload, reason = 'no_pipeline_lead') {
  const extra = payload && typeof payload === 'object' ? { ...payload } : {}
  delete extra.status
  delete extra.ok
  delete extra.reason
  delete extra.degraded
  return {
    ...extra,
    ok: true,
    status: 'done_partial',
    reason,
    degraded: true,
    leadFailed: reason !== 'no_pipeline_lead',
    kind,
  }
}
