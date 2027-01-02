import { definesObject, claimSection } from './ontology-graph.js'
import { topicsFor, validateEvolution, completeChanges } from './understanding.js'
import { relationshipNote, reviewedUses } from './relations.js'
import { validReceipt } from './protocol.js'
import { ranking, searchText } from './search.js'
import { assertion, reviewedInterpretation, renderInterpretation, verifyTargets } from './assertions.js'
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
  if (p.data.kind === 'profile') {
    if (c.field && (c.fieldRef ?? c.subjectRef) === p.id)
      return p.data.fields.some((f) => f.path === c.field && f.comment?.includes(quote))
    return [p.data.comment, ...p.data.fields.map((f) => f.comment)].some((t) => t?.includes(quote))
  }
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
  if (c.predicate === 'reconciles' && ['independent', 'window'].includes(e.data.snapshot))
    check(!/实时|同一时点|同一快照|同步快照/.test(c.text + c.scope + c.time), '独立观测不能证明同一时点对账')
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
  const topicAssignments = topicsFor(c, owner)
  if (topicAssignments.some((t) => t.members.length))
    check(
      c.nature !== 'inferred' &&
        review?.topics === true &&
        topicAssignments.every((t) =>
          t.members.every((id) => owner === GLOBAL || previous.get(id)?.owner === owner),
        ),
      '综合主题需独立复核成员及来源',
    )
  if (c.resolves !== undefined)
    check(
      Array.isArray(c.resolves) && c.resolves.every((id) => typeof id === 'string'),
      'invalid obligation IDs',
    )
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
    if (e.plan?.op) check(validReceipt(e, evidence), '无效工单或数组粒度')
    anchor(c, e)
  }
  check(!(c.fact && c.calculation), 'one calculation per assertion')
  const atom = assertion(c, proofs)
  const observation = c.fact && c.predicate === 'describes'
  const comparison = observation && evidence.get(c.fact.ref)?.data.kind === 'measure'
  // Measured fanout/coverage cannot certify a free-form identity or join instruction.
  const interpreted = comparison
    ? review.interpretation === true && !atom.conditions?.some((x) => x.withheld)
    : !!reviewedInterpretation(c, review, atom, proofs)
  // An empirical rule is a scoped test of a specific expression. It cannot supply a definition.
  const measuredRule =
    owner !== GLOBAL &&
    interpreted &&
    c.type === 'rule' &&
    c.nature === 'observed' &&
    c.fact?.stat === 'violations' &&
    c.grain &&
    c.scope &&
    c.exceptions &&
    !c.definition &&
    !c.query &&
    proofs.some(
      (p) =>
        p.id === c.fact.ref &&
        p.plan?.left.ref === c.subjectRef &&
        p.data.checked > 0 &&
        ['analyze', 'equation', 'balance', 'arrayCheck'].includes(p.data.kind) &&
        (p.data.kind !== 'analyze' || p.data.scope?.terminal === 'verify') &&
        (!p.data.violations || /例外|反例|不符|差异|不一致/.test(c.exceptions)) &&
        (!p.data.unknown || /未知|不可比|无法|缺失/.test(c.exceptions)),
    )
  if (comparison && interpreted) c = { ...c, text: relationshipNote(evidence.get(c.fact.ref), evidence) }
  if (atom.text) {
    c = {
      ...c,
      text: interpreted ? (comparison ? c.text : renderInterpretation(c, atom, proofs)) : atom.text,
    }
    delete c.measurement
    if (observation) {
      // A measured usage constraint is not a declared business rule.
      if (c.type === 'rule' && !measuredRule) {
        c.type = 'dimension'
        if (c.concept?.role === 'rule') c.concept = { ...c.concept, role: 'dimension' }
      }
      c.section = interpreted
        ? ['technical', 'rule'].includes(c.section) || !c.section
          ? 'exception'
          : c.section
        : 'technical'
    }
  }
  if (
    c.predicate === 'reconciles' &&
    proofs.some((p) => p.id === c.measure && ['independent', 'window'].includes(p.data.snapshot))
  )
    c = { ...c, text: c.text + '（两端分别观测，仅适用于本次读取范围。）' }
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
    [
      c.text,
      c.subject,
      c.scope,
      c.topic,
      c.object,
      c.relationLabel,
      c.alternative,
      c.falsifier,
      c.field,
      c.namespace,
      c.exceptions,
      c.time,
      c.grain,
      c.formula,
      c.unit,
      ...(c.aliases ?? []),
    ]
      .filter(Boolean)
      .every((s) => typeof s === 'string' && redact(s) === s),
    'sensitive or invalid statement',
  )
  if (
    c.nature !== 'inferred' &&
    (c.predicate === 'transitionsTo' || (c.type === 'rule' && !measuredRule) || c.predicate === 'defines')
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
  verifyTargets(c, proofs, refs)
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
      proofs.some((e) =>
        ['measure', 'summary', 'presence', 'domain', 'analyze', 'arrayCheck', 'equation', 'balance'].includes(
          e.data.kind,
        ),
      ),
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
  if (c.value !== undefined && c.nature === 'observed') {
    check(observedCode(c, proofs), 'unobserved code')
    check(
      ['string', 'number', 'boolean'].includes(typeof c.value) &&
        redact(c.value) === String(c.value) &&
        !/password|secret|token|credential|phone|mobile|email|密码|身份证|手机|密钥/i.test(c.field),
      '敏感取值',
    )
  }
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
    else if (
      proofs.some((p) => p.data.kind === 'analyze') ||
      c.query.scope !== 'allRows' ||
      review.allRows !== true ||
      c.object ||
      c.time ||
      c.formula ||
      c.requires?.length ||
      c.concept?.condition ||
      c.concept?.mappings?.some((m) => m.condition) ||
      proofs.some((x) => x.plan?.left?.filter || x.plan?.left?.window || x.plan?.left?.latest) ||
      Object.keys(c.query).some((k) => !['ref', 'fields', 'scope'].includes(k))
    )
      queryDenied = '当前只支持明确复核为无限定整表的读请求'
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
  validateEvolution(c, review, previous, owner)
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
  if (c.process) {
    check(
      review.process === true && redact(JSON.stringify(c.process)) === JSON.stringify(c.process),
      '过程需要专项复核',
    )
    check(
      c.process.steps.every((x) => previous.get(x.claim)?.statement.nature !== 'inferred'),
      '过程步骤未经确认',
    )
    if (c.process.steps.some((x) => x.link === 'causes' || x.link === 'sequence')) {
      check(
        c.time &&
          definition(
            c,
            proofs.find((p) => p.id === c.definition),
          ),
        '时序或因果关系需要定义与时间依据',
      )
    }
  }
  const sourceRevision = previous.get(c.sourceClaim)
  const targetRevision = previous.get(c.targetClaim)
  if (c.concept?.entityId || c.sourceClaim) {
    check(
      sourceRevision &&
        c.dependsOn?.includes(sourceRevision.id) &&
        sourceRevision.entity === c.concept?.entityId &&
        sourceRevision.objectModel.anchor === anchorProof.id &&
        sourceRevision.objectModel.role === c.concept.role,
      '未核准的来源身份或映射',
    )
  }
  if (c.concept?.previous) check(prior && c.concept.previous === prior.entity, '无效的身份修订')
  if (c.targetEntityId || c.targetClaim) {
    check(
      c.object &&
        c.right &&
        sourceRevision &&
        targetRevision &&
        targetRevision.entity === c.targetEntityId &&
        c.dependsOn?.includes(targetRevision.id) &&
        targetRevision.objectModel.anchor === c.right,
      '关系需两端已审身份与修订',
    )
  }
  if (c.requires !== undefined)
    check(
      Array.isArray(c.requires) &&
        c.requires.every(
          (x) =>
            c.dependsOn?.includes(x.claim) &&
            previous.get(x.claim)?.purposes?.includes(x.purpose) &&
            ['lookup', 'aggregate', 'identity', 'attribution'].includes(x.for),
        ),
      '无效的用途依赖',
    )
  const target = proofs.find((p) => p.id === c.right)
  const guidance = guidanceFor(c, review, proofs)
  const purposes = reviewedUses(c, review, proofs, previous, guidance)
  if (c.object && guidance?.mode === 'conditional' && !purposes.length) guidance.mode = 'explain'
  const claim = record('claim', owner, {
    purposes,
    ...describeObject(owner, c, proofs, anchorProof, target, sourceRevision ?? prior),
    assertion: atom,
    interpreted,
    guidance,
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
  if (c.concept?.entityId) check(c.concept.entityId === claim.entity, '对象边界已变更')
  return claim
}

// Permission to describe a conditional calculation does not grant execution.
function guidanceFor(c, review, proofs) {
  if (c.nature !== 'inferred') return
  const basis = proofs.find((e) => {
    if (c.measure && c.measure !== e.id) return false
    if (!e.plan || e.status || e.data.truncated || e.data.unknown || e.data.violations || e.data.mismatches)
      return false
    if (e.data.kind === 'measure' && !(e.data.i > 0)) return false
    if (e.data.kind === 'summary' && !(e.data.selected > 0)) return false
    if (['equation', 'balance'].includes(e.data.kind) && !(e.data.checked > 0)) return false
    if (!['measure', 'equation', 'balance', 'summary'].includes(e.data.kind)) return false
    const ends = [e.plan.left, e.plan.right].filter(Boolean)
    return (
      ends.length &&
      ends.every((end) =>
        c.concept?.mappings?.some(
          (m) => m.ref === end.ref && endpointFields(end).every((key) => m.paths.includes(key)),
        ),
      )
    )
  })
  if (
    basis &&
    (c.type !== 'metric' || ['equation', 'balance'].includes(basis.data.kind)) &&
    (!c.object ||
      (basis.data.kind === 'measure' &&
        basis.data.i === basis.data.a &&
        basis.data.i === basis.data.b &&
        basis.data.joinRows === basis.data.matchedLeft &&
        basis.data.joinRows === basis.data.matchedRight)) &&
    review.conditional === true &&
    c.grain &&
    c.time &&
    c.exceptions &&
    c.concept?.condition &&
    (c.type !== 'metric' || (c.formula && c.unit))
  ) {
    return {
      mode: 'conditional',
      basis: basis.id,
      condition: c.concept.condition,
      risk: c.exceptions,
      limits: '仅在已核验范围内使用。需明确披露推断、条件和反证，不授予执行权限。',
    }
  }
  return { mode: 'explain', limits: '解释性推断，不能直接用于计算。' }
}

export function adjudicate(owner, candidates, verdicts, proofs, previous, queryGrants = new Set(), scope) {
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
      if (scope) {
        // Stable across interim publication and checkpoint replay. The claim
        // is addressable only after its own independent review has succeeded.
        const same = previous.find(
          (x) =>
            x.owner === owner &&
            digest([x.statement, x.deps, x.purposes, x.uses, x.guidance]) ===
              digest([claim.statement, claim.deps, claim.purposes, claim.uses, claim.guidance]),
        )
        claim.id = same?.id ?? digest([scope, owner, c, v.fingerprint])
        if (same) {
          approved.push(same)
          continue
        }
        if (!c.concept?.entityId && !c.concept?.previous) {
          const m = claim.objectModel
          const grouped =
            owner !== GLOBAL &&
            v.confirmObject === true &&
            c.nature !== 'inferred' &&
            m.objectKey?.trim() &&
            m.domain.keys?.length &&
            m.domain.grain &&
            m.domain.namespace
          claim.entity = grouped
            ? digest([
                'reviewed-object',
                scope,
                owner,
                m.anchor,
                m.objectKey,
                m.role,
                m.domain.namespace,
                m.domain.grain,
                m.domain.keys,
                m.condition,
              ])
            : digest(['entity', owner, claim.id])
        }
        if (c.proposalId) claim.proposalScope = scope
        prior.set(claim.id, claim)
      }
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
  const blocked = completeChanges(approved, previous)
  for (const c of approved)
    if (blocked.has(c.id))
      gaps.push({
        id: uid(),
        candidate: verdicts.find((v) => v.fingerprint === c.review.fingerprint)?.index,
        reason: '变更组未获完整复核，保留原修订',
        refs: c.deps,
      })
  return { approved: approved.filter((c) => !blocked.has(c.id)), gaps }
}

const sections = ['overview', 'rule', 'relation', 'metric', 'exception', 'technical']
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
      explanation: c.explanation,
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
      modulePath: c.modulePath,
      definesObject: definesObject(c),
      assertion: c.assertion,
      search: c.search,
      revision: c.revisions?.concept,
      mappingRevisions: c.revisions?.mappings,
      anchors: Array.isArray(s.anchors)
        ? s.anchors
            .filter((x) => x && c.deps.includes(x.ref) && Number.isInteger(x.line))
            .map(({ ref, line }) => ({ ref, line }))
        : undefined,
      decision: c.revisions?.decision
        ? { id: c.revisions.decision, verdict: c.review?.verdict, assertion: c.revisions.assertion }
        : undefined,
      observedAt: c.observedAt,
      expired: c.expired,
      pastVersion: c.pastVersion,
      section: claimSection(s, c.interpreted),
      interpreted: c.interpreted,
      ...(s.nature === 'observed' && s.field && s.value !== undefined ? { value: s.value, fieldRef: s.fieldRef } : {}),
      predicate: s.predicate,
      target: c.target,
      purposes: c.expired || (s.right && !c.target) ? [] : c.purposes,
      sourceClaim: s.sourceClaim,
      targetClaim: s.targetClaim,
      requires: s.requires,
      process: s.process,
      evolution: s.evolution,
      prerequisites: [...(s.dependsOn ?? []), ...(s.aligns ?? [])],
      measure: c.deps.includes(s.measure) ? s.measure : undefined,
      left: c.deps.includes(s.left) ? s.left : undefined,
      right: c.deps.includes(s.right) ? s.right : undefined,
      exceptions: s.exceptions,
      usage: c.expired ? 'historical' : (c.guidance?.mode ?? (inference ? 'explain' : 'reviewed')),
      guidance: c.expired ? undefined : c.guidance,
      owner: c.owner,
      refs: c.deps,
      expires: c.expires,
      ...Object.fromEntries(
        [
          'subject',
          'field',
          'fact',
          'subjectRef',
          'relationLabel',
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
          label:
            s.relationLabel ??
            (c.targetName &&
            s.object !== s.right &&
            s.object !== c.targetName &&
            s.object.includes(c.targetName)
              ? s.object
              : undefined),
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
