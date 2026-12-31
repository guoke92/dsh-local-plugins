/**
 * @local/datasource 宿主入口。
 * 向其他插件提供 localDatasource。管理、连通、整库剖析和只读采集都在这一份上。
 * 只读采集直接展开服务里的 reader，不在这里再列一遍方法名。
 * 模型可见的只有数据源管理工具。问数执行与原料入库分别属于 analyst 和 wiki。
 */
import { join } from 'node:path'
import { homedir } from 'node:os'
import { datasourceDomainSpec } from './domain.js'
import { createDatasourceService } from './service.js'
import { createDatasourceApi } from './api.js'
import { dispatchDatasource } from './panel.js'

export const name = 'datasource'
export const inject = ['tools', 'storageDomain']

/** @param {{keyPath?: string, dataDir?: string}} config */
export async function apply(ctx, config = {}) {
  const keyPath = config.keyPath ?? join(config.dataDir ?? join(homedir(), '.dsh-datasource'), 'secret.key')
  // 存储与密钥在 apply 里同步就绪：失败会让插件加载失败，而不是留下一个没有数据源的服务。
  const domain = await ctx.storageDomain.open(datasourceDomainSpec)
  ctx.effect(() => () => domain.close(), 'datasource.domainClose')
  const service = await createDatasourceService({ domain, keyPath })
  ctx.effect(() => {
    const timer = setInterval(() => service.sweep().catch(() => console.warn('临时快照清理将重试')), 60000)
    timer.unref()
    return () => clearInterval(timer)
  }, 'datasource.snapshotSweep')
  const api = createDatasourceApi(service)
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
