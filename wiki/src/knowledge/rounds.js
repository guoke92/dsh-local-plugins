import { reviewedTopics } from './understanding.js'
import { direct } from './controller.js'
import { prepareCandidate, objectRegistry, scalarKey } from './candidates.js'
import { check } from '@local/contracts'
import { digest } from './database.js'
import { log } from './audit.js'
import { adjudicate } from './publication.js'

// The queue contains model proposals and receipt IDs only. No database rows.
// A successful release discards it unless there is unfinished work.
export async function exploreRounds({
  onStage,
  executeRequest,
  obligations = [],
  run,
  job,
  save,
  discovery,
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
        op: t.plan.op,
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
      fieldCount: d.fields?.length,
      fields: d.fields?.slice(0, 24).map((f) => f.path),
      excerpt: d.fragments?.[0]?.text.slice(0, 300),
    }
  }
  job.obligations = obligations
  const pending = run.queue ?? carry?.queue
  const q =
    pending && pending.refs.every((id) => evidence.has(id))
      ? pending
      : {
          refs: discovery.map((x) => x.id),
          discover: [],
          todo: [],
          seen: {},
          candidates: [],
          reviews: [],
          withdraw: [],
          gaps: [],
          links: {},
          rounds: [],
        }
  q.completed ??= {}
  run.queue = q
  candidates.push(...q.candidates)
  reviews.push(...q.reviews)
  q.withdraw.forEach((id) => withdraw.add(id))
  run.gaps.push(...q.gaps.filter((g) => !g.receipt || [...failed.values()].some((f) => f.id === g.receipt)))
  const grants = new Set(sources.filter((b) => b.allowQuery).map((b) => b.id))
  const decisionScope = digest([run.id, run.manifest])
  const decide = () =>
    adjudicate(run.owner, candidates, reviews, [...evidence.values()], priorClaims, grants, decisionScope)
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
    // Distinct interpretations of one measurement require their own review.
    if (c.measurement && c.text !== c.measurement.text) return digest(c)
    if (evidence.get(c.fact?.ref)?.data.kind === 'presence') {
      const scalar = scalarKey(c)
      if (scalar) return scalar
    }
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
  let registry = objectRegistry([...priorClaims, ...decide().approved].filter((c) => !withdraw.has(c.id)))
  const requests = new Map(candidates.filter((x) => x.proposalId).map((x) => [x.proposalId, digest(x)]))
  const proposed = new Set(candidates.map(signature))
  // Skip unchanged, already approved scalar measurements only. Changed
  // dependencies, explicit replacements and withdrawn claims require review.
  for (const prior of priorClaims) {
    const key = scalarKey(prior.statement)
    if (key && prior.owner === run.owner && evidence.get(prior.statement.fact.ref)?.data.kind === 'presence')
      proposed.add(key)
  }
  job.registry = registry
  job.approved = [...priorClaims, ...decide().approved].filter((c) => !withdraw.has(c.id))
  q.repaired ??= []
  function receive(result, task) {
    check(Array.isArray(result.claims) && Array.isArray(result.gaps), 'need claims and gaps')
    // Preserve model order within an object, without changing any reviewed
    // prefix or the indexes used by a repair checkpoint.
    const groups = new Map()
    for (const raw of result.claims) {
      const key = digest([
        raw?.subjectRef ?? raw?.left ?? raw?.refs?.[0],
        raw?.concept?.objectKey ?? raw?.subject,
      ])
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(raw)
    }
    const before = candidates.length
    for (const raw of [...groups.values()].flat()) {
      let c
      try {
        c = prepareCandidate(raw, evidence, sources, registry)
        if (c.proposalId !== undefined) {
          check(
            typeof c.proposalId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(c.proposalId),
            '无效的提案编号',
          )
          const last = requests.get(c.proposalId)
          check(!last || last === digest(c), '提案编号已提交不同内容，请换新编号并重新复核')
          requests.set(c.proposalId, digest(c))
        }
        if (c.replaces)
          check(
            priorClaims.some((x) => x.owner === run.owner && x.id === c.replaces),
            '仅可替换本范围内的旧结论，跨源补充请独立提交',
          )
      } catch (error) {
        run.gaps.push({
          ref: raw?.subjectRef ?? raw?.refs?.[0],
          task: task?.id,
          reason: '候选预检未通过 · ' + error.message,
        })
        continue
      }
      if (digest(raw) !== digest(c)) {
        q.normalized ??= []
        const changed = [...new Set([...Object.keys(raw), ...Object.keys(c)])].filter(
          (k) => JSON.stringify(c[k]) !== JSON.stringify(raw[k]),
        )
        q.normalized.push({
          before: digest(raw),
          after: digest(c),
          added: c.refs.filter((id) => !raw.refs.includes(id)),
          changed,
        })
      }
      const key = signature(c)
      if (proposed.has(key)) {
        q.duplicates = (q.duplicates ?? 0) + 1
        continue
      }
      proposed.add(key)
      if (task) q.repaired.push(candidates.length)
      if (task?.claim && sameRequest(task.claim, c)) {
        q.links[candidates.length] = task.id
        // Only a linked repair inherits the original object's mission.
        const origin = digest(task.claim)
        for (const mission of Object.values(run.understanding?.tasks ?? {})) {
          if (mission.focus && mission.fingerprints?.includes(origin)) mission.fingerprints.push(digest(c))
        }
      }
      if (candidates.length === reviews.length) q.waitingSince = Date.now()
      candidates.push(c)
    }
    run.gaps.push(...result.gaps)
    for (const { ref, right, kind, field, reason } of result.followUps ?? [])
      enqueue({ ref, right, kind, field, reason })
    return candidates.slice(before)
  }
  async function checkpoint() {
    const reviewed = reviews.length
    run.reviewProgress = { total: candidates.length, reviewed }
    run.progressInfo = {
      round: q.rounds.length,
      remaining: q.discover.length + q.todo.length,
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
    [...decide().approved, ...priorClaims]
      .filter((c) => !withdraw.has(c.id))
      .filter((c) => c.deps.some((id) => batch.some((x) => x.id === id)))
      .slice(0, 30)
      .map((c) => ({
        id: c.id,
        canReplace: c.owner === run.owner,
        subject: c.statement.subject,
        entity: registry.some((r) => r.claim === c.id) ? c.entity : undefined,
        concept: c.objectModel.name,
        topics: reviewedTopics(c),
        topic: c.statement.topic,
        text: c.statement.text,
      }))
  async function author(batch, stage, tasks) {
    run.phase = stage
    await checkpoint()
    const result = await ask(stage, {
      context: batch.map(context),
      mission: stage === 'discover' ? run.understanding?.queue?.[0] : undefined,
      activeObjects:
        stage === 'discover' && run.understanding?.queue?.[0]?.focus
          ? registry
              .filter((x) => x.ref === run.understanding.queue[0].focus.ref)
              .slice(-10)
              .map(({ entity, claim, objectKey, name, role, grain, keys }) => ({
                entity,
                claim,
                objectKey,
                name,
                role,
                grain,
                keys,
              }))
          : undefined,
      obligations: obligations.filter(
        (g) => g.state === 'verify' && g.refs.some((ref) => batch.some((x) => x.id === ref)),
      ),

      questions: run.understanding?.unknown.filter((x) => batch.some((p) => p.id === x.ref)),
      known: known(batch),
      registry: registry
        .filter((x) => batch.some((p) => p.id === x.ref))
        .sort(
          (a, b) =>
            Number(b.claim === run.understanding?.queue?.[0]?.focus?.claim) -
            Number(a.claim === run.understanding?.queue?.[0]?.focus?.claim),
        )
        .slice(0, 48),
      requests: tasks?.map((task, index) => ({
        ...task,
        index,
        priorAttempts: q.seen[task.id] ?? 0,
      })),
      examined:
        stage === 'repair'
          ? candidates
              .filter((c) => c.refs.some((id) => batch.some((x) => x.id === id)))
              .map((c) => ({ subject: c.subject, text: c.text, fact: c.fact }))
              .slice(0, 64)
          : undefined,
      unresolved: [...run.gaps, ...(prev?.gaps ?? [])]
        ?.filter((g) => batch.some((x) => x.id === g.ref || g.refs?.includes(x.id)))
        .slice(0, 15),
    })
    if (tasks) return result
    const admitted = receive(result)
    if (stage === 'discover') {
      const reused = new Set(result.reuse ?? [])
      const covered = new Set(priorClaims.filter((c) => reused.has(c.id)).flatMap((c) => c.deps))
      for (const item of batch)
        if (
          !covered.has(item.id) &&
          !admitted.some((c) => c.refs.includes(item.id)) &&
          !result.gaps.some((g) => g.ref === item.id)
        ) {
          run.gaps.push({ ref: item.id, reason: '未提交处置' })
        } else covered.add(item.id)
      return batch.map((x) => x.id).filter((id) => covered.has(id))
    }
  }
  function reviewPacket(start) {
    const chunk = []
    let bytes = 0
    for (const candidate of candidates.slice(start, start + 12)) {
      bytes += Buffer.byteLength(JSON.stringify(candidate))
      if (chunk.length && bytes > 14500) break
      chunk.push(candidate)
    }
    const anchors = new Set(
      chunk.flatMap((c) => c.refs.flatMap((id) => [id, ...(evidence.get(id)?.deps ?? [])])),
    )
    const blind = chunk.length ? discovery.filter((e) => anchors.has(e.id)) : discovery.slice(0, 8)
    return {
      mappings: registry.filter((x) =>
        chunk.some(
          (c) =>
            c.dependsOn?.includes(x.claim) ||
            c.evolution?.before?.includes(x.claim) ||
            c.replaces === x.claim,
        ),
      ),
      claims: chunk,
      focusChecks: Object.values(run.understanding?.tasks ?? {})
        .filter((t) => t.focus && chunk.some((c) => c.resolves?.includes(t.key)))
        .map((t) => ({ key: t.key, focus: t.focus, goal: t.goal })),
      obligations: [...obligations, ...(run.understanding?.unknown ?? [])].filter((g) =>
        chunk.some((c) => c.resolves?.includes(g.id)),
      ),
      blind,
      gaps: run.gaps
        .filter((g) => anchors.has(g.ref) || (Array.isArray(g.refs) && g.refs.some((id) => anchors.has(id))))
        .slice(-8),
      rechecking: chunk.length > 0 && chunk.every((_, i) => q.repaired.includes(start + i)),
    }
  }
  // Independent read-only reviews may finish out of order. Advance only a
  // contiguous prefix, with the other submission cached by its packet digest.
  async function reviewBatch() {
    run.phase = 'review'
    await checkpoint()
    const first = reviewPacket(reviews.length)
    const next = reviews.length + first.claims.length
    const packets = [first]
    if (
      reason.parallelReview &&
      next < candidates.length &&
      job.calls + 2 <= job.budget.calls &&
      job.actions +
        Math.min(
          96,
          16 + 3 * (first.claims.length + Math.min(12, candidates.length - next)) + first.blind.length * 2,
        ) <=
        job.budget.actions
    )
      packets.push(reviewPacket(next))
    const results = await Promise.allSettled(
      packets.map(async (packet) => {
        try {
          return await ask('review', packet)
        } catch (e) {
          if (
            !/本批连续工具错误|模型未提交结构化结果/.test(e.message) ||
            job.signal.aborted ||
            job.calls >= job.budget.calls ||
            job.actions + 8 > job.budget.actions ||
            run.reviewRecovery
          )
            throw e
          // One fresh, independent reviewer per run can recover from a malformed
          // call loop. No verdict or evidence-read credit crosses the boundary.
          run.reviewRecovery = true
          await save([log(run.owner, 'review-retry', { run: run.id, count: packet.claims.length })])
          return ask('review', packet)
        }
      }),
    )
    for (const [i, outcome] of results.entries()) {
      if (outcome.status === 'rejected') {
        // Flush a complete reviewed prefix even if the concurrent reviewer
        // never submits. Keep the remaining candidates and their indices intact.
        if (
          !job.signal.aborted &&
          onStage &&
          (q.accepted > (q.published ?? 0) || withdraw.size > (q.revoked ?? 0))
        )
          await onStage(decide().approved, q)
        throw outcome.reason
      }
      applyReview(reviews.length, packets[i].claims, outcome.value)
      await checkpoint()
    }
  }
  function applyReview(start, chunk, result) {
    check(
      Array.isArray(result.reviews) &&
        result.reviews.length === chunk.length &&
        chunk.every((_, i) => result.reviews.filter((r) => r.index === i).length === 1),
      'missing independent review',
    )
    q.reviewedEmpty = true
    q.reviewBatches ??= []
    q.reviewBatches.push({
      first: start,
      size: chunk.length,
      bytes: Buffer.byteLength(JSON.stringify(chunk)),
    })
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
    const decisions = decide()
    job.approved = [...priorClaims, ...decisions.approved].filter((c) => !withdraw.has(c.id))
    registry = objectRegistry(job.approved)
    job.registry = registry
    for (const task of Object.values(run.understanding?.tasks ?? {})) {
      if (task.end > reviews.length || task.end === task.start) continue
      task.rejected = decisions.gaps
        .filter((g) => g.candidate >= task.start && g.candidate < task.end)
        .map((g) => g.candidate)
      task.state = task.rejected.length ? 'disputed' : 'reviewed'
    }
    q.accepted = decisions.approved.length
    q.disputes = decisions.gaps
      .filter((g) => Number.isInteger(g.candidate) && g.candidate < reviews.length)
      .map((g) => ({
        ref: candidates[g.candidate]?.subjectRef,
        reason: g.reason,
        task: candidates[g.candidate]?.proposalId,
      }))
    for (const g of decisions.gaps) {
      if (g.candidate < start || g.candidate >= start + chunk.length || !Number.isInteger(g.candidate))
        continue
      const n = g.candidate,
        c = candidates[n]
      // A missing authority cannot be created by rephrasing the same observation.
      if (
        /missing rule definition|missing metric definition|invalid replacement|missing declaration/.test(
          g.reason,
        )
      )
        continue
      if (
        !reason.repair ||
        !result.reviews.some((v) => v.index === g.candidate - start && v.verdict === 'accept')
      )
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
      !run.understanding?.done ||
      q.discover.length ||
      q.todo.length ||
      reviews.length < candidates.length ||
      (!q.reviewedEmpty && discovery.length)
    ) {
      if (!q.todo.length && reviews.length === candidates.length && !run.understanding?.done) {
        if (!run.understanding?.queue.length || run.understanding.replan) {
          run.phase = 'control'
          await direct({
            sources,
            obligations,
            run,
            ask,
            evidence,
            discovery,
            known: [...priorClaims, ...decide().approved].filter((c) => !withdraw.has(c.id)),
            save,
            executeRequest,
          })
        }
        if (run.incomplete) break
        if (!run.understanding.queue.length && !run.understanding.done) continue
        const mission = run.understanding.queue[0]
        if (mission?.prerequisites?.some((id) => !job.approved.some((c) => c.id === id))) {
          run.understanding.queue.shift()
          run.gaps.push({ ref: mission.refs[0], task: mission.key, reason: '前提已撤回，请重新规划' })
          await checkpoint()
          continue
        }
        if (mission) q.discover = mission.refs
        else {
          for (const item of run.understanding.unknown)
            run.gaps.push({ ...item, reason: item.reason + '。重查条件为' + item.reopen })
          break
        }
      }
      const round = {
        number: q.rounds.length + 1,
        accepted: q.accepted ?? 0,
        measures: evidence.size,
        candidates: candidates.length,
        reviewed: reviews.length,
      }
      if (q.discover.length && reviews.length === candidates.length) {
        const batch = take(q.discover.slice(0, 16))
        const state = run.understanding
        const task = state.queue[0]
        const logEntry = ((state.tasks ??= {})[task.key] ??= { ...task, attempts: 0 })
        Object.assign(logEntry, {
          attempts: logEntry.attempts + 1,
          lease: run.rev,
          state: 'running',
          start: candidates.length,
        })
        const handled = await author(batch, 'discover')
        Object.assign(logEntry, {
          handled,
          ...(task.focus ? { fingerprints: candidates.slice(logEntry.start).map((c) => digest(c)) } : {}),
          end: candidates.length,
          state: candidates.length > logEntry.start ? 'review' : 'examined',
        })
        state.queue.shift()
        run.understanding.covered = [...new Set([...run.understanding.covered, ...handled])]
        q.discover = []
        await checkpoint()
      }
      while (reviews.length < candidates.length || (!q.reviewedEmpty && discovery.length)) {
        // Accumulate small independent repairs before paying for another review.
        // Flush at six, at a stage boundary, or before the review reserve is needed.
        const next = candidates.length - reviews.length
        if (
          Date.now() - q.waitingSince < 90000 &&
          next > 0 &&
          next < 6 &&
          q.todo.length &&
          !q.discover.length &&
          q.repaired.includes(reviews.length) &&
          job.calls + 1 < job.budget.calls &&
          job.actions + 30 < job.budget.actions * 0.95
        )
          break
        await reviewBatch()
        // Do not wait for the entire discovery queue to drain before the first
        // release. Only submit the independently adjudicated prefix.
        if (onStage && !q.published && q.accepted && reviews.length < candidates.length) {
          await onStage(decide().approved, q)
        }
      }
      if (
        onStage &&
        reviews.length &&
        (q.accepted > (q.published ?? 0) || withdraw.size > (q.revoked ?? 0)) &&
        (!q.published || q.accepted - q.published >= 12 || withdraw.size > (q.revoked ?? 0))
      ) {
        const { approved } = decide()
        await onStage(approved, q)
      }
      if (!q.discover.length && q.todo.length) {
        // Keep each repair request scoped to its actual endpoints.
        const first = q.todo[0]
        const capacity = Math.max(1, Math.floor((12 - candidates.length + reviews.length) / 2))
        const tasks = q.todo
          .filter(
            (t) =>
              (t.ref === first.ref && t.right === first.right) ||
              (reason.batchRepair &&
                !t.right &&
                !first.right &&
                evidence.get(t.ref)?.owner === evidence.get(first.ref)?.owner &&
                !t.claim?.right &&
                !first.claim?.right &&
                (t.claim?.refs ?? []).every(
                  (id) => evidence.get(id)?.owner === evidence.get(first.ref)?.owner,
                )),
          )
          .slice(0, Math.min(capacity, 6))
        const refs = tasks.flatMap((t) => [t.ref, t.right, ...(t.claim?.refs ?? [])])
        const batch = take([...new Set(refs.flatMap((r) => [r, ...(evidence.get(r)?.deps ?? [])]))])
        const previous = new Set(evidence.keys())
        const result = await author(batch, 'repair', tasks)
        const rows = result.results ?? (tasks.length === 1 ? [{ ...result, index: 0 }] : [])
        check(
          rows.length === tasks.length &&
            tasks.every((_, i) => rows.filter((r) => r.index === i).length === 1),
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
            if (q.seen[t.id] < 2 && reason.repair) enqueue(t)
            else run.gaps.push({ ref: t.ref, task: t.id, reason: t.reason })
          } else if (!t.claim) q.completed[t.id] = true
        }
        await checkpoint()
      }
      const result = {
        round: round.number,
        accepted: (q.accepted ?? 0) - round.accepted,
        measures: evidence.size - round.measures,
        proposed: candidates.length - round.candidates,
        reviewed: reviews.length - round.reviewed,
      }
      // Return substantive discoveries and disputes to the planner before
      // exhausting an old queue. Keep all already measured missions resumable.
      const state = run.understanding
      if (
        run.owner !== 'global' &&
        ['mysql', 'mongodb'].includes(sources[0]?.type) &&
        state?.queue.length &&
        (result.measures >= 8 || (result.reviewed >= 4 && result.accepted * 2 < result.reviewed))
      )
        state.replan = true
      q.rounds.push(result)
      await checkpoint()
      await save([log(run.owner, 'round', { run: run.id, ...result })])
    }
  } catch (e) {
    if (job.signal.aborted || !/预算/.test(e.message) || !reviews.length) throw e
    run.incomplete = true
    run.error = /本批连续工具错误/.test(e.message)
      ? '复核工具连续报错，已保留未审候选和完成的检查'
      : '探索或复核预算耗尽，已保留未完成的检查'
  }
  if (run.incomplete) await checkpoint()
  if (run.incomplete)
    run.gaps.push({
      reason: run.error,
      remaining: q.todo.length + q.discover.length + candidates.length - reviews.length,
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
