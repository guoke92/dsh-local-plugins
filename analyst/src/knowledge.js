import { check, defaultPolicy, mergePolicy } from '@local/contracts'
export const name = 'analyst'
export const inject = ['tools', 'localWiki', 'systemPrompt']
export function apply(ctx) {
  let policy = defaultPolicy()
  const answers = new Map()
  const api = {
    policy: () => policy,
    setOverride(override) {
      const result = mergePolicy(override, defaultPolicy())
      if (!result.ok) throw Error(result.errors.join(', '))
      policy = result.policy
    },
    async execute(session, args) {
      const required = ['kb', 'owner', 'version', 'claim']
      check(
        args &&
          Object.keys(args).every((k) => [...required, 'fields', 'limit', 'count'].includes(k)) &&
          required.every((k) => typeof args[k] === 'string' && args[k].trim()),
        '必须指定当前库、来源、版本、事实，仅支持整表投影',
      )
      check(
        Array.isArray(args.fields) &&
          args.fields.length > 0 &&
          new Set(args.fields).size === args.fields.length &&
          args.fields.every((f) => typeof f === 'string' && /^\w+$/.test(f)),
        '请明确指定不重复的已批准字段',
      )
      check(
        (args.limit === undefined || (Number.isSafeInteger(args.limit) && args.limit > 0)) &&
          (args.count === undefined || typeof args.count === 'boolean'),
        '无效的条数或计数选项',
      )
      const r = await ctx.localWiki.execute(
        session,
        { ...args, fields: [...args.fields] },
        policy.query.safety,
      )
      answers.set(
        session,
        answers.has(session)
          ? null
          : {
              kb: args.kb,
              version: args.version,
              owner: args.owner,
              claim: args.claim,
              receipt: r.receipt,
              at: Date.now(),
            },
      )
      return r
    },
  }
  ctx.effect(() => ctx.provide('localAnalyst', api), 'analyst.provide')
  ctx.effect(
    () =>
      ctx.tools.restrict({
        deny: ['datasource_list', 'datasource_add', 'knowledge_explore', 'knowledge_submit'],
      }),
    'analyst.read',
  )
  const str = { type: 'string' }
  ctx.tools.register({
    name: 'analyst_execute_readonly',
    description:
      '执行 wiki_resolve 确认的 MySQL 单源投影。指定该结果的 kb、owner、version 和事实 id 作为 claim，fields 只能取已允许字段。',
    parameters: {
      type: 'object',
      properties: {
        kb: str,
        owner: str,
        version: str,
        claim: str,
        fields: { type: 'array', items: str },
        limit: { type: 'integer' },
        count: { type: 'boolean' },
      },
      required: ['kb', 'owner', 'version', 'claim', 'fields'],
      additionalProperties: false,
    },
    output: { schema: str, render: (_a, v) => [{ type: 'text', text: v }] },
    execute: async (args, exec) => {
      try {
        return JSON.stringify(await api.execute(exec.agent.id, args))
      } catch (e) {
        return JSON.stringify({ error: e.message })
      }
    },
  })
  ctx.on('agent/disposed', (p) => answers.delete(p.agent?.id ?? p.session?.id))
  ctx.on('agent/pre-step', async (p, next) => {
    const session = p.agent?.id ?? p.session?.id
    const msg = p.messages?.at(-1)
    const text = Array.isArray(msg?.content) ? msg.content.map((x) => x.text ?? '').join('') : msg?.content
    const answer = answers.get(session)
    const decision = await next()
    if (msg?.role === 'user' && msg.source?.kind === 'user' && msg.id && decision?.kind !== 'reject') {
      answers.delete(session)
      if (answer && Date.now() - answer.at < 600000 && /^(确认口径|纠正标签|字典纠正)/.test(text))
        await ctx.localWiki.feedback(session, answer, text, msg.id).catch(() => {})
      else if (!/^(确认口径|纠正标签|字典纠正)/.test(text) && text?.trim())
        await ctx.localWiki.noteQuestion(session, text, msg.id).catch(() => {})
    }
    return decision
  })
}
