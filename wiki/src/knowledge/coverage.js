import { endpointFields } from './evidence.js'
import { classifyField } from './ontology.js'

export function coverage(latest, members) {
  const profiles = latest.filter((e) => e.data.kind === 'profile')
  const verified = new Set(),
    conditional = new Set()
  for (const e of profiles)
    for (const f of e.data.exact ?? []) if (!f.missing) verified.add(e.id + '#' + f.field)
  for (const e of latest)
    if (e.plan && !e.data.truncated)
      for (const end of [e.plan.left, e.plan.right].filter(Boolean)) {
        const full =
          ['presence', 'domain'].includes(e.plan.op) ||
          (!end.latest && !end.window && !Object.keys(end.filter ?? {}).length && end.keys.length === 1)
        for (const field of endpointFields(end)) {
          const target = full && field === end.keys[0] ? verified : conditional
          target.add(end.ref + '#' + field)
        }
      }
  const fieldStatus = profiles.map((p) => ({
    ref: p.id,
    asset: p.asset,
    fields: p.data.fields.map((f) => ({
      path: f.path,
      ...classifyField(p, f, members),
      observed: f.nonNull > 0,
      declared: !!f.comment,
      inferred: members.some(
        (c) =>
          c.statement.nature === 'inferred' &&
          c.objectModel.mappings.some((m) => m.ref === p.id && m.paths.includes(f.path)),
      ),
      measured: members.some((c) => c.statement.important?.some((i) => i.ref === p.id && i.path === f.path)),
      verified: verified.has(p.id + '#' + f.path),
      conditionalOnly: conditional.has(p.id + '#' + f.path) && !verified.has(p.id + '#' + f.path),
      explained: members.some(
        (c) =>
          c.statement.nature === 'declared' &&
          c.objectModel.mappings.some((m) => m.ref === p.id && m.paths.includes(f.path)) &&
          (c.statement.anchors?.length || f.comment?.includes(c.statement.definitionQuote)),
      ),
      status:
        p.data.rows === 0
          ? 'empty asset'
          : p.data.exact?.some((x) => x.field === f.path && x.missing)
            ? 'unverified empty sample'
            : f.nonNull
              ? 'observed'
              : 'sample empty',
    })),
  }))

  return { profiles, verified, conditional, fieldStatus }
}
