import { check } from '@local/contracts'
import { digest } from './database.js'
import { describe, mask, type, cell, get, amount, groupCollector, endpointFields } from './evidence.js'
import { restricted } from './comparison.js'

// Keep actual path segments. A null step means array traversal, not a field called "null".
export function inventory() {
  const paths = new Map(),
    parents = new Map()
  let docs = 0
  const visit = (v, steps) => {
    const id = JSON.stringify(steps),
      bson = type(v),
      t = ['Int32', 'Double'].includes(bson) ? 'number' : bson
    let f = paths.get(id)
    if (!f) {
      check(paths.size < 50000 && steps.length <= 200, '结构清点超限')
      f = {
        steps,
        path: steps.filter((k) => k !== null).join('.'),
        types: new Map(),
        documents: 0,
        occurrences: 0,
        emptyArrays: 0,
        arrays: 0,
        elements: 0,
        parent: JSON.stringify(steps.slice(0, -1)),
      }
      paths.set(id, f)
    }
    if (f.doc !== docs) {
      f.documents++
      f.doc = docs
    }
    if (t !== bson) {
      f.bsonTypes ??= {}
      f.bsonTypes[bson] = (f.bsonTypes[bson] ?? 0) + 1
    }
    f.types.set(t, (f.types.get(t) ?? 0) + 1)
    f.occurrences++
    if (
      ['string', 'number', 'boolean', 'date'].includes(t) &&
      !restricted(f.path) &&
      (!f.shapes || f.shapes.length < 3)
    ) {
      f.shapes ??= []
      const s = mask(v)
      if (!f.shapes.includes(s)) f.shapes.push(s)
    }
    if (Array.isArray(v)) {
      f.arrays++
      f.minLength = Math.min(f.minLength ?? Infinity, v.length)
      f.maxLength = Math.max(f.maxLength ?? 0, v.length)
      f.elements += v.length
      if (!v.length) f.emptyArrays++
      for (const item of v) visit(item, [...steps, null])
    } else if (t === 'object' && !Buffer.isBuffer(v)) {
      parents.set(id, (parents.get(id) ?? 0) + 1)
      for (const [k, value] of Object.entries(v)) visit(value, [...steps, k])
    }
  }
  return {
    add(row) {
      docs++
      for (const [k, v] of Object.entries(row)) visit(v, [k])
    },
    finish() {
      parents.set('[]', docs)
      const fields = [],
        variants = new Map()
      for (const f of paths.values())
        if (f.steps.at(-1) !== null) variants.set(f.path, (variants.get(f.path) ?? 0) + 1)
      for (const f of paths.values()) {
        const { doc, parent, types, steps, ...info } = f
        const level = steps.indexOf(null)
        const element = steps.at(-1) === null
        const eligible = element ? f.occurrences : (parents.get(parent) ?? 0)
        const usable =
          !element &&
          variants.get(f.path) === 1 &&
          steps.every((k) => k === null || (k && !k.includes('.') && !k.startsWith('$')))
        fields.push({
          ...info,
          steps,
          eligible,
          usable,
          types: Object.fromEntries(types),
          missing: eligible - f.occurrences,
          nulls: types.get('null') ?? 0,
          nonNull: f.occurrences - (types.get('null') ?? 0),
          arrayParent: level >= 0 ? steps.slice(0, level).join('.') : undefined,
        })
      }
      return { documents: docs, fields, complete: true }
    },
  }
}
export function applyInventory(profile, shape) {
  check(shape.complete && shape.documents === profile.rows, '结构清点不完整')
  const fields = new Map(profile.fields.map((f) => [f.path, f]))
  const structural = []
  for (const f of shape.fields) {
    if (!f.usable) {
      f.limitation = f.steps.at(-1) === null ? '数组元素层级' : '路径冲突或不支持直接投影'
      structural.push(f)
      if (f.steps.at(-1) !== null) fields.delete(f.path)
      continue
    }
    const old = fields.get(f.path)
    fields.set(f.path, {
      ...old,
      basicComplete: true,
      ...f,
      distinct: profile.sampled === profile.rows ? old?.distinct : null,
      sampleTypes: old?.types,
      grain: f.arrayParent ? 'element' : 'document',
      shapes: f.shapes ?? old?.shapes ?? [],
    })
  }
  profile.fields = [...fields.values()].map((f) =>
    f.basicComplete
      ? f
      : {
          ...f,
          documents: 0,
          occurrences: 0,
          missing: shape.documents,
          nonNull: 0,
          nulls: 0,
          basicComplete: true,
          declaredOnly: true,
        },
  )
  // A complete inventory supersedes sampling depth and path limits.
  profile.sampleOmitted = profile.omitted
  profile.omitted = []
  profile.basicComplete = shape.complete
  profile.structure = { documents: shape.documents, paths: shape.fields.length, structural, complete: true }
  return profile
}

