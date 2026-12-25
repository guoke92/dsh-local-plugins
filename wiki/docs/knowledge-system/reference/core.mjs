import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

export function store() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('core.sql', import.meta.url), 'utf8'))
  return db
}

// Fixture assumes both scans are complete in the same authorized scope.
// No string coercion across types. Only scalar keys are supported here.
export function compare(left, right) {
  const counts = rows => {
    const map = new Map()
    for (const key of rows) {
      if (key === null) continue
      requireThat(typeof key === 'string' || Number.isSafeInteger(key), 'unsupported key')
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return map
  }
  const a = counts(left), b = counts(right)
  let i = 0, matchedRows = 0, joinRows = 0
  for (const [key, n] of a) {
    if (!b.has(key)) continue
    i++
    matchedRows += n
    joinRows += n * b.get(key)
  }
  return { a: a.size, b: b.size, i, matchedRows, joinRows, targetUnique: [...b.values()].every(n => n === 1) }
}

export function ratios({ a, b, i }) {
  requireThat([a,b,i].every(n => Number.isSafeInteger(n) && n >= 0) && i <= Math.min(a,b), 'invalid intersection')
  const union = a + (b - i)
  requireThat(Number.isSafeInteger(union), 'unsafe union')
  return [a ? i/a : null, b ? i/b : null, union ? i/union : null]
}

export function observe(db, id, asset, revision, body) {
  if (body.kind === 'measurement') ratios(body)
  db.prepare('INSERT INTO observation VALUES(?,?,?,?)').run(id, asset, revision, JSON.stringify(body))
}

export function read(db, claimId, release = current(db)) {
  const rows = db.prepare(`
    SELECT DISTINCT b.release_id, b.content, b.claim_id, p.obs_id, o.asset, o.revision, o.body
    FROM block b
    JOIN proof p USING(release_id,claim_id) JOIN observation o ON o.id=p.obs_id
    WHERE b.release_id=? AND b.claim_id=? ORDER BY p.obs_id`).all(release, claimId)
  if (!rows.length) return null
  return { release, content: rows[0].content, claim: rows[0].claim_id,
    evidence: rows.map(r => ({ id: r.obs_id, asset: r.asset, revision: r.revision, result: JSON.parse(r.body) })) }
}

function current(db) {
  return db.prepare('SELECT release_id FROM active').get().release_id
}

// The example supports exactly two proof rules. All other predicates fail closed.
function render(c, observations) {
  if (c.predicate === 'distinctCount') {
    const o = observations.find(o => o.kind === 'profile' && o.field === c.field && o.precision === 'exact')
    requireThat(o && Number.isSafeInteger(o.distinct) && o.distinct >= 0
      && Number.isSafeInteger(o.nonNull) && o.nonNull >= o.distinct, 'missing exact profile')
    return '该范围内有 ' + o.distinct + ' 个不同的非空标识。'
  }
  if (c.predicate === 'lookup') {
    const matches = o => isDeepStrictEqual(o.endpoints, c.endpoints) && o.scope === c.scope
    const m = observations.find(o => o.kind === 'measurement' && matches(o))
    const rule = observations.find(o => o.kind === 'mapping' && matches(o))
    requireThat(rule?.approved === true && m?.precision === 'exact', 'missing mapping or exact measurement')
    ratios(m)
    requireThat(m.i > 0 && m.i === m.a && m.targetUnique === true
      && Number.isSafeInteger(m.matchedRows) && m.matchedRows >= m.i && m.joinRows === m.matchedRows, 'unsafe lookup')
    return '在约定范围内，每个非空来源键都能匹配唯一的目标记录。'
  }
  throw new Error('unsupported predicate')
}

// Hash of this concrete serialized candidate, not a portable canonicalization protocol.
export const digest = candidate => createHash('sha256').update(JSON.stringify(candidate)).digest('hex')

export function publish(db, candidate, reviewedDigest, beforeSwitch = () => {}) {
  const { id, parent, inputs, claims, blocks } = candidate
  db.exec('BEGIN IMMEDIATE')
  try {
    requireThat(parent === current(db), 'stale parent')
    requireThat(digest(candidate) === reviewedDigest, 'review invalidated')
    requireThat(blocks.length > 0, 'empty release')
    db.prepare('INSERT INTO release VALUES(?,?,?)').run(id, parent, JSON.stringify({ inputs, reviewedDigest }))
    const verified = new Map()
    for (const c of claims) {
      db.prepare('INSERT INTO claim VALUES(?,?,?,?)').run(id, c.id, c.decision, JSON.stringify(c))
      const observations = c.evidence.map(ref => {
        const o = db.prepare('SELECT * FROM observation WHERE id=?').get(ref)
        requireThat(o && Object.hasOwn(inputs,o.asset) && inputs[o.asset] === o.revision, 'missing or stale evidence')
        const body = JSON.parse(o.body)
        for (const endpoint of body.endpoints ?? []) {
          requireThat(Object.hasOwn(inputs,endpoint.asset) && inputs[endpoint.asset] === endpoint.revision, 'stale endpoint')
        }
        db.prepare('INSERT INTO proof VALUES(?,?,?)').run(id, c.id, ref)
        return body
      })
      if (c.decision === 'supported') verified.set(c.id, render(c, observations))
    }
    for (const [position, b] of blocks.entries()) {
      requireThat(verified.has(b.claim), 'unverified block')
      db.prepare('INSERT INTO block VALUES(?,?,?,?,?)').run(id, b.page, position, b.claim, verified.get(b.claim))
      requireThat(read(db, b.claim, id)?.content === verified.get(b.claim), 'index mismatch')
    }
    beforeSwitch()
    db.prepare('UPDATE active SET release_id=? WHERE singleton=1').run(id)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
