/**
 * 按来源拆开的采集工具。每个工具只做一件事。
 * 连接错误交回给 agent，不在这里重试。步骤由工具入口统一记下。
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { pipelineBindingFor, retightenLeadTools } from './pipeline-lead.js'
import { codeMaterial, docMaterial } from './ingest.js'
import { loadablePack } from './tool-packs.js'
import { fenceEntryFor, materialMatchesTable, tableAllowed } from './fence.js'
import { measurementQuote, sampleLimitFor } from './extract-gate.js'
import { restampMaterial } from './material-stamp.js'
import { readNamedDomain } from './read-domain.js'
import { profileNamedColumn } from './profile-column.js'
import { measureCompileLink, withOverlapStats } from './measure-link.js'

const FILE_CAP = 200

/**
 * @param {(def: object) => void} tool
 * @param {{ctx: object}} deps
 */
export function registerSourceTools(tool, { ctx }) {
  const db = (name, description, properties, required, run, concurrencySafe = false) => tool({
    name,
    description,
    properties,
    required,
    concurrencySafe,
    run: (svc, args, exec) => guarded(ctx, svc, exec, 'db', name, run, args),
  })

  db('collect_scan_catalog', '扫一遍目录：库、表名和注释。不采样，不计数。返回这次范围内能看见的目录，供你决定先读哪张表。', {
    knowledgeBaseId: { type: 'string', description: '知识库 id。有采集任务时可省略' },
  }, [], async (svc, _args, task, source) => {
    const ids = collectDatasourceIds(task)
    if (ids.length <= 1) {
      const catalog = await source.scanCatalog(ids[0] ?? task.datasourceId)
      return { ok: true, catalog: clipCatalog(catalog, task.fence) }
    }
    const catalogs = []
    for (const id of ids) {
      catalogs.push({ datasourceId: id, catalog: clipCatalog(await source.scanCatalog(id), task.fence) })
    }
    return { ok: true, catalogs }
  }, true)

  db('collect_read_structure', '读一张表的列、类型、注释、主键、索引和声明的外键，并收成原料。不采样，不计数。行数尚未计数，要全表行数再调用 collect_count_rows。返回这些结构事实，供你判断下一步。', {
    table: { type: 'string', description: '范围内的表名或集合名' },
  }, ['table'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    const produced = await source.readStructure(datasourceIdFor(svc, task, table), [table])
    const incoming = (produced.materials ?? []).map((material) => keepObservedWindows(svc, task, material))
    const stored = await storeMaterials(svc, task, incoming)
    const material = stored.ids?.[0] ? svc.materials.get(stored.ids[0]) : null
    const evidence = material?.evidence ?? produced.materials?.[0]?.evidence ?? {}
    return {
      ok: true,
      table,
      ids: stored.ids,
      comment: evidence.comment ?? null,
      primaryKey: evidence.primaryKey ?? [],
      indexes: evidence.indexes ?? [],
      declaredForeignKeys: evidence.declaredForeignKeys ?? [],
      columns: (evidence.columns ?? []).map((column) => ({
        name: column.name,
        dataType: column.dataType,
        comment: column.comment ?? null,
        role: column.role ?? null,
      })),
    }
  })

  db('collect_count_rows', '数一张表的精确行数，写回已经入库的原料。返回行数和计数时间。', {
    table: { type: 'string', description: '已经读过结构的表名' },
  }, ['table'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    const counts = await source.countRows(datasourceIdFor(svc, task, table), [table])
    const rowCount = countOf(counts, table)
    if (rowCount == null) throw new Error('没有数到这张表')
    const countedAt = new Date().toISOString()
    const updated = await updateEvidence(svc, task, table, (evidence) => ({ ...evidence, rowCount, rowCountKnown: true, countedAt }))
    return { ok: true, table, rowCount, rowCountKnown: true, countedAt, id: updated.id }
  })

  db('collect_sample_table', '采样一张表。省略 limit 时采 200 行。采样窗口只代表这段采样，不把采样行数写成全表行数。返回采样行数、窗口和时间。', {
    table: { type: 'string', description: '已经入库的表名' },
    limit: { type: 'number', description: '采样行数，默认 200，最大 200' },
  }, ['table'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    const limit = sampleLimitFor(args.limit)
    const produced = await source.sampleTable(datasourceIdFor(svc, task, table), table, limit)
    const sampledAt = new Date().toISOString()
    const material = mergeSample(svc, task, produced.material, {
      sampledAt,
      rowCountKnown: produced.rowCountKnown === true,
    })
    const stored = await storeMaterials(svc, task, [material])
    return {
      ok: true,
      table,
      sampleRows: produced.sampleRows,
      sampleMode: produced.sampleMode,
      sampleLimit: produced.sampleLimit,
      truncated: produced.truncated === true,
      rowCount: produced.rowCount,
      rowCountKnown: produced.rowCountKnown === true,
      sampledAt,
      ids: stored.ids,
    }
  })

  db('collect_measure_link', '测一对你点名的列。由你根据结构、注释、样本和列统计决定测哪一对。全表口径返回命中、包含率、反向包含率和 Jaccard；源列不同值没有计全时只返回采样重叠。结果记在原料上，保持待核对，接受与否由你判断。测量后该原料结论过期，需要重新提交抽取。', {
    fromTable: { type: 'string', description: '起点表' },
    fromColumn: { type: 'string', description: '起点列' },
    toTable: { type: 'string', description: '终点表' },
    toColumn: { type: 'string', description: '终点列' },
  }, ['fromTable', 'fromColumn', 'toTable', 'toColumn'], async (svc, args, task, source) => {
    const fromTable = oneTable(task, args.fromTable)
    const toTable = oneTable(task, args.toTable)
    const fromDatasourceId = datasourceIdFor(svc, task, fromTable)
    const toDatasourceId = datasourceIdFor(svc, task, toTable)
    if (fromDatasourceId !== toDatasourceId) {
      if (typeof source.measurePairAcross !== 'function') return { ok: false, reason: 'datasource plugin is not active' }
      return measureCompileLink(svc, source, task.knowledgeBaseId, {
        fromTable,
        fromColumn: args.fromColumn,
        toTable,
        toColumn: args.toColumn,
        fromDatasourceId,
        toDatasourceId,
      })
    }
    const measured = await source.measurePair(fromDatasourceId, {
      fromTable,
      fromColumn: String(args.fromColumn || ''),
      toTable,
      toColumn: String(args.toColumn || ''),
    })
    const sampleSize = Number.isFinite(measured.valueCount) ? measured.valueCount : 0
    if (!(sampleSize > 0)) return { ok: false, reason: '这一对没有可测的非空值' }
    const capped = measured.sample === true
    const relation = withOverlapStats({
      kind: 'directed',
      fromTable,
      fromColumn: measured.fromColumn,
      toTable,
      toColumn: measured.toColumn,
      hits: measured.hits ?? 0,
      distinct: measured.distinct ?? 0,
      sampleSize,
      sourceDistinct: capped ? null : sampleSize,
      targetDistinct: measured.distinct ?? 0,
      capped,
      verdict: 'review',
      caliber: capped ? 'sample' : 'distinct',
    })
    const measuredAt = new Date().toISOString()
    const stamped = { ...relation, measuredAt }
    const updated = await updateEvidence(svc, task, fromTable, (evidence) => ({
      ...evidence,
      relations: [...(evidence.relations ?? []).filter((item) => !samePair(item, stamped)), stamped],
    }))
    return {
      ok: true,
      measured: {
        ...measured,
        sampleSize,
        sourceDistinct: relation.sourceDistinct,
        targetDistinct: relation.targetDistinct,
        capped,
        containment: relation.containment ?? null,
        reverseContainment: relation.reverseContainment ?? null,
        jaccard: relation.jaccard ?? null,
        measuredAt,
      },
      id: updated.id,
      reseal: true,
      note: '结论已过期，需要重新提交',
      quote: measurementQuote(stamped),
    }
  })

  db('collect_profile_column', '点名统计一列的全表或全集合指标：非空行数、不同值、空值率和区分度。不列举取值。采样窗口只代表这段采样；样本里没有非空取值时，用这次统计确认这一列是否真有值。由你决定统计哪一列。统计后该原料结论过期，需要重新提交抽取。', {
    table: { type: 'string', description: '已经入库的表名' },
    column: { type: 'string', description: '要点名统计的列' },
  }, ['table', 'column'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    return profileNamedColumn(svc, source, task.knowledgeBaseId, { table, column: args.column, datasourceId: datasourceIdFor(svc, task, table) })
  })

  db('collect_read_domain', '点名读取一列。能列举的列写下全表或全集合不同值；不能列举的列只留下全表非空计数，不写取值清单。由你决定读哪一列。返回口径、是否列举和值域时间。读取后该原料结论过期，需要重新提交抽取。', {
    table: { type: 'string', description: '已经入库的表名' },
    column: { type: 'string', description: '要点名读取的列' },
  }, ['table', 'column'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    return readNamedDomain(svc, source, task.knowledgeBaseId, { table, column: args.column, datasourceId: datasourceIdFor(svc, task, table) })
  })

  db('collect_pass_table', '范围里的表读失败，或目录里已经没有这张表时，写下原因。表还在且读得开时不能用它跳过。', {
    table: { type: 'string', description: '范围内读失败或已经不在目录里的表名' },
    reason: { type: 'string', description: '读失败或表已不在目录里的原因' },
  }, ['table', 'reason'], async (svc, args, task, source) => {
    const table = String(args.table || '').trim()
    const reason = String(args.reason || '').trim()
    if (!table) throw new Error('要给出表名')
    if (!reason) throw new Error('要写明读失败的原因')
    if (!tableAllowed(task.fence, table)) throw new Error(`这张表不在这次范围内：${table}`)
    const entry = fenceEntryFor(task.fence, table) ?? table
    const catalog = await source.scanCatalog(datasourceIdFor(svc, task, table))
    const listed = catalogTables(catalog)
    const present = listed.some((name) => fenceEntryFor(task.fence, name) === entry || name === entry || name === table)
    if (!present) return { ok: true, table: entry, passed: true, reason, gone: true }
    try {
      await source.readStructure(task.datasourceId, [entry])
    } catch (err) {
      return { ok: true, table: entry, passed: true, reason: reason || String(err?.message ?? err) }
    }
    return { ok: false, reason: '这张表还在，也读得开，不能跳过' }
  })

  tool({
    name: 'collect_load_pack',
    description: '在这次采集里再加载源码或文档工具。不能加载别的库引擎。',
    properties: { pack: { type: 'string', description: 'code 或 doc' } },
    required: ['pack'],
    run: async (svc, args, exec) => {
      const task = collectTask(exec)
      if (!task) return { ok: false, reason: '没有正在进行的采集' }
      const loaded = loadablePack(task.engine, String(args.pack || ''))
      if (!loaded) return { ok: false, reason: '这个包不在这次采集的范围内' }
      const previousAllow = [...(task.toolAllow ?? [])]
      const nextAllow = [...new Set([...previousAllow, ...loaded.tools])]
      const replaced = retightenLeadTools(exec?.agent, nextAllow, previousAllow)
      if (!replaced.ok) return { ok: false, reason: replaced.reason }
      if (!(task.packs ?? []).includes(loaded.id)) task.packs = [...(task.packs ?? []), loaded.id]
      task.toolAllow = nextAllow
      return { ok: true, pack: loaded.id, tools: task.toolAllow }
    },
  })

  tool({
    name: 'collect_list_files',
    description: '列出目录里的文件名。跳过依赖和隐藏目录。最多 200 个。',
    properties: { root: { type: 'string', description: '相对工作目录的路径，缺省为工作目录' } },
    concurrencySafe: true,
    run: async (svc, args, exec) => fileTool(svc, exec, 'collect_list_files', async (root) => {
      const files = []
      await walk(root, root, files)
      return { ok: true, root, files }
    }, args),
  })

  tool({
    name: 'collect_read_file',
    description: '读一个文件的一段文本。quote 必须从这里抄。',
    properties: {
      file: { type: 'string', description: '相对这次工作目录的文件路径' },
      offset: { type: 'number', description: '起始字符偏移，从 0 开始' },
      limit: { type: 'number', description: '最多读取的字符数，默认 4000，最大 8000' },
    },
    required: ['file'],
    run: async (svc, args, exec) => fileTool(svc, exec, 'collect_read_file', async (root) => {
      const file = path.resolve(root, String(args.file || ''))
      if (!file.startsWith(root)) return { ok: false, reason: '文件不在这次工作目录里' }
      const text = await readFile(file, 'utf8')
      const offset = Math.max(Number(args.offset) || 0, 0)
      const limit = Math.min(Math.max(Number(args.limit) || 4000, 1), 8000)
      const slice = text.slice(offset, offset + limit)
      const task = collectTask(exec)
      if (task) rememberRead(task, path.relative(root, file), slice)
      return { ok: true, file: path.relative(root, file), text: slice, offset, length: text.length }
    }, args),
  })

  tool({
    name: 'collect_commit_code',
    description: '把已经读过的代码收成原料。正文里没有的迁移和接口不要写进证据。',
    properties: {
      evidence: { type: 'object', additionalProperties: true, description: '已经读过的代码证据。kind 为 code.module' },
      sourceRef: { type: 'string', description: '来源引用，默认 code:<module>' },
    },
    required: ['evidence'],
    run: (svc, args, exec) => commitPack(svc, exec, 'code', args, () => codeMaterial(args.evidence, {
      knowledgeBaseId: collectTask(exec)?.knowledgeBaseId,
      sourceRef: args.sourceRef,
    })),
  })

  tool({
    name: 'collect_commit_doc',
    description: '把已经读过的文档收成原料。应当和建议只作为意图，不作为表或接口存在的证据。',
    properties: {
      evidence: { type: 'object', additionalProperties: true, description: '已经读过的文档证据。kind 为 doc.artifact' },
      sourceRef: { type: 'string', description: '来源引用，默认 doc:<docUri>' },
    },
    required: ['evidence'],
    run: (svc, args, exec) => commitPack(svc, exec, 'doc', args, () => docMaterial(args.evidence, {
      knowledgeBaseId: collectTask(exec)?.knowledgeBaseId,
      sourceRef: args.sourceRef,
    })),
  })
}

