import { analyzePlan } from './analysis.js'
import { closure, restrictions } from './quality.js'
import { digest } from './database.js'
import { projectEdition } from './edition.js'
import { check } from '@local/contracts'
import { GLOBAL, pages } from './publication.js'
import { projectBook } from './ontology.js'
import { invalidation } from './validity.js'
import { refsValid } from './audit.js'

function currentRestrictions(records, s, r) {
  const denied = [...Object.entries(s.localDenied ?? {}), ...Object.entries(r.quality?.denied ?? {})]
  return restrictions(
    records.filter(Boolean),
    denied.flatMap(([id, ps]) => ps.map((purpose) => ({ kind: 'unsafe', id, purpose }))),
    r.endpoints ?? {},
  )
}

export function stillSupported(c, s, r) {
  return (
    refsValid(c, s.grants) &&
    !c.deps.some((id) => s.rejected?.has(id)) &&
    !invalidation(c, s, r) &&
    (c.owner === GLOBAL || s.localClaims.has(c.id)) &&
    (r?.lineage?.[c.id] ?? []).every((id) => s.localClaims.has(id)) &&
    (c.statement.dependsOn ?? []).every(
      (id) => r?.members.includes(id) && (s.localClaims.has(id) || s.global?.members.includes(id)),
    ) &&
    c.deps.every(
      (id) =>
        s.localProof.has(id) ||
        r?.cross.includes(id) ||
        r?.supplements?.some((x) => x.id === id && x.deps.every((d) => s.localProof.has(d))),
    )
  )
}
export function stamped(c, r) {
  if (!c || !r) return c
  const times = c.deps.map((id) => r.observations?.[id])
  if (!times.every(Boolean)) return c
  const measurements = times.filter((t) => t.measured)
  return {
    ...c,
    expires: c.revisionBound ? Number.MAX_SAFE_INTEGER : Math.min(...times.map((t) => t.expires)),
    observedAt: (measurements.length ? measurements : times).map((t) => t.at).sort()[0],
    observedThrough: times
      .map((t) => t.at)
      .sort()
      .at(-1),
  }
}
export function usable(
  c,
  s,
  r = c?.owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === c?.owner),
) {
  return !r?.quality?.denied?.[c?.id]?.length && stillSupported(c, s, r) && stamped(c, r).expires > Date.now()
}
export function createReader({ db, snapshot, stable }) {
  async function view(
    {
      owner = GLOBAL,
      version,
      expectedVersion,
      query = '',
      inferences = false,
      currentOnly = false,
      includeCatalog = false,
      includeResults = false,
      expectedSnapshot,
    } = {},
    certified = false,
  ) {
    const s = await snapshot()
    const latest = owner === GLOBAL ? s.global : s.locals.find((r) => r.owner === owner)
    check(!expectedVersion || latest?.id === expectedVersion, '当前版本已更新，请重新读取')
    let r = version ? await db.get('release', version) : latest
    if (certified) {
      check(latest && !version && expectedVersion === latest.id, '请刷新后选择已审版本')
      const current = new Set(latest.members),
        proofs = new Set(latest.evidence)
      const active = new Map(s.locals.map((x) => [x.owner, x.id]))
      while (r) {
        check(r.owner === owner, 'wrong release')
        if (
          r.quality?.state === 'passed' &&
          !r.unfinished &&
          !r.rollback &&
          (owner !== GLOBAL ||
            Object.entries(r.input).every(([binding, id]) => active.get(binding) === id)) &&
          r.members.every(
            (id) => current.has(id) && !latest.quality?.denied?.[id]?.length && !s.localDenied?.[id]?.length,
          ) &&
          r.evidence.every(
            (id) => proofs.has(id) && !s.rejected.has(id) && r.observations[id]?.expires > Date.now(),
          )
        )
          break
        r = r.parent ? await db.get('release', r.parent) : null
      }
      check(r, '当前范围内没有仍然有效的整版达标版本')
    }
    if (!r) return { pages: [], relations: [], version: null }
    check(r.owner === owner, 'wrong release')
    check(!currentOnly || r.id === latest?.id, '当前版本已更新，请重新读取')
    const history = !!version && !currentOnly
    const claims = [],
      affected = []
    const excluded = new Set(r.excluded ?? [])
    const records = await db.many('claim', [...r.members, ...excluded])
    const effectiveDenied = currentRestrictions(records, s, r)
    const allowed = closure(
      records,
      (c) =>
        !excluded.has(c.id) &&
        stillSupported(c, s, r) &&
        stamped(c, r).expires > Date.now() &&
        !effectiveDenied[c.id]?.includes('*'),
    )
    if (certified) check(allowed.size === r.members.length, '已审版本的依赖不再有效')
    for (const raw of records) {
      if (!refsValid(raw, s.grants)) continue
      const event = invalidation(raw, s, r)
      const supported =
        !excluded.has(raw.id) &&
        stillSupported(raw, s, r) &&
        (allowed.has(raw.id) || stamped(raw, r).expires <= Date.now())
      if (!supported && !currentOnly && !query) {
        affected.push({
          id: raw.id,
          text: raw.statement.text,
          version: r.id,
          state: event ? 'invalid' : 'pending',
          at: event?.at,
          source: event?.owner,
          correction: event?.after,
          sourceVersion: event?.version,
          refs: event?.refs,
          reason:
            event?.reason ??
            (raw.deps.some((id) => s.rejected?.has(id))
              ? '原工单的条件或数组粒度无效，需重新采集'
              : '当前证据或必要依赖已变化，需重新核验'),
        })
      }
      if (!history && !supported) continue
      const c = { ...stamped(raw, r) }
      const denied = effectiveDenied[c.id] ?? []
      if (denied?.length || history) {
        c.purposes =
          history || denied.includes('*') ? [] : (c.purposes ?? []).filter((p) => !denied.includes(p))
        c.uses = c.uses.filter((u) => u !== 'query')
        c.guidance = undefined
      }
      c.expired = !history && c.expires <= Date.now()
      if (c.expired && (currentOnly || c.statement.nature === 'inferred')) continue
      if (history || c.expired || !s.bindings.some((b) => b.id === c.owner && b.allowQuery))
        c.uses = c.uses.filter((u) => u !== 'query')
      claims.push(c)
    }
    const readable = new Set(claims.filter((c) => !c.expired).map((c) => c.id))
    for (const c of claims) {
      const endpoint = r.endpoints?.[c.id]
      c.target = undefined
      if (
        c.statement.object &&
        (!endpoint || !readable.has(endpoint.claim) || !readable.has(endpoint.source))
      ) {
        c.purposes = []
        c.guidance = undefined
        c.uses = c.uses.filter((u) => u !== 'query')
      }
      if (endpoint && readable.has(endpoint.claim) && readable.has(endpoint.source)) {
        c.target = endpoint.entity
        c.targetName = endpoint.name
      }
    }
    const book = await db.get('book', r.book)
    const projected = projectBook(claims, await db.many('page_rev', book.pages))
    if (history)
      for (const c of claims.filter((x) => excluded.has(x.id)))
        projected.push({ ...c, uses: [], purposes: [], pageKey: c.entity, pageTitle: c.objectModel.name })
    const pastSources = new Map()
    if (!history && !currentOnly) {
      for (const past of r.past ?? []) {
        const old = await db.get('release', past.version)
        const c = stamped(await db.get('claim', past.id), old)
        if (!old?.members.includes(c?.id) || !stillSupported(c, s, old) || c.expires > Date.now()) continue
        if (includeCatalog && old.edition && !pastSources.has(old.id)) {
          const previous = await db.get('edition', old.edition)
          pastSources.set(
            old.id,
            previous.sources
              .filter((e) => refsValid(e, s.grants))
              .map(({ grants, details, ...e }) => ({
                ...e,
                pastVersion: old.id,
                expired: true,
                at: old.observations[e.ref]?.at,
                expires: old.observations[e.ref]?.expires,
              })),
          )
        }
        projected.push({
          ...c,
          uses: [],
          expired: true,
          pastVersion: old.id,
          pageKey: past.pageKey,
          pageTitle: past.title,
        })
      }
    }
    const relations = []
    if (!history && owner !== GLOBAL && s.global) {
      const current = new Set(r.evidence)
      const records = await db.many('claim', s.global.members)
      const denied = currentRestrictions(records, s, s.global)
      const validIds = closure(
        records,
        (c) =>
          stillSupported(c, s, s.global) &&
          stamped(c, s.global).expires > Date.now() &&
          !denied[c.id]?.includes('*'),
      )
      const live = records.filter((c) => validIds.has(c?.id))
      const targets = new Set(live.map((c) => c.id))
      const edges = live
        .filter((c) => c.owner === GLOBAL && c.deps.some((d) => current.has(d)))
        .map((c) => {
          const endpoint = s.global.endpoints?.[c.id]
          const resolved = targets.has(endpoint?.claim) && targets.has(endpoint?.source)
          return {
            ...c,
            purposes: (c.purposes ?? []).filter((p) => !denied[c.id]?.includes(p)),
            ...(!resolved && c.statement.object
              ? { purposes: [], guidance: undefined, uses: c.uses.filter((u) => u !== 'query') }
              : {}),
            target: resolved ? endpoint.entity : undefined,
            targetName: resolved ? endpoint.name : undefined,
          }
        })
      relations.push(
        ...pages(
          edges.map((c) => stamped(c, s.global)),
          query,
          inferences,
        ),
      )
    }
    const overview = (book.overview ?? [])
      .flatMap((chapter) => [chapter.lead, ...chapter.paragraphs])
      .filter((p) => p && p.claims.every((id) => readable.has(id)))
    const content = pages(projected, query, inferences)
    const stampTime = Date.now()
    const snapshotId = digest([
      owner,
      inferences,
      r.id,
      s.locals
        .filter((x) => x.owner === owner || (owner === GLOBAL && r.input?.[x.owner]))
        .map((x) => [x.id, x.quality?.denied]),
      latest?.quality?.denied,
      ...s.bindings
        .filter((b) => (owner === GLOBAL ? r.input?.[b.id] : b.id === owner))
        .map((b) => b.rev)
        .sort(),
      r.evidence.filter((id) => r.observations[id]?.expires <= stampTime),
      ...r.evidence.filter((id) => s.localProof.has(id)).sort(),
      claims.filter((x) => !x.expired).map((x) => x.id),
    ])
    check(!expectedSnapshot || snapshotId === expectedSnapshot, '知识范围、版本或时效已变化，请重新读取')
    let catalog
    if (includeCatalog && !history && r.edition) {
      const edition = await db.get('edition', r.edition)
      const extra = new Set(
        (r.supplements ?? []).filter((x) => x.deps.every((id) => s.localProof.has(id))).map((x) => x.id),
      )
      const visible = new Set(
        r.evidence.filter((id) => s.localProof.has(id) || extra.has(id) || r.cross.includes(id)),
      )
      for (const id of s.rejected ?? []) visible.delete(id)
      for (const e of edition.sources) if (!refsValid(e, s.grants)) visible.delete(e.ref)
      for (const e of edition.sources) if (!e.deps.every((id) => visible.has(id))) visible.delete(e.ref)
      catalog = projectEdition(edition, r, visible, content, stampTime)
      if (includeResults && owner !== GLOBAL && !query && !version) {
        const ids = catalog.sources
          .filter(
            (s) => s.profile && !s.expired && s.deps.every((id) => r.observations[id]?.expires > stampTime),
          )
          .map((s) => s.ref)
        catalog.results = projectResults(catalog, await db.many('evidence', ids))
      }
      const recheck = new Set(
        edition.sources
          .filter((e) => s.rejected?.has(e.ref))
          .flatMap((e) => e.deps)
          .filter((id) => visible.has(id)),
      )
      for (const ref of recheck)
        catalog.issues.push({ ref, reason: '旧版工单的筛选条件或数组粒度无效，已隔离相关测量，需重新采集' })
      catalog.coverage.gaps = catalog.issues.length
      const past = content.flatMap((p) => p.past)
      for (const [version, entries] of pastSources) {
        const refs = new Set(past.filter((x) => x.pastVersion === version).flatMap((x) => x.refs))
        catalog.sources.push(...entries.filter((e) => refs.has(e.ref)))
      }
    }
    await stable(s, owner, r)
    return {
      snapshotId,
      inferences,
      quality: r.quality
        ? {
            state:
              history || affected.length || claims.some((c) => c.expired) || allowed.size !== r.members.length
                ? 'stale'
                : r.quality.state,
            completeness: r.quality.completeness,
            issues: r.quality.issues.length,
            unknown: r.quality.unknown,
            missing: r.quality.missingOverview.length,
          }
        : undefined,
      overview,
      ...(catalog ? { catalog } : {}),
      affected,
      version: r.id,
      at: r.at,
      history: !!history,
      pages: content,
      expired: projected.filter((c) => c.expired).length,
      nextExpiry: Math.min(
        ...claims.filter((c) => !c.expired).map((c) => c.expires),
        ...Object.values(r.observations)
          .map((x) => x.expires)
          .filter((t) => t > stampTime),
        Number.MAX_SAFE_INTEGER,
      ),
      relations,
      global: s.global?.id,
      globalAt: s.global?.at,
      relationsCurrent: owner === GLOBAL || !s.global ? true : s.global.input?.[owner] === r.id,
      limited: r.members.length - claims.filter((x) => !excluded.has(x.id)).length,
      stage: r.stage,
      sequence: r.sequence,
      unfinished: r.unfinished,
    }
  }
  async function explain(owner, version, id) {
    const r = await db.get('release', version)
    check(r?.owner === owner && (r.members.includes(id) || r.excluded?.includes(id)), 'claim not in release')
    const s = await snapshot()
    const c = stamped(await db.get('claim', id), r)
    check(refsValid(c, s.grants), 'access denied')
    const evidence = (await db.many('evidence', c.deps)).map((e) => ({
      ...e,
      observation: r.observations?.[e.id],
    }))
    const ontology = {
      objectRevision: r.objects?.[c.entity],
      concept: await db.get('concept_rev', c.revisions.concept),
      identity: await db.get('identity_rev', c.revisions.identity),
      mappings: await db.many('mapping_rev', c.revisions.mappings),
      properties: await db.many('property_rev', c.revisions.properties),
      assertion: await db.get('assertion', c.revisions.assertion),
      decision: await db.get('decision', c.revisions.decision),
      relation: c.revisions.relation
        ? await db.get(
            ['sameConcept', 'sameAs', 'conflictsWith'].includes(c.statement.predicate)
              ? 'alignment_rev'
              : 'relation_rev',
            c.revisions.relation,
          )
        : undefined,
    }
    await stable(s)
    const active =
      r.members.includes(id) &&
      usable(c, s, r) &&
      (owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === owner))?.id === r.id
    const authorized = active && s.bindings.some((b) => b.id === c.owner && b.allowQuery)
    return {
      claim: authorized ? c : { ...c, uses: c.uses.filter((u) => u !== 'query') },
      invalidation: invalidation(c, s, r),
      ontology,
      version,
      run: r.run,
      active,
      evidence,
    }
  }

  return { view, explain, verifiedView: (args) => view(args, true) }
}

