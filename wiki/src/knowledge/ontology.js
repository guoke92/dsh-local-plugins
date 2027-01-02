import { definesObject } from './ontology-graph.js'
import { topicsFor, explainRevision, reviewedTopics } from './understanding.js'
import { hasMappedPath } from './protocol.js'
import { check } from '@local/contracts'
import { digest, record } from './database.js'
import { redact } from './evidence.js'

const primary = (p) => ['profile', 'file'].includes(p?.data.kind)
const physical = (s, p) => p?.asset && (s === p.asset || s.startsWith(p.asset + '.'))
const scopeKey = (p) => [p.owner, p.asset]
const uniq = (xs) => [...new Set(xs)]

// A handle is scoped to a source and identity domain. A shared display name never
// establishes equality. Descriptions and aliases can change without changing the handle.
export function describeObject(owner, s, proofs, anchor, target, prior) {
  const m = s.concept
  const sources = proofs.filter(primary)
  const base = primary(anchor) ? anchor : (sources[0] ?? anchor)
  const technical = physical(s.subject, base)
  const name = m?.name ?? (technical ? base.asset : s.subject)
  const mappings = (
    m?.mappings ?? [
      { ref: base.id, paths: (s.important ?? []).filter((x) => x.ref === base.id).map((x) => x.path) },
    ]
  ).map((x) => {
    const p = proofs.find((p) => p.id === x.ref)
    check(p && (!m || primary(p)), 'invalid mapping evidence')
    const paths = uniq(x.paths)
    check(
      paths.every((k) => hasMappedPath(p, k, proofs)),
      'unknown mapping path',
    )
    return {
      source: p.owner,
      asset: p.asset,
      generation: p.data.generation,
      ref: p.id,
      paths,
      condition: x.condition ?? s.scope,
    }
  })
  check(!m || mappings.some((x) => x.ref === base.id), 'mapping misses subject')
  if (m) check(redact(JSON.stringify(m)) === JSON.stringify(m), 'sensitive concept')
  const domain = {
    area: m?.area,
    namespace: m?.namespace ?? s.namespace ?? base.owner,
    identity: m?.identity,
    grain: m?.grain ?? s.grain,
    lifecycle: m?.lifecycle,
  }
  const role = m?.role ?? (technical ? 'asset' : s.type)
  const keys = m?.keys
  if (keys) {
    check(
      Array.isArray(keys) &&
        keys.length &&
        new Set(keys).size === keys.length &&
        keys.every((k) => base.data.fields?.some((f) => f.path === k)),
      'unknown identity keys',
    )
    domain.keys = keys
  }
  // Only an explicit, reviewed revision can continue a previous identity.
  // Shape hashes are change detectors and never business identifiers.
  const boundary = digest([scopeKey(base), role, m?.objectKey, m?.condition, domain.grain, keys, mappings])
  const continued =
    !!prior &&
    prior.objectModel.role === role &&
    prior.objectModel.domain.namespace === domain.namespace &&
    (m?.entityId === prior.entity || m?.previous === prior.entity)
  // Moving a chapter in the reading tree does not create a new identity.
  const seed = { ...s }
  if (s.concept?.area) {
    const { area, ...concept } = s.concept
    seed.concept = concept
  }
  if (s.topics) seed.topics = s.topics.map(({ path, ...topic }) => topic)
  const entity = continued ? prior.entity : digest(['new-object', owner, base.id, seed])
  const model = {
    name,
    role,
    domain,
    boundary,
    condition: m?.condition,
    objectKey: m?.objectKey,
    mappings,
    attribute: m?.attribute ?? s.field,
    unit: m?.unit ?? s.unit,
    aliases: uniq([
      ...(s.aliases ?? []),
      ...(continued ? [prior.objectModel.name, ...prior.objectModel.aliases] : []),
    ]),
    anchor: base.id,
  }
  const targetId = s.object ? s.targetEntityId : undefined
  return {
    entity,
    target: targetId,
    objectModel: model,
    proposition: continued
      ? prior.proposition
      : digest([entity, s.predicate, s.object, s.scope, s.field, s.text]),
  }
}

