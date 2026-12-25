/**
 * @local/memory Harness 入口（方案 b：仅常驻记忆）。
 * - 系统提示词：profile / preference / interest 的常驻块（按 subject 取值，不随问题变化）。
 * - 工具：memory_add（显式写入，origin=explicit）、memory_list（只读列出）。
 * 用户消息里的「记住」在 agent/pre-step 写入 preference。
 * 同一轮用户文本作为 query，召回 fact / task。自动提取默认关闭，打开后先写入 pending。
 */
import { defaultPolicy } from '@local/contracts'
import { createMemoryStore } from './store.js'
import { buildRecall } from './recall.js'
import { extractExplicitMemory } from './explicit.js'
import { parseExtractedMemories } from './extract.js'
import { dispatchMemory } from './panel.js'
import { memoryDomainSpec } from './domain.js'

export const name = 'memory'
export const inject = ['tools', 'systemPrompt', 'storageDomain']

export async function apply(ctx, config = {}) {
  // dsh 启动的 profile 才有 profileContext。
  // 必须走 ctx.get：直接写 ctx.profileContext 在它未被 inject/未注册时会抛
  // "cannot get property ... without inject"，`?.` 挡不住抛错，fallback 就成了死代码。
  // ctx.get 对缺失的服务返回 undefined，兜底链才真的可达。
  const profileName = ctx.get('profileContext')?.name ?? config.profileName ?? 'default'
  const subjectId = `profile:${profileName}`
  const autoExtract = config.autoExtract ?? defaultPolicy().memory.autoExtract
  // 存储在这里同步就绪：apply 是 fiber 的启动路径，await 失败会让插件直接加载失败，
  // 而不是留下一个「工具都在、存储没了」的半活插件。
  const domain = await ctx.storageDomain.open(memoryDomainSpec)
  ctx.effect(() => () => domain.close(), 'memory.domainClose')
  const store = createMemoryStore({ items: domain.table('items'), tombstones: domain.table('tombstones') })

  /**
   * 每个会话「上一句问的是什么」。
   *
   * 只留这一份状态、且按会话分键：两个会话并发时，进程级单变量会把 A 的问题
   * 算成 B 的常驻块。会话销毁时由 agent/disposed 清掉，不会无限增长。
   */
  const queries = new Map()

  /**
   * 为一个会话算常驻块。
   *
   * 关键：召回必须在 `systemPrompt.assemble()` 时**现算**。
   * 真实顺序是 assemble 先于 `agent/pre-step`（agent.ts:295 vs :297），
   * 若把 query 记在 pre-step 里，本轮用户的问题永远赶不上本轮提示词 ——
   * 召回永远慢一轮。这里直接用装配上下文里的 session 现算，顺序天然正确。
   *
   * @param {{session?: {id?: string}, agent?: {id?: string}}} [assembly] 装配上下文
   * @returns {string} 常驻块文本
   */
  const residentFor = (assembly) => {
    const key = String(assembly?.session?.id ?? assembly?.agent?.id ?? '')
    if (/^wiki-(collect|compile)-/.test(key)) return ''
    const recall = buildRecall(store.list(subjectId), { query: queries.get(key) ?? '' })
    if (recall.ids.length > 0) {
      // 召回计数是纯统计副作用：写失败不该冒泡成 unhandled rejection
      // （宿主对 unhandledRejection 是 fail-loud，会直接退出进程）。
      Promise.resolve(store.markRecalled(recall.ids))
        .catch((err) => ctx.logger?.warn?.(`memory: markRecalled failed: ${String(err?.message ?? err)}`))
    }
    return recall.text
  }

  // 会话销毁时丢掉它记的那句话，避免长跑的桌面端按历史会话数单调增长。
  ctx.on('agent/disposed', (payload) => {
    queries.delete(String(payload?.agent?.id ?? payload?.session?.id ?? ''))
  })

  ctx.on('agent/pre-step', async (payload, next) => {
    const texts = (payload?.messages ?? []).map(textOf).filter(Boolean)
    const key = String(payload?.agent?.id ?? payload?.session?.id ?? '')
    if (/^wiki-(collect|compile)-/.test(key)) return next()
    const query = texts.at(-1) ?? ''
    // 只记下"这个会话刚问了什么"，供下一次 assemble 现算。
    // 本轮提示词已经在 assemble 阶段取过了，这里不再重算。
    queries.set(key, query)
    const decision = await next()
    try {
      for (const text of texts) {
        const content = extractExplicitMemory(text)
        if (!content) continue
        const exists = store.list(subjectId).some((item) => item.status === 'active' && item.content === content)
        if (exists) continue
        await store.add({ subjectId, kind: 'preference', content, origin: 'explicit' })
      }
      if (autoExtract && query && !extractExplicitMemory(query)) await extractPending(ctx, store, subjectId, query)
    } catch (err) {
      ctx.logger?.error?.(`memory: explicit remember failed: ${String(err?.message ?? err)}`)
    }
    return decision
  })

  ctx.systemPrompt.section({
    name: 'memory:resident',
    order: ctx.systemPrompt.getSectionOrder('DELIVERABLE_FILE_REFERENCES') + 1,
    // 现算而不是读快照：装配时刻就是本轮提示词成型的时刻，
    // 只有这里算才能让"这一轮问的问题"出现在"这一轮的提示词"里。
    text: (assembly) => residentFor(assembly),
  })

  const tool = (def) => ctx.tools.register({
    name: def.name,
    description: def.description,
    parameters: {
      type: 'object',
      properties: def.properties ?? {},
      ...(def.required?.length ? { required: def.required } : {}),
      additionalProperties: false,
    },
    ...(def.concurrencySafe ? { isConcurrencySafe: () => true } : {}),
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    execute: async (args) => {
      try {
        return JSON.stringify(await def.run(store, args ?? {}), null, 2)
      } catch (err) {
        return JSON.stringify({ error: String(err?.message ?? err) })
      }
    },
  })

  tool({
    name: 'memory_add',
    description: '记录一条关于当前用户的长期记忆（用户明确要求「记住」时使用）。内容为单行，不超过 300 字。',
    properties: {
      kind: { type: 'string', description: 'profile、preference 或 interest（常驻记忆）' },
      content: { type: 'string', description: '一句话，单行' },
      topic: { type: 'string', description: '主题名，同主题的新说法替代旧说法（可选）' },
    },
    required: ['kind', 'content'],
    run: async (st, args) => {
      const r = await st.add({ subjectId, kind: args.kind, content: args.content, origin: 'explicit', topic: args.topic ?? null })
      return r
    },
  })

  tool({
    name: 'memory_list',
    concurrencySafe: true,
    description: '列出当前用户已生效的长期记忆（只读）。',
    run: (st) => st.list(subjectId).filter((m) => m.status === 'active').map((m) => ({ id: m.id, kind: m.kind, content: m.content, topic: m.topic })),
  })

  // 命令服务是可选依赖：用 ctx.inject 而非 ctx.get 一次性读。
  // 若 commands 在 apply 之后才提供（加载顺序随重启/组合变化），
  // ctx.get 会永远返回 undefined，命令就静默不注册。
  ctx.inject(['commands'], (scope) => {
    scope.effect(() => scope.commands.register({
      name: 'memory',
      description: '记忆面板操作。参数是 JSON：{op, id?, kind?, content?, topic?}',
      recordInput: false,
      recordResult: false,
      recordLifecycle: false,
      listed: false,
      handler: async (invocation) => {
        try {
          const body = JSON.parse(String(invocation.rawInput ?? '').trim() || '{}')
          const result = await dispatchMemory(store, subjectId, body)
              return { kind: 'success', text: JSON.stringify(result) }
        } catch (err) {
          return { kind: 'error', text: String(err?.message ?? err) }
        }
      },
    }), 'memory.command')
  })
}

async function extractPending(ctx, store, subjectId, text) {
  const llm = ctx.get('llm')
  const defaults = ctx.get('agentDefaultModel')
  if (!llm?.stream || !defaults?.currentSelection) return
  const selection = defaults.currentSelection()
  let raw = ''
  for await (const chunk of llm.stream({
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
    system: '从用户这句话里提取值得长期记住的事实或事项。只输出 JSON 数组，元素为 {"kind":"fact|task|preference|interest|profile","content":"一句话"}。没有则输出 []。',
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
  })) {
    if (chunk.type === 'text-delta' && chunk.text) raw += chunk.text
  }
  for (const item of parseExtractedMemories(raw)) {
    await store.add({ subjectId, kind: item.kind, content: item.content, origin: 'extracted' })
  }
}

function textOf(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n')
}
