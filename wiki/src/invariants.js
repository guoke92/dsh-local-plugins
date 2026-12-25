/**
 * 派生关系的只读检查：指纹、身份、口径。
 *
 * 三条不变量各自独立，都只读不写库。结果进 `wiki_coverage`，也是测试断言的对象。
 * 见 `.agents/notes/implemented/architecture/2026-12-01-knowledge-derivation-fingerprints-and-identity.md`。
 */
import { CALIBERS, contentHashOf, evidenceForPublication, extractHashOf, isEvidenceAbstain, isVerdictComplete, renderDbTable, retrievalCaliber } from '@local/contracts'
import { buildMaterialBrief } from './extract-rounds.js'

/** 只有这些种类有页面之外的投影意义；用于口径检查时跳过纯技术对象。 */
const CALIBER_FREE_KINDS = new Set(['table', 'column', 'association', 'enum_member', 'grounding', 'metric'])

/**
 * 脚手架的真实输入投影。`buildExtractScaffoldDelta` 读的每个字段都在这里，
 * 顺序固定，锚点 key 一并纳入：key 漂移会改变锚点，也就要重挖。
 * @param {object} material
 * @returns {object}
 */
export function extractScaffoldInputs(material) {
  const evidence = material?.evidence ?? {}
  const assertions = Array.isArray(material?.assertions)
    ? material.assertions
    : (Array.isArray(material?.assertions?.assertions) ? material.assertions.assertions : [])
  const keyOf = new Map()
  for (const item of assertions) {
    if (item?.kind === 'column' && item.payload?.name) keyOf.set(String(item.payload.name), item.key)
  }
  const order = (a, b) => String(a[0]).localeCompare(String(b[0]))
  const orderJson = (a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))
  return {
    table: evidence.table ?? null,
    comment: evidence.comment ?? null,
    columns: (evidence.columns ?? [])
      .map((column) => [
        column.name,
        column.dataType ?? null,
        Boolean(column.nullable),
        column.comment ?? '',
        column.role ?? null,
        Boolean(column.dictionary),
        keyOf.get(String(column.name)) ?? `col:${column.name}`,
        column.domain?.caliber ?? null,
        (column.domain?.values ?? []).map((item) => item?.value ?? null),
      ])
      .sort(order),
    primaryKey: [...(evidence.primaryKey ?? [])].sort(),
    indexes: (evidence.indexes ?? [])
      .map((index) => [index.name, Boolean(index.unique), [...(index.columns ?? [])]])
      .sort(order),
    foreignKeys: (evidence.declaredForeignKeys ?? [])
      .map((fk) => [fk.fromTable, [...(fk.fromColumns ?? [])], fk.toTable, [...(fk.toColumns ?? [])]])
      .sort(orderJson),
    relations: (evidence.relations ?? [])
      .filter((rel) => rel?.verdict === 'accepted' || rel?.verdict === 'review')
      .map((rel) => [rel.fromTable, rel.fromColumn, rel.toTable, rel.toColumn, rel.verdict])
      .sort(orderJson),
  }
}

/**
 * 深挖的输入指纹。画像变化（行数、空值率、基数）不影响它。
 * @param {object} material
 * @returns {string}
 */
export function extractFp(material) {
  return extractHashOf(extractScaffoldInputs(material))
}

/**
 * 页面的输入指纹。直接哈希要写进页面的正文，改一个字符就该重建。
 * @param {object} material
 * @returns {string}
 */
export function pageFp(material) {
  const evidence = evidenceForPublication(material) ?? {}
  const counted = evidence.rowCountKnown !== false
  return contentHashOf(renderDbTable({
    ...evidence,
    rowCount: counted ? (evidence.rowCount ?? 0) : null,
    ...(counted ? {} : { rowCountKnown: false }),
    sampleRows: evidence.sampleRows ?? 0,
    columns: evidence.columns ?? [],
    relations: evidence.relations ?? [],
    primaryKey: evidence.primaryKey ?? [],
    indexes: evidence.indexes ?? [],
    declaredForeignKeys: evidence.declaredForeignKeys ?? [],
  }))
}

/**
 * 抽取产物的哈希：它实际产出的节点与边。投影按它判断是否已经消费过这一代。
 * @param {{nodes?: object[], links?: object[]}} bundle
 * @returns {string}
 */
