import { objectRegistry } from '../src/knowledge/candidates.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { applyInventory, inventory } from '../src/knowledge/cut-reader.js'
import { compileEdition, projectEdition, readContext } from '../src/knowledge/edition.js'
import { describeObject } from '../src/knowledge/ontology.js'
import { topicsFor } from '../src/knowledge/understanding.js'
import {
  ontologyGraph,
  physicalAsset,
  definesObject,
  wikiHierarchy,
} from '../src/knowledge/ontology-graph.js'
import { packageFiles } from '../src/knowledge/package.js'

function corpus() {
  const scan = inventory()
  scan.add({ lines: [{ id: 1, sub: [{ k: 'sample' }] }], a: { b: 42 }, 'a.b': 123 })
  const data = { kind: 'profile', fields: [], rows: 1 }
  applyInventory(data, scan.finish())
  const p = { id: 'p', owner: 'demo', sourceType: 'mongodb', asset: 'warehouse.pick', grants: ['g'], data }
  const edition = compileEdition('demo', [p], [], [], {})
  const release = { observations: { p: { at: '2026-02-15', expires: 30 } } }
  const project = (pages = [], time = 1, visible = new Set(['p'])) =>
    projectEdition(edition, release, visible, pages, time)
  return { p, project }
}
test('physical nodes exist before interpretation, preserve array levels and literal dots, and follow grants and time', () => {
  const { p, project } = corpus()
  const catalog = project()
  const graph = catalog.ontology
  assert.deepEqual(graph, ontologyGraph([physicalAsset(p)], []))
  assert.equal(graph.nodes.length, p.data.structure.paths + 1)
  const node = (name) => graph.nodes.find((n) => n.name === name)
  assert.equal(node('lines[].sub[].k').parent, node('lines[].sub[]').id)
  assert.equal(node('lines[]').kind, 'element')
  assert.equal(node('lines[]').parent, node('lines').id)
  assert.notEqual(node('a.b').id, node('"a.b"').id)
  assert(node('a.b').structural && node('"a.b"').structural)
  assert(!JSON.stringify(catalog).includes(':"sample"'))
  assert.equal(project([], 31).ontology.nodes.length, 0)
  assert.equal(project([], 1, new Set()).ontology.nodes.length, 0)
  const ctx = readContext({ catalog }, { action: 'ontology', ref: node('lines').id })
  assert(ctx.items.some((e) => e.kind === 'contains' && e.target === node('lines[]').id))
  assert.throws(() =>
    readContext({ catalog: project([], 31) }, { action: 'ontology', ref: node('lines').id }),
  )
})
test('approved concept, field and relation use the same references in a panel, agent and offline export', () => {
  const { project } = corpus()
  const c = {
    id: 'c',
    entity: 'order',
    owner: 'demo',
    section: 'overview',
    refs: ['p'],
    definesObject: true,
    model: { name: '拣货', role: 'event', mappings: [{ ref: 'p', paths: ['lines.id'] }] },
    text: '拣货记录',
  }
  const step = { ...c, id: 'step', entity: 'step' }
  const rule = {
    ...c,
    id: 'relation',
    definesObject: false,
    target: 'step',
    predicate: 'references',
    section: 'relation',
  }
  const detached = { ...c, id: 'bare', entity: 'unregistered', definesObject: false }
  const pages = [
    {
      id: 'p1',
      title: '拣货',
      facts: [c, step, rule, detached],
      past: [],
      inferences: [{ ...c, id: 'i', entity: 'guess', nature: 'inferred' }],
    },
    { id: 'p2', title: '核验', facts: [c], past: [], inferences: [] },
  ]
  const earlyAttribute = { ...rule, model: { ...rule.model, name: '属性的称呼', role: 'attribute' } }
  const reversed = project([{ ...pages[0], facts: [earlyAttribute, c] }])
  const canonical = reversed.ontology.nodes.find((n) => n.id === 'order')
  assert.equal(canonical.name, '拣货')
  assert.equal(canonical.kind, 'event')
  assert.equal(reversed.coverage.concepts, 1)
  const catalog = project(pages)
  const { nodes, edges } = catalog.ontology
  const field = nodes.find((n) => n.name === 'lines[].id')
  assert.equal(nodes.filter((n) => n.name === '拣货').length, 2)
  assert.deepEqual(nodes.find((n) => n.id === 'order').claims, ['c', 'relation'])
  assert.equal(edges.filter((e) => e.kind === 'relation').length, 1)
  assert(!nodes.some((n) => ['unregistered', 'guess'].includes(n.id)))
  assert(
    readContext({ catalog }, { action: 'ontology', ref: field.id }).items.some(
      (x) => x.source === 'order' && x.claim === 'c',
    ),
  )
  const files = packageFiles('demo', 'demo', { version: 'v', catalog, pages })
  assert.deepEqual(
    JSON.parse(files.get('knowledge/ontology.json')),
    JSON.parse(JSON.stringify(catalog.ontology)),
  )
  assert(!project([{ ...pages[0], facts: [c, rule] }]).ontology.edges.some((e) => e.kind === 'relation'))
})
test('an attribute or scalar alone never creates an object or upgrades an inference', () => {
  const c = {
    statement: { concept: {}, type: 'entity' },
    objectModel: { role: 'entity', domain: { grain: '件' } },
  }
  assert(definesObject(c))
  c.objectModel.attribute = '箱号'
  assert(!definesObject(c))
  c.objectModel.domain.identity = '箱号'
  assert(definesObject(c))
  c.statement.fact = { stat: 'distinct' }
  assert(!definesObject(c))
  c.review = { confirmObject: true }
  assert(definesObject(c))
  c.statement.nature = 'inferred'
  assert(!definesObject(c))
})