async function guarded(ctx, svc, exec, _kind, toolName, run, args) {
  const task = collectTask(exec)
  if (!task) return { ok: false, reason: '没有正在进行的采集' }
  const loaded = ['mysql', 'postgresql', 'mongodb'].some((name) => (task.packs ?? []).includes(name))
  if (!loaded) {
    return { ok: false, reason: '当前来源没有加载这个工具' }
  }
  const source = ctx.get('localDatasource')
  if (!source) return { ok: false, reason: 'datasource plugin is not active' }
  try {
    return await run(svc, args, task, source)
  } catch (err) {
    return { ok: false, failed: true, reason: String(err?.message ?? err) }
  }
}

function collectTask(exec) {
  const task = pipelineBindingFor(exec?.agent)?.task
  if (!task?.runId || task.kind !== 'collect') return null
  return task
}

function collectDatasourceIds(task) {
  if (Array.isArray(task?.datasourceIds) && task.datasourceIds.length) {
    return task.datasourceIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)
  }
  const id = Number(task?.datasourceId)
  return Number.isInteger(id) && id > 0 ? [id] : []
}

function datasourceIdFor(svc, task, table) {
  const ids = collectDatasourceIds(task)
  if (ids.length <= 1) return ids[0] ?? task.datasourceId
  const hits = svc.listMaterials(task.knowledgeBaseId).filter((row) => ids.includes(Number(row.datasourceId)) && materialMatchesTable(row, table, task.fence))
  if (hits.length === 1) return Number(hits[0].datasourceId)
  if (hits.length === 0) throw new Error(`这张表还没有入库：${table}`)
  throw new Error(`表名不唯一：${table}`)
}

