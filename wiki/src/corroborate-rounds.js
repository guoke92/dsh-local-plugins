/**
 * CompileJudgement 闸门写入（lead / wiki_corroborate_apply 调用）。
 * 宿主自建印证多轮环已退役。
 */
import { businessCandidateKey, groundingId, retrievalCaliber, validateRetrievalHit } from '@local/contracts'

/**
 * @param {object} tables
 * @param {string} knowledgeBaseId
 * @param {object} judgement
 */
export async function applyCompileJudgement(tables, knowledgeBaseId, judgement) {
  if (judgement.action === 'flag_coverage') return
  if (judgement.action === 'reject') {
    // 先找出要拒的开放提议。没有提议可拒时不动对象：
    // 一个已经没有待审项的结论不该被一次 reject 顺带降级。
    const objectId = judgement.objectId ?? judgement.bizId
    const open = (tables.proposals?.list?.() ?? []).filter((row) => (
      row.status === 'open' && (row.objectId === objectId || (judgement.slug && row.slug === judgement.slug))
    ))
    if (open.length === 0) return
    for (const row of open) await tables.proposals.set(row.id, { status: 'rejected' })
    const object = objectId ? tables.canonical.get(objectId) : undefined
    if (object) {
      await tables.canonical.put(object.id, {
        ...object,
        caliber: 'hypothesized',
        reviewStatus: 'rejected',
        rejection: { reason: judgement.reason ?? null, at: new Date().toISOString() },
      })
      await downgradeHits(tables, object.id, 'hypothesized')
    }
    return
  }
  if (judgement.action === 'merge_identity') {
    if (judgement.keepId === judgement.dropId) {
      throw new Error('merge_identity needs two different ids')
    }
    const keep = tables.canonical.get(judgement.keepId)
    const drop = tables.canonical.get(judgement.dropId)
    if (!keep) throw new Error(`merge_identity keepId ${judgement.keepId} is not a canonical object`)
    if (!drop) throw new Error(`merge_identity dropId ${judgement.dropId} is not a canonical object`)
    if (keep.knowledgeBaseId !== knowledgeBaseId || drop.knowledgeBaseId !== knowledgeBaseId) {
      throw new Error('merge_identity cannot cross knowledge bases')
    }
    const mergedAnchors = unionAnchors(unionAnchors(keep.evidenceAnchors, drop.evidenceAnchors), judgement.evidenceAnchors)
    await tables.canonical.put(keep.id, {
      ...keep,
      aliases: [...new Set([...(keep.aliases ?? []), drop.title, ...(drop.aliases ?? [])].filter(Boolean))],
      evidenceIds: unionEvidenceIds(keep.evidenceIds, drop.evidenceIds, mergedAnchors),
      evidenceAnchors: mergedAnchors,
      corroboration: {
        ...(keep.corroboration ?? {}),
        mergedFrom: [...new Set([...(keep.corroboration?.mergedFrom ?? []), drop.id])],
      },
    })
    await repointHits(tables, drop.id, keep.id)
    await tables.canonical.delete(drop.id)
    return
  }
  if (judgement.action === 'split_identity') {
    const keep = tables.canonical.get(judgement.keepId)
    if (!keep) throw new Error(`split_identity keepId ${judgement.keepId} is not a canonical object`)
    if (keep.knowledgeBaseId !== knowledgeBaseId) throw new Error('split_identity cannot cross knowledge bases')
    const raw = judgement.object ?? {}
    const title = raw.title || raw.id
    const id = raw.id || `biz_${raw.kind || keep.kind || 'cpt'}:${knowledgeBaseId}:${String(title).slice(0, 40)}`
    if (tables.canonical.get(id)) throw new Error(`split_identity object ${id} already exists`)
    await tables.canonical.put(id, {
      id,
      kind: raw.kind || keep.kind || 'concept',
      knowledgeBaseId,
      title,
      identity: raw.identity ?? { preferred: title },
      aliases: raw.aliases ?? [],
      caliber: 'proposed',
      evidenceIds: (judgement.evidenceAnchors ?? []).map((anchor) => anchor.materialId).filter(Boolean),
      evidenceAnchors: judgement.evidenceAnchors,
      corroboration: { splitFrom: keep.id },
    })
    const splitIds = new Set((judgement.evidenceAnchors ?? []).map((anchor) => anchor.materialId).filter(Boolean))
    await tables.canonical.put(keep.id, {
      ...keep,
      aliases: (keep.aliases ?? []).filter((alias) => alias !== title),
      evidenceIds: (keep.evidenceIds ?? []).filter((materialId) => !splitIds.has(materialId)),
      corroboration: {
        ...(keep.corroboration ?? {}),
        splitTo: [...new Set([...(keep.corroboration?.splitTo ?? []), id])],
      },
    })
    return
  }
  if (judgement.action === 'ground') {
    for (const [field, value] of [['bizId', judgement.bizId], ['techId', judgement.techId]]) {
      if (!value) throw new Error(`ground needs ${field}`)
      if (!tables.canonical.get(value)) throw new Error(`ground ${field} ${value} is not a canonical object`)
    }
    const id = groundingId(judgement.bizId, judgement.predicate, judgement.techId)
    const caliber = anchoredCaliber(judgement.caliber, judgement.evidenceAnchors)
    const object = {
      id,
      kind: 'grounding',
      knowledgeBaseId,
      title: `${judgement.predicate}:${judgement.bizId}->${judgement.techId}`,
      identity: {
        bizId: judgement.bizId,
        techId: judgement.techId,
        predicate: judgement.predicate,
      },
      caliber,
      evidenceIds: (judgement.evidenceAnchors ?? []).map((a) => a.materialId).filter(Boolean),
      evidenceAnchors: judgement.evidenceAnchors,
      corroboration: judgement.corroboration ?? null,
    }
    await tables.canonical.put(id, object)
    const hit = {
      id: `hit:${id}`,
      facet: 'biz_label',
      objectKind: 'entity',
      objectId: judgement.bizId,
      score: 0,
      display: judgement.predicate,
      aliases: [],
      haystack: `${judgement.bizId} ${judgement.techId}`,
      evidenceIds: object.evidenceIds,
      caliber,
      knowledgeBaseId,
      neighbors: [
        { objectId: judgement.bizId, rel: judgement.predicate },
        { objectId: judgement.techId, rel: 'grounds' },
      ],
    }
    const checked = validateRetrievalHit(hit)
    if (checked.ok) await tables.retrieval.put(hit.id, hit)
    return
  }
  if (judgement.action === 'judge_association') {
    const objectId = judgement.objectId || judgement.techId
    if (!objectId) return
    const cur = tables.canonical.get(objectId)
    if (!cur) return
    const caliber = judgement.verdict === 'accepted' ? 'accepted' : 'proposed'
    const evidenceAnchors = unionAnchors(cur.evidenceAnchors, judgement.evidenceAnchors)
    await tables.canonical.put(objectId, {
      ...cur,
      caliber,
      evidenceIds: unionEvidenceIds(cur.evidenceIds, [], evidenceAnchors),
      evidenceAnchors,
      corroboration: judgement.corroboration ?? cur.corroboration,
    })
    return
  }
  if (judgement.action === 'upsert_canonical') {
    const raw = judgement.object
    const preferred = raw.title || raw.identity?.preferred || raw.id
    const candidateKey = businessCandidateKey(knowledgeBaseId, raw.kind || 'concept', preferred)
    const existing = tables.canonical.entries()
      .map(([, row]) => row)
      .find((row) => row.knowledgeBaseId === knowledgeBaseId && row.candidateKey === candidateKey)
    const id = existing?.id
      || raw.id
      || `biz_${raw.kind || 'cpt'}:${knowledgeBaseId}:${hashShort(candidateKey)}`
    const evidenceAnchors = unionAnchors(existing?.evidenceAnchors, judgement.evidenceAnchors)
    let caliber = anchoredCaliber(raw.caliber, evidenceAnchors)
    if (raw.support === 'implicit') caliber = 'hypothesized'
    const hitCaliber = retrievalCaliber(caliber)
    const object = {
      id,
      kind: raw.kind || 'concept',
      knowledgeBaseId,
      title: preferred,
      identity: raw.identity ?? { preferred },
      candidateKey,
      definition: raw.definition ?? null,
      aliases: raw.aliases ?? [],
      caliber,
      evidenceIds: unionEvidenceIds(existing?.evidenceIds, [], evidenceAnchors),
      evidenceAnchors,
      corroboration: judgement.corroboration ?? null,
      support: raw.support ?? null,
    }
    await tables.canonical.put(id, object)
    const objectKind = ['entity', 'concept', 'document_type', 'process', 'activity', 'event_type', 'policy', 'case', 'domain', 'role', 'metric', 'grounding'].includes(object.kind)
      ? object.kind
      : 'concept'
    const hit = {
      id: `hit:${id}`,
      facet: raw.kind === 'process' ? 'process' : raw.kind === 'policy' ? 'policy' : raw.kind === 'domain' ? 'domain' : 'biz_label',
      objectKind,
      objectId: id,
      score: 0,
      display: object.title,
      aliases: object.aliases,
      haystack: `${object.title ?? ''} ${object.definition ?? ''} ${(object.aliases ?? []).join(' ')}`,
      evidenceIds: object.evidenceIds,
      caliber: hitCaliber,
      knowledgeBaseId,
      neighbors: [],
    }
    const checked = validateRetrievalHit(hit)
    if (checked.ok) await tables.retrieval.put(hit.id, hit)
  }
}