// Each published assertion owns its own immutable mapping, judgement and provenance.
// A release references these revisions. Reuse never rewrites a preceding snapshot.
export function revisions(c) {
  const m = c.objectModel,
    rows = []
  const create = (kind, data, deps) => {
    const row = record(kind, c.owner, { ...data, entity: c.entity, grants: c.grants, deps: uniq(deps) })
    rows.push(row)
    return row.id
  }
  const identity = create('identity_rev', m.domain, [m.anchor])
  const concept = create('concept_rev', { name: m.name, role: m.role, aliases: m.aliases, identity }, [
    identity,
  ])
  const mappings = m.mappings.map((x) => create('mapping_rev', x, [concept, x.ref]))
  const properties = m.mappings.flatMap((x, i) =>
    x.paths.map((path) =>
      create('property_rev', { path, label: m.attribute ?? path, unit: m.unit, mapping: mappings[i] }, [
        mappings[i],
      ]),
    ),
  )
  const s = c.statement
  const assertion = create(
    'assertion',
    {
      ...c.assertion,
      scope: s.scope,
      claim: c.id,
      subjectRevision: concept,
      predicate: s.predicate,
      expression: s.fact ?? s.calculation ?? s.formula,
      unit: c.assertion.unit ?? s.unit,
      window: s.time,
      anchors: s.anchors,
      quote: s.definitionQuote,
      support: s.refs,
      countercheck: c.review.countercheck,
      uses: c.uses,
      precision: s.fact ? 'exact' : undefined,
    },
    [c.id, concept, ...c.deps],
  )
  const decision = create(
    'decision',
    { assertion, claim: c.id, review: c.review, uses: c.uses, nature: s.nature },
    [c.id, assertion, concept, ...mappings],
  )
  const relation = s.object
    ? create(
        ['sameConcept', 'sameAs', 'conflictsWith'].includes(s.predicate) ? 'alignment_rev' : 'relation_rev',
        {
          predicate: s.predicate,
          target: c.target,
          name: s.relationLabel ?? s.object,
          right: s.right,
          scope: s.scope,
          time: s.time,
          exceptions: s.exceptions,
          measure: s.measure,
          decision,
        },
        [decision],
      )
    : null
  if (s.evolution) create('evolution', { ...s.evolution, after: c.id }, [decision, ...s.evolution.before])
  if (s.replaces) create('evolution', { before: s.replaces, after: c.id }, [decision, s.replaces])
  c.revisions = { assertion, concept, identity, properties, mappings, relation, decision }
  return rows
}

export function lineage(claims, local) {
  const result = {}
  const byId = new Map([...local, ...claims].map((c) => [c.id, c]))
  const direct = new Map()
  for (const c of claims) {
    if (c.owner !== 'global') continue
    const inputs = new Set([...(c.statement.dependsOn ?? []), ...(c.statement.aligns ?? [])])
    const s = c.statement
    direct.set(c.id, inputs)
  }
  // Compute the transitive local requirements after collecting all direct
  // edges, independent of the order in which global claims were submitted.
  for (const c of claims) {
    if (c.owner !== 'global') continue
    const inputs = new Set(direct.get(c.id))
    for (const id of inputs) {
      const statement = byId.get(id)?.statement
      for (const parent of direct.get(id) ?? [...(statement?.dependsOn ?? []), ...(statement?.aligns ?? [])])
        inputs.add(parent)
    }
    result[c.id] = [...inputs].filter((id) => byId.get(id)?.owner !== 'global')
  }
  return result
}

// Link only unambiguous endpoint revisions on the exact cited asset. No transitive merges.
export function resolveEndpoints(claims) {
  const byId = new Map(claims.map((c) => [c.id, c]))
  const out = {}
  for (const c of claims) {
    const s = c.statement
    if (!s.object || !s.right || (s.nature === 'inferred' && !c.purposes?.length)) continue
    const t = byId.get(s.targetClaim)
    const a = byId.get(s.sourceClaim)
    if (!a || !t || a.statement.nature === 'inferred' || t.statement.nature === 'inferred') continue
    if (!s.dependsOn?.includes(a.id) || !s.dependsOn.includes(t.id)) continue
    if (
      a.entity !== c.entity ||
      t.entity !== s.targetEntityId ||
      a.objectModel.anchor !== s.left ||
      t.objectModel.anchor !== s.right
    )
      continue
    out[c.id] = {
      entity: t.entity,
      claim: t.id,
      name: t.objectModel.name,
      source: a.id,
      sourceRevision: a.revisions?.concept,
      targetRevision: t.revisions?.concept,
    }
  }
  return out
}