export async function cutGroups(side, job) {
  const { endpoint, e } = side
  const fields = endpointFields(endpoint)
  check(
    fields.every((k) => !restricted(k)),
    'restricted field',
  )
  const { expand, ...spec } = endpoint
  const groups = groupCollector(spec, side.integerKeys, true)
  let documents = 0
  for await (const row of await side.read({ op: 'scan', table: e.asset, fields })) {
    documents++
    const values = expand ? (get(row, expand) ?? []) : [null]
    check(Array.isArray(values), '展开路径含非数组值')
    for (const item of values) {
      check(++job.scanned <= job.budget.scanRows, 'comparison scan budget exceeded')
      const projected = Object.create(null)
      for (const k of fields) {
        const v = expand && k.startsWith(expand + '.') ? get(item, k.slice(expand.length + 1)) : get(row, k)
        job.bytes += v == null ? 1 : Buffer.byteLength(String(v)) + 8
        check(job.bytes <= job.budget.scanBytes, 'comparison byte budget exceeded')
        if (v != null && side.integerKeys?.has(k)) {
          check(
            (typeof v === 'string' ||
              Number.isSafeInteger(v) ||
              typeof v === 'bigint' ||
              type(v) === 'Long') &&
              /^(0|-?[1-9]\d{0,19})$/.test(String(v)),
            'unsafe integer key',
          )
          projected[k] = BigInt(String(v))
        } else projected[k] = v
      }
      groups.add(projected)
    }
  }
  const result = groups.finish()
  Object.assign(result.stats, { documents, grain: expand ? 'element' : 'document', expand })
  return result
}

// One cursor supplies the population, structure and bounded head/tail sample,
// including on MongoDB deployments without snapshot sessions.
export async function profileMongo(read, table, strategy) {
  const meta = await read({ op: 'metadata', table })
  const shape = inventory(),
    head = [],
    tail = []
  const size = strategy?.sample ?? 200
  const prefix = strategy?.window === 'ends' ? Math.ceil(size / 2) : size
  let n = 0
  for await (const row of await read({ op: 'scan', table })) {
    shape.add(row)
    if (head.length < prefix) head.push(row)
    else if (size > prefix) tail[n++ % (size - prefix)] = row
  }
  const structure = shape.finish()
  const pos = tail.length ? n % tail.length : 0
  const sample = head.concat(tail.slice(pos), tail.slice(0, pos))
  const data = describe(
    { ...meta, rows: structure.documents },
    sample,
    tail.length ? 'cursor-ends' : 'cursor-prefix',
  )
  data.exact = []
  data.sampleHash = digest(JSON.stringify(sample, (_k, v) => (typeof v === 'bigint' ? String(v) : v)))
  return applyInventory(data, structure)
}

