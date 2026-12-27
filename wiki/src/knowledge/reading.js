import { check } from '@local/contracts'
import { GLOBAL, pages } from './publication.js'
import { projectBook } from './ontology.js'
import { refsValid } from './audit.js'

export function stillSupported(c, s, r) {
  return (
    refsValid(c, s.grants) &&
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
export function usable(c, s, r = c?.owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === c?.owner)) {
  return stillSupported(c, s, r) && stamped(c, r).expires > Date.now()
}
export function createReader({ db, snapshot, stable }) {
  async function view({
    owner = GLOBAL,
    version,
    expectedVersion,
    query = '',
    inferences = false,
    currentOnly = false,
  } = {}) {
    const s = await snapshot()
    const latest = owner === GLOBAL ? s.global : s.locals.find((r) => r.owner === owner)
    check(!expectedVersion || latest?.id === expectedVersion, '当前版本已更新，请重新读取')
    const r = version ? await db.get('release', version) : latest
    if (!r) return { pages: [], relations: [], version: null }
    check(r.owner === owner, 'wrong release')
    const history = !!version
    const claims = []
    for (const raw of await db.many('claim', r.members)) {
      if (!refsValid(raw, s.grants) || (!history && !stillSupported(raw, s, r))) continue
      const c = stamped(raw, r)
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
      if (endpoint && readable.has(endpoint.claim)) {
        c.target = endpoint.entity
        c.targetName = endpoint.name
      }
    }
    const book = await db.get('book', r.book)
    const projected = projectBook(claims, await db.many('page_rev', book.pages))
    if (!history && !currentOnly) {
      for (const past of r.past ?? []) {
        const old = await db.get('release', past.version)
        const c = stamped(await db.get('claim', past.id), old)
        if (!old?.members.includes(c?.id) || !stillSupported(c, s, old) || c.expires > Date.now()) continue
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
      const live = (await db.many('claim', s.global.members)).filter((c) => c && usable(c, s, s.global))
      const targets = new Set(live.map((c) => c.id))
      const edges = live
        .filter((c) => c.owner === GLOBAL && c.deps.some((d) => current.has(d)))
        .map((c) => {
          const endpoint = s.global.endpoints?.[c.id]
          const resolved = targets.has(endpoint?.claim)
          return {
            ...c,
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
    await stable(s)
    return {
      version: r.id,
      at: r.at,
      history: !!history,
      pages: pages(projected, query, inferences),
      expired: projected.filter((c) => c.expired).length,
      nextExpiry: Math.min(...claims.filter((c) => !c.expired).map((c) => c.expires), Number.MAX_SAFE_INTEGER),
      relations,
      global: s.global?.id,
      globalAt: s.global?.at,
      relationsCurrent:
        owner === GLOBAL || !s.global ? true : s.global.input?.[owner] === r.id,
      limited: r.members.length - claims.length,
    }
  }
  async function explain(owner, version, id) {
    const r = await db.get('release', version)
    check(r?.owner === owner && r.members.includes(id), 'claim not in release')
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
    return {
      claim: c,
      ontology,
      version,
      run: r.run,
      active:
        usable(c, s, r) && (owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === owner))?.id === r.id,
      evidence,
    }
  }

  return { view, explain }
}
