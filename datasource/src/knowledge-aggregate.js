import { check, overlap } from '@local/contracts'

// Materialize only grouped counts inside MySQL, then return a single row. Keys never leave the server.
// Require simple identifiers even when they came from catalog metadata.
const quote = (name) => {
  check(typeof name === 'string' && /^\w+$/.test(name), 'unsupported aggregate identifier')
  return '`' + name + '`'
}
const count = (n) => {
  const v = Number(n)
  check(Number.isSafeInteger(v) && v >= 0, 'invalid count or unsafe precision')
  return v
}
function group(spec, ref, alias) {
  const table = quote(ref.database) + '.' + quote(ref.table)
  const keys = spec.keys
  check(Array.isArray(keys) && keys.length && keys.length <= 12, 'invalid aggregate key')
  const fields = keys.map((name, n) => 'CAST(CONVERT(' + quote(name) + ' USING utf8mb4) AS BINARY) AS k' + n)
  const labels = keys.map((_, n) => 'k' + n)
  const valid = labels.map((k) => k + ' IS NOT NULL').join(' AND ')
  const filters = Object.entries(spec.filter ?? {}).map(([name, value]) => {
    check(typeof value === 'string' || Number.isSafeInteger(value), 'unsupported filter literal')
    const hex = Buffer.from(String(value)).toString('hex')
    check(hex.length <= 512, 'oversized filter')
    return 'CAST(CONVERT(' + quote(name) + " USING utf8mb4) AS BINARY)=X'" + hex + "'"
  })
  const where = filters.length ? ' WHERE ' + filters.join(' AND ') : ''
  const select =
    '(SELECT ' +
    fields.join(',') +
    ', COUNT(*) AS n FROM ' +
    table +
    where +
    ' GROUP BY ' +
    keys.map((_, i) => i + 1).join(',') +
    ')'
  const summary = (source) =>
    'SELECT ' +
    (filters.length ? '(SELECT COUNT(*) FROM ' + table + ')' : 'COALESCE(SUM(n),0)') +
    ' AS ' +
    alias +
    'read,' +
    'COALESCE(SUM(n),0) AS ' +
    alias +
    'selected, COALESCE(SUM(IF(' +
    valid +
    ',0,n)),0) AS ' +
    alias +
    'missing, ' +
    'COALESCE(MAX(IF(' +
    valid +
    ',n,0)),0) AS ' +
    alias +
    'max, COUNT(IF(' +
    valid +
    ',1,NULL)) AS ' +
    alias +
    'distinct, COUNT(IF((' +
    valid +
    ') AND n>1,1,NULL)) AS ' +
    alias +
    'duplicateGroups, COALESCE(SUM(IF((' +
    valid +
    ') AND n>1,n,0)),0) AS ' +
    alias +
    'sharedRows FROM ' +
    source
  return { sql: alias + ' AS ' + select, summary, labels, derived: select + ' ' + alias }
}
function stats(row, k) {
  const s = Object.fromEntries(
    ['read', 'selected', 'missing', 'max', 'distinct'].map((f) => [f, count(row[k + f])]),
  )
  if (row[k + 'duplicateGroups'] != null) {
    s.duplicateGroups = count(row[k + 'duplicateGroups'])
    s.sharedRows = count(row[k + 'sharedRows'])
    check(
      s.sharedRows - s.duplicateGroups === s.selected - s.missing - s.distinct,
      'inconsistent duplicate counts',
    )
  }
  s.duplicates = count(s.selected - s.missing - s.distinct)
  check(s.selected <= s.read && s.max <= s.selected - s.missing, 'inconsistent aggregate')
  return s
}
const capabilities = new WeakMap()
const incompatible = (e) =>
  ['ER_PARSE_ERROR', 'ER_NOT_SUPPORTED_YET'].includes(e?.code) ||
  [1064, 1235].includes(e?.errno) ||
  /SQL syntax.*near ['"]a AS \(/is.test(e?.message)

// Probe the actual connection path. A proxy may support a different dialect from the server.
export async function supportsWith(db, cfg) {
  if (!capabilities.has(cfg)) {
    try {
      await db.query('WITH a AS (SELECT 1 AS n) SELECT n FROM a')
      capabilities.set(cfg, true)
    } catch (e) {
      if (!incompatible(e)) throw e
      capabilities.set(cfg, false)
    }
  }
  return capabilities.get(cfg)
}

export async function aggregateKeys(db, left, leftRef, right, rightRef, cfg) {
  async function execute(prefix, sql, derived) {
    if (!cfg || (await supportsWith(db, cfg))) {
      try {
        return [(await db.query('WITH ' + prefix + ' ' + sql))[0], 'cte']
      } catch (e) {
        if (!incompatible(e)) throw e
        if (cfg) capabilities.set(cfg, false)
      }
    }
    return [(await db.query(derived()))[0], 'derived']
  }
  const a = group(left, leftRef, 'a')
  if (!right) {
    const [row, dialect] = await execute(a.sql, a.summary('a'), () => a.summary(a.derived))
    return { kind: 'summary', dialect, ...stats(row, 'a') }
  }
  const b = group(right, rightRef, 'b')
  check(a.labels.length === b.labels.length, 'incompatible key count')
  const sql = (leftGroup, rightGroup) =>
    'SELECT * FROM (' +
    a.summary(leftGroup) +
    ') x CROSS JOIN (' +
    b.summary(rightGroup) +
    ') y CROSS JOIN (' +
    'SELECT COUNT(*) AS common_keys,COALESCE(SUM(a.n),0) AS ml,COALESCE(SUM(b.n),0) AS mr,' +
    'COALESCE(SUM(CAST(a.n AS DECIMAL(40,0))*b.n),0) AS pairs FROM ' +
    leftGroup +
    ' JOIN ' +
    rightGroup +
    ' USING (' +
    a.labels.join(',') +
    ')) z'
  const [row, dialect] = await execute(a.sql + ', ' + b.sql, sql('a', 'b'), () => sql(a.derived, b.derived))
  const l = stats(row, 'a'),
    r = stats(row, 'b')
  const matchedLeft = count(row.ml),
    matchedRight = count(row.mr),
    joinRows = count(row.pairs)
  check(
    count(row.common_keys) <= Math.min(matchedLeft, matchedRight) &&
      (count(row.common_keys) > 0 || (matchedLeft === 0 && matchedRight === 0 && joinRows === 0)) &&
      matchedLeft <= l.selected - l.missing &&
      matchedRight <= r.selected - r.missing &&
      joinRows >= Math.max(matchedLeft, matchedRight),
    'inconsistent matched counts',
  )
  return {
    kind: 'measure',
    dialect,
    left: l,
    right: r,
    ...overlap(l.distinct, r.distinct, count(row.common_keys)),
    matchedLeft,
    matchedRight,
    joinRows,
  }
}
