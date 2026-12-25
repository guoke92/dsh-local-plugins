/**
 * wiki 宿主服务：把纯函数层接到 storage domain，写入串行化，并对外暴露读模型与决策入口。
 */
import { randomBytes } from 'node:crypto'
import { createSerialQueue } from './queue.js'
import { createWikiStore, relocateOwnedKeys } from './store.js'
import { createMaterialStore } from './materials-store.js'
import { applyDecision, promoteDraft, revertTo } from './apply.js'
import { graphOverview, graphExpand, deadLinks } from './links.js'
import { runDecisionBatch } from './pipeline.js'
import { resolveKnowledge } from './project.js'
import { buildMaterialBrief, readMaterialContent } from './extract-rounds.js'
import { mergeOrganization, validateOrganizationClaims } from './organization.js'
import {
  applyJudgements, commitExtractDelta, recordCompileGap,
  projectTechnical as runProjectTechnical,
} from './pipeline-ops.js'
import { buildScaffoldedExtractBundle, extractBundleMatchesEvidence } from './extract-scaffold.js'
import { extractArtifactsOf, lintCaliber, lintFingerprints, lintIdentity, stampLegacyExtract } from './invariants.js'
import { buildProcessRun } from './trace.js'
import { builtFromOf } from './process.js'
import { uuidv7 } from './uuidv7.js'
import { isEvidenceDocument, pageSlugs, retractAssertions, retrievalCaliber } from '@local/contracts'
import { refuseCompleteExtract } from './extract-gate.js'
import { restampMaterial } from './material-stamp.js'
import { marksForRuns } from './panel-marks.js'
import { settleRound } from './settle.js'
import { countOpenGaps, putCoverageGap } from './corroborate-rounds.js'
import { isProcessInterruption } from './compile-rounds.js'
import './db-compiler.js'
import './deposit-compiler.js'
import './code-compiler.js'
import './doc-compiler.js'

const TABLE_REF = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){0,2}$/

/**
 * 采集使用的表。显式非空列表优先，其次是知识库自己的范围，再次是数据源默认范围。
 * 都没有时返回 null，表示采集连接默认库的全部表。
 * @param {{scopes?: Record<string, {tables?: string[]}>}|null|undefined} base
 * @param {number|string} datasourceId
 * @param {string[]|null|undefined} override
 * @param {string[]|null|undefined} [fallback]
 * @returns {string[]|null}
 */
export function collectTables(base, datasourceId, override, fallback) {
  if (Array.isArray(override) && override.length > 0) return override
  const scoped = base?.scopes?.[String(Number(datasourceId))]?.tables
  if (scoped?.length) return scoped
  return Array.isArray(fallback) && fallback.length > 0 ? fallback : null
}

/** 把 storage domain 的 table 包成 store 需要的 get/put/entries/size 形状。 */

const COLLECT_STATES = new Set(['done', 'partial', 'failed', 'cancelled'])

function normalizeCollects(value) {
  if (!value || typeof value !== 'object') return {}
  const out = {}
  for (const [key, row] of Object.entries(value)) {
    if (!/^\d+$/.test(key) || !COLLECT_STATES.has(row?.state)) continue
    out[key] = {
      state: row.state,
      error: typeof row.error === 'string' && row.error ? row.error.slice(0, 300) : null,
      finishedAt: typeof row.finishedAt === 'string' ? row.finishedAt : null,
      // 注意：这里曾有一个 seenAt 字段，用来记录"用户看过这次采集"。
      // 角标改为由 marks 表驱动后它成了死数据（没有任何调用方），
      // 两套"已读"真值并存会让 collects 的读改写互相覆盖，已删除。
      // 采集结果是否已读，以 marks 表的 seenAt 为唯一权威。
    }
  }
  return out
}

function normalizeScopes(value) {
  if (!value || typeof value !== 'object') return {}
  const out = {}
  for (const [key, scope] of Object.entries(value)) {
    if (!/^\d+$/.test(key)) continue
    const tables = [...new Set((scope?.tables ?? []).map(String))].filter((table) => TABLE_REF.test(table))
    if (tables.length > 0) out[key] = { tables }
  }
  return out
}

function tableAdapter(table) {
  let cached = null
  const load = () => {
    if (!cached) cached = new Map([...table.entries()])
    return cached
  }
  return {
    get: (k) => table.get(k),
    put: async (k, v) => { await table.put(k, v); load().set(k, v) },
    delete: async (k) => { load().delete(k); return table.delete(k) },
    deleteMany: async (keys) => {
      const unique = [...new Set(keys)]
      if (typeof table.deleteMany === 'function') {
        const removed = await table.deleteMany(unique)
        for (const key of unique) load().delete(key)
        return removed
      }
      let removed = 0
      for (const key of unique) {
        load().delete(key)
        if (await table.delete(key)) removed++
      }
      return removed
    },
    entries: () => [...table.entries()],
    get size() { return [...table.entries()].length },
  }
}

/**
 * 审核结果回写关联技术对象与检索命中的 caliber。
 * accepted：升为 accepted；rejected：保持 proposed，并在 canonical 上记 reviewStatus。
 * @param {{canonical: ReturnType<typeof tableAdapter>, retrieval: ReturnType<typeof tableAdapter>}} tables
 * @param {string} objectId
 * @param {string|undefined} knowledgeBaseId
 * @param {'accepted'|'rejected'} status
 */
async function syncAssociationCaliber(tables, objectId, knowledgeBaseId, status) {
  if (!objectId || !knowledgeBaseId) return
  const obj = tables.canonical.get(objectId)
  if (obj && obj.knowledgeBaseId === knowledgeBaseId) {
    const next = { ...obj }
    if (status === 'accepted') {
      next.caliber = 'accepted'
      if (next.identity && typeof next.identity === 'object') {
        next.identity = { ...next.identity, verdict: 'accepted' }
      }
      if (next.reviewStatus) delete next.reviewStatus
    } else {
      // 拒绝要降级口径，否则检索仍会返回这条关系。
      next.caliber = 'hypothesized'
      next.reviewStatus = 'rejected'
    }
    await tables.canonical.put(objectId, next)
  }
  const folded = status === 'accepted' ? 'accepted' : retrievalCaliber('hypothesized')
  for (const [key, hit] of tables.retrieval.entries()) {
    if (hit.objectId !== objectId || hit.knowledgeBaseId !== knowledgeBaseId) continue
    await tables.retrieval.put(key, { ...hit, caliber: folded })
  }
}

function materialAdapter(table) {
  return {
    get: (id) => table.get(String(id)),
    list: () => [...table.entries()].map(([, value]) => value),
    insert: (record) => table.put(String(record.id), record),
    update: async (id, mutate) => {
      const next = mutate(table.get(String(id)))
      await table.put(String(id), next)
      return next
    },
    delete: (id) => table.delete(String(id)),
  }
}

/**
 * 记录真实落地的写入次数。完成判定要的是「这一轮有没有写进去」，
 * 不是调用方自报的次数。
 * @param {object} table
 * @returns {object} 同一个表接口，另带 `writes()` 读数与 `resetWrites()`
 */