function oneTable(task, name) {
  const table = String(name || '').trim()
  if (!table) throw new Error('要给出表名')
  if (!tableAllowed(task.fence, table)) throw new Error(`这张表不在这次范围内：${table}`)
  return fenceEntryFor(task.fence, table) ?? table
}

async function storeMaterials(svc, task, materials) {
  const stored = await svc.captureAll((materials ?? []).map((item) => ({ ...item, knowledgeBaseId: task.knowledgeBaseId })))
  if (stored.ids?.length && typeof svc.scaffoldExtract === 'function') await svc.scaffoldExtract(stored.ids)
  return stored
}

function keepObservedWindows(svc, task, material) {
  if (!material?.sourceRef) return material
  const existing = svc.listMaterials(task.knowledgeBaseId).find((row) => row.sourceRef === material.sourceRef)
  if (!existing?.evidence || !material.evidence) return material
  const oldNames = (existing.evidence.columns ?? []).map((column) => column.name).slice().sort().join('\0')
  const newNames = (material.evidence.columns ?? []).map((column) => column.name).slice().sort().join('\0')
  if (!oldNames || oldNames !== newNames) return material
  const observed = Number(existing.evidence.sampleRows) > 0 || existing.evidence.rowCountKnown === true
  if (!observed) return material
  const columns = (material.evidence.columns ?? []).map((column) => {
    const prior = (existing.evidence.columns ?? []).find((item) => item.name === column.name)
    if (!prior) return column
    return {
      ...column,
      nullCount: prior.nullCount,
      nonNullCount: prior.nonNullCount,
      distinctCount: prior.distinctCount,
      distinctApprox: prior.distinctApprox,
      nullRate: prior.nullRate,
      cardinality: prior.cardinality,
      selectivity: prior.selectivity,
      domain: prior.domain?.caliber === 'distinct' ? prior.domain : (prior.domain ?? column.domain),
      dictionary: prior.dictionary ?? column.dictionary,
      sampleRows: prior.sampleRows ?? column.sampleRows,
      ...(prior.domainAt ? { domainAt: prior.domainAt } : {}),
      ...(prior.profile?.caliber === 'distinct' ? { profile: prior.profile, profileAt: prior.profileAt } : {}),
    }
  })
  const evidence = {
    ...material.evidence,
    columns,
    rowCount: existing.evidence.rowCountKnown === true ? existing.evidence.rowCount : material.evidence.rowCount,
    rowCountKnown: existing.evidence.rowCountKnown === true,
    ...(existing.evidence.countedAt ? { countedAt: existing.evidence.countedAt } : {}),
    ...(existing.evidence.sampledAt ? { sampledAt: existing.evidence.sampledAt } : {}),
    ...(existing.evidence.sampleRows != null ? { sampleRows: existing.evidence.sampleRows } : {}),
    ...(existing.evidence.sampleMode ? { sampleMode: existing.evidence.sampleMode } : {}),
    ...(existing.evidence.sampleLimit != null ? { sampleLimit: existing.evidence.sampleLimit } : {}),
    ...(existing.evidence.sampleTruncated != null ? { sampleTruncated: existing.evidence.sampleTruncated } : {}),
    ...(existing.evidence.domainAt ? { domainAt: existing.evidence.domainAt } : {}),
    ...(existing.evidence.profileAt ? { profileAt: existing.evidence.profileAt } : {}),
    relations: existing.evidence.relations ?? material.evidence.relations ?? [],
  }
  return restampMaterial(material, evidence)
}

