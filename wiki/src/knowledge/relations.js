import { check } from '@local/contracts'

// Both directions share a receipt. Never borrow row counts from an earlier profile.
export function cardinality(d) {
  const count = (n) => Number.isSafeInteger(n) && n >= 0
  check(
    [d.a, d.b, d.i, d.matchedLeft, d.matchedRight, d.joinRows].every(count) &&
      d.i <= Math.min(d.a, d.b, d.matchedLeft, d.matchedRight) &&
      d.joinRows >= d.matchedLeft + d.matchedRight - d.i &&
      (d.i > 0 || !d.joinRows),
    'invalid join counts',
  )
  const side = (name, distinct, matched) => {
    const s = d[name]
    const result = { distinct, matched, unmatchedKeys: distinct - d.i, expanded: d.joinRows > matched }
    if (s?.selected != null) {
      const { selected, missing } = s
      check(
        count(selected) &&
          count(missing) &&
          selected >= missing + matched + result.unmatchedKeys &&
          (s.distinct == null || s.distinct === distinct),
        'invalid join denominator',
      )
      Object.assign(result, {
        selected,
        missing,
        unmatchedRows: selected - missing - matched,
        preservedRows: d.joinRows + selected - matched,
        started: s.started,
        ended: s.ended,
      })
    }
    return result
  }
  return { left: side('left', d.a, d.matchedLeft), right: side('right', d.b, d.matchedRight) }
}

export function relationshipNote(e, byId) {
  const { left, right } = cardinality(e.data)
  const label = (end) => byId.get(end.ref)?.asset + '.' + end.keys.join('+')
  const names = [label(e.plan.left), label(e.plan.right)]
  const repeated = names.filter((_, i) => [left, right][i].expanded)
  return (
    names.join(' 与 ') +
    ' 在本次核验范围内' +
    (e.data.i ? '存在匹配键' : '没有匹配键') +
    '。' +
    (repeated.length
      ? '直接连接会重复展开 ' + repeated.join('、') + ' 所在侧的记录，不能直接汇总该侧数值。'
      : '') +
    (left.unmatchedKeys || right.unmatchedKeys
      ? '内连接会丢失未匹配项，需保留的对象应作为左连接的左侧。'
      : '') +
    '键比较不能证明身份同一或逐笔归属。'
  )
}

// A reviewed limitation can stand on its own without approving a business join.
export function reviewedBoundary(c, members, evidence) {
  if (c.owner !== 'global' || !c.interpreted || c.statement.nature === 'inferred') return false
  const receipt = evidence.get(c.statement.fact?.ref)
  if (receipt?.owner !== 'global' || receipt.data.kind !== 'measure' || receipt.data.truncated) return false
  const left = receipt.plan?.left?.ref
  const right = receipt.plan?.right?.ref
  if (!left || !right || evidence.get(left)?.owner === evidence.get(right)?.owner) return false
  return [left, right].every(
    (ref) =>
      c.deps.includes(ref) &&
      members.some(
        (x) =>
          x.owner !== 'global' &&
          x.owner === evidence.get(ref)?.owner &&
          x.objectModel.anchor === ref &&
          x.statement.nature !== 'inferred' &&
          !x.statement.fact &&
          (x.statement.grain || x.objectModel.domain.grain) &&
          x.objectModel.mappings.some((m) => m.ref === ref),
      ),
  )
}

export const purposes = ['lookup', 'aggregate', 'identity', 'attribution']
export function reviewedUses(c, review, proofs, previous, guide) {
  const m = proofs.find((e) => e.id === c.measure && e.data.kind === 'measure')
  if (
    !m ||
    !c.sourceClaim ||
    !c.targetClaim ||
    !c.targetEntityId ||
    !['references', 'belongsTo', 'sameAs', 'reconciles'].includes(c.predicate) ||
    m.data.truncated ||
    !m.data.i
  )
    return []
  if (!m.plan?.right || c.left !== m.plan.left.ref || c.right !== m.plan.right.ref) return []
  const anchors = [c.left, c.right]
  const cross = new Set(anchors.map((id) => proofs.find((p) => p.id === id)?.owner)).size > 1
  const parents = (c.dependsOn ?? []).map((id) => previous.get(id)).filter(Boolean)
  const linked = anchors.every((ref) =>
    parents.some(
      (x) =>
        x.owner !== 'global' &&
        x.statement.nature !== 'inferred' &&
        x.objectModel?.anchor === ref &&
        !x.statement.fact &&
        (x.statement.grain || x.objectModel.domain?.grain),
    ),
  )
  if (cross && !linked) return []
  const inferred = c.nature === 'inferred'
  if (inferred && (guide?.mode !== 'conditional' || !linked)) return []
  const uses = Array.isArray(review.purposes) ? review.purposes : []
  const equal = m.data.a === m.data.i && m.data.b === m.data.i
  return purposes.filter(
    (p) =>
      uses.includes(p) &&
      (p === 'lookup' ||
        (p === 'aggregate' && c.grain && c.time && c.exceptions && c.formula && c.unit) ||
        (p === 'identity' &&
          !inferred &&
          c.predicate === 'sameAs' &&
          equal &&
          c.definition &&
          c.concept?.lifecycle) ||
        (p === 'attribution' &&
          !inferred &&
          c.predicate === 'reconciles' &&
          c.definition &&
          c.unit &&
          equal &&
          c.concept?.role === 'event' &&
          m.data.left?.max === 1 &&
          m.data.right?.max === 1 &&
          !['independent','window'].includes(m.data.snapshot))),
  )
}
export function policies(rule, items) {
  const relevant = items.filter(
    (x) =>
      x.measure === rule.ref &&
      x.target &&
      x.left === rule.ends[0].ref &&
      x.right === rule.ends[1].ref &&
      !x.expired &&
      x.usage !== 'historical',
  )
  const candidates = [...new Map(relevant.map((x) => [x.id, x])).values()]
  const out = {}
  for (const purpose of purposes) {
    if (candidates.length > 1) {
      out[purpose] = {
        state: 'ambiguous',
        claims: candidates.map((c) => c.id),
        reason: '同一测量涉及多项关系，请指定具体关系结论',
      }
      continue
    }
    const approved = candidates.filter(
      (x) => x.purposes?.includes(purpose) && !rule.conditions?.some((y) => y.withheld),
    )
    out[purpose] = approved.length
      ? {
          state: 'conditional',
          claims: approved.map((x) => x.id),
          conditions: approved.map((x) => ({
            claim: x.id,
            sourceClaim: x.sourceClaim,
            targetClaim: x.targetClaim,
            expires: x.expires,
            scope: x.scope,
            time: x.time,
            grain: x.grain,
            exceptions: x.exceptions,
            formula: x.formula,
            unit: x.unit,
            condition: x.guidance?.condition,
          })),
        }
      : {
          state: 'blocked',
          reason: {
            identity: '缺少已审身份域、适用期或一一映射',
            attribution: '缺少事件级对应或专项对账',
            aggregate: '缺少已审粒度、公式或去重口径',
            lookup: '未确认两端业务角色或关联条件',
          }[purpose],
        }
  }
  return out
}
