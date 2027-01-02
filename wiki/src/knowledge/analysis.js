import { check } from '@local/contracts'
import { restricted } from './comparison.js'
import { get, type, redact } from './evidence.js'
import { randomUUID } from 'node:crypto'

export const analysisGuide = `单源分析可用 {op:"analyze",source:"画像ID",expand:"可选数组路径",hypothesis:"假设或目的",steps:[...],output:{counts:true,exceptions:true,breakdown:["可选分层字段"]}}。引用真实字段路径或前序别名，不提供原值、代码或自由表达式。可选 filter 步骤 {op:"filter",condition:表达式} 在分组前执行，仅限原字段间比较和类型、符号、缺失条件。用 {op:"isType",field,kind:"number|string|boolean|date|objectId|null|missing"} 区分可计算类型。数字与十进制字符串混用时可显式用 {op:"decimal",field} 精确转换，不能转换的值为未知。用 {op:"month",field} 派生年月分层。可选 {op:"partition",by:["分组列"],orderBy:["时间","消除并列的键"]} 后可 {op:"derive",as:"prev",expression:{op:"lag",field:"数量"}}。最后用 {op:"verify",condition:{op:"eq",left:"总量",right:{op:"add",args:["prev","增量"]}}} 或 {op:"describe",field:"数量"}。表达式支持 eq/ne/lt/lte/gt/gte、and/or、add/sub/mul/div、{op:"elapsedMs",args:["结束时间","开始时间"]}、{op:"present"|"missing"|"isNull"|"positive"|"negative"|"zero"|"length",field}，分组后可用 lag/first/last/runningSum/sum/min/max/count/distinct/unique/dependent。unique 检查分组键唯一，dependent 检查组内 field 是否唯一确定。groupsWithViolations 是包含不符记录的分组数，不能用不符行数代替。分层标签仅在本次测量有效，不能推断枚举原值。输出按行或展开元素计数，用 checked、unknown、violations 区分可比较、未知和例外。跨表使用 measure 验证复合键和关联放大。需要跨表计算时，首步可用 {op:'lookup',ref:'同来源另一画像ID',by:['本侧键'],keys:['对侧键'],as:'别名',reduce:'count|sum|min|max|single',field:'对侧字段，count 时省略'}，先聚合对侧再左关联，single 要求对侧唯一。不要反复猜值。 `