export function extractArtifactHash(bundle) {
  return extractHashOf({ nodes: bundle?.nodes ?? [], links: bundle?.links ?? [] })
}

/**
 * 旧包的抽取哈希（`structureHash + profileHash + brief`）。
 *
 * 只在原料还没有 `artifacts.extract.fp` 时用于一次性兼容判据：它不含关系判定，
 * 关系变化后不会改变，因此不能作为长期判据。
 * @param {object} material
 * @returns {string}
 */
export function legacyExtractHash(material) {
  return extractHashOf({
    structureHash: material?.structureHash,
    profileHash: material?.profileHash,
    brief: buildMaterialBrief(material),
  })
}

/**
 * 深挖是否仍然新鲜。
 *
 * 已有 `artifacts.extract.fp` 时只比指纹；只有还没有指纹的旧包才回落到旧哈希，
 * 且调用方随后必须立刻盖章（见 `stampLegacyExtract`），否则关系判定变化后旧包会被永远当成新鲜。
 * @param {object} material
 * @returns {boolean}
 */
export function extractFresh(material) {
  const saved = material?.artifacts?.extract?.fp
  if (saved !== undefined) return saved === extractFp(material) && !profileAfterExtract(material)
  const legacy = material?.extractBundle?.extractHash
  if (typeof legacy === 'string') return legacy === legacyExtractHash(material) && !profileAfterExtract(material)
  // 没有抽取产物也没有指纹：还没有可比对的代际，不构成「抽取过期」。
  // 是否已深挖由 settleRound 要求 sealed 来判；这里只回答「已有产物是否还对得上输入」。
  return true
}

/**
 * 列统计晚于这次抽取收工时，旧结论不再覆盖新的全表指标。
 * @param {object} material
 * @returns {boolean}
 */
function profileAfterExtract(material) {
  const sealedAt = material?.artifacts?.extract?.sealedAt
  if (typeof sealedAt !== 'string' || !sealedAt) return false
  let latest = typeof material?.evidence?.profileAt === 'string' ? material.evidence.profileAt : ''
  for (const column of material?.evidence?.columns ?? []) {
    const at = typeof column?.profileAt === 'string' ? column.profileAt : ''
    if (at && at > latest) latest = at
  }
  return Boolean(latest) && latest > sealedAt
}

/**
 * 这条原料的深挖是否还要再跑。输入变了，或还没有收工结论，才需要。
 * @param {object} material
 * @returns {boolean}
 */
export function needsDeepExtract(material) {
  if (!extractFresh(material)) return true
  const completeness = material?.extractBundle?.completeness
  return !isVerdictComplete(completeness) && !isEvidenceAbstain(completeness)
}

/**
 * 这条原料的当前抽取是否已经编译过。输入指纹和抽取哈希都要对上。
 * @param {object} material
 * @returns {boolean}
 */
export function compileCurrent(material) {
  const stamp = material?.artifacts?.closed
  const extract = material?.artifacts?.extract
  if (!stamp || stamp.outcome !== 'closed' || !extract?.fp) return false
  return stamp.fp === extract.fp && stamp.hash === extract.hash
}

/**
 * 抽取已收工、且这一代还没编译过。
 * @param {object} material
 * @returns {boolean}
 */
export function needsCompile(material) {
  if (!extractFresh(material)) return false
  const completeness = material?.extractBundle?.completeness
  if (!isVerdictComplete(completeness) && !isEvidenceAbstain(completeness)) return false
  return !compileCurrent(material)
}

/**
 * 编译开工清单：已收工且尚未编译的原料，以及抽取过期或未封口的原料。
 * 指纹变化后不能空跑成功。
 * @param {object} material
 * @returns {boolean}
 */
export function needsCompileBatch(material) {
  if (needsCompile(material)) return true
  const completeness = material?.extractBundle?.completeness
  const finished = isVerdictComplete(completeness) || isEvidenceAbstain(completeness) || Boolean(material?.artifacts?.extract)
  if (!finished) return false
  if (!extractFresh(material)) return true
  if (material?.extractBundle?.sealed === false) return true
  return false
}

/**
 * 这一代抽取的产物指纹与收工结论。抽取一落地就要记下来，
 * 否则投影始终对着一份旧产物。
 * @param {object} material
 * @returns {{fp: string, hash: string, verdict: 'complete'|'incomplete'|'abstain', sealedAt: string|null, legacy?: boolean}}
 */