function validateLead(lead, facts) {
  if (
    !lead ||
    typeof lead.text !== 'string' ||
    !lead.text.trim() ||
    lead.text.length > 450 ||
    redact(lead.text) !== lead.text ||
    !Array.isArray(lead.claims) ||
    !lead.claims.length
  )
    return
  const cited = lead.claims.map((id) => facts.find((c) => c.id === id))
  if (cited.some((c) => !c)) return
  const source = cited.map((c) => c.statement.text).join(' ')
  const tokens = (t) =>
    t.match(
      /[-+]?\d[\d,]*(?:\.\d+)?%?|[a-zA-Z_][a-zA-Z_0-9]*|全部|均为|仅有|不存在|因此|导致|始终|一定|唯一/g,
    ) ?? []
  // Numeric snippets must be reproduced as a whole, with their original units.
  if (/\d/.test(lead.text)) {
    let rest = lead.text
    for (const c of cited.slice().sort((a, b) => b.statement.text.length - a.statement.text.length))
      rest = rest.replace(c.statement.text, '')
    if (/\d/.test(rest)) return
  }
  const known = new Set(tokens(source))
  if (tokens(lead.text).some((t) => !known.has(t))) return
  return { text: lead.text, claims: uniq(lead.claims) }
}

// The service owns order. Statistics remain accessible as evidence. For a
// large subject, invalidate only chapters whose reviewed inputs changed.
export function chapterBatches(facts) {
  const semantic = facts.filter(
    (c) => c.interpreted || !c.statement.fact || c.statement.predicate !== 'describes',
  )
  const rows = semantic
  if (rows.length <= 24) return [rows]
  const groups = new Map()
  for (const c of rows) {
    const section = c.entity ?? c.statement.section ?? c.statement.type
    if (!groups.has(section)) groups.set(section, [])
    groups.get(section).push(c)
  }
  const batches = [],
    small = []
  for (const parts of groups.values()) {
    if (parts.length === 1) {
      small.push(...parts)
      continue
    }
    for (let i = 0; i < parts.length; i += 24) {
      const batch = parts.slice(i, i + 24)
      if (batch.length === 1) small.push(...batch)
      else batches.push(batch)
    }
  }
  if (small.length === 1 && batches.length) {
    const last = batches.at(-1)
    if (last.length === 24) batches.push([last.pop(), small[0]])
    else last.push(...small)
  } else if (small.length) batches.push(small)
  return batches
}

async function writeChapter(topic, batch, compose, verify, key) {
  const items = batch.map(({ id, statement: s, assertion, interpreted, entity, objectModel: m, review }) => ({
    entity,
    role: m?.role,
    name: m?.name,
    mappings: m?.mappings.map(({ asset, paths, condition }) => ({ asset, paths, condition })),
    attribute: m?.attribute,
    identity: m?.domain?.identity,
    keys: m?.domain?.keys,
    sourceClaim: s.sourceClaim,
    targetClaim: s.targetClaim,
    dependencies: s.dependsOn,
    id,
    section: s.section,
    text: s.text,
    scope: s.scope,
    ...(interpreted ? { measurement: assertion.text, conditions: assertion.conditionLabel } : {}),
    nature: s.nature,
    subject: s.subject,
    action: s.predicate,
    process: s.process,
    object: s.object,
    area: s.concept?.area,
    topics: reviewedTopics({ statement: s, review }),
    grain: s.grain ?? s.concept?.grain,
    time: s.time,
    exceptions: s.exceptions,
    unit: s.unit,
    formula: s.formula,
    condition: s.concept?.condition,
    namespace: s.namespace ?? s.concept?.namespace,
    lifecycle: s.concept?.lifecycle,
  }))
  const choice = await compose({ topic, items })
  if (!choice) return
  const drafts = [choice.lead, ...(Array.isArray(choice.paragraphs) ? choice.paragraphs : [])]
  const checks = []
  for (const [index, draft] of drafts.entries()) {
    if (index && !['overview', 'rule', 'relation', 'metric', 'exception'].includes(draft?.section)) continue
    const candidate = validateLead(draft, batch)
    if (candidate && verify)
      checks.push({ index, candidate, source: items.filter((x) => candidate.claims.includes(x.id)) })
  }
  if (!checks.length) return
  const chapter = { key, paragraphs: [] }
  // Keep original indexes when invalid sections are skipped or a chapter spans several batches.
  for (let offset = 0; offset < checks.length; offset += 6) {
    const batchChecks = checks.slice(offset, offset + 6)
    const result =
      batchChecks.length > 1 ? await verify({ checks: batchChecks }) : await verify(batchChecks[0])
    for (const { index, candidate } of batchChecks) {
      const decisions =
        batchChecks.length > 1 ? result?.decisions?.filter?.((d) => d.index === index) : [result]
      const decision = decisions?.length === 1 && decisions[0]
      if (decision?.accept !== true || typeof decision.reason !== 'string' || !decision.reason.trim())
        continue
      const checked = {
        ...candidate,
        review: redact(decision.reason).slice(0, 300),
        model: decision.model ?? result.model,
      }
      if (!index) chapter.lead = checked
      else chapter.paragraphs.push({ ...checked, section: drafts[index].section })
    }
  }
  if (chapter.lead || chapter.paragraphs.length) return chapter
}

