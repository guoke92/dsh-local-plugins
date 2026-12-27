/**
 * MongoDB 只读连接：列集合、按采样推断顶层字段、精确计数和采样。
 * 不执行 SQL。凭据留在连接串里，不写入日志。
 */
import { createRequire } from 'node:module'
import { groupCatalog, parseTableRef } from './catalog.js'
import { inferMongoColumns, plainMongoDocument } from './mongo-shape.js'
import { groupTableMeta } from './table-meta.js'

const require = createRequire(import.meta.url)
const IDENT = /^[A-Za-z0-9_]+$/
const INFER_LIMIT = 200

function mongoUrl(cfg) {
  const auth = cfg.username
    ? `${encodeURIComponent(cfg.username)}:${encodeURIComponent(cfg.password ?? '')}@`
    : ''
  const authSource = cfg.username ? '?authSource=admin' : ''
  return `mongodb://${auth}${cfg.host}:${cfg.port}/${encodeURIComponent(cfg.database)}${authSource}`
}

/**
 * 建连超时。取 10 秒：局域网 MongoDB 正常应在几十毫秒内握上手，
 * 超过这个数基本就是地址不通（防火墙丢包 / 主机名解析错 / 端口未开）。
 */
const MONGODB_TIMEOUT_MS = 10_000
/**
 * 单次操作超时。剖析要扫样本，给得比建连宽松；但仍要有上限，
 * 否则一条没有索引的大集合 sort 能把任务挂死。
 */
const MONGODB_SOCKET_TIMEOUT_MS = 60_000

export function mongoClient(cfg) {
  const { MongoClient } = require('mongodb')
  const client = new MongoClient(mongoUrl(cfg), {
    // 三个超时缺一不可：
    //   serverSelectionTimeoutMS —— 选不到可用节点多久放弃
    //   connectTimeoutMS         —— TCP 建连多久放弃
    //   socketTimeoutMS          —— 单次读写多久放弃
    // 之前只设了第一个，TCP 层不通时驱动会等操作系统的 SYN 重试（可长达 75 秒以上），
    // 面板上表现为"采集卡好几分钟"，最后才报 connect ETIMEDOUT。
    serverSelectionTimeoutMS: MONGODB_TIMEOUT_MS,
    connectTimeoutMS: MONGODB_TIMEOUT_MS,
    socketTimeoutMS: MONGODB_SOCKET_TIMEOUT_MS,
    directConnection: true,
  })
  return client
}

export async function withDb(cfg, fn) {
  const client=mongoClient(cfg)
  try {
    await client.connect()
    return await fn(client.db(cfg.database))
  } finally {
    await client.close().catch(() => {})
  }
}

function collectionName(name) {
  return IDENT.test(name) && !name.startsWith('system.')
}

/**
 * 同一集合被全名和短名各点一次时，只读一份元数据。
 * @param {{key: string, table: string, database: string}[]} refs
 */
function uniqueMongoRefs(refs) {
  const seen = new Set()
  const out = []
  for (const ref of refs ?? []) {
    if (!ref?.key || seen.has(ref.key)) continue
    seen.add(ref.key)
    out.push(ref)
  }
  return out
}

async function collectionRefs(db, cfg) {
  const listed = await db.listCollections({}, { nameOnly: true }).toArray()
  return listed
    .map((item) => item.name)
    .filter(collectionName)
    .sort()
    .map((name) => parseTableRef(name, 'mongodb', cfg.database))
}

/** @param {object} cfg */
export function probeMongo(cfg) {
  return withDb(cfg, (db) => db.command({ ping: 1 }))
}

/** @param {object} cfg */
export async function listMongoCatalog(cfg) {
  return withDb(cfg, async (db) => {
    const refs = await collectionRefs(db, cfg)
    const rows = refs.map((ref) => ({ schema_name: cfg.database, table_name: ref.table, table_comment: null }))
    return {
      database: cfg.database,
      groups: groupCatalog(rows, { type: 'mongodb', database: cfg.database }),
      siblings: [],
    }
  })
}

/**
 * @param {object} cfg
 * @param {string[]|null} tables
 */
export async function readMongoMetas(cfg, tables = null) {
  return withDb(cfg, async (db) => {
    const refs = uniqueMongoRefs(tables?.length
      ? tables.map((table) => parseTableRef(table, 'mongodb', cfg.database))
      : await collectionRefs(db, cfg))
    const columns = []
    for (const ref of refs) {
      const docs = await db.collection(ref.table).find({}, { limit: INFER_LIMIT }).toArray()
      for (const column of inferMongoColumns(docs)) {
        columns.push({ ...column, tableKey: ref.key, tableComment: null })
      }
    }
    return groupTableMeta(columns, [], [])
  })
}

/**
 * @param {object} cfg
 * @param {string[]} tables
 */
