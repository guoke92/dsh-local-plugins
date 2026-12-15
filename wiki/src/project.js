/**
 * 精加工投影：把原料写入 canonical / retrieval / coverage（无 Domain Pack）。
 */
import {
  CODE_EVIDENCE_KIND, DOC_EVIDENCE_KIND, isDepositMaterial, projectCodeMaterial, projectDbMaterial,
  projectDepositMaterial, projectDocMaterial, resolveRetrievalHits, validateRetrievalHit,
} from '@local/contracts'
import { countOpenGaps } from './corroborate-rounds.js'

/**
 * @param {{canonical: {put: Function, get: Function, entries: Function}, retrieval: {put: Function, delete: Function, entries: Function}, coverage: {put: Function, get: Function}, proposals?: {add: Function, get: Function}}} tables
 * @param {object} material
 * @param {{knowledgeBaseId: string, projection?: object}} ctx
 */
export async function projectMaterial(tables, material, ctx) {
  const knowledgeBaseId = ctx.knowledgeBaseId
  if (!knowledgeBaseId) throw new Error('knowledgeBaseId is required for projection')

  let projection = ctx.projection
  if (!projection) {
    if (material.sourceType === 'db' || material.evidence?.kind === 'db.table') {
      projection = projectDbMaterial(material, { knowledgeBaseId })
    } else if (material.sourceType === 'code' || material.evidence?.kind === CODE_EVIDENCE_KIND) {
      projection = projectCodeMaterial(material, { knowledgeBaseId })
    } else if (material.sourceType === 'doc' || material.evidence?.kind === DOC_EVIDENCE_KIND) {
      projection = projectDocMaterial(material, { knowledgeBaseId })
    } else if (isDepositMaterial(material)) {
      projection = projectDepositMaterial(material, { knowledgeBaseId })
    } else {
      return { projected: false, reason: 'no projector' }
    }
  }

  if (projection.okWithoutDecisions === false && projection.reason) {
    throw new Error(projection.reason)
  }

  const hits = [...(projection.hits ?? [])]
  const objects = [...(projection.objects ?? [])]
  const coverageItems = [...(projection.coverageItems ?? [])]

  for (const object of objects) {
    await tables.canonical.put(object.id, object)
  }

  const previousHitIds = material?.artifacts?.projection?.hitIds ?? []
  await retireDroppedObjects(tables, knowledgeBaseId, material.id, hits, previousHitIds)
  await replaceObjectHits(tables, knowledgeBaseId, material.id, hits, previousHitIds)
  for (const proposal of projection.proposals ?? []) {
    if (!tables.proposals?.get(proposal.id)) tables.proposals?.add(proposal)
  }
  await mergeCoverage(tables, knowledgeBaseId, coverageItems, material.id)
  return {
    projected: true,
    hitIds: hits.map((hit) => hit.id),
    hits: hits.length,
    objects: objects.length,
    okWithoutDecisions: Boolean(projection.okWithoutDecisions),
  }
}

/**
 * 按 objectId 对账本次投影的命中。
 *
 * 只删「来源是本原料、且本次投影没有再产出」的那些，印证写入的命中（`ground` 等）留在库里。
 * @param {object} tables
 * @param {string} knowledgeBaseId
 * @param {string} materialId
 * @param {object[]} hits
 */
/**
 * 上一次投影产出、这一次没有再产出的对象删掉。
 * 只认投影自己的命中，印证写入的对象不在这份名单里。
 * @param {object} tables
 * @param {string} knowledgeBaseId
 * @param {string} materialId
 * @param {object[]} hits
 * @param {string[]} previousHitIds
 */
async function retireDroppedObjects(tables, knowledgeBaseId, materialId, hits, previousHitIds) {
  const nextObjects = new Set(hits.map((hit) => hit.objectId))
  const previous = new Set(previousHitIds ?? [])
  const dropped = new Set()
  for (const [, row] of tables.retrieval.entries()) {
    if (row?.knowledgeBaseId !== knowledgeBaseId) continue
    if (!previous.has(row.id)) continue
    if (!row.objectId || nextObjects.has(row.objectId)) continue
    dropped.add(row.objectId)
  }
  for (const objectId of dropped) {
    const object = tables.canonical.get(objectId)
    if (!object) continue
    const ids = Array.isArray(object.evidenceIds) ? object.evidenceIds : []
    if (ids.length > 1) {
      await tables.canonical.put(object.id, {
        ...object,
        evidenceIds: ids.filter((id) => id !== materialId),
      })
    } else {
      await tables.canonical.delete(object.id)
    }
  }
}

async function replaceObjectHits(tables, knowledgeBaseId, materialId, hits, previousHitIds = []) {
  // 只回收上一代投影自己产出的命中；印证写入（ground 等）不归本次投影管。
  const produced = new Set(hits.map((hit) => hit.id))
  const previous = new Set(previousHitIds ?? [])
  for (const [key, row] of tables.retrieval.entries()) {
    if (row.knowledgeBaseId !== knowledgeBaseId) continue
    if (!previous.has(row.id)) continue
    if (produced.has(row.id)) continue
    await tables.retrieval.delete(key)
  }
  for (const hit of hits) {
    const checked = validateRetrievalHit(hit)
    if (!checked.ok) throw new Error(checked.errors.join('; '))
    await tables.retrieval.put(hit.id, hit)
  }
}

async function mergeCoverage(tables, knowledgeBaseId, items, materialId) {
  const current = tables.coverage.get(knowledgeBaseId) ?? {
    knowledgeBaseId,
    generation: 0,
    items: [],
    stats: {},
  }
  const kept = (current.items ?? []).filter((item) => item.materialId !== materialId)
  const nextItems = [
    ...kept,
    ...items.map((item) => ({ ...item, materialId })),
  ]
  const next = {
    knowledgeBaseId,
    generation: Number(current.generation ?? 0) + 1,
    items: nextItems,
    stats: {
      openGaps: countOpenGaps(nextItems),
      updatedAt: new Date().toISOString(),
    },
    batchHint: materialId,
  }
  await tables.coverage.put(knowledgeBaseId, next)
  return next
}

/**
 * @param {{retrieval: {entries: Function}, coverage: {get: Function}, canonical: {get: Function, entries: Function}}} tables
 * @param {string} knowledgeBaseId
 * @param {string} query
 * @param {{limit?: number, facets?: string[], includeDrafts?: boolean}} [opts]
 */
export function resolveKnowledge(tables, knowledgeBaseId, query, opts = {}) {
  const hits = tables.retrieval.entries()
    .map(([, row]) => row)
    .filter((row) => row.knowledgeBaseId === knowledgeBaseId)
  const resolved = resolveRetrievalHits(hits, query, {
    limit: opts.limit ?? 8,
    facets: opts.facets,
    acceptedOnly: opts.includeDrafts === false,
  })
  const coverage = tables.coverage.get(knowledgeBaseId) ?? null
  const subgraph = []
  for (const hit of resolved) {
    for (const neighbor of hit.neighbors ?? []) {
      const object = tables.canonical.get(neighbor.objectId)
      if (object) subgraph.push({ via: hit.objectId, rel: neighbor.rel, object })
    }
  }
  return {
    hits: resolved,
    subgraph,
    generation: coverage?.generation ?? 0,
  }
}
