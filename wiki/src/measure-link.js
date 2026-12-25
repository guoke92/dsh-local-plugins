/**
 * 编译时测一对已经入库的列。结果写回原料，保持待核对。
 */
import { measurementQuote, overlapStats } from '@local/contracts'

/**
 * @param {object} svc
 * @param {{measurePairAcross: Function, get: Function}} source
 * @param {string} knowledgeBaseId
 * @param {{fromTable: string, fromColumn: string, toTable: string, toColumn: string, fromDatasourceId?: number, toDatasourceId?: number}} args
 */
export async function measureCompileLink(svc, source, knowledgeBaseId, args) {
  const fromColumn = String(args.fromColumn || '').trim()
  const toColumn = String(args.toColumn || '').trim()
  if (!fromColumn || !toColumn) return { ok: false, reason: '要给出两端的列名' }
  const from = findMaterial(svc, knowledgeBaseId, args.fromTable, args.fromDatasourceId)
  if (!from.ok) return from
  const to = findMaterial(svc, knowledgeBaseId, args.toTable, args.toDatasourceId)
  if (!to.ok) return to
  const pair = {
    fromTable: tableOf(from.material, args.fromTable),
    fromColumn,
    toTable: tableOf(to.material, args.toTable),
    toColumn,
  }
  const existing = existingPair(from.material, to.material, pair)
  if (existing?.caliber === 'distinct' && Number(existing.sampleSize) > 0) {
    return {
      ok: true,
      reused: true,
      id: from.material.id,
      toId: to.material.id,
      measured: existing,
      quote: measurementQuote(existing),
    }
  }
  const measured = await source.measurePairAcross(from.material.datasourceId, to.material.datasourceId, pair)
  const sampleSize = Number.isFinite(measured.valueCount) ? measured.valueCount : 0
  if (!(sampleSize > 0)) return { ok: false, reason: '这一对没有可测的非空值' }
  const capped = measured.sample === true
  const relation = withOverlapStats({
    kind: 'directed',
    ...pair,
    hits: measured.hits ?? 0,
    distinct: measured.distinct ?? 0,
    sampleSize,
    sourceDistinct: capped ? null : sampleSize,
    targetDistinct: measured.distinct ?? 0,
    capped,
    verdict: 'review',
    caliber: capped ? 'sample' : 'distinct',
    measuredAt: new Date().toISOString(),
  })
  await svc.recordReviewRelation(from.material.id, relation)
  return {
    ok: true,
    id: from.material.id,
    toId: to.material.id,
    measured: {
      ...measured,
      sampleSize,
      sourceDistinct: relation.sourceDistinct,
      targetDistinct: relation.targetDistinct,
      capped,
      containment: relation.containment ?? null,
      reverseContainment: relation.reverseContainment ?? null,
      jaccard: relation.jaccard ?? null,
    },
    quote: measurementQuote(relation),
  }
}

/**
 * 全表口径才写下包含率和 Jaccard。采样口径保持原来的命中数。
 * @param {object} relation
 */
export function withOverlapStats(relation) {
  const stats = overlapStats(relation)
  if (!stats) return relation
  return { ...relation, ...stats }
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

function tableOf(material, fallback) {
  return String(material?.evidence?.table || fallback)
}

function existingPair(from, to, pair) {
  const rows = [...(from?.evidence?.relations ?? []), ...(to?.evidence?.relations ?? [])]
  return rows.find((rel) => samePair(rel, pair)) ?? null
}

function samePair(left, right) {
  return tailOf(left?.fromTable) === tailOf(right.fromTable) && left?.fromColumn === right.fromColumn
    && tailOf(left?.toTable) === tailOf(right.toTable) && left?.toColumn === right.toColumn
}

function tailOf(name) {
  const text = String(name ?? '')
  return text.includes('.') ? text.slice(text.lastIndexOf('.') + 1) : text
}
