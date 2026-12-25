/**
 * 每个知识库绑定数据源时拿到自己的连接副本。
 * 模板数据源没有 ownerBaseId，可以再次绑定；副本只属于一个知识库。
 */

/**
 * @param {object} service wiki 服务，含 bases.list / bases.rebindDatasource
 * @param {{get: Function, list: Function, clone: Function}} datasource
 */
export async function isolateKnowledgeDatasources(service, datasource) {
  if (typeof datasource?.clone !== 'function' || typeof datasource?.get !== 'function') return { cloned: 0 }
  const bases = service.bases.list()
  let cloned = 0
  for (const base of bases) {
    for (const datasourceId of [...(base.datasourceIds ?? [])]) {
      const source = await datasource.get(datasourceId)
      if (!source || source.ownerBaseId === base.id) continue
      const copy = await datasource.clone(datasourceId, { ownerBaseId: base.id, name: source.name })
      await service.bases.rebindDatasource(base.id, datasourceId, copy.id)
      cloned++
    }
  }
  return { cloned }
}

/**
 * 面板传入的往往是模板 id。知识库上保存的是绑定后的副本。
 * 已经在 datasourceIds 里的 id 原样返回；否则按 clonedFrom 找到这个库的副本。
 * @param {object} service
 * @param {object} datasource
 * @param {string} knowledgeBaseId
 * @param {number|string} datasourceId
 */
export async function resolveBoundDatasourceId(service, datasource, knowledgeBaseId, datasourceId) {
  const base = service.bases.get(knowledgeBaseId)
  if (!base) throw new Error(`knowledge base ${knowledgeBaseId} not found`)
  const id = Number(datasourceId)
  if (base.datasourceIds.includes(id)) return id
  const listed = typeof datasource?.list === 'function' ? await datasource.list() : []
  const requested = listed.find((row) => row.id === id)
  const origin = requested?.clonedFrom ?? id
  const copy = listed.find((row) => (
    row.ownerBaseId === knowledgeBaseId
    && base.datasourceIds.includes(row.id)
    && (row.clonedFrom === origin || row.id === origin)
  ))
  if (!copy) throw new Error('datasource is not bound to this knowledge base')
  return copy.id
}

/**
 * 绑定到知识库时使用已有副本，否则从模板或别人的副本再复制一份。
 * @param {object} datasource
 * @param {string} knowledgeBaseId
 * @param {number|string} datasourceId
 */
export async function datasourceCopyForBase(datasource, knowledgeBaseId, datasourceId) {
  const source = await datasource.get(datasourceId)
  if (!source) throw new Error(`datasource ${datasourceId} not found`)
  if (source.ownerBaseId === knowledgeBaseId) return source
  const origin = source.clonedFrom ?? source.id
  const listed = typeof datasource.list === 'function' ? await datasource.list() : []
  const owned = listed.find((row) => row.ownerBaseId === knowledgeBaseId && row.clonedFrom === origin)
  if (owned) return owned
  return datasource.clone(source.id, { ownerBaseId: knowledgeBaseId, name: source.name })
}

/**
 * 按选择的模板（或已有副本）为知识库挂上副本，并记下范围。
 * 知识库只保存副本 id。失败时调用方删除整个知识库。
 * @param {object} service
 * @param {object} datasource
 * @param {string} knowledgeBaseId
 * @param {{datasourceId: number|string, tables?: string[]}[]} bindings
 * @returns {Promise<{base: object, copies: Record<string, number>}>}
 */
export async function attachDatasourceCopies(service, datasource, knowledgeBaseId, bindings) {
  /** @type {Record<string, number>} */
  const copies = {}
  for (const binding of bindings ?? []) {
    const requested = Number(binding?.datasourceId)
    const copy = await datasourceCopyForBase(datasource, knowledgeBaseId, requested)
    await service.bases.bind(knowledgeBaseId, copy.id)
    const tables = Array.isArray(binding?.tables) && binding.tables.length > 0
      ? binding.tables
      : (Array.isArray(copy.scope?.tables) ? copy.scope.tables : [])
    if (tables.length > 0) {
      await service.bases.setScope(knowledgeBaseId, copy.id, tables)
    }
    copies[String(requested)] = copy.id
  }
  return { base: service.bases.get(knowledgeBaseId), copies }
}

/**
 * 删除 owner 已经不存在的数据源副本。没有 ownerBaseId 的模板保留。
 * @param {object} service
 * @param {{list?: Function, remove?: Function}} datasource
 */
export async function dropOrphanDatasourceCopies(service, datasource) {
  if (typeof datasource?.list !== 'function' || typeof datasource?.remove !== 'function') return { removed: 0 }
  const baseIds = new Set(service.bases.list().map((base) => base.id))
  let removed = 0
  for (const row of await datasource.list()) {
    if (!row.ownerBaseId || baseIds.has(row.ownerBaseId)) continue
    await datasource.remove(row.id)
    removed++
  }
  return { removed }
}
