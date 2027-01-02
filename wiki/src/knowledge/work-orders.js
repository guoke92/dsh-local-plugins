import { reviewReserve } from './agent-session.js'
import { analyze } from './analysis.js'
import { comparable, restricted, keyKind } from './comparison.js'
import { planKey } from './controller.js'
import { arrayCheck } from './array-check.js'
import { cutGroups } from './cut-reader.js'
import { validGrain, arrayPath, operations, validatePlan } from './protocol.js'
import { check } from '@local/contracts'
import { record, now, digest } from './database.js'
import { GLOBAL, index, uniq } from './publication.js'
import { compare, domain, presence, endpointFields } from './evidence.js'
import { refsValid, failure, log } from './audit.js'

export async function workOrders({
  db,
  run,
  job,
  save,
  sources,
  valid,
  evidence,
  grants,
  prev,
  frozen,
  newProof,
  oldProof,
  additions,
}) {
  const { owner } = run
  const global = owner === GLOBAL
  const bindings = index(sources)
  const getEndpoint = (spec, op) => {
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
    const literals = Object.entries(endpoint.filter ?? {})
    if (endpoint.amount?.sign)
      for (const v of [endpoint.amount.positive, endpoint.amount.negative])
        literals.push([endpoint.amount.sign, v])
    for (const [field, value] of literals) {
      if (!global)
        check(
          b.domain &&
            !restricted(field) &&
            [...evidence.values()].some(
              (x) =>
                x.plan?.left.ref === e.id &&
                x.data.kind === 'domain' &&
                x.data.field === field &&
                !x.data.truncated &&
                x.expires > Date.now() &&
                x.data.values.some((row) => row.value[1] === value),
            ),
          'filter requires authorized domain evidence',
        )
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
    if (spec.expand) {
      check(b.type === 'mongodb' && validGrain(e, spec), '无法确认数组粒度')
    } else if (op === 'arrayKey') {
      const k = spec.keys[0]
      check(b.type === 'mongodb' && !restricted(k), 'unsupported array key')
      check(
        [...evidence.values()].some(
          (r) =>
            r.plan?.left.ref === spec.ref &&
            r.data.kind === 'array' &&
            r.expires > Date.now() &&
            r.data.children?.some((x) => x.n > 0 && r.data.field + '.' + x._id.path === k),
        ),
        'arrayKey 需要先读取 array 回执，并使用其中的完整路径 数组.子字段',
      )
    } else {
      for (const k of endpointFields(endpoint)) {
        check(
          (op === 'array' && !e.data.fields.some((x) => x.arrays && k.startsWith(x.path + '.'))) ||
            !arrayPath(e, k),
          '数组字段需使用 array 检查，子字段须用 arrayKey 核实元素粒度',
        )
        check(names.includes(k), 'unknown field，数组子字段需使用 arrayKey 和完整路径')
      }
    }
    return { e, b, endpoint }
  }
  const failed = new Map()
  for (const f of await db.many(
    'receipt',
    uniq([...(run.failures ?? []), ...(prev?.failures ?? []), ...frozen.flatMap((r) => r.failures ?? [])]),
  ))
    if (f && refsValid(f, grants) && f.deps.every((id) => evidence.has(id)) && f.run === run.id)
      failed.set(f.signature, f)
  // A frozen knowledge revision is not a schema lock on a live source.
  // Verify typed MySQL fields before using them in supplemental/global reads.
  async function verifySchema(side, op, schemas) {
    if (side.b.type === 'mongodb') {
      const { e, endpoint } = side
      const read = side.read
      const meta = await read({ op: 'metadata', table: e.asset })
      check(!e.data.generation || e.data.generation === meta.generation, '集合版本已变化，请重新采集')
      // Validate the actual records used in the calculation. A second cursor
      // doubles traffic and may describe different records on a standalone node.
      side.read = (req) =>
        read({
          ...req,
          checkShape: (shape) => {
            const profile = { data: { fields: shape.fields.filter((x) => x.usable), structure: shape } }
            const names = new Set(profile.data.fields.map((f) => f.path))
            check(
              endpointFields(endpoint).every((k) => names.has(k)) &&
                (['array', 'arrayKey'].includes(op) || validGrain(profile, endpoint)),
              '来源字段已变化，请重新采集',
            )
            for (const k of endpointFields(endpoint)) {
              const field = e.data.fields.find((f) => f.path === k)
              if (!field) continue
              const current = profile.data.fields.find((f) => f.path === k)
              check(
                Object.keys(current.types).every((t) => t === 'null' || Object.hasOwn(field.types ?? {}, t)),
                '来源字段已变化，请重新采集',
              )
            }
          },
        })
      return
    }
    if (side.b.type !== 'mysql') return
    const { e, endpoint } = side
    let meta = schemas.get(e.id)
    if (!meta || Date.now() - meta.time > 60000) {
      const result = await side.read({ op: 'metadata', table: e.asset })
      meta = { time: Date.now(), columns: result.columns, generation: result.generation }
      schemas.set(e.id, meta)
    }
    check(!e.data.generation || meta.generation === e.data.generation, '来源资产代次已变化，请重新采集')
    check(
      endpointFields(endpoint).every((k) => {
        const field = e.data.fields.find((f) => f.path === k)
        return field && meta.columns?.some((col) => col.name === k && col.dataType === field.declared)
      }),
      '来源字段已变化，请重新采集',
    )
  }
  const request = async (plan) => {
    validatePlan(plan)
    if (plan.op === 'analyze') check(!global, 'analyze 仅限单源')
    const a = getEndpoint(plan.left, plan.op)
    const b = plan.right ? getEndpoint(plan.right, plan.op) : null
    const deps = uniq([a.e.id, ...(b ? [b.e.id] : [])])
    const cross = b && a.b.id !== b.b.id
    if (cross) {
      check(global, '单源采集不能跨源比较')
      check(a.b.datasourceId !== b.b.datasourceId, '重复绑定不能作为独立跨源输入')
      const tenants = [a, b].map(
        (x) => x.e.data.fields.find((y) => /^tenant_?(id|code)$/i.test(y.path))?.path,
      )
      if (tenants.some(Boolean)) {
        const pos = plan.left.keys.indexOf(tenants[0])
        check(
          tenants.every(Boolean) && pos >= 0 && plan.right.keys[pos] === tenants[1],
          '租户边界需要有序复合键',
        )
      }
      check(
        ![...endpointFields(a.endpoint), ...endpointFields(b.endpoint)].some(restricted),
        'restricted key',
      )
    }
    const cached = [...evidence.values()].find(
      (e) =>
        (e.run === run.id || run.observations?.[e.id]) &&
        e.plan &&
        planKey(e.plan) === planKey(plan) &&
        e.expires > Date.now(),
    )
    if (cached) {
      run.repeatedMeasurements = (run.repeatedMeasurements ?? 0) + 1
      return cached
    }
    const started = now()
    const result = await job.measure([a, b].filter(Boolean), () =>
      withMeter(job, global, async (meter) => {
        const schemas = new Map()
        await verifySchema(a, plan.op, schemas)
        if (b) await verifySchema(b, plan.op, schemas)
        let data
        const keys = cross && comparable(a, b)
        if (
          cross &&
          [a, b].every((x) => Object.keys(x.endpoint).every((k) => ['ref', 'table', 'keys'].includes(k)))
        )
          check(keys, 'incompatible key types')
        if (plan.op === 'analyze') data = await analyze(plan, a, meter, b)
        else if (plan.op === 'arrayCheck') {
          data = await arrayCheck(a, meter)
        } else if (['measure', 'summarize'].includes(plan.op)) {
          check(!b || a.endpoint.convert === b.endpoint.convert, 'incompatible keys')
          if (b && !a.endpoint.convert) {
            const kinds = (x) =>
              x.endpoint.keys.map((k) =>
                keyKind(
                  x.e.data.fields.find((f) => f.path === k),
                  x.e,
                ),
              )
            const leftKinds = kinds(a),
              rightKinds = kinds(b)
            if (cross)
              check(
                leftKinds.every((t, i) => t && t === rightKinds[i]),
                'incompatible key types',
              )
            a.integerKeys = new Set(
              a.endpoint.keys.filter((_, i) => leftKinds[i] === 'integer' && rightKinds[i] === 'integer'),
            )
            b.integerKeys = new Set(
              b.endpoint.keys.filter((_, i) => leftKinds[i] === 'integer' && rightKinds[i] === 'integer'),
            )
          }
          const push =
            !cross &&
            a.aggregate &&
            a.b.type === 'mysql' &&
            [a, b]
              .filter(Boolean)
              .every(
                (side) =>
                  !side.endpoint.window &&
                  !side.endpoint.latest &&
                  !side.endpoint.convert &&
                  !side.endpoint.amount &&
                  !side.endpoint.expand &&
                  !endpointFields(side.endpoint).some(restricted) &&
                  Object.values(side.endpoint.filter ?? {}).every(
                    (v) => Number.isSafeInteger(v) || typeof v === 'string',
                  ) &&
                  endpointFields(side.endpoint).every((k) =>
                    /^(?:bigint|int|tinyint|smallint|mediumint|varchar|char)\b/i.test(
                      side.e.data.fields.find((f) => f.path === k)?.declared,
                    ),
                  ),
              )
          const result = push
            ? await a.read({ op: 'keyStats', table: a.e.asset, left: a.endpoint, right: b?.endpoint })
            : await (async () => {
                const left = await cutGroups(a, meter)
                let right
                try {
                  if (!b) return { kind: 'summary', ...left.stats }
                  right = await cutGroups(b, meter)
                  return compare(left, right)
                } finally {
                  left.groups.clear()
                  right?.groups.clear()
                }
              })()
          data = {
            ...result,
            method: push ? 'mysql-group' : 'remote-group',
            started,
            ended: now(),
          }
        } else if (plan.op === 'arrayKey') {
          data = await a.read({ op: plan.op, field: plan.left.keys[0], table: a.e.asset })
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
        } else {
          const field = plan.left.keys[0]
          check(plan.left.keys.length === 1, 'one field required')
          if (plan.op === 'domain') check(a.b.domain, 'domain not authorized')
          data =
            plan.op === 'presence'
              ? await presence(a.read, a.e.asset, field)
              : await domain(a.read, a.e.asset, field, job.budget.rows, a.b.type)
        }
        check(data?.kind, 'invalid result')
        job.signal.throwIfAborted()
        check((await valid(a.b)) && (!b || (await valid(b.b))), 'grant changed')
        return data
      }),
    )
    const origin = cross ? { id: GLOBAL, type: 'cross', rev: a.b.rev } : a.b
    const proof = await newProof(
      origin,
      a.e.asset,
      result.data,
      {
        plan,
        deps,
        grants: uniq([a.b.rev, ...(b ? [b.b.rev] : [])]),
      },
      started,
      result.boundaries,
    )
    if (global && !cross && !oldProof.has(proof.id)) additions.set(proof.id, proof)
    return proof
  }
  const executeRequest = async (args, stage) => {
    let result
    if (stage === 'control') {
      check(
        job.actions <
          (global
            ? Math.floor(job.budget.actions * 0.7)
            : job.budget.actions - reviewReserve(job, stage, true)),
        '主控测量预算已耗尽，保留复核额度',
      )
      job.actions++
    }
    // Normalize valid projections before looking up either success or refusal.
    if (args.plan?.op === 'analyze') {
      try {
        validatePlan(args.plan)
      } catch {
        /* request() records the validation failure below */
      }
    }
    const sig = planKey(['validated-plan', args.plan ?? null])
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
      const left = evidence.get(plan.left?.ref)
      const right = evidence.get(plan.right?.ref)
      const cross =
        global &&
        left?.data.kind === 'profile' &&
        right?.data.kind === 'profile' &&
        left.owner !== right.owner
      const message = failure(err)
      const denied = /restricted|authorized|denied|grant|permission/i.test(message)
      const syntax = err.errno === 1064 || /sql syntax/i.test(message)
      const retryable = /timeout|budget|connection|temporar|超时|预算/i.test(message)
      const reason =
        cross && /^(租户边界|重复绑定|来源字段已变化)/.test(message)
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
                filtered: !!x.filter || !!plan.filter,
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

  return {
    failed,
    executeRequest: job.trace
      ? (args, stage) =>
          job.trace.measurement(operations.includes(args.plan?.op) ? args.plan.op : 'invalid', () =>
            executeRequest(args, stage),
          )
      : executeRequest,
  }
}

// Each local work order releases its projected rows and window state together.
// Scan rows are still charged across the whole run, including aborted reads.
export async function withMeter(job, global, execute) {
  if (global) return execute(job)
  const meter = {
    signal: job.signal,
    budget: job.budget,
    bytes: 0,
    get scanned() {
      return job.scanned
    },
    set scanned(n) {
      job.scanned = n
    },
  }
  try {
    return await execute(meter)
  } finally {
    job.bytes = (job.bytes ?? 0) + meter.bytes
    job.peakMeasurementBytes = Math.max(job.peakMeasurementBytes ?? 0, meter.bytes)
  }
}
