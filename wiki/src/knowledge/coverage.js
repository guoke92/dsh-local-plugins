import { exactColumn, exactOk } from './precision.js'
import { endpointFields } from './evidence.js'

export function coverage(latest, members, priority = []) {
  const nominated = new Set(priority.map((x) => x.ref + '#' + x.path))
  const profiles = latest.filter((e) => e.data.kind === 'profile')
  const receipts = new Map()
  const track = (ref, path, id, full) => {
    const key = ref + '#' + path
    if (!receipts.has(key)) receipts.set(key, [])
    receipts.get(key).push({ id, full })
  }
  const verified = new Set(),
    conditional = new Set()
  for (const e of profiles)
    for (const f of e.data.exact ?? [])
      if (exactOk(f)) {
        verified.add(e.id + '#' + f.field)
        track(e.id, f.field, e.id, true)
      }
  for (const e of latest)
    if (e.plan && !e.status && !e.data.truncated)
      for (const end of [e.plan.left, e.plan.right].filter(Boolean)) {
        const full =
          ['presence', 'domain'].includes(e.plan.op) ||
          (!end.latest && !end.window && !Object.keys(end.filter ?? {}).length && end.keys.length === 1)
        for (const field of endpointFields(end)) {
          const target = full && field === end.keys[0] ? verified : conditional
          track(end.ref, field, e.id, target === verified)
          target.add(end.ref + '#' + field)
        }
      }
  // Array child measurements have their own grain. Do not inflate the
  // number of verified fields by counting undeclared child paths.
  const paths = new Set(profiles.flatMap((p) => p.data.fields.map((f) => p.id + '#' + f.path)))
  for (const set of [verified, conditional]) for (const k of set) if (!paths.has(k)) set.delete(k)
  const fieldStatus = profiles.map((p) => ({
    ref: p.id,
    asset: p.asset,
    fields: p.data.fields.map((f) => ({
      path: f.path,

      priority:
        nominated.has(p.id + '#' + f.path) ||
        members.some((c) => c.statement.important?.some((i) => i.ref === p.id && i.path === f.path)),

      observed: (exactColumn(p, f.path)?.nonNull ?? f.nonNull) > 0,
      declared: !!f.comment,
      inferred: members.some(
        (c) =>
          c.statement.nature === 'inferred' &&
          c.objectModel.mappings.some((m) => m.ref === p.id && m.paths.includes(f.path)),
      ),
      measured: members.some((c) => c.statement.important?.some((i) => i.ref === p.id && i.path === f.path)),
      receipts: receipts.get(p.id + '#' + f.path) ?? [],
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
          : p.data.exact?.some((x) => x.field === f.path && !exactOk(x))
            ? 'unverified empty sample'
            : exactColumn(p, f.path)
              ? exactColumn(p, f.path).nonNull
                ? 'observed'
                : 'no non-null values'
              : f.nonNull
                ? 'observed'
                : 'sample empty',
    })),
  }))

  return { profiles, verified, conditional, fieldStatus }
}
