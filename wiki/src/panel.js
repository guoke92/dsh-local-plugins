/**
 * Wiki 面板与 /wiki 命令共用的操作。接受删除提议只改提议状态，不删除页面。
 */
import { parseWikiLinks } from '@local/contracts'
import { documentAudit } from './trace.js'
import { unabsorbedGenerations } from './run-ledger.js'
import { needsCompile } from './invariants.js'
import { ensureWikiWorkspaceDir } from './workspace-home.js'

/**
 * @param {object} api 宿主服务
 * @param {{op?: string, slug?: string, id?: string, status?: string, datasourceId?: number, knowledgeBaseId?: string, name?: string, description?: string, version?: number, tables?: string[]|null, profileSampleRows?: number, center?: string, depth?: number, sessionId?: string}} body
 */
export async function dispatchWiki(api, body) {
  const op = body?.op
  const knowledgeBaseId = body.knowledgeBaseId
  if (op === 'workspaceHome') return { path: await ensureWikiWorkspaceDir() }
  if (op === 'bases') return { bases: await summarizeBases(api) }
  // 完成提示：角标推导的唯一数据源。
  if (op === 'marks') return { marks: await api.marks() }
  if (op === 'markSeen') {
    // 校验参数：key 由 knowledgeBaseId + slot 拼成，
    // 缺任何一个都会生成 undefined:undefined 的 key、静默返回成功，
    // 前端以为已清除而角标其实还在。
    if (!knowledgeBaseId) throw new Error('markSeen requires knowledgeBaseId')
    if (!['sources', 'materials', 'wiki'].includes(body.slot)) {
      throw new Error(`markSeen requires slot in sources|materials|wiki, got ${String(body.slot)}`)
    }
    return { ok: true, mark: await api.markSlotSeen(knowledgeBaseId, body.slot) }
  }
  if (op === 'baseCreate') {
    return { base: await api.createBase({ name: body.name, description: body.description, bindings: body.bindings }) }
  }
  if (op === 'baseUpdate') return { base: await api.updateBase(body.id, { name: body.name, description: body.description }) }
  if (op === 'bindParent') {
    const parentSessionId = typeof body.parentSessionId === 'string' ? body.parentSessionId.trim() : ''
    if (!body.id || !parentSessionId) throw new Error('bindParent requires id and parentSessionId')
    return { base: await api.updateBase(body.id, { parentSessionId }) }
  }
  if (op === 'baseRemove') return { removed: await api.removeBase(body.id) }
  if (op === 'bind') return { base: await api.bindDatasource(body.id, body.datasourceId) }
  if (op === 'unbind') return { base: await api.unbindDatasource(body.id, body.datasourceId) }
  if (op === 'setScope') return { base: await api.setScope(body.id, body.datasourceId, body.tables ?? []) }
  if (op === 'setDefault') return { base: await api.setDefault(body.id) }
  if (op === 'setFocus') return { base: await api.setFocus(body.id) }
  if (op === 'coverage') return { coverage: await api.coverage(knowledgeBaseId) }
  if (op === 'resolveKnowledge') {
    return await api.resolve(body.query, {
      limit: body.limit ?? 8,
      includeDrafts: body.includeDrafts ?? true,
      facets: body.facets,
      knowledgeBaseId,
    })
  }
  if (op === 'outline') return { outline: await api.outline(knowledgeBaseId) }
  if (op === 'pages') return { pages: await tracedPages(api, knowledgeBaseId) }
  if (op === 'page') return { page: await tracedPage(api, body.slug, knowledgeBaseId) }
  if (op === 'materials') return { materials: await tracedMaterials(api, knowledgeBaseId) }
  if (op === 'materialRemove') return { removed: await api.removeMaterial(body.id) }
  if (op === 'materialsClear') return await api.clearMaterials(knowledgeBaseId)
  if (op === 'proposals') return { proposals: await api.proposals(knowledgeBaseId) }
  if (op === 'promote') return await api.promote(body.slug, knowledgeBaseId)
  if (op === 'revert') return await api.revert(body.slug, body.version, knowledgeBaseId)
  if (op === 'resolve') return await api.resolveProposal(body.id, body.status)
  // sessionId 决定 job 的归属：任务只对发起它的会话可见，会话销毁时随之取消。
  if (op === 'collect') return { task: api.startCollect(body.datasourceId, { knowledgeBaseId, tables: body.tables ?? null, profileSampleRows: body.profileSampleRows, sessionId: body.sessionId, parentCwd: body.parentCwd }) }
  if (op === 'compile') return { task: api.startCompile(knowledgeBaseId, { sessionId: body.sessionId, parentCwd: body.parentCwd }) }
  if (op === 'task') return { task: api.task(knowledgeBaseId) }
  if (op === 'tasks') return { tasks: api.tasks() }
  if (op === 'taskCancel') return { task: api.cancelTask(knowledgeBaseId, Number.isInteger(body.datasourceId) ? body.datasourceId : undefined) }
  if (op === 'expand') return await api.expand(body.center ?? body.slug, { depth: body.depth ?? 1, knowledgeBaseId })
  throw new Error(`unknown wiki op: ${String(op)}`)
}