function mergeSample(svc, task, material, stamp) {
  if (!material) throw new Error('没有采样结果')
  const existing = svc.listMaterials(task.knowledgeBaseId).find((row) => row.sourceRef === material.sourceRef)
  const evidence = { ...(material.evidence ?? {}), sampledAt: stamp.sampledAt }
  if (existing?.evidence?.countedAt) evidence.countedAt = existing.evidence.countedAt
  else if (stamp.rowCountKnown) evidence.countedAt = stamp.sampledAt
  if (existing?.evidence?.relations?.length) evidence.relations = existing.evidence.relations
  if (existing?.evidence?.domainAt) evidence.domainAt = existing.evidence.domainAt
  if (existing?.evidence?.profileAt) evidence.profileAt = existing.evidence.profileAt
  if (Array.isArray(evidence.columns) && Array.isArray(existing?.evidence?.columns)) {
    evidence.columns = evidence.columns.map((column) => {
      const prior = existing.evidence.columns.find((item) => item.name === column.name)
      if (!prior) return column
      const kept = { ...column }
      if (prior.domain?.caliber === 'distinct') {
        kept.domain = prior.domain
        kept.domainAt = prior.domainAt
        kept.distinctCount = prior.distinctCount
        kept.distinctApprox = prior.distinctApprox
      }
      if (prior.profile?.caliber === 'distinct') {
        kept.profile = prior.profile
        kept.profileAt = prior.profileAt
      }
      return kept
    })
  }
  if (Array.isArray(evidence.columns) && evidence.columns.length > 0) return restamp(material, evidence)
  return { ...material, evidence }
}

