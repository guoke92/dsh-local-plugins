import { comparable, streamComparison, restricted } from './comparison.js'
const operations = ['presence', 'domain', 'measure', 'summarize', 'array', 'equation', 'balance']
import { check } from '@local/contracts'
import { record, now, digest } from './database.js'
import { GLOBAL, index, uniq } from './publication.js'
import { keyPushdown, compare, domain, measure, presence, endpointFields } from './evidence.js'
import { refsValid, failure, log } from './audit.js'

export async function workOrders({
  db,
  run,
  job,
  save,
  sources,
  valid,
  reader,
  evidence,
  grants,
  prev,
  frozen,
  force,
  freshness,
  newProof,
  oldProof,
  additions,
}) {
  const { owner } = run
  const global = owner === GLOBAL
  const bindings = index(sources)
  const getEndpoint = (spec) => {
    const e = evidence.get(spec.ref)
    check(
      e?.data.kind === 'profile',
      e?.plan
        ? '工单端点需要原始画像，请用回执 plan.left.ref 或 plan.right.ref'
        : '工单端点需要 index 中的 profile.id',
    )
    const b = bindings.get(e.owner)
    const endpoint = { ...spec, table: e.asset }
    check(
      endpointFields(endpoint).every((k) => typeof k === 'string' && k.length),
      'invalid field',
    )
    for (const [field, value] of Object.entries(endpoint.filter ?? {})) {
      const type = e.data.fields.find((f) => f.path === field)?.declared
      if (b.type === 'mysql' && /^bigint\b/i.test(type))
        check(
          typeof value === 'string' && /^-?(0|[1-9]\d*)$/.test(value),
          'BIGINT filter must use an exact decimal string',
        )
      if (b.type === 'mysql' && /^(int|tinyint|mediumint|smallint)\b/i.test(type))
        check(Number.isSafeInteger(value), 'integer filter must use a number')
    }
    const names = e.data.fields.map((f) => f.path)
    check(
      endpointFields(endpoint).every((k) => names.includes(k)),
      'unknown field',
    )
    return { e, b, endpoint, read: reader(b, [e.asset], job) }
  }
  const failed = new Map()
  for (const f of await db.many(
    'receipt',
    uniq([...(run.failures ?? []), ...(prev?.failures ?? []), ...frozen.flatMap((r) => r.failures ?? [])]),
  ))
    if (
      f &&
      refsValid(f, grants) &&
      f.deps.every((id) => evidence.has(id)) &&
      (f.run === run.id || (!force && !f.retryable && Date.parse(f.at) + freshness > Date.now()))
    )
      failed.set(f.signature, f)
  const request = async (plan) => {
    check(operations.includes(plan.op), 'unsupported work order')
    check(Array.isArray(plan.left?.keys) && plan.left.keys.length, 'keys required')
    check(plan.op === 'measure' ? Array.isArray(plan.right?.keys) : !plan.right, 'unexpected endpoint')
    if (['domain', 'presence', 'array', 'balance', 'equation'].includes(plan.op))
      check(
        Object.keys(plan.left).every((k) => ['ref', 'keys'].includes(k)),
        'statistics cover the complete field',
      )
    const a = getEndpoint(plan.left)
    const b = plan.op === 'measure' ? getEndpoint(plan.right) : null
    const deps = uniq([a.e.id, ...(b ? [b.e.id] : [])])
    const cross = b && a.b.id !== b.b.id
    if (cross) {
      check(global && a.b.compare && b.b.compare, 'local comparison not authorized')
      check(a.b.datasourceId !== b.b.datasourceId, '重复绑定不能作为独立跨源输入')
      const tenants = [a, b].map((x) => x.e.data.fields.find((y) => /^tenant_?(id|code)$/i.test(y.path))?.path)
      if (tenants.some(Boolean)) {
        const pos = plan.left.keys.indexOf(tenants[0])
        check(
          tenants.every(Boolean) && pos >= 0 && plan.right.keys[pos] === tenants[1],
          '租户边界需要有序复合键',
        )
      }
      check(![...endpointFields(a.endpoint), ...endpointFields(b.endpoint)].some(restricted), 'restricted key')
    }
    if (a.b.type === 'mongodb' && ['domain', 'presence'].includes(plan.op)) {
      const f = plan.left.keys[0]
      check(
        !a.e.data.fields.some((x) => x.arrays && (f === x.path || f.startsWith(x.path + '.'))),
        '数组字段需使用 array 检查，先确认元素粒度',
      )
    }
    const cached = [...evidence.values()].find(
      (e) => e.plan && digest(e.plan) === digest(plan) && e.expires > Date.now(),
    )
    if (cached) return cached
    const started = now()
    let data
    const large = a.e.data.rows > job.budget.rows || b?.e.data.rows > job.budget.rows
    const mongo =
      large &&
      !cross &&
      a.b.type === 'mongodb' &&
      [a, b]
        .filter(Boolean)
        .every(
          (x) =>
            Object.keys(x.endpoint).every((k) => ['keys', 'ref', 'table'].includes(k)) &&
            x.endpoint.keys.every(
              (k) => !/password|secret|token|credential|email|phone|mobile|身份证|密码|手机|密钥/i.test(k),
            ),
        )
    const keys = cross && comparable(a, b)
    if (
      cross &&
      [a, b].every((x) => Object.keys(x.endpoint).every((k) => ['ref', 'table', 'keys'].includes(k)))
    )
      check(keys, 'incompatible key types')
    if (keys) {
      data = { ...(await streamComparison(a, b, keys, job, valid)), started, ended: now() }
    } else if (plan.op === 'array') {
      check(
        a.b.type === 'mongodb' && plan.left.keys.length === 1 && !restricted(plan.left.keys[0]),
        'unsupported array',
      )
      data = await a.read({ op: 'array', field: plan.left.keys[0], table: a.e.asset })
    } else if (['equation', 'balance'].includes(plan.op)) {
      const fields = plan.left.keys
      const types = fields.map((k) => a.e.data.fields.find((f) => f.path === k).declared)
      const isBalance = plan.op === 'balance'
      check(
        a.b.type === 'mysql' && !fields.some(restricted) && fields.length === (isBalance ? 4 : 3),
        'unsupported rule',
      )
      const operands = types.slice(isBalance ? 2 : 0)
      check(
        operands.every((t) => /^(decimal|numeric|bigint|int|smallint|tinyint)\b/i.test(t)),
        'exact arithmetic requires decimal or integer fields',
      )
      if (isBalance)
        check(
          types.slice(0, 2).every((t) => /^(bigint|int|smallint|tinyint)\b/i.test(t)),
          'integer identity and order required',
        )
      const scale = Math.max(...operands.map((t) => Number(t.match(/,\s*(\d+)/)?.[1] ?? 0)))
      data = await a.read({
        op: plan.op,
        fields,
        table: a.e.asset,
        signal: job.signal,
        scale,
        maxRows: job.budget.scanRows - job.scanned,
      })
      if (isBalance) job.scanned += data.rows
    } else if (
      (large || a.e.data.primaryKey?.length) &&
      ['summarize', 'measure'].includes(plan.op) &&
      (mongo || keyPushdown(a, b))
    ) {
      const tables = uniq([a.e.asset, ...(b ? [b.e.asset] : [])])
      const stats = await reader(
        a.b,
        tables,
        job,
      )({ op: 'keyStats', table: a.e.asset, left: a.endpoint, right: b?.endpoint })
      data = {
        ...stats,
        method: mongo ? 'mongodb-key-aggregate' : 'mysql-key-aggregate',
        comparison: mongo ? 'BSON type and simple collation' : 'binary UTF-8, typed keys',
        started,
        ended: now(),
        snapshot: mongo ? 'aggregation, no shared snapshot guarantee' : 'single statement',
      }
    } else if (plan.op === 'summarize') {
      check(!large, '超出本地明细预算，此分组方式不支持源端执行，请调整验证方式')
      const { stats } = await measure(a.read, a.endpoint, job.budget.rows)
      data = { kind: 'summary', ...stats, started, ended: now() }
    } else if (b) {
      check(
        plan.left.keys.length === plan.right.keys.length && plan.left.convert === plan.right.convert,
        'incompatible keys',
      )
      check(!large, '超出本地明细预算，此关联不支持源端执行，请调整验证方式')
      const left = await measure(a.read, a.endpoint, job.budget.rows)
      const between = now()
      const right = await measure(b.read, b.endpoint, job.budget.rows)
      data = { ...compare(left, right), started, between, ended: now(), snapshot: 'independent' }
    } else {
      const field = plan.left.keys[0]
      check(plan.left.keys.length === 1, 'one field required')
      if (plan.op === 'domain') check(a.b.domain, 'domain not authorized')
      data =
        plan.op === 'presence'
          ? await presence(a.read, a.e.asset, field)
          : await domain(
              a.read,
              a.e.asset,
              field,
              job.budget.rows,
              a.b.type === 'mysql' || (large && a.b.type === 'mongodb' ? 'mongodb' : false),
            )
    }
    check(data?.kind, 'invalid result')
    job.signal.throwIfAborted()
    check((await valid(a.b)) && (!b || (await valid(b.b))), 'grant changed')
    const origin = cross ? { id: GLOBAL, type: 'cross', rev: a.b.rev } : a.b
    const proof = await newProof(
      origin,
      a.e.asset,
      data,
      { plan, deps, grants: uniq([a.b.rev, ...(b ? [b.b.rev] : [])]) },
      started,
    )
    if (global && !cross && !oldProof.has(proof.id)) additions.set(proof.id, proof)
    return proof
  }
  const executeRequest = async (args, stage) => {
    let result
    const sig = digest(args.plan ?? null)
    const priorFailure = failed.get(sig)
    if (priorFailure?.retryable && args.retry) {
      failed.delete(sig)
      run.failures = run.failures.filter((x) => x !== priorFailure.id)
      run.gaps = run.gaps.filter((g) => g.receipt !== priorFailure.id)
    } else if (priorFailure) {
      if (!run.gaps.some((g) => g.receipt === priorFailure.id))
        run.gaps.push({
          ref: priorFailure.deps[0],
          receipt: priorFailure.id,
          reason: priorFailure.reason,
          stage,
          op: priorFailure.op,
        })
      return priorFailure
    }
    const started = now()
    try {
      result = await request(args.plan)
    } catch (err) {
      if (job.signal.aborted || !(await Promise.all(sources.map(valid))).every(Boolean)) throw err
      const plan = args.plan ?? {}
      const deps = uniq([plan.left?.ref, plan.right?.ref].filter((id) => evidence.has(id)))
      const op = operations.includes(plan.op) ? plan.op : 'invalid'
      const cross = plan.right && evidence.get(plan.left?.ref)?.owner !== evidence.get(plan.right.ref)?.owner
      const message = failure(err)
      const denied = /restricted|authorized|denied|grant|permission/i.test(message)
      const syntax = err.errno === 1064 || /sql syntax/i.test(message)
      const retryable = /timeout|budget|connection|temporar|超时|预算/i.test(message)
      const reason =
        cross && /^(租户边界|重复绑定)/.test(message)
          ? message
          : cross && /budget/.test(message)
            ? '跨源比较预算已耗尽'
            : cross && /unsafe|integer key|sort order|incompatible|invalid/.test(message)
              ? '跨源键类型、精度或排序不兼容'
              : err.code === 292
                ? '聚合超出内存，需更换统计方式'
                : denied
                  ? '未获授权或字段受限'
                  : syntax
                    ? '源端聚合语法不受支持'
                    : err.code
                      ? '来源读取失败 ' + String(err.code).slice(0, 40)
                      : cross
                        ? '跨源读取未完成'
                        : message
      const receipt = record('receipt', owner, {
        run: run.id,
        signature: sig,
        started,
        op,
        reason,
        grants: sources.map((b) => b.rev),
        deps,
        status: denied ? 'refused' : 'failed',
        precision: 'unknown',
        retryable,
        endpoints: denied
          ? []
          : [plan.left, plan.right]
              .filter((x) => deps.includes(x?.ref))
              .map((x) => ({
                ref: x.ref,
                keys: Array.isArray(x.keys)
                  ? x.keys.filter((k) => evidence.get(x.ref).data.fields?.some((f) => f.path === k))
                  : [],
                filtered: !!x.filter,
                window: !!x.window,
              })),
      })
      failed.set(sig, receipt)
      run.failures = uniq([...(run.failures ?? []), receipt.id])
      run.gaps.push({ ref: deps[0], refs: deps, receipt: receipt.id, reason, stage, op })
      await save([receipt, log(owner, 'refused', { run: run.id, stage, op, receipt: receipt.id, reason })])
      return receipt
    }
    run.receipts = uniq([...(run.receipts ?? []), result.id])
    return result
  }

  return { failed, executeRequest }
}
