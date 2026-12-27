import { digest } from './database.js'
import { verificationPlans, words } from './ontology.js'
import { keyKind, restricted } from './comparison.js'
import { log } from './audit.js'

const database = (b) => ['mysql', 'mongodb'].includes(b.type)
export function preflight({ bindings, locals }) {
  const ready = bindings.filter((b) => locals.some((r) => r.owner === b.id && r.evidence.length))
  const data = ready.filter(database)
  const participants = ready.map((b) => ({ id: b.id, name: b.name, compare: b.compare, type: b.type }))
  const reason =
    ready.length < 2
      ? '全局编译需要至少两个已采集来源'
      : data.length >= 2 && new Set(data.filter((b) => b.compare).map((b) => b.datasourceId)).size < 2
        ? '没有两个独立数据库已允许本地跨源比较，请在来源中核对授权'
        : ''
  return { participants, reason, ready: !reason }
}

// Names are hints for a technical check, never evidence for identity. In
// particular a bare "id" is not by itself a reason to compare two tables.
function roles(p, f) {
  const parts = words(f.path)
  const word = parts.join('_')
  const names = new Set()
  if (/_(id|code|no|key)$/.test(word)) names.add(word)
  if (/^(create_by|created_by|owner_id|creator_id|author_id|user_id)$/.test(word)) names.add('user_id')
  if (p.data.primaryKey?.length === 1 && p.data.primaryKey[0] === f.path) {
    const subject = words(p.asset.split('.').pop()).at(-1).replace(/s$/, '')
    if (subject) names.add(subject + '_id')
  }
  return names
}
export function crossPlans(profiles) {
  const channels = new Map(),
    pairs = new Map()
  for (const p of profiles)
    for (const f of p.data.fields) {
      if (restricted(f.path)) continue
      for (const role of roles(p, f)) {
        const bucket = channels.get(role) ?? []
        for (const { source, column } of bucket) {
          if (source.owner === p.owner) continue
          const ends = [
            { ref: source.id, keys: [column.path] },
            { ref: p.id, keys: [f.path] },
          ]
          if (source.asset + '#' + source.owner > p.asset + '#' + p.owner) ends.reverse()
          const plan = { op: 'measure', left: ends[0], right: ends[1] }
          const tenancy = [source, p].map((x) =>
            x.data.fields.find((y) => /^(tenant_?id|tenant_?code)$/i.test(y.path)),
          )
          const blocked =
            !keyKind(f) || keyKind(f) !== keyKind(column)
              ? '键类型不确定或不兼容'
              : tenancy.some(Boolean) && role !== 'tenant_id'
                ? '存在租户边界，需要复合键定义'
                : null
          pairs.set(digest(plan), { plan, blocked, role })
        }
        bucket.push({ source: p, column: f })
        channels.set(role, bucket)
      }
    }
  return [...pairs.values()]
}
function fair(plans) {
  const lanes = new Map()
  for (const x of plans) {
    const lane = lanes.get(x.plan.left.ref) ?? []
    lane.push(x)
    lanes.set(x.plan.left.ref, lane)
  }
  const items = []
  while (lanes.size)
    for (const [key, lane] of lanes) {
      items.push(lane.shift())
      if (!lane.length) lanes.delete(key)
    }
  return items
}
export function agenda(global, profiles, sources) {
  const items = global
    ? crossPlans(profiles)
    : verificationPlans(profiles, sources[0]).map((plan) => ({ plan }))
  const index = new Map(profiles.map((p) => [p.id, p]))
  return fair(items).map(({ plan, role, blocked }) => {
    const ends = [plan.left, plan.right].filter(Boolean)
    const assets = ends.map((end) => index.get(end.ref))
    if (global && assets.some((p) => !sources.find((b) => b.id === p.owner)?.compare))
      blocked = '来源未授权比较'
    if (assets.some((p) => p.data.rows === 0)) blocked = '空资产，待出现数据'
    return {
      id: digest(plan),
      role,
      plan,
      reason: blocked,
      state: blocked ? 'blocked' : 'pending',
      cross: global,
    }
  })
}
export async function verifyAgenda({ items, job, run, executeRequest, save, evidence }) {
  run.phase = 'verification'
  run.checks = { scheduled: items.length, processed: 0, blocked: 0 }
  run.work = items
  const cached = new Map([...evidence.values()].filter((e) => e.plan).map((e) => [digest(e.plan), e]))
  let pending = 0
  for (const item of items) {
    const { plan } = item
    if (item.reason) {
      run.gaps.push({
        task: item.id,
        ref: plan.left.ref,
        refs: [plan.left.ref, plan.right?.ref].filter(Boolean),
        reason: item.reason,
      })
      run.checks.blocked++
      continue
    }
    const old = cached.get(item.id)
    if (!old && job.budget.reads - job.reads < (plan.right ? 2 : 1)) {
      pending++
      continue
    }
    job.signal.throwIfAborted()
    let receipt = old ?? (await executeRequest({ plan }, 'verification'))
    if (
      receipt.retryable &&
      /timeout|connection|temporar|超时/i.test(receipt.reason) &&
      job.reads + 2 <= job.budget.reads
    ) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      receipt = await executeRequest({ plan, retry: true }, 'verification')
    }
    item.receipt = receipt.id
    item.state = receipt.status ?? (receipt.data.truncated ? 'incomplete' : old ? 'reused' : 'verified')
    item.reason = receipt.reason
    if (receipt.data?.kind === 'measure') {
      const d = receipt.data
      item.observed = {
        intersection: d.i,
        matchedLeft: d.matchedLeft,
        matchedRight: d.matchedRight,
        joinRows: d.joinRows,
      }
    }
    if (receipt.data?.truncated)
      run.gaps.push({ ref: plan.left.ref, task: item.id, reason: '结果超出可列举范围，保留截断状态' })
    run.checks.processed++
    await save([
      log(run.owner, 'verification', {
        run: run.id,
        op: plan.op,
        task: item.id,
        ref: receipt.id,
        state: item.state,
      }),
    ])
  }
  run.checks.pending = pending
  if (pending) {
    run.incomplete = true
    run.error = '读取预算不足，未完成的重点检查保留待续'
    run.gaps.push({ reason: run.error, count: pending })
  }
}

export function objectCandidates(profiles) {
  return profiles.map((e) => ({
    source: e.owner,
    ref: e.id,
    asset: e.asset,
    handle: digest([e.owner, e.asset]),
    keys: e.data.primaryKey ?? [],
    alternatives: e.data.indexes?.filter((i) => i.unique).map((i) => i.columns) ?? [],
  }))
}