// Reader-only projection. Never return model hypotheses, condition literals,
// draft findings, raw values or a receipt from outside the current edition.
export function projectResults(catalog, evidence) {
  const active = new Set(catalog.sources.filter((s) => !s.expired).map((s) => s.ref))
  const fields = new Map(
    catalog.assets.filter((a) => !a.expired).map((a) => [a.ref, new Set(a.fields.map((f) => f.path))]),
  )
  const counters = [
    'population',
    'rows',
    'eligible',
    'checked',
    'matched',
    'violations',
    'unknown',
    'filtered',
    'selected',
    'read',
    'nonNull',
    'distinct',
    'duplicates',
    'duplicateGroups',
    'missing',
    'a',
    'b',
    'i',
    'matchedLeft',
    'matchedRight',
    'joinRows',
    'elements',
    'emptyArrays',
    'groups',
    'groupsWithViolations',
  ]
  return evidence.flatMap((e) => {
    if (!e?.plan?.left || e.status || !active.has(e.id) || !e.deps?.every((id) => active.has(id))) return []
    const ends = [e.plan.left, e.plan.right].filter(Boolean)
    if (!ends.every((end) => fields.has(end.ref) && end.keys?.every((k) => fields.get(end.ref).has(k))))
      return []
    const stats = Object.fromEntries(
      counters.filter((k) => Number.isSafeInteger(e.data[k]) && e.data[k] >= 0).map((k) => [k, e.data[k]]),
    )
    return [
      {
        ref: e.id,
        at: e.observation?.at ?? e.at,
        kind: e.data.kind,
        stats,
        terminal: e.data.scope?.terminal,
        check: analysisLabel(e.plan),
        grain: e.data.scope?.grain,
        limited:
          ends.some((x) => !!(x.filter || x.window || x.latest)) ||
          e.plan.steps?.some((x) => x.op === 'filter') ||
          false,
        ends: ends.map(({ ref, keys, expand, reducer }) => ({ ref, keys, expand, reducer })),
      },
    ]
  })
}

