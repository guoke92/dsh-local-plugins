import { definesObject } from './ontology-graph.js'
import { check, knowledgeRoles } from '@local/contracts'
import { redact } from './evidence.js'

// A proposed focus is local to a mission. It can never issue an entity ID,
// authorize a join, or be used as an input to publication.
export function missionFocus(f, refs, profiles, approved) {
  check(f && typeof f === 'object' && !Array.isArray(f) && refs.includes(f.ref), '对象锚点必须属于当前任务')
  if (f.claim) {
    const c = approved.get(f.claim)
    check(
      c && c.statement.nature !== 'inferred' && c.objectModel.anchor === f.ref && c.entity,
      '请选择同一锚点的已审对象修订',
    )
    return { ref: f.ref, claim: c.id, entity: c.entity }
  }
  const { ref, objectKey, name, role, grain, keys = [] } = f
  check(
    [objectKey, name, grain].every(
      (t) => typeof t === 'string' && t.trim() && t.length <= 160 && redact(t) === t,
    ) && knowledgeRoles.includes(role),
    '候选对象需要 objectKey、名称、角色和粒度',
  )
  const fields = profiles.get(ref)?.data.fields
  check(
    Array.isArray(keys) &&
      keys.length <= 16 &&
      new Set(keys).size === keys.length &&
      keys.every((k) => fields?.some((x) => x.path === k)),
    '待验证的身份键必须来自对象锚点',
  )
  return { ref, objectKey, name, role, grain, keys }
}

// Always rebuild from the currently readable approved revisions. Distinct
// identities sharing a spelling, physical table or topic stay separate.
export function objectWorkspace(known, evidence) {
  const objects = new Map()
  const available = known.filter((c) =>
    c.deps.every((id) => {
      const e = evidence.get(id)
      return e && !e.status && !(e.expires <= Date.now())
    }),
  )
  const registered = new Map()
  for (const c of available) if (definesObject(c) && !registered.has(c.entity)) registered.set(c.entity, c)
  for (const c of available) {
    if (!registered.has(c.entity)) continue
    const { statement: s, objectModel: m, entity } = c
    if (!entity || !m?.anchor || !s.concept || s.nature === 'inferred' || s.predicate === 'sameConcept')
      continue
    if (s.fact && !c.interpreted && s.predicate !== 'identifies') continue
    const definition = registered.get(entity)
    const canonical = definition.objectModel
    const obj = objects.get(entity) ?? {
      entity,
      ref: canonical.anchor,
      name: canonical.name,
      role: canonical.role,
      grain: canonical.domain?.grain,
      keys: canonical.domain?.keys,
      claim: definition.id,
      topics: [],
      modules: [],
      claims: [],
      attributes: [],
      links: [],
      rules: [],
      processes: [],
      limits: [],
    }
    obj.claims.push(c.id)
    for (const title of s.topics?.map((t) => t.title) ?? [s.topic])
      if (title && !obj.topics.includes(title)) obj.topics.push(title)
    const paths = (s.topics ?? []).filter((t) => c.review?.topics && t.path).map((t) => t.path.join(' > '))
    for (const name of [...paths, m.domain?.area])
      if (name && !obj.modules.includes(name)) obj.modules.push(name)
    if (m.attribute) obj.attributes.push({ claim: c.id, name: m.attribute })
    if (s.object || s.right) obj.links.push({ claim: c.id, predicate: s.predicate, target: c.target })
    if (s.type === 'rule' || s.formula) obj.rules.push(c.id)
    if (s.process) obj.processes.push(c.id)
    if (s.section === 'exception' || (s.exceptions && s.exceptions !== '无')) obj.limits.push(c.id)
    objects.set(entity, obj)
  }
  return [...objects.values()]
}

export function objectBrief({ claims, attributes, links, rules, processes, limits, topics, ...o }) {
  return {
    ...o,
    topics: topics.slice(0, 3),
    modules: o.modules?.slice(0, 3),
    attributes: attributes.slice(0, 5).map((a) => a.name),
    claims: claims.length,
    links: links.length,
    neighbors: links.filter((l) => l.target).slice(0, 6),
    rules: rules.length,
    processes: processes.length,
    limits: limits.length,
  }
}

export function addressesFocus(c, task) {
  const f = task.focus
  if (!f) return true
  if (c.statement.nature === 'inferred' || c.objectModel.anchor !== f.ref) return false
  // A revised interpretation can supersede a proposed identity. Only the
  // independent reviewer can confirm that it actually resolved the task.
  if (c.statement.resolves?.includes(task.key) && c.review?.resolved?.includes(task.key)) return true
  if (!task.fingerprints?.includes(c.review?.fingerprint)) return false
  if (f.claim) return c.entity === f.entity && c.statement.sourceClaim === f.claim
  const m = c.objectModel
  return (
    (c.review?.confirmObject === true || !!c.statement.sourceClaim) &&
    m.objectKey === f.objectKey &&
    m.role === f.role &&
    m.domain?.grain === f.grain &&
    (!f.keys.length || JSON.stringify(f.keys) === JSON.stringify(m.domain.keys))
  )
}
