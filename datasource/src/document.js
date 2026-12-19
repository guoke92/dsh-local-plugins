/**
 * 一张表的值域、字典标记和可关联字段。阈值只在这里。
 * 输入是已经采样的行，不访问数据库。
 */
import { sketch, resemblance, containment } from './minhash.js'

export const RELATION_RULES = Object.freeze({
  minRows: 20,
  minDistinct: 20,
  fkContainment: 0.9,
  keyUniqueness: 0.9,
  fkTargetMinDistinct: 100,
  dictMinNonNull: 20,
  valueListMax: 200,
})

const LARGE_TYPE = /(text|clob|blob|bytea|binary|json)/i
const TIME_TYPE = /^(timestamp|datetime|date|time|year|interval)/i
const NUMERIC_TYPE = /^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real|number|money)/i
const SENSITIVE_NAME = /(password|passwd|pwd|secret|token|phone|mobile|id_card|idcard|ssn|bank|card_no|email)/i

/**
 * 由采样行生成列事实，以及参与两两关联的草图。
 * @param {object} meta groupTableMeta 的一项，并带 rowCount
 * @param {{rows: object[], sampleMode: string}} sample
 * @param {{dictDistinctMax?: number, minhashK?: number}} policy
 */
export function buildTableFacts(meta, sample, policy = {}) {
  const rows = sample.rows ?? []
  const minhashK = policy.minhashK ?? 128
  const built = meta.columns.map((column) => buildColumn(meta, column, rows, { minhashK }))
  return {
    meta,
    columns: built.map((item) => item.column),
    keys: built.map((item) => item.key).filter(Boolean),
    terms: [],
    sampleMode: sample.sampleMode,
    sampleRows: rows.length,
  }
}

/**
 * 可关联字段两两计算 Jaccard，再由两侧包含率决定方向。
 * 两边都叫 id 的列不配对。已经声明的外键不重复推断。
 * @param {object[]} keys buildTableFacts 收集的草图
 * @param {{fromTable: string, fromColumn: string, toTable: string, toColumn: string}[]} [declared]
 */
export function discoverRelations(keys, declared = []) {
  const found = []
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const left = keys[i]
      const right = keys[j]
      if (sameTable(left.table, right.table)) continue
      if (sampleRows(left) < RELATION_RULES.minRows || sampleRows(right) < RELATION_RULES.minRows) continue
      if (left.partial || right.partial) continue
      if (left.bareId && right.bareId) continue
      if (isDeclared(declared, left, right)) continue
      const jaccard = jaccardOf(left, right)
      const relation = judgeRelation(left, right, jaccard)
      if (relation) found.push(relation)
    }
  }
  found.sort((a, b) => relationKey(a).localeCompare(relationKey(b)))
  return found
}

/**
 * 用给定的 Jaccard 判断一对字段。测试和 discoverRelations 共用。
 * @param {object} left
 * @param {object} right
 * @param {number|null} jaccard
 */
/**
 * 用精确命中数判断一对字段。hits 是两侧不同值的交集大小。
 * 采样不完整的一侧不在这里比较，由采集时的回表查询补上。
 * @param {object} left
 * @param {object} right
 * @param {number} hits
 * @param {object[]} [declared]
 */
export function judgeOverlap(left, right, hits, declared = []) {
  if (sameTable(left.table, right.table)) return null
  if (sampleRows(left) < RELATION_RULES.minRows || sampleRows(right) < RELATION_RULES.minRows) return null
  if (left.bareId && right.bareId) return null
  if (isDeclared(declared, left, right)) return null
  const inter = Math.max(0, Math.min(Number(hits) || 0, left.distinct, right.distinct))
  const denom = left.distinct + right.distinct - inter
  const jaccard = denom <= 0 ? 0 : inter / denom
  return judgeRelation(left, right, jaccard)
}

