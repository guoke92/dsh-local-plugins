import { explainsAsset } from './ontology-graph.js'
import { reviewedTopics } from './understanding.js'
import { digest } from './database.js'
import { auditContract } from './controller.js'

// Evaluate all dependencies, including global-to-global chains, in dependency
// order. Missing nodes and cycles never satisfy the closure.
export function closure(members, available) {
  const pending = new Map(),
    reverse = new Map(),
    ready = [],
    closed = new Set()
  for (const c of members) {
    if (!c || !available(c)) continue
    const refs = new Set([...(c.statement.dependsOn ?? []), ...(c.statement.aligns ?? [])])
    if (!refs.size) ready.push(c.id)
    pending.set(c.id, refs.size)
    for (const id of refs) {
      if (!reverse.has(id)) reverse.set(id, [])
      reverse.get(id).push(c.id)
    }
  }
  for (const id of ready) {
    if (closed.has(id)) continue
    closed.add(id)
    for (const child of reverse.get(id) ?? []) {
      pending.set(child, pending.get(child) - 1)
      if (!pending.get(child)) ready.push(child)
    }
  }
  return closed
}

export function restrictions(members, issues, endpoints) {
  const denied = {}
  const block = (id, p) => {
    const list = (denied[id] ??= [])
    if (list.includes(p) || list.includes('*')) return false
    list.push(p)
    return true
  }
  for (const issue of issues.filter((x) => x.kind === 'unsafe')) {
    for (const c of members)
      if (c.id === issue.id || c.entity === issue.id || c.deps.includes(issue.id))
        block(c.id, issue.purpose ?? '*')
  }
  let change = true
  while (change) {
    change = false
    for (const c of members) {
      const s = c.statement
      const refs = new Set([
        ...(s.dependsOn ?? []),
        ...(s.aligns ?? []),
        endpoints[c.id]?.claim,
        endpoints[c.id]?.source,
      ])
      for (const ref of refs) {
        for (const p of denied[ref] ?? []) {
          const required = s.requires?.filter((x) => x.claim === ref) ?? []
          if (p === '*') change = block(c.id, '*') || change
          else if (required.length) {
            for (const dep of required) if (dep.purpose === p) change = block(c.id, dep.for) || change
          } else {
            // Missing purpose mapping cannot safely authorize a dependent operation.
            for (const use of new Set([p, ...(c.purposes ?? [])])) change = block(c.id, use) || change
          }
        }
      }
    }
  }
  return denied
}

