/**
 * 检查问题的统一形状。inspect 和 pass_check 读同一份结果。
 * 宿主只报告问题和建议工具，不替模型点名该测哪一对。
 */

/**
 * @param {{code: string, severity: 'block'|'review', subject: string, detail: string, evidence?: string[], next?: string[]}} input
 */
export function finding(input) {
  return {
    code: String(input.code),
    severity: input.severity === 'review' ? 'review' : 'block',
    subject: String(input.subject ?? ''),
    detail: String(input.detail ?? ''),
    evidence: [...new Set((input.evidence ?? []).filter((id) => typeof id === 'string' && id))],
    next: [...new Set((input.next ?? []).filter((name) => typeof name === 'string' && name))],
  }
}

/**
 * 点名缺口只关闭审查项。阻断项仍要改页、补观察或重做同指。
 * @param {object[]} findings
 * @param {Iterable<string>} gapIds
 */
export function closeReviewFindings(findings, gapIds) {
  const gaps = new Set([...(gapIds ?? [])].filter((id) => typeof id === 'string' && id))
  return (findings ?? []).map((item) => {
    if (item?.severity !== 'review') return { ...item, closed: false }
    const ids = item.evidence ?? []
    const closed = ids.length > 0 && ids.every((id) => gaps.has(id))
    return { ...item, closed }
  })
}

/**
 * @param {object[]} findings
 * @returns {{ok: boolean, findings: object[], problems: string[], reason: string}}
 */
export function inspectPayload(findings) {
  const list = findings ?? []
  const open = list.filter((item) => item.closed !== true)
  const problems = open.map((item) => item.detail)
  if (open.length === 0) return { ok: true, findings: list, problems: [], reason: '' }
  return { ok: false, findings: list, problems, reason: problems.join('；') }
}

/**
 * 这次步骤里点名记下的缺口原料。
 * @param {object[]} steps
 * @returns {string[]}
 */
export function gapMaterialIds(steps) {
  const ids = []
  for (const step of steps ?? []) {
    if (step?.tool !== 'wiki_record_gap' && step?.tool !== 'collect_record_gap') continue
    if (step.status === 'refused' || step.status === 'error') continue
    for (const id of step.wrote?.materialIds ?? step.target?.materialIds ?? []) {
      if (typeof id === 'string' && id) ids.push(id)
    }
  }
  return [...new Set(ids)]
}

/**
 * 续跑提示里的未关闭问题摘要。
 * @param {object[]} findings
 * @returns {string}
 */
export function findingSummary(findings) {
  const open = (findings ?? []).filter((item) => item.closed !== true)
  if (open.length === 0) return ''
  return open.slice(0, 8).map((item) => `${item.code}：${item.detail}`).join('；')
}