const windows = [
  'lag',
  'first',
  'last',
  'runningSum',
  'sum',
  'min',
  'max',
  'distinct',
  'count',
  'unique',
  'dependent',
]
const ordered = ['lag', 'first', 'last', 'runningSum']
const predicates = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'and', 'or']
function shape(o, keys) {
  check(
    o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k)),
    '分析参数不受支持',
  )
}
function name(k) {
  check(
    typeof k === 'string' &&
      k.length > 0 &&
      k.length <= 512 &&
      !restricted(k) &&
      k
        .split('.')
        .every((x) => x && !x.startsWith('$') && !['__proto__', 'prototype', 'constructor'].includes(x)),
    'restricted or invalid field',
  )
  return k
}
// Derive the projection from the expression tree. Never trust a second field list.
export function analyzePlan(plan) {
  shape(plan, ['op', 'source', 'left', 'right', 'expand', 'steps', 'hypothesis', 'output'])
  const source = plan.source ?? plan.left?.ref
  check(
    typeof source === 'string' && source.length && (!plan.left || plan.left.ref === source),
    'invalid analysis reference',
  )
  check(
    typeof plan.hypothesis === 'string' &&
      plan.hypothesis.trim() &&
      plan.hypothesis.length <= 400 &&
      redact(plan.hypothesis) === plan.hypothesis,
    '需要脱敏验证目标',
  )
  check(
    Array.isArray(plan.steps) && plan.steps.length >= 1 && plan.steps.length <= 12,
    '分析步骤应为 1 至 12 项',
  )
  const fields = new Set(),
    aliases = new Set()
  let partition,
    nodes = 0
  const field = (k) => {
    name(k)
    if (!aliases.has(k)) fields.add(k)
  }
  function list(xs, empty = false) {
    check(
      Array.isArray(xs) && xs.length <= 8 && (empty || xs.length) && new Set(xs).size === xs.length,
      'invalid analysis fields',
    )
    xs.forEach(field)
  }
  function expr(x, depth = 0) {
    check(depth <= 6 && ++nodes <= 60, '分析表达式过大')
    if (typeof x === 'string') return field(x)
    const op = x?.op
    if (op === 'isType') {
      shape(x, ['op', 'field', 'kind'])
      check(
        ['number', 'string', 'boolean', 'date', 'objectId', 'null', 'missing'].includes(x.kind),
        '未知类型',
      )
      field(x.field)
    } else if (predicates.includes(op)) {
      shape(x, ['op', 'left', 'right'])
      expr(x.left, depth + 1)
      expr(x.right, depth + 1)
    } else if (['add', 'sub', 'mul', 'div', 'elapsedMs'].includes(op)) {
      shape(x, ['op', 'args'])
      check(Array.isArray(x.args) && x.args.length === 2, '算术运算需要两个操作数')
      for (const a of x.args) expr(a, depth + 1)
    } else {
      check(
        [
          'present',
          'missing',
          'isNull',
          'positive',
          'negative',
          'zero',
          'length',
          'month',
          'decimal',
          ...windows,
        ].includes(op),
        '未知分析算子',
      )
      if (windows.includes(op))
        check(partition && (!ordered.includes(op) || partition.orderBy?.length), '该算子需要分组或确定排序')
      const noField = ['unique', 'count'].includes(op)
      shape(x, noField ? ['op'] : ['op', 'field'])
      if (!noField) field(x.field)
    }
  }
  function permittedFilter(x) {
    if (typeof x === 'string') return !aliases.has(x)
    if (['and', 'or'].includes(x.op)) return permittedFilter(x.left) && permittedFilter(x.right)
    if (predicates.includes(x.op))
      return [x.left, x.right].every((k) => typeof k === 'string' && !aliases.has(k))
    return (
      ['isType', 'present', 'missing', 'isNull', 'positive', 'negative', 'zero'].includes(x.op) &&
      !aliases.has(x.field)
    )
  }
  const join = plan.steps[0]
  if (join?.op === 'lookup') {
    shape(join, ['op', 'ref', 'by', 'keys', 'as', 'reduce', 'field'])
    list(join.by)
    check(
      typeof join.ref === 'string' &&
        join.ref &&
        Array.isArray(join.keys) &&
        join.keys.length === join.by.length &&
        new Set(join.keys).size === join.keys.length,
      '无效关联键',
    )
    join.keys.forEach(name)
    check(
      ['count', 'sum', 'min', 'max', 'single'].includes(join.reduce) &&
        /^[A-Za-z_]\w{0,63}$/.test(name(join.as)) &&
        !fields.has(join.as),
      '无效关联聚合',
    )
    if (join.reduce !== 'count') name(join.field)
    else check(join.field === undefined, 'count 不接受字段')
    aliases.add(join.as)
    const right = { ref: join.ref, keys: [...new Set([...join.keys, ...(join.field ? [join.field] : [])])] }
    if (plan.right)
      check(
        plan.right.ref === right.ref &&
          JSON.stringify(plan.right.keys) === JSON.stringify(right.keys) &&
          Object.keys(plan.right).length === 2,
        '关联投影不一致',
      )
    if (!plan.right) plan.right = right
  } else check(!Object.hasOwn(plan, 'right'), '禁止隐式关联')
  for (const [i, s] of plan.steps.entries()) {
    if (!i && s?.op === 'lookup' && plan.steps.length > 1) continue
    if (i === plan.steps.length - 1) {
      if (s?.op === 'describe') {
        shape(s, ['op', 'field'])
        field(s.field)
      } else {
        shape(s, ['op', 'condition'])
        check(s.op === 'verify', '最后一步必须是 verify 或 describe')
        expr(s.condition)
      }
    } else if (s?.op === 'filter') {
      shape(s, ['op', 'condition'])
      check(!partition, '只允许分组前过滤')
      expr(s.condition)
      check(permittedFilter(s.condition), '禁止用派生值或算术常量过滤原值')
    } else if (s?.op === 'partition') {
      shape(s, ['op', 'by', 'orderBy'])
      check(!partition, '只允许一次分组')
      list(s.by, true)
      list(s.orderBy ?? [], true)
      partition = s
    } else {
      shape(s, ['op', 'as', 'expression'])
      check(s.op === 'derive' && /^[A-Za-z_]\w{0,63}$/.test(name(s.as)), '无效别名')
      expr(s.expression)
      check(!fields.has(s.as) && !aliases.has(s.as), '别名覆盖')
      aliases.add(s.as)
    }
  }
  const out = plan.output ?? {}
  shape(out, ['counts', 'exceptions', 'breakdown'])
  check(
    [out.counts, out.exceptions].every((v) => v === undefined || typeof v === 'boolean'),
    'invalid output',
  )
  list(out.breakdown ?? [], true)
  check(fields.size > 0 && fields.size <= 32, '分析需要 1 至 32 个字段')
  if (plan.expand !== undefined) {
    name(plan.expand)
    check(
      [...fields].some((k) => k.startsWith(plan.expand + '.')),
      '展开后必须使用子字段',
    )
  }
  const left = { ref: source, keys: [...fields], ...(plan.expand ? { expand: plan.expand } : {}) }
  if (plan.left) {
    shape(plan.left, ['ref', 'keys', 'expand'])
    check(
      JSON.stringify(plan.left.keys) === JSON.stringify(left.keys) && plan.left.expand === left.expand,
      '分析投影不一致',
    )
  }
  if (!plan.left) plan.left = left
  return plan
}

