import { definesObject } from './ontology-graph.js'
import { exactOk } from './precision.js'
import { assertion } from './assertions.js'
import { check, validateClaim } from '@local/contracts'
import { digest } from './database.js'

// Keep the submitted draft intact in submission.output. Only the normalized
// draft (including every added proof) is fingerprinted for independent review.
export function normalizeDraft(raw, evidence, sources = [], registry = [], at = Date.now()) {
  const c = structuredClone(raw)
  validateClaim(c)
  check(!c.targetEntityId || c.targetEntityId !== c.right, 'targetEntityId 不能填写画像 ID')
  // Only attach an exact, unique declaration. No paraphrase or numeric guess.
  if (!c.definitionQuote && c.nature === 'declared' && !c.anchors?.length) {
    const matches = c.refs
      .map((id) => evidence.get(id))
      .filter(
        (p) =>
          p?.data.kind === 'profile' &&
          (!c.subjectRef || c.subjectRef === p.id) &&
          (!c.definition || c.definition === p.id),
      )
      .flatMap((p) =>
        [
          ...(c.field ? [] : [p.data.comment]),
          ...p.data.fields.filter((f) => !c.field || f.path === c.field).map((f) => f.comment),
        ]
          .filter((comment) => comment && comment.trim() === c.text.trim())
          .map((comment) => [p.id, comment]),
      )
    if (matches.length === 1) [c.definition, c.definitionQuote] = matches[0]
  }
  const definition = c.definition
  if (
    definition &&
    typeof definition === 'object' &&
    !c.definitionQuote &&
    Object.keys(definition).every((k) => ['ref', 'definitionQuote'].includes(k)) &&
    c.refs.includes(definition.ref)
  ) {
    const p = evidence.get(definition.ref)
    const quote = definition.definitionQuote
    const fields = c.field ? [c.field] : c.concept?.mappings?.find((m) => m.ref === definition.ref)?.paths
    if (
      p?.data.kind === 'profile' &&
      typeof quote === 'string' &&
      quote.trim() &&
      (p.data.fields.some(
        (f) => (!fields?.length || fields.includes(f.path)) && f.comment?.includes(quote),
      ) ||
        (!fields?.length && p.data.comment?.includes(quote)))
    ) {
      c.definition = definition.ref
      c.definitionQuote = quote
    }
  }
  for (const f of c.important ?? []) {
    const p = evidence.get(f.ref)
    if (
      !c.refs.includes(f.ref) ||
      p?.data.kind !== 'profile' ||
      (p.expires != null && p.expires <= at) ||
      !p.data.fields.some((x) => x.path === f.path) ||
      p.data.exact?.some((x) => x.field === f.path && exactOk(x))
    )
      continue
    const hits = [...evidence.values()].filter((e) => {
      const left = e.plan?.left
      return (
        e.owner === p.owner &&
        e.asset === p.asset &&
        e.data.kind === 'presence' &&
        !e.data.truncated &&
        !e.status &&
        e.data.field === f.path &&
        e.data.rows === p.data.rows &&
        e.plan?.op === 'presence' &&
        !e.plan.right &&
        left?.ref === p.id &&
        left.keys?.length === 1 &&
        left.keys[0] === f.path &&
        Object.keys(left).every((k) => k === 'ref' || k === 'keys') &&
        e.deps?.includes(p.id) &&
        e.grants?.length > 0 &&
        e.grants.length === p.grants?.length &&
        e.grants.every((g) => p.grants.includes(g)) &&
        e.expires > at
      )
    })
    if (hits.length === 1 && !c.refs.includes(hits[0].id)) c.refs.push(hits[0].id)
  }
  const p = evidence.get(c.subjectRef)
  // Resolve only a handle explicitly chosen by the author. A name or a
  // similar mapping never grants authority to reuse an identity.
  if (
    sources.length === 1 &&
    ['mysql', 'mongodb'].includes(sources[0].type) &&
    c.concept?.entityId &&
    !c.sourceClaim
  ) {
    const possible = registry.filter((x) => x.entity === c.concept.entityId && x.ref === p?.id)
    const cited = possible.filter((x) => c.dependsOn?.includes(x.claim))
    const choices = cited.length ? cited : possible
    check(possible.length, '本次锚点没有该已审对象，请核对 registry 或先提交有独立依据的对象定义')
    check(choices.length === 1, '请在 registry 明确选择一个 sourceClaim 并列入 dependsOn')
    c.sourceClaim = choices[0].claim
    c.dependsOn = [...new Set([...(c.dependsOn ?? []), c.sourceClaim])]
  }
  if (c.concept?.entityId) {
    const hit = registry.find(
      (x) => x.entity === c.concept.entityId && x.claim === c.sourceClaim && x.ref === p?.id,
    )
    check(hit && c.dependsOn?.includes(hit.claim), '对象延续须显式引用已审来源修订')
  }
  if (c.targetEntityId || c.targetClaim) {
    check(
      registry.some((x) => x.entity === c.targetEntityId && x.ref === c.right && x.claim === c.targetClaim) &&
        c.dependsOn?.includes(c.targetClaim),
      '目标对象或映射修订无效',
    )
  }
  if (sources.length === 1 && ['mysql', 'mongodb'].includes(sources[0].type)) {
    for (const key of c.dependsOn ?? []) {
      const prior = registry.find((x) => x.claim === key)
      if (!prior) continue
      for (const id of prior.evidenceRefs ?? []) {
        const e = evidence.get(id)
        if (e && e.owner === p?.owner && !e.status && e.expires > at && !c.refs.includes(id)) c.refs.push(id)
      }
    }
  }
  return c
}