export async function auditBook({
  analysis,
  ledger = [],
  members,
  book,
  contents,
  edition,
  run,
  ask,
  summary,
  endpoints,
  interim,
}) {
  const required = members.filter(
    (c) =>
      c.statement.nature !== 'inferred' &&
      (!c.statement.fact || c.interpreted) &&
      (c.statement.type === 'process' ||
        c.statement.section === 'exception' ||
        (c.owner === 'global' && (c.statement.right || c.interpreted))),
  )
  const covered = new Set(
    book.overview.flatMap((ch) => [ch.lead, ...ch.paragraphs].flatMap((p) => p?.claims ?? [])),
  )
  const missed = required.filter((c) => !covered.has(c.id)).map((c) => c.id)
  const structural = edition.assets.filter((x) => !members.some((c) => explainsAsset(c, x.ref)))
  const limited = new Set(
    (analysis?.items ?? [])
      .filter((i) => i.kind === 'asset' && i.state === 'material' && i.disposition?.reviewed)
      .map((i) => i.ref),
  )
  const open = ledger.filter((g) => !['resolved', 'local'].includes(g.state))
  const material = new Set(
    (run.understanding?.unknown ?? [])
      .filter((x) => x.kind === 'material' && x.reason && x.reopen)
      .map((x) => x.ref),
  )
  const unresolved = open.filter(
    (g) =>
      !g.refs.length ||
      g.state === 'blocked' ||
      !g.refs.every(
        (ref) =>
          material.has(ref) && run.understanding.unknown.some((u) => u.ref === ref && u.obligation === g.id),
      ),
  )
  const blocked = !!(
    summary.sourceComplete === false ||
    run.incomplete ||
    run.outlineFailed ||
    run.understanding?.stalled ||
    !run.understanding?.done ||
    run.gaps?.some(
      (g) =>
        g.candidate != null ||
        g.kind === 'conflict' ||
        g.kind === 'tool' ||
        g.kind === 'permission' ||
        g.task,
    ) ||
    run.understanding?.unknown.some((x) => x.kind !== 'material') ||
    run.coverage.some((x) => !['observed', 'reused', 'indexed'].includes(x.state)) ||
    unresolved.length ||
    summary.pagesToRewrite ||
    summary.unresolvedRelations ||
    (summary.failedMeasurements && run.gaps?.some((g) => g.receipt)) ||
    summary.pendingFields ||
    summary.reviewed < summary.proposed ||
    !summary.facts ||
    structural.some((x) => !(analysis ? limited : material).has(x.ref)) ||
    missed.length
  )
  const report = {
    state: 'pending',
    missingOverview: missed,
    unexplained: structural.map((x) => x.ref),
    completeness: {
      assets: edition.assets.length,
      explained: edition.assets.length - structural.length,
      catalog: run.coverage.length,
      visited: run.coverage.filter((c) => ['observed', 'indexed', 'reused'].includes(c.state)).length,
      fields: summary.fields ?? 0,
      explainedFields: summary.explainedFields ?? 0,
      priority: summary.priorityFields ?? 0,
      verified: summary.verifiedPriority ?? 0,
      limitedPriority: summary.limitedPriority ?? 0,
      pendingPriority: summary.pendingFields ?? 0,
      concepts: summary.concepts ?? 0,
      processes: required.filter((c) => c.statement.type === 'process').length,
      overviewProcesses: required.filter((c) => c.statement.type === 'process' && covered.has(c.id)).length,
      requiredOverview: required.length,
      coveredOverview: required.length - missed.length,
      open: open.length,
      unresolved: unresolved.length,
      unknown: run.understanding?.unknown.length ?? 0,
      businessTotal: null,
    },
    blocked,
    unknown: run.understanding?.unknown.length ?? 0,
    issues: [],
    denied: {},
    checked: 0,
    input: digest([
      run.manifest,
      book.hash,
      ledger,
      run.understanding?.unknown,
      run.understanding?.priority,
      run.understanding?.rejectedPlans,
      members.map((c) => [c.id, c.revisions.decision]),
      edition.rules,
      endpoints,
    ]),
  }
  if (interim || run.incomplete || !members.length) return report
  // Independent of the author's outline. A wide asset is checked in
  // slices with distinct review IDs. Attribute issues back to the asset.
  const slices = new Map()
  const items = [
    ...edition.assets.flatMap((a) =>
      Array.from({ length: Math.max(1, Math.ceil(a.fields.length / 32)) }, (_, i) => {
        const fields = a.fields.slice(i * 32, i * 32 + 32)
        const id = i ? digest([a.ref, i]) : a.ref
        slices.set(id, a.ref)
        return {
          id,
          ref: a.ref,
          asset: a.asset,
          fields: a.fields.length,
          offset: i * 32,
          paths: fields.map((f) => f.path),
          priority: fields.filter((f) => f.priority).map((f) => f.path),
        }
      }),
    ),
    ...members.map((c) => ({
      id: c.id,
      entity: c.entity,
      claim: c.statement.text,
      topics: reviewedTopics(c) ?? [{ title: c.statement.topic }],
      area: c.objectModel.domain?.area,
      process: c.statement.process,
      refs: c.statement.refs,
      grain: c.objectModel.domain.grain,
      purposes: c.purposes,
      scope: c.statement.scope,
      target: endpoints[c.id]?.entity,
      usage: c.guidance,
    })),
  ]
  const chapters = contents.flatMap((p) => [p.lead, ...(p.paragraphs ?? [])].filter(Boolean))
  const overview = book.overview.flatMap((p) => [p.lead, ...p.paragraphs].filter(Boolean))
  try {
    for (let i = 0; i < items.length; i += 16) {
      const batch = items.slice(i, i + 16)
      const ids = new Set(batch.map((x) => x.id))

      const relevant = (p) => p.claims.some((id) => ids.has(id))
      const contract = auditContract(ids)
      const obligations = open.filter((g) => g.refs.some((id) => ids.has(id)) || (!i && !g.refs.length))
      const unknown = (run.understanding?.unknown ?? []).filter((g) => ids.has(g.ref))
      const rejectedPlans = (run.understanding?.rejectedPlans ?? []).filter((p) =>
        p.refs.some((ref) => ids.has(ref)),
      )
      const relatedOverview = overview.filter(relevant)
      const relatedChapters = chapters.filter(relevant)
      for (
        let start = 0;
        start <
        Math.max(
          1,
          obligations.length,
          unknown.length,
          relatedOverview.length,
          relatedChapters.length,
          rejectedPlans.length,
        );
        start += 32
      ) {
        const packet = {
          contract,
          items: batch,
          rejectedPlans: rejectedPlans.slice(start, start + 32),
          obligations: obligations.slice(start, start + 32),
          offset: start,
          overview: relatedOverview.slice(start, start + 32),
          paragraphs: relatedChapters.slice(start, start + 32),
          unknown: unknown.slice(start, start + 32),
          version: report.input,
        }
        const part = contract.parse(await ask('audit', packet))
        if (!start) report.checked += part.checked.length
        report.issues.push(...part.issues.map((x) => ({ ...x, id: slices.get(x.id) ?? x.id })))
      }
    }
    // Include the previous paragraph at a chunk boundary so the reviewer can
    // check continuity without sending the entire book to a single session.
    for (let offset = 0; offset < overview.length; offset += 12) {
      const section = overview.slice(Math.max(0, offset - 1), offset + 12)
      const ids = new Set(section.flatMap((x) => x.claims))
      const contract = auditContract(ids)
      const result = contract.parse(
        await ask('audit', {
          contract,
          overview: section,
          offset,
          items: items.filter((x) => ids.has(x.id)),
          version: report.input,
        }),
      )
      report.issues.push(...result.issues)
    }
    report.issues = [...new Map(report.issues.map((i) => [digest(i), i])).values()]
    report.state = report.issues.length ? 'repair' : blocked ? 'pending' : 'passed'
  } catch (err) {
    if (err.name === 'AbortError') throw err
    report.interrupted = true
  }
  report.denied = restrictions(members, report.issues, endpoints)
  return report
}