// Exact decimal arithmetic, including non-terminating ratios. Floating point inputs are not rounded.
function rational(n, d = 1n) {
  if (!d) return null
  if (d < 0n) {
    d = -d
    n = -n
  }
  check(n.toString().length + d.toString().length < 512, '分析数值超限')
  return { n, d }
}
function number(v) {
  if (numeric(v)) return v
  const m = /^(-?)(\d{1,80})(?:\.(\d{1,40}))?$/.exec(String(v))
  return m ? rational(BigInt(m[1] + m[2] + (m[3] ?? '')), 10n ** BigInt(m[3]?.length ?? 0)) : null
}
function value(v, declared) {
  if (typeof v === 'string' && /^(date|datetime|timestamp)\b/i.test(declared)) {
    // A timezone-free MySQL DATETIME must not silently inherit the machine timezone.
    if (!/^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?)?$/.test(v)) return null
    const [base, frac = ''] = v.split('.')
    const stamp = base.length === 10 ? base + 'T00:00:00' : base.replace(' ', 'T')
    const time = Date.parse(stamp + 'Z')
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== stamp) return null
    return { calendar: stamp + '.' + frac.padEnd(6, '0') }
  }
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v : null
  if (v == null || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isSafeInteger(v) ? number(v) : null
  if (
    typeof v === 'bigint' ||
    ['Int32', 'Long', 'Decimal128'].includes(type(v)) ||
    /^(?:tinyint|smallint|mediumint|int|bigint|decimal|numeric)\b/i.test(declared)
  )
    return number(v)
  if (type(v) === 'ObjectId') return { oid: String(v) }
  return typeof v === 'string' ? v : null
}
const numeric = (x) => typeof x?.n === 'bigint'
function arithmetic(op, a, b) {
  if (op === 'elapsedMs') {
    if (a instanceof Date && b instanceof Date) return rational(BigInt(a.getTime()) - BigInt(b.getTime()))
    if (!a?.calendar || !b?.calendar) return null
    const micros = (v) =>
      BigInt(Date.parse(v.calendar.slice(0, 19) + 'Z')) * 1000n + BigInt(v.calendar.slice(-6))
    return rational(micros(a) - micros(b), 1000n)
  }
  if (!numeric(a) || !numeric(b)) return null
  if (op === 'div') return rational(a.n * b.d, a.d * b.n)
  if (op === 'mul') return rational(a.n * b.n, a.d * b.d)
  const d = a.d > b.d ? a.d : b.d
  if (d % a.d === 0n && d % b.d === 0n)
    return rational(a.n * (d / a.d) + (op === 'add' ? 1n : -1n) * b.n * (d / b.d), d)
  return rational(a.n * b.d + (op === 'add' ? 1n : -1n) * b.n * a.d, a.d * b.d)
}
function compare(a, b) {
  if (
    a == null ||
    b == null ||
    typeof a !== typeof b ||
    numeric(a) !== numeric(b) ||
    a instanceof Date !== b instanceof Date
  )
    return null
  if (a.oid !== undefined || b.oid !== undefined) {
    if (!a.oid || !b.oid) return null
    return a.oid === b.oid ? 0 : a.oid < b.oid ? -1 : 1
  }
  if (a.calendar !== undefined || b.calendar !== undefined) {
    if (!a.calendar || !b.calendar) return null
    return a.calendar === b.calendar ? 0 : a.calendar < b.calendar ? -1 : 1
  }
  if (numeric(a)) {
    const x = a.n * b.d - b.n * a.d
    return x < 0n ? -1 : x > 0n ? 1 : 0
  }
  return a < b ? -1 : a > b ? 1 : 0
}
function key(values) {
  return JSON.stringify(
    values.map((v) => {
      if (!numeric(v)) return [type(v), v]
      let a = v.n,
        b = v.d
      while (b) {
        const r = a % b
        a = b
        b = r
      }
      if (a < 0n) a = -a
      return ['decimal', String(v.n / a), String(v.d / a)]
    }),
  )
}
function aggregate(op, group, k) {
  if (op === 'unique') return group.length === 1
  if (op === 'count') return number(group.length)
  if (op === 'first' || op === 'last') return group.at(op === 'last' ? -1 : 0)[k]
  let acc
  const distinct = new Set()
  for (const r of group) {
    const v = r[k]
    if (v == null) return null
    if (op === 'dependent' || op === 'distinct') distinct.add(key([v]))
    else if (op === 'sum') acc = arithmetic('add', acc ?? number(0), v)
    else if (acc === undefined) acc = v
    else {
      const c = compare(v, acc)
      if (c === null) return null
      if (op === 'min' ? c < 0 : c > 0) acc = v
    }
    if (acc === null) return null
  }
  return op === 'dependent' ? distinct.size === 1 : op === 'distinct' ? number(distinct.size) : acc
}
function evaluate(x, row, group, i, cache) {
  if (typeof x === 'string') return row[x]
  const { op, field: k } = x,
    v = row[k]
  const ev = (a) => evaluate(a, row, group, i, cache)
  if (op === 'isType') {
    const kind = numeric(v) ? 'number' : v?.calendar ? 'date' : v?.oid ? 'objectId' : type(v)
    return kind === x.kind
  }
  if (op === 'decimal') return numeric(v) || typeof v === 'string' ? number(v) : null
  if (op === 'month')
    return v instanceof Date ? v.toISOString().slice(0, 7) : (v?.calendar?.slice(0, 7) ?? null)
  if (op === 'missing') return v === undefined
  if (op === 'isNull') return v === null
  if (op === 'present') return v != null
  if (op === 'length') return typeof v === 'string' ? number([...v].length) : null
  if (['positive', 'negative', 'zero'].includes(op))
    return !numeric(v) ? null : op === 'positive' ? v.n > 0 : op === 'negative' ? v.n < 0 : v.n === 0n
  if (windows.includes(op)) {
    if (op === 'lag') return i ? group[i - 1][k] : null
    if (op === 'runningSum') {
      const prior = i ? cache.get(x) : number(0)
      cache.set(x, arithmetic('add', prior, v))
    } else if (!cache.has(x)) cache.set(x, aggregate(op, group, k))
    return cache.get(x)
  }
  if (x.args) return arithmetic(op, ev(x.args[0]), ev(x.args[1]))
  const a = ev(x.left),
    b = ev(x.right)
  if (op === 'and' || op === 'or') {
    check(
      [a, b].every((z) => z == null || typeof z === 'boolean'),
      '需要布尔条件',
    )
    if (op === 'and') return a === false || b === false ? false : a == null || b == null ? null : true
    return a === true || b === true ? true : a == null || b == null ? null : false
  }
  const c = compare(a, b)
  if (c === null) return null
  return { eq: c === 0, ne: c !== 0, lt: c < 0, lte: c <= 0, gt: c > 0, gte: c >= 0 }[op]
}

