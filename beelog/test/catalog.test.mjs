import { test } from 'node:test'
import assert from 'node:assert/strict'
import { presentEnvironments, presentProjects, presentServices } from '../src/catalog.js'

test('projects flatten nested workspaces and filter by Chinese name', () => {
  const result = presentProjects({
    last_access_project: [
      { project_name: 'gptlearning', project_ch_name: '大模型学习平台', project_id: 'p1' },
    ],
    organization: {
      tenant_name: 'lls',
      tenant_ch_name: '联易融',
      workspaces: [{
        workspace_name: '产研与交付',
        projects: [{ project_name: 'tacp', project_ch_name: '交银施罗德', project_id: 'p2' }],
        sub_workspaces: [{
          workspace_name: '研发二部',
          projects: [
            { project_name: 'gptlearning', project_ch_name: '大模型学习平台', project_id: 'p1' },
            { project_name: 'risk', project_ch_name: '蜂控+平台', project_id: 'p3' },
          ],
        }],
      }],
    },
  }, '学习')
  assert.deepEqual(result, {
    total: 1,
    projects: [{
      projectName: 'gptlearning',
      projectChName: '大模型学习平台',
      projectId: 'p1',
    }],
  })
  assert.equal('recent' in result, false)
  assert.equal('tenantChName' in result, false)
  const open = presentProjects({
    last_access_project: [
      { project_name: 'gptlearning', project_ch_name: '大模型学习平台', project_id: 'p1' },
    ],
    organization: { workspaces: [] },
  })
  assert.deepEqual(open.recent, [{
    projectName: 'gptlearning',
    projectChName: '大模型学习平台',
    projectId: 'p1',
  }])
})

test('environments and services keep only log-search fields', () => {
  const environments = presentEnvironments([
    { name: 'qa', display_name: '测试环境', project_name: 'gptlearning', cluster_name: 'dev-lls-core', namespace: 'gptlearning-qa', production: false },
    { name: 'live', display_name: '生产环境', project_name: 'gptlearning', cluster_name: 'prd-lls-tke', namespace: 'gptlearning-live', production: true },
  ])
  assert.deepEqual(environments.environments, [
    { env: 'qa', displayName: '测试环境', cluster: 'dev-lls-core' },
    { env: 'live', displayName: '生产环境', cluster: 'prd-lls-tke', production: true },
  ])
  const services = presentServices({
    total_count: 2,
    items: [
      { name: 'gptlearning-web', description: '', owner: 'chenxiaomin', original_info: 'OCR_MCP_API_KEY: secret' },
      { name: '', description: 'skip' },
    ],
  })
  assert.deepEqual(services, { services: ['gptlearning-web'] })
})