export function prepareCandidate(raw, evidence, sources, registry, at) {
  const c = normalizeDraft(raw, evidence, sources, registry, at)
  check(
    c.refs.every((id) => evidence.has(id)),
    '引用不在本次证据范围',
  )
  delete c.measurement
  delete c.interpreted
  if (c.fact)
    c.measurement = assertion(
      c,
      c.refs.map((id) => evidence.get(id)),
    )
  return c
}

export function objectRegistry(claims) {
  const registry = new Map()
  const registered = new Set(claims.filter(definesObject).map((c) => c.entity))
  for (const c of claims) {
    if (!registered.has(c.entity)) continue
    const m = c.objectModel
    if (!m || c.statement.nature === 'inferred' || c.statement.predicate === 'sameConcept') continue
    registry.set(c.id, {
      claim: c.id,
      evidenceRefs: c.deps,
      proposalId: c.statement.proposalId,
      revision: c.revisions?.concept,
      mappingRevisions: c.revisions?.mappings,
      entity: c.entity,
      condition: m.condition,
      objectKey: m.objectKey,
      mappings: m.mappings,
      name: m.name,
      role: m.role,
      ref: m.anchor,
      ...m.domain,
    })
  }
  return [...registry.values()]
}

// Collapse only the same measured scalar. Never merge roles with distinct
// object keys, conditioned mappings, business definitions, or query authority.
export function scalarKey(c) {
  if (
    c.concept?.identity &&
    c.fact &&
    c.predicate === 'describes' &&
    c.subjectRef &&
    !c.replaces &&
    !c.query &&
    !c.calculation &&
    !c.definition &&
    !c.object &&
    !c.dependsOn?.length &&
    !c.aligns?.length &&
    !c.concept?.objectKey &&
    !c.concept?.condition &&
    !c.concept?.mappings?.some((m) => m.condition && !/^当前(?:\s*[\w.-]+\s*)?快照$/.test(m.condition)) &&
    c.value === undefined &&
    ['observed', 'derived'].includes(c.nature)
  ) {
    // The same full snapshot can be described with a table prefix or a
    // measurement note. Never strip free-text filters or business periods.
    const fullSnapshot =
      /^(?:[\w.-]+\s+)?当前(?:授权)?快照(?:与表索引)?(?:，[\w.-]+ 的(?:非空|填写|缺失)情况|；仅(?:说明|统计)[\u4e00-\u9fff]+(?:，不解释[\u4e00-\u9fff]+)?)?$/
    const scope = fullSnapshot.test(c.scope) ? '当前快照' : c.scope
    return digest([
      scope,
      c.subjectRef,
      c.subject,
      c.nature,
      c.fact.ref,
      c.fact.stat,
      c.fact.field,
      c.time,
      c.unit,
      c.formula,
      c.grain,
      c.field,
      c.namespace,
      c.concept.entityId,
      c.concept.grain,
      c.concept.mappings,
      c.text,
      c.concept.namespace,
      c.concept.identity,
      c.concept.role,
      [...c.refs].sort(),
    ])
  }
}

export function gapIndex(gaps, evidence) {
  const entries = new Map()
  for (const g of gaps) {
    const explicit = typeof g.goal === 'string' && g.goal.trim() && g.field && evidence.has(g.ref)
    const key = explicit
      ? digest([g.ref, g.right, g.field, g.goal, g.scope, g.receipt, g.task])
      : (g.receipt ?? digest(g.task ? [g.task, g.reason] : g))
    const old = entries.get(key)
    if (old) {
      old.occurrences++
      if (g.reason !== old.reason) old.notes = [...new Set([...(old.notes ?? []), g.reason])]
    } else
      entries.set(key, {
        ...g,
        gapId: key,
        occurrences: 1,
        state: g.receipt ? 'failed' : g.candidate != null ? 'review' : g.claim ? 'relation' : 'pending',
      })
  }
  return [...entries.values()]
}
