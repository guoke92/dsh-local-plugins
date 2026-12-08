/**
 * @local/datasource 宿主入口。
 * 向其他插件提供 localDatasource：列出与新增数据源、剖析（返回原料，不落库）、只读 SQL。
 * 模型可见的只有数据源管理工具。问数执行与原料入库分别属于 analyst 和 wiki。
 */
import { join } from 'node:path'
import { homedir } from 'node:os'
import { datasourceDomainSpec } from './domain.js'
import { createDatasourceService } from './service.js'
import { dispatchDatasource } from './panel.js'
import { listCatalog } from './connector.js'
import { probeConfig } from './datasources.js'

export const name = 'datasource'
export const inject = ['tools', 'storageDomain']

/** @param {{keyPath?: string, dataDir?: string}} config */
export async function apply(ctx, config = {}) {
  const keyPath = config.keyPath ?? join(config.dataDir ?? join(homedir(), '.dsh-datasource'), 'secret.key')
  // 存储与密钥在 apply 里同步就绪：失败会让插件加载失败，而不是留下一个没有数据源的服务。
  const domain = await ctx.storageDomain.open(datasourceDomainSpec)
  ctx.effect(() => () => domain.close(), 'datasource.domainClose')
  const service = await createDatasourceService({ domain, keyPath })

  const api = {
    list: async () => service.datasources.list().map((view) => service.withConnection(view)),
    /**
     * 读取一个数据源的掩码视图。没有这条记录时返回 null。
     * @param {number|string} id
     */
    get: async (id) => {
      const view = service.datasources.get(id)
      return view ? service.withConnection(view) : null
    },
    add: async (input) => service.datasources.add(input),
    /**
     * 为知识库复制一条独立连接。改副本的范围或删除副本不影响模板和其他知识库。
     * @param {number|string} id
     * @param {{ownerBaseId: string, name?: string}} opts
     */
    clone: async (id, opts) => service.datasources.clone(id, opts),
    update: async (id, patch) => service.datasources.update(id, patch),
    remove: async (id) => service.datasources.remove(id),
    progress: async (id) => service.progress(id),
    collect: async (id, opts) => service.collect(id, opts),
    /**
     * 列出库和表。已保存的数据源只传 id，database 是可选的单库过滤。
     * 还没有 id 时传连接字段，database 是连接库，databaseFilter 才是单库过滤。
     * 带连接字段的读取不写连通状态；按 id 读取成功或失败才会写。
     * @param {{id?: number, type?: string, host?: string, port?: number, database?: string, username?: string, password?: string, databaseFilter?: string}} body
     */
    catalog: async (body) => {
      const id = body?.id ?? null
      const inline = typeof body?.host === 'string' && body.host.trim() !== ''
      const stored = id != null ? service.datasources.connectionFor(id) : null
      if (id != null && !stored) throw new Error(`datasource ${id} not found`)
      if (!inline && stored == null) throw new Error('id is required')
      const source = inline ? probeConfig(body, stored?.password) : stored
      const filter = inline ? body?.databaseFilter : body?.database
      try {
        const listed = await listCatalog(source, { database: typeof filter === 'string' && filter !== '' ? filter : undefined })
        if (id != null && !inline) await service.datasources.setConnection(id, 'ok')
        return listed
      } catch (err) {
        if (id != null && !inline) await service.datasources.setConnection(id, 'failed', String(err?.message ?? err))
        throw err
      }
    },
    /**
     * 按表单参数探测连接。编辑时密码留空则用已保存的凭据。
     *
     * 探测的正是已保存的那条连接时，结果会回写成连通状态（成功 ok、失败 failed）；
     * 参数与记录不一致时不写，理由见 service.check。
     * @param {{id?: number, type?: string, host?: string, port?: number, database?: string, username?: string, password?: string}} body
     * @returns {Promise<{ok: true, recorded: boolean}>} recorded 表示这次探测结果是否已写回连通状态
     */
    check: async (body) => {
      const id = body?.id ?? null
      let storedPassword
      if (id != null) {
        const stored = service.datasources.connectionFor(id)
        if (!stored) throw new Error(`datasource ${id} not found`)
        if ((typeof body?.password === 'string' ? body.password : '') === '') storedPassword = stored.password
      }
      return service.check(probeConfig(body, storedPassword), { id })
    },
    runReadonly: async (id, sql, safety) => service.runReadonly(id, sql, safety),
  }
  ctx.effect(() => ctx.provide('localDatasource', api), 'datasource.provide')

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
        return JSON.stringify(await def.run(args ?? {}), null, 2)
      } catch (err) {
        return JSON.stringify({ error: String(err?.message ?? err) })
      }
    },
  })

  tool({
    name: 'datasource_list',
    concurrencySafe: true,
    description: '列出已配置的数据源（凭据已掩码）。',
    run: () => api.list(),
  })
  tool({
    name: 'datasource_add',
    description: '新增 PostgreSQL、MySQL 或 MongoDB 数据源。凭据加密保存。建议使用只读账号。',
    properties: {
      name: { type: 'string', description: '显示名' },
      type: { type: 'string', description: 'postgresql、mysql 或 mongodb' },
      host: { type: 'string', description: '主机' },
      port: { type: 'number', description: '端口，缺省 5432、3306 或 27017' },
      database: { type: 'string', description: '库名' },
      username: { type: 'string', description: '用户名' },
      password: { type: 'string', description: '密码（加密存储，不回显）' },
    },
    required: ['name', 'type', 'host', 'database'],
    run: (args) => api.add(args),
  })

  // 命令服务是可选依赖：用 ctx.inject 而非 ctx.get 一次性读。
  // 若 commands 在 apply 之后才提供（加载顺序随重启/组合变化），
  // ctx.get 会永远返回 undefined，命令就静默不注册。
  ctx.inject(['commands'], (scope) => {
    scope.effect(() => scope.commands.register({
      name: 'datasource',
      description: '数据源面板操作。参数是 JSON：{op:list|add|update|remove|catalog|check|progress, id?, database?, name?, type?, host?, port?, username?, password?}',
      recordInput: false,
      recordResult: false,
      recordLifecycle: false,
      listed: false,
      handler: async (invocation) => {
        try {
          const body = JSON.parse(String(invocation.rawInput ?? '').trim() || '{}')
          return { kind: 'success', text: JSON.stringify(await dispatchDatasource(api, body)) }
        } catch (err) {
          return { kind: 'error', text: String(err?.message ?? err) }
        }
      },
    }), 'datasource.command')
  })
}
