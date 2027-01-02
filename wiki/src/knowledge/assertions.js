import { exactOk } from './precision.js'
import { check } from '@local/contracts'
import { restricted } from './comparison.js'
import { redact, endpointFields } from './evidence.js'

// The renderer owns units and arithmetic. Neither an author's sentence nor a
// reviewer can substitute row counts for distinct keys.
const counts = {
  rows: '总行数',
  read: '读取行数',
  selected: '条件内行数',
  nonNull: '非空行数',
  distinct: '不同键数',
  missing: '缺键行数',
  duplicates: '超出不同键数的多余行数',
  max: '单键最大行数',
  i: '交集不同键数',
  matchedLeft: '左侧匹配行数',
  matchedRight: '右侧匹配行数',
  joinRows: '连接行数',
  missingLeft: '左侧有键未匹配行数',
  missingRight: '右侧有键未匹配行数',
  unmatchedKeysLeft: '左侧未匹配键数',
  unmatchedKeysRight: '右侧未匹配键数',
  elements: '数组元素总数',
  keyed: '含有效键的元素数',
  nulls: '空值数',
  repeatedWithinParent: '同文档内重复的文档与键组合数',
  acrossParents: '跨文档复用的不同键数',
  emptyArrays: '空数组数',
  violations: '不符合条件行数',
  checked: '参与核验行数',
  unknown: '条件未知行数',
  duplicateGroups: '重复键组数',
  sharedRows: '重复键涉及行数',
  nonNullRows: '两侧非空行数',
}
const numeric =
  /\d[\d,]*(?:\.\d+)?\s*(?:[行份条个笔种组人次项张倍秒天月年时元分户%％]|小时|记录|文档|不同)|(?:不同值|基数|交集|去重|匹配|空值|空数|数量|总数|共计|行数|命中|缺失|覆盖|最大|最小|共有)\s*(?:为|是|有|等于|共)?\s*\d/
const invalidNegative =
  /(?:没有|未(?:设|声明|定义)|不(?:存在|含)|无)(?:任何)?(?:文档注释|字段注释|校验器|校验规则|外键|检查约束|.{0,36}的约束|CHECK\b)/i
