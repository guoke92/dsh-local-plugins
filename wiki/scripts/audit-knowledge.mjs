// Read a single local snapshot. No DSH session, datasource connections or writes.
// node wiki/scripts/audit-knowledge.mjs /path/to/wiki.json [baseNameOrId]
import { readFileSync } from 'node:fs'

const [, , path, selector] = process.argv
if (!path) throw new Error('请指定 wiki.json 路径，可选第二个参数为库名或库 ID')
const { tables } = JSON.parse(readFileSync(path, 'utf8'))
const bases = Object.values(tables.bases).filter(b => !selector || b.id === selector || b.name === selector)
if (!bases.length || (selector && bases.length > 1)) throw new Error('未唯一匹配知识库，请检查库名或使用 ID')
const countBy = (rows, key) => Object.fromEntries(
  Object.entries(Object.groupBy(rows, key)).map(([name, group]) => [name, group.length]),
)

function audit(base) {
  const rows = name => Object.values(tables[name]).filter(r => r.knowledgeBaseId === base.id)
  const materials = rows('materials')
  const byId = new Map(materials.map(m => [m.id, m]))
  const published = rows('pages').filter(p => p.published && p.status !== 'archived')
  const runs = rows('runs').sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const verdict = m => m.artifacts?.extract?.verdict ?? 'unknown'
  const invalidIntersections = []
  const observations = []
  for (const m of materials) {
    const e = m.evidence
    if (e?.kind !== 'db.table') continue
    const columns = e.columns ?? []
    const measurements = (e.relations ?? []).filter(r => r.sampleSize > 0)
    for (const [index, r] of measurements.entries()) {
      const source = r.sourceDistinct ?? r.sampleSize
      const target = r.targetDistinct ?? r.distinct
      if (Number.isFinite(r.hits) && (r.hits < 0 || r.hits > source || r.hits > target)) {
        invalidIntersections.push({ materialId: m.id, index, measuredAt: r.measuredAt, source, target, hits: r.hits })
      }
    }
    observations.push({
      materialId: m.id, source: m.datasourceId, columns: columns.length,
      profiles: columns.filter(c => c.profile?.caliber === 'distinct').length,
      emptySampleButPresent: columns.filter(c => e.sampleRows > 0 && c.nonNullCount === 0
        && c.profile?.caliber === 'distinct' && c.profile.nonNull > 0).length,
      measurements: measurements.length, verdict: verdict(m),
    })
  }
  const pages = { published: published.length, multiSource: 0, citingCurrentAbstention: 0,
    missingMaterial: 0, incompleteLineage: 0, changedExtract: 0 }
  for (const p of published) {
    const ids = p.published.sources ?? []
    const stamps = p.builtFrom?.materials ?? []
    if (new Set(ids.map(id => byId.get(id)?.datasourceId).filter(Boolean)).size > 1) pages.multiSource++
    if (ids.some(id => !byId.has(id))) pages.missingMaterial++
    if (!ids.length || ids.some(id => !stamps.some(s => s.id === id && s.fp && s.hash))) pages.incompleteLineage++
    if (ids.some(id => byId.get(id) && verdict(byId.get(id)) === 'abstain')) pages.citingCurrentAbstention++
    if (stamps.some(s => {
      const extract = byId.get(s.id)?.artifacts?.extract
      return extract && (extract.hash !== s.hash || extract.fp !== s.fp)
    })) pages.changedExtract++
  }
  return {
    baseId: base.id, materials: materials.length, extractStatus: countBy(materials, verdict),
    nodes: countBy(materials.flatMap(m => m.extractBundle?.nodes ?? []), n => n.kind),
    canonical: countBy(rows('canonical'), o => o.kind), observations, invalidIntersections, pages,
    runs: runs.map(r => ({
      kind: r.kind, source: r.datasourceId, status: r.status, startedAt: r.startedAt,
      lastStep: r.steps?.at(-1)?.at, steps: r.steps?.length,
      statusCounts: countBy(r.steps ?? [], s => s.status),
      tools: countBy(r.steps ?? [], s => s.tool),
      gapSizes: (r.steps ?? []).filter(s => s.tool === 'wiki_record_gap' && s.status === 'ok')
        .map(s => new Set(s.wrote?.materialIds ?? s.target?.materialIds ?? []).size),
      materialOutcomes: countBy((r.changes ?? []).filter(c => c.kind === 'material'), c => c.action),
      lastOpenFindings: countBy((r.findings ?? []).filter(f => !f.closed), f => f.code),
      lastClosedFindings: countBy((r.findings ?? []).filter(f => f.closed), f => f.code),
    })),
  }
}
console.log(JSON.stringify(bases.map(audit), null, 2))
