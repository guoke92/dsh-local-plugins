import { check } from '@local/contracts'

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
  const name = (end) =>
    [proofs.find((p) => p.id === end?.ref)?.asset, ...(end?.keys ?? [])].filter(Boolean).join('.')
  const label = e.plan?.right
    ? name(e.plan.left) + ' 与 ' + name(e.plan.right)
    : e.plan?.left
      ? name(e.plan.left)
      : [e.asset, field].filter(Boolean).join('.')
  if (d.kind === 'profile') {
    if (field) {
      const column = d.fields.find((x) => x.path === field)
      check(column, '字段不在画像中')
      const exact = d.exact?.find((x) => x.field === field && !x.missing)
      check(exact || d.sampled === d.rows, '样本不能作为全量统计')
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
  const unit = counts[stat]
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
    return { nature: c.nature, ref, stat, field, ...renderFact(c.fact, proofs) }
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
