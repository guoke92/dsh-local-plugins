import { digest } from './database.js'

// Identity includes the input revision. Identical checks may share execution,
// but every inherited gap retains its own disposition.
export function sourceObligations(releases, evidence) {
  return releases.flatMap((r) =>
    r.gaps.map((g, index) => {
      const gapId = g.gapId ?? digest([index, g.reason])
      const raw = [g.ref, g.right, ...(Array.isArray(g.refs) ? g.refs : [])].filter(Boolean)
      const refs = [
        ...new Set(
          raw
            .flatMap((id) => (evidence.get(id)?.deps?.length ? evidence.get(id).deps : [id]))
            .filter((id) => evidence.has(id)),
        ),
      ]
      if (!refs.length && g.asset)
        for (const e of evidence.values())
          if (!e.plan && e.owner === r.owner && e.asset === g.asset) refs.push(e.id)
      return {
        id: digest([r.owner, r.id, gapId]),
        source: r.owner,
        version: r.id,
        gapId,
        refs,
        reason: String(g.reason ?? '').slice(0, 200),
        field: g.field,
        state: g.kind === 'permission' ? 'blocked' : 'verify',
        wake: g.reopen ?? 'evidence',
      }
    }),
  )
}
export function disposition(items, members, evidence) {
  const out = []
  for (const item of items) {
    const resolved = members.filter(
      (c) =>
        c.owner === 'global' &&
        (!c.statement.fact ||
          (c.interpreted && c.deps.includes(c.statement.fact.ref) && evidence.has(c.statement.fact.ref))) &&
        c.statement.resolves?.includes(item.id) &&
        c.review?.resolved?.includes(item.id) &&
        item.refs.length &&
        item.refs.every((ref) => c.deps.includes(ref)) &&
        (!item.field ||
          c.objectModel.mappings.some((m) => item.refs.includes(m.ref) && m.paths.includes(item.field))),
    )
    const claims = resolved.map((x) => x.id)
    const receipts = [...new Set(resolved.flatMap((c) => c.deps).filter((id) => evidence.has(id)))]
    const state =
      item.state !== 'verify'
        ? item.state
        : !claims.length
          ? 'pending'
          : resolved.some((c) => !c.statement.fact && c.statement.nature !== 'inferred')
            ? 'resolved'
            : 'partial'
    out.push({ ...item, state, claims, receipts })
  }
  return out
}
