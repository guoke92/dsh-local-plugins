import { mysqlGeneration } from './knowledge-generation.js'
import { orderedKeys, balanceCheck, checkEquation } from './knowledge-scan.js'
import { arrayKey, arrayProfile, mongoDomain, mongoKeys } from './knowledge-mongo.js'
import { aggregateKeys } from './knowledge-aggregate.js'
import { parseTableRef } from './catalog.js'
import { withReadonly, readTableMetas } from './connector.js'
import { withDb } from './mongo.js'
import { check } from '@local/contracts'

const identifier = /^[a-zA-Z0-9_]+$/
function quote(name) {
  check(identifier.test(name), 'unsupported identifier')
  return '`' + name + '`'
}
const timeout = 30000
const dotted = (name) => name.split('.').every((p) => identifier.test(p))

/** Raw values are transient. Only the host's evidence executor may call this port. */
export async function knowledgeRead(registry, id, request, connection) {
  const cfg = registry.connectionFor(id)
  check(cfg && ['mysql', 'mongodb'].includes(cfg.type), 'unsupported or missing connection')
  const { op, table, fields = [], field, reverse = false } = request
  const checkedRef = (table) => {
    const ref = parseTableRef(table, cfg.type, cfg.database)
    const full = ref.database + '.' + ref.table
    const grant = cfg.scope
    if (grant.tables)
      check(
        grant.tables.some((t) => {
          const r = parseTableRef(t, cfg.type, cfg.database)
          return r.table === ref.table && r.database === ref.database
        }),
        'outside table grant',
      )
    if (grant.schemas) check(grant.schemas.includes(ref.database), 'outside schema grant')
    check(request.allowed?.includes(full), 'outside binding')
    return ref
  }
  const ref = checkedRef(table)
  const full = ref.database + '.' + ref.table
  if (op === 'orderedKeys') return orderedKeys(cfg, ref, request)
  if (op === 'balance' && cfg.type === 'mysql') return balanceCheck(cfg, ref, request)
  const limit = request.limit ?? 200
  check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100001, 'limit')
  if (cfg.type === 'mongodb') {
    check(ref.database === cfg.database, 'wrong MongoDB database')
    const other = op === 'keyStats' && request.right ? checkedRef(request.right.table) : null
    if (other) check(other.database === cfg.database, 'wrong MongoDB database')
    return withDb(cfg, async (db) => {
      const collection = db.collection(ref.table)
      if (op === 'arrayKey') return arrayKey(collection, field)
      if (op === 'array') return arrayProfile(collection, field)
      if (op === 'domain') return mongoDomain(collection, field)
      if (op === 'keyStats') {
        check(request.left.table === table, 'wrong aggregate asset')
        return mongoKeys(collection, request.left, request.right, other?.table)
      }
      if (op === 'metadata') {
        const [info] = await db.listCollections({ name: ref.table }).toArray()
        check(info, 'collection missing')
        const indexes = await collection.indexes()
        return {
          columns: [],
          indexes: indexes.map((r) => ({ name: r.name, columns: Object.keys(r.key), unique: !!r.unique })),
          primaryKey: ['_id'],
          validatorPresent: !!info.options?.validator,
          validator: info.options?.validator?.$jsonSchema?.required ?? [],
          rows: await collection.countDocuments({}, { maxTimeMS: timeout }),
        }
      }
      if (op === 'presence') {
        check(dotted(field), 'unsupported MongoDB path')
        const path = '$' + field
        const results = await collection
          .aggregate(
            [
              {
                $group: {
                  _id: {
                    type: { $type: path },
                    v: { $cond: [{ $in: [{ $type: path }, ['array', 'object']] }, null, path] },
                  },
                  n: { $sum: 1 },
                },
              },
              { $group: { _id: '$_id.type', n: { $sum: '$n' }, distinct: { $sum: 1 } } },
            ],
            { maxTimeMS: timeout, allowDiskUse: false },
          )
          .toArray()
        const present = results.filter((r) => !['missing', 'null'].includes(r._id))
        return {
          rows: results.reduce((n, r) => n + r.n, 0),
          nonNull: present.reduce((n, r) => n + r.n, 0),
          missing: results.find((r) => r._id === 'missing')?.n ?? 0,
          nulls: results.find((r) => r._id === 'null')?.n ?? 0,
          distinct: present.some((x) => ['array', 'object'].includes(x._id))
            ? null
            : present.reduce((n, r) => n + r.distinct, 0),
          types: results.map((r) => (['array', 'object'].includes(r._id) ? { ...r, distinct: null } : r)),
        }
      }
      check(op === 'rows' && fields.every(dotted), 'unsupported MongoDB read')
      const projection = fields.length ? Object.fromEntries(fields.map((f) => [f, 1])) : undefined
      return collection
        .find({}, { projection, maxTimeMS: timeout, promoteLongs: false })
        .sort({ _id: reverse ? -1 : 1 })
        .limit(limit)
        .toArray()
    })
  }
  if (op === 'metadata') {
    const [meta] = await readTableMetas(cfg, [full])
    check(meta, 'table missing')
    const rows = await knowledgeRead(registry, id, { ...request, op: 'count' })
    const [identity] = await withReadonly(cfg, (db) =>
      db.query(
        'SELECT ENGINE,CREATE_TIME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=?',
        [ref.database, ref.table],
      ),
    )
    check(identity, 'table missing')
    return { ...meta, rows, generation: mysqlGeneration(full, identity, meta) }
  }
  const from = quote(ref.database) + '.' + quote(ref.table)
  const other = op === 'keyStats' && request.right ? checkedRef(request.right.table) : undefined
  const execute = connection
    ? fn => fn({type:'mysql', query:async (sql,params)=>(await connection.query(sql,params))[0]})
    : fn => withReadonly(cfg,fn)
  return execute(async (db) => {
    await db.query('SET SESSION MAX_EXECUTION_TIME = 30000')
    if (op === 'equation') return checkEquation(db, ref, fields)
    if (op === 'keyStats') {
      const { left, right } = request
      check(left.table === table, 'wrong aggregate asset')
      return aggregateKeys(db, left, ref, right, other, cfg)
    }
    if (op === 'domain') {
      // Count NULLs in the denominator, never enumerate a truncated value set.
      const col = quote(field)
      const result = await db.query(
        'SELECT t.total, g.v, g.n FROM (SELECT COUNT(*) AS total FROM ' +
          from +
          ') t LEFT JOIN (SELECT MIN(' +
          col +
          ') AS v, COUNT(*) AS n FROM ' +
          from +
          ' WHERE ' +
          col +
          ' IS NOT NULL GROUP BY CAST(' +
          col +
          ' AS BINARY) LIMIT 501) g ON 1=1',
      )
      const groups = result.filter((r) => r.n != null)
      return {
        rows: Number(result[0].total),
        groups: groups.length > 500 ? [] : groups,
        truncated: groups.length > 500,
      }
    }
    if (op === 'count') return Number((await db.query('SELECT COUNT(*) n FROM ' + from))[0].n)
    if (op === 'presence') {
      const col = quote(field)
      const [row] = await db.query(
        `SELECT COUNT(*) n, COUNT(${col}) present, COUNT(DISTINCT ${col}) d FROM ${from}`,
      )
      return {
        rows: Number(row.n),
        nonNull: Number(row.present),
        distinct: Number(row.d),
        comparison: 'source collation',
      }
    }
    check(op === 'rows' && fields.length, 'unsupported MySQL read')
    const order = request.order?.map((f) => quote(f) + (reverse ? ' DESC' : ' ASC')).join(',')
    return db.query(
      `SELECT ${fields.map(quote).join(',')} FROM ${from}${order ? ' ORDER BY ' + order : ''} LIMIT ${limit}`,
    )
  })
}
