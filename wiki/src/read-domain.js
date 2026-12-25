/**
 * 点名读取一列的全表或全集合值域，写回已经入库的原料。
 * 能列举的列写下取值。不能列举的列只留下全表非空计数，不写取值清单。
 */
import { restampMaterial } from './material-stamp.js'
import { columnProfileOf, withColumnProfile } from './profile-column.js'

const LIST_VALUE_MAX = 128

/**
 * @param {object} svc
 * @param {{readColumnDomain: Function, readColumnPresence?: Function}} source
 * @param {string} knowledgeBaseId
 * @param {{table: string, column: string, datasourceId?: number}} args
 */
export async function readNamedDomain(svc, source, knowledgeBaseId, args) {
  const columnName = String(args.column || '').trim()
  if (!columnName) return { ok: false, reason: '要给出列名' }
  const found = findMaterial(svc, knowledgeBaseId, args.table, args.datasourceId)
  if (!found.ok) return found
  const material = found.material
  const column = (material.evidence?.columns ?? []).find((item) => item.name === columnName)
  if (!column) return { ok: false, reason: `这张表没有这一列：${columnName}` }
  if (listsDomainValues(column)) return writeListedDomain(svc, source, material, columnName)
  return writePresenceDomain(svc, source, material, column)
}

function listsDomainValues(column) {
  if (column.role === 'masked' || column.role === 'large' || column.domain?.kind === 'redacted') return false
  if (column.dataType === 'unknown') return false
  return true
}

async function writeListedDomain(svc, source, material, columnName) {
  if (typeof source?.readColumnDomain !== 'function') return { ok: false, reason: 'datasource plugin is not active' }
  const read = await source.readColumnDomain(material.datasourceId, material.evidence.table, columnName)
  const values = (read.values ?? []).map((item) => ({
    value: String(item.value),
    count: Number(item.count) || 0,
    share: 0,
  }))
  if (values.some((item) => item.value.length > LIST_VALUE_MAX)) {
    const column = (material.evidence?.columns ?? []).find((item) => item.name === columnName)
    return writePresenceDomain(svc, source, material, column ?? { name: columnName })
  }
  const domainAt = new Date().toISOString()
  const total = values.reduce((sum, item) => sum + item.count, 0)
  for (const item of values) item.share = total > 0 ? item.count / total : 0
  const listedFully = read.caliber === 'distinct' && read.capped !== true
  const profile = listedFully
    ? columnProfileOf({
      nonNull: total,
      distinct: read.distinct ?? values.length,
      rowCount: material.evidence?.rowCount,
      rowCountKnown: material.evidence?.rowCountKnown,
    })
    : null
  const columns = (material.evidence.columns ?? []).map((item) => {
    if (item.name !== columnName) return item
    const next = {
      ...item,
      distinctCount: read.distinct ?? values.length,
      distinctApprox: read.capped === true,
      domain: {
        kind: 'values',
        values,
        caliber: listedFully ? 'distinct' : 'sample',
        capped: read.capped === true,
      },
      domainAt,
    }
    return profile ? withColumnProfile(next, profile, domainAt) : next
  })
  const next = restampMaterial(material, {
    ...material.evidence,
    columns,
    domainAt,
    ...(profile ? { profileAt: domainAt } : {}),
  })
  const stored = await svc.captureAll([{ ...next, knowledgeBaseId: material.knowledgeBaseId }])
  return {
    ok: true,
    id: stored.ids?.[0] ?? material.id,
    table: material.evidence.table,
    column: columnName,
    listed: true,
    caliber: read.caliber === 'distinct' && read.capped !== true ? 'distinct' : 'sample',
    capped: read.capped === true,
    distinct: read.distinct ?? values.length,
    values,
    domainAt,
    reseal: true,
  }
}

async function writePresenceDomain(svc, source, material, column) {
  const presence = await readPresence(source, material, column.name)
  if (!presence.ok) return presence
  const domainAt = new Date().toISOString()
  const profile = columnProfileOf({
    nonNull: presence.nonNull,
    distinct: presence.distinct,
    rowCount: material.evidence?.rowCount,
    rowCountKnown: material.evidence?.rowCountKnown,
  })
  const columns = (material.evidence.columns ?? []).map((item) => {
    if (item.name !== column.name) return item
    return withColumnProfile({
      ...item,
      distinctCount: presence.distinct,
      distinctApprox: false,
      domain: {
        kind: 'count',
        caliber: 'distinct',
        nonNull: presence.nonNull,
        distinct: presence.distinct,
      },
      domainAt,
    }, profile, domainAt)
  })
  const next = restampMaterial(material, { ...material.evidence, columns, domainAt, profileAt: domainAt })
  const stored = await svc.captureAll([{ ...next, knowledgeBaseId: material.knowledgeBaseId }])
  return {
    ok: true,
    id: stored.ids?.[0] ?? material.id,
    table: material.evidence.table,
    column: column.name,
    listed: false,
    caliber: 'distinct',
    capped: false,
    nonNull: presence.nonNull,
    distinct: presence.distinct,
    values: [],
    domainAt,
    reseal: true,
    note: '这一列不列举取值，已留下全表非空计数',
  }
}

async function readPresence(source, material, columnName) {
  if (typeof source?.readColumnPresence === 'function') {
    const read = await source.readColumnPresence(material.datasourceId, material.evidence.table, columnName)
    return { ok: true, nonNull: Number(read?.nonNull) || 0, distinct: Number(read?.distinct) || 0 }
  }
  if (typeof source?.readColumnDomain !== 'function') return { ok: false, reason: 'datasource plugin is not active' }
  const read = await source.readColumnDomain(material.datasourceId, material.evidence.table, columnName)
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
