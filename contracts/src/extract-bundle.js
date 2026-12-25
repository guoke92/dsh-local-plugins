/**
 * 采集深挖产物：挂在原料上的 ExtractBundle（非规范对象）。
 * nodes/links 可多、可假设；每条须有证据锚点。
 */
import { createHash } from 'node:crypto'
import { finish, isObj, isStr, isUnit, isStrArr } from './common.js'
import { validateCompletenessVerdict } from './completeness.js'
import { stableStringify } from './assertions.js'
import { SOURCE_TYPES } from './enums.js'

export const EXTRACT_SUPPORT = Object.freeze(['direct', 'indirect', 'implicit'])
export const EXTRACT_NODE_KINDS = Object.freeze([
  'concept', 'role', 'process', 'activity', 'document_type', 'event_type',
  'policy', 'metric', 'domain', 'label', 'other',
])

/**
 * 抽取节点与边的字段表。工具的 JSON Schema 与写库校验都从这一份生成，
 * 避免“工具说能写、校验说不能”的分叉。
 */
export const EXTRACT_ANCHOR_SPEC = Object.freeze({
  materialId: Object.freeze({ type: 'string', required: false, description: '原料 id。与 ref 一起定位，或与 assertionKey 一起指向该原料上的断言' }),
  assertionKey: Object.freeze({ type: 'string', required: false, description: '原料断言的 key' }),
  ref: Object.freeze({ type: 'string', required: false, description: '原料内的具名引用' }),
  sourceType: Object.freeze({ type: 'string', required: false, enum: SOURCE_TYPES, description: '来源种类：db、code、sql、doc、conversation' }),
  locator: Object.freeze({ type: 'string', required: false, description: '可打开的原文位置。库是表.列，代码是路径#符号，文档是 URI#段落' }),
  quote: Object.freeze({ type: 'string', required: false, description: '该位置上的原文摘录，必须能在原料正文里找到' }),
})

export const EXTRACT_NODE_SPEC = Object.freeze({
  id: Object.freeze({ type: 'string', required: true }),
  kind: Object.freeze({ type: 'string', required: true, enum: EXTRACT_NODE_KINDS }),
  title: Object.freeze({ type: 'string', required: true }),
  support: Object.freeze({ type: 'string', required: true, enum: EXTRACT_SUPPORT }),
  confidence: Object.freeze({ type: 'number', required: true }),
  evidenceAnchors: Object.freeze({ type: 'anchors', required: true }),
  aliases: Object.freeze({ type: 'stringArray', required: false }),
  rationale: Object.freeze({ type: 'string', required: false }),
})

export const EXTRACT_LINK_SPEC = Object.freeze({
  id: Object.freeze({ type: 'string', required: true }),
  fromRef: Object.freeze({ type: 'string', required: true }),
  toRef: Object.freeze({ type: 'string', required: true }),
  predicate: Object.freeze({ type: 'string', required: true }),
  support: Object.freeze({ type: 'string', required: true, enum: EXTRACT_SUPPORT }),
  confidence: Object.freeze({ type: 'number', required: true }),
  evidenceAnchors: Object.freeze({ type: 'anchors', required: true }),
  rationale: Object.freeze({ type: 'string', required: false }),
})

/**
 * 由字段表生成 JSON Schema 片段（用于工具参数）。
 * @param {object} spec
 * @returns {object}
 */
export function jsonSchemaOf(spec) {
  const properties = {}
  const required = []
  for (const [name, field] of Object.entries(spec)) {
    const out = { type: field.type }
    if (field.type === 'anchors') {
      out.type = 'array'
      out.items = {
        type: 'object',
        properties: jsonSchemaOf(EXTRACT_ANCHOR_SPEC).properties,
        additionalProperties: false,
      }
    } else if (field.type === 'stringArray') {
      out.type = 'array'
      out.items = { type: 'string' }
    }
    if (field.enum) out.enum = [...field.enum]
    if (field.description) out.description = field.description
    properties[name] = out
    if (field.required) required.push(name)
  }
  if (spec === EXTRACT_NODE_SPEC || spec === EXTRACT_LINK_SPEC) {
    properties.origin = { type: 'string', enum: ['model', 'scaffold'], description: '节点或关系的来源。模型提交时可省略' }
  }
  return required.length > 0
    ? { type: 'object', properties, required, additionalProperties: false }
    : { type: 'object', properties, additionalProperties: false }
}

