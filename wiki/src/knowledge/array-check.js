import { check } from '@local/contracts'
import { cell, get, type } from './evidence.js'
import { restricted } from './comparison.js'

// Use fixed decimal units, with no floating point arithmetic or rounding.
// Reject imprecise doubles and unsupported encodings as uncheckable values.
function decimal(v) {
  if (
    !['string', 'Decimal128', 'Long', 'Int32', 'number', 'bigint'].includes(type(v)) ||
    (typeof v === 'number' && !Number.isSafeInteger(v))
  )
    return null
  const m = /^(-?)(\d{1,34})(?:\.(\d{1,30}))?$/.exec(String(v))
  return m ? BigInt(m[1] + m[2] + (m[3] ?? '').padEnd(30, '0')) : null
}
function instant(v) {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null
  // Never infer a time zone or silently round a fractional timestamp.
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)) return null
  const n = Date.parse(v)
  if (!Number.isFinite(n)) return null
  const precise = v.replace(/(?:\.(\d{1,3}))?Z$/, (_, s) => '.' + (s ?? '').padEnd(3, '0') + 'Z')
  return new Date(n).toISOString() === precise ? n : null
}
function typed(v) {
  if (!['string', 'number', 'boolean', 'ObjectId', 'Long', 'Int32', 'Decimal128'].includes(type(v)))
    return null
  if (typeof v === 'number' && !Number.isSafeInteger(v)) return null
  return JSON.stringify(cell(v))
}

// Count documents, even for equality against each element. Empty arrays,
// missing operands and invalid values never count as successful comparisons.
export async function arrayCheck(side, job) {
  const {
    endpoint: {
      expand,
      reducer,
      keys: [parent, path],
    },
    e,
    read,
  } = side
  check(![expand, parent, path].some(restricted), 'restricted field')
  const child = path.slice(expand.length + 1)
  const parse = reducer === 'sum' ? decimal : reducer === 'allEqual' ? typed : instant
  const result = {
    kind: 'arrayCheck',
    method: 'remote-parent',
    expand,
    reducer,
    rows: 0,
    elements: 0,
    checked: 0,
    violations: 0,
    unknown: 0,
    emptyArrays: 0,
    missingParent: 0,
    invalidParent: 0,
    invalidArray: 0,
    incompleteChildren: 0,
  }
  function consume(v) {
    check(++job.scanned <= job.budget.scanRows, 'comparison scan budget exceeded')
    job.bytes += 8 + (v == null || ['array', 'object'].includes(type(v)) ? 0 : Buffer.byteLength(String(v)))
    check(job.bytes <= job.budget.scanBytes, 'comparison byte budget exceeded')
  }
  for await (const row of await read({ op: 'scan', table: e.asset, fields: [parent, path] })) {
    job.signal?.throwIfAborted()
    result.rows++
    const a = get(row, parent),
      items = get(row, expand)
    consume(a)
    if (!Array.isArray(items)) {
      result.invalidArray++
      continue
    }
    result.elements += items.length
    if (!items.length) {
      result.emptyArrays++
      continue
    }
    if (a == null) {
      result.missingParent++
      continue
    }
    const expected = parse(a)
    if (expected === null) {
      result.invalidParent++
      continue
    }
    let value = null,
      valid = true,
      all = true
    for (const item of items) {
      const v = get(item, child)
      consume(v)
      const x = parse(v)
      if (x === null) {
        valid = false
        break
      }
      if (reducer === 'allEqual') all = all && x === expected
      else if (reducer === 'sum') value = (value ?? 0n) + x
      else if (value === null || (reducer === 'minTime' ? x < value : x > value)) value = x
    }
    if (!valid) {
      result.incompleteChildren++
      continue
    }
    result.checked++
    if (reducer === 'allEqual' ? !all : value !== expected) result.violations++
  }
  result.unknown = result.rows - result.checked
  return result
}
