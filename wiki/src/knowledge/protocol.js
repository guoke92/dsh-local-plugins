import { analyzePlan, validAnalysis } from './analysis.js'
import { endpointFields } from './evidence.js'
import { check } from '@local/contracts'

export const operations = [
  'analyze',
  'presence',
  'domain',
  'measure',
  'summarize',
  'array',
  'arrayKey',
  'arrayCheck',
  'equation',
  'balance',
]
const obj = (x) => x && typeof x === 'object' && !Array.isArray(x)
const literal = (v) => ['boolean', 'string'].includes(typeof v) || Number.isFinite(v)
const field = (k) => typeof k === 'string' && k.trim().length > 0
const keys = (xs) => Array.isArray(xs) && xs.length > 0 && xs.every(field) && new Set(xs).size === xs.length
function only(o, allowed, message) {
  check(obj(o) && Object.keys(o).every((k) => allowed.includes(k)), message)
}

// Run before a cache lookup or any connector access. A misplaced predicate
// must never produce a successful unrestricted receipt.
export function validatePlan(p) {
  if (p?.op === 'analyze') return analyzePlan(p)
  only(p, ['op', 'left', 'right'], '工单顶层只允许 op、left、right。过滤应写在 left.filter 或 right.filter')
  check(operations.includes(p.op), 'unsupported work order')
  check(
    p.op === 'measure' ? obj(p.right) : !Object.hasOwn(p, 'right'),
    p.op === 'measure'
      ? 'measure 比较两端，必须同时给出 left 和 right。单端分组使用 summarize'
      : '只有 measure 可以包含 right。' +
          (p.op === 'equation'
            ? 'equation 仅核对同一行 A=B+C，用 left.keys=[A,B,C]'
            : p.op === 'balance'
              ? 'balance 仅核对同一表的相邻流水，用 left.keys=[分组,顺序,变动,余额]'
              : '请仅提交 left'),
  )
  for (const side of [p.left, p.right].filter((x, i) => !i || x)) {
    if (p.op === 'arrayCheck') {
      only(side, ['ref', 'keys', 'expand', 'reducer'], '父子核验不支持过滤、转换或额外参数')
      check(
        field(side.ref) &&
          field(side.expand) &&
          keys(side.keys) &&
          side.keys.length === 2 &&
          !side.keys[0].startsWith(side.expand + '.') &&
          side.keys[0] !== side.expand &&
          side.keys[1].startsWith(side.expand + '.') &&
          side.keys[1].length > side.expand.length + 1 &&
          ['sum', 'minTime', 'maxTime', 'allEqual'].includes(side.reducer),
        '无效的父子核验口径',
      )
      continue
    }
    only(
      side,
      ['ref', 'keys', 'filter', 'window', 'latest', 'amount', 'convert', 'expand'],
      '端点只允许 ref、keys、filter、window、latest、amount、convert',
    )
    check(field(side.ref) && keys(side.keys), '端点必须使用画像 ref 和不重复的 keys 数组')
    if (!['summarize', 'measure'].includes(p.op)) {
      check(Object.keys(side).length === 2, 'statistics cover the complete field')
      if (['domain', 'presence', 'array', 'arrayKey'].includes(p.op))
        check(side.keys.length === 1, '单字段检查只能指定一个路径')
    }
    if ('expand' in side) {
      check(
        field(side.expand) &&
          ['summarize', 'measure'].includes(p.op) &&
          side.keys.some((k) => k.startsWith(side.expand + '.')),
        'invalid array expansion',
      )
      check(!side.amount || side.amount.field?.startsWith(side.expand + '.'), 'parent amount would repeat')
    }
    if ('filter' in side)
      check(
        obj(side.filter) && Object.entries(side.filter).every(([k, v]) => field(k) && literal(v)),
        'filter 仅支持字段到标量的等值条件',
      )
    if ('convert' in side) check(side.convert === 'text', 'unknown conversion')
    if ('window' in side) {
      only(side.window, ['field', 'start', 'end'], 'window 只允许 field、start、end')
      const { field: k, start, end } = side.window
      check(
        field(k) &&
          [start, end].every((v) => typeof v === 'string' && /(Z|[+-]\d\d:\d\d)$/.test(v)) &&
          Date.parse(start) < Date.parse(end),
        'invalid window，起止时间均需明确时区且 start 早于 end',
      )
    }
    if ('latest' in side) {
      only(side.latest, ['by', 'version'], 'latest 只允许 by、version')
      check(keys(side.latest.by) && field(side.latest.version), 'invalid latest')
    }
    if ('amount' in side) {
      only(side.amount, ['field', 'scale', 'sign', 'positive', 'negative'], 'invalid amount')
      const { field: k, scale, sign, positive, negative } = side.amount
      check(field(k) && Number.isInteger(scale) && scale >= 0 && scale <= 8, 'invalid amount')
      check(
        sign === undefined
          ? positive === undefined && negative === undefined
          : field(sign) && literal(positive) && literal(negative) && positive !== negative,
        'invalid sign convention',
      )
    }
  }
  if (p.op === 'balance' || p.op === 'equation')
    check(
      p.left.keys.length === (p.op === 'balance' ? 4 : 3),
      p.op === 'balance'
        ? 'balance 需要四列，依次为分组、顺序、变动、余额'
        : 'equation 需要三列，依次为总数、加数一、加数二',
    )
  if (p.right)
    check(
      p.left.keys.length === p.right.keys.length && !!p.left.amount === !!p.right.amount,
      '端点键数和金额口径须匹配',
    )
  return p
}