// Describe the verified predicate, not the proposed explanation. Replace
// arbitrary projection aliases with numbered variables and omit all literals.
function analysisLabel(plan) {
  if (plan.op !== 'analyze') return
  try {
    analyzePlan(structuredClone(plan))
  } catch {
    return
  }
  const aliases = new Map()
  const field = (k) => aliases.get(k) ?? k
  const expr = (x) => {
    if (typeof x === 'string') return field(x)
    const binary = {
      eq: '=',
      ne: '≠',
      gt: '>',
      gte: '≥',
      lt: '<',
      lte: '≤',
      and: '且',
      or: '或',
      add: '+',
      sub: '−',
      mul: '×',
      div: '÷',
    }
    if (binary[x.op]) {
      const [a, b] = x.args ?? [x.left, x.right]
      return '(' + expr(a) + ' ' + binary[x.op] + ' ' + expr(b) + ')'
    }
    if (x.args) return x.op + '(' + x.args.map(expr).join(', ') + ')'
    return x.op + '(' + [field(x.field), x.kind].filter(Boolean).join(', ') + ')'
  }
  const line = []
  for (const s of plan.steps) {
    if (s.op === 'partition')
      line.push(
        '分组 ' +
          (s.by.map(field).join(' + ') || '全体') +
          (s.orderBy?.length ? '，排序 ' + s.orderBy.map(field).join(' → ') : ''),
      )
    if (s.op === 'filter') line.push('筛选 ' + expr(s.condition))
    if (s.op === 'derive' || s.op === 'lookup') {
      const label = '@' + (aliases.size + 1)
      line.push(
        label +
          ' = ' +
          (s.op === 'lookup'
            ? '关联 ' +
              s.by.join('+') +
              ' ↔ ' +
              s.keys.join('+') +
              ' ' +
              s.reduce +
              '(' +
              (s.field ?? '') +
              ')'
            : expr(s.expression)),
      )
      aliases.set(s.as, label)
    }
    if (s.op === 'verify') line.push(expr(s.condition))
    if (s.op === 'describe') line.push(field(s.field))
  }
  return line.join(' · ')
}