export async function readCut(cut, request, signal) {
  const { table, op, fields, field, limit, reverse, scale } = request
  signal.throwIfAborted()
  const meta = cut.metadata(table)
  if (op === 'metadata') return meta
  async function* scan(projection) {
    const shape = request.checkShape && inventory()
    for await (const row of cut.scan(table, projection)) {
      signal.throwIfAborted()
      shape?.add(row)
      yield row
    }
    if (shape) request.checkShape(shape.finish())
  }
  if (op === 'scan') return scan(fields)
  if (op === 'basicCounts') {
    if (cut.read) return cut.read(request)
    const columns = fields.map((field) => ({ field, nonNull: 0, missing: 0 }))
    let rows = 0
    for await (const row of scan(fields)) {
      rows++
      for (const item of columns) if (get(row, item.field) != null) item.nonNull++
    }
    return { rows, columns: columns.map((c) => ({ ...c, rows, nulls: rows - c.nonNull })) }
  }
  if (cut.read && ['count', 'rows', 'presence', 'domain', 'keyStats'].includes(op)) return cut.read(request)
  if (op === 'structure') {
    const shape = inventory()
    for await (const row of cut.scan(table, fields)) shape.add(row)
    return shape.finish()
  }
  if (op === 'rows') {
    const result = []
    let n = 0
    for await (const row of cut.scan(table)) {
      if (!reverse || n++ >= meta.rows - limit) result.push(row)
      if (result.length === limit) break
    }
    return reverse ? result.reverse() : result
  }
  if (op === 'equation' || op === 'balance') {
    const balance = op === 'balance'
    let checked = 0,
      violations = 0
    const accounts = new Map()
    let rows = 0
    for await (const row of cut.scan(table, fields)) {
      check(++rows <= (request.maxRows ?? Infinity), 'comparison scan budget exceeded')
      const values = fields.map((k) => get(row, k))
      if (!balance) {
        if (values.some((v) => v == null)) continue
        const [a, b, c] = values.map((v) => amount(v, scale))
        checked++
        if (a !== b + c) violations++
      } else {
        const [owner, seq, change, total] = values
        check(owner != null && seq != null, 'missing balance key')
        const k = String(owner)
        if (!accounts.has(k)) accounts.set(k, [])
        accounts.get(k).push({ seq: BigInt(seq), change, total })
      }
    }
    for (const items of accounts.values()) {
      items.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0))
      for (let i = 1; i < items.length; i++) {
        const before = items[i - 1],
          after = items[i]
        check(before.seq !== after.seq, 'ambiguous ledger order')
        if (before.total == null || after.total == null || after.change == null) continue
        checked++
        if (amount(before.total, scale) + amount(after.change, scale) !== amount(after.total, scale))
          violations++
      }
    }
    return { kind: op, rows, checked, violations, unknown: rows - checked }
  }
  check(['arrayKey', 'array', 'presence', 'domain'].includes(op), '不支持的测量操作')
  const groups = new Map(),
    types = new Map(),
    children = new Map()
  const parent = op === 'arrayKey' ? field.slice(0, field.lastIndexOf('.')) : field
  let missing = 0,
    nulls = 0,
    arrays = 0,
    emptyArrays = 0,
    elements = 0,
    keyed = 0,
    within = 0,
    n = 0
  for await (const row of scan([field])) {
    n++
    const value = get(row, parent)
    if (op === 'array' || op === 'arrayKey') {
      if (!Array.isArray(value)) {
        if (value === undefined) missing += Number(op === 'array')
        else if (value === null) nulls += Number(op === 'array')
        else throw Error('展开路径含非数组值')
        continue
      }
      arrays++
      elements += value.length
      if (!value.length) emptyArrays++
    }
    for (const v of op === 'array'
      ? value
      : op === 'arrayKey'
        ? value.map((x) => get(x, field.slice(parent.length + 1)))
        : [value]) {
      const t = type(v)
      types.set(t, (types.get(t) ?? 0) + 1)
      if (op === 'array') {
        if (t === 'object')
          for (const [path, child] of Object.entries(v)) {
            const _id = { path, type: type(child) },
              id = JSON.stringify(_id)
            if (!children.has(id)) children.set(id, { _id, n: 0 })
            children.get(id).n++
          }
        continue
      }
      if (v === undefined) {
        missing++
        continue
      }
      if (v === null) {
        nulls++
        continue
      }
      if (['object', 'array', 'Binary'].includes(t)) {
        check(op === 'presence', 'non scalar domain')
        continue
      }
      const k = digest(cell(v))
      if (op === 'domain' && groups.size > 500) continue
      if (!groups.has(k)) groups.set(k, { n: 0, parents: 0, ...(op === 'domain' ? { v } : {}) })
      const g = groups.get(k)
      if (g.parent !== n) {
        g.parent = n
        g.parents++
        g.hits = 0
      }
      if (++g.hits === 2) within++
      g.n++
      keyed++
    }
  }
  const counts = Array.from(types, ([_id, n]) => ({ _id, n }))
  if (op === 'array')
    return {
      kind: op,
      field,
      rows: n,
      arrays,
      emptyArrays,
      missing,
      nulls,
      elements,
      types: counts,
      children: [...children.values()].slice(0, 512),
      truncated: children.size > 512,
    }
  if (op === 'arrayKey')
    return {
      kind: op,
      field,
      parent,
      elements,
      missing,
      nulls,
      keyed,
      distinct: groups.size,
      duplicateGroups: [...groups.values()].filter((g) => g.n > 1).length,
      acrossParents: [...groups.values()].filter((g) => g.parents > 1).length,
      repeatedWithinParent: within,
    }
  if (op === 'domain')
    return { rows: n, groups: groups.size > 500 ? [] : [...groups.values()], truncated: groups.size > 500 }
  const nonNull = n - nulls - missing
  return {
    rows: n,
    missing,
    nulls,
    nonNull,
    types: counts,
    distinct: nonNull === keyed ? groups.size : null,
    comparison: 'typed binary',
  }
}