export function extractArtifactsOf(material) {
  const bundle = material?.extractBundle
  return {
    fp: extractFp(material),
    hash: extractArtifactHash(bundle),
    verdict: extractVerdictOf(bundle?.completeness),
    sealedAt: material?.updatedAt ?? material?.createdAt ?? null,
  }
}

/**
 * 抽取收工结论。complete 为真才是完整；写明证据不足才是弃权；其余都是未完成。
 * @param {object|null|undefined} completeness
 * @returns {'complete'|'incomplete'|'abstain'}
 */
export function extractVerdictOf(completeness) {
  if (isVerdictComplete(completeness)) return 'complete'
  if (isEvidenceAbstain(completeness)) return 'abstain'
  return 'incomplete'
}

/**
 * 给还没有指纹的旧包盖章。已经盖过的不动。
 * @param {object} material
 * @param {(material: object) => boolean} matchesEvidence 包与当前证据是否一致；必须传，缺省不盖章
 * @returns {object|null} 需要写入的 `artifacts`，或 null
 */
export function stampLegacyExtract(material, matchesEvidence) {
  if (material?.artifacts?.extract?.fp !== undefined) return null
  const bundle = material?.extractBundle
  if (typeof bundle?.extractHash !== 'string') return null
  // 盖章是把「当前输入指纹」写到一份已有产物上；产物必须仍然对得上这份输入，
  // 否则缺掉的节点再也不会被要求重挖。旧哈希本身不含关系判定，证明不了这件事。
  // 没有核对函数就无从证明，宁可不盖章。
  if (typeof matchesEvidence !== 'function') return null
  if (!matchesEvidence(material)) return null
  return {
    ...(material.artifacts ?? {}),
    extract: {
      fp: extractFp(material),
      hash: extractArtifactHash(bundle),
      verdict: extractVerdictOf(bundle?.completeness),
      sealedAt: material.updatedAt ?? material.createdAt ?? null,
      legacy: true,
    },
  }
}

/**
 * 页面策略。编译器的产出优先，没有时按来源类型给出默认值，供选择器使用。
 * @param {object} material
 * @returns {'required'|'none'}
 */
export function pagePolicyOf(material) {
  const declared = material?.artifacts?.pages?.policy
  if (declared === 'required' || declared === 'none') return declared
  return material?.sourceType === 'db' ? 'required' : 'none'
}

/**
 * 派生阶段。选择器只看这个，不看 `status`。
 * @param {object} material
 * @param {(slug: string, knowledgeBaseId?: string) => object|null} [page]
 * @param {string} [knowledgeBaseId]
 * @returns {'failed'|'needs-extract'|'needs-project'|'needs-pages'|'settled'}
 */
export function stage(material, page, knowledgeBaseId) {
  if (material?.status === 'failed') return 'failed'
  if (!extractFresh(material)) return 'needs-extract'
  // 投影过但没有抽取指纹：投影补不上它，硬投只会每轮重复，所以回到等待重挖。
  const projected = Boolean(material?.artifacts?.projection)
  const hasExtractFp = material?.artifacts?.extract !== undefined
  if (projected && !hasExtractFp) return 'needs-extract'
  if (!projectionFresh(material)) return 'needs-project'
  if (pagePolicyOf(material) === 'required' && !pagesFresh(material, page, knowledgeBaseId)) return 'needs-pages'
  return 'settled'
}

/**
 * @param {object} material
 * @returns {boolean}
 */
export function projectionFresh(material) {
  const projection = material?.artifacts?.projection
  const extract = material?.artifacts?.extract
  // 没有抽取指纹就没有可比对的代际：投影过也不算收敛，否则会每轮重新投影。
  if (!projection || !extract) return false
  return projection.extractHash === extract.hash && projection.pageFp === pageFp(material)
}

/**
 * @param {object} material
 * @param {(slug: string, knowledgeBaseId?: string) => object|null} [page]
 * @param {string} [knowledgeBaseId]
 * @returns {boolean}
 */
export function pagesFresh(material, page, knowledgeBaseId) {
  const recorded = material?.artifacts?.pages
  if (!recorded) return false
  if (recorded.pageFp !== pageFp(material)) return false
  if (typeof page !== 'function') return true
  return (recorded.slugs ?? []).every((slug) => Boolean(page(slug, knowledgeBaseId)))
}

