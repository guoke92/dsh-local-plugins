import { check } from '@local/contracts'

// A single read view covers all batches. Never use sample counts to fill a failed batch.
export async function basicCounts(db, from, fields, signal) {
  let rows
  const columns = []
  async function batch(names) {
    signal.throwIfAborted()
    const sql = names.map((k, i) => 'COUNT(`' + k.replaceAll('`', '``') + '`) AS v' + i)
    let row
    try {
      ;[[row]] = await db.query('SELECT COUNT(*) AS n,' + sql.join(',') + ' FROM ' + from)
    } catch (err) {
      signal.throwIfAborted()
      if (![1118, 1153, 3024, 1969, 1111, 1055, 1038, 1436].includes(err.errno)) throw err
      if (names.length === 1) {
        columns.push({ field: names[0], status: 'failed', reason: err.code ?? String(err.errno) })
        return
      }
      const n = Math.ceil(names.length / 2)
      await batch(names.slice(0, n))
      await batch(names.slice(n))
      return
    }
    const total = Number(row.n)
    check(
      Number.isSafeInteger(total) && total >= 0 && (rows === undefined || rows === total),
      'inconsistent counts within observation',
    )
    rows = total
    for (const [i, field] of names.entries()) {
      const nonNull = Number(row['v' + i])
      check(Number.isSafeInteger(nonNull) && nonNull >= 0 && nonNull <= total, 'invalid field counts')
      columns.push({ field, rows, nonNull, nulls: rows - nonNull, missing: 0 })
    }
  }
  for (let start = 0; start < fields.length;) {
    let end = start,
      bytes = 0
    do {
      bytes += Buffer.byteLength(fields[end++]) + 32
    } while (end < fields.length && end - start < 64 && bytes < 8192)
    await batch(fields.slice(start, end))
    start = end
  }
  check(rows !== undefined, '全量基础统计未完成')
  return { rows, columns }
}

// Keep structure and operator names without carrying literal values from query predicates.
function shape(value, schema = false) {
  if (Array.isArray(value)) return value.map((x) => shape(x, schema))
  if (!value || typeof value !== 'object') return '[hidden]'
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      schema &&
      ['bsonType', 'type', 'required', 'additionalProperties'].includes(key) &&
      [v].flat().every((x) => typeof x === 'string' || typeof x === 'boolean')
        ? v
        : shape(v, schema),
    ]),
  )
}
export function mongoDetails(info, indexes) {
  const validator = info.options?.validator
  return {
    indexes: indexes.map((i) => ({
      name: i.name,
      columns: Object.keys(i.key),
      order: Object.values(i.key),
      unique: !!i.unique || i.name === '_id_',
      sparse: !!i.sparse,
      ttl: i.expireAfterSeconds,
      partial: i.partialFilterExpression && shape(i.partialFilterExpression),
    })),
    details: {
      schema: validator && shape(validator, !!validator.$jsonSchema),
      level: info.options?.validationLevel,
      action: info.options?.validationAction,
      literalsWithheld: true,
    },
    validatorPresent: !!validator,
    validator: validator?.$jsonSchema?.required ?? [],
  }
}