export function validAnalysis(d) {
  if (
    !Array.isArray(d?.breakdown) ||
    d.breakdown.length > 32 ||
    !Number.isSafeInteger(d.omittedGroups) ||
    d.omittedGroups < 0
  )
    return false
  let eligible = 0,
    violations = 0
  for (const row of d.breakdown) {
    if (
      !Number.isSafeInteger(row.eligible) ||
      !Number.isSafeInteger(row.violations) ||
      row.violations < 0 ||
      row.violations > row.eligible
    )
      return false
    eligible += row.eligible
    violations += row.violations
  }
  if (eligible > d.eligible || violations > d.violations) return false
  if (d.breakdown.length && !d.omittedGroups && (eligible !== d.eligible || violations !== d.violations))
    return false
  return (
    d?.kind === 'analyze' &&
    d.precision === 'exact' &&
    [d.population, d.filtered, d.eligible, d.checked, d.matched, d.violations, d.unknown].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    (d.groupsWithViolations === undefined ||
      (Number.isSafeInteger(d.groupsWithViolations) &&
        d.groupsWithViolations >= 0 &&
        d.groupsWithViolations <= Math.min(d.violations, d.scope?.groups) &&
        (!d.violations || d.groupsWithViolations > 0))) &&
    d.rows === d.population &&
    d.eligible === d.checked &&
    d.eligible === d.matched + d.violations &&
    d.population === d.eligible + d.unknown + d.filtered
  )
}

