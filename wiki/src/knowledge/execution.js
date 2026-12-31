import { AsyncLocalStorage } from 'node:async_hooks'
import { digest, record, uid } from './database.js'

// One stream per run. SQLite row order is authoritative, including parallel
// completions with identical timestamps. No prompts or row values in the log.
export async function execution(db, run, guard) {
  const context = new AsyncLocalStorage()
  const prior = await db.list('execution', run.id)
  const last = new Map(),
    verdicts = new Map(),
    authors = new Map()
  const repairOrigins = new Map(),
    receipts = new Map()
  let controller, previousReview, rework
  for (const e of prior.reverse()) {
    if (e.key) last.set(e.key, e.node)
    if (e.stage === 'repair' && e.event === 'start') repairOrigins.set(e.node, e.depends?.[0])
    if (e.event !== 'end' || e.state === 'failed') continue
    if (e.stage === 'measure') receipts.set(e.receipt, e.node)
    if (e.state === 'rework') rework = e.node
    if (e.stage === 'control') controller = e.node
    if (e.stage === 'review') previousReview = e.node
    for (const key of e.checked ?? []) verdicts.set(key, e.node)
    for (const key of e.proposed ?? []) authors.set(key, e.node)
  }
  const fingerprint = (c) => digest([c?.subject, c?.text, c?.refs])
  const write = (data) =>
    db.commit(
      [
        record('execution', run.id, {
          attempt: run.attempt,
          ...data,
        }),
      ],
      [guard],
    )
  const distinct = (ids) => [...new Set(ids.filter(Boolean))]
  async function span(stage, data, work, summarize = () => ({})) {
    const node = uid()
    const parent = context.getStore()?.node ?? data.parent
    const revisit = last.get(data.key) ?? data.revisit
    if (data.key) last.set(data.key, node)
    await write({ ...data, node, stage, event: 'start', parent, revisit })
    const active = { node }
    if (stage === 'repair') repairOrigins.set(node, data.depends?.[0])
    let result
    try {
      result = await context.run(active, work)
    } catch (err) {
      await write({ event: 'end', node, stage, state: 'failed' })
      throw err
    }
    const summary = summarize(result, node)
    await write({ event: 'end', node, stage, state: active.reused ? 'reused' : 'done', ...summary })
    return result
  }
  function agent(stage, packet, work) {
    const claims = packet.claims ?? []
    const requests = packet.requests ?? []
    const checked = claims.map(fingerprint)
    const input = { count: packet.items?.length ?? packet.assets?.length ?? packet.context?.length }
    if (stage === 'control')
      Object.assign(input, { revisit: controller, depends: distinct([previousReview, rework]) })
    if (stage === 'discover')
      Object.assign(input, {
        parent: controller,
        depends: distinct((packet.mission?.receipts ?? []).map((r) => receipts.get(r.id))),
        mission: packet.mission?.key,
        key: digest([stage, packet.mission?.key ?? packet.mission]),
      })
    if (stage === 'review') {
      const deps = distinct(checked.map((k) => authors.get(k)))
      Object.assign(input, {
        count: claims.length,
        parent: deps[0] ?? controller,
        depends: deps,
        key: digest([stage, checked]),
        revisit: packet.rechecking ? repairOrigins.get(deps[0]) : undefined,
      })
    }
    if (stage === 'repair') {
      const deps = distinct(requests.map((r) => verdicts.get(fingerprint(r.claim))))
      Object.assign(input, {
        count: requests.length,
        parent: controller,
        depends: deps,
        revisit: deps[0] ?? previousReview,
        key: digest([stage, requests.map((r) => r.id)]),
      })
    }
    return span(stage, input, work, (result, node) => {
      if (stage === 'control') {
        controller = node
        return { count: result?.tasks?.length }
      }
      if (stage === 'review') {
        previousReview = node
        for (const k of checked) verdicts.set(k, node)
        return { checked, repairs: result?.reviews?.filter((x) => x.verdict === 'repair').length }
      }
      if (stage === 'discover' || stage === 'repair') {
        const proposed = (result?.claims ?? result?.results?.flatMap((x) => x.claims ?? []) ?? []).map(
          fingerprint,
        )
        for (const k of proposed) authors.set(k, node)
        return { proposed, count: proposed.length }
      }
      return {}
    })
  }
  return {
    span,
    agent,
    bind: (fn) => AsyncLocalStorage.bind(fn),
    reuse() {
      const active = context.getStore()
      if (active) active.reused = true
    },
    measurement: (op, work) =>
      span('measure', { op, parent: controller }, work, (r, node) => {
        if (r?.id) receipts.set(r.id, node)
        return { receipt: r?.id, state: ['failed', 'refused'].includes(r?.status) ? r.status : 'done' }
      }),
    publication: (interim, work) =>
      span(
        interim ? 'interim' : 'publish',
        { depends: distinct([previousReview]), revisit: rework },
        work,
        (retry, node) => {
          if (retry) {
            rework = node
            return { state: 'rework' }
          }
          return {
            release: interim ? run.latestStage : (run.release ?? run.unchanged),
            state: run.unchanged ? 'reused' : 'done',
          }
        },
      ),
  }
}