export function judgeRelation(left, right, jaccard) {
  if (jaccard == null) return null
  const cover = containment(jaccard, left.distinct, right.distinct)
  const leftInRight = cover.aInB ?? 0
  const rightInLeft = cover.bInA ?? 0
  // 两边取值重合，只说明它们可能指向同一个业务对象，不是这两张表互相外键。
  // 用户 id、对话 id 这类共享语义由采集/编译来写成一个概念，不在这里两两出关系。
  if (leftInRight >= RELATION_RULES.fkContainment && isKey(right)) {
    return relationOf(left, right, leftInRight, rightInLeft, jaccard, 'directed', 'accepted')
  }
  if (rightInLeft >= RELATION_RULES.fkContainment && isKey(left)) {
    return relationOf(right, left, rightInLeft, leftInRight, jaccard, 'directed', 'accepted')
  }
  return null
}

/**
 * 把一张表的事实和全库关系收成 db.table 证据。
 * @param {object} partial buildTableFacts 的结果
 * @param {object[]} relations
 * @param {object[]} foreignKeys 绝对形式的声明外键
 */
export function evidenceFor(partial, relations, foreignKeys) {
  const table = partial.meta.tableKey
  const known = partial.meta.rowCountKnown !== false
  return {
    kind: 'db.table',
    table,
    comment: partial.meta.comment ?? null,
    rowCount: known ? (partial.meta.rowCount ?? 0) : null,
    ...(known ? {} : { rowCountKnown: false }),
    sampleRows: partial.sampleRows,
    sampleMode: partial.sampleMode,
    ...(Number.isFinite(partial.sampleLimit) ? { sampleLimit: partial.sampleLimit } : {}),
    ...(partial.sampleTruncated ? { sampleTruncated: true } : {}),
    primaryKey: partial.meta.primaryKey ?? [],
    indexes: partial.meta.indexes ?? [],
    declaredForeignKeys: foreignKeys.filter((fk) => sameTable(fk.fromTable, table) || sameTable(fk.toTable, table)),
    columns: partial.columns.map((column) => ({ ...column, sampleRows: partial.sampleRows })),
    relations: relations.filter((rel) => sameTable(rel.fromTable, table) || sameTable(rel.toTable, table)),
    terms: partial.terms,
  }
}

/**
 * 把各表声明的外键收成绝对端点，供关系和证据过滤。
 * @param {object[]} partials
 */
export function declaredEndpoints(partials) {
  const foreignKeys = []
  const pairs = []
  for (const partial of partials) {
    for (const fk of partial.meta.foreignKeys ?? []) {
      foreignKeys.push({
        fromTable: partial.meta.tableKey,
        fromColumns: fk.columns,
        toTable: fk.refTable,
        toColumns: fk.refColumns,
      })
      fk.columns.forEach((column, index) => {
        pairs.push({
          fromTable: partial.meta.tableKey,
          fromColumn: column,
          toTable: fk.refTable,
          toColumn: fk.refColumns[index],
        })
      })
    }
  }
  return { foreignKeys, pairs }
}