// Right-side reduction preserves every left row exactly once. Null keys never match.
async function lookup(plan, side, job) {
  const spec = plan.steps[0]
  const data = new Map(),
    stats = { read: 0, missing: 0, matched: 0, unmatched: 0, maxMultiplicity: 0 }
  const defs = new Map(side.e.data.fields.map((f) => [f.path, f.declared]))
  for await (const raw of await side.read({ op: 'scan', fields: plan.right.keys, table: side.e.asset })) {
    check(++job.scanned <= job.budget.scanRows, '关联扫描预算耗尽')
    for (const k of plan.right.keys) job.bytes += Buffer.byteLength(String(get(raw, k))) + 48
    check(job.bytes <= job.budget.scanBytes, '关联字节预算耗尽')
    const keys = spec.keys.map((k) => value(get(raw, k), defs.get(k)))
    stats.read++
    if (keys.some((v) => v == null)) {
      stats.missing++
      continue
    }
    const id = key(keys)
    const group = data.get(id) ?? { n: 0 }
    group.n++
    stats.maxMultiplicity = Math.max(stats.maxMultiplicity, group.n)
    const op = spec.reduce
    if (op === 'single') check(group.n === 1, '关联对侧不唯一')
    if (op === 'count') group.value = number(group.n)
    else {
      const v = value(get(raw, spec.field), defs.get(spec.field))
      if (op === 'sum') group.value = arithmetic('add', group.n === 1 ? number(0) : group.value, v)
      else if (group.n === 1) group.value = v
      else {
        const c = compare(v, group.value)
        if (c == null) group.value = null
        else if (op === 'min' ? c < 0 : c > 0) group.value = v
      }
    }
    data.set(id, group)
  }
  return {
    stats,
    apply(row) {
      const values = spec.by.map((k) => row[k])
      const hit = values.every((v) => v != null) && data.get(key(values))
      if (hit) stats.matched++
      else stats.unmatched++
      row[spec.as] = hit ? hit.value : undefined
    },
  }
}

