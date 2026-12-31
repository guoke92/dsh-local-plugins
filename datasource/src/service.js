import { openObservation } from './knowledge-observation.js'
import { sweepCuts } from './knowledge-cut.js'
import { knowledgeRead } from './knowledge.js'
/**
 * 数据源宿主服务。拥有连接、加密凭据、结构剖析与只读 SQL。
 * 剖析结果以原料投递的形式返回，由 wiki 追加；本服务不写页面，也不保存原料。
 */
import { createDatasourceRegistry, probeConfig, sameConnection } from './datasources.js'
import { createSecretBox, loadOrCreateKey } from './crypto.js'
import { probeConnection } from './connector.js'
import { createDatasourceReader, defaultReadIo } from './read.js'
import { profileDatasource } from './pipeline.js'
import { checkReadonlySql } from './sqlguard.js'
import { readFile, writeFile, stat, mkdir } from 'node:fs/promises'

function domainTableAdapter(table) {
  return {
    get: (id) => table.get(String(id)),
    list: () => [...table.entries()].map(([, v]) => v),
    put: (id, row) => table.put(String(id), row),
    delete: (id) => table.delete(String(id)),
  }
}

/**
 * @param {{domain: object, keyPath: string, fs?: object, io?: object}} deps
 * io 整份替换只读连接器，缺的项仍用真实实现。catalog 与 reader 共用这一份。
 */
