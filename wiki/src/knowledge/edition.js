import {
  explainsAsset,
  assetIdentity,
  fieldIdentity,
  ontologyGraph,
  wikiHierarchy,
} from './ontology-graph.js'
import { cardinality, policies, purposes } from './relations.js'
import { exactOk } from './precision.js'
import { conditions, conditionLabel } from './assertions.js'
import { hasMappedPath } from './protocol.js'
import { check } from '@local/contracts'
import { digest, record } from './database.js'
import { redact } from './evidence.js'
import { restricted } from './comparison.js'

const pick = (row, keys) =>
  Object.fromEntries(keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]))
const fieldKeys = [
  'path',
  'definition',
  'basicComplete',
  'minLength',
  'maxLength',
  'declared',
  'nullable',
  'ordinal',
  'comment',
  'defaultValue',
  'collation',
  'types',
  'bsonTypes',
  'arrays',
  'arrayParent',
  'grain',
  'steps',
  'documents',
  'eligible',
  'missing',
  'nulls',
  'occurrences',
  'elements',
  'emptyArrays',
  'elementTypes',
]
const counts = [
  'rows',
  'nonNull',
  'distinct',
  'selected',
  'missing',
  'missingCount',
  'nullCount',
  'duplicateGroups',
  'duplicates',
  'i',
  'a',
  'b',
  'matchedLeft',
  'matchedRight',
  'joinRows',
  'checked',
  'violations',
  'emptyArrays',
  'invalidArray',
  'missingParent',
  'invalidParent',
  'incompleteChildren',
  'unknown',
]
const validCount = (n) => Number.isSafeInteger(n) && n >= 0

// A diagnostic example can only use physical names and integer comparisons.
// Never guess a filter value, collation, namespace, time window or business join.
function duplicateExample(side, profile) {
  const parts = profile.asset.split('.')
  if (
    profile.sourceType !== 'mysql' ||
    side.qualified ||
    parts.length !== 2 ||
    ![...parts, ...side.keys].every((k) => /^\w+$/.test(k)) ||
    !side.keys.every((k) =>
      /^(?:tinyint|smallint|mediumint|bigint|int|integer)\b/i.test(
        profile.data.fields.find((f) => f.path === k)?.declared,
      ),
    )
  )
    return
  const quote = (k) => String.fromCharCode(96) + k + String.fromCharCode(96)
  const fields = side.keys.map(quote)
  const keys = fields.join(', ')
  return {
    dialect: 'mysql',
    purpose: '检查非空键组合的重复记录，不代表业务有效性',
    sql:
      'SELECT ' +
      keys +
      ', COUNT(*) AS row_count FROM ' +
      parts.map(quote).join('.') +
      ' WHERE ' +
      fields.map((k) => k + ' IS NOT NULL').join(' AND ') +
      ' GROUP BY ' +
      keys +
      ' HAVING COUNT(*) > 1',
  }
}

// A reviewed edge and a full composite-key observation together justify
// this physical count. Never infer an effective permission or a causal link.
function countExample(rule, rules, assets, items) {
  if (rule.operation !== 'distinct' || rule.ends[0].qualified) return
  const side = rule.ends[0],
    child = assets.find((a) => a.ref === side.ref)
  if (
    !child ||
    !rule.example ||
    side.keys.length !== 2 ||
    child.fields.some((f) => /^tenant_?(id|code)$/i.test(f.path))
  )
    return
  const cases = []
  for (const edge of rules) {
    const [from, to] = edge.ends
    if (
      !to ||
      from.ref !== side.ref ||
      to.ref === from.ref ||
      from.qualified ||
      to.qualified ||
      from.keys.length !== 1 ||
      !side.keys.includes(from.keys[0]) ||
      !edge.stats.i ||
      from.owner !== to.owner
    )
      continue
    const parent = assets.find((a) => a.ref === to.ref)
    if (
      !parent ||
      parent.sourceType !== 'mysql' ||
      parent.primaryKey?.length !== 1 ||
      parent.primaryKey[0] !== to.keys[0] ||
      !/^\w+\.\w+$/.test(parent.asset) ||
      !/^\w+$/.test(to.keys[0]) ||
      parent.fields.some((f) => /^tenant_?(id|code)$/i.test(f.path)) ||
      !/^(?:tinyint|smallint|mediumint|bigint|int|integer)\b/i.test(
        parent.fields.find((f) => f.path === to.keys[0])?.declared,
      )
    )
      continue
    const matching = items.filter((x) => x.target && x.measure === edge.ref && !x.expired)
    if (new Set(matching.map((x) => x.id)).size !== 1) continue
    const claim = matching.find(
      (x) =>
        x.purposes?.includes('aggregate') &&
        x.nature !== 'inferred' &&
        x.target &&
        x.measure === edge.ref &&
        ['references', 'belongsTo'].includes(x.predicate),
    )
    if (!claim) continue
    const other = side.keys.find((k) => k !== from.keys[0])
    if (!other) continue
    const q = (k) => String.fromCharCode(96) + k + String.fromCharCode(96)
    const table = (a) => a.asset.split('.').map(q).join('.')
    const id = 'p.' + q(to.keys[0])
    cases.push({
      dialect: 'mysql',
      claim: claim.id,
      refs: [rule.ref, edge.ref],
      expires: Math.min(rule.expires, edge.expires, claim.expires),
      purpose:
        '按 ' +
        parent.asset +
        ' 的主键统计不同的非空 ' +
        other +
        '，保留零条关联的主记录。仅统计物理关联，不代表业务生效。',
      scope: claim.scope,
      exceptions: claim.exceptions,
      sql:
        'SELECT ' +
        id +
        ', COUNT(DISTINCT l.' +
        q(other) +
        ') AS distinct_count FROM ' +
        table(parent) +
        ' AS p LEFT JOIN ' +
        table(child) +
        ' AS l ON l.' +
        q(from.keys[0]) +
        ' = ' +
        id +
        ' GROUP BY ' +
        id,
    })
  }
  return cases.length ? cases : undefined
}

