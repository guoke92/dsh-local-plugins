import { check, overlap } from '@local/contracts'
import { digest } from './database.js'

const sensitive =
  /password|secret|token|credential|passwordhash|authorization|email|phone|mobile|身份证|密码|手机|密钥/i
export function redact(text) {
  return String(text)
    .replace(/(?:password|token|secret|api[_-]?key|密钥)\s*[:=]\s*["']?[^"'\s,;]+/gi, '[已隐藏]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]+|\b1\d{10}\b/g, '[已隐藏]')
}
export const type = (v) =>
  v === null
    ? 'null'
    : v === undefined
      ? 'missing'
      : (v && typeof v === 'object' && Object.getPrototypeOf(v)?._bsontype) ||
        (Array.isArray(v) ? 'array' : v instanceof Date ? 'date' : typeof v)
export function cell(v) {
  if (type(v) === 'number')
    check(Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v)), 'unsafe numeric precision')
  return [
    type(v),
    (v && typeof v === 'object' && type(v) !== 'object' && type(v) !== 'array' && type(v) !== 'date') ||
    typeof v === 'bigint'
      ? String(v)
      : v,
  ]
}
export function get(row, path) {
  if (row && Object.getPrototypeOf(row) === null && Object.hasOwn(row, path)) return row[path]
  return path.split('.').reduce((v, k) => (v != null && Object.hasOwn(v, k) ? v[k] : undefined), row)
}
const scalar = (v) => !['undefined', 'missing', 'null', 'array', 'object', 'Binary'].includes(type(v))
export const mask = (v) =>
  String(v)
    .slice(0, 48)
    .replace(/[0-9]/g, '#')
    .replace(/[a-zA-Z]/g, 'a')
    .replace(/[^\x20-\x7e]/g, '*')

