/**
 * 其他插件看到的 localDatasource。
 * 管理、连通和整库剖析在这里点名。
 * 只读采集是 service.reader 整份展开，名字和实现都不再抄一遍。
 */

const RESERVED = ['list', 'get', 'add', 'clone', 'update', 'remove', 'progress', 'collect', 'catalog', 'check', 'runReadonly']

/**
 * @param {object} service createDatasourceService 的返回值
 */
export function createDatasourceApi(service) {
  const reader = service?.reader
  if (!reader || typeof reader !== 'object') throw new Error('datasource service has no reader')
  for (const key of Object.keys(reader)) {
    if (RESERVED.includes(key)) throw new Error(`reader method ${key} clashes with the datasource api`)
    if (typeof reader[key] !== 'function') throw new Error(`reader method ${key} is not a function`)
  }
  return {
    list: async () => service.datasources.list().map((view) => service.withConnection(view)),
    /**
     * 读取一个数据源的掩码视图。没有这条记录时返回 null。
     * @param {number|string} id
     */
    get: async (id) => {
      const view = service.datasources.get(id)
      return view ? service.withConnection(view) : null
    },
    add: (input) => service.datasources.add(input),
    /**
     * 为知识库复制一条独立连接。改副本的范围或删除副本不影响模板和其他知识库。
     * @param {number|string} id
     * @param {{ownerBaseId: string, name?: string}} opts
     */
    clone: (id, opts) => service.datasources.clone(id, opts),
    update: (id, patch) => service.datasources.update(id, patch),
    remove: (id) => service.datasources.remove(id),
    progress: (id) => service.progress(id),
    collect: (id, opts) => service.collect(id, opts),
    /**
     * 列出库和表。已保存的数据源只传 id，database 是可选的单库过滤。
     * 还没有 id 时传连接字段，database 是连接库，databaseFilter 才是单库过滤。
     * 带连接字段的读取不写连通状态；按 id 读取成功或失败才会写。
     * @param {{id?: number, type?: string, host?: string, port?: number, database?: string, username?: string, password?: string, databaseFilter?: string}} body
     */
    catalog: (body) => service.catalog(body),
    /**
     * 按表单参数探测连接。编辑时密码留空则用已保存的凭据。
     * @param {{id?: number, type?: string, host?: string, port?: number, database?: string, username?: string, password?: string}} body
     */
    check: (body) => service.checkForm(body),
    runReadonly: (id, sql, safety) => service.runReadonly(id, sql, safety),
    ...reader,
  }
}