export function measurementDetails(e) {
  const d = e.data
  if (e.status || !d.field || restricted(d.field)) return
  if (
    d.kind === 'domain' &&
    !d.truncated &&
    validCount(d.rows) &&
    Array.isArray(d.values) &&
    d.values.length <= 500 &&
    d.values.every(
      (v) =>
        Array.isArray(v.value) &&
        v.value.length === 2 &&
        validCount(v.n) &&
        v.n > 0 &&
        JSON.stringify(v.value).length <= 80 &&
        redact(JSON.stringify(v.value)) === JSON.stringify(v.value),
    ) &&
    d.values.reduce((sum, v) => sum + v.n, 0) <= d.rows
  )
    return { field: d.field, values: d.values, rows: d.rows }
  if (d.kind === 'arrayKey')
    return {
      ...pick(d, [
        'elements',
        'keyed',
        'missing',
        'nulls',
        'distinct',
        'duplicateGroups',
        'repeatedWithinParent',
        'acrossParents',
      ]),
      field: d.parent,
      path: d.field,
    }
  if (d.kind === 'array')
    return pick(d, [
      'field',
      'rows',
      'arrays',
      'missing',
      'nulls',
      'elements',
      'emptyArrays',
      'types',
      'children',
      'truncated',
    ])
  if (d.kind === 'presence')
    return pick(d, ['field', 'rows', 'nonNull', 'distinct', 'types', 'missingCount', 'nullCount'])
}

// A measured join is a diagnostic, never an assertion of shared business identity.
export function usageRule(e, byId) {
  const { data: d, plan: p } = e
  if (
    !p ||
    e.status ||
    d.truncated ||
    !['summary', 'measure', 'equation', 'balance', 'arrayCheck'].includes(d.kind)
  )
    return
  const ends = []
  for (const side of [p.left, p.right].filter(Boolean)) {
    const asset = byId.get(side.ref)
    if (
      asset?.data.kind !== 'profile' ||
      !side.keys?.length ||
      !side.keys.every((k) => asset.data.fields.some((x) => x.path === k) && !restricted(k))
    )
      return
    const filters = Object.keys(side.filter ?? {})
    const qualified = !!(
      side.expand ||
      filters.length ||
      side.window ||
      side.latest ||
      side.convert ||
      side.amount
    )
    ends.push({
      ref: side.ref,
      owner: asset.owner,
      asset: asset.asset,
      keys: side.keys,
      expand: side.expand,
      reducer: side.reducer,
      filters,
      qualified,
      window: side.window ? pick(side.window, ['field', 'start', 'end']) : undefined,
      latestBy: side.latest?.by,
      version: side.latest?.version,
      conversion: side.convert,
      amount: side.amount ? pick(side.amount, ['field', 'scale', 'sign']) : undefined,
    })
  }
  if (!ends.length || ends.some((e) => e.filters.some(restricted))) return
  const [left, right] = ends
  const limits = []
  for (const side of ends)
    if (side.expand) limits.push('按 ' + side.expand + ' 数组元素展开，不能重复累加所属文档的金额。')
  let operation
  if (d.kind === 'summary') {
    if (
      !validCount(d.duplicateGroups) ||
      !d.duplicateGroups ||
      !validCount(d.selected) ||
      d.selected < 2 * d.duplicateGroups ||
      d.duplicateGroups > d.distinct
    )
      return
    operation = 'distinct'
    limits.push(
      '键组合存在重复。统计不同组合时先按全部键去重，判断是否存在时使用 EXISTS。记录数不能代替不同组合数。',
    )
  } else if (d.kind === 'measure') {
    if (
      !right ||
      left.keys.length !== right.keys.length ||
      ![d.a, d.b, d.i, d.joinRows, d.matchedLeft, d.matchedRight].every(validCount) ||
      d.i > Math.min(d.a, d.b, d.matchedLeft, d.matchedRight) ||
      (!d.i && (d.matchedLeft || d.matchedRight)) ||
      d.joinRows < d.matchedLeft + d.matchedRight - d.i ||
      d.joinRows < Math.max(d.matchedLeft, d.matchedRight) ||
      (!d.i && d.joinRows)
    )
      return
    const sides = ['左', '右'].filter((_, i) => d.joinRows > [d.matchedLeft, d.matchedRight][i])
    operation = sides.length ? 'fanout' : d.i ? 'keysOnly' : 'disjoint'
    if (sides.length)
      limits.push(
        '直接关联会重复展开' +
          sides.join('、') +
          '侧记录。不要对展开后的该侧数值直接求和。需先确认身份和时间范围，再分别聚合至同一粒度。',
      )
    if (!d.i) limits.push('本次范围内没有重叠键。不能据此断定业务对象无关。')
    if (d.a > d.i || d.b > d.i) limits.push('存在未匹配键。内连接会丢失未匹配记录。')
    limits.push('键比较本身不能证明业务同指或逐笔事件归属。')
  } else {
    if (!validCount(d.checked) || !validCount(d.violations)) return
    operation = d.kind
    if (d.kind === 'arrayCheck')
      limits.push('逐文档核对，空数组、缺项和类型或精度不符合的文档均单列为未知，不能按零计算。')
    limits.push(
      !d.checked
        ? '无可核验记录，不得据此认定等式成立。'
        : d.violations
          ? '核对存在反例，不能无条件使用等式。'
          : '核对范围内未报告违反项。无法验证的记录应另计，不能外推为正式业务定义。',
    )
  }
  if (ends.some((x) => x.filters.length))
    limits.push('筛选值须以已复核定义为准。缺少精确条件时不能复现本次范围或将结论外推到全表。')
  if (d.snapshot === 'window') limits.push('仅代表读取时间窗口，可能包含并发变更。')
  if (d.snapshot === 'independent') limits.push('两端分别观测，不能用作同一时点快照。')
  let sides
  if (d.kind === 'measure') {
    try {
      sides = cardinality(d)
    } catch {
      return
    }
    limits.push('左连接只保留左侧未匹配项。右侧条件放在 WHERE 可能滤掉这些记录。')
  }
  const scoped = conditions(p, byId)
  const scope = ends.some((x) => x.qualified) ? '受条件限制，仅适用于本次测量' : '本次键及观测范围'
  return {
    id: digest([e.id, operation]),
    ref: e.id,
    operation,
    scope,
    ...(scoped.length ? { conditions: scoped, conditionLabel: conditionLabel(p, scoped) } : {}),
    ends,
    limits,
    example: operation === 'distinct' ? duplicateExample(left, byId.get(left.ref)) : undefined,
    sides,
    stats: pick(d, counts),
    snapshot: d.snapshot,
    comparison: d.comparison,
  }
}

