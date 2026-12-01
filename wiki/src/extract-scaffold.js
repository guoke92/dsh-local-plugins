/**
 * 无模型时从 L0 断言/证据确定性搭建 ExtractBundle 脚手架并封印。
 * 深挖语义仍归 wiki-collect lead；此处只保证原料有可印证锚点的密封起点。
 */
import { sealExtractBundle } from './pipeline-ops.js'
import { extractHashOf } from '@local/contracts'
import { buildEvidenceBrief } from './extract-rounds.js'

/**
 * 这份抽取是否仍然对得上当前证据。
 *
 * 旧哈希不含关系判定与断言 key，所以哈希相等证明不了什么；这里按包自己是哪种来源分别核对：
 * 脚手架包必须与当前证据算出的节点集合一致，模型包必须让每个锚点都能落到当前断言上。
 * @param {object} material
 * @returns {boolean}
 */
export function extractBundleMatchesEvidence(material) {
  const bundle = material?.extractBundle
  if (!bundle) return true
  const assertions = Array.isArray(material.assertions) ? material.assertions : []
  const keys = new Set(assertions.map((item) => item?.key).filter((key) => typeof key === 'string'))
  const nodes = Array.isArray(bundle.nodes) ? bundle.nodes : []
  const links = Array.isArray(bundle.links) ? bundle.links : []

  // 脚手架那部分必须按当前证据重算。关系判定变了不改变节点 id，只改变 support / confidence，
  // 只比 id 集合发现不了；而且这一半与包里有没有模型节点无关，混在模型分支里就会漏判。
  const expected = buildExtractScaffoldDelta(material)
  // 比对比的是「这份脚手架讲的形状是否还成立」：节点与边的集合，加上每条边的 support。
  // 不含 confidence —— 调高置信度是合法的深挖产出，不该因此作废整包。
  const fingerprint = (value) => JSON.stringify({
    nodes: [...(value.nodes ?? [])].map((node) => [node.id, node.kind, node.support]).sort(),
    links: [...(value.links ?? [])].map((link) => [link.id, link.fromRef, link.toRef, link.support]).sort(),
  })
  // 升级前的包没有 origin：按 id 前缀认回脚手架那一半，不能整份跳过比对——
  // 关系判定变了只改 support / confidence，跳过就等于让旧判定永久通过。
  const isScaffold = (value) => value?.origin === 'scaffold'
    || (value?.origin !== 'model' && String(value?.id ?? '').startsWith('scaffold:'))
  const scaffoldNodes = nodes.filter(isScaffold)
  const scaffoldLinks = links.filter(isScaffold)
  // 纯模型包没有脚手架那半可比，只核对锚点；只有带脚手架节点的包才要求那半与当前证据一致。
  const hasScaffoldPart = scaffoldNodes.length > 0 || scaffoldLinks.length > 0
    || nodes.some((node) => node.origin === 'scaffold')
  if (hasScaffoldPart && fingerprint({ nodes: scaffoldNodes, links: scaffoldLinks }) !== fingerprint(expected)) {
    return false
  }

  // 模型那部分无法重算，只能核对锚点：指向已消失断言的锚点说明证据换了。
  // 没有 assertionKey 的锚点（`materialId` + `ref`）解析不了断言，不能据此判为不一致，
  // 否则每次采集都会把完成的深挖重建掉。
  return nodes.every((node) => (node.evidenceAnchors ?? []).every((anchor) => (
    typeof anchor?.assertionKey !== 'string' || keys.has(anchor.assertionKey)
  )))
}

/**
 * 已有非 no_model 封印时跳过，避免覆盖模型深挖。
 * @param {object} material
 */
export function shouldSkipExtractScaffold(material) {
  const bundle = material?.extractBundle
  if (!bundle?.sealed) return false
  const abstain = bundle.completeness?.abstainReasons
  // 脚手架封印是确定性的占位，重建零成本；留着旧版本反而会把已被取代的节点当成结论。
  if (Array.isArray(abstain) && abstain.includes('no_model')) return false
  // 模型封印保留，但它必须仍然对得上当前证据。
  return extractBundleMatchesEvidence(material)
}

/**
 * @param {object} material
 * @returns {{nodes: object[], links: object[]}}
 */