/** 工具参数里 `collect_extract_commit.nodes` 的 JSON Schema。 */
export function extractNodeJsonSchema() {
  return jsonSchemaOf(EXTRACT_NODE_SPEC)
}

/** 工具参数里 `collect_extract_commit.links` 的 JSON Schema。 */
export function extractLinkJsonSchema() {
  return jsonSchemaOf(EXTRACT_LINK_SPEC)
}

/**
 * @param {object} anchor
 */
export function validateEvidenceAnchor(anchor) {
  if (!isObj(anchor)) return finish(['anchor must be an object'])
  const e = []
  const hasAssertion = isStr(anchor.assertionKey)
  const hasMaterial = isStr(anchor.materialId)
  const hasRef = isStr(anchor.ref)
  // 锚点要么指向原料里的断言，要么由原料 id 与具名引用共同定位。
  // 单独一个 `ref` 无法被解析，只会变成悬空证据。
  if (!hasAssertion && !(hasMaterial && hasRef)) {
    e.push('anchor needs assertionKey, or both materialId and ref')
  }
  if (hasRef && anchor.ref === 'unknown') e.push("anchor.ref must name a real referent, not 'unknown'")
  if (anchor.materialId !== undefined && !hasMaterial) {
    e.push('anchor.materialId must be a non-empty string when set')
  }
  if (anchor.sourceType !== undefined && anchor.sourceType !== null) {
    if (!SOURCE_TYPES.includes(anchor.sourceType)) e.push(`anchor.sourceType must be one of ${SOURCE_TYPES.join(', ')}`)
  }
  if (anchor.locator !== undefined && anchor.locator !== null) {
    if (!isStr(anchor.locator)) e.push('anchor.locator must be a non-empty string when set')
    else if (anchor.locator === 'unknown') e.push("anchor.locator must name a real position, not 'unknown'")
    else if (anchor.locator.length > 300) e.push('anchor.locator must be at most 300 characters')
  }
  if (anchor.quote !== undefined && anchor.quote !== null) {
    if (!isStr(anchor.quote)) e.push('anchor.quote must be a non-empty string when set')
    else if (anchor.quote.length > 400) e.push('anchor.quote must be at most 400 characters')
  }
  return finish(e)
}

/**
 * @param {object} node
 */
export function validateExtractNode(node) {
  if (!isObj(node)) return finish(['node must be an object'])
  const e = []
  if (!isStr(node.id)) e.push('node.id must be a non-empty string')
  if (!EXTRACT_NODE_KINDS.includes(node.kind)) e.push(`node.kind must be one of ${EXTRACT_NODE_KINDS.join(', ')}`)
  if (!isStr(node.title)) e.push('node.title must be a non-empty string')
  if (!EXTRACT_SUPPORT.includes(node.support)) e.push(`node.support must be one of ${EXTRACT_SUPPORT.join(', ')}`)
  if (!isUnit(node.confidence)) e.push('node.confidence must be in [0, 1]')
  if (!Array.isArray(node.evidenceAnchors) || node.evidenceAnchors.length === 0) {
    e.push('node.evidenceAnchors must be a non-empty array')
  } else {
    for (let i = 0; i < node.evidenceAnchors.length; i++) {
      const checked = validateEvidenceAnchor(node.evidenceAnchors[i])
      if (!checked.ok) e.push(...checked.errors.map((msg) => `evidenceAnchors[${i}]: ${msg}`))
    }
  }
  if (node.aliases !== undefined && !isStrArr(node.aliases)) e.push('node.aliases must be a string array')
  if (node.origin !== undefined && node.origin !== 'model' && node.origin !== 'scaffold') {
    e.push("node.origin must be 'model' or 'scaffold' when set")
  }
  if (node.rationale !== undefined && node.rationale !== null && typeof node.rationale !== 'string') {
    e.push('node.rationale must be a string when set')
  }
  return finish(e)
}

/**
 * @param {object} link
 */
