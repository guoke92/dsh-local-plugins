/**
 * 按来源拆开的采集工具。每个工具只做一件事，并把这一步记到当前采集上。
 * 连接错误交回给 agent，不在这里重试。
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildDbAssertions, renderDbTable } from '@local/contracts'
import { pipelineBindingFor, retightenLeadTools } from './pipeline-lead.js'
import { codeMaterial, docMaterial } from './ingest.js'
import { loadablePack } from './tool-packs.js'
import { recordStep } from './run-ledger.js'

const SAMPLE_CAP = 200
const FILE_CAP = 200

/**
 * @param {(def: object) => void} tool
 * @param {{ctx: object}} deps
 */
export function registerSourceTools(tool, { ctx }) {
  const db = (name, description, properties, required, run) => tool({
    name,
    description,
    properties,
    required,
    run: (svc, args, exec) => guarded(ctx, svc, exec, 'db', name, run, args),
  })

  db('collect_scan_catalog', '扫一遍目录：库、表名和注释。不采样，不计数。', {
    knowledgeBaseId: { type: 'string' },
  }, [], async (svc, _args, task, source) => {
    const catalog = await source.scanCatalog(task.datasourceId)
    return { ok: true, catalog: clipCatalog(catalog, task.fence) }
  })

  db('collect_read_structure', '读一张表的列、主键、索引和声明的外键，并收成原料。不采样，不计数。行数尚未计数，要全表行数再调用 collect_count_rows。', {
    table: { type: 'string' },
  }, ['table'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    const produced = await source.readStructure(task.datasourceId, [table])
    const stored = await storeMaterials(svc, task, produced.materials ?? [])
    return { ok: true, table, ids: stored.ids }
  })

  db('collect_count_rows', '数一张表的精确行数，写回已经入库的原料。', {
    table: { type: 'string' },
  }, ['table'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    const counts = await source.countRows(task.datasourceId, [table])
    const rowCount = countOf(counts, table)
    if (rowCount == null) throw new Error('没有数到这张表')
    const updated = await updateEvidence(svc, task, table, (evidence) => ({ ...evidence, rowCount, rowCountKnown: true }))
    return { ok: true, table, rowCount, rowCountKnown: true, id: updated.id }
  })

  db('collect_sample_table', '采样一张表。默认最多 200 行。到了上限只代表这段采样，不把采样行数写成全表行数。', {
    table: { type: 'string' },
    limit: { type: 'number' },
  }, ['table'], async (svc, args, task, source) => {
    const table = oneTable(task, args.table)
    const limit = Math.min(Math.max(Number(args.limit) || 100, 1), SAMPLE_CAP)
    const produced = await source.sampleTable(task.datasourceId, table, limit)
    const material = mergeRelations(svc, task, produced.material)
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
      ids: stored.ids,
    }
  })

  db('collect_measure_link', '测一对你点名的列。结果记在原料上，不因此写成外键结论。', {
    fromTable: { type: 'string' },
    fromColumn: { type: 'string' },
    toTable: { type: 'string' },
    toColumn: { type: 'string' },
  }, ['fromTable', 'fromColumn', 'toTable', 'toColumn'], async (svc, args, task, source) => {
    const fromTable = oneTable(task, args.fromTable)
    const toTable = oneTable(task, args.toTable)
    const measured = await source.measurePair(task.datasourceId, {
      fromTable,
      fromColumn: String(args.fromColumn || ''),
      toTable,
      toColumn: String(args.toColumn || ''),
    })
    const relation = {
      kind: 'directed',
      fromTable,
      fromColumn: measured.fromColumn,
      toTable,
      toColumn: measured.toColumn,
      hits: measured.hits ?? 0,
      distinct: measured.distinct ?? 0,
      verdict: 'review',
    }
    const updated = await updateEvidence(svc, task, fromTable, (evidence) => ({
      ...evidence,
      relations: [...(evidence.relations ?? []).filter((item) => !samePair(item, relation)), relation],
    }))
    return { ok: true, measured, id: updated.id }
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
      if (!loaded) {
        await recordStep(svc, task, {
          pack: 'process', tool: 'collect_load_pack', status: 'refused',
          target: { kind: 'pack', ref: String(args.pack || 'unknown') },
          error: '这个包不在这次采集的范围内',
        })
        return { ok: false, reason: '这个包不在这次采集的范围内' }
      }
      const previousAllow = [...(task.toolAllow ?? [])]
      const nextAllow = [...new Set([...previousAllow, ...loaded.tools])]
      const replaced = retightenLeadTools(exec?.agent, nextAllow, previousAllow)
      if (!replaced.ok) {
        await recordStep(svc, task, {
          pack: 'process', tool: 'collect_load_pack', status: 'refused',
          target: { kind: 'pack', ref: loaded.id },
          error: replaced.reason,
        })
        return { ok: false, reason: replaced.reason }
      }
      if (!(task.packs ?? []).includes(loaded.id)) task.packs = [...(task.packs ?? []), loaded.id]
      task.toolAllow = nextAllow
      await recordStep(svc, task, {
        pack: 'process', tool: 'collect_load_pack', status: 'ok',
        target: { kind: 'pack', ref: loaded.id },
        wrote: { kind: 'pack', ref: loaded.id },
      })
      return { ok: true, pack: loaded.id, tools: task.toolAllow }
    },
  })

  tool({
    name: 'collect_list_files',
    description: '列出目录里的文件名。跳过依赖和隐藏目录。最多 200 个。',
    properties: { root: { type: 'string', description: '相对工作目录的路径，缺省为工作目录' } },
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
      file: { type: 'string' },
      offset: { type: 'number' },
      limit: { type: 'number' },
    },
    required: ['file'],
    run: async (svc, args, exec) => fileTool(svc, exec, 'collect_read_file', async (root) => {
      const file = path.resolve(root, String(args.file || ''))
      if (!file.startsWith(root)) return { ok: false, reason: '文件不在这次工作目录里' }
      const text = await readFile(file, 'utf8')
      const offset = Math.max(Number(args.offset) || 0, 0)
      const limit = Math.min(Math.max(Number(args.limit) || 4000, 1), 8000)
      return { ok: true, file: path.relative(root, file), text: text.slice(offset, offset + limit), offset, length: text.length }
    }, args),
  })

  tool({
    name: 'collect_commit_code',
    description: '把已经读过的代码收成原料。正文里没有的迁移和接口不要写进证据。',
    properties: { evidence: { type: 'object' }, sourceRef: { type: 'string' } },
    required: ['evidence'],
    run: (svc, args, exec) => commitPack(svc, exec, 'code', () => codeMaterial(args.evidence, {
      knowledgeBaseId: collectTask(exec)?.knowledgeBaseId,
      sourceRef: args.sourceRef,
    })),
  })

  tool({
    name: 'collect_commit_doc',
    description: '把已经读过的文档收成原料。应当和建议只作为意图，不作为表或接口存在的证据。',
    properties: { evidence: { type: 'object' }, sourceRef: { type: 'string' } },
    required: ['evidence'],
    run: (svc, args, exec) => commitPack(svc, exec, 'doc', () => docMaterial(args.evidence, {
      knowledgeBaseId: collectTask(exec)?.knowledgeBaseId,
      sourceRef: args.sourceRef,
    })),
  })
}

