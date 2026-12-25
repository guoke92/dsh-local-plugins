/** Public, versioned boundary for the knowledge engine. No database or host dependencies. */
export const KNOWLEDGE_VERSION = 1
export const knowledgeRoles = ['entity', 'event', 'state', 'metric', 'rule', 'dimension', 'process', 'mapping']
export const knowledgePredicates = [
  'describes',
  'defines',
  'identifies',
  'references',
  'sameAs',
  'belongsTo',
  'transitionsTo',
  'derivedFrom',
  'reconciles',
  'conflictsWith',
]
export const knowledgeTools = ['knowledge_explore', 'knowledge_submit']
export const check = (ok, reason) => {
  if (!ok) throw Error(reason)
}

export function overlap(a, b, i) {
  check(
    [a, b, i].every((n) => Number.isSafeInteger(n) && n >= 0) && i <= Math.min(a, b),
    'invalid distinct intersection',
  )
  const ratio = (n, d) => (d ? n / d : null)
  return { a, b, i, forward: ratio(i, a), reverse: ratio(i, b), jaccard: ratio(i, a + b - i) }
}

export function validateClaim(c) {
  const label = (s) => typeof s === 'string' && s.trim() && s.length <= 180
  check(c && label(c.subject) && label(c.topic) && knowledgeRoles.includes(c.type), 'need topic, subject and type')
  check(knowledgePredicates.includes(c.predicate), 'invalid predicate')
  check(['observed', 'declared', 'derived', 'inferred'].includes(c.nature), 'invalid nature')
  check(
    typeof c.text === 'string' && c.text.trim() && c.text.length <= 1500 && label(c.scope),
    'need statement and scope',
  )
  check(Array.isArray(c.refs) && c.refs.length && c.refs.every(label), 'each claim needs its own evidence')
  if (c.aliases !== undefined) check(Array.isArray(c.aliases) && c.aliases.every(label), 'invalid aliases')
  if (c.important !== undefined)
    check(
      Array.isArray(c.important) && c.important.every((f) => label(f?.ref) && label(f.path) && label(f.reason)),
      'invalid field justification',
    )
  for (const k of ['unit', 'time', 'grain', 'formula', 'namespace', 'exceptions', 'field', 'object'])
    if (c[k] != null) check(label(c[k]), 'invalid ' + k)
  if (c.nature === 'inferred')
    check(label(c.alternative) && label(c.falsifier), 'inference must address alternatives')
  if (['references', 'sameAs', 'belongsTo', 'reconciles', 'transitionsTo', 'conflictsWith'].includes(c.predicate))
    check(label(c.object), 'need relation endpoint')
  return c
}
