/**
 * 已保存数据源上的只读操作。
 * 不写采集进度，不写连通状态，不保存原料。
 * localDatasource 挂的就是这一份函数，不再另写同名包装。
 */
import { parseTableRef } from './catalog.js'
import { distinctColumnValues, listCatalog, measureOverlaps, readColumnDomain as readColumnDomainRows, readColumnPresence as readColumnPresenceRows, readRowCounts, readTableMetas, sampleTable as sampleTableRows } from './connector.js'
import { buildTableFacts, declaredEndpoints, evidenceFor } from './document.js'
import { tableMaterial } from './deliver.js'

/** 真实连接器。测试可以整份换成注入的实现。 */
export function defaultReadIo() {
  return {
    listCatalog,
    readTableMetas,
    readRowCounts,
    sampleTable: sampleTableRows,
    distinctColumnValues,
    measureOverlaps,
    readColumnDomain: readColumnDomainRows,
    readColumnPresence: readColumnPresenceRows,
  }
}

/**
 * @param {{connectionFor: (id: number) => object|undefined}} datasources
 * @param {object} [io] 缺的项用真实连接器补上
 */
export function createDatasourceReader(datasources, io = {}) {
  const ports = { ...defaultReadIo(), ...io }
  return {
    /**
     * 只列目录。不采样，不改采集状态，不改连通状态。
     * @param {number} datasourceId
     */
    async scanCatalog(datasourceId) {
      return ports.listCatalog(connectionOf(datasources, datasourceId))
    },
    /**
     * 读点名的表结构，收成可入库的原料。不采样，不计数。
     * @param {number} datasourceId
     * @param {string[]} tables
     */
    async readStructure(datasourceId, tables) {
      const cfg = connectionOf(datasources, datasourceId)
      const metas = await ports.readTableMetas(cfg, tables)
      const partials = metas.map((meta) => buildTableFacts(
        { ...meta, rowCount: null, rowCountKnown: false },
        { rows: [], sampleMode: 'structure-only' },
      ))
      const declared = declaredEndpoints(partials)
      return {
        materials: partials.map((partial) => tableMaterial(evidenceFor(partial, [], declared.foreignKeys), Number(datasourceId))),
      }
    },
    /**
     * @param {number} datasourceId
     * @param {string[]} tables
     */
    async countRows(datasourceId, tables) {
      return ports.readRowCounts(connectionOf(datasources, datasourceId), tables)
    },
    /**
     * 采样一张表，收成可入库的原料。
     * @param {number} datasourceId
     * @param {string} table
     * @param {number} limit
     */
    async sampleTable(datasourceId, table, limit) {
      const cfg = connectionOf(datasources, datasourceId)
      const metas = await ports.readTableMetas(cfg, [table])
      const meta = metaFor(metas, table, cfg) ?? metas[0]
      if (!meta) throw new Error(`table ${table} not found`)
      const sample = await ports.sampleTable(cfg, meta, limit)
      let rowCount = null
      let rowCountKnown = false
      try {
        const counts = await ports.readRowCounts(cfg, [table])
        const counted = counts?.[meta.tableKey] ?? counts?.[table]
        if (Number.isFinite(counted)) {
          rowCount = counted
          rowCountKnown = true
        }
      } catch {
        rowCount = null
        rowCountKnown = false
      }
      const partial = buildTableFacts({ ...meta, rowCount, rowCountKnown }, sample)
      const sampleRows = sample.rows?.length ?? 0
      const truncated = sampleRows >= limit && (!rowCountKnown || rowCount > sampleRows)
      partial.sampleLimit = limit
      partial.sampleTruncated = truncated
      const declared = declaredEndpoints([partial])
      return {
        material: tableMaterial(evidenceFor(partial, [], declared.foreignKeys), Number(datasourceId)),
        sampleRows,
        sampleMode: sample.sampleMode,
        sampleLimit: limit,
        truncated,
        rowCount,
        rowCountKnown,
      }
    },
    /**
     * 测一对点名的列。返回命中数，不把它写成已接受的外键。
     * @param {number} datasourceId
     * @param {{fromTable: string, fromColumn: string, toTable: string, toColumn: string}} pair
     */
    async measurePair(datasourceId, pair) {
      const cfg = connectionOf(datasources, datasourceId)
      if (cfg.type === 'mongodb') {
        await mongoMeta(ports, cfg, pair.fromTable)
        if (!sameMongoCollection(pair.fromTable, pair.toTable, cfg)) await mongoMeta(ports, cfg, pair.toTable)
      }
      const left = await columnValues(ports, cfg, pair.fromTable, pair.fromColumn)
      const measured = await ports.measureOverlaps(cfg, [{ table: pair.toTable, column: pair.toColumn, values: left.values }])
      const row = measured[0] ?? { distinct: 0, nonNull: 0, hits: 0 }
      return { ...pair, hits: row.hits, distinct: row.distinct, nonNull: row.nonNull, valueCount: left.values.length, sample: left.sample }
    },
    /**
     * 点名读取一列的全表或全集合不同值。
     * @param {number} datasourceId
     * @param {string} table
     * @param {string} column
     */
    async readColumnDomain(datasourceId, table, column) {
      const cfg = connectionOf(datasources, datasourceId)
      if (typeof ports.readColumnDomain === 'function') return ports.readColumnDomain(cfg, table, column, 500)
      const values = await ports.distinctColumnValues(cfg, table, column, 500)
      const capped = values.length >= 500
      return {
        values: values.map((value) => ({ value: measureText(value), count: 1 })).filter((item) => item.value != null),
        distinct: values.length,
        capped,
        caliber: capped ? 'sample' : 'distinct',
      }
    },
    /**
     * 点名一列的全表非空行数和不同值个数。不返回取值。
     * @param {number} datasourceId
     * @param {string} table
     * @param {string} column
     */
    async readColumnPresence(datasourceId, table, column) {
      const cfg = connectionOf(datasources, datasourceId)
      if (typeof ports.readColumnPresence === 'function') return ports.readColumnPresence(cfg, table, column)
      const domain = await this.readColumnDomain(datasourceId, table, column)
      const values = domain.values ?? []
      return {
        nonNull: values.reduce((sum, item) => sum + (Number(item.count) || 0), 0),
        distinct: Number(domain.distinct) || values.length,
      }
    },
    /**
     * 测两个数据源上各一列。同一数据源时走 measurePair。
     * @param {number} fromDatasourceId
     * @param {number} toDatasourceId
     * @param {{fromTable: string, fromColumn: string, toTable: string, toColumn: string}} pair
     */
    async measurePairAcross(fromDatasourceId, toDatasourceId, pair) {
      if (Number(fromDatasourceId) === Number(toDatasourceId)) return this.measurePair(fromDatasourceId, pair)
      const leftCfg = connectionOf(datasources, fromDatasourceId)
      const rightCfg = connectionOf(datasources, toDatasourceId)
      const left = await columnValues(ports, leftCfg, pair.fromTable, pair.fromColumn)
      if (rightCfg.type !== 'mongodb') {
        const measured = await ports.measureOverlaps(rightCfg, [{ table: pair.toTable, column: pair.toColumn, values: left.values }])
        const row = measured[0] ?? { distinct: 0, nonNull: 0, hits: 0 }
        return {
          ...pair,
          hits: row.hits,
          distinct: row.distinct,
          nonNull: row.nonNull,
          valueCount: left.values.length,
          sample: left.sample,
        }
      }
      const right = await columnValues(ports, rightCfg, pair.toTable, pair.toColumn)
      const seen = new Set(right.values)
      let hits = 0
      for (const value of left.values) if (seen.has(value)) hits += 1
      return {
        ...pair,
        hits,
        distinct: right.values.length,
        valueCount: left.values.length,
        sample: left.sample || right.sample,
      }
    },
  }
}

