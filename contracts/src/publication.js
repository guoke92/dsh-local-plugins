/**
 * 发布用的证据视图。
 * 原料正文保留采集时的原文，供摘录核对。页面和对象只呈现仍然有效的断言。
 */
import { isAssertionActive } from './assertions.js'

/**
 * @param {object} material
 * @returns {Set<string>}
 */
function inactiveKeys(material) {
  const keys = new Set()
  for (const item of material?.assertions ?? []) {
    if (!isAssertionActive(item) && typeof item?.key === 'string') keys.add(item.key)
  }
  return keys
}

/**
 * 被否决的列画像不再提供采样数字和字典。列本身仍由列断言决定。
 * @param {object} column
 */
function columnWithoutProfile(column) {
  return {
    ...column,
    dictionary: false,
    domain: null,
    nullRate: null,
    nullCount: null,
    nonNullCount: null,
    cardinality: null,
    selectivity: null,
    distinctCount: null,
    distinctApprox: false,
  }
}

/**
 * @param {object} evidence
 * @param {Set<string>} inactive
 */
function publishDbEvidence(evidence, inactive) {
  const columns = []
  for (const column of evidence.columns ?? []) {
    if (inactive.has(`col:${column.name}`)) continue
    columns.push(inactive.has(`prof:${column.name}`) ? columnWithoutProfile(column) : column)
  }
  return {
    ...evidence,
    columns,
    primaryKey: inactive.has('pk') ? [] : (evidence.primaryKey ?? []),
    indexes: (evidence.indexes ?? []).filter((index) => !inactive.has(`idx:${index.name}`)),
    declaredForeignKeys: (evidence.declaredForeignKeys ?? []).filter((fk) => {
      const id = `${(fk.fromColumns ?? []).join(',')}>${fk.toTable}.${(fk.toColumns ?? []).join(',')}`
      return !inactive.has(`fk:${id}`)
    }),
    relations: (evidence.relations ?? []).filter((rel) => {
      const id = `${rel.fromTable}.${rel.fromColumn}->${rel.toTable}.${rel.toColumn}`
      return !inactive.has(`assoc:${id}`)
    }),
    terms: (evidence.terms ?? []).filter((term) => !inactive.has(`term:${term.term}:${term.column}`)),
  }
}

/**
 * 没有被否决的断言时返回原证据，避免无谓复制。
 * 只过滤数据库证据：代码和文档的页面不从证据渲染，对象投影已经按断言跳过。
 * @param {object} material
 * @returns {object|undefined}
 */
export function evidenceForPublication(material) {
  const evidence = material?.evidence
  if (!evidence || typeof evidence !== 'object') return evidence
  const inactive = inactiveKeys(material)
  if (inactive.size === 0) return evidence
  if (evidence.kind === 'db.table') return publishDbEvidence(evidence, inactive)
  return evidence
}
