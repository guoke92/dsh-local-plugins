import { predecessors } from './understanding.js'
import { record } from './database.js'
import { refsValid } from './audit.js'

// A different sample or an absent ID is not a contradiction. Only an explicit
// reviewed correction/withdrawal (or a failed identity guarantee) is conclusive.
export function corrections(previous, members, withdraw, evidence, release) {
  const live = new Set(members.map((c) => c.id))
  const events = []
  for (const old of previous) {
    if (!old || live.has(old.id)) continue
    const replacements = members.filter((c) => predecessors(c.statement).includes(old.id))
    const replacement = replacements[0]
    let counter
    const s = old.statement
    if (!replacement && !withdraw.has(old.id)) {
      if (s.predicate !== 'identifies' || !s.field) continue
      const asset = old.objectModel.mappings.find((m) => m.ref === old.objectModel.anchor)?.asset
      counter = [...evidence.values()].find(
        (e) =>
          e.owner === old.owner &&
          e.asset === asset &&
          e.data.kind === 'presence' &&
          e.data.field === s.field &&
          !e.data.truncated &&
          !e.status &&
          e.plan?.op === 'presence' &&
          e.plan.left?.keys?.[0] === s.field &&
          e.grants?.length > 0 &&
          e.grants.every((g) => old.grants?.includes(g)) &&
          e.plan?.left?.keys?.length === 1 &&
          Object.keys(e.plan.left).every((k) => k === 'keys' || k === 'ref') &&
          e.data.rows > 0 &&
          (e.data.distinct < e.data.rows || e.data.nonNull < e.data.rows),
      )
      if (!counter) continue
    }
    events.push(
      record('invalidation', old.owner, {
        before: old.id,
        after: replacements.length === 1 ? replacement.id : undefined,
        successors: replacements.map((x) => x.id),
        version: release.id,
        reason: counter
          ? '全量核验不再满足非空且唯一的标识条件'
          : replacement
            ? '单源已发布经复核的更正'
            : '单源独立复核已撤回原结论',
        refs: counter ? [counter.id] : (replacement?.deps ?? []),
        grants: old.grants,
        deps: [old.id, ...(replacement ? replacements.map((x) => x.id) : counter ? [counter.id] : [])],
      }),
    )
  }
  return events
}

export function invalidation(c, s, r) {
  if (!s.invalid) return
  for (const id of [
    c.id,
    ...(r?.lineage?.[c.id] ?? []),
    ...(c.statement.dependsOn ?? []),
    ...(c.statement.aligns ?? []),
  ]) {
    const event = s.invalid.get(id)
    if (event && refsValid(event, s.grants)) return event
  }
}
