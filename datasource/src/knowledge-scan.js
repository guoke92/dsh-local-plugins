import { check } from '@local/contracts'
import { openMysql } from './connector.js'
import { mongoClient } from './mongo.js'

const ident = (k) => {
  check(typeof k === 'string' && /^\w+$/.test(k), 'invalid column')
  return '`' + k + '`'
}
const table = (ref) => ident(ref.database) + '.' + ident(ref.table)

// A single ordered statement per endpoint. Closing an iteration early also
// destroys the read-only connection, including an outstanding server read.
async function* sqlRows(cfg, sql, signal) {
  const conn = await openMysql(cfg)
  let rows
  const cancel = () => {
    rows?.destroy(Error('cancelled'))
    conn.destroy()
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    signal?.throwIfAborted()
    await conn.query('SET SESSION TRANSACTION READ ONLY')
    await conn.query('SET SESSION MAX_EXECUTION_TIME = 60000')
    signal?.throwIfAborted()
    rows = conn.connection.query(sql).stream({ highWaterMark: 64 })
    for await (const row of rows) {
      signal?.throwIfAborted()
      yield row
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    conn.destroy()
  }
}

export async function* orderedKeys(cfg, ref, { fields, kinds, signal }) {
  check(
    fields.length > 0 &&
      fields.length <= 8 &&
      fields.length === kinds.length &&
      kinds.every((k) => ['integer', 'text'].includes(k)),
    'invalid comparison',
  )
  if (cfg.type === 'mysql') {
    const projection = fields.map(
      (k, i) =>
        (kinds[i] === 'integer' ? ident(k) : 'CAST(CONVERT(' + ident(k) + ' USING utf8mb4) AS BINARY)') +
        ' AS k' +
        i,
    )
    const order = fields.map((_, i) => 'k' + i).join(',')
    for await (const row of sqlRows(
      cfg,
      'SELECT ' + projection.join(',') + ' FROM ' + table(ref) + ' ORDER BY ' + order,
      signal,
    ))
      yield fields.map((_, i) => row['k' + i])
    return
  }
  check(
    ref.database === cfg.database && fields.every((k) => k.split('.').every((x) => /^\w+$/.test(x))),
    'invalid MongoDB path',
  )
  const client = mongoClient(cfg)
  try {
    signal?.throwIfAborted()
    const project = { _id: 0 },
      order = {}
    fields.forEach((k, i) => {
      project['k' + i] = '$' + k
      project['t' + i] = { $type: '$' + k }
      order['k' + i] = 1
    })
    const cursor = client
      .db(ref.database)
      .collection(ref.table)
      .aggregate([{ $project: project }, { $sort: order }], {
        maxTimeMS: 60000,
        allowDiskUse: false,
        collation: { locale: 'simple' },
        promoteLongs: false,
        batchSize: 128,
        signal,
      })
    try {
      for await (const row of cursor) {
        yield fields.map((_, i) => {
          const t = row['t' + i]
          check(
            ['null', 'missing'].includes(t) ||
              (kinds[i] === 'integer' ? ['int', 'long'].includes(t) : t === 'string'),
            'incompatible key type',
          )
          return row['k' + i]
        })
      }
    } finally {
      await cursor.close()
    }
  } finally {
    await client.close()
  }
}

export async function checkEquation(db, ref, fields) {
  check(fields.length === 3 && new Set(fields).size === 3, 'three distinct columns required')
  const [total, x, y] = fields.map(ident)
  const delta = total + ' - (' + x + ' + ' + y + ')'
  const [r] = await db.query(
    'SELECT COUNT(*) n,COUNT(' +
      delta +
      ') checkedCount,COUNT(IF((' +
      delta +
      ') <> 0,1,NULL)) violations FROM ' +
      table(ref),
  )
  const rows = Number(r.n),
    checked = Number(r.checkedCount),
    violations = Number(r.violations)
  check(
    [rows, checked, violations].every(Number.isSafeInteger) && violations <= checked && checked <= rows,
    'incomplete equation',
  )
  return { kind: 'equation', rows, checked, violations, unknown: rows - checked }
}

// Verify adjacent ledger values only. The first row per identity and every
// row with a missing operand remain explicitly unknown.
export async function balanceCheck(cfg, ref, { fields, signal, scale, maxRows }) {
  check(
    fields.length === 4 && new Set(fields).size === 4 && Number.isInteger(scale) && scale >= 0 && scale <= 30,
    'invalid balance plan',
  )
  const [owner, version, change, balance] = fields.map(ident)
  const sql =
    'SELECT ' +
    owner +
    ' AS accountKey,' +
    version +
    ' AS seq,' +
    change +
    ' AS delta,' +
    balance +
    ' AS balanceValue FROM ' +
    table(ref) +
    ' ORDER BY 1,2'
  const exact = (v) => {
    if (v == null) return null
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v))
    check(m && (m[3]?.length ?? 0) <= scale, 'invalid decimal')
    return BigInt(m[1] + m[2] + (m[3] ?? '').padEnd(scale, '0'))
  }
  let previous,
    rows = 0,
    violations = 0,
    checked = 0
  for await (const row of sqlRows(cfg, sql, signal)) {
    check(++rows <= maxRows, 'balance scan budget exceeded')
    check(row.accountKey != null && row.seq != null, 'missing balance key')
    const value = exact(row.balanceValue),
      delta = exact(row.delta)
    if (previous?.key === row.accountKey) {
      check(previous.seq !== row.seq, 'ambiguous ledger order')
      if (previous.value != null && value != null && delta != null) {
        checked++
        if (previous.value + delta !== value) violations++
      }
    }
    previous = { key: row.accountKey, seq: row.seq, value }
  }
  return { kind: 'balance', rows, checked, violations, unknown: rows - checked }
}
