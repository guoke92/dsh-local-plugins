import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveBoundDatasourceId } from '../src/isolate-datasources.js'

test('resolveBoundDatasourceId accepts the bound copy and maps the template id to it', async () => {
  const service = { bases: { get: () => ({ id: 'kb', datasourceIds: [4] }) } }
  const datasource = {
    list: async () => [
      { id: 2, name: 'QA' },
      { id: 4, name: 'QA', ownerBaseId: 'kb', clonedFrom: 2 },
    ],
  }
  assert.equal(await resolveBoundDatasourceId(service, datasource, 'kb', 4), 4)
  assert.equal(await resolveBoundDatasourceId(service, datasource, 'kb', 2), 4)
  await assert.rejects(
    () => resolveBoundDatasourceId(service, datasource, 'kb', 1),
    /datasource is not bound to this knowledge base/,
  )
})