export function compileEdition(owner, evidence, members, fieldStatus, endpoints) {
  const byId = new Map(evidence.map((e) => [e.id, e]))
  const assets = [],
    rules = [],
    issues = []
  const statuses = new Map(fieldStatus.map((x) => [x.ref, new Map(x.fields.map((f) => [f.path, f]))]))
  const mapped = new Map()
  for (const c of members) {
    for (const m of c.objectModel.mappings) {
      const p = byId.get(m.ref)
      check(
        p &&
          m.paths.every((k) =>
            hasMappedPath(
              p,
              k,
              (c.deps ?? []).map((id) => byId.get(id)),
            ),
          ),
        '映射字段已变化',
      )
      if (!mapped.has(m.ref)) mapped.set(m.ref, [])
      mapped.get(m.ref).push(c)
    }
    const s = c.statement
    if (s.object && s.right && !endpoints[c.id])
      issues.push({ claim: c.id, reason: '关系端点未确认，禁止据此自动关联' })
    if (s.type === 'process' && !s.time && !s.concept?.lifecycle)
      issues.push({ claim: c.id, reason: '过程缺少时间或生命周期依据，不能推断事件顺序' })
    if (s.type === 'metric' && !(s.unit && s.time && s.grain && s.formula))
      issues.push({ claim: c.id, reason: '指标口径不完整，不能用于计算' })
  }
  for (const e of evidence) {
    const rule = usageRule(e, byId)
    if (rule) rules.push(rule)
    if (e.data.kind !== 'profile') continue
    const data = e.data
    const definitions = (mapped.get(e.id) ?? []).filter((c) => explainsAsset(c, e.id))
    const id = assetIdentity(e.owner, e.asset, data.generation)
    const fields = data.fields.map((f) => {
      const status = statuses.get(e.id)?.get(f.path)
      return {
        id: fieldIdentity(id, f),
        ...pick(f, restricted(f.path) ? fieldKeys.filter((k) => k !== 'defaultValue') : fieldKeys),
        priority: status?.priority,
        receipts: status?.receipts ?? [],
        verifications: status?.verifications ?? [],
        exact: data.exact
          ?.filter((x) => x.field === f.path && exactOk(x))
          .map((x) => measurementDetails({ data: x }))
          .filter(Boolean)[0],
        basis: status?.explained
          ? 'reviewed'
          : f.comment
            ? 'comment'
            : status?.inferred
              ? 'inferred'
              : 'unknown',
        check: status?.verified ? 'full' : status?.conditionalOnly ? 'conditional' : 'profile',
        sample:
          f.arrayParent || f.steps
            ? undefined
            : { nonNull: f.sampleNonNull ?? f.nonNull, distinct: f.sampleDistinct ?? f.distinct },
        population:
          f.steps || f.basicComplete
            ? {
                nonNull: f.nonNull,
                documents: f.documents,
                occurrences: f.occurrences,
                eligible: f.eligible,
                missing: f.missing,
                nulls: f.nulls,
              }
            : undefined,
      }
    })
    check(new Set(fields.map((f) => f.path)).size === fields.length, '重复物理路径')
    if (!definitions.length) issues.push({ ref: e.id, reason: '缺少可独立解释对象的已审定义' })
    else if (!definitions.some((c) => c.objectModel.domain?.grain || c.statement.grain))
      issues.push({ ref: e.id, reason: '记录粒度尚待确认' })
    if (data.omitted?.length) issues.push({ ref: e.id, reason: '存在未展开路径，不能视为完整结构' })
    const unknown = fields.filter((f) => f.priority && f.basis === 'unknown')
    if (unknown.length)
      issues.push({
        ref: e.id,
        reason: '重点字段缺少语义依据，不能按字段名推断业务含义',
        fields: unknown.map((f) => f.path),
      })
    const pending = fields.filter((x) => x.priority && !x.verifications.length)
    if (pending.length)
      issues.push({ ref: e.id, reason: '重点字段缺少有效的假设验证', fields: pending.map((x) => x.path) })
    assets.push({
      id,
      ref: e.id,
      owner: e.owner,
      asset: e.asset,
      sourceType: e.sourceType,
      generation: data.generation,
      structural: (data.structure?.structural ?? []).map((f) => ({
        id: fieldIdentity(id, f),
        ...pick(
          f,
          fieldKeys.filter((k) => k !== 'defaultValue'),
        ),
        limitation: f.limitation,
        population: pick(f, ['nonNull', 'nulls', 'missing', 'eligible', 'occurrences', 'documents']),
      })),
      ...pick(data, [
        'comment',
        'primaryKey',
        'primaryParts',
        'details',
        'indexes',
        'foreignKeys',
        'method',
        'sampled',
        'rows',
        'validatorPresent',
        'omitted',
      ]),
      fields,
    })
  }
  const sources = evidence.map((e) => ({
    ref: e.id,
    owner: e.owner,
    asset: e.asset,
    sourceType: e.sourceType,
    kind: e.data.kind,
    revision: e.data.kind === 'file' ? e.data.contentHash : undefined,
    method: e.data.method,
    snapshot: e.data.snapshot,
    grants: e.grants,
    details: measurementDetails(e),
    profile: e.plan?.left?.ref,
    deps: e.deps ?? [],
    stats: pick(e.data, counts),
  }))
  return record('edition', owner, { assets, rules, issues, sources, deps: [...byId.keys()] })
}