/**
 * @param {object} ports
 * @param {object} cfg
 * @param {string} table
 * @param {string} column
 */
async function columnValues(ports, cfg, table, column) {
  const values = await ports.distinctColumnValues(cfg, table, column, 500)
  return { values: values.map((value) => measureText(value)).filter((value) => value != null), sample: values.length >= 500 }
}

/**
 * 按点名读取一份集合元数据。范围全名和集合短名都先收成同一把键。
 * @param {object} ports
 * @param {object} cfg
 * @param {string} name
 */
async function mongoMeta(ports, cfg, name) {
  const key = canonicalTableKey(name, cfg)
  const metas = await ports.readTableMetas(cfg, [key || name])
  const meta = metaFor(metas, name, cfg) ?? metaFor(metas, key, cfg)
  if (!meta) throw new Error(`collection ${name} not found`)
  return meta
}

/**
 * @param {string} left
 * @param {string} right
 * @param {object} cfg
 */
function sameMongoCollection(left, right, cfg) {
  return canonicalTableKey(left, cfg) === canonicalTableKey(right, cfg)
}

/**
 * Mongo 范围项是库名.集合名，元数据键是集合名。
 * @param {string} name
 * @param {object} cfg
 * @returns {string}
 */
function canonicalTableKey(name, cfg) {
  const text = String(name ?? '')
  try {
    return parseTableRef(text, cfg.type, cfg.database).key
  } catch {
    return text
  }
}

/**
 * @param {object[]} metas
 * @param {string} name
 * @param {object} cfg
 */
function metaFor(metas, name, cfg) {
  const list = Array.isArray(metas) ? metas : []
  const key = canonicalTableKey(name, cfg)
  const tail = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1) : key
  return list.find((meta) => meta.tableKey === key || meta.tableKey === name || meta.tableKey === tail) ?? null
}

/**
 * 测量比较用的标量文本。Long、ObjectId 和整数字符串要落到同一种写法。
 * @param {unknown} value
 * @returns {string|null}
 */
function measureText(value) {
  if (value == null) return null
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'object') {
    if (typeof value.toHexString === 'function') return value.toHexString()
    if (value.$numberLong != null) return String(value.$numberLong)
    if (typeof value._bsontype === 'string' && typeof value.toString === 'function') return value.toString()
    return JSON.stringify(value)
  }
  return String(value)
}

/**
 * @param {{connectionFor: (id: number) => object|undefined}} datasources
 * @param {number|string} datasourceId
 */
function connectionOf(datasources, datasourceId) {
  const conn = datasources.connectionFor(Number(datasourceId))
  if (!conn) throw new Error(`datasource ${datasourceId} not found`)
  return conn
}
