// In-memory diagnostics for the current contract. No runtime storage or database access.
// Each row compares a desired invariant with the live implementation, without pinning a bug as correct.
import { overlapStats, validateCompileJudgement } from '@local/contracts'
import { applyCompileJudgement } from '../src/corroborate-rounds.js'
import { inspectCompile } from '../src/compile-check.js'
import { inspectCollect } from '../src/collect-check.js'
import { finishVerdict, unabsorbedGenerations } from '../src/run-ledger.js'
import { measureCompileLink } from '../src/measure-link.js'
import { closeReviewFindings } from '../src/findings.js'

const results = []
function check(name, expected, actual) {
  results.push({ name, expected, actual, ok: expected === actual })
}

// One matching distinct value repeated in three target documents.
const stats = overlapStats({ caliber: 'distinct', sourceDistinct: 2, targetDistinct: 2, hits: 3 })
check('非法交集不得产生比率', true, stats == null || stats.containment == null)

function memory() {
  const rows = new Map()
  return { entries: () => [...rows.entries()], put: (k, v) => rows.set(k, v), get: k => rows.get(k) }
}
const tables = { canonical: memory(), retrieval: memory() }
for (const id of ['shipping', 'billing']) {
  const judgement = {
    action: 'upsert_canonical', confidence: 0.9,
    object: { id, kind: 'concept', title: '状态', identity: { namespace: id }, definition: id },
    evidenceAnchors: [{ materialId: 'raw_' + id, ref: 'state', locator: 'state', quote: id }],
  }
  if (!validateCompileJudgement(judgement).ok) throw new Error('判决夹具无效')
  await applyCompileJudgement(tables, 'demo', judgement)
}
check('不同 ID 和语境的同名概念应保留两个对象', 2, tables.canonical.entries().length)

const missing = inspectCollect({}, { fence: ['db.orders'], steps: [] }, [])
check('未入库时支持先读结构', true, missing.findings.some(f => f.next.includes('collect_read_structure')))

const write = { tool: 'wiki_apply_decision', status: 'ok', wrote: { action: 'published', ref: 'entity/a', evidenceRefs: ['m'] } }
const pass = { tool: 'wiki_pass_check', status: 'ok' }
const steps = [{ tool: 'wiki_pass_identity', status: 'ok', target: { materialIds: ['m'] } }, write, pass, write]
  .map((s, i) => ({ ...s, seq: i + 1 }))
check('检查通过后再改页必须重新盖章', false, finishVerdict('compile', steps, { materials: [{ id: 'm' }] }).ok)

const old = { id: 'm', fp: 'v1', hash: 'same' }
check('输入变更即使抽取输出相同也能识别', 1, unabsorbedGenerations(
  { builtFrom: { materials: [old] } }, [{ id: 'm', artifacts: { extract: { fp: 'v2', hash: 'same' } } }],
).length)

const reviews = ['domain_page_mismatch', 'cross_source_unresolved'].map(code => ({
  code, subject: 'm', severity: 'review', evidence: ['m'],
}))
check('仅有原料 ID 的缺口不能关闭两类审查', false, closeReviewFindings(reviews, ['m']).every(f => f.closed))

const mat = (id, datasourceId, table) => ({ id, datasourceId, evidence: { kind: 'db.table', table, columns: [] } })
const a = mat('m', 1, 'alpha.orders')
const b = mat('n', 2, 'beta.users')
const c = mat('o', 3, 'gamma.log')
const pair = { fromTable: 'alpha.orders', fromColumn: 'owner', toTable: 'beta.users', toColumn: 'id' }
a.evidence.relations = [{ ...pair, toTable: 'other.users', sampleSize: 2, hits: 1, caliber: 'distinct' }]
let calls = 0
await measureCompileLink({ listMaterials: () => [a, b], recordReviewRelation: async () => {} }, {
  measurePairAcross: async () => { calls++; return { hits: 0, valueCount: 2, distinct: 2 } },
}, 'demo', { ...pair, fromDatasourceId: 1, toDatasourceId: 2 })
check('另一库的同尾名关系不能复用', 1, calls)

function inspect(materials, body, draft) {
  const content = text => ({ body: text, sources: materials.map(m => m.id) })
  const page = { slug: 'entity/a', subjectId: 'a', pageType: 'entity', published: content(body), draft: draft && content(draft) }
  const step = { ...write, wrote: { ...write.wrote, action: draft ? 'draft' : 'published' } }
  return inspectCompile({ pages: () => [page] }, { scopeMaterials: materials, steps: [step] }, 'demo').findings
}
a.evidence.relations = [{ ...pair, sampleSize: 2, hits: 1, caliber: 'distinct' }]
check('A 与 B 的测量不能证明 A 与 C 的关联', true, inspect([a, b, c], 'alpha.orders.owner 与 gamma.log.owner 可直接关联。')
  .some(f => f.severity === 'block' && !f.closed))
check('新草稿中的断链应被识别', true, inspect([b], '旧内容', '[[entity/missing]]').some(f => f.code === 'dead_link'))

b.evidence.columns = [{ name: 'state', comment: 'A:有效,B:无效', domain: { kind: 'values', caliber: 'distinct', values: [{ value: 'A' }] } }]
check('未观测到的声明值不能被当成观测主张', false,
  inspect([b], '注释定义 B，当前全表未观察到 B。').some(f => f.code === 'value_not_observed'))
check('字典中也没有的新码仍需证据', true,
  inspect([b], 'state 全表取值包括 Z。').some(f => f.code === 'value_not_observed'))

console.table(results)
console.log('满足目标的检查数', results.filter(row => row.ok).length, '/', results.length)
if (process.argv.includes('--strict') && results.some(row => !row.ok)) process.exitCode = 1
