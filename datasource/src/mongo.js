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

async function withDb(cfg, fn) {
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
  await client.connect()
  try {
    return await fn(client.db(cfg.database))
  } finally {
    await client.close().catch(() => {})
  }
}

function collectionName(name) {
  return IDENT.test(name) && !name.startsWith('system.')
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
    const refs = tables?.length
      ? tables.map((table) => parseTableRef(table, 'mongodb', cfg.database))
      : await collectionRefs(db, cfg)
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