async function guarded(ctx, svc, exec, _kind, toolName, run, args) {
  const task = collectTask(exec)
  if (!task) return { ok: false, reason: '没有正在进行的采集' }
  const pack = enginePack(task.engine)
  if (!pack || !(task.packs ?? []).includes(pack)) {
    await recordStep(svc, task, {
      pack: pack || 'process', tool: toolName, status: 'refused',
      target: { kind: 'datasource', ref: `ds:${task.datasourceId}` },
      error: '当前来源没有加载这个工具',
    })
    return { ok: false, reason: '当前来源没有加载这个工具' }
  }
  const source = ctx.get('localDatasource')
  if (!source) return { ok: false, reason: 'datasource plugin is not active' }
  try {
    const result = await run(svc, args, task, source)
    await recordStep(svc, task, {
      pack, tool: toolName, status: 'ok',
      target: { kind: 'datasource', ref: targetRef(task, args, result) },
      wrote: stepWrote(result),
    })
    return result
  } catch (err) {
    const message = String(err?.message ?? err)
    await recordStep(svc, task, {
      pack, tool: toolName, status: 'error',
      target: { kind: 'datasource', ref: targetRef(task, args) },
      error: message,
    })
    return { ok: false, reason: message }
  }
}

function collectTask(exec) {
  const task = pipelineBindingFor(exec?.agent)?.task
  if (!task?.runId || task.kind !== 'collect') return null
  return task
}

function enginePack(engine) {
  if (engine === 'mysql' || engine === 'postgresql' || engine === 'mongodb') return engine
  return null
}

function oneTable(task, name) {
  const table = String(name || '').trim()
  if (!table) throw new Error('要给出表名')
  if (!tableAllowed(task.fence, table)) throw new Error(`这张表不在这次范围内：${table}`)
  return table
}

