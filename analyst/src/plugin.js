/**
 * @local/analyst：问数插件。挂在「数据分析」预设里。
 * 读 wiki 原料做字面值校验，经 localDatasource.runReadonly 执行，安全项来自策略而不是写死的空列表。
 * 确认过的口径通过 localWiki.captureAll 回到原料。不拥有页面，也不保存数据源。
 */
import { defaultPolicy, mergePolicy } from '@local/contracts'
import { buildValueIndex, checkLiterals } from './index.js'
import { buildQueryPrompt } from './policy.js'
import { toRawMaterial } from './deposit.js'

export const name = 'analyst'
export const inject = ['tools', 'systemPrompt', 'localDatasource', 'localWiki']

export function apply(ctx) {
  let policy = defaultPolicy()
  let lastRun = null
  let sourceBrief = '当前知识库还在读取。'
  const safetyOf = () => policy.query.safety

  if (typeof ctx.tools.restrict === 'function') {
    ctx.effect(() => ctx.tools.restrict({ deny: ['datasource_list', 'datasource_add'] }), 'analyst.datasourceTools')
  }

  async function refreshSources() {
    try {
      const bound = await ctx.localWiki.boundSources()
      const lines = bound.sources.map((source) => {
        const tables = source.tables?.length ? source.tables.join('、') : '连接库中的表'
        const name = source.name || '未命名'
        return `- ${source.id} ${name}（${source.type || '未知类型'}）：${tables}`
      })
      sourceBrief = [
        `当前知识库：${bound.name}（${bound.id}）`,
        lines.length ? `可查询的数据源和已选表：\n${lines.join('\n')}` : '还没有绑定数据源。',
        '只查询这些数据源。表必须落在已选范围内。范围写成「连接库中的表」时，查询停在该数据源的连接库。',
      ].join('\n')
    } catch (err) {
      sourceBrief = `当前没有可用的知识库：${String(err?.message ?? err)}`
    }
  }

  ctx.systemPrompt.section({
    name: 'analyst:policy',
    order: ctx.systemPrompt.getSectionOrder('DELIVERABLE_FILE_REFERENCES') + 2,
    text: () => buildQueryPrompt(policy, {}),
  })
  ctx.systemPrompt.context({
    name: 'analyst:knowledge-base',
    order: 130,
    required: true,
    interpolate: false,
    text: () => sourceBrief,
  })

  const api = {
    policy: () => policy,
    /** 只接受能通过 mergePolicy 的差异覆盖。只读不能被关掉。 */
    setOverride(override) {
      const merged = mergePolicy(override, defaultPolicy())
      if (!merged.ok) throw new Error(merged.errors.join('; '))
      policy = merged.policy
      return policy
    },
    /**
     * 先确认数据源属于当前知识库，再用该库原料做字面值校验。rewrite 时不执行。
     * SQL 的表范围交给 runReadonly 的 allowedTables，与只读守卫是同一处检查。
     * @param {{datasourceId: number, sql: string, referencedFields: string[], maxRows?: number}} args
     */
    async execute(args) {
      if (!Array.isArray(args.referencedFields)) throw new Error('referencedFields is required before execution')
      const bound = await ctx.localWiki.boundSources()
      const source = bound.sources.find((item) => item.id === Number(args.datasourceId))
      if (!source) throw new Error('datasource is not bound to this knowledge base')
      const materials = (await ctx.localWiki.listMaterials(bound.id))
        .filter((item) => item.datasourceId == null || Number(item.datasourceId) === source.id)
      const profiles = materials.flatMap(profilesFromMaterial)
      const literals = checkLiterals({
        sql: args.sql,
        referencedFields: args.referencedFields,
        index: buildValueIndex(profiles),
      })
      const rewrite = literals.filter((item) => item.status === 'rewrite')
      if (rewrite.length > 0) {
        return { ok: false, executed: false, literals, reason: 'literal matches an unreferenced field' }
      }
      const safety = safetyOf()
      const result = await ctx.localDatasource.runReadonly(args.datasourceId, args.sql, {
        maxRows: args.maxRows ?? safety.maxRows,
        forbiddenTables: safety.forbiddenTables,
        forbiddenColumns: safety.forbiddenColumns,
        allowedTables: source.tables,
      })
      lastRun = {
        datasourceId: args.datasourceId,
        sql: args.sql,
        rowCount: Array.isArray(result?.rows) ? result.rows.length : 0,
      }
      return { ok: true, executed: true, literals, ...result }
    },
    /** 把用户确认的口径、SQL 或字典标签追加为 wiki 原料。不暴露给模型。 */
    async deposit(event, meta = {}) {
      const built = toRawMaterial(event, meta)
      if (!built.ok) return built
      const wiki = ctx.localWiki
      const base = wiki.resolveBase ? await wiki.resolveBase(meta.knowledgeBaseId) : null
      const input = base?.id ? { ...built.material, knowledgeBaseId: base.id } : built.material
      const stored = await wiki.captureAll([input])
      if (wiki.compile && base?.id) {
        try {
          await wiki.compile(base.id)
        } catch (err) {
          ctx.logger?.error?.(`analyst: compile after deposit failed: ${String(err?.message ?? err)}`)
        }
      }
      return { ok: true, id: stored.ids[0], created: stored.captured === 1 }
    },
  }
  // 预设行 cordis.patch.yml 把 localAnalyst 标成 isolate，避免服务漏进宿主根域。
  ctx.effect(() => ctx.provide('localAnalyst', api), 'analyst.provide')

  if (typeof ctx.on === 'function') {
    ctx.on('agent/pre-step', async (payload, next) => {
      await refreshSources()
      const decision = await next()
      try {
        for (const message of payload?.messages ?? []) {
          const text = textOf(message).trim()
          const labelFix = /^(?:纠正标签|字典纠正)[:：\s]*([A-Za-z_][\w]*)\.([A-Za-z_][\w]*)\s*=\s*(\S+)\s*(?:→|->|=>)\s*(.+)$/u.exec(text)
          if (labelFix) {
            await api.deposit({
              kind: 'label_corrected',
              field: `${labelFix[1]}.${labelFix[2]}`,
              value: labelFix[3],
              label: labelFix[4].trim(),
            })
            continue
          }
          const confirmed = /^(?:确认口径|确认这个口径)[:：\s]*(.*)$/u.exec(text)
          if (!confirmed) continue
          if (confirmed[1]) {
            await api.deposit({ kind: 'caliber_confirmed', userConfirmed: true, text: confirmed[1] })
          } else if (lastRun) {
            await api.deposit({
              kind: 'sql_confirmed', executed: true, sql: lastRun.sql, rowCount: lastRun.rowCount,
            }, { datasourceId: lastRun.datasourceId })
          }
        }
      } catch (err) {
        ctx.logger?.error?.(`analyst: deposit failed: ${String(err?.message ?? err)}`)
      }
      return decision
    })
  }

  ctx.tools.register({
    name: 'analyst_execute_readonly',
    description: '对当前知识库已绑定的数据源执行一条只读 SELECT。表必须落在该知识库为这个数据源选择的范围内。必须给出 referencedFields（table.column）。字面值若只落在未引用字段上则拒绝执行。禁用表和列来自问数策略。',
    parameters: {
      type: 'object',
      properties: {
        datasourceId: { type: 'number', description: '当前知识库已绑定的数据源 id' },
        sql: { type: 'string', description: '单条 SELECT 或 WITH ... SELECT' },
        referencedFields: { type: 'array', items: { type: 'string' }, description: 'SQL 引用的字段，形如 table.column' },
        maxRows: { type: 'number', description: '最大返回行数，默认取策略值，上限 1000' },
      },
      required: ['datasourceId', 'sql', 'referencedFields'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    execute: async (args) => {
      try {
        return JSON.stringify(await api.execute(args ?? {}), null, 2)
      } catch (err) {
        return JSON.stringify({ error: String(err?.message ?? err) })
      }
    },
  })

  // 不要 return api：Cordis 只接受 void。
  // 现在因为 `export function` 被当成构造函数 new 掉，返回值侥幸无害；
  // 一旦按统一风格改成 `export async function apply`，返回对象立刻触发
  // "Invalid effect"（effect 校验拒绝任何非 void 返回值）。
  // api 已经通过 ctx.provide 暴露，这里的返回值本来就是多余的。
}

function profilesFromMaterial(item) {
  if (item.evidence?.kind === 'db.table' && Array.isArray(item.evidence.columns)) {
    const table = String(item.evidence.table ?? '').split('.').pop()
    return item.evidence.columns.map((column) => ({
      table,
      column: column.name,
      topK: Array.isArray(column.domain?.values)
        ? column.domain.values.map((value) => ({ value: value.value, count: value.count }))
        : [],
    }))
  }
  const match = /([^/]+)\.([^./]+)$/.exec(String(item.sourceRef ?? ''))
  if (!match) return []
  const table = match[1].includes('.') ? match[1].split('.').pop() : match[1]
  return [{ table, column: match[2], topK: item.evidence?.topK ?? [] }]
}

function textOf(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n')
}
