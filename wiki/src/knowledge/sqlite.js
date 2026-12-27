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
  // Never clone pending drafts and accumulated checkpoints into the panel poll.
  runStatus(active, limit) {
    return db
      .prepare(
        `SELECT json_remove(body,'$.queue','$.remaining','$.continuation','$.gaps','$.checkpoint',
      '$.observations','$.steps','$.receipts','$.failures','$.scope','$.changeIds') AS summary,
      json_extract(body,'$.remaining.until') AS resumeUntil
      FROM records WHERE kind='run'
      ORDER BY id=? DESC,json_extract(body,'$.started') DESC,rowid DESC LIMIT ?`,
      )
      .all(active, limit)
      .map(({ summary, resumeUntil }) => ({ ...JSON.parse(summary), resumeUntil }))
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
      for (const [kind, id, rev] of guards) {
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