async function updateEvidence(svc, task, table, patch) {
  const datasourceId = datasourceIdFor(svc, task, table)
  const rows = svc.listMaterials(task.knowledgeBaseId).filter((row) => row.datasourceId === datasourceId)
  const hits = rows.filter((row) => materialMatchesTable(row, table, task.fence))
  const existing = hits.length === 1 ? hits[0] : hits.find((row) => row.sourceRef === `db:ds${datasourceId}/${table}`) ?? null
  if (!existing?.evidence) throw new Error('先读这张表的结构，再计数或测关联')
  const next = restamp(existing, patch(existing.evidence))
  const stored = await storeMaterials(svc, task, [next])
  return { id: stored.ids[0] }
}

function restamp(material, evidence) {
  return restampMaterial(material, evidence)
}

function countOf(counts, table) {
  if (!counts || typeof counts !== 'object') return null
  if (Number.isFinite(counts[table])) return counts[table]
  const label = table.includes('.') ? table.split('.').pop() : table
  for (const [key, value] of Object.entries(counts)) {
    if (key === table || key.endsWith(`.${label}`) || key === label) {
      const count = Number(value)
      return Number.isFinite(count) ? count : null
    }
  }
  return null
}

function samePair(left, right) {
  return left?.fromTable === right.fromTable && left?.fromColumn === right.fromColumn
    && left?.toTable === right.toTable && left?.toColumn === right.toColumn
}