// Expressions are declarations. Keep their structure, withhold literal payloads.
function definition(value) {
  return JSON.parse(
    JSON.stringify(value, (key, x) =>
      typeof x === 'string' ? redact(x.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"/g, "'[hidden]'")) : x,
    ),
  )
}

/** The sample may combine windows. Do not turn its distribution into a population estimate. */
export function describe(meta, rows, method) {
  const names = new Set([
    ...meta.columns.map((c) => c.name),
    ...(meta.validator ?? []),
    ...(meta.indexes ?? []).flatMap((i) => i.columns ?? []).filter((k) => typeof k === 'string'),
  ])
  const omitted = new Set()
  const paths = (row, prefix = '', depth = 0) => {
    for (const [key, v] of Object.entries(row)) {
      const path = prefix + key
      if (depth >= 8 || names.size >= 2048 || key.includes('.') || key.startsWith('$')) {
        omitted.add(path)
        continue
      }
      names.add(path)
      if (type(v) === 'object') paths(v, path + '.', depth + 1)
    }
  }
  rows.forEach((row) => paths(row))
  const fields = [...names].map((path) => {
    const values = rows.map((row) => get(row, path))
    const types = new Map()
    for (const v of values) types.set(type(v), (types.get(type(v)) ?? 0) + 1)
    const nonNull = values.filter((v) => v != null)
    const scalars = values.filter(scalar)
    const arrays = values.filter(Array.isArray)
    const descriptor = meta.columns.find((c) => c.name === path)
    return {
      path,
      declared: descriptor?.dataType,
      ...(descriptor?.details && { definition: definition(descriptor.details) }),
      nullable: descriptor?.nullable,
      ordinal: descriptor?.ordinal,
      defaultValue:
        descriptor && Object.hasOwn(descriptor, 'defaultValue')
          ? sensitive.test(path)
            ? '[已隐藏]'
            : descriptor.defaultValue == null
              ? null
              : redact(descriptor.defaultValue)
          : undefined,
      collation: descriptor?.collation,
      comment: descriptor?.comment ? redact(descriptor.comment) : undefined,
      types: Object.fromEntries(types),
      nonNull: nonNull.length,
      distinct:
        scalars.length === nonNull.length ? new Set(scalars.map((v) => JSON.stringify(cell(v)))).size : null,
      ...(arrays.length
        ? {
            arrays: arrays.length,
            emptyArrays: arrays.filter((a) => !a.length).length,
            elements: arrays.reduce((n, a) => n + a.length, 0),
            elementTypes: [...new Set(arrays.flat().map(type))],
          }
        : {}),
      shapes: sensitive.test(path) ? [] : [...new Set(scalars.slice(0, 10).map(mask))].slice(0, 3),
    }
  })
  const parents = fields.filter((f) => f.arrays).map((f) => f.path)
  for (const f of fields) {
    const parent = parents.find((k) => f.path.startsWith(k + '.'))
    if (!parent) continue
    // Index metadata may introduce a path through an array. A document
    // lookup at that path is not a sample of the elements.
    Object.assign(f, { arrayParent: parent, nonNull: null, distinct: null, types: {}, shapes: [] })
  }
  return {
    kind: 'profile',
    generation: meta.generation,
    rows: meta.rows,
    sampled: rows.length,
    method,
    fields,
    omitted: [...omitted].slice(0, 32),
    primaryKey: meta.primaryKey ?? [],
    indexes: definition(meta.indexes ?? []),
    details: meta.details && definition(meta.details),
    primaryParts: meta.primaryParts && definition(meta.primaryParts),
    foreignKeys: meta.foreignKeys ?? [],
    comment: redact(meta.comment ?? ''),
    validator: meta.validator,
    validatorPresent: meta.validatorPresent,
  }
}

export async function profile(read, table, strategy) {
  const meta = { ...(await read({ op: 'metadata', table })) }
  const basic = strategy?.fullBasic
    ? await read({ op: 'basicCounts', table, fields: meta.columns.map((c) => c.name) })
    : null
  meta.rows = basic?.rows ?? meta.rows ?? (await read({ op: 'count', table }))
  check(Number.isSafeInteger(meta.rows) && meta.rows >= 0, 'unknown count')
  const fields = meta.columns.map((c) => c.name)
  const order = meta.primaryKey ?? []
  const size = strategy?.sample ?? 200
  const split = meta.rows > size && !!order.length && size > 1 && strategy?.window !== 'prefix'
  const rows = meta.rows
    ? await read({ op: 'rows', fields, order, table, limit: split ? Math.ceil(size / 2) : size })
    : []
  if (split)
    rows.push(
      ...(await read({ op: 'rows', fields, order, table, limit: Math.floor(size / 2), reverse: true })),
    )
  check(!meta.rows || rows.length, 'sample unavailable')
  const data = describe(meta, rows, split ? 'key-ends' : order.length ? 'key-prefix' : 'prefix')
  // Shape and cardinality alone do not detect equal-length substitutions.
  data.sampleHash = digest(JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? String(v) : v)))
  data.exact = []
  if (basic) {
    const byName = new Map(basic.columns.map((x) => [x.field, x]))
    for (const f of data.fields) {
      const x = byName.get(f.path)
      f.sampleNonNull = f.nonNull
      f.sampleDistinct = f.distinct
      f.distinct = rows.length === meta.rows ? f.distinct : null
      f.basicComplete = !!x && !x.status && x.rows === meta.rows
      if (f.basicComplete) Object.assign(f, { nonNull: x.nonNull, nulls: x.nulls, missing: 0 })
      else f.basicFailure = x?.reason ?? '未完成全量统计'
    }
    data.basicComplete = data.fields.every((f) => f.basicComplete)
  }
  if (meta.rows && !strategy) {
    for (const f of data.fields.filter((f) => !f.nonNull && !f.arrayParent)) {
      try {
        data.exact.push(await presence(read, table, f.path))
      } catch (error) {
        if (error.name === 'AbortError') throw error
        data.exact.push({ field: f.path, status: 'failed', reason: '全量非空检查未完成' })
      }
    }
  }
  return data
}
export async function presence(read, table, field) {
  const x = await read({ op: 'presence', table, field })
  check(
    [x.nonNull, x.rows].every(Number.isSafeInteger) &&
      x.nonNull >= 0 &&
      ((x.distinct === null && x.types?.some((t) => ['array', 'object'].includes(t._id))) ||
        (Number.isSafeInteger(x.distinct) && 0 <= x.distinct && x.distinct <= x.nonNull)) &&
      x.nonNull <= x.rows,
    'invalid column statistics',
  )
  const { missing, nulls, ...stats } = x
  const missingCount = missing ?? 0
  const nullCount = nulls ?? x.rows - missingCount - x.nonNull
  check(
    [missingCount, nullCount].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      missingCount + nullCount + x.nonNull === x.rows,
    'invalid missing/null counts',
  )
  if (x.types)
    check(
      Array.isArray(x.types) &&
        x.types.every((t) => Number.isSafeInteger(t.n) && t.n >= 0) &&
        x.types.reduce((sum, t) => sum + t.n, 0) === x.rows,
      'invalid type distribution',
    )
  return { kind: 'presence', field, ...stats, missingCount, nullCount }
}
export function amount(v, scale) {
  check(scalar(v) && Number.isInteger(scale) && scale >= 0 && scale <= 30, 'invalid amount or scale')
  cell(v)
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v))
  check(m && (m[3]?.length ?? 0) <= scale, 'amount precision mismatch')
  return BigInt(m[1] + m[2] + (m[3] ?? '').padEnd(scale, '0'))
}
function key(row, keys, convert) {
  const values = keys.map((k) => get(row, k))
  if (values.some((v) => v == null)) return null
  check(values.every(scalar), 'structured key requires explicit scalar mapping')
  return JSON.stringify(values.map((v) => (convert === 'text' ? String(v) : cell(v))))
}
export function endpointFields(e) {
  return [
    ...new Set(
      [
        ...e.keys,
        ...(e.latest?.by ?? []),
        e.latest?.version,
        e.amount?.field,
        e.amount?.sign,
        ...Object.keys(e.filter ?? {}),
        e.window?.field,
      ].filter(Boolean),
    ),
  ]
}
// Group only the projected typed key, multiplicity and exact amount. The
// two endpoints share the partition function but never share raw records.
class PartitionedGroups {
  #parts = Array.from({ length: 64 }, () => new Map())
  size = 0
  part(key) {
    let n = 0
    for (let i = 0; i < key.length; i++) n = (Math.imul(n, 31) + key.charCodeAt(i)) | 0
    return this.#parts[n & 63]
  }
  get(key) {
    return this.part(key).get(key)
  }
  set(key, value) {
    const part = this.part(key)
    if (!part.has(key)) this.size++
    part.set(key, value)
  }
  *values() {
    for (const p of this.#parts) yield* p.values()
  }
  *[Symbol.iterator]() {
    for (const p of this.#parts) yield* p
  }
  clear() {
    for (const part of this.#parts) part.clear()
    this.size = 0
  }
}
export function groupRows(rows, e, integerKeys) {
  const collector = groupCollector(e, integerKeys)
  for (const row of rows) collector.add(row)
  return collector.finish()
}
export function groupCollector(e, integerKeys, partitioned = false) {
  check(Array.isArray(e.keys) && e.keys.length > 0 && new Set(e.keys).size === e.keys.length, 'keys required')
  check(e.convert === undefined || e.convert === 'text', 'unknown conversion')
  check(
    Object.keys(e).every((k) =>
      ['keys', 'table', 'ref', 'latest', 'window', 'amount', 'filter', 'convert'].includes(k),
    ),
    'unknown measurement option',
  )
  if (e.filter)
    check(
      !Array.isArray(e.filter) && typeof e.filter === 'object' && Object.values(e.filter).every(scalar),
      'scalar filters required',
    )
  if (e.amount) check(e.amount.field && Number.isInteger(e.amount.scale), 'invalid amount')
  const result = partitioned ? new PartitionedGroups() : new Map()
  let missing = 0,
    unmatchedAmount = 0n,
    unkeyedValues = 0,
    read = 0,
    selected = 0
  const by = e.latest ? new Map() : null
  if (by) check(e.latest.by?.length, 'latest requires identity')
  const start = Date.parse(e.window?.start),
    end = Date.parse(e.window?.end)
  if (e.window)
    check(
      [e.window.start, e.window.end].every((d) => /(?:Z|[+-]\d\d:\d\d)$/.test(d)) && start < end,
      'invalid window',
    )
  const filters = Object.entries(e.filter ?? {})
  function add(row) {
    read++
    if (
      !filters.every(([k, v]) =>
        integerKeys?.has(k) && v != null ? get(row, k) === BigInt(v) : get(row, k) === v,
      )
    )
      return
    if (e.window) {
      const date = get(row, e.window.field)
      check(
        date instanceof Date || (typeof date === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(date)),
        'explicit timezone required',
      )
      const t = date instanceof Date ? date.getTime() : Date.parse(date)
      check(Number.isFinite(t), 'invalid timestamp')
      if (t < start || t >= end) return
    }
    if (!by) return accept(row)
    const id = key(row, e.latest.by)
    const version = String(cell(get(row, e.latest.version))[1])
    check(id && /^\d+$/.test(version), 'missing identity or version')
    const old = by.get(id),
      n = BigInt(version)
    if (!old || n > old.n) by.set(id, { n, row })
    else if (n === old.n) old.tie = true
  }
  function accept(row) {
    selected++
    const id = key(row, e.keys, e.convert)
    if (id == null) missing++
    const g = (id == null ? undefined : result.get(id)) ?? { count: 0, sum: 0n }
    if (e.amount && (id != null || get(row, e.amount.field) != null)) {
      const { field, scale, sign, positive, negative } = e.amount
      const value = amount(get(row, field), scale)
      if (sign) {
        const dir = get(row, sign)
        check(
          value >= 0n && positive !== negative && dir != null && (dir === positive || dir === negative),
          'unknown sign',
        )
        g.sum += dir === negative ? -value : value
      } else g.sum += value
    }
    if (id == null) {
      if (e.amount && get(row, e.amount.field) != null) unkeyedValues++
      unmatchedAmount += g.sum
      return
    }
    if (e.convert) {
      const original = key(row, e.keys)
      check(!g.raw || g.raw === original, 'normalization collision')
      g.raw = original
    }
    g.count++
    result.set(id, g)
  }
  function finish() {
    if (by) {
      for (const { tie, row } of by.values()) {
        check(!tie, 'ambiguous latest version')
        accept(row)
      }
      by.clear()
    }
    let total = 0n,
      max = 0,
      duplicateGroups = 0,
      sharedRows = 0
    for (const g of result.values()) {
      if (e.convert) delete g.raw
      if (g.count > 1) {
        duplicateGroups++
        sharedRows += g.count
      }
      total += g.sum
      max = Math.max(max, g.count)
    }
    return {
      groups: result,
      stats: {
        read,
        selected,
        missing,
        max,
        duplicateGroups,
        sharedRows,
        distinct: result.size,
        duplicates: selected - missing - result.size,
        unkeyedValues: e.amount ? unkeyedValues : undefined,
        unkeyedAmount: unkeyedValues ? String(unmatchedAmount) : undefined,
        total: e.amount ? String(total) : undefined,
      },
    }
  }
  return { add, finish }
}

export function compare(left, right) {
  let i = 0,
    joinRows = 0,
    matchedLeft = 0,
    matchedRight = 0,
    l = 0n,
    r = 0n,
    mismatches = 0
  for (const [id, a] of left.groups) {
    const b = right.groups.get(id)
    if (!b) continue
    i++
    matchedLeft += a.count
    matchedRight += b.count
    joinRows += a.count * b.count
    l += a.sum
    r += b.sum
    if (a.sum !== b.sum) mismatches++
  }
  check(Number.isSafeInteger(joinRows), 'unsafe join count')
  const sums = left.stats.total != null && right.stats.total != null
  return {
    kind: 'measure',
    ...overlap(left.groups.size, right.groups.size, i),
    left: left.stats,
    right: right.stats,
    matchedLeft,
    matchedRight,
    joinRows,
    ...(sums ? { leftMatched: String(l), rightMatched: String(r), mismatches } : {}),
  }
}
// Limit pushdown to exact same-source key comparisons with known compatible storage types.
export function keyPushdown(a, b) {
  const classify = (side) => {
    if (side.b.type !== 'mysql') return null
    const e = side.endpoint
    if (
      !Object.keys(e).every((k) => ['keys', 'ref', 'table', 'filter'].includes(k)) ||
      !e.keys.length ||
      e.keys.length > 12 ||
      new Set(e.keys).size !== e.keys.length
    )
      return null
    if (e.filter && (Array.isArray(e.filter) || typeof e.filter !== 'object')) return null
    const kind = (k) => {
      if (sensitive.test(k)) return null
      const type = side.e.data.fields.find((f) => f.path === k)?.declared?.toLowerCase() ?? ''
      if (/^(bigint|int|integer|smallint|mediumint|tinyint)\b/.test(type)) return 'integer'
      if (/^varchar\b/.test(type)) return 'text'
      return null
    }
    for (const [k, v] of Object.entries(e.filter ?? {})) {
      const t = kind(k)
      if (
        !t ||
        !(t === 'text'
          ? typeof v === 'string'
          : Number.isSafeInteger(v) || (typeof v === 'string' && /^-?(0|[1-9]\d*)$/.test(v)))
      )
        return null
    }
    const types = e.keys.map(kind)
    return types.every(Boolean) ? types.join(',') : null
  }
  const l = classify(a)
  return !!l && (!b || (a.b.id === b.b.id && l === classify(b)))
}
export async function measure(read, endpoint, limit) {
  const fields = endpointFields(endpoint)
  check(fields.length && fields.every((k) => !sensitive.test(k)), 'restricted field')
  const rows = await read({ op: 'rows', table: endpoint.table, fields, limit: limit + 1 })
  check(rows.length <= limit, 'scan limit reached, incomplete evidence')
  return groupRows(rows, endpoint)
}

export async function domain(read, table, field, limit, push = false) {
  check(!sensitive.test(field), 'restricted field')
  if (push) {
    const d = await read({ op: 'domain', table, field })
    check(Number.isSafeInteger(d.rows) && d.rows >= 0, 'invalid population')
    const values = d.groups.map(({ v, n, bson }) => {
      check(scalar(v) && Number.isSafeInteger(Number(n)) && Number(n) > 0, 'invalid group')
      return { value: cell(v), n: Number(n), ...(bson ? { bson } : {}) }
    })
    check(values.reduce((n, v) => n + v.n, 0) <= d.rows, 'inconsistent domain')
    const truncated =
      d.truncated ||
      values.length > 500 ||
      values.some(({ value }) => {
        const k = JSON.stringify(value)
        return k.length > 80 || redact(k) !== k
      })
    return {
      kind: 'domain',
      method:
        push === 'snapshot' ? 'snapshot-domain' : push === 'mongodb' ? 'mongodb-domain' : 'mysql-domain',
      field,
      rows: d.rows,
      distinct: d.truncated ? null : values.length,
      truncated,
      values: truncated ? [] : values,
    }
  }
  const rows = await read({ op: 'rows', table, fields: [field], limit: limit + 1 })
  check(rows.length <= limit, 'scan limit reached')
  const values = new Map()
  for (const row of rows) {
    const v = get(row, field)
    if (!scalar(v)) continue
    const token = JSON.stringify(cell(v))
    const n = values.get(token) ?? 0
    values.set(token, n + 1)
  }
  const enumerate = values.size <= 500 && [...values.keys()].every((k) => k.length <= 80 && redact(k) === k)
  return {
    kind: 'domain',
    field,
    rows: rows.length,
    distinct: values.size,
    truncated: !enumerate,
    values: enumerate ? [...values].map(([k, n]) => ({ value: JSON.parse(k), n })) : [],
  }
}
export const fingerprint = (source) =>
  digest([
    source.type,
    source.host,
    source.port,
    source.database,
    source.username,
    source.createdAt,
    source.scope,
  ])
