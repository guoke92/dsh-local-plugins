/**
 * 点名统计一列的全表或全集合指标。不列举取值。
 * 采样窗口只用来提出假设；非空、基数、空值率和区分度以这次统计为准。
 */
import { restampMaterial } from './material-stamp.js'

/**
 * @param {object} svc
 * @param {{readColumnPresence?: Function, readColumnDomain?: Function}} source
 * @param {string} knowledgeBaseId
 * @param {{table: string, column: string, datasourceId?: number}} args
 */
export async function profileNamedColumn(svc, source, knowledgeBaseId, args) {
  const columnName = String(args.column || '').trim()
  if (!columnName) return { ok: false, reason: '要给出列名' }
  const found = findMaterial(svc, knowledgeBaseId, args.table, args.datasourceId)
  if (!found.ok) return found
  const material = found.material
  const column = (material.evidence?.columns ?? []).find((item) => item.name === columnName)
  if (!column) return { ok: false, reason: `这张表没有这一列：${columnName}` }
  const presence = await readPresence(source, material, columnName)
  if (!presence.ok) return presence
  const profileAt = new Date().toISOString()
  const profile = columnProfileOf({
    nonNull: presence.nonNull,
    distinct: presence.distinct,
    rowCount: material.evidence?.rowCount,
    rowCountKnown: material.evidence?.rowCountKnown,
  })
  const columns = (material.evidence.columns ?? []).map((item) => {
    if (item.name !== columnName) return item
    return { ...item, profile, profileAt }
  })
  const next = restampMaterial(material, { ...material.evidence, columns, profileAt })
  const stored = await svc.captureAll([{ ...next, knowledgeBaseId: material.knowledgeBaseId }])
  return {
    ok: true,
    id: stored.ids?.[0] ?? material.id,
    table: material.evidence.table,
    column: columnName,
    ...profile,
    profileAt,
    reseal: true,
    note: '这是全表统计。采样空值率、基数和区分度仍只代表采样窗口',
  }
}

/**
 * 由全表非空和不同值算出空值率与区分度。行数还没计数时，空值率留空。
 * @param {{nonNull: number, distinct: number, rowCount?: number, rowCountKnown?: boolean}} input
 */
export function columnProfileOf(input) {
  const nonNull = Number(input?.nonNull) || 0
  const distinct = Number(input?.distinct) || 0
  const counted = input?.rowCountKnown !== false && Number.isFinite(Number(input?.rowCount))
  const rowCount = counted ? Number(input.rowCount) : null
  return {
    caliber: 'distinct',
    nonNull,
    distinct,
    rowCount,
    nullRate: rowCount > 0 ? Math.max(0, (rowCount - nonNull) / rowCount) : null,
    selectivity: nonNull > 0 ? distinct / nonNull : null,
  }
}

/**
 * 把一次全表统计写到列上。值域读取也可以留下同一组指标。
 * @param {object} column
 * @param {object} profile
 * @param {string} profileAt
 */
export function withColumnProfile(column, profile, profileAt) {
  return { ...column, profile, profileAt }
}

async function readPresence(source, material, columnName) {
  if (typeof source?.readColumnPresence === 'function') {
    const read = await source.readColumnPresence(material.datasourceId, material.evidence.table, columnName)
    return { ok: true, nonNull: Number(read?.nonNull) || 0, distinct: Number(read?.distinct) || 0 }
  }
  if (typeof source?.readColumnDomain !== 'function') return { ok: false, reason: 'datasource plugin is not active' }
  const read = await source.readColumnDomain(material.datasourceId, material.evidence.table, columnName)
  if (read.capped === true || read.caliber === 'sample') {
    return { ok: false, reason: '这一列的不同值没有计全，不能写成全表统计' }
  }
  const values = read.values ?? []
  return {
    ok: true,
    nonNull: values.reduce((sum, item) => sum + (Number(item.count) || 0), 0),
    distinct: Number(read.distinct) || values.length,
  }
}

function findMaterial(svc, knowledgeBaseId, table, datasourceId) {
  const name = String(table || '').trim()
  if (!name) return { ok: false, reason: '要给出表名' }
  const rows = svc.listMaterials(knowledgeBaseId).filter((row) => row?.evidence?.kind === 'db.table')
  const wanted = Number(datasourceId)
  const hits = rows.filter((row) => {
    if (Number.isInteger(wanted) && wanted > 0 && Number(row.datasourceId) !== wanted) return false
    return tableMatches(row, name)
  })
  if (hits.length === 1) return { ok: true, material: hits[0] }
  if (hits.length === 0) return { ok: false, reason: `这张表还没有入库：${name}` }
  return { ok: false, reason: `表名不唯一，要给出数据源：${name}` }
}

function tableMatches(material, name) {
  const table = String(material?.evidence?.table ?? '')
  const ref = String(material?.sourceRef ?? '')
  const tail = name.includes('.') ? name.split('.').pop() : name
  return table === name || table.endsWith(`.${tail}`) || ref.endsWith(`/${name}`) || ref.endsWith(`/${tail}`)
}