function clipCatalog(catalog, fence) {
  if (!catalog || !Array.isArray(fence) || fence.length === 0) return catalog
  const groups = (catalog.groups ?? []).map((group) => ({
    ...group,
    tables: (group.tables ?? []).filter((table) => tableAllowed(fence, table.id) || tableAllowed(fence, table.label)),
  })).filter((group) => group.tables.length > 0)
  return { ...catalog, groups }
}

async function fileTool(svc, exec, toolName, run, args) {
  const task = collectTask(exec)
  if (!task) return { ok: false, reason: '没有正在进行的采集' }
  const pack = (task.packs ?? []).includes('code') ? 'code' : (task.packs ?? []).includes('doc') ? 'doc' : null
  if (!pack) return { ok: false, reason: '先加载源码或文档工具包' }
  const root = workRoot(task, args?.root)
  try {
    return await run(root)
  } catch (err) {
    return { ok: false, failed: true, reason: String(err?.message ?? err) }
  }
}

async function commitPack(svc, exec, pack, args, build) {
  const task = collectTask(exec)
  if (!task?.runId) return { ok: false, reason: '代码和文档要在采集里入库' }
  if (!(task.packs ?? []).includes(pack)) return { ok: false, reason: '先加载这个工具包' }
  try {
    const material = build()
    const unread = unreadCommit(task, material, args)
    if (unread) return { ok: false, reason: unread }
    const stored = await svc.captureAll([material])
    if (stored.ids?.length && typeof svc.scaffoldExtract === 'function') await svc.scaffoldExtract(stored.ids)
    return { ok: true, ids: stored.ids }
  } catch (err) {
    return { ok: false, failed: true, reason: String(err?.message ?? err) }
  }
}

