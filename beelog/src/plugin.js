/**
 * @local/beelog：问题分析预设里的日志检索。
 * 知识库工具留在宿主。token 来自 config.token，否则读取 ~/.dsh-beelog/token。
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { presentEnvironments, presentProjects, presentServices } from './catalog.js'
import { postSearch, requestJson } from './client.js'
import { buildSearchBody, presentSearch } from './query.js'

export const name = 'beelog'
export const inject = ['tools']

const DENY = [
  'datasource_list', 'datasource_add',
  'wiki_collect', 'wiki_collect_l0', 'wiki_compile',
  'wiki_pipeline_finish', 'wiki_pipeline_report',
  'wiki_extract_commit', 'wiki_extract_seal',
  'wiki_apply_decision', 'wiki_corroborate_apply',
  'wiki_project_technical', 'wiki_ingest_code', 'wiki_ingest_doc',
  'wiki_note_no_model',
]

/**
 * @param {object} [config]
 */
export function resolveBeelogConfig(config = {}) {
  const tokenFile = config.tokenFile || join(homedir(), '.dsh-beelog', 'token')
  let token = typeof config.token === 'string' ? config.token.trim() : ''
  if (!token) {
    try {
      token = readFileSync(tokenFile, 'utf8').trim()
    } catch {
      token = ''
    }
  }
  return {
    baseURL: String(config.baseURL ?? 'https://beecloud.llschain.com').replace(/\/+$/u, ''),
    tenantId: String(config.tenantId ?? '8b434d97-87ab-49f9-a82d-8d3c82df6d5e'),
    project: String(config.project ?? 'gptlearning'),
    cluster: String(config.cluster ?? 'dev-lls-core'),
    env: String(config.env ?? 'qa'),
    envInstance: String(config.envInstance ?? 'gptlearning'),
    token,
    timeoutMs: Number(config.timeoutMs ?? 20000),
    fetchImpl: config.fetchImpl,
  }
}

/**
 * @param {object} ctx
 * @param {object} [config]
 */
