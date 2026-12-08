/**
 * datasource 的 storage domain：数据源（凭据为密文）与采集进度。原料不在这里。
 */
import { z } from 'zod'
import { DATASOURCE_TYPES } from '@local/contracts'

const domainTable = (schema) => ({ valueSchema: schema })
const isoString = z.string().min(1)

export const datasourceRecord = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1),
  type: z.enum(DATASOURCE_TYPES),
  host: z.string().min(1),
  port: z.number().int().positive(),
  database: z.string().min(1),
  username: z.string(),
  passwordSealed: z.string().nullable(),
  scope: z.object({
    schemas: z.array(z.string()).optional(),
    tables: z.array(z.string()).optional(),
  }),
  connection: z.object({
    status: z.enum(['unknown', 'ok', 'failed']),
    checkedAt: isoString.nullable(),
    error: z.string().nullable(),
  }).optional(),
  /** 这份连接属于哪个知识库。没有该字段的是可再次绑定的模板。 */
  ownerBaseId: z.string().min(1).optional(),
  /** 模板数据源 id。副本改范围或删库不影响模板和其他知识库。 */
  clonedFrom: z.number().int().positive().optional(),
  createdAt: isoString,
  updatedAt: isoString,
})

export const collectionRecord = z.object({
  datasourceId: z.number().int().positive(),
  // 必须与 service.js 实际写入的值一致：取消会写 'cancelled'。
  // 曾漏了它，于是一次取消的采集就让 domain 打不开 —— 一条坏记录拒绝整个 open。
  state: z.enum(['idle', 'running', 'done', 'failed', 'cancelled', 'partial']),
  phase: z.string(),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  startedAt: isoString.nullable(),
  finishedAt: isoString.nullable(),
  error: z.string().nullable(),
})

export const datasourceDomainSpec = {
  name: 'datasource',
  version: 1,
  // 采集进度是可再生的派生数据：一条坏记录（旧版本写入了 schema 未列的状态）
  // 不该让整个 domain 拒绝打开、把数据源插件连同依赖它的知识库一起拖挂。
  // 这个策略会把坏记录挪到一边并跳过，其余照常可用。
  invalidRecords: 'backup-and-skip',
  tables: {
    datasources: domainTable(datasourceRecord),
    collections: domainTable(collectionRecord),
  },
}
