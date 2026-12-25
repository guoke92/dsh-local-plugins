import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { apply } from '../src/plugin.js'
import { redactSecret } from '../src/client.js'

function stub(fetchImpl) {
  const tools = []
  const denied = []
  const ctx = {
    effect: (fn) => fn(),
    provided: {},
    provide(key, value) { ctx.provided[key] = value; return () => {} },
    tools: {
      register: (def) => { tools.push(def); return () => {} },
      restrict: (filter) => { denied.push(filter); return () => {} },
    },
  }
  // apply 不再 return（Cordis 要求 void）；api 走 ctx.provide('localBeelog')。
  apply(ctx, {
    token: 'test-token',
    fetchImpl,
    timeoutMs: 1000,
  })
  return { ctx, api: ctx.provided.localBeelog, tools, denied }
}

test('log_search posts a Lucene query and does not return the token', async () => {
  let seen
  const { tools } = stub(async (url, init) => {
    seen = { url: String(url), init }
    return {
      ok: true,
      text: async () => JSON.stringify({
        code: 0,
        data: { took: 5, hits: { total: { value: 1, relation: 'eq' }, hits: [
          { _id: 'h1', sort: [9, 1], _source: { '@timestamp': '2026-11-30T03:40:00.000Z', service: 'gptlearning-web', message: 'boom test-token' } },
        ] } },
      }),
    }
  })
  const raw = await tools.find((tool) => tool.name === 'log_search').execute({
    query: '"2126"',
    gte: '2026-11-30T03:34:29Z',
    lte: '2026-11-30T03:49:29Z',
    env: 'qa',
  })
  const body = JSON.parse(seen.init.body)
  assert.equal(body.query_string, '"2126"')
  assert.equal(body.env, 'qa')
  assert.equal(body.order, false)
  assert.match(seen.init.headers.cookie, /token=test-token/)
  assert.match(String(seen.url), /project=gptlearning/)
  const result = JSON.parse(raw)
  assert.equal(result.hits[0].id, 'h1')
  assert.equal(result.hits[0].message, 'boom test-token')
  assert.equal(raw.includes('token=test-token'), false)
})

test('log_around reads older lines then newer lines around the anchor', async () => {
  const calls = []
  const { tools } = stub(async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const older = body.order === false
    return {
      ok: true,
      text: async () => JSON.stringify({
        code: 0,
        data: { hits: { total: { value: 1, relation: 'eq' }, hits: [
          { _id: older ? 'older' : 'newer', sort: older ? [1, 1] : [3, 1], _source: { '@timestamp': older ? '2026-11-27T03:11:08.000Z' : '2026-11-27T03:11:09.000Z', message: older ? 'before' : 'after' } },
        ] } },
      }),
    }
  })
  const result = JSON.parse(await tools.find((tool) => tool.name === 'log_around').execute({
    id: 'anchor',
    sort: [2, 1],
    timestamp: '2026-11-27T03:11:08.500Z',
    before: 1,
    after: 1,
  }))
  assert.equal(calls.length, 2)
  assert.equal(calls.every((body) => body.must_not[0].value === 'anchor'), true)
  assert.deepEqual(result.before.map((hit) => hit.id), ['older'])
  assert.deepEqual(result.after.map((hit) => hit.id), ['newer'])
})

test('catalog tools list projects, environments, and service names', async () => {
  const urls = []
  const { tools } = stub(async (url) => {
    urls.push(String(url))
    const path = new URL(url).pathname
    if (path.endsWith('/tenants/8b434d97-87ab-49f9-a82d-8d3c82df6d5e') && !path.includes('/projects/')) {
      return { ok: true, text: async () => JSON.stringify({ code: 0, data: {
        last_access_project: [{ project_name: 'gptlearning', project_ch_name: '大模型学习平台', project_id: 'proj-1' }],
        organization: { tenant_name: 'lls', workspaces: [{ workspace_name: '研发二部', projects: [
          { project_name: 'gptlearning', project_ch_name: '大模型学习平台', project_id: 'proj-1' },
          { project_name: 'risk', project_ch_name: '蜂控+平台', project_id: 'proj-2' },
        ] }] },
      } }) }
    }
    if (path.endsWith('/environments')) {
      return { ok: true, text: async () => JSON.stringify({ code: 0, data: [
        { name: 'qa', display_name: '测试环境', project_name: 'gptlearning', cluster_name: 'dev-lls-core', namespace: 'gptlearning-qa', production: false },
        { name: 'live', display_name: '生产环境', project_name: 'gptlearning', cluster_name: 'prd-lls-tke', namespace: 'gptlearning-live', production: true },
      ] }) }
    }
    return { ok: true, text: async () => JSON.stringify({ code: 200, data: { total_count: 1, items: [
      { name: 'gptlearning-web', description: '', owner: 'chenxiaomin', original_info: 'API_KEY: secret-value', env_vars: 'secret-value' },
    ] } }) }
  })
  const projects = JSON.parse(await tools.find((tool) => tool.name === 'log_list_projects').execute({ query: '学习' }))
  assert.deepEqual(projects.projects.map((item) => item.projectName), ['gptlearning'])
  const environments = JSON.parse(await tools.find((tool) => tool.name === 'log_list_environments').execute({ projectId: 'proj-1' }))
  assert.equal(environments.environments[1].production, true)
  assert.match(urls[1], /\/projects\/proj-1\/environments\?page=-1$/)
  const services = JSON.parse(await tools.find((tool) => tool.name === 'log_list_services').execute({ project: 'gptlearning' }))
  assert.deepEqual(services.services, ['gptlearning-web'])
  assert.equal(JSON.stringify(services).includes('secret-value'), false)
  assert.match(urls[2], /\/projects\/gptlearning\/services\?cluster_id=$/)
})