export async function countMongo(cfg, tables) {
  return withDb(cfg, async (db) => {
    const out = {}
    for (const table of tables) {
      const ref = parseTableRef(table, 'mongodb', cfg.database)
      out[ref.key] = await db.collection(ref.table).countDocuments()
    }
    return out
  })
}

/**
 * @param {object} cfg
 * @param {{tableKey: string}} meta
 * @param {number} limit
 */
export async function sampleMongo(cfg, meta, limit = 10000) {
  const cap = Math.min(Math.max(Number(limit) || 10000, 1), 1000000)
  const ref = parseTableRef(meta.tableKey, 'mongodb', cfg.database)
  return withDb(cfg, async (db) => {
    const docs = await db.collection(ref.table).find({}).sort({ _id: -1 }).limit(cap).toArray()
    return { rows: docs.map(plainMongoDocument), sampleMode: 'latest-by-primary-key' }
  })
}

/**
 * 点名一列的不同非空值，最多 limit 个。
 * @param {object} cfg
 * @param {string} table
 * @param {string} column
 * @param {number} [limit]
 */
export async function distinctMongoValues(cfg, table, column, limit = 500) {
  const cap = Math.min(Math.max(Number(limit) || 500, 1), 500)
  if (!IDENT.test(column)) return []
  const ref = parseTableRef(table, 'mongodb', cfg.database)
  return withDb(cfg, async (db) => {
    const rows = await db.collection(ref.table).aggregate([
      { $match: { [column]: { $ne: null } } },
      { $group: { _id: { $toString: `$${column}` } } },
      { $limit: cap },
    ]).toArray()
    return rows.map((row) => row?._id).filter((value) => value != null).map((value) => String(value))
  })
}

/**
 * 点名一列的全集合不同值和次数。
 * @param {object} cfg
 * @param {string} table
 * @param {string} column
 * @param {number} [limit]
 */
export async function readMongoDomain(cfg, table, column, limit = 500) {
  const cap = Math.min(Math.max(Number(limit) || 500, 1), 500)
  if (!IDENT.test(column)) return { values: [], distinct: 0, capped: false, caliber: 'distinct' }
  const ref = parseTableRef(table, 'mongodb', cfg.database)
  return withDb(cfg, async (db) => {
    const rows = await db.collection(ref.table).aggregate([
      { $match: { [column]: { $ne: null } } },
      { $group: { _id: { $toString: `$${column}` }, n: { $sum: 1 } } },
      { $limit: cap + 1 },
    ]).toArray()
    const capped = rows.length > cap
    const values = rows.slice(0, cap).map((row) => ({ value: String(row._id), count: Number(row.n) || 0 }))
    return { values, distinct: values.length, capped, caliber: capped ? 'sample' : 'distinct' }
  })
}

/**
 * 点名一列的全集合非空行数和不同值个数。不返回取值。
 * @param {object} cfg
 * @param {string} table
 * @param {string} column
 */
export async function readMongoPresence(cfg, table, column) {
  if (!IDENT.test(column)) return { nonNull: 0, distinct: 0 }
  const ref = parseTableRef(table, 'mongodb', cfg.database)
  return withDb(cfg, async (db) => {
    const coll = db.collection(ref.table)
    const nonNull = await coll.countDocuments({ [column]: { $ne: null } })
    const distinctRows = await coll.aggregate([
      { $match: { [column]: { $ne: null } } },
      { $group: { _id: { $toString: `$${column}` } } },
      { $count: 'n' },
    ]).toArray()
    return { nonNull: Number(nonNull) || 0, distinct: Number(distinctRows[0]?.n ?? 0) }
  })
}

/**
 * @param {object} cfg
 * @param {{table: string, column: string, values: string[]}[]} jobs
 */
export async function measureMongo(cfg, jobs) {
  return withDb(cfg, async (db) => {
    const results = []
    for (const job of jobs) {
      if (!IDENT.test(job.column)) {
        results.push({ distinct: 0, nonNull: 0, hits: 0 })
        continue
      }
      const ref = parseTableRef(job.table, 'mongodb', cfg.database)
      const coll = db.collection(ref.table)
      const field = `$${job.column}`
      const distinctRows = await coll.aggregate([
        { $match: { [job.column]: { $ne: null } } },
        { $group: { _id: { $toString: field } } },
        { $count: 'n' },
      ]).toArray()
      const nonNull = await coll.countDocuments({ [job.column]: { $ne: null } })
      const values = (job.values ?? []).map(String)
      const hits = values.length === 0 ? 0 : await coll.countDocuments({
        $expr: { $in: [{ $toString: field }, values] },
      })
      results.push({ distinct: Number(distinctRows[0]?.n ?? 0), nonNull, hits })
    }
    return results
  })
}
