/**
 * 已保存数据源上的只读操作。
 * 不写采集进度，不写连通状态，不保存原料。
 * localDatasource 挂的就是这一份函数，不再另写同名包装。
 */
import { distinctColumnValues, listCatalog, measureOverlaps, readRowCounts, readTableMetas, sampleTable as sampleTableRows } from './connector.js'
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
      const meta = metas[0]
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
        const metas = await ports.readTableMetas(cfg, [pair.fromTable, pair.toTable])
        const from = metas.find((meta) => meta.tableKey === pair.fromTable) ?? metas[0]
        const to = metas.find((meta) => meta.tableKey === pair.toTable) ?? metas[1]
        if (!from || !to) throw new Error('collection not found')
        const left = await ports.sampleTable(cfg, from, 200)
        const right = await ports.sampleTable(cfg, to, 200)
        const values = new Set(left.rows.map((row) => row?.[pair.fromColumn]).filter((value) => value != null).map((value) => String(value)))
        const seen = new Set()
        let hits = 0
        for (const row of right.rows) {
          const value = row?.[pair.toColumn]
          if (value == null) continue
          const text = String(value)
          if (seen.has(text)) continue
          seen.add(text)
          if (values.has(text)) hits += 1
        }
        return { ...pair, hits, distinct: seen.size, sample: true }
      }
      const values = await ports.distinctColumnValues(cfg, pair.fromTable, pair.fromColumn, 500)
      const measured = await ports.measureOverlaps(cfg, [{ table: pair.toTable, column: pair.toColumn, values }])
      const row = measured[0] ?? { distinct: 0, nonNull: 0, hits: 0 }
      return { ...pair, hits: row.hits, distinct: row.distinct, nonNull: row.nonNull, valueCount: values.length, sample: values.length >= 500 }
    },
  }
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