export function arrayPath(profile, k) {
  return profile?.data.fields?.some((x) => x.arrays && (k === x.path || k.startsWith(x.path + '.')))
}
export function hasMappedPath(profile, k, proofs) {
  if (profile.data.fields?.some((x) => x.path === k)) return true
  return proofs.some(
    (e) =>
      e?.plan?.left.ref === profile.id &&
      ((e.data.kind === 'arrayKey' && e.data.field === k && e.data.keyed > 0) ||
        (e.data.kind === 'array' &&
          e.data.children?.some((x) => x.n > 0 && e.data.field + '.' + x._id.path === k))),
  )
}
export function validGrain(profile, end) {
  if (!end.expand) return !endpointFields(end).some((k) => arrayPath(profile, k))
  if (
    !profile?.data.structure?.complete ||
    !profile.data.fields.some((f) => f.path === end.expand && f.arrays && !f.arrayParent)
  )
    return false
  return endpointFields(end).every((k) => {
    const f = profile.data.fields.find((x) => x.path === k)
    return (
      f &&
      !f.arrays &&
      (!arrayPath(profile, k) ||
        (f.arrayParent === end.expand && f.steps.filter((x) => x === null).length === 1))
    )
  })
}
export function validReceipt(e, profiles) {
  if (!e?.plan) return !!e
  try {
    validatePlan(e.plan)
    if (
      e.plan.op === 'analyze' &&
      (!validAnalysis(e.data) ||
        e.data.scope?.terminal !== e.plan.steps.at(-1).op ||
        e.data.expand !== e.plan.expand ||
        !!e.plan.right !== !!e.data.scope?.lookup)
    )
      return false
    if (e.plan.op === 'arrayCheck') {
      const d = e.data
      if (
        d.kind !== 'arrayCheck' ||
        d.reducer !== e.plan.left.reducer ||
        d.expand !== e.plan.left.expand ||
        ![d.checked, d.violations, d.unknown, d.rows].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        d.checked + d.unknown !== d.rows ||
        d.violations > d.checked
      )
        return false
    }
    if (profiles instanceof Map && !['array', 'arrayKey'].includes(e.plan.op)) {
      for (const end of [e.plan.left, e.plan.right].filter(Boolean))
        if (!validGrain(profiles.get(end.ref), end)) return false
        else if (
          end.expand &&
          (e.data?.[end === e.plan.left ? 'left' : 'right'] ?? e.data)?.expand !== end.expand
        )
          return false
    }
    return true
  } catch {
    return false
  }
}

export function toolArgs(args) {
  const { action, ref, offset, plan } = args
  only(args, ['action', 'ref', 'offset', 'plan', 'role'], '仅支持 action、ref、offset、plan、role')
  if (args.role !== undefined)
    check(
      (action === 'registry' && field(args.role)) || (action === 'read' && args.role === 'full'),
      'role 仅用于筛选登记对象或读取完整画像',
    )
  check(offset === undefined || (Number.isSafeInteger(offset) && offset >= 0), 'offset 必须是非负整数')
  if (ref !== undefined) check(field(ref), '无效的引用')
  if (action === 'request') {
    check(
      ref === undefined && offset === undefined && typeof plan === 'string',
      'request 只接受序列化的 plan，画像使用 left.ref',
    )
    return { action, plan: JSON.parse(plan) }
  }
  check(
    [
      'read',
      'index',
      'draft',
      'receipts',
      'failures',
      'registry',
      'obligations',
      'claims',
      'workspace',
    ].includes(action),
    '未知读取动作',
  )
  const hint =
    '请使用顶层参数，例如 {"action":"read","ref":"完整证据ID"}。仅 request 可用 plan，receipts 的 ref 必须是画像 ID'
  check(plan === undefined, hint)
  if (['read', 'receipts'].includes(action)) check(field(ref), hint)
  if (!['read', 'receipts', 'failures', 'registry'].includes(action)) check(ref === undefined, hint)
  return args
}