/**
 * 每条命中的口径必须等于其对象口径的折叠结果。
 *
 * 对象还没有口径时不比口径：那是缺口，按对象计一次，由技术投影回填 `observed`。
 * @param {object[]} hits
 * @param {(id: string) => object|undefined} getObject
 * @returns {{checked: number, mismatched: object[], missingObject: string[], objectsWithoutCaliber: string[]}}
 */
export function lintCaliber(hits, getObject) {
  const mismatched = []
  const missingObject = new Set()
  const withoutCaliber = new Set()
  let checked = 0
  for (const hit of hits ?? []) {
    const object = getObject(hit.objectId)
    if (!object) {
      missingObject.add(hit.objectId)
      continue
    }
    if (!CALIBERS.includes(object.caliber)) {
      withoutCaliber.add(object.id)
      continue
    }
    checked++
    const expected = retrievalCaliber(object.caliber)
    const actual = hit.caliber === undefined ? 'proposed' : hit.caliber
    if (actual !== expected) {
      mismatched.push({ hitId: hit.id, objectId: hit.objectId, expected, actual })
    }
  }
  return {
    checked,
    mismatched,
    missingObject: [...missingObject],
    objectsWithoutCaliber: [...withoutCaliber],
  }
}

/**
 * 检索命中、页面、grounding 都要指向已存在的 canonical。
 * @param {{pages: object[], hits: object[], canonical: object[]}} input
 * @returns {{danglingHits: object[], missingSubject: object[], orphanGroundings: string[], resolvablePages: number}}
 */
export function lintIdentity({ pages, hits, canonical }) {
  const byId = new Map()
  for (const object of canonical ?? []) {
    if (object?.id) byId.set(object.id, object)
  }
  const danglingHits = []
  for (const hit of hits ?? []) {
    if (byId.has(hit.objectId)) continue
    danglingHits.push({ id: hit.id, objectId: hit.objectId, facet: hit.facet, caliber: hit.caliber ?? null })
  }
  const missingSubject = []
  let resolvablePages = 0
  for (const page of pages ?? []) {
    if (page.subjectId && byId.has(page.subjectId)) {
      resolvablePages++
      continue
    }
    const guessed = guessSubjectId(page, byId)
    if (guessed) resolvablePages++
    else missingSubject.push({ slug: page.slug, pageType: page.pageType, subjectId: page.subjectId ?? null })
  }
  const orphanGroundings = (canonical ?? [])
    .filter((object) => object?.kind === 'grounding')
    .map((object) => object.identity)
    .filter((identity) => {
      if (!identity || typeof identity !== 'object') return false
      return !byId.has(identity.bizId) || !byId.has(identity.techId)
    })
    .map((identity) => `${identity.bizId}->${identity.techId}`)
  return { danglingHits, missingSubject, orphanGroundings, resolvablePages }
}

/**
 * 还没有 `subjectId` 的旧页面靠身份字段还原，不靠 slug 字符串拼接。
 * @param {object} page
 * @param {Map<string, object>} byId
 * @returns {string|null}
 */
function guessSubjectId(page, byId) {
  if (page.pageType !== 'entity') return null
  const table = String(page.slug ?? '').replace(/^entity\//, '')
  for (const [id, object] of byId) {
    if (object?.kind !== 'table') continue
    if (object?.identity?.table === table) return id
  }
  return null
}

/**
 * 派生件是否带着自己那一代的指纹。
 * @param {object[]} materials
 * @returns {{missingExtractFp: string[], missingProjectionFp: string[], staleExtract: string[], stalePage: string[]}}
 */
export function lintFingerprints(materials) {
  const missingExtractFp = []
  const missingProjectionFp = []
  const staleExtract = []
  const stalePage = []
  for (const material of materials ?? []) {
    const artifacts = material?.artifacts
    if (artifacts?.extract?.fp === undefined) {
      if (material?.extractBundle?.sealed) missingExtractFp.push(material.id)
    } else if (artifacts.extract.fp !== extractFp(material) || profileAfterExtract(material)) {
      staleExtract.push(material.id)
    }
    if (artifacts?.extract && !artifacts?.projection) missingProjectionFp.push(material.id)
    else if (artifacts?.projection && artifacts.projection.pageFp !== pageFp(material)) stalePage.push(material.id)
  }
  return { missingExtractFp, missingProjectionFp, staleExtract, stalePage }
}

export { CALIBER_FREE_KINDS }