export async function compileBook(
  owner,
  members,
  compose,
  verify,
  previous = [],
  priorBook,
  sourcePages = [],
  canPair = () => false,
  outline = [],
  repairs = [],
) {
  const groups = new Map()
  // Alignment is scoped to this global version. Two competing alignments stay separate.
  const aligned = new Map()
  for (const c of members)
    for (const id of c.statement.aligns ?? []) {
      if (aligned.has(id)) aligned.set(id, null)
      else aligned.set(id, c)
    }
  for (const c of members) {
    const s = c.statement,
      m = c.objectModel
    const topics = topicsFor(s, c.owner ?? owner)
    if (topics.length) {
      for (const { id, title, members: references } of topics) {
        if (!groups.has(id)) groups.set(id, { id, title, items: [] })
        const group = groups.get(id)
        group.items.push(c)
        if (references.length) {
          group.inclusions ??= new Map()
          for (const ref of references) {
            if (!group.inclusions.has(ref)) group.inclusions.set(ref, [])
            group.inclusions.get(ref).push(c.id)
          }
        }
      }
      continue
    }
    const link = aligned.get(c.id)
    const title =
      link?.objectModel.name ?? (physical(s.topic, { asset: m.mappings[0].asset }) ? m.name : s.topic)
    const id = digest(['topic', owner, link?.id ?? (s.aligns?.length ? c.id : [c.owner, title])])
    if (!groups.has(id)) groups.set(id, { id, title, items: [] })
    groups.get(id).items.push(c)
  }
  const published = new Map(members.map((c) => [c.id, c]))
  for (const group of groups.values()) {
    if (!group.inclusions) continue
    const direct = new Set(group.items.map((c) => c.id))
    for (const id of group.inclusions.keys()) {
      if (direct.has(id)) group.inclusions.delete(id)
      else if (published.has(id)) group.items.push(published.get(id))
    }
  }
  const rows = [],
    pages = []
  async function renderPage(g) {
    const ordered = g.items.slice()
    const explanation = explainRevision(owner, ordered, g.id, g.title)
    const facts = g.items.filter((c) => c.statement.nature !== 'inferred')
    const prior = previous.find((x) => x.object === g.id && x.title === g.title)
    const inherited = sourcePages.find((x) => x.object === g.id && x.title === g.title)
    const revision = (c) => [c.id, c.revisions.decision, aligned.get(c.id)?.id]
    const partKey = (batch) =>
      digest([
        4,
        g.id,
        g.title,
        batch.map(revision),
        repairs.filter((i) => i.claims.some((id) => batch.some((c) => c.id === id))),
      ])
    const batches = chapterBatches(facts)
    const chapters = []
    const paragraphs = []
    let lead
    for (const batch of batches) {
      const key = partKey(batch)
      const cached = (prior?.chapters ?? [])
        .concat(inherited?.chapters ?? [])
        .find((chapter) => chapter.key === key)
      const chapter =
        cached ??
        (compose && batch.length >= 2 ? await writeChapter(g.title, batch, compose, verify, key) : null)
      if (!chapter) {
        // A small addition cannot erase a valid reviewed paragraph. Check
        // every referenced revision and alignment before inheriting it.
        for (const page of [prior, inherited].filter(Boolean)) {
          const valid = (p) =>
            p?.claims?.length &&
            p.claims.every((id) =>
              batch.some(
                (c) =>
                  c.id === id &&
                  page.fragments.some(
                    (f) =>
                      f.claim === id &&
                      f.decision === c.revisions.decision &&
                      f.alignment === aligned.get(id)?.id,
                  ),
              ),
            )
          if (!lead && valid(page.lead)) lead = page.lead
          for (const p of page.paragraphs ?? [])
            if (valid(p) && !paragraphs.some((x) => x.text === p.text)) paragraphs.push(p)
        }
        continue
      }
      chapters.push(chapter)
      if (chapter.lead) {
        if (!lead) lead = chapter.lead
        else paragraphs.push({ ...chapter.lead, section: 'overview' })
      }
      paragraphs.push(...chapter.paragraphs)
    }
    const method = chapters.length ? 'reviewed-wiki' : 'structured'
    const fallback =
      batches[0].length < 2
        ? '独立语义事实较少'
        : !compose
          ? '本轮未安排撰写'
          : chapters.length !== batches.length
            ? '写作未通过或达到预算'
            : undefined
    if (
      prior &&
      chapters.length &&
      chapters.length === batches.length &&
      chapters.every((ch, i) => ch === prior.chapters?.[i]) &&
      prior.fragments.length === ordered.length &&
      ordered.every((c, i) => {
        const f = prior.fragments[i]
        return (
          digest(f.curatedBy ?? []) === digest(g.inclusions?.get(c.id) ?? []) &&
          f.claim === c.id &&
          f.decision === c.revisions.decision &&
          f.alignment === aligned.get(c.id)?.id
        )
      })
    ) {
      return { id: prior.id }
    }
    const fragments = ordered.map((c) => ({
      claim: c.id,
      concept: c.revisions.concept,
      decision: c.revisions.decision,
      entity: c.entity,
      alignment: aligned.get(c.id)?.id,
      curatedBy: g.inclusions?.get(c.id),
      section: c.statement.section,
      text: c.statement.text,
      terms: c.terms,
    }))
    const page = record('page_rev', owner, {
      object: g.id,
      explanation: explanation?.id,
      title: g.title,
      method,
      chapters,
      fallback,
      paragraphs,
      lead,
      fragments,
      deps: [...fragments.map((f) => f.decision), ...(explanation ? [explanation.id] : [])],
    })
    return { id: page.id, page, explanation }
  }
  const planned = [...groups.values()]
  for (let i = 0; i < planned.length;) {
    const batch = planned.slice(i, i + (canPair() ? 2 : 1))
    const done = await Promise.allSettled(batch.map(renderPage))
    for (const outcome of done) {
      if (outcome.status === 'rejected') throw outcome.reason
      pages.push(outcome.value.id)
      if (outcome.value.page) rows.push(outcome.value.page)
      if (outcome.value.explanation) rows.push(outcome.value.explanation)
    }
    i += batch.length
  }
  const byId = new Map([...previous, ...rows].map((page) => [page.id, page]))
  // A separate synthesis across objects. References are checked at read time
  // exactly like the body of an individual chapter.
  const area = (g) =>
    g.items.find((c) => c.statement.nature !== 'inferred' && c.statement.concept?.area)?.statement.concept
      .area ?? ''
  const representatives = [...groups.values()]
    .sort((a, b) => area(a).localeCompare(area(b)))
    .flatMap((g) => {
      const usable = g.items.filter(
        (c) => (c.interpreted || !c.statement.fact) && c.statement.nature !== 'inferred',
      )
      const first = usable.find((c) => c.statement.section === 'overview') ?? usable[0]
      const relation = usable.find(
        (c) => c !== first && (c.statement.object || c.statement.type === 'process'),
      )
      const boundary = usable.find(
        (c) => c !== first && c !== relation && (c.interpreted || c.statement.section === 'exception'),
      )
      return [first, relation, boundary].filter(Boolean)
    })
  const overview = []
  const multi = (c) =>
    new Set(c.objectModel?.mappings.map((m) => m.source)).size > 1 ||
    (c.owner === 'global' && (c.statement.right || c.interpreted))
  representatives.sort((a, b) => Number(!!multi(b)) - Number(!!multi(a)))

  if (compose && verify && outline.length) {
    const facts = new Map(
      members
        .filter((c) => c.statement.nature !== 'inferred' && (!c.statement.fact || c.interpreted))
        .map((c) => [c.id, c]),
    )
    for (const { focus, refs } of outline) {
      const part = refs.map((id) => facts.get(id))
      if (!part.every(Boolean)) continue
      const key = digest([4, focus, repairs, part.map((c) => [c.id, c.revisions.decision])])
      const chapter =
        priorBook?.overview?.find((x) => x.key === key) ??
        (await writeChapter('业务全景 · ' + focus, part, compose, verify, key))
      if (chapter) overview.push(chapter)
    }
  }
  if (!overview.length && groups.size > 1 && compose && verify && representatives.length >= 2) {
    const parts = Math.ceil(representatives.length / 24)
    const width = Math.ceil(representatives.length / parts)
    for (let start = 0; start < representatives.length; start += width) {
      const part = representatives.slice(start, start + width)
      const key = digest([3, repairs, part.map((c) => [c.id, c.revisions.decision])])
      const chapter =
        priorBook?.overview?.find((x) => x.key === key) ??
        (await writeChapter('业务全景 · 跨对象职责、协作过程和使用边界', part, compose, verify, key))
      if (chapter) overview.push(chapter)
    }
  }
  if (!overview.length && groups.size > 1) {
    const reviewed = representatives.filter((c) => !c.statement.fact || c.interpreted)
    const topics = new Set()
    const paragraphs = []
    for (const c of reviewed) {
      if (topics.has(c.entity)) continue
      topics.add(c.entity)
      paragraphs.push({
        section: 'overview',
        text: c.statement.text,
        claims: [c.id],
        method: 'reviewed-extract',
      })
      if (paragraphs.length === 8) break
    }
    if (paragraphs.length) overview.push({ key: digest(paragraphs), paragraphs })
  }
  const book = record('book', owner, {
    overview,
    generator: 6,
    reviewed: pages.filter((id) => byId.get(id).method === 'reviewed-wiki').length,
    pending: pages.filter((id) => byId.get(id).fallback === '写作未通过或达到预算').length,
    pages,
    hash: digest([
      overview,
      pages.map((id) => {
        const r = byId.get(id)
        return [r.title, r.fragments, r.lead, r.paragraphs]
      }),
    ]),
    deps: pages,
  })
  return { book, rows: [...rows, book] }
}

