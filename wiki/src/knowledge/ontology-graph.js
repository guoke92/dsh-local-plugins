import { digest } from './database.js'

// Physical identity is scoped to one binding and schema generation. A field
// named "a.b" is not the child b of a, and an array element is a separate node.
export const assetIdentity = (owner, asset, generation) => digest([owner, asset, generation])
export const fieldIdentity = (asset, f) => digest([asset, f.steps ?? f.path])

export function physicalAsset(e) {
  const id = assetIdentity(e.owner, e.asset, e.data.generation)
  const field = (f) => ({ id: fieldIdentity(id, f), path: f.path, steps: f.steps })
  return {
    id,
    owner: e.owner,
    asset: e.asset,
    ref: e.id,
    sourceType: e.sourceType,
    fields: e.data.fields.map(field),
    primaryKey: e.data.primaryKey,
    foreignKeys: e.data.foreignKeys,
    structural: (e.data.structure?.structural ?? []).map(field),
  }
}

export function claimSection(s, interpreted) {
  if (!interpreted && s.fact && s.predicate === 'describes') return 'technical'
  if (s.section) return s.section
  if (s.object) return 'relation'
  if (s.type === 'metric') return 'metric'
  if (s.type === 'rule' || s.predicate === 'defines') return 'rule'
  if (s.nature === 'observed' && /^\w+\.\w+/.test(s.subject)) return 'technical'
  return 'overview'
}

// A claim ID is not an object registration. Accept an independently
// confirmed handle, its reviewed continuation, or a standalone definition.
// An observation of one property cannot introduce its own business entity.
export function definesObject({ statement: s, objectModel: m, review, interpreted, expired }) {
  if (expired || m?.role === 'asset' || claimSection(s, interpreted) === 'technical') return false
  if (!s.concept || !m?.domain?.grain || s.nature === 'inferred' || review?.confirmObject === false)
    return false
  return (
    review?.confirmObject === true ||
    !!s.sourceClaim ||
    (!s.fact &&
      !s.object &&
      ((!m.attribute && s.section === 'overview') ||
        (s.type === m.role && (!m.attribute || !!m.domain.identity || m.domain.keys?.length > 0))))
  )
}

export function explainsAsset(c, ref) {
  return (
    definesObject(c) &&
    c.objectModel.anchor === ref &&
    c.objectModel.mappings.some((m) => m.ref === ref) &&
    (!c.statement.fact || c.statement.section === 'overview' || c.review?.confirmObject === true)
  )
}