export function buildExtractScaffoldDelta(material) {
  const evidence = material.evidence ?? {}
  const assertions = Array.isArray(material.assertions)
    ? material.assertions
    : (Array.isArray(material.assertions?.assertions) ? material.assertions.assertions : [])
  const byCol = new Map()
  for (const item of assertions) {
    if (item?.kind === 'column' && item.payload?.name) byCol.set(String(item.payload.name), item.key)
  }
  const tableKey = assertions.find((item) => item?.kind === 'table')?.key ?? 'table'
  const table = evidence.table ?? assertions.find((item) => item?.kind === 'table')?.payload?.name ?? 'table'
  const tableTitle = String(evidence.comment || table).trim() || table
  const materialId = material.id
  const nodes = []
  const links = []
  const nodeIds = new Set()

  const addNode = (node) => {
    if (!node?.id || nodeIds.has(node.id)) return
    nodeIds.add(node.id)
    nodes.push(node)
  }

  addNode({
    id: `scaffold:domain:${table}`,
    kind: 'domain',
    title: tableTitle,
    support: 'direct',
    confidence: 0.55,
    evidenceAnchors: [{ materialId, assertionKey: tableKey }],
    aliases: tableTitle === table ? [] : [table],
    rationale: 'rule_scaffold: table comment or name',
  })

  const pk = new Set(evidence.primaryKey ?? [])
  for (const column of evidence.columns ?? []) {
    const name = column?.name
    if (!name) continue
    const comment = String(column.comment ?? '').trim()
    const assertionKey = byCol.get(name) ?? `col:${name}`
    const anchor = [{ materialId, assertionKey }]
    if (pk.has(name) || column.role === 'identifier') {
      addNode({
        id: `scaffold:role:${table}.${name}`,
        kind: 'role',
        title: comment || name,
        support: 'direct',
        confidence: 0.5,
        evidenceAnchors: anchor,
        aliases: comment && comment !== name ? [name] : [],
        rationale: 'rule_scaffold: identifier/primary key',
      })
      continue
    }
    if (column.dictionary || column.role === 'enum') {
      addNode({
        id: `scaffold:concept:${table}.${name}`,
        kind: 'concept',
        title: comment || name,
        support: 'direct',
        confidence: 0.5,
        evidenceAnchors: anchor,
        aliases: comment && comment !== name ? [name] : [],
        rationale: 'rule_scaffold: dictionary/enum column',
      })
      continue
    }
    if (column.role === 'measure' && comment) {
      addNode({
        id: `scaffold:metric:${table}.${name}`,
        kind: 'metric',
        title: comment,
        support: 'direct',
        confidence: 0.45,
        evidenceAnchors: anchor,
        aliases: [name],
        rationale: 'rule_scaffold: measure with comment',
      })
      continue
    }
    if (comment) {
      addNode({
        id: `scaffold:concept:${table}.${name}`,
        kind: 'concept',
        title: comment,
        support: 'direct',
        confidence: 0.4,
        evidenceAnchors: anchor,
        aliases: [name],
        rationale: 'rule_scaffold: column comment',
      })
    }
  }

  for (const rel of evidence.relations ?? []) {
    if (rel?.verdict !== 'accepted' && rel?.verdict !== 'review') continue
    const fromId = `scaffold:role:${rel.fromTable}.${rel.fromColumn}`
    const toId = `scaffold:role:${rel.toTable}.${rel.toColumn}`
    // Ensure endpoints exist as role nodes even if not PK on this table.
    addNode({
      id: fromId,
      kind: 'role',
      title: `${rel.fromTable}.${rel.fromColumn}`,
      support: rel.verdict === 'accepted' ? 'direct' : 'indirect',
      confidence: rel.verdict === 'accepted' ? 0.5 : 0.35,
      evidenceAnchors: [{ materialId, assertionKey: byCol.get(rel.fromColumn) ?? `col:${rel.fromColumn}` }],
      rationale: 'rule_scaffold: relation endpoint',
    })
    addNode({
      id: toId,
      kind: 'role',
      title: `${rel.toTable}.${rel.toColumn}`,
      support: rel.verdict === 'accepted' ? 'direct' : 'indirect',
      confidence: rel.verdict === 'accepted' ? 0.5 : 0.35,
      evidenceAnchors: [{
        materialId,
        ref: `relation:${rel.fromTable}.${rel.fromColumn}->${rel.toTable}.${rel.toColumn}`,
      }],
      rationale: 'rule_scaffold: relation endpoint',
    })
    links.push({
      id: `scaffold:link:${rel.fromTable}.${rel.fromColumn}->${rel.toTable}.${rel.toColumn}`,
      fromRef: fromId,
      toRef: toId,
      predicate: 'associates_with',
      support: rel.verdict === 'accepted' ? 'direct' : 'indirect',
      confidence: rel.verdict === 'accepted' ? 0.55 : 0.35,
      evidenceAnchors: [{
        materialId,
        ref: `relation:${rel.fromTable}.${rel.fromColumn}->${rel.toTable}.${rel.toColumn}`,
      }],
    })
  }

  return { nodes, links }
}

/**
 * 规则脚手架 completeness（no_model + rule_scaffold 说明）。
 */
export function scaffoldCompleteness() {
  return {
    complete: false,
    score: 0.2,
    gaps: [{
      kind: 'other',
      detail: 'rule_scaffold: deterministic extract from L0; model deep extract skipped',
      severity: 'warning',
    }],
    abstainReasons: ['no_model'],
  }
}

/**
 * 生成并封印脚手架 bundle；若应跳过则返回 null。
 * @param {object} material
 * @returns {object|null}
 */
export function buildScaffoldedExtractBundle(material) {
  if (shouldSkipExtractScaffold(material)) return null
  // 脚手架产出的节点由写入方盖章，调用方无法伪造。
  const delta = buildExtractScaffoldDelta(material)
  const nodes = delta.nodes.map((node) => ({ ...node, origin: 'scaffold' }))
  const links = delta.links.map((link) => ({ ...link, origin: 'scaffold' }))
  const brief = buildEvidenceBrief(material)
  const extractHash = extractHashOf({
    structureHash: material.structureHash,
    profileHash: material.profileHash,
    brief,
  })
  const staged = {
    ...material,
    extractBundle: {
      schemaVersion: 1,
      nodes,
      links,
      triage: { source: 'rule_scaffold' },
      rounds: [{ index: 0, addedNodes: nodes.length, addedLinks: links.length, verdict: null }],
      sealed: false,
      extractHash,
    },
  }
  return sealExtractBundle(staged, scaffoldCompleteness())
}
