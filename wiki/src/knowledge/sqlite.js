import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'

const db = new DatabaseSync(workerData)
db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS records(
    kind TEXT NOT NULL, id TEXT NOT NULL, owner TEXT NOT NULL, at TEXT NOT NULL,
    body TEXT NOT NULL CHECK(json_valid(body)), PRIMARY KEY(kind,id)
  );
  CREATE INDEX IF NOT EXISTS scope ON records(kind,owner,at);
  CREATE INDEX IF NOT EXISTS timeline ON records(kind,at);
  CREATE TABLE IF NOT EXISTS links(input TEXT, output TEXT, type TEXT, PRIMARY KEY(input,output,type));
  CREATE INDEX IF NOT EXISTS reverse_links ON links(output,type);
  CREATE UNIQUE INDEX IF NOT EXISTS proposal_once ON records(owner,json_extract(body,'$.proposalScope'),json_extract(body,'$.statement.proposalId'))
    WHERE kind='claim' AND json_extract(body,'$.statement.proposalId') IS NOT NULL;
  CREATE TABLE IF NOT EXISTS deps(input TEXT, output TEXT, PRIMARY KEY(input,output));
`)
const get = db.prepare('SELECT body FROM records WHERE kind=? AND id=?')
const read = (kind, id) => JSON.parse(get.get(kind, id)?.body ?? 'null')
const add = db.prepare('INSERT INTO records VALUES(?,?,?,?,?)')
const update = db.prepare(
  'INSERT INTO records VALUES(?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET body=excluded.body, at=excluded.at',
)
const link = db.prepare('INSERT OR IGNORE INTO deps VALUES(?,?)')
const typed = db.prepare('INSERT OR IGNORE INTO links VALUES(?,?,?)')
const mutable = new Set(['head', 'binding', 'run', 'lease', 'cursor'])
const actions = {
  ready: () => db.prepare('PRAGMA quick_check(1)').get().quick_check,
  get: read,
  many: (kind, ids) => ids.map((id) => read(kind, id)),
  list(kind, owner, limit = -1) {
    const where = owner == null ? 'kind=?' : 'kind=? AND owner=?'
    return db
      .prepare('SELECT body FROM records WHERE ' + where + ' ORDER BY rowid DESC LIMIT ?')
      .all(...(owner == null ? [kind, limit] : [kind, owner, limit]))
      .map((row) => JSON.parse(row.body))
  },
  // Pin all heads and the event set in one read transaction, never across model I/O.
  snapshot(changes) {
    db.exec('BEGIN')
    try {
      return {
        bindings: actions.list('binding'),
        heads: actions.list('head'),
        changes: changes ? actions.list('change') : [],
      }
    } finally {
      db.exec('END')
    }
  },
  // Never clone pending drafts and accumulated checkpoints into the panel poll.
  releaseStatus(limit) {
    return db
      .prepare(
        `SELECT id, owner, at, json_extract(body,'$.summary') AS summary,
      json_extract(body,'$.parent') AS parent, json_extract(body,'$.run') AS run,
      json_extract(body,'$.rollback') AS rollback
      FROM records WHERE kind='release' ORDER BY rowid DESC LIMIT ?`,
      )
      .all(limit)
      .map((row) => ({
        ...row,
        summary: JSON.parse(row.summary ?? 'null'),
        rollback: row.rollback ?? undefined,
      }))
  },
  runStatus(active, limit) {
    return db
      .prepare(
        `SELECT json_remove(body,'$.pendingBatch','$.queue','$.remaining','$.continuation','$.gaps','$.checkpoint',
      '$.understanding','$.cutScopes','$.cuts','$.capturePlan','$.observations','$.steps','$.receipts','$.failures','$.scope','$.changeIds') AS summary,
      json_extract(body,'$.remaining.until') AS resumeUntil
      FROM records WHERE kind='run'
      ORDER BY id IN (SELECT value FROM json_each(?)) DESC,json_extract(body,'$.started') DESC,rowid DESC LIMIT ?`,
      )
      .all(JSON.stringify(active), limit + active.length)
      .map(({ summary, resumeUntil }) => ({ ...JSON.parse(summary), resumeUntil }))
  },
  events(run, cursor, owner) {
    if (!db.prepare("SELECT 1 FROM records WHERE kind='run' AND id=? AND owner=?").get(run, owner))
      throw Error('任务不存在或不属于当前范围')
    const rows = db
      .prepare(
        "SELECT rowid AS seq,body FROM records WHERE kind='execution' AND owner=? AND rowid>? ORDER BY rowid LIMIT 301",
      )
      .all(run, cursor)
    return {
      more: rows.length > 300,
      events: rows.slice(0, 300).map(({ seq, body }) => {
        const { key, checked, proposed, kind, owner, id, ...event } = JSON.parse(body)
        return { ...event, seq }
      }),
    }
  },
  audit(owner, run) {
    return db
      .prepare(
        "SELECT body FROM records WHERE owner=? AND kind='audit' AND json_extract(body,'$.run')=? ORDER BY rowid DESC",
      )
      .all(owner, run)
      .map((row) => JSON.parse(row.body))
  },
  commit(rows, guards) {
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const [kind, id, rev, live] of guards) {
        if (kind === 'support') {
          const head = read('head', id)
          const source = head && read('release', head.rev)
          const members = new Set(source?.members),
            proof = new Set(source?.evidence)
          if (
            !source ||
            (rev.release && source.id !== rev.release) ||
            !rev.claims.every((v) => members.has(v)) ||
            !rev.evidence.every((v) => proof.has(v))
          )
            throw Error('source support changed')
          continue
        }
        if (live && !(read(kind, id)?.until > Date.now())) throw Error('expired lease')
        if ((read(kind, id)?.rev ?? null) !== rev) throw Error('version conflict: ' + kind)
      }
      for (const row of rows) {
        const stmt = mutable.has(row.kind) ? update : add
        stmt.run(row.kind, row.id, row.owner, row.at, JSON.stringify(row))
        for (const input of row.deps ?? []) {
          link.run(input, row.id)
          typed.run(input, row.id, row.kind)
        }
        if (row.kind === 'claim')
          for (const input of row.statement.dependsOn ?? []) typed.run(input, row.id, 'semantic')
        if (row.kind === 'release')
          for (const [claim, inputs] of Object.entries(row.lineage ?? {}))
            for (const input of inputs) typed.run(input, claim, 'semantic')
      }
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  },
  backup(id) {
    const file = workerData + '.' + id + '.backup'
    db.prepare('VACUUM INTO ?').run(file)
    const backup = new DatabaseSync(file, { readOnly: true })
    try {
      if (backup.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('backup check failed')
      return file
    } finally {
      backup.close()
    }
  },
  close: () => db.close(),
}
parentPort.on('message', ({ seq, op, args }) => {
  try {
    parentPort.postMessage({ seq, value: actions[op](...args) })
  } catch (e) {
    parentPort.postMessage({ seq, error: e.message })
  }
})