const count = (n) => {
  check(Number.isSafeInteger(n) && n >= 0, '缺少精确的统计依据')
  return n
}
function renderFact(f, proofs) {
  const e = proofs.find((p) => p.id === f.ref)
  check(e && !e.data.truncated, '统计断言需要完整回执')
  const { stat, field } = f
  let d = e.data
  const name = (end) => {
    const asset = proofs.find((p) => p.id === end?.ref)?.asset
    return [asset, end?.keys?.length > 1 ? '(' + end.keys.join('、') + ')' : end?.keys?.[0]]
      .filter(Boolean)
      .join('.')
  }
  const label = e.plan?.right
    ? name(e.plan.left) + ' 与 ' + name(e.plan.right)
    : e.plan?.left
      ? name(e.plan.left)
      : [e.asset, field].filter(Boolean).join('.')
  if (d.kind === 'profile') {
    if (field) {
      const column = d.fields.find((x) => x.path === field)
      check(column, '字段不在画像中')
      check(
        !column.arrayParent && !d.fields.some((f) => f.arrays && field.startsWith(f.path + '.')),
        '数组子字段需使用 arrayKey 回执',
      )
      const exact = d.exact?.find((x) => x.field === field && exactOk(x))
      check(
        exact || d.sampled === d.rows || (stat === 'nonNull' && column.basicComplete),
        '样本不能作为全量统计',
      )
      d = exact ?? { rows: d.rows, distinct: column.distinct, nonNull: column.nonNull }
    } else check(stat === 'rows', '指定统计字段')
  } else if (field) {
    const keys = e.plan?.left?.keys
    check(
      !e.plan?.right && keys?.length === 1 && keys[0] === field && (!d.field || d.field === field),
      '统计字段与回执不一致',
    )
  }
  if (stat === 'intersection') {
    check(d.kind === 'measure' && e.plan?.right, '交集需要双端回执')
    const value = count(d.i),
      left = count(d.matchedLeft),
      right = count(d.matchedRight),
      pairs = count(d.joinRows)
    check(
      value <= Math.min(left, right) && pairs >= Math.max(left, right) && (!value ? pairs === 0 : true),
      '交集与命中行数不一致',
    )
    return {
      value,
      unit: '不同键',
      text:
        label +
        ' 在本次比较中有 ' +
        value +
        ' 个不同键重叠，左侧命中 ' +
        left +
        ' 行，右侧命中 ' +
        right +
        ' 行，连接产生 ' +
        pairs +
        ' 行。',
    }
  }
  check(Object.hasOwn(counts, stat), '未知统计口径')
  let value = d[stat]
  if (['missingLeft', 'missingRight', 'unmatchedKeysLeft', 'unmatchedKeysRight'].includes(stat)) {
    const left = stat.endsWith('Left'),
      side = left ? d.left : d.right
    check(d.kind === 'measure' && side, '缺少匹配统计')
    value = stat.startsWith('missing')
      ? count(side.selected) - count(side.missing) - count(left ? d.matchedLeft : d.matchedRight)
      : count(side.distinct) - count(d.i)
  }
  value = count(value)
  if (d.kind === 'analyze') {
    check(['violations', 'checked', 'unknown', 'distinct'].includes(stat), '分析统计口径不支持')
    return {
      value,
      unit: counts[stat],
      text:
        label +
        ' 在本次分析中' +
        counts[stat] +
        '为 ' +
        value +
        '，总体 ' +
        d.population +
        '，过滤 ' +
        d.filtered +
        '，可比 ' +
        d.checked +
        '，未知 ' +
        d.unknown +
        '。',
    }
  }
  if (d.kind === 'arrayCheck' && stat === 'violations') {
    check(count(d.checked) + count(d.unknown) === count(d.rows) && value <= d.checked, '父子核验范围错误')
    const [parent, child] = e.plan.left.keys
    const rule = { sum: '求和', minTime: '取最早时间', maxTime: '取最晚时间', allEqual: '逐项比较' }[
      d.reducer
    ]
    return {
      value,
      unit: '不符文档数',
      text:
        e.asset +
        ' 逐文档将 ' +
        child +
        ' ' +
        rule +
        '与 ' +
        parent +
        ' 核对，共 ' +
        d.rows +
        ' 份文档，可核验 ' +
        d.checked +
        ' 份，其中不符 ' +
        value +
        ' 份，另有 ' +
        d.unknown +
        ' 份无法核验。',
    }
  }
  if (stat === 'violations' && ['balance', 'equation'].includes(d.kind)) {
    const keys = e.plan.left.keys
    const n = count(d.checked),
      unknown = count(d.unknown)
    check(n + unknown === count(d.rows) && value <= n, '核验范围不一致')
    const rule =
      d.kind === 'balance'
        ? '按 ' +
          keys[0] +
          ' 分组、按 ' +
          keys[1] +
          ' 排序，检查相邻记录是否满足「上次 ' +
          keys[3] +
          ' + 本次 ' +
          keys[2] +
          ' = 本次 ' +
          keys[3] +
          '」'
        : '检查「' + keys[0] + ' = ' + keys[1] + ' + ' + keys[2] + '」'
    return {
      value,
      unit: '不符合条件行数',
      text:
        e.asset +
        ' 共 ' +
        d.rows +
        ' 行。' +
        rule +
        '。可核验 ' +
        n +
        (d.kind === 'balance' ? ' 组' : ' 行') +
        '，其中 ' +
        value +
        ' 项不符合，' +
        unknown +
        ' 行未参与比较。',
    }
  }
  const unit = d.kind === 'arrayKey' && stat === 'missing' ? '缺键元素数' : counts[stat]
  return {
    value,
    unit,
    text:
      label +
      ' 在本次' +
      (e.plan?.left?.filter || e.plan?.left?.window || e.plan?.left?.latest ? '限定范围内' : '测量中') +
      '的' +
      unit +
      '为 ' +
      value +
      '。',
  }
}

