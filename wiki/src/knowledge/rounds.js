import { check } from '@local/contracts'
import { digest } from './database.js'
import { log } from './audit.js'
import { classifyField } from './ontology.js'
import { adjudicate } from './publication.js'

// The queue contains model proposals and receipt IDs only. No database rows.
// A successful release discards it unless there is unfinished work.
export async function exploreRounds({
  run,
  job,
  save,
  discovery,
  work,
  priorClaims,
  prev,
  evidence,
  failed,
  ask,
  reason,
  candidates,
  reviews,
  withdraw,
  sources,
  carry,
}) {
  const context = (item) => {
    const d = evidence.get(item.id).data
    const related = (run.work ?? []).filter((t) => [t.plan.left.ref, t.plan.right?.ref].includes(item.id))
    return {
      ...item,
      rows: d.rows,
      receipts: [...evidence.values()].filter((e) => e.plan && e.deps.includes(item.id)).length,
      checks: related.slice(0, 32).map((t) => ({
        ref: t.receipt,
        state: t.state,
        role: t.role,
        observed: t.observed,
        reason: t.reason,
        keys: t.plan.left.keys,
        right: t.plan.right,
      })),
      failures: [...failed.values()]
        .filter((f) => f.deps.includes(item.id))
        .map((f) => ({ id: f.id, op: f.op, reason: f.reason }))
        .slice(0, 8),
      priority: d.fields
        ?.filter((f) => classifyField({ data: d }, f, []).priority)
        .map((f) => f.path)
        .slice(0, 32),
      fields: d.fields?.slice(0, 24).map((f) => f.path),
      excerpt: d.fragments?.[0]?.text.slice(0, 300),
    }
  }
  const pending = run.queue ?? carry?.queue
  const q =
    pending && pending.refs.every((id) => evidence.has(id))
      ? pending
      : {
          refs: discovery.map((x) => x.id),
          discover: work.map((x) => x.id),
          todo: [],
          seen: {},
          candidates: [],
          reviews: [],
          withdraw: [],
          gaps: [],
          links: {},
          rounds: [],
          survey: reason.survey ? work.map((x) => x.id) : [],
        }
  if (q === pending) {
    const newAssets = new Set(
      [...evidence.values()].filter((e) => !q.refs.includes(e.id)).flatMap((e) => (e.plan ? e.deps : [e.id])),
    )
    const assets = discovery.filter((x) => newAssets.has(x.id)).map((x) => x.id)
    q.discover = [...new Set([...q.discover, ...assets])]
    if (reason.survey) q.survey = [...new Set([...q.survey, ...assets])]
  }
  q.completed ??= {}
  run.queue = q
  candidates.push(...q.candidates)
  reviews.push(...q.reviews)
  q.withdraw.forEach((id) => withdraw.add(id))
  run.gaps.push(...q.gaps.filter((g) => !g.receipt || [...failed.values()].some((f) => f.id === g.receipt)))
  const grants = new Set(sources.filter((b) => b.allowQuery).map((b) => b.id))
  const decide = () => adjudicate(run.owner, candidates, reviews, [...evidence.values()], priorClaims, grants)
  const byId = new Map(discovery.map((x) => [x.id, x]))
  function enqueue(item) {
    if (!byId.has(item.ref) || (item.right && !byId.has(item.right)) || !item.reason) {
      run.gaps.push({ reason: '后续检查缺少有效资产或原因' })
      return
    }
    const id = item.id ?? digest([item.ref, item.field, item.kind, item.right, item.plan])
    if (q.todo.some((x) => x.id === id) || q.completed[id]) return
    const asset = evidence.get(item.ref)
    if (!item.claim && item.kind === 'domain' && !sources.find((b) => b.id === asset.owner)?.domain) {
      run.gaps.push({ task: id, ref: item.ref, reason: '未获值域授权，待授权后核验。' + item.reason })
      q.completed[id] = true
      return
    }
    if ((q.seen[id] ?? 0) >= 2) {
      run.gaps.push({
        task: id,
        ref: item.ref,
        reason: '替代检查未产生新证据，待输入或验证方法变化。' + item.reason,
      })
      return
    }
    q.todo.push({ ...item, id })
  }
  const sameRequest = (a, b) =>
    digest([
      a.subject,
      a.subjectRef ?? a.left ?? a.refs[0],
      a.right,
      a.predicate,
      a.field,
      a.fact?.field,
      a.fact?.stat,
      a.concept?.objectKey,
      a.object,
    ]) ===
    digest([
      b.subject,
      b.subjectRef ?? b.left ?? b.refs[0],
      b.right,
      b.predicate,
      b.field,
      b.fact?.field,
      b.fact?.stat,
      b.concept?.objectKey,
      b.object,
    ])
  // Only the rendered numeric fragment can be deduplicated independently of
  // prose. Keep separate roles, scopes, semantic dependencies and query grants.
  function signature(c) {
    if (
      c.fact &&
      c.predicate === 'describes' &&
      !c.replaces &&
      !c.query &&
      c.value === undefined &&
      !c.calculation
    ) {
      const { text, ...rest } = c
      const canonical = (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v
      return digest(JSON.stringify({ ...rest, refs: c.subjectRef ? [...c.refs].sort() : c.refs }, canonical))
    }
    return digest(c)
  }
  const proposed = new Set(candidates.map(signature))
  q.repaired ??= []
  function receive(result, task) {
    check(Array.isArray(result.claims) && Array.isArray(result.gaps), 'need claims and gaps')
    for (const c of result.claims) {
      const key = signature(c)
      if (proposed.has(key)) continue
      proposed.add(key)
      if (task) q.repaired.push(candidates.length)
      if (task?.claim && sameRequest(task.claim, c)) q.links[candidates.length] = task.id
      candidates.push(c)
    }
    run.gaps.push(...result.gaps)
    for (const { ref, right, kind, field, reason } of result.followUps ?? [])
      enqueue({ ref, right, kind, field, reason })
  }
  async function checkpoint() {
    const reviewed = reviews.length
    run.reviewProgress = { total: candidates.length, reviewed }
    run.progressInfo = {
      round: q.rounds.length,
      remaining: q.discover.length + q.todo.length + q.survey.length,
      reviewed,
      pendingReview: candidates.length - reviewed,
      repairs: q.todo.length,
      accepted: q.accepted ?? 0,
    }
    Object.assign(q, {
      candidates,
      reviews,
      withdraw: [...withdraw],
      gaps: run.gaps.filter(
        (g) =>
          g.reason !== run.error &&
          (!g.task || q.completed[g.task] || q.seen[g.task]) &&
          !g.receipt &&
          !g.source &&
          !g.asset,
      ),
      refs: [...evidence.keys()],
    })
    await save()
  }
  const take = (ids) => ids.map((id) => byId.get(id)).filter(Boolean)
  const known = (batch) =>
    priorClaims
      .filter((c) => c.deps.some((id) => batch.some((x) => x.id === id)))
      .slice(0, 30)
      .map((c) => ({
        id: c.id,
        subject: c.statement.subject,
        entity: c.entity,
        concept: c.objectModel.name,
        topic: c.statement.topic,
        text: c.statement.text,
      }))
  async function author(batch, stage, tasks) {
    run.phase = stage
    await checkpoint()
    const result = await ask(stage, {
      context: batch.map(context),
      known: known(batch),
      requests: tasks?.map((task, index) => ({
        ...task,
        index,
        priorAttempts: q.seen[task.id] ?? 0,
      })),
      examined:
        stage === 'survey' || stage === 'repair'
          ? candidates
              .filter((c) => c.refs.some((id) => batch.some((x) => x.id === id)))
              .map((c) => ({ subject: c.subject, text: c.text, fact: c.fact }))
              .slice(0, 64)
          : undefined,
      unresolved: prev?.gaps
        ?.filter((g) => batch.some((x) => x.id === g.ref || g.refs?.includes(x.id)))
        .slice(0, 15),
    })
    if (tasks) return result
    receive(result)
    if (stage === 'discover') {
      const reused = new Set(result.reuse ?? [])
      const covered = new Set(priorClaims.filter((c) => reused.has(c.id)).flatMap((c) => c.deps))
      for (const item of batch)
        if (
          !covered.has(item.id) &&
          !result.claims.some((c) => c.refs.includes(item.id)) &&
          !result.gaps.some((g) => g.ref === item.id)
        ) {
          run.gaps.push({ ref: item.id, reason: '未提交处置' })
        }
    }
  }
  async function reviewBatch() {
    run.phase = 'review'
    await checkpoint()
    const start = reviews.length,
      chunk = candidates.slice(start, start + 12)
    const anchors = new Set(
      chunk.flatMap((c) => c.refs.flatMap((id) => [id, ...(evidence.get(id)?.deps ?? [])])),
    )
    const blind = [
      ...discovery.filter((e) => anchors.has(e.id)),
      ...discovery.filter((e) => !anchors.has(e.id)),
    ].slice(0, 8)
    const result = await ask('review', {
      claims: chunk,
      blind,
      gaps: run.gaps.slice(-12),
      rechecking: chunk.length > 0 && chunk.every((_, i) => q.repaired.includes(start + i)),
    })
    check(
      Array.isArray(result.reviews) &&
        result.reviews.length === chunk.length &&
        chunk.every((_, i) => result.reviews.filter((r) => r.index === i).length === 1),
      'missing independent review',
    )
    q.reviewedEmpty = true
    for (const item of result.reviews) {
      const n = start + item.index,
        c = candidates[n]
      reviews.push({ ...item, index: n, fingerprint: digest(c) })
      if (item.verdict === 'repair') {
        const id = q.links[n] ?? digest(['repair', n, c])
        q.links[n] = id
        enqueue({
          id,
          index: n,
          claim: c,
          reason: item.reason,
          ref: c.subjectRef ?? c.refs.find((r) => byId.has(r)),
        })
      }
    }
    for (const { ref, right, kind, field, reason } of result.followUps ?? [])
      enqueue({ ref, right, kind, field, reason })
    run.gaps.push(...(result.gaps ?? []))
    for (const id of result.withdraw ?? [])
      if (priorClaims.some((c) => c.owner === run.owner && c.id === id)) withdraw.add(id)
    // An accepted draft may still fail the deterministic publication gate.
    const decisions = adjudicate(
      run.owner,
      chunk,
      result.reviews.map((v) => ({ ...v, fingerprint: digest(chunk[v.index]) })),
      [...evidence.values()],
      priorClaims,
      grants,
    )
    q.accepted = (q.accepted ?? 0) + decisions.approved.length
    for (const g of decisions.gaps) {
      const n = g.candidate + start,
        c = candidates[n]
      if (!reason.survey || !result.reviews.some((v) => v.index === g.candidate && v.verdict === 'accept'))
        continue
      const id = q.links[n] ?? digest(['repair', n, c])
      q.links[n] = id
      enqueue({
        id,
        index: n,
        claim: c,
        reason: g.reason,
        ref: c.subjectRef ?? c.refs.find((r) => byId.has(r)),
      })
    }
  }
  try {
    await checkpoint()
    while (
      q.discover.length ||
      q.todo.length ||
      q.survey.length ||
      reviews.length < candidates.length ||
      (!q.reviewedEmpty && discovery.length)
    ) {
      const round = {
        number: q.rounds.length + 1,
        accepted: q.accepted ?? 0,
        measures: evidence.size,
        candidates: candidates.length,
        reviewed: reviews.length,
      }
      if (q.discover.length && reviews.length === candidates.length) {
        const batch = take(q.discover.slice(0, 16))
        await author(batch, 'discover')
        q.discover.splice(0, 16)
        await checkpoint()
      }
      while (reviews.length < candidates.length || (!q.reviewedEmpty && discovery.length)) {
        await reviewBatch()
        await checkpoint()
      }
      if (!q.discover.length && q.todo.length) {
        // Group by related assets, keep one review batch worth of output in flight.
        const first = q.todo[0]
        const tasks = q.todo.filter((t) => t.ref === first.ref && t.right === first.right).slice(0, 6)
        const refs = tasks.flatMap((t) => [t.ref, t.right, ...(t.claim?.refs ?? [])])
        const batch = take([...new Set(refs.flatMap((r) => [r, ...(evidence.get(r)?.deps ?? [])]))])
        const previous = new Set(evidence.keys())
        const result = await author(batch, 'repair', tasks)
        const rows = result.results ?? (tasks.length === 1 ? [{ ...result, index: 0 }] : [])
        check(
          rows.length === tasks.length && tasks.every((_, i) => rows.filter((r) => r.index === i).length === 1),
          '补证结果缺少任务编号',
        )
        for (const [i, t] of tasks.entries()) {
          const row = rows.find((x) => x.index === i)
          const priorCount = candidates.length
          const mentions = (id, ref) => id === ref || evidence.get(id)?.deps?.includes(ref)
          const claims = row.claims.filter((c) => {
            if (!c.refs.some((id) => mentions(id, t.ref))) return false
            if (t.right && !c.refs.some((id) => mentions(id, t.right))) return false
            // A profile in refs cannot justify an unrelated numeric receipt.
            if (c.fact && !mentions(c.fact.ref, t.ref)) return false
            return true
          })
          const gaps = row.gaps.map((g) => ({ ...g, ref: t.ref, task: t.id }))
          if (claims.length !== row.claims.length || claims.length > 2)
            gaps.push({ task: t.id, ref: t.ref, reason: '补证结果超出本项范围，待重新核验' })
          receive({ claims: claims.slice(0, 2), gaps }, t)
          q.attempts ??= []
          q.attempts.push({
            id: t.id,
            round: round.number,
            ref: t.ref,
            kind: t.kind ?? 'repair',
            reason: t.reason,
            // Attribute only new receipts cited by this item's output.
            measures: new Set(
              claims.flatMap((c) => c.refs).filter((id) => !previous.has(id) && evidence.get(id)?.plan),
            ).size,
            proposed: candidates.length - priorCount,
            cost: { calls: job.calls, actions: job.actions, reads: job.reads },
          })
          q.todo.splice(q.todo.indexOf(t), 1)
          q.seen[t.id] = (q.seen[t.id] ?? 0) + 1
          if (candidates.length === priorCount && !gaps.length) {
            if (q.seen[t.id] < 2 && reason.survey) enqueue(t)
            else run.gaps.push({ ref: t.ref, task: t.id, reason: t.reason })
          } else if (!t.claim) q.completed[t.id] = true
        }
        await checkpoint()
      } else if (!q.discover.length && q.survey.length) {
        const batch = take(q.survey.slice(0, 12))
        const before = evidence.size
        await author(batch, 'survey')
        q.survey.splice(0, 12)
        // Check new evidence once more. Rewording a statement alone is not progress.
        if (before !== evidence.size) {
          q.surveyed ??= {}
          for (const x of batch) {
            const surveyKey = digest(
              [...evidence.values()].filter((e) => e.deps?.includes(x.id)).map((e) => e.id),
            )
            if (q.surveyed[x.id] !== surveyKey) {
              q.surveyed[x.id] = surveyKey
              q.survey.push(x.id)
            }
          }
        }
      }
      const result = {
        round: round.number,
        accepted: (q.accepted ?? 0) - round.accepted,
        measures: evidence.size - round.measures,
        proposed: candidates.length - round.candidates,
        reviewed: reviews.length - round.reviewed,
      }
      q.rounds.push(result)
      await checkpoint()
      await save([log(run.owner, 'round', { run: run.id, ...result })])
    }
  } catch (e) {
    if (job.signal.aborted || !/预算/.test(e.message) || !reviews.length) throw e
    run.incomplete = true
    run.error = '探索或复核预算耗尽，已保留未完成的检查'
  }
  if (run.incomplete) await checkpoint()
  if (run.incomplete)
    run.gaps.push({
      reason: run.error,
      remaining: q.todo.length + q.discover.length + q.survey.length + candidates.length - reviews.length,
    })
  const { approved, gaps } = decide()
  const closed = new Set()
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i],
      task = q.links[i]
    if (!task || gaps.some((g) => g.candidate === i)) continue
    const original = candidates.find((_, n) => q.links[n] === task)
    if (sameRequest(original, c)) closed.add(task)
  }
  run.gaps = run.gaps.filter((g) => !closed.has(g.task))
  run.gaps.push(...gaps.filter((g) => g.candidate < reviews.length && !closed.has(q.links[g.candidate])))
  return { approved, queue: q }
}