function countingTable(table) {
  let written = 0
  return {
    ...table,
    put: async (key, value) => {
      await table.put(key, value)
      written++
    },
    delete: async (key) => {
      await table.delete(key)
      written++
    },
    writes: () => written,
    resetWrites: () => { written = 0 },
  }
}

/**
 * @param {{domain: object, now?: () => string, thresholds?: {autoPublishThreshold: number, draftThreshold: number}}} deps
 */
export function createWikiService({ domain, now = () => new Date().toISOString(), thresholds }) {
  const queue = createSerialQueue()
  const materials = createMaterialStore({ table: materialAdapter(domain.table('materials')), now })
  const basesTable = tableAdapter(domain.table('bases'))
  const pagesTable = countingTable(tableAdapter(domain.table('pages')))
  const proposalsTable = countingTable(tableAdapter(domain.table('proposals')))
  const revisionsTable = countingTable(tableAdapter(domain.table('revisions')))
  const logTable = tableAdapter(domain.table('log'))
  // 完成提示：按「知识库 × tab」记录待看数量与色调，点开后写 seenAt。
  const marksTable = tableAdapter(domain.table('marks'))
  const runsTable = tableAdapter(domain.table('runs'))
  const store = createWikiStore({
    pages: pagesTable,
    proposals: proposalsTable,
    revisions: revisionsTable,
    logTable,
    now,
  })
  const canonical = countingTable(tableAdapter(domain.table('canonical')))
  const retrieval = countingTable(tableAdapter(domain.table('retrieval')))
  const coverage = countingTable(tableAdapter(domain.table('coverage')))
  const projectTables = { canonical, retrieval, coverage, proposals: store.proposals }
  const env = {
    ...(thresholds ? { thresholds } : {}),
    pages: store.pages,
    proposals: store.proposals,
    revisions: store.revisions,
    log: store.log,
    now,
    resolveSubject,
    linkSubject,
  }

  /**
   * 把当前抽取的指纹与产物哈希写到原料上。抽取一落地就调用。
   * @param {string} materialId
   * @returns {Promise<object|null>}
   */
  async function stampExtractArtifacts(materialId) {
    const material = materials.get(materialId)
    if (!material) return null
    return materials.mergeArtifacts(materialId, (current) => ({
      ...current,
      extract: { ...extractArtifactsOf(material), legacy: false },
    }))
  }

  /**
   * 给还没有指纹的旧原料盖章，只做一次。盖过的不再改动。
   * @param {string} materialId
   * @returns {Promise<object|null>} 盖章后的原料，或 null
   */
  async function stampLegacy(materialId) {
    const material = materials.get(materialId)
    if (!material) return null
    // 只有仍然对得上当前证据的旧包才允许盖章；对不上就让它保持陈旧，由重挖处理。
    const artifacts = stampLegacyExtract(material, extractBundleMatchesEvidence)
    if (!artifacts) return null
    return materials.mergeArtifacts(materialId, () => artifacts)
  }
  /**
   * 把页面 slug 解析成 canonical 对象 id。
   *
   * 先按编译器产出的 slug 反查（`pageSlugs` 是唯一来源，截断与 `_2` 去重都在里面），
   * 再用对象身份兜底，避免把 slug 字符串本身当成身份。
   * @param {string} slug
   * @param {string|undefined} pageType
   * @param {string} [knowledgeBaseId]
   * @returns {Promise<string|null>}
   */
  async function resolveSubject(slug, pageType, knowledgeBaseId, opts = {}) {
    if (!knowledgeBaseId) return null
    const objects = canonical.entries().map(([, row]) => row)
      .filter((row) => row && row.knowledgeBaseId === knowledgeBaseId)
    const type = pageType ?? (String(slug).startsWith('entity/') ? 'entity'
      : String(slug).startsWith('relation/') ? 'relation' : 'concept')
    // 编译器产出的 slug 表：对每个候选材料算一遍，命中即返回其对象。
    for (const material of scoped(materials.list(), knowledgeBaseId)) {
      const evidence = material?.evidence
      if (!evidence || evidence.kind !== 'db.table') continue
      let slugs
      try {
        slugs = pageSlugs(evidence)
      } catch {
        continue
      }
      if (type === 'entity' && slugs.entity === slug) {
        const table = objects.find((row) => row.kind === 'table' && row.identity?.table === evidence.table)
        if (table) {
          const grounded = objects.filter((row) => row.kind === 'grounding' && row.identity?.techId === table.id)
            .map((row) => objects.find((item) => item.id === row.identity?.bizId))
            .filter((row) => row?.kind === 'entity')
          const unique = [...new Map(grounded.map((row) => [row.id, row])).values()]
          if (unique.length === 1) return unique[0].id
          return table.id
        }
      }
      if (type === 'concept') {
        for (const [column, conceptSlug] of slugs.dictionaries ?? []) {
          if (conceptSlug !== slug) continue
          const hit = objects.find((row) => row.kind === 'column'
            && row.identity?.table === evidence.table && row.identity?.column === column)
          if (hit) return hit.id
        }
      }
      if (type === 'relation') {
        // `relations` 是 key → slug 的映射；按值匹配到的那条关系再按身份取对象。
        const matched = [...(slugs.relations ?? [])].find(([, relationSlugValue]) => relationSlugValue === slug)
        if (!matched) continue
        const [key] = matched
        const [fromTable, fromColumn, toTable, toColumn] = String(key).split('\0')
        const hit = objects.find((row) => row.kind === 'association'
          && row.identity?.fromTable === fromTable && row.identity?.fromColumn === fromColumn
          && row.identity?.toTable === toTable && row.identity?.toColumn === toColumn)
        if (hit) return hit.id
      }
    }
    const wanted = typeof opts?.subjectId === 'string' ? opts.subjectId : ''
    if (wanted && objects.some((row) => row.id === wanted)) return wanted
    const title = String(opts?.title ?? '').trim()
    const byPage = objects.find((row) => row.refs?.pageSlug === slug)
    if (byPage) return byPage.id
    if (title) {
      const refs = new Set((opts?.evidenceRefs ?? []).filter((id) => typeof id === 'string' && id))
      const named = objects.filter((row) => (
        row.kind !== 'table' && row.kind !== 'column'
        && (row.title === title || (row.aliases ?? []).includes(title))
        && (refs.size === 0 || (row.evidenceIds ?? []).some((id) => refs.has(id)))
      ))
      if (named.length === 1) return named[0].id
    }
    return null
  }

  /**
   * 页面写入成功后把 slug 回填到对象上，页面与对象靠字段互指。
   * @param {string} subjectId
   * @param {string} slug
   * @param {string} [knowledgeBaseId]
   */
  async function linkSubject(subjectId, slug, knowledgeBaseId) {
    if (!subjectId) return
    const object = canonical.get(subjectId)
    if (!object) return
    if (object.refs?.pageSlug === slug) return
    await canonical.put(subjectId, { ...object, refs: { ...(object.refs ?? {}), pageSlug: slug } })
  }
  const scoped = (rows, knowledgeBaseId) => knowledgeBaseId ? rows.filter((row) => row.knowledgeBaseId === knowledgeBaseId) : rows
  const listBases = () => basesTable.entries().map(([, value]) => value).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))

  /**
   * 删除知识库附属数据：原料、页面、提议、修订、canonical、retrieval、coverage。
   * 日志没有知识库字段；最后一个知识库删除时再整表清掉。
   * @param {string} knowledgeBaseId
   * @param {Set<number>} [copyIds] 这个库绑定的数据源副本。没有知识库字段、但来自这些副本的原料一并删除。
   */
  async function purgeKnowledgeBaseData(knowledgeBaseId, copyIds = new Set()) {
    const warnings = []
    const step = async (run) => {
      try {
        await run()
      } catch (err) {
        warnings.push(String(err?.message ?? err))
      }
    }
    const ownedKey = `${knowledgeBaseId}\0`
    const materialIds = materials.list().filter((row) => (
      row.knowledgeBaseId === knowledgeBaseId
      || (!row.knowledgeBaseId && copyIds.has(Number(row.datasourceId)))
    )).map((row) => row.id)
    await step(() => materials.removeMany(materialIds))
    await step(() => pagesTable.deleteMany([...pagesTable.entries()].filter(([key, page]) => page?.knowledgeBaseId === knowledgeBaseId || String(key).startsWith(ownedKey)).map(([key]) => key)))
    await step(() => proposalsTable.deleteMany([...proposalsTable.entries()].filter(([, row]) => row?.knowledgeBaseId === knowledgeBaseId).map(([key]) => key)))
    await step(() => revisionsTable.deleteMany([...revisionsTable.entries()].filter(([key, row]) => row?.knowledgeBaseId === knowledgeBaseId || String(key).startsWith(ownedKey)).map(([key]) => key)))
    await step(() => canonical.deleteMany([...canonical.entries()].filter(([, row]) => row?.knowledgeBaseId === knowledgeBaseId).map(([key]) => key)))
    await step(() => retrieval.deleteMany([...retrieval.entries()].filter(([, row]) => row?.knowledgeBaseId === knowledgeBaseId).map(([key]) => key)))
    if (coverage.get(knowledgeBaseId)) await step(() => coverage.delete(knowledgeBaseId))
    return warnings
  }

  /**
   * 启动时删掉没有归属，或归属已不存在的知识库的附属行。
   * 不把这些行收进新的知识库。没有知识库时连日志一起清掉。
   * @returns {Promise<{pages: number, proposals: number, materials: number, canonical: number, retrieval: number, coverage: number, revisions: number, logs: number}>}
   */
  async function reconcileOrphans() {
    await relocateOwnedKeys(pagesTable, revisionsTable)
    const baseIds = new Set(listBases().map((base) => base.id))
    const orphan = (kb) => !kb || !baseIds.has(kb)
    const counts = { pages: 0, proposals: 0, materials: 0, canonical: 0, retrieval: 0, coverage: 0, revisions: 0, logs: 0 }
    for (const item of materials.list().filter((row) => orphan(row.knowledgeBaseId))) {
      await materials.remove(item.id)
      counts.materials++
    }
    for (const [key, page] of pagesTable.entries()) {
      if (!orphan(page?.knowledgeBaseId)) continue
      await pagesTable.delete(key)
      counts.pages++
    }
    for (const [key, proposal] of proposalsTable.entries()) {
      if (!orphan(proposal?.knowledgeBaseId)) continue
      await proposalsTable.delete(key)
      counts.proposals++
    }
    for (const [key, revision] of revisionsTable.entries()) {
      if (!orphan(revision?.knowledgeBaseId)) continue
      await revisionsTable.delete(key)
      counts.revisions++
    }
    for (const [key, row] of canonical.entries()) {
      if (!orphan(row?.knowledgeBaseId)) continue
      await canonical.delete(key)
      counts.canonical++
    }
    for (const [key, row] of retrieval.entries()) {
      if (!orphan(row?.knowledgeBaseId)) continue
      await retrieval.delete(key)
      counts.retrieval++
    }
    for (const [key, row] of coverage.entries()) {
      const kb = row?.knowledgeBaseId ?? key
      if (!orphan(kb)) continue
      await coverage.delete(key)
      counts.coverage++
    }
    for (const [key, row] of coverage.entries()) {
      const kb = row?.knowledgeBaseId ?? key
      if (orphan(kb)) continue
      const items = (row?.items ?? []).filter((item) => !isProcessInterruption(item?.detail))
      const openGaps = countOpenGaps(items)
      if (items.length === (row?.items ?? []).length && row?.stats?.openGaps === openGaps) continue
      await coverage.put(key, {
        ...row,
        items,
        stats: { ...(row?.stats ?? {}), openGaps, updatedAt: now() },
      })
    }
    if (baseIds.size === 0) {
      const keys = logTable.entries().map(([key]) => key)
      if (keys.length > 0) await logTable.deleteMany(keys)
      counts.logs = keys.length
    }
    return counts
  }

  /**
   * 解除绑定：删掉这个副本在本库的原料，以及只引用这些原料的页面、提议和修订。
   * 数据源副本本身由入口在返回后删除。模板不在这里处理。
   * @param {string} id
   * @param {number|string} datasourceId
   */
  async function dropBoundDatasource(id, datasourceId) {
    const current = basesTable.get(id)
    if (!current) throw new Error(`knowledge base ${id} not found`)
    const nextId = Number(datasourceId)
    const gone = materials.list().filter((row) => row.knowledgeBaseId === id && Number(row.datasourceId) === nextId)
    const goneIds = new Set(gone.map((row) => row.id))
    if (goneIds.size > 0) await materials.removeMany([...goneIds])
    const removedSlugs = new Set()
    const pageKeys = []
    for (const [key, page] of pagesTable.entries()) {
      if (page?.knowledgeBaseId !== id) continue
      const sources = [
        ...(Array.isArray(page.published?.sources) ? page.published.sources : []),
        ...(Array.isArray(page.draft?.sources) ? page.draft.sources : []),
      ]
      if (sources.length === 0 || !sources.every((source) => goneIds.has(source))) continue
      pageKeys.push(key)
      removedSlugs.add(page.slug)
    }
    if (pageKeys.length > 0) await pagesTable.deleteMany(pageKeys)
    const proposalKeys = [...proposalsTable.entries()].filter(([, row]) => row?.knowledgeBaseId === id && removedSlugs.has(row.slug)).map(([key]) => key)
    if (proposalKeys.length > 0) await proposalsTable.deleteMany(proposalKeys)
    const revisionKeys = [...revisionsTable.entries()].filter(([, row]) => row?.knowledgeBaseId === id && removedSlugs.has(row.slug)).map(([key]) => key)
    if (revisionKeys.length > 0) await revisionsTable.deleteMany(revisionKeys)
    const scopes = { ...(current.scopes ?? {}) }
    const collects = { ...(current.collects ?? {}) }
    delete scopes[String(nextId)]
    delete collects[String(nextId)]
    return putBase({ datasourceIds: current.datasourceIds.filter((item) => item !== nextId), scopes, collects }, current)
  }
  const ownFlag = (input, current, key) => (
    input != null && Object.prototype.hasOwnProperty.call(input, key) ? input[key] === true : current?.[key] === true
  )
  /** 显式传入才覆盖；改名字时不能把已经绑定的父会话丢掉。 */
  const parentSessionOf = (input, current) => {
    const raw = input != null && Object.prototype.hasOwnProperty.call(input, 'parentSessionId')
      ? input.parentSessionId
      : current?.parentSessionId
    const value = typeof raw === 'string' ? raw.trim() : ''
    return value || undefined
  }
  async function putBase(input, current) {
    const name = String(input?.name ?? current?.name ?? '').trim()
    if (!name || name.length > 80) throw new Error('name is required')
    const description = String(input?.description ?? current?.description ?? '').trim()
    if (description.length > 300) throw new Error('description is too long')
    const datasourceIds = [...new Set((input?.datasourceIds ?? current?.datasourceIds ?? []).map(Number))]
      .filter((id) => Number.isInteger(id) && id > 0)
    const scopes = normalizeScopes(input?.scopes ?? current?.scopes ?? {})
    const collects = normalizeCollects(input?.collects ?? current?.collects ?? {})
    const at = now()
    const record = {
      schemaVersion: 1,
      id: current?.id ?? `kb_${randomBytes(6).toString('hex')}`,
      name,
      description,
      datasourceIds,
      scopes,
      collects,
      createdAt: current?.createdAt ?? at,
      updatedAt: at,
      ...(() => {
        const raw = input != null && Object.prototype.hasOwnProperty.call(input, 'organization')
          ? input.organization
          : current?.organization
        const organization = raw && Array.isArray(raw.claims) ? { claims: raw.claims } : null
        return organization ? { organization } : {}
      })(),
      ...(parentSessionOf(input, current) ? { parentSessionId: parentSessionOf(input, current) } : {}),
      ...(ownFlag(input, current, 'isDefault') ? { isDefault: true } : {}),
      ...(ownFlag(input, current, 'focused') ? { focused: true } : {}),
    }
    await basesTable.put(record.id, record)
    return record
  }
  async function replaceFlag(id, key) {
    const all = listBases()
    const current = all.find((item) => item.id === id)
    if (!current) throw new Error(`knowledge base ${id} not found`)
    let chosen = current
    for (const base of all) {
      const next = base.id === id
      if ((base[key] === true) === next) {
        if (next) chosen = base
        continue
      }
      const saved = await putBase({ [key]: next }, base)
      if (next) chosen = saved
    }
    return chosen
  }
  /**
   * 数据源状态和角标都从已结束的加工记录投影。进行中的记录不参与。
   * @param {string} knowledgeBaseId
   */
  async function projectBase(knowledgeBaseId) {
    const current = basesTable.get(knowledgeBaseId)
    if (!current) return
    const runs = []
    for (const [, value] of runsTable.entries()) {
      if (value?.knowledgeBaseId === knowledgeBaseId && value.status !== 'running') runs.push(value)
    }
    const collects = { ...(current.collects ?? {}) }
    for (const id of current.datasourceIds ?? []) {
      const latest = runs
        .filter((run) => run.kind === 'collect' && run.datasourceId === id)
        .sort((left, right) => String(right.finishedAt).localeCompare(String(left.finishedAt)))[0]
      if (!latest) continue
      const state = latest.status === 'done' || latest.status === 'partial' || latest.status === 'cancelled'
        ? latest.status
        : 'failed'
      collects[String(id)] = {
        state,
        error: state === 'done' ? null : (latest.error ?? null),
        finishedAt: latest.finishedAt,
      }
    }
    await putBase({ collects }, current)
    const rows = marksForRuns(knowledgeBaseId, current.datasourceIds ?? [], runs, now())
    if (rows.length > 0) await putMarkRows(rows)
  }
  async function putMarkRows(rows) {
    const next = rows ?? []
    const baseId = next[0]?.knowledgeBaseId
    const touched = new Set(next.map((row) => row.slot))
    if (baseId) {
      const doomed = []
      for (const [key, value] of marksTable.entries()) {
        if (value?.knowledgeBaseId === baseId && touched.has(value.slot)) doomed.push(key)
      }
      if (doomed.length > 0) await marksTable.deleteMany(doomed)
    }
    for (const row of next) await marksTable.put(row.key, row)
    return next.length
  }
  return {
    store,
    materials,
    /** 投影写入的 canonical / retrieval / coverage 表。测试与诊断直读。 */
    projectTables,
    /** 一条决策的落地（单写者）。evidenceRefs 必须指向已入库原料。 */
    decide(decision, { source = 'pipeline', decisionId = `dec_${Date.now()}`, knowledgeBaseId, runId, stepId: optsStep } = {}) {
      return queue.run(async () => {
        const refs = Array.isArray(decision?.evidenceRefs) ? decision.evidenceRefs : []
        const missing = refs.filter((id) => !materials.get(id))
        if (missing.length > 0) {
          return { outcome: 'rejected', slug: decision?.slug, reason: `unknown evidence refs: ${missing.join(', ')}` }
        }
        const bound = knowledgeBaseId ? { ...env, knowledgeBaseId } : { ...env }
        if (typeof runId === 'string' && runId) {
          bound.stepId = optsStep
          bound.stampBuiltFrom = (row) => builtFromOf(row, runId, (id) => materials.get(id), optsStep)
          bound.archiveDelete = true
          bound.requireSubject = true
          bound.canonicalObject = (id) => canonical.get(id) ?? null
        }
        return await applyDecision(decision, { ...bound, source, decisionId })
      })
    },
    /** 追加一批原料（数据源剖析或问数沉淀）。 */
    async captureAll(inputs) {
      let captured = 0
      let reused = 0
      const ids = []
      for (const input of inputs) {
        const result = await materials.capture(input)
        ids.push(result.id)
        if (result.created) captured++
        else reused++
      }
      return { captured, reused, ids }
    },
    /** 对一批原料运行决策流水线（decide 由调用方注入，通常是模型结构化输出）。 */
    decideMaterials(batch, opts = {}) {
      const bound = opts.knowledgeBaseId ? { ...env, knowledgeBaseId: opts.knowledgeBaseId } : env
      return queue.run(async () => runDecisionBatch(batch, { ...opts, env: bound }))
    },
    /**
     * 确定性技术索引（canonical / retrieval / coverage）。结论页由 wiki_apply_decision 写入。
     * @param {{knowledgeBaseId?: string, materialId?: string, signal?: AbortSignal}} [opts]
     */
    async compile(opts = {}) {
      const knowledgeBaseId = opts.knowledgeBaseId
      const projected = await this.projectTechnical({
        knowledgeBaseId,
        materialId: opts.materialId,
        signal: opts.signal,
      })
      const indexed = new Set((projected.outcomes ?? []).filter((row) => row.outcome === 'projected').map((row) => row.materialId))
      const skipped = materials.list().filter((item) => (
        (!knowledgeBaseId || item.knowledgeBaseId === knowledgeBaseId)
        && item.status === 'captured'
        && !indexed.has(item.id)
      )).length
      return {
        ...projected,
        skipped,
        status: projected.decided ? 'complete' : 'done_partial',
      }
    },
    /** 原料原文与全部断言。正文过长时只内联开头，其余用 readContent。 */
    evidenceBrief(materialId) {
      const material = materials.get(materialId)
      if (!material) throw new Error(`material ${materialId} not found`)
      return buildMaterialBrief(material)
    },
    /**
     * 按偏移续读原料正文。
     * @param {string} materialId
     * @param {number} [offset]
     * @param {number} [limit]
     */
    readContent(materialId, offset, limit) {
      const material = materials.get(materialId)
      if (!material) throw new Error(`material ${materialId} not found`)
      return readMaterialContent(material, offset, limit)
    },
    /**
     * 否决与原文冲突的断言。断言留在原料上，立场改为 rejected，投影会跳过它。
     * @param {string} materialId
     * @param {{key: string, reason: string, locator?: string, quote?: string, sourceType?: string}[]} corrections
     */
    correctAssertions(materialId, corrections) {
      return queue.run(async () => {
        const material = materials.get(materialId)
        if (!material) throw new Error(`material ${materialId} not found`)
        const { assertions, retracted, missing } = retractAssertions(material.assertions, corrections)
        if (missing.length > 0) throw new Error(`unknown assertion keys: ${missing.join(', ')}`)
        if (retracted.length === 0) throw new Error('no assertions retracted')
        await materials.setAssertions(materialId, assertions)
        return { materialId, retracted }
      })
    },
    /** 提交 extract 增量（契约校验后写入）。 */
    commitExtract(materialId, delta) {
      return queue.run(async () => {
        const material = materials.get(materialId)
        if (!material) throw new Error(`material ${materialId} not found`)
        const { bundle, addedNodes, addedLinks } = commitExtractDelta(material, delta ?? {})
        if (delta?.completeness) {
          const refused = refuseCompleteExtract(material, bundle.completeness, { nodes: bundle.nodes, links: bundle.links })
          if (refused) throw new Error(refused)
        }
        await materials.setExtractBundle(materialId, bundle)
        // 抽取产物变了，指纹必须同步，否则投影一直对着旧产物。
        // 结论随这次写入返回，步骤记下的就是落地后的 verdict。
        const stamped = await stampExtractArtifacts(materialId)
        const verdict = stamped?.artifacts?.extract?.verdict
        return {
          materialId,
          addedNodes,
          addedLinks,
          nodes: bundle.nodes.length,
          links: bundle.links.length,
          verdict: verdict === 'complete' || verdict === 'abstain' ? verdict : 'incomplete',
        }
      })
    },
    /**
     * 抽取已经落地后再接受测量。正文改写不走入库折叠，避免把刚封上的结论清掉。
     * @param {string} materialId
     * @param {object[]} relations
     * @param {{keepSeal?: boolean}} [opts]
     */
    acceptExtractRelations(materialId, relations, opts = {}) {
      return queue.run(async () => {
        const material = materials.get(materialId)
        if (!material) throw new Error(`material ${materialId} not found`)
        const next = restampMaterial(material, { ...material.evidence, relations })
        await materials.rewriteEvidence(materialId, next, { unseal: opts.keepSeal !== true })
        return stampExtractArtifacts(materialId)
      })
    },
    /**
     * 编译时把一对测量写回原料。抽取结论作废，等模型重看后再提交。
     * @param {string} materialId
     * @param {object} relation
     */
    recordReviewRelation(materialId, relation) {
      return queue.run(async () => {
        const material = materials.get(materialId)
        if (!material) throw new Error(`material ${materialId} not found`)
        const relations = [...(material.evidence?.relations ?? []).filter((item) => !(
          item?.fromTable === relation.fromTable && item?.fromColumn === relation.fromColumn
          && item?.toTable === relation.toTable && item?.toColumn === relation.toColumn
        )), relation]
        const next = restampMaterial(material, { ...material.evidence, relations })
        await materials.rewriteEvidence(materialId, next, { unseal: true })
        return stampExtractArtifacts(materialId)
      })
    },
    /**
     * 写下这一批跨原料的模块、术语或流程。碰到本批原料的旧主张会被换掉。
     * @param {string} knowledgeBaseId
     * @param {object[]} claims
     * @param {string[]} [batchIds]
     */
    organize(knowledgeBaseId, claims, batchIds = []) {
      return queue.run(async () => {
        const current = basesTable.get(knowledgeBaseId)
        if (!current) throw new Error(`knowledge base ${knowledgeBaseId} not found`)
        const checked = validateOrganizationClaims(claims, (id) => {
          const material = materials.get(id)
          if (!material || material.knowledgeBaseId !== knowledgeBaseId) return null
          return material
        }, batchIds)
        const batch = batchIds.length > 0
          ? batchIds
          : [...new Set(checked.flatMap((claim) => claim.materialIds))]
        const organization = mergeOrganization(current.organization, batch, checked)
        return putBase({ organization }, current)
      })
    },
    /**
     * 对原料写入规则 extract 脚手架（跳过已经收工、且仍与证据一致的结论）。
     * @param {string[]} materialIds
     */
    scaffoldExtract(materialIds) {
      return queue.run(async () => {
        const sealed = []
        const skipped = []
        for (const id of materialIds ?? []) {
          const material = materials.get(id)
          if (!material) continue
          const bundle = buildScaffoldedExtractBundle(material)
          if (!bundle) {
            skipped.push(id)
            continue
          }
          await materials.setExtractBundle(id, bundle)
          await stampLegacy(id)
          sealed.push(id)
        }
        return { sealed, skipped }
      })
    },
    /**
     * 写入这次编译，并只关闭账本里已经关闭的原料代际。
     * 状态和 builtFrom 不在这里另起一本账：builtFrom 在写页时盖上，状态跟这次关闭一起迁移。
     * @param {object} fields
     * @param {string[]} closedIds
     */
    commitCompileRun(fields, closedIds) {
      return queue.run(async () => {
        const run = buildProcessRun(fields)
        await runsTable.put(run.id, run)
        for (const id of closedIds ?? []) {
          const material = materials.get(id)
          const extract = material?.artifacts?.extract
          if (!material || !extract?.fp) continue
          await materials.mergeArtifacts(id, (current) => ({
            ...current,
            closed: { runId: run.id, fp: extract.fp, hash: extract.hash ?? null, outcome: 'closed', at: now() },
          }))
          let current = materials.get(id)
          if (current.status === 'failed') current = await materials.transition(id, 'captured')
          await materials.transition(id, 'decided', { decisionId: `run:${run.id}` })
        }
        if (run.status !== 'running') await projectBase(run.knowledgeBaseId)
        return run
      })
    },
    /**
     * 仅技术索引。不写 wiki 页面。
     * @param {{knowledgeBaseId: string, materialId?: string, signal?: AbortSignal}} opts
     */
    projectTechnical(opts) {
      return queue.run(async () => runProjectTechnical({
        materials,
        projectTables,
        page: (slug, knowledgeBaseId) => store.pages.get(slug, knowledgeBaseId) ?? null,
        proposals: (knowledgeBaseId) => scoped(store.proposals.list(), knowledgeBaseId),
        env,
        recordPageTrace: async () => null,
        stampLegacy,
      }, opts))
    },
    /**
     * 应用 CompileJudgement 列表（契约拒写）。
     * @param {string} knowledgeBaseId
     * @param {object[]} judgements
     */
    applyJudgements(knowledgeBaseId, judgements) {
      return queue.run(async () => applyJudgements(
        projectTables,
        knowledgeBaseId,
        judgements,
        (id) => {
          const material = materials.get(id)
          if (!material || (material.knowledgeBaseId && material.knowledgeBaseId !== knowledgeBaseId)) return null
          return material
        },
      ))
    },
    /**
     * 回填页面 `subjectId` 与对象的 `refs.pageSlug`，并把无法解析的命中记成缺口。
     *
     * 只补字段、不删数据。默认预演，`dryRun: false` 才写库。
     * @param {{knowledgeBaseId?: string, dryRun?: boolean}} [opts]
     * @returns {Promise<object>}
     */
    async backfillIdentity({ knowledgeBaseId, dryRun = true } = {}) {
      const baseId = knowledgeBaseId || this.resolveBase()?.id
      const pages = scoped(store.pages.list(), baseId)
      const objects = canonical.entries().map(([, row]) => row)
        .filter((row) => row && (!baseId || row.knowledgeBaseId === baseId))
      const byId = new Map(objects.map((row) => [row.id, row]))
      const plannedPages = []
      const plannedRefs = []
      for (const page of pages) {
        if (page.subjectId && byId.has(page.subjectId)) continue
        const subjectId = await resolveSubject(page.slug, page.pageType, baseId)
        if (!subjectId) {
          plannedPages.push({ slug: page.slug, subjectId: null })
          continue
        }
        plannedPages.push({ slug: page.slug, subjectId })
        const object = byId.get(subjectId)
        if (object && object.refs?.pageSlug !== page.slug) {
          plannedRefs.push({ objectId: subjectId, pageSlug: page.slug })
        }
      }
      const hits = retrieval.entries().map(([, row]) => row)
        .filter((row) => !baseId || row.knowledgeBaseId === baseId)
      const dangling = hits.filter((hit) => !byId.has(hit.objectId)).map((hit) => hit.objectId)
      const summary = {
        dryRun,
        pagesScanned: pages.length,
        pagesResolved: plannedPages.filter((item) => item.subjectId).length,
        pagesUnresolved: plannedPages.filter((item) => !item.subjectId).length,
        refsMissing: plannedRefs.length,
        danglingHits: dangling.length,
      }
      if (dryRun) return { ...summary, plannedPages, plannedRefs, dangling: [...new Set(dangling)] }

      for (const plan of plannedPages) {
        if (!plan.subjectId) continue
        const page = store.pages.get(plan.slug, baseId)
        if (!page) continue
        await store.pages.put(plan.slug, { ...page, subjectId: plan.subjectId })
      }
      for (const plan of plannedRefs) {
        const object = canonical.get(plan.objectId)
        if (!object) continue
        await canonical.put(plan.objectId, { ...object, refs: { ...(object.refs ?? {}), pageSlug: plan.pageSlug } })
      }
      if (dangling.length > 0) {
        await putCoverageGap(projectTables, baseId, [...new Set(dangling)].map((objectId) => ({
          severity: 'dangling_hit',
          ref: objectId,
          detail: 'retrieval hit has no canonical object',
        })), '__identity__')
      }
      return { ...summary, written: plannedPages.length + plannedRefs.length }
    },
    /**
     * 当前累计写入数。任务开始时取一次，判定时取差值。
     * @returns {number}
     */
    writeMark() {
      return pagesTable.writes() + proposalsTable.writes() + revisionsTable.writes()
        + canonical.writes() + retrieval.writes() + coverage.writes()
    },
    /**
     * 判断一条面板任务是否真的完成。看终态，不看调用次数或模型自述。
     *
     * `task.materials` 是本轮那一批；缺省时只统计这一轮真正有写入的原料，不去推断整库。
     * @param {{kind: 'collect'|'compile', knowledgeBaseId?: string, materials?: object[], writeMark?: number}} task
     * @returns {Promise<{ok: boolean, reasons: string[], detail: object}>}
     */
    async settleTask(task) {
      const knowledgeBaseId = task?.knowledgeBaseId
      const rows = Array.isArray(task?.materials) && task.materials.length > 0
        ? task.materials
        : scoped(materials.list(), knowledgeBaseId).filter((row) => task?.materialIds?.includes(row.id))
      const effectiveWrites = typeof task?.writeMark === 'number'
        ? this.writeMark() - task.writeMark
        : 0
      if (task?.kind === 'compile') {
        return settleRound({
          kind: 'compile',
          materials: rows,
          page: (slug, baseId) => store.pages.get(slug, baseId) ?? null,
          knowledgeBaseId,
          effectiveWrites,
          addressed: task.addressed,
          gaps: task.gaps,
          notedGap: task.notedGap === true,
        })
      }
      return settleRound({
        kind: 'collect',
        materials: rows,
        page: (slug, baseId) => store.pages.get(slug, baseId) ?? null,
        knowledgeBaseId,
      })
    },
    /**
     * 记下这一轮对不齐、或没有定论可对齐的原料。
     * @param {string} knowledgeBaseId
     * @param {string} [detail]
     * @param {string[]} [materialIds]
     */
    recordGap(knowledgeBaseId, detail, materialIds = []) {
      return queue.run(async () => {
        await recordCompileGap(
          projectTables,
          knowledgeBaseId,
          detail || 'compile gap',
          materialIds,
        )
        return { ok: true, materialIds }
      })
    },
    promote(slug, knowledgeBaseId) {
      const bound = knowledgeBaseId ? { ...env, knowledgeBaseId } : env
      return queue.run(async () => promoteDraft(slug, bound))
    },
    revert(slug, version, knowledgeBaseId) {
      const bound = knowledgeBaseId ? { ...env, knowledgeBaseId } : env
      return queue.run(async () => revertTo(slug, version, bound))
    },
    /**
     * 处理提议。接受带 publish 的 review 会落页，并按 objectId 把 canonical/retrieval 的 caliber 升为 accepted。
     * 拒绝不改页面；关联对象保持 proposed，并记 reviewStatus=rejected。
     */
    resolveProposal(id, status) {
      return queue.run(async () => {
        if (!['accepted', 'rejected'].includes(status)) throw new Error('status must be accepted or rejected')
        const cur = store.proposals.get(id)
        if (!cur) throw new Error(`proposal ${id} not found`)
        if (status === 'accepted' && cur.kind === 'review' && cur.publish) {
          const exists = Boolean(store.pages.get(cur.publish.slug, cur.knowledgeBaseId))
          const result = await applyDecision({
            ...cur.publish,
            action: exists ? 'update' : (cur.publish.action || 'new'),
          }, { ...env, knowledgeBaseId: cur.knowledgeBaseId, decisionId: cur.decisionId, source: 'user' })
          if (result.outcome === 'rejected') throw new Error(result.reason || 'review could not be published')
        }
        if (cur.kind === 'review' && typeof cur.objectId === 'string' && cur.objectId) {
          await syncAssociationCaliber(projectTables, cur.objectId, cur.knowledgeBaseId, status)
        }
        await store.proposals.set(id, { status })
        return store.proposals.get(id)
      })
    },
    pages: (knowledgeBaseId) => scoped(store.pages.list(), knowledgeBaseId),
    /**
     * 采集后写入原料链路。lead 为空时只记证据推导；传入 lead 时覆盖模型深挖 span。
     * @param {string[]} materialIds
     * @param {object|null} lead
     * @param {{startedAt?: string, finishedAt?: string}} [window]
     */
    /**
     * 记一次完整加工。流水线在这条记录上，原料和页面只通过 changes 关联。
     * @param {object} fields
     */
    recordRun(fields) {
      return queue.run(async () => {
        const run = buildProcessRun(fields)
        await runsTable.put(run.id, run)
        if (run.status !== 'running') await projectBase(run.knowledgeBaseId)
        return run
      })
    },
    /**
     * 给正在进行的加工追加一步。不在这里投影角标。
     * @param {string} runId
     * @param {object} step
     */
    appendStep(runId, step) {
      return queue.run(async () => {
        const current = runsTable.get(runId)
        if (!current || current.status !== 'running') return null
        const steps = Array.isArray(current.steps) ? current.steps : []
        const stored = {
          id: step.id || uuidv7(),
          seq: steps.length + 1,
          at: new Date().toISOString(),
          pack: step.pack,
          tool: step.tool,
          status: step.status === 'refused' || step.status === 'error' ? step.status : 'ok',
          ...(step.target ? { target: step.target } : {}),
          ...(step.basis ? { basis: step.basis } : {}),
          ...(step.wrote ? { wrote: step.wrote } : {}),
          ...(typeof step.error === 'string' && step.error ? { error: step.error.slice(0, 300) } : {}),
          ...(step.startedAt ? { startedAt: step.startedAt } : {}),
        }
        await runsTable.put(runId, { ...current, steps: [...steps, stored] })
        return stored
      })
    },
    /**
     * 把这次检查的问题列表写进正在跑的记录。续跑提示读这份落盘结果。
     * @param {string} runId
     * @param {object[]} findings
     */
    noteRunFindings(runId, findings) {
      return queue.run(async () => {
        const current = runsTable.get(runId)
        if (!current) return null
        await runsTable.put(runId, { ...current, findings: Array.isArray(findings) ? findings : [] })
        return current
      })
    },
    listRuns(knowledgeBaseId) {
      const rows = []
      for (const [, value] of runsTable.entries()) {
        if (!value) continue
        if (knowledgeBaseId && value.knowledgeBaseId !== knowledgeBaseId) continue
        rows.push(value)
      }
      return rows
    },
    page: (slug, knowledgeBaseId) => store.pages.get(slug, knowledgeBaseId) ?? null,
    proposals: (knowledgeBaseId) => scoped(store.proposals.list(), knowledgeBaseId),
    listMaterials: (knowledgeBaseId) => scoped(materials.list(), knowledgeBaseId),
    removeMaterial: (id) => materials.remove(id),
    async clearMaterials(knowledgeBaseId) {
      const ids = scoped(materials.list(), knowledgeBaseId).map((item) => item.id)
      for (const id of ids) await materials.remove(id)
      return { removed: ids.length }
    },
    revisions: (slug) => store.revisions.list(slug),
    outline: (knowledgeBaseId) => scoped(store.pages.list(), knowledgeBaseId)
      .filter((p) => p.status !== 'archived')
      .map((p) => `- [[${p.slug}]] ${p.title}（${p.pageType}，${p.status}，v${p.version}）`)
      .join('\n'),
    search(query, { limit = 8, includeDrafts = true, knowledgeBaseId } = {}) {
      const terms = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      const hits = scoped(store.pages.list(), knowledgeBaseId).filter((page) => {
        if (page.status === 'archived') return false
        const published = page.published?.body
        const draft = includeDrafts ? page.draft?.body : ''
        const recallable = [published, draft].filter((body) => body && !isEvidenceDocument(body))
        return recallable.length > 0 || (!published && !draft)
      }).map((p) => {
        const published = isEvidenceDocument(p.published?.body) ? '' : (p.published?.body ?? '')
        const draft = includeDrafts && !isEvidenceDocument(p.draft?.body) ? (p.draft?.body ?? '') : ''
        const text = `${p.title}\n${published}\n${draft}`.toLowerCase()
        const score = terms.reduce((n, t) => n + (text.includes(t) ? 1 : 0), 0)
        return { slug: p.slug, title: p.title, status: p.status, score }
      })
      return hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
    },
    /**
     * 知识体系检索：打 RetrievalView（字段/术语/取值/关联/问法…），不是整页词面。
     * @param {string} query
     * @param {{limit?: number, knowledgeBaseId?: string, includeDrafts?: boolean, facets?: string[]}} [opts]
     */
    resolve(query, { limit = 8, knowledgeBaseId, includeDrafts = true, facets } = {}) {
      const baseId = knowledgeBaseId || this.resolveBase().id
      return resolveKnowledge(projectTables, baseId, query, { limit, includeDrafts, facets })
    },
    /**
     * 覆盖清单，并附只读检查结果。
     * @param {string} [knowledgeBaseId]
     * @returns {object}
     */
    coverage(knowledgeBaseId) {
      const baseId = knowledgeBaseId || this.resolveBase().id
      const recorded = coverage.get(baseId) ?? { knowledgeBaseId: baseId, generation: 0, items: [], stats: {} }
      return { ...recorded, lint: this.lint(baseId) }
    },
    canonicalObject(id) {
      return canonical.get(id) ?? null
    },
    listCanonical(knowledgeBaseId) {
      const baseId = knowledgeBaseId || this.resolveBase()?.id
      return canonical.entries().map(([, row]) => row).filter((row) => !baseId || row.knowledgeBaseId === baseId)
    },
    graph: (opts = {}) => graphOverview(store.pages.list(), opts),
    expand: (center, opts = {}) => graphExpand(scoped(store.pages.list(), opts.knowledgeBaseId), center, opts),
    /**
     * 只读检查：死链、身份、指纹、口径。不写库。
     * @param {string} [knowledgeBaseId]
     * @returns {object}
     */
    lint(knowledgeBaseId) {
      // 没有任何知识库时不做归属过滤：调用方（含测试）可能还没建库。
      const baseId = knowledgeBaseId ?? (listBases().length > 0 ? this.resolveBase()?.id : undefined)
      const pages = scoped(store.pages.list(), baseId)
      const hits = projectTables.retrieval.entries()
        .map(([, row]) => row)
        .filter((row) => !baseId || row.knowledgeBaseId === baseId)
      const objects = canonical.entries()
        .map(([, row]) => row)
        .filter((row) => row && (!baseId || row.knowledgeBaseId === baseId))
      const materialRows = scoped(materials.list(), baseId)
      return {
        deadLinks: deadLinks(pages),
        identity: lintIdentity({ pages, hits, canonical: objects }),
        fingerprints: lintFingerprints(materialRows),
        caliber: lintCaliber(hits, (id) => canonical.get(id)),
      }
    },
    bases: {
      list: listBases,
      get: (id) => basesTable.get(id),
      create: (input) => queue.run(async () => {
        const existing = listBases()
        const flags = {}
        if (!existing.some((item) => item.isDefault === true)) flags.isDefault = true
        if (!existing.some((item) => item.focused === true)) flags.focused = true
        return putBase({ ...flags, ...input })
      }),
      update: (id, patch) => queue.run(async () => {
        const current = basesTable.get(id)
        if (!current) throw new Error(`knowledge base ${id} not found`)
        return putBase({ ...current, ...patch, datasourceIds: patch.datasourceIds ?? current.datasourceIds }, current)
      }),
      remove: (id) => queue.run(async () => {
        const current = basesTable.get(id)
        if (!current) throw new Error(`knowledge base ${id} not found`)
        const copyIds = new Set((current.datasourceIds ?? []).map(Number))
        await basesTable.delete(id)
        // 完成提示按知识库记录，没有它就会在删除后留下永远清不掉的角标。
        // 必须 await：否则删除接口先返回，角标在界面上残留一小段时间。
        const orphanMarks = []
        for (const [key, value] of marksTable.entries()) {
          if (value?.knowledgeBaseId === id) orphanMarks.push(key)
        }
        if (orphanMarks.length > 0) await marksTable.deleteMany(orphanMarks)
        const warnings = await purgeKnowledgeBaseData(id, copyIds)
        if (listBases().length === 0) {
          await logTable.deleteMany(logTable.entries().map(([key]) => key))
        }
        return { removed: true, warnings }
      }),
      /**
       * 把知识库上的数据源 id 换成它自己的副本，并带走范围、采集状态和原料。
       * @param {string} id
       * @param {number} fromId
       * @param {number} toId
       */
      rebindDatasource: (id, fromId, toId) => queue.run(async () => {
        const current = basesTable.get(id)
        if (!current) throw new Error(`knowledge base ${id} not found`)
        const previous = Number(fromId)
        const nextId = Number(toId)
        const scopes = { ...(current.scopes ?? {}) }
        const collects = { ...(current.collects ?? {}) }
        if (scopes[String(previous)]) {
          scopes[String(nextId)] = scopes[String(previous)]
          delete scopes[String(previous)]
        }
        if (collects[String(previous)]) {
          collects[String(nextId)] = collects[String(previous)]
          delete collects[String(previous)]
        }
        await materials.retargetDatasource(id, previous, nextId)
        return putBase({
          datasourceIds: current.datasourceIds.map((item) => item === previous ? nextId : item),
          scopes,
          collects,
        }, current)
      }),
      bind: (id, datasourceId) => queue.run(async () => {
        const current = basesTable.get(id)
        if (!current) throw new Error(`knowledge base ${id} not found`)
        const nextId = Number(datasourceId)
        if (!Number.isInteger(nextId) || nextId <= 0) throw new Error('datasourceId is required')
        if (current.datasourceIds.includes(nextId)) return current
        return putBase({ datasourceIds: [...current.datasourceIds, nextId] }, current)
      }),
      unbind: (id, datasourceId) => queue.run(async () => dropBoundDatasource(id, datasourceId)),
      setScope: (id, datasourceId, tables) => queue.run(async () => {
        const current = basesTable.get(id)
        if (!current) throw new Error(`knowledge base ${id} not found`)
        const nextId = Number(datasourceId)
        if (!current.datasourceIds.includes(nextId)) throw new Error('datasource is not bound to this knowledge base')
        const scopes = { ...(current.scopes ?? {}) }
        const next = normalizeScopes({ [String(nextId)]: { tables } })
        if (next[String(nextId)]) scopes[String(nextId)] = next[String(nextId)]
        else delete scopes[String(nextId)]
        return putBase({ scopes }, current)
      }),
      setDefault: (id) => queue.run(() => replaceFlag(id, 'isDefault')),
      setFocus: (id) => queue.run(() => replaceFlag(id, 'focused')),
      noteCollect: (id, datasourceId, status) => queue.run(async () => {
        const current = basesTable.get(id)
        if (!current) throw new Error(`knowledge base ${id} not found`)
        const nextId = Number(datasourceId)
        if (!current.datasourceIds.includes(nextId)) throw new Error('datasource is not bound to this knowledge base')
        const collects = { ...(current.collects ?? {}) }
        collects[String(nextId)] = {
          state: status.state,
          error: status.error ?? null,
          finishedAt: now(),
        }
        return putBase({ collects }, current)
      }),
    },
    /**
     * 完成提示的读写。角标只从这里取数据，不允许别的路径各自维护一份。
     */
    marks: {
      /** 全部记录（含已读），调用方自行过滤。 */
      list: () => marksTable.entries().map(([, value]) => value),
      /**
       * 用一次任务的结果覆盖该知识库对应位置的旧提示。
       * 同一 slot 只有一条有效记录：新一轮任务换掉旧的，用户不会再看到上一轮的数字。
       * @param {Array<object>} rows panel-marks 的 recordsFor 产物
       */
      replace: (rows) => queue.run(() => putMarkRows(rows)),
      /**
       * 清掉一个知识库的全部提示。与 replace([]) 不同，这个真的会删。
       * @param {string} knowledgeBaseId
       */
      clear: (knowledgeBaseId) => queue.run(async () => {
        const keys = []
        for (const [key, value] of marksTable.entries()) {
          if (value?.knowledgeBaseId === knowledgeBaseId) keys.push(key)
        }
        if (keys.length > 0) await marksTable.deleteMany(keys)
        return keys.length
      }),
      /**
       * 把某个位置的提示标记为已看。刷新后依然保持已读。
       * @param {string} knowledgeBaseId
       * @param {string} slot sources|materials|wiki
       */
      seen: (knowledgeBaseId, slot) => queue.run(async () => {
        const key = `${knowledgeBaseId}:${slot}`
        const current = marksTable.get(key)
        if (!current) return null
        // createdAt 为空时用 now() 兜底，否则 seenAt 永远等不上它、角标永远清不掉。
        const next = { ...current, seenAt: current.createdAt ?? now() }
        if (!current.createdAt) next.createdAt = next.seenAt
        await marksTable.put(key, next)
        return next
      }),
    },
    /**
     * 一次采集或编译的结论：角标和数据源状态在同一次队列里写完。
     * 调用方要在任务的 done 兑现之前 await 它，页面醒来时两边都已经落盘。
     * @param {object} snapshot terminalSnapshot
     */
    commitRun(snapshot) {
      const knowledgeBaseId = snapshot?.knowledgeBaseId
      if (!knowledgeBaseId) return Promise.resolve()
      return queue.run(() => projectBase(knowledgeBaseId))
    },
    requireBound(knowledgeBaseId, datasourceId) {
      const base = basesTable.get(knowledgeBaseId)
      if (!base) throw new Error(`knowledge base ${knowledgeBaseId} not found`)
      const id = Number(datasourceId)
      if (!base.datasourceIds.includes(id)) throw new Error('datasource is not bound to this knowledge base')
      return base
    },
    resolveBase(knowledgeBaseId) {
      const all = listBases()
      if (knowledgeBaseId) {
        const found = all.find((item) => item.id === knowledgeBaseId)
        if (!found) throw new Error(`knowledge base ${knowledgeBaseId} not found`)
        return found
      }
      if (all.length === 0) throw new Error('create a knowledge base first')
      return all.find((item) => item.focused) ?? all.find((item) => item.isDefault) ?? all[0]
    },
    /**
     * 不再把无主页面或原料收成知识库。启动清理由 reconcileOrphans 删除这些行。
     */
    adoptLegacy() {
      return queue.run(async () => null)
    },
    /** 启动时清理指向已删除知识库的附属行。 */
    reconcileOrphans: () => queue.run(() => reconcileOrphans()),
  }
}