function buildColumn(meta, column, rows, { minhashK }) {
  const raw = rows.map((row) => row[column.name])
  const role = columnRole(column, meta.primaryKey, raw)
  const nullCount = raw.filter((value) => canonical(value) == null).length
  const nonNullValues = []
  for (const value of raw) {
    const text = canonical(value)
    if (text != null) nonNullValues.push(text)
  }
  const nonNullCount = nonNullValues.length
  const known = meta.rowCountKnown !== false && Number.isFinite(meta.rowCount)
  const population = known ? meta.rowCount : rows.length
  if (!known && rows.length === 0) {
    return { column: fact(column, role === 'masked' ? 'masked' : role, 0, 0, 0, false, { kind: 'summary', note: 'unsampled' }, false, 0, false), key: null }
  }
  if (population === 0) {
    return { column: fact(column, role === 'masked' ? 'masked' : role, nullCount, 0, 0, false, { kind: 'summary', note: 'empty' }, false, rows.length, true), key: null }
  }
  if (role === 'masked') {
    return {
      column: fact(column, role, nullCount, nonNullCount, 0, false, { kind: 'redacted' }, false, rows.length, false),
      key: null,
    }
  }
  if (role === 'large') {
    const maxLength = nonNullValues.reduce((max, value) => Math.max(max, value.length), 0)
    return {
      column: fact(column, role, nullCount, nonNullCount, 0, false, { kind: 'length', maxLength }, false, rows.length, false),
      key: null,
    }
  }
  const counts = new Map()
  for (const value of nonNullValues) counts.set(value, (counts.get(value) ?? 0) + 1)
  const distinctValues = [...counts.keys()]
  const distinctCount = distinctValues.length
  const distinctApprox = !known || population > rows.length
  const range = rangeOf(distinctValues)
  const small = population < RELATION_RULES.minRows || nonNullCount < RELATION_RULES.dictMinNonNull
  const labels = dictionaryLabels(column.comment)
  // 注释里逐项写了取值含义才标成字典。列名像不像批次号、创建人，不在这里判断。
  const dictionary = labels.size > 0 && role !== 'masked' && role !== 'large' && role !== 'time'
  const nextRole = dictionary ? 'enum' : role
  let domain
  if (small) domain = { kind: 'summary', note: 'sample-small' }
  else if (nextRole === 'identifier' || role === 'time' || (role === 'measure' && !dictionary)) {
    domain = { kind: 'range', min: range.min, max: range.max }
  } else if (dictionary || listsValues(role, distinctCount, nonNullCount)) {
    domain = { kind: 'values', values: valueList(counts, nonNullCount, labels) }
  } else {
    domain = { kind: 'summary' }
  }
  const eligible = !small && role !== 'time' && distinctCount >= RELATION_RULES.minDistinct
  const mins = eligible ? sketch(distinctValues, minhashK) : null
  return {
    column: fact(column, nextRole, nullCount, nonNullCount, distinctCount, distinctApprox, domain, dictionary, rows.length, true),
    key: mins ? {
      table: meta.tableKey,
      column: column.name,
      distinct: distinctCount,
      nonNull: nonNullCount,
      rowCount: population,
      uniqueness: nonNullCount === 0 ? 0 : distinctCount / nonNullCount,
      bareId: column.name === 'id',
      partial: !known || population > rows.length,
      probe: role === 'identifier',
      values: distinctValues,
      mins,
    } : null,
  }
}

function fact(column, role, nullCount, nonNullCount, distinctCount, distinctApprox, domain, dictionary, sampleRows, counted) {
  const sampled = Number(sampleRows) || 0
  return {
    name: column.name,
    dataType: column.dataType,
    nullable: column.nullable,
    defaultValue: column.defaultValue ?? null,
    comment: column.comment ?? null,
    role,
    nullCount,
    nonNullCount,
    distinctCount,
    distinctApprox,
    nullRate: sampled > 0 ? round4(nullCount / sampled) : null,
    cardinality: counted ? distinctCount : null,
    selectivity: counted && nonNullCount > 0 ? round4(distinctCount / nonNullCount) : null,
    domain,
    dictionary,
  }
}

function columnRole(column, primaryKey, raw) {
  if (SENSITIVE_NAME.test(column.name)) return 'masked'
  const dataType = String(column.dataType ?? '')
  if (LARGE_TYPE.test(dataType) || declaredLength(dataType) > 128) return 'large'
  if (TIME_TYPE.test(dataType)) return 'time'
  const maxLen = raw.reduce((max, value) => {
    const text = canonical(value)
    return text == null ? max : Math.max(max, text.length)
  }, 0)
  if (primaryKey.includes(column.name)) return 'identifier'
  if (NUMERIC_TYPE.test(dataType)) return 'measure'
  if (maxLen > 128) return 'large'
  return 'text'
}

/**
 * 从字段注释里抽出「取值 → 含义」。注释里写了才有，不靠列名或取值形状判断。
 * @param {unknown} comment
 * @returns {Map<string, string>}
 */
