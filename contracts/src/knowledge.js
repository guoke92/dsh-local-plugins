/** Public, versioned boundary for the knowledge engine. No database or host dependencies. */
export const KNOWLEDGE_VERSION = 3
export const knowledgeRoles = [
  'entity',
  'event',
  'state',
  'metric',
  'rule',
  'dimension',
  'enum',
  'process',
  'mapping',
]
export const knowledgePredicates = [
  'describes',
  'defines',
  'identifies',
  'references',
  'sameAs',
  'sameConcept',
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
  check(
    c && label(c.subject) && label(c.topic) && knowledgeRoles.includes(c.type),
    'need topic, subject and type',
  )
  check(knowledgePredicates.includes(c.predicate), 'invalid predicate')
  check(['observed', 'declared', 'derived', 'inferred'].includes(c.nature), 'invalid nature')
  check(
    typeof c.text === 'string' && c.text.trim() && c.text.length <= 1500 && label(c.scope),
    'need statement and scope',
  )
  check(Array.isArray(c.refs) && c.refs.length && c.refs.every(label), 'each claim needs its own evidence')
  if (c.fact)
    check(
      label(c.fact.ref) &&
        c.refs.includes(c.fact.ref) &&
        label(c.fact.stat) &&
        (c.fact.field == null || label(c.fact.field)) &&
        Object.keys(c.fact).every((k) => ['stat', 'ref', 'field'].includes(k)),
      'invalid fact reference',
    )
  if (c.targetEntityId != null) check(label(c.targetEntityId) && label(c.right), 'invalid target entity')
  if (c.section !== undefined)
    check(
      ['overview', 'rule', 'relation', 'exception', 'metric', 'technical'].includes(c.section),
      'invalid wiki section',
    )
  if (c.subjectRef !== undefined)
    check(label(c.subjectRef) && c.refs.includes(c.subjectRef), 'subject anchor must be cited')
  if (c.aliases !== undefined) check(Array.isArray(c.aliases) && c.aliases.every(label), 'invalid aliases')
  if (c.important !== undefined)
    check(
      Array.isArray(c.important) && c.important.every((f) => label(f?.ref) && label(f.path) && label(f.reason)),
      'invalid field justification',
    )
  for (const k of ['unit', 'time', 'grain', 'formula', 'namespace', 'exceptions', 'field', 'object'])
    if (c[k] != null) check(label(c[k]), 'invalid ' + k)
  if (c.concept != null) {
    const m = c.concept
    check(label(m.name) && knowledgeRoles.includes(m.role) && label(m.grain), 'invalid concept')
    for (const key of [
      'identity',
      'objectKey',
      'namespace',
      'previous',
      'lifecycle',
      'attribute',
      'condition',
      'unit',
    ])
      if (m[key] != null) check(label(m[key]), 'invalid concept ' + key)
    check(
      Array.isArray(m.mappings) &&
        m.mappings.length > 0 &&
        m.mappings.every(
          (x) =>
            x &&
            c.refs.includes(x.ref) &&
            Array.isArray(x.paths) &&
            x.paths.every(label) &&
            (x.condition == null || label(x.condition)),
        ),
      'invalid physical mapping',
    )
  }
  if (c.nature === 'inferred')
    check(label(c.alternative) && label(c.falsifier), 'inference must address alternatives')
  if (
    [
      'references',
      'sameAs',
      'sameConcept',
      'belongsTo',
      'reconciles',
      'transitionsTo',
      'conflictsWith',
    ].includes(c.predicate)
  )
    check(label(c.object), 'need relation endpoint')
  return c
}
