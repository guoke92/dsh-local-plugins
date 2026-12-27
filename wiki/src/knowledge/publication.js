import { ranking, searchText } from './search.js'
import { assertion } from './assertions.js'
import { describeObject } from './ontology.js'
import { check, validateClaim } from '@local/contracts'
import { digest, record, uid } from './database.js'
import { redact, endpointFields } from './evidence.js'

export const GLOBAL = 'global'
export const uniq = (items) => [...new Set(items)]
export const index = (items) => new Map(items.filter(Boolean).map((item) => [item.id, item]))
export const tokens = (text) =>
  uniq(
    String(text)
      .toLowerCase()
      .normalize('NFKC')
      .match(/[a-z0-9]+|[\u4e00-\u9fff]/g) ?? [],
  )

/** Keep the search universe independent of the set chosen for expensive verification. */
export function discover(proofs, changed, cursor) {
  const all = [],
    postings = new Map()
  for (const e of proofs) {
    const d = e.data
    const terms = tokens(
      [
        e.asset,
        d.comment,
        JSON.stringify(d.foreignKeys ?? []),
        d.primaryKey?.join(' '),
        d.fields?.map((f) => [f.path, f.comment, f.declared, f.shapes].join(' ')).join(' '),
        d.fragments?.map((f) => f.text.slice(0, 100)).join(' '),
      ].join(' '),
    ).slice(0, 300)
    const item = { id: e.id, owner: e.owner, asset: e.asset, kind: d.kind, changed: changed.has(e.id) }
    all.push(item)
    for (const term of terms) {
      if (!postings.has(term)) postings.set(term, [])
      postings.get(term).push(item)
    }
  }
  const ranks = new Map()
  for (const hits of postings.values()) {
    if (hits.length > 60) continue
    for (const a of hits) {
      if (!ranks.has(a.id)) ranks.set(a.id, new Map())
      const rank = ranks.get(a.id)
      for (const b of hits) if (a !== b) rank.set(b.id, (rank.get(b.id) ?? 0) + 1 / hits.length)
    }
  }
  const start = cursor % Math.max(1, all.length)
  return [...all.slice(start), ...all.slice(0, start)].map((a) => {
    const rank = [...(ranks.get(a.id) ?? [])].sort((x, y) => y[1] - x[1])
    return { ...a, near: rank.slice(0, 8).map((x) => x[0]), truncated: rank.length > 8 }
  })
}

function anchor(c, e) {
  const { data } = e
  if (data.kind !== 'file') return
  const a = c.anchors?.find((v) => v.ref === e.id)
  check(
    a &&
      Number.isInteger(a.line) &&
      a.line >= 1 &&
      a.line <= data.lines &&
      typeof a.quote === 'string' &&
      a.quote.trim(),
    'missing source anchor',
  )
  const block = data.fragments.find((f) => a.line >= f.start && a.line <= f.end)
  check(
    block?.text.split('\n')[a.line - block.start]?.includes(a.quote),
    'quote does not match source revision',
  )
}
function definition(c, p) {
  if (!p) return false
  if (p.data.kind === 'file') return true
  const quote = c.definitionQuote
  if (typeof quote !== 'string' || !quote.trim()) return false
  if (p.data.kind === 'profile')
    return [p.data.comment, ...p.data.fields.map((f) => f.comment)].some((t) => t?.includes(quote))
  return p.data.kind === 'domain' && !p.data.truncated && p.data.values.some((v) => v.value[1] === quote)
}
function checkEdge(c, proofs) {
  const e = proofs.find((e) => e.data.kind === 'measure' && e.id === c.measure)
  check(e && e.data.i > 0 && e.data.i <= Math.min(e.data.a, e.data.b), 'missing or invalid edge measurement')
  check(
    c.left === e.plan.left.ref &&
      c.right === e.plan.right.ref &&
      c.refs.includes(c.left) &&
      c.refs.includes(c.right),
    'wrong edge endpoints',
  )
  check(c.grain && c.namespace && c.time && c.exceptions, 'missing grain, namespace, time or exceptions')
  check(
    definition(
      c,
      proofs.find((v) => v.id === c.definition),
    ),
    'missing definition',
  )
  check(
    e.plan.left.ref !== e.plan.right.ref || digest(e.plan.left.keys) !== digest(e.plan.right.keys),
    'self comparison',
  )
  if (c.predicate === 'belongsTo') check(e.data.right.max === 1, 'ambiguous owner')
  if (c.predicate === 'sameAs') check(e.data.left.max === 1 && e.data.right.max === 1, 'non-unique identity')
  if (c.predicate === 'reconciles')
    check(
      e.data.mismatches === 0 && e.data.leftMatched === e.data.rightMatched && c.unit,
      'amounts not reconciled',
    )
}