export function validateExtractLink(link) {
  if (!isObj(link)) return finish(['link must be an object'])
  const e = []
  if (!isStr(link.id)) e.push('link.id must be a non-empty string')
  if (!isStr(link.fromRef)) e.push('link.fromRef must be a non-empty string')
  if (!isStr(link.toRef)) e.push('link.toRef must be a non-empty string')
  if (!isStr(link.predicate)) e.push('link.predicate must be a non-empty string')
  if (!EXTRACT_SUPPORT.includes(link.support)) e.push(`link.support must be one of ${EXTRACT_SUPPORT.join(', ')}`)
  if (!isUnit(link.confidence)) e.push('link.confidence must be in [0, 1]')
  if (!Array.isArray(link.evidenceAnchors) || link.evidenceAnchors.length === 0) {
    e.push('link.evidenceAnchors must be a non-empty array')
  } else {
    for (let i = 0; i < link.evidenceAnchors.length; i++) {
      const checked = validateEvidenceAnchor(link.evidenceAnchors[i])
      if (!checked.ok) e.push(...checked.errors.map((msg) => `evidenceAnchors[${i}]: ${msg}`))
    }
  }
  if (link.origin !== undefined && link.origin !== 'model' && link.origin !== 'scaffold') {
    e.push("link.origin must be 'model' or 'scaffold' when set")
  }
  return finish(e)
}

/**
 * @param {object} bundle
 */
export function validateExtractBundle(bundle) {
  if (!isObj(bundle)) return finish(['extractBundle must be an object'])
  const e = []
  if (bundle.schemaVersion !== 1) e.push('extractBundle.schemaVersion must be 1')
  if (!Array.isArray(bundle.nodes)) e.push('nodes must be an array')
  else {
    for (let i = 0; i < bundle.nodes.length; i++) {
      const checked = validateExtractNode(bundle.nodes[i])
      if (!checked.ok) e.push(...checked.errors.map((msg) => `nodes[${i}]: ${msg}`))
    }
  }
  if (!Array.isArray(bundle.links)) e.push('links must be an array')
  else {
    for (let i = 0; i < bundle.links.length; i++) {
      const checked = validateExtractLink(bundle.links[i])
      if (!checked.ok) e.push(...checked.errors.map((msg) => `links[${i}]: ${msg}`))
    }
  }
  if (bundle.completeness !== undefined) {
    const checked = validateCompletenessVerdict(bundle.completeness)
    if (!checked.ok) e.push(...checked.errors.map((msg) => `completeness: ${msg}`))
  }
  if (bundle.sealed !== undefined && typeof bundle.sealed !== 'boolean') e.push('sealed must be a boolean')
  if (bundle.extractHash !== undefined && (typeof bundle.extractHash !== 'string' || !/^[0-9a-f]{64}$/.test(bundle.extractHash))) {
    e.push('extractHash must be a sha256 hex string')
  }
  if (bundle.triage !== undefined && bundle.triage !== null && !isObj(bundle.triage)) {
    e.push('triage must be an object when set')
  }
  if (bundle.rounds !== undefined) {
    if (!Array.isArray(bundle.rounds)) e.push('rounds must be an array')
  }
  return finish(e)
}

/**
 * 规范化提取输入指纹，供跳过重挖。
 * @param {object} input
 */
export function extractHashOf(input) {
  return createHash('sha256').update(stableStringify(input), 'utf8').digest('hex')
}

/**
 * 合并增量节点/边（同 id 覆盖）。
 * @param {object} base
 * @param {{nodes?: object[], links?: object[]}} delta
 */
export function mergeExtractDelta(base, delta) {
  const nodesById = new Map((base?.nodes ?? []).map((node) => [node.id, node]))
  const linksById = new Map((base?.links ?? []).map((link) => [link.id, link]))
  for (const node of delta?.nodes ?? []) nodesById.set(node.id, node)
  for (const link of delta?.links ?? []) linksById.set(link.id, link)
  return {
    schemaVersion: 1,
    nodes: [...nodesById.values()],
    links: [...linksById.values()],
    triage: delta?.triage ?? base?.triage,
    extractHash: base?.extractHash,
    sealed: false,
    rounds: [...(base?.rounds ?? [])],
  }
}

/**
 * 本轮相对上一快照的有效新增数。
 * @param {object|null} before
 * @param {object} after
 */
export function countExtractAdditions(before, after) {
  const beforeNodes = new Set((before?.nodes ?? []).map((node) => node.id))
  const beforeLinks = new Set((before?.links ?? []).map((link) => link.id))
  let addedNodes = 0
  let addedLinks = 0
  for (const node of after?.nodes ?? []) if (!beforeNodes.has(node.id)) addedNodes++
  for (const link of after?.links ?? []) if (!beforeLinks.has(link.id)) addedLinks++
  return { addedNodes, addedLinks, total: addedNodes + addedLinks }
}