// Emit only a projection of an authorized release. Never serialize the store,
// raw file fragments, measurement inputs, sample values or execution grants.
export function projectEdition(edition, r, visible, pages, time = Date.now()) {
  const stamp = (ref) => r.observations[ref]
  const active = (ref) => visible.has(ref) && stamp(ref)?.expires > time
  const byRef = new Map(edition.sources.map((e) => [e.ref, e]))
  const complete = (ref) => active(ref) && byRef.get(ref)?.deps.every(active)
  const measurements = new Map()
  for (const e of edition.sources)
    if (e.details && active(e.ref) && active(e.profile) && e.deps.every(active)) {
      const key = e.profile + '#' + e.details.field
      if (!measurements.has(key)) measurements.set(key, [])
      measurements.get(key).push({
        kind: e.kind,
        ref: e.ref,
        at: stamp(e.ref).at,
        expires: Math.min(stamp(e.profile).expires, stamp(e.ref).expires),
        ...e.details,
      })
    }
  const items = pages.flatMap((p) => [...p.facts, ...p.inferences])
  const claims = new Set(items.map((x) => x.id))
  const assets = edition.assets
    .filter((x) => visible.has(x.ref))
    .map((a) => {
      const links = items.filter((x) => x.model?.mappings.some((m) => m.ref === a.ref))
      const fields = a.fields.map(({ receipts, exact, verifications = [], ...f }) => {
        const mapped = links.filter((x) =>
          x.model.mappings.some(
            (m) =>
              m.ref === a.ref &&
              m.paths.some((k) => k === f.path || (f.arrays && k.startsWith(f.path + '.'))),
          ),
        )
        const basis =
          f.basis === 'reviewed' && !mapped.some((x) => x.nature === 'declared')
            ? f.comment
              ? 'comment'
              : 'unknown'
            : f.basis === 'inferred' && !mapped.some((x) => x.nature === 'inferred')
              ? 'unknown'
              : f.basis
        const checks = measurements.get(a.ref + '#' + f.path) ?? []
        if (exact && active(a.ref))
          checks.push({
            kind: 'presence',
            ref: a.ref,
            at: stamp(a.ref).at,
            expires: stamp(a.ref).expires,
            ...exact,
          })
        const confirmed = receipts.filter((x) => complete(x.id))
        const checksForClaim = verifications.filter(
          (v) =>
            mapped.some((c) => c.id === v.claim && !c.expired) && confirmed.some((r) => r.id === v.receipt),
        )
        const check = confirmed.some((x) => x.full) ? 'full' : confirmed.length ? 'conditional' : 'profile'
        return {
          ...f,
          basis,
          check,
          checks,
          verifiedBy: confirmed.map((x) => x.id),
          hypothesisVerified: checksForClaim.length > 0,
          verifications: checksForClaim,
          claims: mapped.map((x) => x.id),
        }
      })
      return { ...a, fields, at: stamp(a.ref)?.at, expires: stamp(a.ref)?.expires, expired: !active(a.ref) }
    })
  const rules = edition.rules
    .filter((x) => active(x.ref) && x.ends.every((y) => active(y.ref)))
    .map((x) => ({
      ...x,
      at: stamp(x.ref).at,
      expires: Math.min(stamp(x.ref).expires, ...x.ends.map((e) => stamp(e.ref).expires)),
    }))
  for (const rule of rules) {
    rule.examples = countExample(rule, rules, assets, items)
    if (rule.ends.length === 2) rule.purposes = policies(rule, items)
    rule.claims = items.filter((x) => x.measure === rule.ref || x.fact?.ref === rule.ref).map((x) => x.id)
  }
  const issues = edition.issues.filter((x) => (x.ref ? visible.has(x.ref) : claims.has(x.claim)))
  // Pending model text can contain hypotheses, unapproved literals or data
  // from a different binding. Publish only scoped, typed dispositions.
  const dispositions = new Map()
  const reasons = {
    failed: '核验工单受阻，缺少有效回执',
    review: '有候选未通过复核，不可作为已知条件',
    relation: '关系定义或端点待确认',
    pending: '存在未解决的探索问题',
  }
  for (const gap of r.gaps ?? []) {
    const refs = [gap.ref, gap.right, ...(Array.isArray(gap.refs) ? gap.refs : [])].filter(Boolean)
    if (!refs.length || !refs.every((ref) => visible.has(ref))) continue
    const state = Object.hasOwn(reasons, gap.state) ? gap.state : 'pending'
    const targets = new Set(
      refs.flatMap((ref) => (byRef.get(ref)?.deps.length ? byRef.get(ref).deps : [ref])),
    )
    for (const ref of targets) {
      if (!visible.has(ref)) continue
      const key = ref + '#' + state
      const item = dispositions.get(key) ?? { ref, state, reason: reasons[state], count: 0 }
      item.count++
      dispositions.set(key, item)
    }
  }
  issues.push(...dispositions.values())
  for (const item of r.unknown ?? [])
    if (visible.has(item.ref))
      issues.push({
        ref: item.ref,
        reason: redact(item.reason),
        reopen: redact(item.reopen),
        kind: item.kind,
      })
  for (const finding of r.quality?.issues ?? [])
    if (visible.has(finding.id) || claims.has(finding.id))
      issues.push({
        ...(visible.has(finding.id) ? { ref: finding.id } : { claim: finding.id }),
        reason: redact(finding.reason),
        kind: finding.kind,
        purpose: finding.purpose,
      })
  for (const a of assets) {
    if (a.expired) issues.push({ ref: a.ref, reason: '结构画像已过期，需复采后再用于查询' })
    const pending = a.fields.filter((f) => f.priority && !f.hypothesisVerified).map((f) => f.path)
    if (pending.length) {
      const old = issues.findIndex((x) => x.ref === a.ref && x.reason === '重点字段缺少有效的假设验证')
      if (old >= 0) issues.splice(old, 1)
      issues.push({ ref: a.ref, reason: '重点字段缺少有效的假设验证', fields: pending })
    }
  }
  const sources = edition.sources
    .filter((e) => visible.has(e.ref) && e.deps.every((x) => visible.has(x)))
    .map(({ grants, details, ...e }) => ({
      ...e,
      at: stamp(e.ref)?.at,
      boundaries: stamp(e.ref)?.boundaries,
      expires: stamp(e.ref)?.expires,
      expired: !active(e.ref),
    }))
  const inputs = Object.fromEntries(
    Object.entries(r.input ?? {}).filter(([owner]) => sources.some((s) => s.owner === owner)),
  )
  const fields = assets.flatMap((a) => a.fields)
  const coverage = {
    assets: assets.length,
    fields: fields.length,
    reviewed: fields.filter((f) => f.basis === 'reviewed').length,
    unexplained: fields.filter((f) => f.basis === 'unknown').length,
    verified: fields.filter((f) => f.check === 'full').length,
    conditional: fields.filter((f) => f.check === 'conditional').length,
    priority: fields.filter((f) => f.priority).length,
    verifiedPriority: fields.filter((f) => f.priority && f.hypothesisVerified).length,
    usableRelations: rules.filter((r) => r.purposes?.lookup.state === 'conditional').length,
    checks: rules.length,
    gaps: issues.length,
    expiredAssets: assets.filter((a) => a.expired).length,
  }
  const obligations = (r.obligations ?? [])
    .filter((o) => inputs[o.source] === o.version)
    .map(({ reason, field, ...o }) => {
      const refs = o.refs.filter((id) => visible.has(id))
      const valid = o.claims.every((id) => claims.has(id)) && o.receipts.every(active)
      return {
        ...o,
        refs,
        field: assets.some((a) => refs.includes(a.ref) && a.fields.some((f) => f.path === field))
          ? field
          : undefined,
        state: valid ? o.state : 'pending',
        claims: valid ? o.claims : [],
        receipts: valid ? o.receipts : [],
      }
    })
  coverage.inherited = obligations.length
  coverage.resolved = obligations.filter((x) => x.state === 'resolved').length
  const ontology = ontologyGraph(assets, items, rules)
  const hierarchy = wikiHierarchy(pages, ontology)
  coverage.concepts = ontology.nodes.filter((n) => n.claims).length
  coverage.modules = hierarchy.sections.length
  coverage.assignedChapters = hierarchy.entries.filter((e) => e.parent).length
  coverage.chapters = hierarchy.entries.length
  return {
    assets,
    rules,
    issues,
    sources,
    inputs,
    coverage,
    obligations,
    ontology,
    hierarchy,
  }
}