function materialView(item, runs) {
  const also = [item.sourceRef, item.datasourceId ? `ds:${item.datasourceId}` : null].filter(Boolean)
  const view = documentAudit(item.id, runs, undefined, also)
  return { ...item, needsCompile: needsCompile(item), trace: view.trace, runs: view.runs }
}

function pageView(page, materials, runs, pages = []) {
  const also = (page.builtFrom?.materials ?? []).map((item) => item?.id).filter(Boolean)
  const bySlug = new Map((pages ?? []).map((item) => [item.slug, item]))
  const body = page.published?.body ?? page.draft?.body ?? ''
  const named = new Set(parseWikiLinks(body).slugs)
  for (const slug of bySlug.keys()) {
    if (slug !== page.slug && body.includes(slug)) named.add(slug)
  }
  for (const slug of named) {
    const linked = bySlug.get(slug)
    for (const item of linked?.builtFrom?.materials ?? []) {
      if (item?.id) also.push(item.id)
    }
  }
  const view = documentAudit(page.slug, runs, undefined, also, page.builtFrom?.stepId)
  return { ...page, trace: view.trace, runs: view.runs, unabsorbed: unabsorbedGenerations(page, materials) }
}

async function listedRuns(api, knowledgeBaseId) {
  const runs = await (api.listRuns?.(knowledgeBaseId) ?? [])
  return Array.isArray(runs) ? runs : []
}

async function tracedPages(api, knowledgeBaseId) {
  const pages = await api.pages(knowledgeBaseId)
  const materials = await api.listMaterials(knowledgeBaseId)
  const runs = await listedRuns(api, knowledgeBaseId)
  return pages.map((page) => pageView(page, materials, runs, pages))
}

async function tracedPage(api, slug, knowledgeBaseId) {
  const page = await api.page(slug, knowledgeBaseId)
  if (!page) return null
  const baseId = knowledgeBaseId ?? page.knowledgeBaseId
  const materials = await api.listMaterials(baseId)
  const runs = await listedRuns(api, baseId)
  const pages = await api.pages(baseId)
  return pageView(page, materials, runs, pages)
}

async function tracedMaterials(api, knowledgeBaseId) {
  const materials = await api.listMaterials(knowledgeBaseId)
  const runs = await listedRuns(api, knowledgeBaseId)
  return materials.map((item) => materialView(item, runs))
}

async function summarizeBases(api) {
  const bases = await api.bases()
  const pages = await api.pages()
  const materials = await api.listMaterials()
  return bases.map((base) => ({
    ...base,
    pageCount: pages.filter((page) => page.knowledgeBaseId === base.id).length,
    materialCount: materials.filter((item) => item.knowledgeBaseId === base.id).length,
  }))
}