// Only expose safe flags or values already explicitly named in schema comments.
// Other literal inputs stay in the authorized audit receipt.
export function conditions(plan, proofs) {
  const out = []
  for (const side of ['left', 'right']) {
    const end = plan?.[side]
    if (!end) continue
    const profile = proofs instanceof Map ? proofs.get(end.ref) : proofs.find((e) => e.id === end.ref)
    for (const [field, v] of Object.entries(end.filter ?? {})) {
      const column = profile?.data.fields?.find((f) => f.path === field)
      const allowed =
        column &&
        !restricted(field) &&
        redact(v) === String(v) &&
        (typeof v === 'boolean' ||
          (/^[A-Za-z0-9_-]{1,32}$/.test(String(v)) &&
            /(?:status|state|type|enable|deleted|flag|active|valid|mode)$/i.test(field) &&
            (column.comment?.match(/[A-Za-z0-9_-]+/g)?.includes(String(v)) ||
              String(column.defaultValue ?? '') === String(v))))
      out.push({ side, ref: end.ref, field, op: 'eq', ...(allowed ? { value: v } : { withheld: true }) })
    }
    if (end.window) out.push({ side, ref: end.ref, op: 'window', ...end.window })
    if (end.latest) out.push({ side, ref: end.ref, op: 'latest', ...end.latest })
    if (end.convert) out.push({ side, ref: end.ref, op: 'convert', conversion: end.convert })
  }
  return out
}
export function conditionLabel(plan, scope) {
  return scope
    .map(
      (x) =>
        (plan.right ? (x.side === 'left' ? '左侧 ' : '右侧 ') : '') +
        (x.op === 'eq'
          ? x.field + '=' + (x.withheld ? '[条件值未公开]' : JSON.stringify(x.value))
          : x.op === 'window'
            ? x.field + ' [' + x.start + ', ' + x.end + ')'
            : x.op === 'latest'
              ? x.by.join(',') + ' 按 ' + x.version + ' 取最新'
              : '转换 ' + x.conversion),
    )
    .join('，')
}
// Validate citations and timestamps separately. A receipt UUID or observation
// minute in prose is not a hand-entered count. Neither is a declared SQL type.
function unverifiedNumbers(text, proofs) {
  const ids = new Set(proofs.map((e) => e.id.slice(0, 8)))
  const minutes = new Set(
    proofs
      .flatMap((e) => [e.started, e.at, e.observation?.at, e.data.started, e.data.ended])
      .filter((t) => typeof t === 'string' && t.endsWith('Z'))
      .map((t) => t.slice(11, 16)),
  )
  const types = new Set(proofs.flatMap((e) => e.data.fields ?? []).map((f) => f.declared?.toLowerCase()))
  const rest = text
    .replace(/（回执\s*([0-9a-f]{8}(?:、[0-9a-f]{8})*)）/g, (m, list) =>
      list.split('、').every((k) => ids.has(k)) ? '' : m,
    )
    .replace(/\b\d\d:\d\d\b/g, (m) => (minutes.has(m) ? '' : m))
    .replace(/\b(?:decimal|varchar|char|int|bigint)\(\d+(?:,\d+)?\)/gi, (m) =>
      types.has(m.toLowerCase()) ? '' : m,
    )
  return /\d/.test(rest)
}
export function verifyTargets(c, proofs, refs = c.refs) {
  for (const f of c.important ?? []) {
    check(
      f.reason?.trim() &&
        refs.includes(f.ref) &&
        proofs.some(
          (p) =>
            (p.data.kind === 'profile' &&
              p.id === f.ref &&
              p.data.exact?.some((x) => x.field === f.path && exactOk(x))) ||
            (p.plan?.left.ref === f.ref &&
              ['presence', 'domain', 'array', 'arrayKey'].includes(p.data.kind) &&
              p.data.field === f.path &&
              !p.data.truncated) ||
            ((['measure', 'summary', 'equation', 'balance'].includes(p.data.kind) ||
              (p.data.kind === 'analyze' && p.data.checked > 0) ||
              (p.data.kind === 'arrayCheck' && p.data.checked > 0 && p.data.unknown === 0)) &&
              [p.plan?.left, p.plan?.right].some(
                (end) => end?.ref === f.ref && endpointFields(end).includes(f.path),
              )),
        ),
      'missing targeted verification: ' + f.path + '，请引用该字段的有效专项回执',
    )
  }
}

