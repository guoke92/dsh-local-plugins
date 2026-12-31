import { check, overlap } from '@local/contracts'
import { exactColumn } from './precision.js'
import { now } from './database.js'

export const restricted = (k) =>
  /password|secret|token|credential|email|phone|mobile|身份证|密码|手机|密钥/i.test(k)
export function keyKind(f, profile) {
  if (!f || restricted(f.path)) return null
  if (/^(bigint|int|integer|smallint|mediumint|tinyint)\b/i.test(f.declared)) return 'integer'
  if (/^varchar\b/i.test(f.declared)) return 'text'
  const precise = exactColumn(profile, f.path)
  const types = (
    precise?.types ? precise.types.filter((t) => t.n > 0).map((t) => t._id) : Object.keys(f.types ?? {})
  ).filter((t) => !['null', 'missing'].includes(t))
  if (!types.length) return null
  if (types.every((t) => ['Long', 'long', 'int', 'bigint', 'number', 'Int32'].includes(t))) return 'integer'
  if (types.every((t) => t === 'string')) return 'text'
  return null
}
const kindsOf = (side) =>
  side.endpoint.keys.map((k) =>
    keyKind(
      side.e.data.fields.find((f) => f.path === k),
      side.e,
    ),
  )
export function comparable(a, b) {
  if (![a, b].every((s) => Object.keys(s.endpoint).every((k) => ['ref', 'table', 'keys'].includes(k))))
    return null
  const left = kindsOf(a),
    right = kindsOf(b)
  return left.length === right.length && left.every((k, i) => k && k === right[i]) ? left : null
}

function normalize(v, kind) {
  if (v == null) return null
  if (kind === 'text') {
    check(typeof v === 'string' || Buffer.isBuffer(v), 'invalid text key')
    return Buffer.from(v)
  }
  check(
    typeof v === 'string' || typeof v === 'bigint' || v?._bsontype === 'Long' || Number.isSafeInteger(v),
    'unsafe integer key',
  )
  const s = String(v)
  check(/^(0|-?[1-9]\d{0,19})$/.test(s), 'non-canonical integer key')
  const n = BigInt(s)
  check(n >= -9223372036854775808n && n <= 18446744073709551615n, 'integer key out of range')
  return n
}

function order(a, b) {
  for (let i = 0; i < a.length; i++) {
    const cmp = Buffer.isBuffer(a[i]) ? Buffer.compare(a[i], b[i]) : a[i] < b[i] ? -1 : a[i] > b[i] ? 1 : 0
    if (cmp) return cmp
  }
  return 0
}
function stats() {
  return {
    read: 0,
    selected: 0,
    missing: 0,
    max: 0,
    distinct: 0,
    duplicates: 0,
    duplicateGroups: 0,
    sharedRows: 0,
  }
}
async function* groups(side, kinds, out, job, valid) {
  const fields = side.endpoint.keys
  const rows = await side.read({ op: 'orderedKeys', table: side.e.asset, fields, kinds, signal: job.signal })
  check(rows?.[Symbol.asyncIterator], 'streaming comparison unavailable')
  let current
  out.started = now()
  for await (const row of rows) {
    job.signal.throwIfAborted()
    check(row.length === kinds.length, 'invalid key tuple')
    if (++out.read % 4096 === 0) check(await valid(side.b), 'grant changed')
    check(++job.scanned <= job.budget.scanRows, 'comparison scan budget exceeded')
    const key = row.map((x, i) => normalize(x, kinds[i]))
    job.bytes += key.reduce((sum, x) => sum + (Buffer.isBuffer(x) ? x.length : 8), 0)
    check(job.bytes <= job.budget.scanBytes, 'comparison byte budget exceeded')
    out.selected++
    if (key.includes(null)) {
      out.missing++
      continue
    }
    const cmp = current ? order(current.key, key) : -1
    check(cmp <= 0, 'inconsistent source sort order')
    if (cmp === 0) {
      current.count++
      out.duplicates++
      if (current.count === 2) {
        out.duplicateGroups++
        out.sharedRows += 2
      } else out.sharedRows++
    } else {
      if (current) yield current
      out.distinct++
      current = { key, count: 1 }
    }
    out.max = Math.max(current.count, out.max)
  }
  out.ended = now()
  if (current) yield current
}
export async function streamComparison(a, b, kinds, job, valid) {
  const left = stats(),
    right = stats()
  const l = groups(a, kinds, left, job, valid),
    r = groups(b, kinds, right, job, valid)
  let i = 0,
    matchedLeft = 0,
    matchedRight = 0,
    joinRows = 0
  try {
    let x = await l.next(),
      y = await r.next()
    while (!x.done || !y.done) {
      const cmp = x.done ? 1 : y.done ? -1 : order(x.value.key, y.value.key)
      if (!cmp) {
        i++
        matchedLeft += x.value.count
        matchedRight += y.value.count
        joinRows += x.value.count * y.value.count
        check(Number.isSafeInteger(joinRows), 'unsafe join count')
      }
      if (cmp <= 0) x = await l.next()
      if (cmp >= 0) y = await r.next()
    }
    check((await valid(a.b)) && (await valid(b.b)), 'grant changed')
    return {
      kind: 'measure',
      ...overlap(left.distinct, right.distinct, i),
      left,
      right,
      matchedLeft,
      matchedRight,
      joinRows,
      method: 'ordered-key-merge',
      comparison: kinds,
      snapshot: 'independent',
    }
  } finally {
    await Promise.allSettled([l.return(), r.return()])
  }
}