test('log_search sends the service as a must filter for the chosen project', async () => {
  let seen
  const { tools } = stub(async (url, init) => {
    seen = { url: String(url), body: JSON.parse(init.body) }
    return { ok: true, text: async () => JSON.stringify({ code: 0, data: { hits: { total: { value: 0, relation: 'eq' }, hits: [] } } }) }
  })
  await tools.find((tool) => tool.name === 'log_search').execute({
    query: '"2126"',
    service: 'gptlearning-web',
    project: 'gptlearning',
    env: 'qa',
    cluster: 'dev-lls-core',
  })
  assert.match(seen.url, /project=gptlearning/)
  assert.equal(seen.body.query_string, '"2126"')
  assert.equal(seen.body.env_instance, 'gptlearning')
  assert.equal(seen.body.cluster, 'dev-lls-core')
  assert.deepEqual(seen.body.must, [{ key: 'service', value: 'gptlearning-web', operator: 'is' }])
})

test('a missing token is an error result and mutation tools are denied', async () => {
  const tools = []
  const denied = []
  const ctx = {
    effect: (fn) => fn(),
    provided: {},
    provide(key, value) { ctx.provided[key] = value; return () => {} },
    tools: {
      register: (def) => { tools.push(def); return () => {} },
      restrict: (filter) => { denied.push(filter); return () => {} },
    },
  }
  apply(ctx, { token: '   ', tokenFile: '/tmp/beelog-missing-token-file' })
  const raw = await tools[0].execute({ query: 'ERROR' })
  assert.deepEqual(JSON.parse(raw), { error: 'beelog token is not configured' })
  assert.equal(denied[0].deny.includes('collect_finish'), true)
  assert.equal(denied[0].deny.includes('datasource_add'), true)
  assert.equal(redactSecret('cookie token=abc failed', 'abc'), 'cookie token=[token] failed')
})

test('every wiki write tool is denied: the read-only preset cannot mutate the knowledge base', async () => {
  const { DENY_WRITES, DENY_READS } = await import('../src/plugin.js')
  const denied = new Set(DENY_WRITES)

  // 从 wiki 源码里取真实注册的工具名，而不是手抄一份列表 ——
  // 手抄的名单和名单本身会一起写错，抓不住"wiki 新增写工具却没进 deny"。
  const { knowledgeTools } = await import('../../contracts/src/knowledge.js')
  const registered = new Set(knowledgeTools)
  for (const file of readdirSync(new URL('../../wiki/src', import.meta.url))) {
    if (!file.endsWith('.js')) continue
    const text = readFileSync(new URL(`../../wiki/src/${file}`, import.meta.url), 'utf8')
    for (const m of text.matchAll(/name:\s*'((?:wiki|collect|ingest)_[a-z0-9_]+)'/g)) registered.add(m[1])
    for (const m of text.matchAll(/\bdb\(\s*'((?:collect)_[a-z0-9_]+)'/g)) registered.add(m[1])
    for (const m of text.matchAll(/(?:reportTool|finishTool|extractListTool)\(\s*'((?:wiki|collect)_[a-z0-9_]+)'/g)) registered.add(m[1])
  }
  assert.ok(registered.size > 10, 'failed to discover wiki tools from source')

  // 只读工具：列 / 读 / 查 / 检索，不改知识库内容。
  const READ_ONLY = new Set([
    'collect_evidence', 'collect_materials', 'collect_read',
    'collect_scan_catalog', 'collect_list_files', 'collect_read_file',
    'wiki_coverage', 'wiki_extracts', 'wiki_get_material', 'wiki_organization',
    'wiki_graph_expand', 'wiki_list_materials',
    'wiki_outline', 'wiki_read_page', 'wiki_resolve', 'wiki_search',
  ])
  for (const name of registered) {
    if (READ_ONLY.has(name)) continue
    assert.ok(denied.has(name), `${name} is a wiki write tool but is not denied by the read-only preset`)
  }
  // 反向：deny 里不应出现 wiki 从未注册的名字（拼错会静默失效）。
  for (const name of denied) {
    assert.ok(name.startsWith('datasource_') || registered.has(name), `${name} is denied but wiki never registers it`)
  }

  // DENY_WRITES 只装写能力：只读工具混进来会让「这里只列写工具」的注释变成假话。
  const READ_ONLY_WIKI = new Set([
    'collect_evidence', 'collect_materials', 'collect_read',
    'collect_scan_catalog', 'collect_list_files', 'collect_read_file',
    'wiki_coverage', 'wiki_extracts', 'wiki_get_material', 'wiki_organization',
    'wiki_graph_expand', 'wiki_list_materials',
    'wiki_outline', 'wiki_read_page', 'wiki_resolve', 'wiki_search',
  ])
  for (const name of DENY_WRITES) {
    assert.ok(!READ_ONLY_WIKI.has(name), `${name} is read-only and must not sit in DENY_WRITES`)
  }
  assert.ok(DENY_READS.includes('datasource_list'), 'the read-only list tool belongs in DENY_READS')

})