export function projectBook(claims, stored) {
  const allowed = new Map(claims.map((c) => [c.id, c]))
  const out = []
  for (const p of stored)
    for (const f of p.fragments ?? []) {
      const c = allowed.get(f.claim)
      if (!c || c.revisions.decision !== f.decision || c.statement.text !== f.text) continue
      const visible = (id) => allowed.has(id) && !allowed.get(id).expired
      if (f.curatedBy && !f.curatedBy.some(visible)) continue
      const intact = (id) => {
        const part = p.fragments.find((x) => x.claim === id)
        return (
          part &&
          (!part.curatedBy || part.curatedBy.some(visible)) &&
          visible(id) &&
          (!part.alignment || visible(part.alignment))
        )
      }
      const lead = p.lead?.claims.every(intact) ? p.lead : undefined
      const detached = f.alignment && (!allowed.has(f.alignment) || allowed.get(f.alignment).expired)
      out.push({
        ...c,
        modulePath:
          !detached && c.review?.topics === true
            ? topicsFor(c.statement, c.owner).find((t) => t.id === p.object)?.path
            : undefined,
        pageKey: detached ? c.entity : p.object,
        pageTitle: detached ? c.objectModel.name : p.title,
        pageRevision: p.id,
        explanation: p.explanation,
        paragraphs: detached ? [] : p.paragraphs?.filter((x) => x.claims.every(intact)),
        fallback: p.fallback,
        lead: detached ? undefined : lead,
      })
    }
  return out
}

// Name and index channels only schedule checks. They never authorize a join.
export function buildInventory(owner, claims, endpoints) {
  const objects = new Map()
  const registered = new Set(claims.filter(definesObject).map((c) => c.entity))
  for (const c of claims) {
    if (!registered.has(c.entity)) continue
    if (c.statement.nature === 'inferred') continue
    const list = objects.get(c.entity) ?? []
    list.push(c)
    objects.set(c.entity, list)
  }
  return [...objects].map(([id, items]) => {
    const assertions = items.map((c) => ({ claim: c.id, ...c.revisions, target: endpoints[c.id] }))
    const deps = uniq(
      assertions
        .flatMap((a) => [a.decision, a.concept, a.identity, ...a.mappings, ...a.properties, a.relation])
        .filter(Boolean),
    )
    return record('object_rev', owner, {
      entity: id,
      assertions,
      deps,
      grants: uniq(items.flatMap((c) => c.grants)),
    })
  })
}
