import { check } from '@local/contracts'
import { digest, record } from './database.js'
import { redact } from './evidence.js'

// Navigation is a many-to-many projection. A topic never establishes an
// identity, an endpoint, or a permission to execute a query.
export function topicsFor(s, owner) {
  if (!s.topics) return []
  check(Array.isArray(s.topics) && s.topics.length > 0 && s.topics.length <= 8, '无效的业务主题')
  const seen = new Set()
  return s.topics.map(({ key, title, path, members = [] }) => {
    check(
      Array.isArray(members) &&
        members.length <= 24 &&
        new Set(members).size === members.length &&
        members.every((id) => typeof id === 'string' && s.dependsOn?.includes(id)),
      '主题成员必须引用已审前提',
    )
    check(
      [key, title].every(
        (x) => typeof x === 'string' && x.trim() && x.length <= 96 && redact(x) === x && !/[\r\n]/.test(x),
      ) && !seen.has(key),
      '无效的主题标识或标题',
    )
    if (path !== undefined)
      check(
        Array.isArray(path) &&
          path.length > 0 &&
          path.length <= 4 &&
          path.every(
            (x) =>
              typeof x === 'string' && x.trim() && x.length <= 64 && redact(x) === x && !/[\r\n]/.test(x),
          ),
        '模块路径必须为一至四级业务名称数组',
      )
    seen.add(key)
    return { id: digest(['topic', owner, key]), key, title, members, path: path?.map((x) => x.trim()) }
  })
}

// A missing review of navigation must not discard a separately approved
// assertion. Preserve its proposal for audit but keep it out of active plans.
export function reviewedTopics(c) {
  if (!c.statement.topics || c.review?.topics === true) return c.statement.topics
  return c.statement.topics.map(({ path, ...topic }) => topic)
}

// Materialize only approved propositions. Work summaries contain hypotheses.
export function explainRevision(owner, claims, topic, title) {
  const members = claims.filter((c) => !c.statement.fact || c.interpreted)
  if (!members.length) return
  const items = members.map((c) => ({
    claim: c.id,
    decision: c.revisions.decision,
    entity: c.entity,
    role: c.objectModel.role,
    mappings: c.revisions.mappings,
    grain: c.objectModel.domain?.grain,
    nature: c.statement.nature,
    scope: c.statement.scope,
    time: c.statement.time,
    exceptions: c.statement.exceptions,
    parents: c.statement.dependsOn ?? [],
    process: c.statement.process,
    section: c.statement.section,
    uses: c.purposes,
  }))
  const deps = items.map((x) => x.decision)
  return record('explanation_rev', owner, { topic, title, items, deps })
}

export function registerIssues(state, issues, owner) {
  const known = new Map((state.unknown ?? []).map((x) => [x.id, x]))
  for (const x of issues) {
    const id = x.id ?? digest(['gap', owner, x.ref, x.obligation, x.kind, x.reason, x.reopen])
    if (!state.closed?.some((c) => c.id === id)) known.set(id, { ...x, id })
  }
  state.unknown = [...known.values()]
}
export function closeIssues(state, claims) {
  state.closed ??= []
  state.unknown = (state.unknown ?? []).filter((g) => {
    const accepted = claims.find(
      (c) =>
        c.statement.resolves?.includes(g.id) &&
        c.review?.resolved?.includes(g.id) &&
        c.deps.includes(g.ref) &&
        (!c.statement.fact || c.interpreted) &&
        c.statement.nature !== 'inferred',
    )
    if (!accepted) return true
    state.closed.push({ id: g.id, issue: g, claim: accepted.id, proof: accepted.deps })
    return false
  })
}

// A change uses explicit, already published claim revisions. No label or key
// comparison can cause a split, merge or endpoint redirect.
export const predecessors = (s) => s.evolution?.before ?? (s.replaces ? [s.replaces] : [])
export function validateEvolution(s, review, prior, owner) {
  const e = s.evolution
  if (!e) return
  check(
    !s.replaces &&
      !s.sourceClaim &&
      !s.concept?.previous &&
      !s.concept?.entityId &&
      s.concept &&
      s.nature !== 'inferred' &&
      review.evolution === true,
    '拆分归并需独立复核并签发新身份',
  )
  check(
    Object.keys(e).every((k) => ['kind', 'group', 'size', 'before', 'effective', 'reason'].includes(k)) &&
      [e.group, e.reason, e.effective].every(
        (x) => typeof x === 'string' && x.trim() && x.length <= 180 && redact(x) === x,
      ),
    '缺少变更原因、适用期或分组',
  )
  check(
    Array.isArray(e.before) &&
      e.before.length <= 24 &&
      new Set(e.before).size === e.before.length &&
      e.before.every(
        (id) =>
          prior.get(id)?.owner === owner &&
          prior.get(id).statement.nature !== 'inferred' &&
          !s.dependsOn?.includes(id),
      ),
    '变更原修订不可用',
  )
  const count = new Set(e.before.map((id) => prior.get(id).entity)).size
  check(
    Number.isInteger(e.size) &&
      ((e.kind === 'merge' && e.size === 1 && count >= 2) ||
        (e.kind === 'split' && e.before.length === 1 && e.size >= 2 && e.size <= 12)),
    '拆分归并基数不符',
  )
}
export function completeChanges(claims, previous) {
  const groups = new Map(),
    assigned = new Map(),
    rejected = new Set()
  const available = new Set(previous.map((c) => c.id))
  for (const c of claims) {
    const e = c.statement.evolution
    if (!e) continue
    if (!groups.has(e.group)) groups.set(e.group, [])
    groups.get(e.group).push(c)
    for (const ref of e.before) {
      if (!available.has(ref) || claims.some((x) => x.statement.replaces === ref)) rejected.add(e.group)
      if (assigned.has(ref) && assigned.get(ref) !== e.group) {
        rejected.add(e.group)
        rejected.add(assigned.get(ref))
      }
      assigned.set(ref, e.group)
    }
  }
  for (const [group, items] of groups) {
    const base = items[0].statement.evolution
    if (
      items.length !== base.size ||
      new Set(items.map((c) => c.entity)).size !== items.length ||
      items.some((c) => digest(c.statement.evolution) !== digest(base))
    )
      rejected.add(group)
  }
  const blocked = new Set(claims.filter((c) => rejected.has(c.statement.evolution?.group)).map((c) => c.id))
  for (let size = -1; size !== blocked.size;) {
    size = blocked.size
    for (const c of claims) if (c.statement.dependsOn?.some((id) => blocked.has(id))) blocked.add(c.id)
  }
  return blocked
}