/**
 * 覆盖清单里只有内容缺口算未关闭。compile_flag 是已经写过的说明，不是失败。
 * @param {object[]} items
 * @returns {number}
 */
export function countOpenGaps(items) {
  return (items ?? []).filter((item) => item?.severity === 'compile_gap').length
}

/**
 * @param {object} tables
 * @param {string} knowledgeBaseId
 * @param {object[]} items
 * @param {string} batchHint
 */
export async function putCoverageGap(tables, knowledgeBaseId, items, batchHint) {
  const current = tables.coverage.get(knowledgeBaseId) ?? {
    knowledgeBaseId,
    generation: 0,
    items: [],
    stats: {},
  }
  const kept = (current.items ?? []).filter((item) => item.materialId !== batchHint)
  const nextItems = [...kept, ...items.map((item) => ({ ...item, materialId: batchHint }))]
  await tables.coverage.put(knowledgeBaseId, {
    knowledgeBaseId,
    generation: Number(current.generation ?? 0) + 1,
    items: nextItems,
    stats: { openGaps: countOpenGaps(nextItems), updatedAt: new Date().toISOString() },
    batchHint,
  })
}

function unionAnchors(left, right) {
  const seen = new Set()
  const out = []
  for (const anchor of [...(left ?? []), ...(right ?? [])]) {
    if (!anchor || typeof anchor !== 'object') continue
    const key = [anchor.assertionKey, anchor.materialId, anchor.ref, anchor.locator, anchor.quote].map((part) => String(part ?? '')).join('\u0000')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(anchor)
  }
  return out
}