// A filtered count witnesses one typed value only, never the full set of codes.
function observedCode(c, proofs) {
  const sources = proofs.filter(
    (p) => p.data.kind === 'profile' && p.data.fields.some((f) => f.path === c.field),
  )
  const subject = c.fieldRef ?? (sources.length === 1 ? sources[0].id : null)
  if (!sources.some((p) => p.id === subject)) return false
  return proofs.some((p) => {
    if (p.plan?.left?.ref !== subject || !p.deps?.includes(subject)) return false
    if (p.data.kind === 'domain' && !p.data.truncated)
      return p.data.field === c.field && p.data.values.some((v) => v.n > 0 && v.value[1] === c.value)
    const filter = p.plan.left.filter
    return (
      p.plan.op === 'summarize' &&
      p.data.kind === 'summary' &&
      Number.isSafeInteger(p.data.selected) &&
      p.data.selected > 0 &&
      filter &&
      Object.hasOwn(filter, c.field) &&
      filter[c.field] === c.value
    )
  })
}

function acceptedClaim(owner, c, review, evidence, previous, queryGrants) {
  validateClaim(c)
  check(
    review?.verdict === 'accept' && review.reason?.trim() && review.countercheck?.trim(),
    'independent review missing',
  )
  check(review.fingerprint === digest(c), 'stale review')
  const refs = uniq(c.refs)
  const proofs = refs.map((id) => evidence.get(id))
  check(proofs.every(Boolean), 'reference outside frozen input')
  const deps = uniq([...refs, ...proofs.flatMap((p) => p.deps ?? [])])
  check(
    deps.every((id) => evidence.has(id)),
    'measurement dependency missing',
  )
  for (const e of proofs) {
    check(
      !['failed', 'refused', 'incomplete'].includes(e.status) && e.data.kind !== 'failure',
      'failure is not affirmative evidence',
    )
    anchor(c, e)
  }
  check(!(c.fact && c.calculation), 'one calculation per assertion')
  const atom = assertion(c, proofs)
  if (atom.text) c = { ...c, text: atom.text }
  if (/无(任何)?索引|没有(任何)?索引|no indexes/i.test(c.text))
    check(
      !proofs.some((e) => e.data.primaryKey?.length || e.data.indexes?.length),
      '主键或索引存在，不能断言无索引',
    )
  if (c.nature !== 'inferred') {
    // Verify explicit population counts against the cited asset. Counts outside this
    // narrow grammar still go through the independent semantic review.
    const single = proofs.filter((p) => p.data.kind === 'profile' && (!c.subjectRef || p.id === c.subjectRef))
    if (single.length === 1 && Number.isSafeInteger(single[0].data.rows))
      for (const match of c.text.matchAll(/全表(?:共|有|为|读取)?\s*([0-9,]+)\s*行/g))
        check(Number(match[1].replaceAll(',', '')) === single[0].data.rows, '全表行数与来源不一致')
  }
  if (c.predicate === 'sameConcept') {
    check(
      owner === GLOBAL &&
        c.left !== c.right &&
        c.grain &&
        c.exceptions &&
        c.time &&
        [c.left, c.right].every((id) => proofs.some((p) => p.id === id && p.data.kind === 'profile')) &&
        proofs.some((p) => p.id === c.definition && definition(c, p)),
      'concept alignment requires definitions and both endpoints',
    )
  }
  if (c.predicate === 'sameAs' && c.nature !== 'inferred')
    check(
      c.concept?.identity && c.concept?.lifecycle && c.concept?.namespace === c.namespace,
      'identity domain and lifecycle required',
    )
  if (c.aligns != null) {
    check(
      c.predicate === 'sameConcept' &&
        c.concept &&
        c.concept.grain === c.grain &&
        c.nature !== 'inferred' &&
        Array.isArray(c.aligns) &&
        c.aligns.length >= 2,
      'invalid alignment',
    )
    const members = c.aligns.map((id) => previous.get(id))
    check(
      members.every(
        (x) =>
          x &&
          x.owner !== GLOBAL &&
          x.statement.nature !== 'inferred' &&
          x.statement.concept?.role === c.concept.role &&
          x.objectModel.domain.grain === c.concept.grain &&
          [c.left, c.right].includes(x.objectModel.anchor),
      ) && new Set(members.map((x) => x.owner)).size === 2,
      'incompatible concept revisions',
    )
  }
  if (c.dependsOn != null)
    check(
      Array.isArray(c.dependsOn) &&
        c.dependsOn.every((id) => {
          const x = previous.get(id)
          return x && x.statement.nature !== 'inferred' && x.deps.every((d) => deps.includes(d))
        }),
      'unsupported semantic dependency',
    )
  check(owner === GLOBAL || proofs.every((p) => p.owner === owner), 'cross-source write to local')
  check(
    [c.text, c.subject, c.scope, c.topic, c.object, c.alternative, c.falsifier]
      .filter(Boolean)
      .every((s) => typeof s === 'string' && redact(s) === s),
    'sensitive or invalid statement',
  )
  if (
    c.nature !== 'inferred' &&
    (c.predicate === 'transitionsTo' || c.type === 'rule' || c.predicate === 'defines')
  ) {
    check(
      proofs.some((p) => definition(c, p) && (!c.definition || c.definition === p.id)),
      'missing rule definition',
    )
    if (c.predicate === 'transitionsTo') check(c.time, 'missing transition evidence')
  }
  if (c.predicate === 'identifies' && c.nature !== 'inferred') {
    check(
      c.field &&
        proofs.some(
          (p) =>
            p.data.kind === 'presence' &&
            (!c.subjectRef || p.plan?.left.ref === c.subjectRef) &&
            p.data.field === c.field &&
            p.data.rows > 0 &&
            p.data.distinct === p.data.rows,
        ),
      'identifier not verified',
    )
  }
  for (const f of c.important ?? []) {
    check(
      f.reason?.trim() &&
        refs.includes(f.ref) &&
        proofs.some(
          (p) =>
            (p.data.kind === 'profile' &&
              p.id === f.ref &&
              p.data.exact?.some((x) => x.field === f.path && !x.missing)) ||
            (p.plan?.left.ref === f.ref &&
              ['presence', 'domain', 'array'].includes(p.data.kind) &&
              p.data.field === f.path &&
              !p.data.truncated) ||
            (['measure', 'summary', 'equation', 'balance'].includes(p.data.kind) &&
              [p.plan?.left, p.plan?.right].some(
                (end) => end?.ref === f.ref && endpointFields(end).includes(f.path),
              )),
        ),
      'missing targeted verification',
    )
  }
  if (c.nature === 'declared')
    check(
      proofs.some((p) => ['file', 'profile'].includes(p.data.kind)),
      'missing declaration',
    )
  if (['references', 'sameAs', 'belongsTo', 'reconciles'].includes(c.predicate) && c.nature !== 'inferred')
    checkEdge(c, proofs)
  if (c.type === 'metric' && c.nature !== 'inferred')
    check(c.unit && c.grain && c.formula && c.time, 'missing metric definition')
  if (c.nature === 'derived' && !c.fact)
    check(
      proofs.some((e) => ['measure', 'summary', 'presence', 'domain'].includes(e.data.kind)),
      'missing calculation',
    )
  if (c.nature === 'derived' && c.type === 'metric' && !c.fact) {
    const m = proofs.find((e) => e.id === c.calculation?.ref)
    check(m && ['measure', 'summary', 'presence', 'domain'].includes(m.data.kind), 'missing metric receipt')
    const stat = c.calculation.stat
    check(
      [
        'rows',
        'nonNull',
        'distinct',
        'read',
        'selected',
        'duplicates',
        'missing',
        'total',
        'a',
        'b',
        'i',
        'forward',
        'reverse',
        'jaccard',
        'leftMatched',
        'rightMatched',
        'mismatches',
        'joinRows',
      ].includes(stat) &&
        m.data[stat] != null &&
        m.data[stat] === c.calculation.value,
      'metric differs from receipt',
    )
    if (['total', 'leftMatched', 'rightMatched'].includes(stat))
      check(
        definition(
          c,
          proofs.find((p) => p.id === c.definition),
        ),
        'missing amount definition',
      )
  }
  if (c.value !== undefined && c.nature === 'observed') check(observedCode(c, proofs), 'unobserved code')
  let queryAllowed = false,
    queryDenied
  if (c.query) {
    const p = proofs.find((v) => v.id === c.query.ref)
    const names = c.query.fields
    if (
      owner === GLOBAL ||
      c.nature === 'inferred' ||
      p?.sourceType !== 'mysql' ||
      p.data.kind !== 'profile' ||
      p.owner !== owner ||
      !queryGrants.has(owner)
    )
      queryDenied = '来源未授权实时问数'
    else if (review.query !== true) queryDenied = '问数用途未获复核批准'
    else if (
      !Array.isArray(names) ||
      !names.length ||
      !names.every(
        (n) =>
          p.data.fields.some((f) => f.path === n) &&
          /^\w+$/.test(n) &&
          !/password|secret|token|credential|email|phone|mobile/i.test(n),
      )
    )
      queryDenied = '查询字段不符合限制'
    else queryAllowed = true
  }
  const prior = previous.get(c.replaces)
  if (c.replaces) check(prior?.owner === owner, 'invalid replacement')
  const subjectProof = proofs.find((p) => p.id === c.subjectRef)
  if (c.subjectRef)
    check(
      ['profile', 'file'].includes(subjectProof?.data.kind) && (!c.left || c.left === c.subjectRef),
      'invalid subject anchor',
    )
  const anchorProof =
    subjectProof ??
    proofs.find((p) => p.id === c.left) ??
    proofs.find((p) => ['profile', 'file'].includes(p.data.kind)) ??
    proofs[0]
  const target = proofs.find((p) => p.id === c.right)
  const claim = record('claim', owner, {
    ...describeObject(owner, c, proofs, anchorProof, target, prior),
    assertion: atom,
    revisionBound:
      atom.definitionOnly &&
      c.nature === 'declared' &&
      !c.query &&
      !c.dependsOn?.length &&
      !c.object &&
      !c.important?.length &&
      proofs.every((p) => ['file', 'profile'].includes(p.data.kind) && definition(c, p)),
    statement: c,
    review,
    deps,
    grants: uniq(proofs.flatMap((p) => p.grants)),
    expires: Math.min(...deps.map((id) => evidence.get(id).expires)),
    queryDenied,
    uses: c.nature === 'inferred' ? ['explain'] : ['describe', ...(queryAllowed ? ['query'] : [])],
    search: searchText(
      c,
      proofs.map((x) => x.asset),
    ),
    terms: tokens(
      [
        c.topic,
        c.subject,
        c.text,
        c.object,
        c.concept?.name,
        c.concept?.attribute,
        ...proofs.map((x) => x.asset),
        ...(c.concept?.mappings ?? []).flatMap((x) => x.paths),
        ...(Array.isArray(c.aliases) ? c.aliases : []),
      ].join(' '),
    ),
  })
  return claim
}