export async function createDatasourceService({ domain, keyPath, fs = { stat, readFile, writeFile, mkdir }, io } = {}) {
  const key = await loadOrCreateKey(keyPath, fs)
  const sealer = createSecretBox(key)
  const datasources = createDatasourceRegistry({
    table: domainTableAdapter(domain.table('datasources')),
    sealer,
  })
  const collections = domain.table('collections')
  const ports = { ...defaultReadIo(), ...(io ?? {}) }
  const reader = createDatasourceReader(datasources, ports)
  const cuts = keyPath + '.temporary'
  const sweep = grant => sweepCuts(cuts,Date.now(),grant?{master:sealer,grant}:undefined)
  if (!io) {
    const clean = () => sweepCuts(cuts).catch(() => console.warn('临时快照清理失败，下次检查将重试'))
    await clean()
    reader.revokeKnowledgeCuts = grant => sweep(grant)
    reader.openKnowledgeObservation = (id, args) => openObservation(datasources,id,args)
  }
  reader.knowledgeRead = (id, request) => knowledgeRead(datasources, id, request)

  return {
    datasources,
    sweep,
    /** 只读采集。localDatasource 展开的就是这个对象。 */
    reader,
    /**
     * 还没有单独的连通记录时，用最近一次采集是否连上库来补。采集进度本身不在这里解释。
     * @param {object} view datasources.list 的一项
     */
    withConnection(view) {
      if (view.connection?.status && view.connection.status !== 'unknown') return view
      const prior = collections.get(String(view.id))
      if (prior?.state === 'done') {
        return { ...view, connection: { status: 'ok', checkedAt: prior.finishedAt ?? null, error: null } }
      }
      if (prior?.state === 'failed') {
        return { ...view, connection: { status: 'failed', checkedAt: prior.finishedAt ?? null, error: prior.error ?? null } }
      }
      return view
    },
    progress: (datasourceId) => collections.get(String(datasourceId)),
    /**
     * 探测一条连接，并在探测的正是已保存的那条时把结果回写成连通状态。
     *
     * 「正是已保存的那条」指参数与记录完全一致（含解密后的密码）。表单里改了
     * 主机或库名却还没保存时不一致，这时不写状态：否则卡片会拿一次别的连接的
     * 探测结果冒充已保存连接的状态。失败同样写 failed 并留原因，卡片才会变红
     * 而不是停在「未检测」。
     * @param {object} cfg 收好的连接参数（密码取表单或已保存的）
     * @param {{id?: number|null, probe?: (cfg: object) => Promise<unknown>}} [opts]
     * @returns {Promise<{ok: true, recorded: boolean}>}
     */
    async check(cfg, { id = null, probe = probeConnection } = {}) {
      const stored = id == null ? undefined : datasources.connectionFor(id)
      const recordable = stored !== undefined && sameConnection(stored, cfg)
      try {
        await probe(cfg)
      } catch (err) {
        if (recordable) await datasources.setConnection(id, 'failed', String(err?.message ?? err))
        throw err
      }
      if (recordable) await datasources.setConnection(id, 'ok')
      return { ok: true, recorded: recordable }
    },
    /**
     * 读结构并生成每表一条 db.table 原料。dicts.keep 是标成字典的列。
     * @param {number} datasourceId
     * @param {{tables?: string[]|null, policy: object}} opts policy 是策略的 wiki 段
     */
    async collect(datasourceId, opts) {
      const conn = datasources.connectionFor(datasourceId)
      if (!conn) throw new Error(`datasource ${datasourceId} not found`)
      const at = new Date().toISOString()
      let connected = false
      const markConnected = () => {
        if (connected) return
        connected = true
        return datasources.setConnection(datasourceId, 'ok')
      }
      await collections.put(String(datasourceId), {
        datasourceId, state: 'running', phase: 'start', done: 0, total: 0, startedAt: at, finishedAt: null, error: null,
      })
      try {
        const produced = await profileDatasource(conn, {
          datasourceId,
          tables: opts.tables ?? null,
          policy: opts.policy,
          onProgress: (progress) => {
            if (progress.phase === 'count' || progress.phase === 'profile') void markConnected()
            opts.onProgress?.(progress)
          },
          signal: opts.signal,
          gate: opts.gate,
        })
        await markConnected()
        await collections.put(String(datasourceId), {
          datasourceId, state: 'done', phase: 'done', done: produced.materials.length, total: produced.materials.length,
          startedAt: at, finishedAt: new Date().toISOString(), error: null,
        })
        return produced
      } catch (err) {
        const cancelled = err?.code === 'cancelled'
        if (!connected && !cancelled) await datasources.setConnection(datasourceId, 'failed', String(err?.message ?? err))
        await collections.put(String(datasourceId), {
          datasourceId, state: cancelled ? 'cancelled' : 'failed', phase: cancelled ? 'cancelled' : 'failed', done: 0, total: 0,
          startedAt: at, finishedAt: new Date().toISOString(), error: cancelled ? null : String(err?.message ?? err),
        })
        throw err
      }
    },
    /**
     * 只读 SQL。守卫在这里再检查一次，调用方传入的禁用表列不能绕过。
     * @param {number} datasourceId
     * @param {string} sql
     * @param {{maxRows: number, forbiddenTables?: string[], forbiddenColumns?: string[], allowedTables?: string[]|null}} safety
     * `allowedTables` 有值时，语句里的表必须落在这份范围里。
     */
    async runReadonly(datasourceId, sql, safety) {
      const conn = datasources.connectionFor(datasourceId)
      if (!conn) throw new Error(`datasource ${datasourceId} not found`)
      if (conn.type === 'mongodb') throw new Error('MongoDB sources do not run SQL')
      const checked = checkReadonlySql(sql, {
        dialect: conn.type,
        forbiddenTables: safety.forbiddenTables ?? [],
        forbiddenColumns: safety.forbiddenColumns ?? [],
        allowedTables: safety.allowedTables,
      })
      if (!checked.ok) throw new Error(`sql rejected: ${checked.reason}`)
      const { withReadonly } = await import('./connector.js')
      const limit = Math.min(Math.max(1, safety.maxRows), 1000)
      return withReadonly(conn, async (db) => {
        const rows = await db.query(checked.sql)
        return { rows: rows.slice(0, limit), truncated: rows.length > limit }
      })
    },
    /**
     * 列出库和表。已保存的 id 会回写连通状态；还没保存、只带连接字段时不写。
     * @param {{id?: number, type?: string, host?: string, port?: number, database?: string, username?: string, password?: string, databaseFilter?: string}} body
     */
    async catalog(body) {
      const id = body?.id ?? null
      const inline = typeof body?.host === 'string' && body.host.trim() !== ''
      const stored = id != null ? datasources.connectionFor(id) : null
      if (id != null && !stored) throw new Error(`datasource ${id} not found`)
      if (!inline && stored == null) throw new Error('id is required')
      const source = inline ? probeConfig(body, stored?.password) : stored
      const filter = inline ? body?.databaseFilter : body?.database
      try {
        const listed = await ports.listCatalog(source, { database: typeof filter === 'string' && filter !== '' ? filter : undefined })
        if (id != null && !inline) await datasources.setConnection(id, 'ok')
        return listed
      } catch (err) {
        if (id != null && !inline) await datasources.setConnection(id, 'failed', String(err?.message ?? err))
        throw err
      }
    },
    /**
     * 按表单参数探测连接。密码留空则用已保存的凭据，再交给 check。
     * @param {{id?: number, type?: string, host?: string, port?: number, database?: string, username?: string, password?: string}} body
     */
    async checkForm(body) {
      const id = body?.id ?? null
      let storedPassword
      if (id != null) {
        const stored = datasources.connectionFor(id)
        if (!stored) throw new Error(`datasource ${id} not found`)
        if ((typeof body?.password === 'string' ? body.password : '') === '') storedPassword = stored.password
      }
      return this.check(probeConfig(body, storedPassword), { id })
    },
  }
}