// Bind counts only to the primary assertion. The independent reviewer sees
// the original template and the receipt, before publication renders it.
export function renderInterpretation(c, atom, proofs) {
  const d = proofs.find((e) => e.id === c.fact.ref)?.data
  let invalid = /\}\}\s*\{\{/.test(c.text)
  const result = c.text.replace(
    /\{\{(value|checked|unknown|violations|filtered|population|groupsWithViolations)\}\}/g,
    (_, key, pos) => {
      const value = key === 'value' ? atom.value : d?.[key]
      if (
        !Number.isSafeInteger(value) ||
        value < 0 ||
        /[+−.\d%-]$/.test(c.text.slice(0, pos).trim()) ||
        /^[.\d%％]/.test(c.text.slice(pos + _.length).trim())
      )
        invalid = true
      return String(value)
    },
  )
  return invalid || /[{}]/.test(result) ? null : result
}
export function validateInterpretation(c, proofs) {
  if (
    c.fact &&
    c.predicate === 'describes' &&
    proofs.find((p) => p.id === c.fact.ref)?.data.kind !== 'measure'
  )
    check(
      !unverifiedNumbers(c.text, proofs) && renderInterpretation(c, c.measurement, proofs),
      '解释中请勿手写数字。主指标用 {{value}}，同回执有计数时可用 {{checked}}、{{unknown}}、{{violations}}，也可只写有依据的定性解释。',
    )
}
export function reviewedInterpretation(c, review, atom, proofs) {
  return (
    c.fact &&
    c.predicate === 'describes' &&
    review.interpretation === true &&
    !proofs.some((p) => p.data.kind === 'arrayCheck' && (!p.data.checked || p.data.unknown > 0)) &&
    c.text !== atom.text &&
    !numeric.test(c.text) &&
    !invalidNegative.test(c.text) &&
    !unverifiedNumbers(c.text, proofs) &&
    !!renderInterpretation(c, atom, proofs) &&
    !/(?:业务定义|表示|代表|意味着|保证|必然|一定是|等同于|同属|导致)/.test(c.text) &&
    !atom.conditions?.some((x) => x.withheld) &&
    redact(c.text) === c.text
  )
}
export function assertion(c, proofs) {
  const pure =
    c.nature === 'declared' &&
    proofs.length === 1 &&
    (proofs[0].data.kind === 'file'
      ? c.anchors?.some((a) => a.ref === proofs[0].id && a.quote === c.text)
      : c.definitionQuote === c.text &&
        proofs[0].data.kind === 'profile' &&
        [proofs[0].data.comment, ...proofs[0].data.fields.map((f) => f.comment)].includes(c.text))
  if (c.fact) {
    const { ref, stat, field } = c.fact
    if (c.predicate === 'identifies') {
      const e = proofs.find((p) => p.id === ref)
      const d = e?.data
      const end = e?.plan?.left
      check(
        c.nature === 'observed' &&
          stat === 'distinct' &&
          d?.kind === 'presence' &&
          !d.truncated &&
          c.field === d.field &&
          (!field || field === d.field) &&
          end?.keys?.length === 1 &&
          end.keys[0] === d.field &&
          (c.subjectRef ?? c.refs[0]) === end.ref &&
          c.refs.includes(end.ref) &&
          count(d.rows) > 0 &&
          d.nonNull === d.rows &&
          d.distinct === d.rows,
        '标识必须绑定同一字段完整的非空唯一回执',
      )
      return {
        nature: c.nature,
        ref,
        stat,
        field: d.field,
        value: d.rows,
        unit: '不同键',
        text: e.asset + '.' + d.field + ' 在本次全量观测的 ' + d.rows + ' 行中全部非空且唯一。',
      }
    }
    check(['observed', 'derived'].includes(c.nature) && c.predicate === 'describes', '统计与业务声明必须拆分')
    const result = { nature: c.nature, ref, stat, field, ...renderFact(c.fact, proofs) }
    const plan = proofs.find((e) => e.id === ref)?.plan
    const scope = conditions(plan, proofs)
    if (scope.length) {
      result.conditions = scope
      result.conditionLabel = conditionLabel(plan, scope)
      result.text = '限定条件「' + result.conditionLabel + '」。' + result.text
    }
    return result
  }
  if (!pure) {
    check(!invalidNegative.test(c.text), '缺少完整元数据，请只描述已获取的声明')
    if (c.predicate === 'reconciles' && numeric.test(c.text)) {
      const d = proofs.find((x) => x.id === c.measure)?.data
      check(d?.leftMatched === d?.rightMatched && d?.mismatches === 0, '缺少逐键对账证据')
      return {
        nature: c.nature,
        ref: c.measure,
        stat: 'leftMatched',
        value: d.leftMatched,
        unit: '最小单位',
        text: '匹配键逐组净额一致，合计 ' + d.leftMatched + '（统一最小单位）。',
      }
    }
    check(!numeric.test(c.text), '数量必须拆为 fact 统计断言，不能手写数值')
  }
  return { nature: c.nature, definitionOnly: !!pure, ref: c.definition ?? c.subjectRef ?? c.refs[0] }
}