export function dictionaryLabels(comment) {
  const text = String(comment ?? '')
  const labels = new Map()
  const coded = /([A-Za-z0-9_-]{1,32})\s*[-:：=]\s*([^,，;；、|\n]{1,40})/g
  for (const match of text.matchAll(coded)) {
    const value = match[1].trim()
    const label = match[2].trim()
    if (value && label && value !== label) labels.set(value, label)
  }
  return labels
}

function jaccardOf(left, right) {
  if (Array.isArray(left.values) && Array.isArray(right.values)) {
    const set = new Set(right.values)
    let inter = 0
    for (const value of left.values) if (set.has(value)) inter++
    const denom = left.values.length + right.values.length - inter
    return denom === 0 ? 0 : inter / denom
  }
  return resemblance(left.mins, right.mins)
}

function listsValues(role, distinctCount, nonNullCount) {
  if (role !== 'text') return false
  if (distinctCount < 2 || distinctCount > RELATION_RULES.valueListMax) return false
  if (nonNullCount === 0) return false
  return distinctCount / nonNullCount < 0.9
}

function sampleRows(side) {
  return side.rowCount ?? side.nonNull ?? 0
}

function valueList(counts, nonNull, labels = new Map()) {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([value, count]) => ({
      value,
      count,
      share: nonNull === 0 ? 0 : Math.round((count / nonNull) * 1e6) / 1e6,
      ...(labels.get(value) ? { label: labels.get(value) } : {}),
    }))
}

function rangeOf(values) {
  if (values.length === 0) return { min: null, max: null }
  if (values.every((value) => /^-?\d+$/.test(value))) {
    let min = values[0]
    let max = values[0]
    for (const value of values) {
      if (cmpInt(value, min) < 0) min = value
      if (cmpInt(value, max) > 0) max = value
    }
    return { min, max }
  }
  const sorted = [...values].sort()
  return { min: sorted[0], max: sorted[sorted.length - 1] }
}

function cmpInt(left, right) {
  const a = BigInt(left)
  const b = BigInt(right)
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function declaredLength(dataType) {
  const match = /(?:var)?char\((\d+)\)/i.exec(String(dataType))
  return match ? Number(match[1]) : 0
}

function canonical(value) {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'bigint') return value.toString()
  return String(value)
}

function isKey(side) {
  return side.uniqueness >= RELATION_RULES.keyUniqueness && side.distinct >= RELATION_RULES.fkTargetMinDistinct
}

function relationOf(from, to, containmentRate, reverse, jaccard, kind, verdict) {
  const relation = {
    kind,
    fromTable: from.table,
    fromColumn: from.column,
    toTable: to.table,
    toColumn: to.column,
    containment: round4(containmentRate),
    reverseContainment: round4(reverse),
    jaccard: round4(jaccard),
    fromDistinct: from.distinct,
    toDistinct: to.distinct,
    fromUniqueness: round4(from.uniqueness ?? 0),
    toUniqueness: round4(to.uniqueness),
    fromRows: Number.isFinite(from.rowCount) ? from.rowCount : null,
    toRows: Number.isFinite(to.rowCount) ? to.rowCount : null,
    verdict,
  }
  return relation
}

function isDeclared(declared, left, right) {
  return declared.some((pair) => (
    (sameTable(pair.fromTable, left.table) && pair.fromColumn === left.column && sameTable(pair.toTable, right.table) && pair.toColumn === right.column)
    || (sameTable(pair.fromTable, right.table) && pair.fromColumn === right.column && sameTable(pair.toTable, left.table) && pair.toColumn === left.column)
  ))
}

function sameTable(left, right) {
  return left === right || String(left).endsWith(`.${right}`) || String(right).endsWith(`.${left}`)
}

function relationKey(rel) {
  return `${rel.fromTable}.${rel.fromColumn}->${rel.toTable}.${rel.toColumn}`
}

function round4(value) {
  return Math.round(value * 10000) / 10000
}
