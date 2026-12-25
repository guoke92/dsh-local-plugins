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
export async function knowledgeRead(registry, id, request) {
  const cfg = registry.connectionFor(id)
  check(cfg && ['mysql', 'mongodb'].includes(cfg.type), 'unsupported or missing connection')
  const { op, table, fields = [], field, reverse = false } = request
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
  const limit = request.limit ?? 200
  check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100001, 'limit')
  if (cfg.type === 'mongodb') {
    check(ref.database === cfg.database, 'wrong MongoDB database')
    return withDb(cfg, async (db) => {
      const collection = db.collection(ref.table)
      if (op === 'metadata') {
        const [info] = await db.listCollections({ name: ref.table }).toArray()
        check(info, 'collection missing')
        const indexes = await collection.indexes()
        return {
          columns: [],
          indexes: indexes.map((r) => ({ name: r.name, columns: Object.keys(r.key), unique: !!r.unique })),
          primaryKey: ['_id'],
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
              { $group: { _id: { type: { $type: path }, v: path }, n: { $sum: 1 } } },
              { $group: { _id: '$_id.type', n: { $sum: '$n' }, distinct: { $sum: 1 } } },
            ],
            { maxTimeMS: timeout, allowDiskUse: false },
          )
          .toArray()
        const present = results.filter((r) => !['missing', 'null'].includes(r._id))
        return {
          rows: results.reduce((n, r) => n + r.n, 0),
          nonNull: present.reduce((n, r) => n + r.n, 0),
          distinct: present.reduce((n, r) => n + r.distinct, 0),
          types: results,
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
    return { ...meta, rows }
  }
  const from = quote(ref.database) + '.' + quote(ref.table)
  return withReadonly(cfg, async (db) => {
    await db.query('SET SESSION MAX_EXECUTION_TIME = 30000')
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