// Build after filtering permissions, time and decisions. Edges point back to
// their own assertion; a shared physical node never implies business identity.
export function ontologyGraph(assets, facts, rules = []) {
  const nodes = new Map(),
    edges = [],
    paths = new Map(),
    byRef = new Map()
  for (const a of assets) {
    if (a.expired || !a.id) continue
    const kind = a.sourceType === 'mongodb' ? 'collection' : 'table'
    const node = { id: a.id, kind, name: a.asset, ref: a.ref, owner: a.owner }
    nodes.set(a.id, node)
    byRef.set(a.ref, a)
    const fields = new Map(a.fields.map((f) => [f.path, f.id]))
    paths.set(a.ref, fields)
    if (a.primaryKey?.length && a.primaryKey.every((k) => fields.has(k)))
      node.primaryKey = a.primaryKey.map((k) => fields.get(k))
    const all = [...a.fields, ...(a.structural ?? [])]
    const steps = new Map(all.filter((f) => f.steps).map((f) => [JSON.stringify(f.steps), f.id]))
    for (const f of all) {
      const element = f.steps?.at(-1) === null
      const parent = f.steps?.length > 1 ? steps.get(JSON.stringify(f.steps.slice(0, -1))) : undefined
      const name =
        f.steps
          ?.map((k, i) =>
            k === null
              ? '[]'
              : (i ? '.' : '') + (!k || k.includes('.') || k.includes('[') ? JSON.stringify(k) : k),
          )
          .join('') ?? f.path
      const domains = (f.checks ?? [])
        .filter((x) => x.kind === 'domain' && !x.truncated && x.values)
        .map((x) => x.ref)
      nodes.set(f.id, {
        ...(domains.length ? { domains } : {}),
        id: f.id,
        kind: element ? 'element' : 'field',
        name,
        ref: a.ref,
        asset: a.id,
        parent: parent ?? a.id,
        structural: fields.get(f.path) !== f.id || undefined,
      })
    }
  }
  // A composite FK is a single ordered constraint. Never link to an
  // unselected table or resolve a table name on a different binding.
  const tables = new Map()
  for (const a of byRef.values()) {
    if (a.sourceType !== 'mysql') continue
    const key = JSON.stringify([a.owner, a.asset])
    tables.set(key, tables.has(key) ? null : a)
  }
  for (const a of byRef.values()) {
    if (a.sourceType !== 'mysql') continue
    for (const [ordinal, fk] of (a.foreignKeys ?? []).entries()) {
      if (!fk.refTable || !fk.columns?.length || fk.columns.length !== fk.refColumns?.length) continue
      const name = fk.refTable.includes('.')
        ? fk.refTable
        : a.asset.slice(0, a.asset.lastIndexOf('.') + 1) + fk.refTable
      const target = tables.get(JSON.stringify([a.owner, name]))
      if (!target) continue
      const fields = fk.columns.map((k) => paths.get(a.ref).get(k))
      const targetFields = fk.refColumns.map((k) => paths.get(target.ref).get(k))
      if (fields.every(Boolean) && targetFields.every(Boolean))
        edges.push({
          kind: 'foreignKey',
          ordinal,
          source: a.id,
          target: target.id,
          fields,
          targetFields,
          ref: a.ref,
        })
    }
  }
  // A comparison records the two exact ordered tuples and the scope of a
  // published measurement. Its authorizations stay on the individual rule.
  for (const r of rules) {
    if (!r.sides || r.ends.length !== 2) continue
    const [left, right] = r.ends
    const source = byRef.get(left.ref),
      target = byRef.get(right.ref)
    if (!source || !target || !left.keys.length || left.keys.length !== right.keys.length) continue
    const fields = left.keys.map((k) => paths.get(left.ref).get(k))
    const targetFields = right.keys.map((k) => paths.get(right.ref).get(k))
    if (fields.every(Boolean) && targetFields.every(Boolean))
      edges.push({
        kind: 'comparison',
        source: source.id,
        target: target.id,
        fields,
        targetFields,
        rule: r.id,
        ref: r.ref,
      })
  }
  const unique = new Map(facts.filter((x) => !x.expired && x.nature !== 'inferred').map((x) => [x.id, x]))
  for (const x of unique.values()) {
    if (
      !x.definesObject ||
      !x.entity ||
      !x.model ||
      x.model.role === 'asset' ||
      x.section === 'technical' ||
      nodes.has(x.entity)
    )
      continue
    nodes.set(x.entity, { id: x.entity, kind: x.model.role, name: x.model.name, owner: x.owner, claims: [] })
  }
  for (const x of unique.values()) {
    if (!nodes.get(x.entity)?.claims || !x.model || x.model.role === 'asset' || x.section === 'technical')
      continue
    nodes.get(x.entity).claims.push(x.id)
  }
  for (const x of unique.values()) {
    const source = x.section !== 'technical' && nodes.get(x.entity)?.claims ? x.entity : undefined
    for (const m of x.model?.mappings ?? []) {
      const a = byRef.get(m.ref)
      if (!a) continue
      const fields = m.paths.map((k) => paths.get(m.ref).get(k)).filter(Boolean)
      edges.push({ kind: 'mapping', source, target: a.id, fields, claim: x.id, condition: m.condition })
    }
    if (source && nodes.get(x.target)?.claims && x.section !== 'technical')
      edges.push({ kind: 'relation', source, target: x.target, claim: x.id, predicate: x.predicate })
  }
  return { nodes: [...nodes.values()], edges }
}

// Reading paths are an index over the current projection. A heading never
// creates an object, establishes identity, or grants a join across bindings.
export function wikiHierarchy(pages, graph) {
  const sections = new Map()
  const anchors = new Map()
  const remaining = new Set(graph.nodes.filter((n) => !n.parent).map((n) => n.id))
  function link(claim, id) {
    if (!anchors.has(claim)) anchors.set(claim, new Set())
    anchors.get(claim).add(id)
  }
  for (const node of graph.nodes) for (const claim of node.claims ?? []) link(claim, node.id)
  for (const e of graph.edges) {
    if (e.kind === 'relation' || e.kind === 'mapping') link(e.claim, e.target)
  }
  const entries = pages.map((page) => {
    const facts = page.facts.filter((c) => !c.expired && c.nature !== 'inferred')
    const nodes = new Set()
    const hasPlacement = facts.some((c) => c.section !== 'technical' && c.modulePath?.length)
    let path
    for (const c of facts) {
      for (const id of anchors.get(c.id) ?? []) {
        nodes.add(id)
        remaining.delete(id)
      }
      if (c.section === 'technical') continue
      const parts = hasPlacement ? c.modulePath : c.model?.domain?.area?.trim().split(/\s+>\s+/)
      if (!parts?.[0] || parts.length > 4) continue
      // A chapter spanning several processes belongs at their common
      // ancestor. Don't silently assign it to the first named process.
      if (!path) path = parts.slice()
      else {
        let i = 0
        while (i < path.length && path[i] === parts[i]) i++
        path.length = i
      }
    }
    let parent = null
    for (const title of path ?? []) {
      const id = digest(['wiki-section', parent, title])
      if (!sections.has(id)) sections.set(id, { id, parent, title })
      parent = id
    }
    return { page: page.id, parent, nodes: [...nodes] }
  })
  return { sections: [...sections.values()], entries, unmapped: [...remaining] }
}
