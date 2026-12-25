/**
 * 采集读取：无论来源是库表、源码还是文档，都返回正文和全部断言。
 * quote 必须能在这份正文里原样找到。
 */

export const EVIDENCE_INLINE_CHARS = 12000

/**
 * @param {object} item
 */
function summarizeAssertion(item) {
  const payload = item?.payload ?? {}
  let summary = ''
  if (item?.kind === 'table') summary = [payload.name, payload.comment].filter(Boolean).join(' ')
  else if (item?.kind === 'column') summary = [payload.name, payload.dataType, payload.comment].filter(Boolean).join(' ')
  else if (item?.kind === 'columnProfile') summary = [payload.column, payload.role].filter(Boolean).join(' ')
  else if (item?.kind === 'primaryKey') summary = (payload.columns ?? []).join(',')
  else if (item?.kind === 'index') summary = payload.name
  else if (item?.kind === 'foreignKey') summary = `${(payload.fromColumns ?? []).join(',')} → ${payload.toTable}`
  else if (item?.kind === 'assocCandidate' || item?.kind === 'association') {
    summary = `${payload.fromTable}.${payload.fromColumn} → ${payload.toTable}.${payload.toColumn}`
  } else if (item?.kind === 'termHint') summary = [payload.term, payload.column].filter(Boolean).join(' @ ')
  else if (item?.kind === 'module') summary = [payload.module, payload.path].filter(Boolean).join(' ')
  else if (item?.kind === 'enum') summary = payload.fqn
  else if (item?.kind === 'mapping') summary = `${payload.from} → ${payload.to}`
  else if (item?.kind === 'transition') summary = payload.machine
  else if (item?.kind === 'api') summary = [payload.method, payload.path].filter(Boolean).join(' ')
  else if (item?.kind === 'artifact') summary = [payload.title, payload.docUri].filter(Boolean).join(' ')
  else if (item?.kind === 'definition') summary = [payload.term, payload.text].filter(Boolean).join(' ')
  else if (item?.kind === 'processStep') summary = payload.process
  else if (item?.kind === 'policyDraft') summary = payload.name
  else if (item?.kind === 'scenario') summary = payload.name
  else summary = payload.name || payload.term || payload.title || ''
  return {
    key: item?.key ?? '',
    kind: item?.kind ?? '',
    stance: item?.stance ?? '',
    summary: String(summary).slice(0, 200),
  }
}

/**
 * @param {object} material
 */
export function buildMaterialBrief(material) {
  const content = String(material?.content ?? '')
  const inline = content.length <= EVIDENCE_INLINE_CHARS
  const assertions = (material?.assertions ?? []).map(summarizeAssertion)
  return {
    materialId: material?.id ?? '',
    sourceType: material?.sourceType ?? null,
    sourceRef: material?.sourceRef ?? '',
    contentLength: content.length,
    content: inline ? content : content.slice(0, EVIDENCE_INLINE_CHARS),
    contentTruncated: !inline,
    assertions,
    windows: readWindows(material),
  }
}

/**
 * 计数、采样、测量各自的时间。缺一项就是这一项还没做。
 * @param {object} material
 */
function readWindows(material) {
  const evidence = material?.evidence ?? {}
  let measuredAt = null
  for (const rel of evidence.relations ?? []) {
    const at = typeof rel?.measuredAt === 'string' ? rel.measuredAt : ''
    if (at && (!measuredAt || at > measuredAt)) measuredAt = at
  }
  let domainAt = typeof evidence.domainAt === 'string' ? evidence.domainAt : null
  for (const column of evidence.columns ?? []) {
    const at = typeof column?.domainAt === 'string' ? column.domainAt : ''
    if (at && (!domainAt || at > domainAt)) domainAt = at
  }
  let profileAt = typeof evidence.profileAt === 'string' ? evidence.profileAt : null
  for (const column of evidence.columns ?? []) {
    const at = typeof column?.profileAt === 'string' ? column.profileAt : ''
    if (at && (!profileAt || at > profileAt)) profileAt = at
  }
  return {
    countedAt: evidence.countedAt ?? null,
    sampledAt: evidence.sampledAt ?? null,
    measuredAt,
    domainAt,
    profileAt,
  }
}

/**
 * 正文超过内联上限时，按偏移续读。返回的 text 仍是原料正文的连续切片。
 * @param {object} material
 * @param {number} [offset]
 * @param {number} [limit]
 */
export function readMaterialContent(material, offset = 0, limit = EVIDENCE_INLINE_CHARS) {
  const content = String(material?.content ?? '')
  const start = Math.max(0, Math.trunc(Number(offset) || 0))
  const size = Math.min(EVIDENCE_INLINE_CHARS, Math.max(1, Math.trunc(Number(limit) || EVIDENCE_INLINE_CHARS)))
  return {
    materialId: material?.id ?? '',
    offset: start,
    contentLength: content.length,
    text: content.slice(start, start + size),
  }
}