export async function analyze(plan, side, job, right) {
  analyzePlan(plan)
  const { steps, left, output = {} } = plan
  const partition = steps.find((s) => s.op === 'partition')
  const terminal = steps.at(-1)
  const defs = new Map(side.e.data.fields.map((f) => [f.path, f]))
  check(
    left.keys.every((k) => defs.has(k)) && steps.every((s) => !s.as || !defs.has(s.as)),
    '未知字段或别名覆盖',
  )
  const association = plan.right ? await lookup(plan, right, job) : null
  const groups = new Map(),
    strata = new Map(),
    freq = new Map(),
    tokens = new Map()
  // Equality of labels is meaningful only within this observation and field lineage.
  const lineage = new Map(
    steps
      .filter((s) => s.op === 'derive' && s.expression?.op === 'lag')
      .map((s) => [s.as, s.expression.field]),
  )
  const category = (field, v) => {
    const id = key([lineage.get(field) ?? field, v])
    if (!tokens.has(id)) tokens.set(id, randomUUID())
    return tokens.get(id)
  }
  let population = 0,
    filtered = 0,
    matched = 0,
    violations = 0,
    unknown = 0,
    parents = 0,
    empty = 0
  const breakdown = output.breakdown ?? []
  const stats = { negative: 0, zero: 0, positive: 0 }
  let min,
    max,
    minLength,
    maxLength,
    maxScale = 0
  function summarize(v) {
    const id = key([v])
    check(freq.has(id) || freq.size < 250000, '分布过大，请改用源端 summarize')
    freq.set(id, (freq.get(id) ?? 0) + 1)
    if (numeric(v)) maxScale = Math.max(maxScale, v.d.toString().length - 1)
    if (numeric(v)) stats[v.n < 0 ? 'negative' : v.n > 0 ? 'positive' : 'zero']++
    if (numeric(v) || v instanceof Date || v.calendar) {
      if (min === undefined || compare(v, min) < 0) min = v
      if (max === undefined || compare(v, max) > 0) max = v
    }
    if (typeof v === 'string') {
      const n = [...v].length
      minLength = Math.min(minLength ?? n, n)
      maxLength = Math.max(maxLength ?? n, n)
    }
  }
  function finish(row, group, i, cache) {
    const v =
      terminal.op === 'describe' ? row[terminal.field] : evaluate(terminal.condition, row, group, i, cache)
    if (v == null) {
      unknown++
      return
    }
    if (terminal.op === 'describe') summarize(v)
    else check(typeof v === 'boolean', 'verify 需要布尔条件')
    const ok = terminal.op === 'describe' || v
    if (ok) matched++
    else violations++
    if (breakdown.length) {
      const id = key(breakdown.map((k) => row[k]))
      check(strata.has(id) || strata.size < 10000, '分层基数过大')
      const stat = strata.get(id) ?? {
        bucket: randomUUID(),
        categories: breakdown.map((k) => category(k, row[k])),
        eligible: 0,
        violations: 0,
      }
      stat.eligible++
      if (!ok) stat.violations++
      strata.set(id, stat)
    }
  }
  function add(raw, item) {
    check(++population <= job.budget.scanRows, '分析行数超限')
    if (partition) job.bytes += 160 + steps.length * 24
    const row = Object.create(null)
    for (const k of left.keys) {
      const v =
        left.expand && k.startsWith(left.expand + '.')
          ? get(item, k.slice(left.expand.length + 1))
          : get(raw, k)
      job.bytes += v == null ? 4 : Buffer.byteLength(String(v)) + 24
      check(job.bytes <= job.budget.scanBytes, '分析字节预算耗尽')
      row[k] = value(v, defs.get(k).declared)
      if (v != null && row[k] == null) {
        check(!partition, '窗口包含不支持的值，不能跳过中间记录')
        unknown++
        return
      }
    }
    association?.apply(row)
    for (const s of steps.slice(0, partition ? steps.indexOf(partition) : -1)) {
      if (s.op === 'derive') row[s.as] = evaluate(s.expression, row)
      if (s.op === 'filter') {
        const ok = evaluate(s.condition, row)
        if (ok == null) {
          unknown++
          return
        }
        check(typeof ok === 'boolean', 'filter 需要布尔条件')
        if (!ok) {
          filtered++
          return
        }
      }
    }
    if (!partition) {
      finish(row)
      return
    }
    if (partition.by.some((k) => row[k] == null)) {
      unknown++
      return
    }
    const id = key(partition.by.map((k) => row[k]))
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(row)
  }
  const cursor = await side.read({ op: 'scan', table: side.e.asset, fields: left.keys })
  for await (const raw of cursor) {
    check(++job.scanned <= job.budget.scanRows, '分析扫描预算耗尽')
    parents++
    if (!left.expand) {
      add(raw)
      continue
    }
    const arr = get(raw, left.expand)
    check(arr == null || Array.isArray(arr), '展开路径含非数组值')
    if (!arr?.length) empty++
    for (const item of arr ?? []) add(raw, item)
  }
  let groupsWithViolations = 0
  for (const group of groups.values()) {
    const before = violations
    job.signal?.throwIfAborted()
    const order = partition.orderBy ?? []
    if (order.length) {
      const cmp = (a, b) => {
        for (const k of order) {
          const c = compare(a[k], b[k])
          check(c !== null, '排序字段缺失或类型不一致')
          if (c) return c
        }
        return 0
      }
      check(
        group.every((r) => order.every((k) => r[k] != null)),
        '排序字段缺失',
      )
      group.sort(cmp)
      check(
        group.every((r, i) => !i || cmp(r, group[i - 1]) !== 0),
        '排序不唯一，请补充排序键',
      )
    }
    const cache = new Map()
    for (const s of steps.slice(steps.indexOf(partition) + 1, -1)) {
      for (const [i, r] of group.entries()) r[s.as] = evaluate(s.expression, r, group, i, cache)
    }
    for (const [i, r] of group.entries()) finish(r, group, i, cache)
    if (violations > before) groupsWithViolations++
  }
  const eligible = matched + violations
  const summary = [...strata.values()]
    .sort((a, b) => b.violations - a.violations || b.eligible - a.eligible)
    .slice(0, 32)
  const result = {
    kind: 'analyze',
    ...(partition ? { groupsWithViolations } : {}),
    method: 'projected-stream',
    population,
    rows: population,
    checked: eligible,
    eligible,
    matched,
    violations,
    unknown,
    filtered,
    precision: 'exact',
    expand: left.expand,
    scope: {
      parents,
      empty,
      lookup: association?.stats,
      groups: groups.size,
      grain: left.expand ? 'element' : 'row',
      terminal: terminal.op,
    },
    limitations: ['仅限本次观测，匿名分层仅在此回执中有效', '按精确数值和类型比较，缺失或不支持的值记入未知'],
    breakdown: summary,
    omittedGroups: strata.size - summary.length,
    exceptionSummary: summary.filter((s) => s.violations),
  }
  if (terminal.op === 'describe') {
    const frequencies = [...freq.values()].sort((a, b) => b - a)
    result.distinct = freq.size
    if (min?.calendar && max?.calendar)
      result.timeRange = { from: min.calendar.slice(0, 7), to: max.calendar.slice(0, 7) }
    if (min instanceof Date && max instanceof Date)
      result.timeRange = { from: min.toISOString().slice(0, 7), to: max.toISOString().slice(0, 7) }
    if (numeric(min) && numeric(max)) {
      // A range of magnitudes does not expose raw identifiers.
      const magnitude = (v) => {
        if (v.n === 0n) return null
        const n = v.n < 0n ? -v.n : v.n
        const exp = String(n).length - String(v.d).length
        const roundDown = exp >= 0 ? n < v.d * 10n ** BigInt(exp) : n * 10n ** BigInt(-exp) < v.d
        return exp - Number(roundDown)
      }
      result.numericRange = { minMagnitude: magnitude(min), maxMagnitude: magnitude(max), maxScale }
    }
    result.distribution = {
      ...stats,
      minLength,
      maxLength,
      duplicateGroups: frequencies.filter((n) => n > 1).length,
      frequencies: frequencies.slice(0, 32),
      omitted: Math.max(0, freq.size - 32),
    }
  }
  check(validAnalysis(result), '测量分母不一致')
  return result
}