function unionEvidenceIds(left, right, anchors) {
  return [...new Set([
    ...(left ?? []),
    ...(right ?? []),
    ...(anchors ?? []).map((anchor) => anchor.materialId).filter(Boolean),
  ])]
}

function anchoredCaliber(caliber, anchors) {
  const next = caliber || 'proposed'
  if (next === 'accepted' && !(Array.isArray(anchors) && anchors.length > 0)) return 'proposed'
  return next
}

function hashShort(text) {
  let h = 0
  const s = String(text)
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0
  return Math.abs(h).toString(36).slice(0, 10)
}

/**
 * 把某对象的全部检索命中改指另一个对象。
 * @param {object} tables
 * @param {string} fromId
 * @param {string} toId
 */
async function repointHits(tables, fromId, toId) {
  for (const [key, row] of tables.retrieval.entries()) {
    if (row.objectId !== fromId) continue
    await tables.retrieval.put(key, { ...row, objectId: toId })
  }
}

/**
 * 对象口径变化后同步它的检索命中。
 * @param {object} tables
 * @param {string} objectId
 * @param {string} caliber
 */
async function downgradeHits(tables, objectId, caliber) {
  const folded = retrievalCaliber(caliber)
  for (const [key, row] of tables.retrieval.entries()) {
    if (row.objectId !== objectId) continue
    await tables.retrieval.put(key, { ...row, caliber: folded })
  }
}
