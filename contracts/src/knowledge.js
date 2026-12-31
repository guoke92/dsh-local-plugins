/** Public, versioned boundary for the knowledge engine. No database or host dependencies. */
export const KNOWLEDGE_VERSION = 6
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
  for (const [field, max] of [
    ['text', 1500],
    ['scope', 180],
  ]) {
    const value = c[field]
    check(typeof value === 'string' && value.trim(), field + ' 必须为非空文本')
    check(value.length <= max, field + ' 长度 ' + value.length + '，上限 ' + max + '，请精简并保留范围和例外')
  }
  check(Array.isArray(c.refs) && c.refs.length && c.refs.every(label), 'each claim needs its own evidence')
  if (c.process != null) {
    const p = c.process
    check(
      c.type === 'process' &&
        Array.isArray(p.steps) &&
        p.steps.length > 0 &&
        p.steps.length <= 24 &&
        Object.keys(p).every((k) => ['steps', 'input', 'output', 'condition', 'exceptions'].includes(k)) &&
        [p.input, p.output, p.condition, p.exceptions].every(label) &&
        p.steps.every(
          (x) =>
            x &&
            Object.keys(x).every((k) => ['claim', 'role', 'action', 'link'].includes(k)) &&
            label(x.claim) &&
            label(x.role) &&
            label(x.action) &&
            ['contains', 'sequence', 'causes', 'unknown'].includes(x.link) &&
            c.dependsOn?.includes(x.claim),
        ),
      '过程必须声明输入输出、前置条件、例外及每个步骤对应的已审主张',
    )
  }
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
      Array.isArray(c.important) &&
        c.important.every((f) => label(f?.ref) && label(f.path) && label(f.reason)),
      'invalid field justification',
    )
  for (const k of [
    'unit',
    'time',
    'grain',
    'formula',
    'namespace',
    'exceptions',
    'field',
    'object',
    'relationLabel',
  ])
    if (c[k] != null) check(label(c[k]), 'invalid ' + k)
  if (c.concept != null) {
    const m = c.concept
    if (m.keys != null)
      check(
        Array.isArray(m.keys) &&
          m.keys.length > 0 &&
          m.keys.length <= 16 &&
          new Set(m.keys).size === m.keys.length &&
          m.keys.every(label),
        'invalid identity keys',
      )
    check(label(m.name) && knowledgeRoles.includes(m.role) && label(m.grain), 'invalid concept')
    for (const key of [
      'identity',
      'objectKey',
      'entityId',
      'namespace',
      'previous',
      'lifecycle',
      'attribute',
      'condition',
      'area',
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
