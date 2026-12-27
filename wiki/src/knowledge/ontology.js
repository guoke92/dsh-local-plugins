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
      paths.every((k) => p.data.fields?.some((f) => f.path === k)),
      'unknown mapping path',
    )
    return { source: p.owner, asset: p.asset, ref: p.id, paths, condition: x.condition ?? s.scope }
  })
  check(!m || mappings.some((x) => x.ref === base.id), 'mapping misses subject')
  if (m) check(redact(JSON.stringify(m)) === JSON.stringify(m), 'sensitive concept')
  const domain = {
    namespace: m?.namespace ?? s.namespace ?? base.owner,
    identity: m?.identity,
    grain: m?.grain ?? s.grain,
    lifecycle: m?.lifecycle,
  }
  const role = m?.role ?? (technical ? 'asset' : s.type)
  // Publication owner is not object identity. Scope structured roles to their
  // physical origin and keys. Different grains can declare a stable discriminator.
  const roots =
    s.predicate === 'sameConcept'
      ? ['alignment', ...mappings.map((x) => digest([x.source, x.asset])).sort()]
      : scopeKey(base)
  const boundary = digest([
    roots,
    role,
    domain.namespace,
    domain.identity?.trim(),
    m?.objectKey ?? (!domain.identity ? name : null),
  ])
  const key = boundary
  if (m?.previous) check(prior && m.previous === prior.entity, 'unverified continuity')
  const continued =
    prior?.objectModel?.boundary === boundary &&
    (!m || prior.objectModel.name === name || m.previous === prior.entity)
  const entity = continued ? prior.entity : key
  const model = {
    name,
    role,
    domain,
    boundary,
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
          name: s.object,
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
  if (s.replaces) create('evolution', { before: s.replaces, after: c.id }, [decision, s.replaces])
  c.revisions = { assertion, concept, identity, properties, mappings, relation, decision }
  return rows
}

export const words = (k) =>
  k
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[_\.]+/)
export function classifyField(profile, field, members) {
  const p = profile.data,
    k = field.path
  const key = p.primaryKey?.includes(k) || p.foreignKeys?.some((f) => f.columns?.includes(k))
  const match = members.some(
    (c) =>
      c.statement.nature !== 'inferred' &&
      c.statement.important?.some((x) => x.ref === profile.id && x.path === k),
  )
  const priority = key
    ? '标识或引用'
    : match
      ? '参与已审主张'
      : words(k).some((t) =>
            /^(id|tenant|amount|cost|price|score|balance|state|status|type|enable|deleted|version|time|date|at|code|flag|by|pinned|number|no)$/.test(
              t,
            ),
          ) ||
          field.arrays ||
          /decimal|numeric/i.test(field.declared) ||
          /余额|标识|金额|枚举|编码|状态|关联|积分/.test(field.comment) ||
          p.indexes?.some((i) => i.columns?.includes(k))
        ? '候选业务字段'
        : null
  return {
    priority,
    reason: match ? '已关联主张' : field.comment ? '有声明，待核对适用范围' : '缺少已复核的含义依据',
  }
}

export function lineage(claims, local) {
  const result = {}
  const byId = new Map(claims.map((c) => [c.id, c]))
  for (const c of claims) {
    if (c.owner !== 'global') continue
    const inputs = new Set([...(c.statement.dependsOn ?? []), ...(c.statement.aligns ?? [])])
    for (const prior of local) {
      if (prior.statement.nature === 'inferred') continue
      if (
        c.deps.includes(prior.objectModel.anchor) &&
        (prior.entity === c.entity || prior.objectModel.anchor === c.statement.right) &&
        prior.statement.predicate === 'identifies'
      )
        inputs.add(prior.id)
    }
    for (const id of inputs) for (const parent of byId.get(id)?.statement.dependsOn ?? []) inputs.add(parent)
    result[c.id] = [...inputs].filter((id) => byId.get(id)?.owner !== 'global')
  }
  return result
}