function rememberRead(task, file, text) {
  const key = String(file || '')
  if (!key) return
  const prev = task.reads?.[key] ?? ''
  task.reads = { ...(task.reads ?? {}), [key]: prev ? `${prev}\n${text}` : String(text ?? '') }
}

function unreadCommit(task, material, args) {
  const reads = task.reads ?? {}
  const paths = Object.keys(reads)
  if (paths.length === 0) return '先读过这个文件，再提交'
  const pathHint = String(args?.evidence?.path || args?.evidence?.docUri || args?.sourceRef || material?.sourceRef || '')
  const matched = paths.filter((file) => !pathHint || pathHint.includes(file) || file.includes(pathHint) || material.sourceRef?.includes(file))
  if (pathHint && matched.length === 0) return '先读过这个文件，再提交'
  const pool = matched.map((file) => reads[file]).join('\n')
  const quotes = quotesIn(material)
  if (quotes.length === 0) {
    const hit = matched.some((file) => String(material.content ?? '').includes(String(reads[file] ?? '').slice(0, 40)))
    if (!hit) return '提交的正文必须对上这次读过的原文'
    return null
  }
  if (quotes.some((quote) => !pool.includes(quote))) return '提交的 quote 必须是这次读过的原文'
  return null
}

function quotesIn(material) {
  const quotes = []
  const evidence = material?.evidence ?? {}
  for (const key of ['enums', 'mappings', 'flows', 'apis', 'definitions', 'processes', 'policies', 'scenarios']) {
    for (const item of evidence[key] ?? []) {
      if (typeof item?.quote === 'string' && item.quote) quotes.push(item.quote)
      if (typeof item?.sourceQuote === 'string' && item.sourceQuote) quotes.push(item.sourceQuote)
    }
  }
  return quotes
}

function catalogTables(catalog) {
  const names = []
  for (const group of catalog?.groups ?? []) {
    for (const table of group.tables ?? []) {
      if (table?.id) names.push(table.id)
      if (table?.label) names.push(table.label)
    }
  }
  return names
}

function workRoot(task, requested) {
  const cwd = typeof task.parentCwd === 'string' && task.parentCwd ? task.parentCwd : process.cwd()
  const root = path.resolve(cwd, typeof requested === 'string' ? requested : '.')
  const base = path.resolve(cwd)
  if (root !== base && !root.startsWith(`${base}${path.sep}`)) throw new Error('目录不在这次工作目录里')
  return root
}

async function walk(root, dir, files) {
  if (files.length >= FILE_CAP) return
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (files.length >= FILE_CAP) return
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) await walk(root, full, files)
    else files.push(path.relative(root, full))
  }
}