export function readContext(view, args = {}) {
  const { assets = [], rules = [], issues = [] } = view.catalog ?? {}
  const { action = 'catalog', ref, offset = 0 } = args
  check(Number.isSafeInteger(offset) && offset >= 0, '无效分页')
  const window = (items, size = 32) => ({
    items: items.slice(offset, offset + size),
    total: items.length,
    next: items.length > offset + size ? offset + size : null,
  })
  if (action === 'hierarchy') {
    const { hierarchy, ontology } = view.catalog
    const sections = hierarchy.sections
    const parent = ref ?? null
    const nodeIndex = new Map(ontology.nodes.map((n) => [n.id, n]))
    const pageIndex = new Map(view.pages.map((p) => [p.id, p.title]))
    const branch = sections.find((s) => s.id === ref)
    const chapter = hierarchy.entries.find((e) => e.page === ref)
    const anchor = (id) => {
      const n = nodeIndex.get(id)
      return { kind: 'node', id, type: n.kind, name: n.name, owner: n.owner, ref: n.ref }
    }
    if (chapter)
      return {
        page: chapter.page,
        title: pageIndex.get(chapter.page),
        parent: chapter.parent,
        ...window(chapter.nodes.map(anchor)),
      }
    check(parent === null || branch, '未找到当前可见的模块或章节')
    return {
      section: branch,
      ...window([
        ...sections.filter((s) => s.parent === parent).map((s) => ({ kind: 'module', ...s })),
        ...hierarchy.entries
          .filter((e) => e.parent === parent)
          .map((e) => ({ kind: 'topic', id: e.page, title: pageIndex.get(e.page), objects: e.nodes.length })),
        ...(parent === null ? hierarchy.unmapped.map((id) => ({ ...anchor(id), unassigned: true })) : []),
      ]),
    }
  }
  if (action === 'ontology') {
    const { nodes, edges } = view.catalog.ontology
    if (!ref) return window(nodes.map(({ claims, ...node }) => node))
    const node = nodes.find((n) => n.id === ref)
    check(node, '未找到有效的本体对象')
    const { claims, ...summary } = node
    const related = [
      ...(claims ?? []).map((claim) => ({ kind: 'assertion', claim })),
      ...(view.catalog.hierarchy?.entries ?? [])
        .filter((e) => e.nodes.includes(ref))
        .map((e) => ({ kind: 'chapter', id: e.page, parent: e.parent })),
      ...nodes.filter((n) => n.parent === ref).map((n) => ({ kind: 'contains', target: n.id, name: n.name })),
      ...edges
        .filter(
          (e) =>
            e.source === ref || e.target === ref || e.fields?.includes(ref) || e.targetFields?.includes(ref),
        )
        .flatMap(({ fields, ...edge }) => {
          if (edge.kind === 'foreignKey' || edge.kind === 'comparison') return [{ ...edge, fields }]
          if (!fields?.length) return [edge]
          const chunks = []
          for (let i = 0; i < fields.length; i += 32)
            chunks.push({
              ...edge,
              fields: fields.slice(i, i + 32),
              fieldOffset: i,
              fieldCount: fields.length,
            })
          return chunks
        }),
    ]
    return { node: summary, ...window(related, 12) }
  }
  if (action === 'overview') return window(view.overview ?? [], 8)
  if (action === 'resolve') {
    const query = args.query?.trim().toLowerCase()
    check(query, '请输入要定位的标识或名称')
    const matches = (...names) => names.some((s) => typeof s === 'string' && s.toLowerCase() === query)
    const found = []
    for (const s of view.catalog.hierarchy?.sections ?? [])
      if (matches(s.id, s.title)) found.push({ kind: 'module', ref: s.id, title: s.title, parent: s.parent })
    for (const a of assets) {
      if (matches(a.asset, a.id, a.ref))
        found.push({
          kind: 'asset',
          id: a.id,
          ref: a.ref,
          owner: a.owner,
          asset: a.asset,
          expired: a.expired,
        })
      for (const f of a.fields)
        if (matches(f.id, f.path, a.asset + '.' + f.path))
          found.push({
            kind: 'field',
            ref: a.ref,
            owner: a.owner,
            asset: a.asset,
            path: f.path,
            id: f.id,
            basis: f.basis,
            claims: f.claims,
            expired: a.expired,
          })
    }
    const registered = new Set(view.catalog.ontology?.nodes.filter((n) => n.claims).map((n) => n.id))
    const seenObjects = new Set()
    for (const p of view.pages) {
      for (const c of [...p.facts, ...p.inferences]) {
        if (
          !c.entity ||
          (view.catalog.ontology && (!registered.has(c.entity) || !c.definesObject || c.expired)) ||
          seenObjects.has(c.entity) ||
          !matches(c.entity, c.model?.name, c.id, ...(c.model?.aliases ?? []))
        )
          continue
        seenObjects.add(c.entity)
        found.push({
          kind: 'object',
          ref: c.entity,
          claim: c.id,
          role: c.model?.role,
          domain: c.model?.domain,
          owner: c.owner,
          expired: c.expired,
        })
      }
      const items = [...p.facts, ...p.inferences]
      if (
        matches(p.id, p.title) ||
        items.some((c) => matches(c.id, c.entity, c.model?.domain?.area, ...(c.model?.aliases ?? [])))
      )
        found.push({
          kind: 'topic',
          ref: p.id,
          title: p.title,
          owners: [...new Set(items.map((x) => x.owner))],
        })
    }
    return { match: 'exact', ambiguous: found.length > 1, ...window(found) }
  }
  if (action === 'changes') {
    const delta = view.delta
    check(delta, '请提供同范围的历史版本 from')
    const changes = (pages, kind) =>
      pages.flatMap((p) => [...p.facts, ...p.inferences].map((x) => ({ kind, id: x.id, subject: x.subject })))
    return {
      from: delta.from,
      to: delta.to,
      ...window([
        ...changes(delta.added, 'added'),
        ...changes(delta.removed, 'removed'),
        ...delta.reobserved.map((x) => ({ kind: 'reobserved', ...x })),
        ...view.affected.map((x) => ({ kind: x.state, id: x.id, reason: x.reason })),
      ]),
    }
  }
  if (action === 'measurement') {
    const receipt = assets
      .flatMap((a) => a.fields)
      .flatMap((f) => f.checks)
      .find((e) => e.ref === ref)
    check(receipt, '测量已过期或不在授权范围')
    const { values, children, ...meta } = receipt
    return { measurement: meta, ...window(values ?? children ?? [], 48) }
  }
  if (action === 'catalog')
    return {
      coverage: view.catalog.coverage,
      inputs: view.catalog.inputs,
      ...window([
        ...assets.map((a) => ({
          kind: 'asset',
          id: a.id,
          ref: a.ref,
          asset: a.asset,
          owner: a.owner,
          fields: a.fields.length,
          expired: a.expired,
        })),
        ...view.pages.map((p) => ({ kind: 'topic', id: p.id, title: p.title })),
      ]),
    }
  check(['schema', 'explain', 'query_context'].includes(action), '未知读取方式')
  const asset = assets.find((a) => a.ref === ref || a.id === ref || a.fields.some((f) => f.id === ref))
  const field = asset?.fields.find((f) => f.id === ref)
  const target =
    args.targetRef &&
    assets.find(
      (a) =>
        a.id === args.targetRef || a.ref === args.targetRef || a.fields.some((f) => f.id === args.targetRef),
    )
  check(!args.targetRef || target, '关联目标不存在或无授权')
  check(!args.purpose || purposes.includes(args.purpose), '不支持的用途')
  if (action === 'schema') {
    check(asset, '找不到授权范围内的资产')
    const { fields, ...meta } = asset
    const summaries = fields.map((f) => ({
      ...f,
      checks: f.checks.map(({ values, children, ...e }) => ({
        ...e,
        ...(values || children ? { items: (values ?? children).length, action: 'measurement' } : {}),
      })),
    }))
    return { asset: meta, ...window(summaries) }
  }
  const topic = view.pages.find((p) => p.id === ref)
  const entries = [
    ...new Map(view.pages.flatMap((p) => [...p.facts, ...p.inferences]).map((x) => [x.id, x])).values(),
  ]
  const objects = entries.filter((x) => x.entity === ref && ref)
  const claim = entries.find((x) => x.id === ref)
  check(asset || topic || claim || objects.length, '请提供 catalog 中的资产或主题 id，或已发布结论 id')
  const selected = claim
    ? [claim]
    : objects.length
      ? objects
      : topic
        ? [...topic.facts, ...topic.inferences]
        : entries.filter(
            (x) =>
              (x.refs.includes(asset.ref) || x.model.mappings.some((m) => m.ref === asset.ref)) &&
              (!field ||
                x.model.mappings.some((m) => m.ref === asset.ref && m.paths.includes(field.path)) ||
                rules.some(
                  (r) =>
                    x.refs.includes(r.ref) &&
                    r.ends.some((e) => e.ref === asset.ref && e.keys.includes(field.path)),
                )) &&
              (!target || x.refs.includes(target.ref)),
          )
  const refs = new Set([...(asset ? [asset.ref] : []), ...selected.flatMap((x) => x.refs)])
  if (action === 'explain') {
    check(claim, '请指定已发布结论 id')
    return {
      id: claim.id,
      nature: claim.nature,
      scope: claim.scope,
      guidance: claim.guidance,
      decision: claim.decision,
      ...window(view.catalog.sources.filter((x) => refs.has(x.ref))),
    }
  }
  const scopedRules = asset
    ? rules
    : rules.map((r) =>
        r.ends.length === 2
          ? {
              ...r,
              purposes: policies(r, selected),
              examples: r.examples?.filter((x) => selected.some((c) => c.id === x.claim)),
            }
          : r,
      )
  const direct = scopedRules.filter(
    (r) =>
      (asset
        ? r.ends.some((e) => e.ref === asset.ref && (!field || e.keys.includes(field.path)))
        : refs.has(r.ref)) &&
      (!target ||
        r.ends.some(
          (e) =>
            e.ref === target.ref &&
            (!target.fields.some((f) => f.id === args.targetRef) ||
              e.keys.includes(target.fields.find((f) => f.id === args.targetRef).path)),
        )),
  )
  const directlyRelated = new Set(direct.map((r) => r.ref))
  const limits = scopedRules.filter(
    (r) =>
      directlyRelated.has(r.ref) || r.examples?.some((ex) => ex.refs.some((id) => directlyRelated.has(id))),
  )
  const engaged = selected
    .filter(
      (x) =>
        claim ||
        x.section !== 'technical' ||
        !x.fact ||
        x.assertion?.conditions?.length ||
        x.fact?.stat === 'violations',
    )
    .sort((a, b) => Number(b.owner === 'global') - Number(a.owner === 'global'))
  const critical = new Set(engaged.flatMap((x) => x.prerequisites ?? []))
  const byClaim = new Map(entries.map((x) => [x.id, x]))
  for (const id of critical) for (const dep of byClaim.get(id)?.prerequisites ?? []) critical.add(dep)
  for (const x of entries) if (critical.has(x.id) && !engaged.includes(x)) engaged.push(x)
  for (const r of limits) for (const e of r.ends) refs.add(e.ref)
  const gaps = issues.filter((x) => refs.has(x.ref) || engaged.some((y) => x.claim === y.id))
  const sequence = []
  const seen = new Set()
  const addRule = (x) => {
    if (!seen.has(x.id)) {
      sequence.push({ kind: 'check', ...x })
      seen.add(x.id)
    }
  }
  for (const { query, search, ...x } of engaged) {
    sequence.push({ kind: 'claim', ...x })
    for (const rule of direct) if (x.refs.includes(rule.ref)) addRule(rule)
  }
  limits.forEach(addRule)
  sequence.push(...gaps.map((x) => ({ kind: 'gap', ...x })))
  const needed = sequence.length
  for (const a of assets.filter((a) => a === asset || (!asset && refs.has(a.ref))))
    for (const f of a.fields) {
      if (field && f.id !== field.id) continue
      for (const x of f.checks ?? [])
        if (x.kind === 'arrayKey')
          sequence.push({
            ...x,
            asset: a.asset,
            grain: '数组元素',
            limits: '按类型比较。父文档计数与元素计数须分开，跨文档复用的键不能作为全局唯一标识。',
          })
    }
  const page = window(sequence, 12)
  const ambiguous = args.purpose && direct.some((r) => r.purposes?.[args.purpose]?.state === 'ambiguous')
  const allowed = direct.filter(
    (r) =>
      args.purpose &&
      (!asset || (r.ends[0]?.ref === asset.ref && (!field || r.ends[0].keys.includes(field.path)))) &&
      (!target ||
        (r.ends[1]?.ref === target.ref &&
          (!target.fields.some((f) => f.id === args.targetRef) ||
            r.ends[1].keys.includes(target.fields.find((f) => f.id === args.targetRef).path)))) &&
      r.purposes?.[args.purpose]?.state === 'conditional' &&
      r.purposes[args.purpose].conditions.some((c) =>
        ['grain', 'scope', 'time', 'sourceClaim', 'targetClaim'].every(
          (k) => args[k] === undefined || c[k] === args[k],
        ),
      ),
  )
  const choice = !ambiguous && allowed.length === 1 ? allowed[0] : undefined
  const decision = !args.purpose
    ? 'inspect'
    : ambiguous || allowed.length > 1
      ? 'ambiguous'
      : choice
        ? 'conditional'
        : 'blocked'
  const projection =
    claim?.query?.scope === 'allRows' &&
    !claim.expired &&
    !args.purpose &&
    !args.targetRef &&
    !args.scope &&
    !args.time &&
    !args.grain &&
    !args.sourceClaim &&
    !args.targetClaim
  const blockers = [...new Set(direct.flatMap((r) => r.purposes?.[args.purpose]?.reason ?? []))]
  const sqlReady =
    choice &&
    choice.ends.every((e) =>
      assets.some(
        (a) =>
          a.ref === e.ref &&
          !a.expired &&
          a.sourceType === 'mysql' &&
          e.keys.every((k) => a.fields.some((f) => f.path === k && f.declared)),
      ),
    ) &&
    new Set(choice.ends.map((e) => assets.find((a) => a.ref === e.ref)?.owner)).size === 1 &&
    !choice.conditions?.some((x) => x.withheld)
  return {
    release: view.version,
    assets: assets
      .filter((a) => refs.has(a.ref))
      .map((x) => ({ id: x.id, ref: x.ref, asset: x.asset, expired: x.expired })),
    ...page,
    requiredItems: needed,
    requiredNext: page.next != null && page.next < needed ? page.next : null,
    purpose: args.purpose,
    decision,
    generation: projection ? 'ready' : sqlReady ? 'conditional' : 'insufficient',
    execution: projection ? 'projectionOnly' : 'blocked',
    evidence: direct.map((r) => r.ref),
    missing:
      choice || projection
        ? []
        : blockers.length
          ? blockers
          : [
              decision === 'ambiguous'
                ? '须指定唯一的已审关系结论'
                : '未核准该方向、粒度、时点或范围下的请求',
            ],
    alternatives:
      !choice && args.purpose !== 'lookup' && direct.some((r) => r.purposes?.lookup?.state === 'conditional')
        ? ['仅筛选成员时，可另行核对 lookup 的存在性条件。']
        : [],

    approvedRefs: !ambiguous && allowed.length === 1 ? [allowed[0].ref] : [],
    conditions: !ambiguous && allowed.length === 1 ? allowed[0].purposes[args.purpose].conditions : [],
    onlineExecution: Boolean(projection),
    risks: [
      ...new Set(
        direct.flatMap((r) => [
          ...r.limits,
          ...(args.purpose && r.purposes?.[args.purpose]?.reason ? [r.purposes[args.purpose].reason] : []),
        ]),
      ),
    ],
    instruction:
      '必须从首页连续读完必读项，核对两端字段、粒度、适用条件和反例。未确认用途、前提不足或存在歧义时不能据此计算。技术测量不授予执行权限。',
  }
}
