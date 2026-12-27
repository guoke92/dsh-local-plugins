import { check, overlap } from '@local/contracts'

const options = { maxTimeMS: 30000, allowDiskUse: false, collation: { locale: 'simple' } }
const path = (k) => {
  check(typeof k === 'string' && k.split('.').every((v) => /^\w+$/.test(v)), 'unsupported MongoDB path')
  return '$' + k
}
const types = ['string', 'int', 'long', 'double', 'decimal', 'bool', 'date', 'objectId']
const missing = (v) => ({ $in: [{ $type: v }, ['missing', 'null']] })
const value = (v) => ({ t: { $type: v }, v })
const safe = (n) => {
  const i = Number(n)
  check(Number.isSafeInteger(i) && i >= 0, 'unsafe MongoDB count')
  return i
}

// Unsupported values make the entire work order incomplete. Never report a
// scalar subset of an array-valued path as a full population measurement.
export async function mongoDomain(collection, field) {
  const v = path(field)
  const [data] = await collection
    .aggregate(
      [
        {
          $facet: {
            total: [{ $count: 'n' }],
            groups: [
              { $match: { $expr: { $not: [missing(v)] } } },
              { $group: { _id: value(v), n: { $sum: 1 } } },
              { $limit: 501 },
            ],
          },
        },
      ],
      options,
    )
    .toArray()
  const rows = safe(data.total[0]?.n ?? 0)
  if (data.groups.length > 500) return { rows, truncated: true, groups: [] }
  const groups = data.groups.map(({ _id, n }) => {
    check(types.includes(_id.t), 'unsupported MongoDB domain type')
    check(
      !['double', 'long'].includes(_id.t) || !Number.isInteger(_id.v) || Number.isSafeInteger(_id.v),
      'unsafe numeric precision',
    )
    return { v: _id.v, n: safe(n), bson: _id.t }
  })
  return { rows, groups, truncated: false }
}

function side(spec, left) {
  check(
    spec.keys?.length > 0 && spec.keys.length <= 12 && new Set(spec.keys).size === spec.keys.length,
    'invalid key list',
  )
  check(
    Object.keys(spec).every((k) => ['ref', 'table', 'keys'].includes(k)),
    'unsupported MongoDB grouping',
  )
  const keys = spec.keys.map(path)
  const valid = { $and: keys.map((v) => ({ $in: [{ $type: v }, types] })) }
  const invalid = { $or: keys.map((v) => ({ $not: [{ $in: [{ $type: v }, [...types, 'missing', 'null']] }] })) }
  return {
    $project: {
      _id: 0,
      key: { $cond: [valid, keys.map(value), null] },
      invalid,
      a: { $literal: left ? 1 : 0 },
      b: { $literal: left ? 0 : 1 },
    },
  }
}

export async function mongoKeys(collection, left, right, rightTable) {
  check(!right || right.keys.length === left.keys.length, 'incompatible key count')
  const present = { $ne: ['$_id', null] }
  const hit = { $and: [{ $gt: ['$a', 0] }, { $gt: ['$b', 0] }, present] }
  const sum = (condition, value = 1) => ({ $sum: { $cond: [condition, value, 0] } })
  const totals = {
    _id: null,
    invalid: { $max: '$invalid' },
    i: sum(hit),
    ml: sum(hit, '$a'),
    mr: sum(hit, '$b'),
    pairs: sum(hit, { $multiply: ['$a', '$b'] }),
  }
  for (const name of ['a', 'b']) {
    const n = '$' + name
    totals[name + 'read'] = { $sum: n }
    totals[name + 'missing'] = sum({ $not: [present] }, n)
    totals[name + 'distinct'] = sum({ $and: [present, { $gt: [n, 0] }] })
    totals[name + 'max'] = { $max: { $cond: [present, n, 0] } }
  }
  const [r = {}] = await collection
    .aggregate(
      [
        side(left, true),
        ...(right ? [{ $unionWith: { coll: rightTable, pipeline: [side(right, false)] } }] : []),
        { $group: { _id: '$key', a: { $sum: '$a' }, b: { $sum: '$b' }, invalid: { $max: '$invalid' } } },
        { $group: totals },
      ],
      options,
    )
    .toArray()
  check(!r.invalid, 'array or object keys require a defined grain')
  const stats = (name) => {
    const read = safe(r[name + 'read'] ?? 0),
      missing = safe(r[name + 'missing'] ?? 0),
      distinct = safe(r[name + 'distinct'] ?? 0)
    return {
      read,
      selected: read,
      missing,
      distinct,
      max: safe(r[name + 'max'] ?? 0),
      duplicates: safe(read - missing - distinct),
    }
  }
  const a = stats('a')
  if (!right) return { kind: 'summary', ...a }
  const b = stats('b')
  return {
    kind: 'measure',
    left: a,
    right: b,
    ...overlap(a.distinct, b.distinct, safe(r.i ?? 0)),
    matchedLeft: safe(r.ml ?? 0),
    matchedRight: safe(r.mr ?? 0),
    joinRows: safe(r.pairs ?? 0),
  }
}

// Inspect array elements without grouping by entire documents or retaining
// values. Per-field counts are at element grain, separately from parent counts.
export async function arrayProfile(collection, field) {
  const v = path(field)
  const [out] = await collection
    .aggregate(
      [
        { $project: { _id: 0, t: { $type: v }, a: { $cond: [{ $isArray: v }, v, []] } } },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  rows: { $sum: 1 },
                  arrays: { $sum: { $cond: [{ $eq: ['$t', 'array'] }, 1, 0] } },
                  missing: { $sum: { $cond: [{ $eq: ['$t', 'missing'] }, 1, 0] } },
                  nulls: { $sum: { $cond: [{ $eq: ['$t', 'null'] }, 1, 0] } },
                  elements: { $sum: { $size: '$a' } },
                  emptyArrays: {
                    $sum: {
                      $cond: [{ $and: [{ $eq: ['$t', 'array'] }, { $eq: [{ $size: '$a' }, 0] }] }, 1, 0],
                    },
                  },
                },
              },
            ],
            types: [{ $unwind: '$a' }, { $group: { _id: { $type: '$a' }, n: { $sum: 1 } } }],
            children: [
              { $unwind: '$a' },
              {
                $project: {
                  kv: { $cond: [{ $eq: [{ $type: '$a' }, 'object'] }, { $objectToArray: '$a' }, []] },
                },
              },
              { $unwind: '$kv' },
              { $group: { _id: { path: '$kv.k', type: { $type: '$kv.v' } }, n: { $sum: 1 } } },
              { $sort: { '_id.path': 1, '_id.type': 1 } },
              { $limit: 513 },
            ],
          },
        },
      ],
      options,
    )
    .toArray()
  const { _id, ...counts } = out.totals[0] ?? {
    rows: 0,
    arrays: 0,
    missing: 0,
    nulls: 0,
    elements: 0,
    emptyArrays: 0,
  }
  const children = out.children.filter((x) => /^\w{1,96}$/.test(x._id.path))
  return {
    kind: 'array',
    field,
    ...counts,
    types: out.types,
    children: children.slice(0, 512),
    truncated: out.children.length > 512 || children.length !== out.children.length,
  }
}