export function apply(ctx, config = {}) {
  const settings = resolveBeelogConfig(config)
  if (typeof ctx.tools.restrict === 'function') {
    ctx.effect(() => ctx.tools.restrict({ deny: DENY }), 'beelog.denyMutations')
  }

  const defaults = {
    cluster: settings.cluster,
    env: settings.env,
    envInstance: settings.envInstance,
  }

  async function search(input) {
    const project = input.project || settings.project
    const body = buildSearchBody({ ...input, envInstance: input.envInstance || project }, defaults)
    const data = await postSearch({
      fetchImpl: settings.fetchImpl,
      baseURL: settings.baseURL,
      tenantId: settings.tenantId,
      project,
      token: settings.token,
      body,
      signal: AbortSignal.timeout(settings.timeoutMs),
    })
    return presentSearch(data, body.size)
  }

  /**
   * @param {string} pathname
   * @param {string} label
   * @param {Record<string, string>} [params]
   */
  function getCatalog(pathname, label, params) {
    const url = new URL(pathname, settings.baseURL)
    for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value)
    return requestJson({
      fetchImpl: settings.fetchImpl,
      url,
      token: settings.token,
      label,
      signal: AbortSignal.timeout(settings.timeoutMs),
    })
  }

  /**
   * @param {unknown} value
   * @param {string} name
   */
  function requiredName(value, name) {
    const text = String(value ?? '').trim()
    if (!text) throw new Error(`${name} is required`)
    return text
  }

  const api = {
    config: () => ({ ...settings, token: settings.token ? '[set]' : '' }),
    search,
    /**
     * @param {object} args
     */
    async around(args) {
      if (!args?.id || !Array.isArray(args.sort) || !args.timestamp) {
        throw new Error('id, sort, and timestamp are required')
      }
      const count = (value, fallback) => {
        const number = value == null ? fallback : Number(value)
        if (!Number.isInteger(number) || number < 1) throw new Error('before and after must be positive integers')
        return Math.min(30, number)
      }
      const beforeN = count(args.before, 8)
      const afterN = count(args.after, 8)
      const windowMs = (args.windowMinutes ?? 60) * 60 * 1000
      const at = Date.parse(String(args.timestamp))
      if (Number.isNaN(at)) throw new Error('invalid timestamp')
      const shared = {
        env: args.env,
        service: args.service,
        cluster: args.cluster,
        envInstance: args.envInstance,
        project: args.project,
        excludeId: args.id,
        searchAfter: args.sort,
      }
      const [before, after] = await Promise.all([
        search({ ...shared, gte: new Date(at - windowMs).toISOString(), lte: new Date(at).toISOString(), size: beforeN, order: 'desc' }),
        search({ ...shared, gte: new Date(at).toISOString(), lte: new Date(at + windowMs).toISOString(), size: afterN, order: 'asc' }),
      ])
      return {
        anchor: { id: args.id, timestamp: new Date(at).toISOString() },
        before: [...before.hits].reverse(),
        after: after.hits,
      }
    },
  }
  ctx.effect(() => ctx.provide('localBeelog', api), 'beelog.provide')

  const tool = (def) => ctx.tools.register({
    name: def.name,
    description: def.description,
    parameters: {
      type: 'object',
      properties: def.properties,
      ...(def.required?.length ? { required: def.required } : {}),
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    execute: async (args) => {
      try {
        return JSON.stringify(await def.run(args ?? {}))
      } catch (err) {
        return JSON.stringify({ error: String(err?.message ?? err) })
      }
    },
  })

  tool({
    name: 'log_list_projects',
    description: '查询项目，只返回 projectName、projectChName、projectId。projectName 传给日志的 project，projectId 用来查环境。query 按中文名、英文名或项目 id 过滤。未过滤时最多 80 个，并附带最多 8 个最近访问项目。',
    properties: {
      query: { type: 'string', description: '项目中文名、英文名或项目 id 的一部分。' },
    },
    run: async (args) => presentProjects(await getCatalog(
      `/u5/api/v1/tenants/${encodeURIComponent(settings.tenantId)}`,
      'beelog projects',
    ), args.query),
  })
  tool({
    name: 'log_list_environments',
    description: '查询一个项目的日志环境，只返回 env、displayName、cluster。env 传给 log_search 的 env，cluster 传给 cluster。带 production: true 的是生产环境，用户没有明确要求时不要查。',
    properties: {
      projectId: { type: 'string', description: 'log_list_projects 返回的 projectId。' },
    },
    required: ['projectId'],
    run: async (args) => presentEnvironments(await getCatalog(
      `/u5/api/v1/projects/${encodeURIComponent(requiredName(args.projectId, 'projectId'))}/environments`,
      'beelog environments',
      { page: '-1' },
    )),
  })
  tool({
    name: 'log_list_services',
    description: '查询一个项目下的微服务名称，只返回名称列表。把选中的名称传给 log_search 的 service。',
    properties: {
      project: { type: 'string', description: '项目英文名，即 log_list_projects 的 projectName。' },
    },
    required: ['project'],
    run: async (args) => presentServices(await getCatalog(
      `/zeroops/apis/v1/tenants/${encodeURIComponent(settings.tenantId)}/projects/${encodeURIComponent(requiredName(args.project, 'project'))}/services`,
      'beelog services',
      { cluster_id: '' },
    )),
  })
  tool({
    name: 'log_search',
    description: '按 Kibana Lucene query_string 检索应用日志。service 作为 must 精确匹配。返回时间、服务、路径和截断后的 message；结果被截断时带 nextSearchAfter。',
    properties: {
      query: { type: 'string', description: 'Lucene query_string。短语加双引号。空格默认是 OR，同时满足要写 AND。字段写成 field:value。与 service 至少给一个。' },
      service: { type: 'string', description: '服务名，来自 log_list_services。按 service is 精确过滤，不写进 query。' },
      project: { type: 'string', description: '项目英文名。同时作为 env_instance。省略时用配置默认项目。' },
      env: { type: 'string', description: '环境名，来自 log_list_environments 的 env，例如 dev、qa、uat。省略时用配置默认值。' },
      cluster: { type: 'string', description: '集群名，来自 log_list_environments 的 cluster。省略时用配置默认值。' },
      gte: { type: 'string', description: '起始时间，ISO 8601，可带时区。省略时为 lte 之前 30 分钟。' },
      lte: { type: 'string', description: '结束时间，ISO 8601。省略时为现在。' },
      size: { type: 'number', description: '返回条数，1 到 50，默认 20。' },
      order: { type: 'string', description: 'desc 为新的在前，asc 为旧的在前。默认 desc。' },
      searchAfter: {
        type: 'array',
        items: { type: 'number' },
        description: '上一页最后一条的 sort。用于继续向同一方向翻页。',
      },
    },
    run: (args) => search(args),
  })
  tool({
    name: 'log_around',
    description: '读取一条已命中日志前后的邻近日志。id、sort、timestamp 用 log_search 的返回值。',
    properties: {
      id: { type: 'string', description: '命中日志的 id。' },
      sort: { type: 'array', items: { type: 'number' }, description: '命中日志的 sort，两个数字。' },
      timestamp: { type: 'string', description: '命中日志的 timestamp。' },
      before: { type: 'number', description: '向前取的条数，默认 8，最大 30。' },
      after: { type: 'number', description: '向后取的条数，默认 8，最大 30。' },
      windowMinutes: { type: 'number', description: '前后各查找的分钟数，默认 60。' },
      env: { type: 'string', description: '环境。应与这条日志所在环境相同。' },
      project: { type: 'string', description: '项目英文名。应与这条日志所在项目相同。' },
      cluster: { type: 'string', description: '集群名。应与这条日志所在集群相同。' },
      service: { type: 'string', description: '限定同一服务。省略则不按服务过滤。' },
    },
    required: ['id', 'sort', 'timestamp'],
    run: (args) => api.around(args),
  })

  return api
}
