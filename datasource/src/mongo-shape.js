/**
 * 从采样文档推断集合的顶层字段。不连接数据库。
 * 嵌套对象和数组记成 json。同名出现多种类型时也记成 json。
 */

const IDENT = /^[A-Za-z0-9_]+$/

/**
 * @param {object[]} docs
 * @returns {{name: string, dataType: string, nullable: boolean, defaultValue: null, comment: null, ordinal: number, primary: boolean}[]}
 */
export function inferMongoColumns(docs) {
  const rows = Array.isArray(docs) ? docs.filter((doc) => doc && typeof doc === 'object') : []
  const seen = new Map()
  for (const doc of rows) {
    for (const [name, value] of Object.entries(doc)) {
      if (!IDENT.test(name)) continue
      const current = seen.get(name) ?? { types: new Set(), present: 0, nulls: 0 }
      current.present += 1
      if (value == null) current.nulls += 1
      else current.types.add(valueKind(value))
      seen.set(name, current)
    }
  }
  if (!seen.has('_id')) seen.set('_id', { types: new Set(['objectId']), present: rows.length, nulls: 0 })
  const names = [...seen.keys()].sort((left, right) => (left === '_id' ? -1 : right === '_id' ? 1 : left < right ? -1 : 1))
  return names.map((name, index) => {
    const info = seen.get(name)
    return {
      name,
      dataType: dataTypeOf(info.types),
      nullable: name === '_id' ? false : info.nulls > 0 || info.present < rows.length,
      defaultValue: null,
      comment: null,
      ordinal: index + 1,
      primary: name === '_id',
    }
  })
}

/**
 * 采样行交给表文档前先变成标量。ObjectId 用十六进制，嵌套值用 JSON。
 * @param {object} doc
 */
export function plainMongoDocument(doc) {
  const out = {}
  for (const [key, value] of Object.entries(doc ?? {})) {
    if (!IDENT.test(key)) continue
    out[key] = plainMongoValue(value)
  }
  return out
}

function valueKind(value) {
  if (typeof value === 'string') return 'string'
  if (typeof value === 'boolean') return 'bool'
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'double'
  if (value instanceof Date) return 'date'
  if (value?._bsontype === 'ObjectId' || (typeof value?.toHexString === 'function' && value?._bsontype === 'ObjectId')) return 'objectId'
  if (typeof value?._bsontype === 'string') return value._bsontype
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object') return 'object'
  return 'string'
}

function dataTypeOf(types) {
  const list = [...types]
  // 样本里一个非空取值都没有时，类型仍未知。空集合不能当成 json。
  if (list.length === 0) return 'unknown'
  if (list.length !== 1) return 'json'
  const kind = list[0]
  if (kind === 'string') return 'varchar'
  if (kind === 'int' || kind === 'Long') return 'bigint'
  if (kind === 'double' || kind === 'Decimal128') return 'double'
  if (kind === 'bool' || kind === 'Boolean') return 'boolean'
  if (kind === 'date' || kind === 'Date') return 'datetime'
  if (kind === 'objectId' || kind === 'ObjectId') return 'objectId'
  return 'json'
}

function plainMongoValue(value) {
  if (value == null) return null
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') return value
  if (value instanceof Date) return value.toISOString()
  if (typeof value?.toHexString === 'function') return value.toHexString()
  if (typeof value === 'bigint') return value.toString()
  if (Array.isArray(value)) return JSON.stringify(value.map(plainMongoValue))
  if (typeof value === 'object') {
    if (typeof value._bsontype === 'string' && value._bsontype !== 'ObjectId' && typeof value.toString === 'function') return value.toString()
    const nested = {}
    for (const [key, item] of Object.entries(value)) nested[key] = plainMongoValue(item)
    return JSON.stringify(nested)
  }
  return String(value)
}