export function adjudicate(owner, candidates, verdicts, proofs, previous, queryGrants = new Set()) {
  const approved = [],
    gaps = [],
    evidence = index(proofs),
    prior = index(previous)
  for (const [n, c] of candidates.entries()) {
    const v = verdicts.find((x) => x.index === n)
    try {
      const claim = acceptedClaim(owner, c, v, evidence, prior, queryGrants)
      check(
        !approved.some((a) => a.statement.replaces && a.statement.replaces === c.replaces),
        'duplicate replacement',
      )
      approved.push(claim)
    } catch (e) {
      gaps.push({
        id: uid(),
        candidate: n,
        reason: v?.verdict !== 'accept' ? (v?.reason ?? 'missing review') : e.message,
        refs: c?.refs ?? [],
      })
    }
  }
  return { approved, gaps }
}

const sections = ['overview', 'rule', 'relation', 'metric', 'exception', 'technical']
function section(s) {
  if (s.section) return s.section
  if (s.object) return 'relation'
  if (s.type === 'metric') return 'metric'
  if (s.type === 'rule' || s.predicate === 'defines') return 'rule'
  if (s.nature === 'observed' && /^\w+\.\w+/.test(s.subject)) return 'technical'
  return 'overview'
}

/** Pages are projections. Search, provenance and relation rendering take the same filtered members. */
export function pages(claims, query = '', includeInference = false) {
  const found = new Map()
  const scores = query ? ranking(claims, query) : null
  const ordered = scores
    ? claims.filter((c) => scores.has(c.id)).sort((a, b) => scores.get(b.id) - scores.get(a.id))
    : claims
  for (const c of ordered) {
    const s = c.statement
    const inference = s.nature === 'inferred'
    if (inference && !includeInference) continue
    const key = c.pageKey ?? s.topic
    const page = found.get(key) ?? {
      id: key,
      revision: c.pageRevision,
      paragraphs: query ? [] : c.paragraphs,
      fallback: query ? undefined : c.fallback,
      lead: query ? undefined : c.lead,
      title: c.pageTitle ?? s.topic,
      facts: [],
      past: [],
      inferences: [],
      edges: [],
    }
    const item = {
      id: c.id,
      entity: c.entity,
      model: c.objectModel,
      assertion: c.assertion,
      search: c.search,
      revision: c.revisions?.concept,
      observedAt: c.observedAt,
      expired: c.expired,
      pastVersion: c.pastVersion,
      section: section(s),
      owner: c.owner,
      refs: c.deps,
      expires: c.expires,
      ...Object.fromEntries(
        [
          'subject',
          'type',
          'text',
          'nature',
          'scope',
          'time',
          'grain',
          'unit',
          'formula',
          'alternative',
          'falsifier',
          'query',
          'calculation',
        ]
          .filter((k) => s[k] != null && (k !== 'query' || c.uses.includes('query')))
          .map((k) => [k, s[k]]),
      ),
    }
    if (c.expired) page.past.push(item)
    else if (inference) page.inferences.push(item)
    else {
      page.facts.push(item)
      if (s.object)
        page.edges.push({
          from: s.subject,
          to:
            c.targetName ??
            (s.object === s.right || /^[0-9a-f-]{36}$/i.test(s.object) ? '目标待核实' : s.object),
          sourceId: c.entity,
          targetId: c.target,
          predicate: s.predicate,
          claim: c.id,
          scope: s.scope,
        })
    }
    found.set(key, page)
  }
  const result = [...found.values()]
  if (query) {
    // Only expand a resolved edge, and only to a readable, current fact.
    const targets = new Map()
    for (const c of claims)
      if (!c.expired && c.statement.nature !== 'inferred' && !targets.has(c.entity)) targets.set(c.entity, c)
    for (const p of result) {
      p.related = uniq(p.edges.map((e) => e.targetId).filter(Boolean))
        .slice(0, 4)
        .flatMap((entity) => {
          const c = targets.get(entity)
          return c
            ? [
                {
                  id: c.id,
                  page: c.pageKey,
                  title: c.pageTitle ?? c.statement.topic,
                  text: c.statement.text.slice(0, 180),
                  refs: c.deps,
                },
              ]
            : []
        })
    }
  }
  if (!query)
    for (const p of result) p.facts.sort((a, b) => sections.indexOf(a.section) - sections.indexOf(b.section))
  return result
}