test('declared composite foreign keys keep both orders, never infer a join or cross a source', () => {
  function table(id, owner, asset, columns, options = {}) {
    return physicalAsset({
      id,
      owner,
      asset: 'ops.' + asset,
      sourceType: 'mysql',
      data: { fields: columns.map((path) => ({ path })), ...options },
    })
  }
  const parent = table('p', 'left', 'master', ['id', 'region'], { primaryKey: ['region', 'id'] })
  const wrong = table('q', 'right', 'master', ['id', 'region'])
  const child = table('c', 'left', 'entry', ['mid', 'area'], {
    foreignKeys: [{ columns: ['area', 'mid'], refTable: 'master', refColumns: ['region', 'id'] }],
  })
  const { nodes, edges } = ontologyGraph([parent, wrong, child], [])
  assert.equal(edges.length, 1)
  assert.equal(edges[0].kind, 'foreignKey')
  assert.equal(edges[0].target, parent.id)
  assert.deepEqual(edges[0].targetFields, nodes.find((n) => n.id === parent.id).primaryKey)
  assert.deepEqual(
    edges[0].fields.map((id) => nodes.find((n) => n.id === id).name),
    ['area', 'mid'],
  )
  assert.deepEqual(ontologyGraph([wrong, child], []).edges, [])
})

test('property observations stay outside the continuation registry until the same identity is registered', () => {
  const attribute = {
    id: 'attr',
    entity: 'box',
    statement: { concept: {}, type: 'dimension', fact: { stat: 'violations' } },
    objectModel: { role: 'entity', attribute: '件数', domain: { grain: '箱' } },
  }
  assert.deepEqual(objectRegistry([attribute]), [])
  const definition = {
    id: 'anchor',
    entity: 'box',
    statement: { concept: {}, type: 'entity', section: 'overview' },
    objectModel: { role: 'entity', domain: { grain: '箱' } },
  }
  const other = { ...attribute, id: 'sameName', entity: 'different' }
  assert.deepEqual(
    objectRegistry([attribute, definition, other]).map((x) => x.claim),
    ['attr', 'anchor'],
  )
})

test('chapter placement preserves object IDs, ignores expired material and uses the closest shared module', () => {
  const base = { id: 'p', asset: 'db.item', owner: 'db', data: { kind: 'profile', fields: [{ path: 'id' }] } }
  const subject = (path) =>
    describeObject(
      'db',
      {
        subject: '商品',
        topic: '在库',
        topics: [{ title: '在库', key: 'x', path }],
        concept: {
          area: path.join(' > '),
          name: '商品',
          role: 'entity',
          grain: '每件商品',
          mappings: [{ ref: 'p', paths: ['id'] }],
        },
      },
      [base],
      base,
    )
  assert.equal(subject(['仓储', '在库']).entity, subject(['商品管理']).entity)
  const graph = {
    nodes: [{ id: 'stock', claims: ['a', 'b'] }, { id: 'physical' }, { id: 'unassigned' }],
    edges: [{ kind: 'mapping', claim: 'a', target: 'physical' }],
  }
  const a = { id: 'a', modulePath: ['仓储', '库存'], model: { domain: { area: '其他' } } }
  const b = { id: 'b', modulePath: ['仓储', '出入库'] }
  const h = wikiHierarchy(
    [
      { id: 'both', facts: [a, b] },
      { id: 'one', facts: [a, { ...b, expired: true }] },
      { id: 'none', facts: [{ ...b, nature: 'inferred' }] },
    ],
    graph,
  )
  assert.deepEqual(
    h.sections.map((s) => s.title),
    ['仓储', '库存'],
  )
  assert.deepEqual(
    h.entries.map((e) => e.parent),
    [h.sections[0].id, h.sections[1].id, null],
  )
  assert.deepEqual(h.entries[0].nodes, ['stock', 'physical'])
  assert.deepEqual(h.unmapped, ['unassigned'])
  assert.deepEqual(a.modulePath, ['仓储', '库存'])
  const parse = (path) => topicsFor({ topics: [{ key: 'x', title: '商品', path }] }, 'db')
  for (const path of [null, '仓储', [], [' '], ['a', 'b', 'c', 'd', 'e'], ['a\nb']])
    assert.throws(() => parse(path))
})