// Link only unambiguous endpoint revisions on the exact cited asset. No transitive merges.
export function resolveEndpoints(claims) {
  const out = {}
  for (const c of claims) {
    const s = c.statement
    if (!s.object || !s.right || s.nature === 'inferred') continue
    const targets = claims.filter(
      (x) =>
        x.statement.nature !== 'inferred' &&
        x.objectModel?.anchor === s.right &&
        (s.targetEntityId
          ? x.entity === s.targetEntityId
          : s.object === s.right ||
            x.objectModel.name === s.object ||
            x.objectModel.aliases.includes(s.object)),
    )
    if (new Set(targets.map((t) => t.entity)).size === 1) {
      const t = targets.find((x) => x.owner !== 'global') ?? targets[0]
      out[c.id] = { entity: t.entity, claim: t.id, name: t.objectModel.name }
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

export async function compileBook(owner, members, compose, verify, previous = []) {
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
    const link = aligned.get(c.id)
    const title =
      link?.objectModel.name ??
      (s.concept ? m.name : physical(s.topic, { asset: m.mappings[0].asset }) ? m.name : s.topic)
    const id = link?.entity ?? c.entity ?? digest([owner, m.mappings[0].asset, title])
    if (!groups.has(id)) groups.set(id, { id, title, items: [] })
    groups.get(id).items.push(c)
  }
  const rows = [],
    pages = []
  for (const g of groups.values()) {
    const ordered = g.items.slice()
    const facts = g.items.filter((c) => c.statement.nature !== 'inferred')
    const prior = previous.find(
      (x) =>
        x.object === g.id &&
        x.title === g.title &&
        x.method === 'reviewed-wiki' &&
        x.fragments.length === ordered.length &&
        x.fragments.every((f) =>
          ordered.some(
            (c) =>
              c.id === f.claim && c.revisions.decision === f.decision && aligned.get(c.id)?.id === f.alignment,
          ),
        ),
    )
    if (prior) {
      pages.push(prior.id)
      continue
    }
    const paragraphs = []
    let fallback = !compose
      ? '本轮未安排撰写'
      : facts.length < 2
        ? '独立事实较少'
        : facts.length > 60
          ? '超出单篇写作长度'
          : '写作未通过或达到预算'
    let method = 'structured',
      lead
    if (compose && facts.length >= 2 && facts.length <= 60) {
      const choice = await compose({
        topic: g.title,
        items: facts.map((c) => ({
          id: c.id,
          section: c.statement.section,
          text: c.statement.text,
          scope: c.statement.scope,
        })),
      })
      const ids = choice?.order
      if (
        Array.isArray(ids) &&
        ids.length === facts.length &&
        new Set(ids).size === ids.length &&
        facts.every((c) => ids.includes(c.id))
      ) {
        ordered.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
        method = 'reviewed-extracts'
        const proofread = async (draft) => {
          const candidate = validateLead(draft, facts)
          if (!candidate || !verify) return
          const source = facts
            .filter((c) => candidate.claims.includes(c.id))
            .map((c) => ({
              id: c.id,
              text: c.statement.text,
              scope: c.statement.scope,
              nature: c.statement.nature,
            }))
          const decision = await verify({ candidate, source })
          if (decision?.accept === true && typeof decision.reason === 'string' && decision.reason.trim())
            return { ...candidate, review: redact(decision.reason).slice(0, 300), model: decision.model }
        }
        lead = await proofread(choice.lead)
        for (const draft of (Array.isArray(choice.paragraphs) ? choice.paragraphs : []).slice(0, 5)) {
          if (!['overview', 'rule', 'relation', 'metric', 'exception'].includes(draft?.section)) continue
          const paragraph = await proofread(draft)
          if (paragraph) paragraphs.push({ ...paragraph, section: draft.section })
        }
        if (lead || paragraphs.length) {
          method = 'reviewed-wiki'
          fallback = undefined
        }
      }
    }
    const fragments = ordered.map((c) => ({
      claim: c.id,
      concept: c.revisions.concept,
      decision: c.revisions.decision,
      entity: c.entity,
      alignment: aligned.get(c.id)?.id,
      section: c.statement.section,
      text: c.statement.text,
      terms: c.terms,
    }))
    const page = record('page_rev', owner, {
      object: g.id,
      title: g.title,
      method,
      fallback,
      paragraphs,
      lead,
      fragments,
      deps: fragments.map((f) => f.decision),
    })
    pages.push(page.id)
    rows.push(page)
  }
  const book = record('book', owner, {
    generator: 3,
    pages,
    hash: digest(
      pages.map((id) => {
        const r = rows.find((x) => x.id === id) ?? previous.find((x) => x.id === id)
        return [r.title, r.fragments, r.lead, r.paragraphs]
      }),
    ),
    deps: pages,
  })
  return { book, rows: [...rows, book] }
}

export function projectBook(claims, stored) {
  const allowed = new Map(claims.map((c) => [c.id, c]))
  const out = []
  for (const p of stored)
    for (const f of p.fragments) {
      const c = allowed.get(f.claim)
      if (!c || c.revisions.decision !== f.decision || c.statement.text !== f.text) continue
      const visible = (id) => allowed.has(id) && !allowed.get(id).expired
      const intact = p.fragments.every((x) => !x.alignment || visible(x.alignment))
      const lead = intact && p.lead?.claims.every(visible) ? p.lead : undefined
      const detached = f.alignment && (!allowed.has(f.alignment) || allowed.get(f.alignment).expired)
      out.push({
        ...c,
        pageKey: detached ? c.entity : p.object,
        pageTitle: detached ? c.objectModel.name : p.title,
        pageRevision: p.id,
        paragraphs: intact ? p.paragraphs?.filter((x) => x.claims.every(visible)) : [],
        fallback: p.fallback,
        lead: detached ? undefined : lead,
      })
    }
  return out
}

// Name and index channels only schedule checks. They never authorize a join.
export function verificationPlans(profiles, binding, offset = 0) {
  const targets = new Map()
  for (const e of profiles) {
    const parts = e.asset.split('.').pop().toLowerCase().split('_')
    if (e.data.primaryKey?.length !== 1) continue
    for (let i = 0; i < parts.length; i++) {
      const suffix = parts.slice(i).join('_').replace(/s$/, '')
      if (!targets.has(suffix)) targets.set(suffix, [])
      targets.get(suffix).push(e)
    }
  }
  const plans = new Map()
  function add(op, e, keys, t, other) {
    const plan = { op, left: { ref: e.id, keys }, ...(t ? { right: { ref: t.id, keys: other } } : {}) }
    plans.set(digest(plan), plan)
  }
  for (const e of profiles) {
    if (e.sourceType === 'mysql') {
      const fields = e.data.fields.map((f) => f.path)
      for (const total of fields.filter((f) => /^total_/.test(f))) {
        const parts = fields.filter((f) => f !== total && f.endsWith(total.slice(5)) && !/^total_/.test(f))
        if (parts.length === 2) add('equation', e, [total, ...parts])
      }
    }
    for (const fk of e.data.foreignKeys ?? []) {
      const target = profiles.find(
        (p) => p.asset === fk.refTable || p.asset === e.asset.split('.')[0] + '.' + fk.refTable,
      )
      if (target && fk.columns?.length && fk.columns.length === fk.refColumns?.length)
        add('measure', e, fk.columns, target, fk.refColumns)
    }
    for (const f of e.data.fields) {
      const k = f.path
      if (/password|secret|token|credential|email|phone|mobile|身份证|密码|手机|密钥/i.test(k)) continue
      const keyWords = words(k)
      if (keyWords.length > 1 && keyWords.at(-1) === 'id') {
        const names = targets.get(keyWords.slice(0, -1).join('_')) ?? []
        if (names.length === 1 && names[0] !== e) add('measure', e, [k], names[0], names[0].data.primaryKey)
      }
      if (f.arrays) {
        add('array', e, [k])
        continue
      }
      if (!classifyField(e, f, []).priority || e.data.exact?.some((x) => x.field === k && !x.missing)) continue
      const code = /^(status|state|type|enable|deleted|flag)$/.test(words(k).at(-1))
      add(code && binding.domain ? 'domain' : 'presence', e, [k])
    }
  }
  const items = [...plans.values()].sort((a, b) => Number(b.op === 'measure') - Number(a.op === 'measure'))
  const start = offset % Math.max(1, items.length)
  return [...items.slice(start), ...items.slice(0, start)]
}

// Object inventory is separate from page layout and from any particular sentence.
// Keep revision references per claim for permission-aware projections.
export function buildInventory(owner, claims, endpoints) {
  const objects = new Map()
  for (const c of claims) {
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