function tableAllowed(fence, name) {
  if (!Array.isArray(fence) || fence.length === 0) return true
  const label = name.includes('.') ? name.split('.').pop() : name
  return fence.includes(name) || fence.includes(label)
}

function targetRef(task, args, result) {
  if (result?.id) return result.id
  if (result?.ids?.[0]) return result.ids[0]
  if (args?.table) return `db:ds${task.datasourceId}/${args.table}`
  if (args?.fromTable) return `db:ds${task.datasourceId}/${args.fromTable}`
  return `ds:${task.datasourceId}`
}

async function storeMaterials(svc, task, materials) {
  const stored = await svc.captureAll((materials ?? []).map((item) => ({ ...item, knowledgeBaseId: task.knowledgeBaseId })))
  if (stored.ids?.length && typeof svc.scaffoldExtract === 'function') await svc.scaffoldExtract(stored.ids)
  return stored
}

function mergeRelations(svc, task, material) {
  if (!material) throw new Error('没有采样结果')
  const existing = svc.listMaterials(task.knowledgeBaseId).find((row) => row.sourceRef === material.sourceRef)
  if (!existing?.evidence?.relations?.length) return material
  return restamp(material, { ...material.evidence, relations: existing.evidence.relations })
}

async function updateEvidence(svc, task, table, patch) {
  const sourceRef = `db:ds${task.datasourceId}/${table}`
  const label = table.includes('.') ? table.split('.').pop() : table
  const existing = svc.listMaterials(task.knowledgeBaseId).find((row) => row.sourceRef === sourceRef || row.sourceRef?.endsWith(`/${label}`))
  if (!existing?.evidence) throw new Error('先读这张表的结构，再计数或测关联')
  const next = restamp(existing, patch(existing.evidence))
  const stored = await storeMaterials(svc, task, [next])
  return { id: stored.ids[0] }
}

function restamp(material, evidence) {
  const built = buildDbAssertions(evidence)
  return {
    sourceType: 'db',
    sourceRef: material.sourceRef,
    datasourceId: material.datasourceId,
    content: renderDbTable(evidence),
    evidence,
    emphasis: built.emphasis,
    assertions: built.assertions,
    structureHash: built.structureHash,
    profileHash: built.profileHash,
  }
}

function stepWrote(result) {
  const ref = result?.ids?.[0] || result?.id
  if (!ref) return undefined
  const wrote = { kind: 'material', ref }
  if (Number.isFinite(result.sampleRows)) {
    wrote.sampleRows = result.sampleRows
    wrote.sampleLimit = result.sampleLimit
    wrote.truncated = result.truncated === true
  }
  if (result.rowCountKnown === false) wrote.rowCountKnown = false
  if (Number.isFinite(result.rowCount)) wrote.rowCount = result.rowCount
  if (result.measured && typeof result.measured === 'object') {
    wrote.hits = result.measured.hits ?? 0
    wrote.distinct = result.measured.distinct ?? 0
    wrote.capped = result.measured.sample === true
    wrote.verdict = 'review'
  }
  return wrote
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
    const result = await run(root)
    await recordStep(svc, task, {
      pack, tool: toolName, status: result?.ok === false ? 'refused' : 'ok',
      target: { kind: 'file', ref: String(args?.file || args?.root || root) },
      ...(result?.ok === false ? { error: result.reason } : {}),
    })
    return result
  } catch (err) {
    const message = String(err?.message ?? err)
    await recordStep(svc, task, {
      pack, tool: toolName, status: 'error',
      target: { kind: 'file', ref: String(args?.file || root) },
      error: message,
    })
    return { ok: false, reason: message }
  }
}

async function commitPack(svc, exec, pack, build) {
  const task = collectTask(exec)
  if (!task?.runId) return { ok: false, reason: '代码和文档要在采集里入库' }
  if (!(task.packs ?? []).includes(pack)) return { ok: false, reason: '先加载这个工具包' }
  try {
    const material = build()
    const stored = await svc.captureAll([material])
    await recordStep(svc, task, {
      pack, tool: pack === 'code' ? 'collect_commit_code' : 'collect_commit_doc', status: 'ok',
      target: { kind: 'material', ref: material.sourceRef },
      wrote: { kind: 'material', ref: stored.ids[0] },
    })
    return { ok: true, ids: stored.ids }
  } catch (err) {
    const message = String(err?.message ?? err)
    await recordStep(svc, task, {
      pack, tool: pack === 'code' ? 'collect_commit_code' : 'collect_commit_doc', status: 'error',
      target: { kind: 'material', ref: pack },
      error: message,
    })
    return { ok: false, reason: message }
  }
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
