/**
 * 采集检查由宿主执行。模型只能在核对通过后盖章。
 * 宿主核对范围、窗口和抽取主张，不替模型决定该测哪一对。
 */
import { dictionaryLabels, isEvidenceAbstain, isVerdictComplete } from '@local/contracts'
import { assessCollect } from './run-ledger.js'
import { closeReviewFindings, finding, gapMaterialIds, inspectPayload } from './findings.js'
import { needsDeepExtract } from './invariants.js'
import { materialCoversFence, tableAllowed, tableTail } from './fence.js'

const FULL_CLAIM = /全表|全集合|全部取值|完整值域|所有取值/
const EMPTY_CLAIM = /没有值|全空|全部为空|不存在取值/
const SAMPLE_MARK = /采样|样本|窗口/
const DOMAIN_CLAIM = /值域|取值|包括|只有/

/**
 * @param {object} service
 * @param {object} task
 * @param {object[]} rows
 * @returns {{ok: boolean, findings: object[], problems: string[], reason: string}}
 */
export function inspectCollect(service, task, rows) {
  const findings = []
  const prior = task?.prior instanceof Map ? task.prior : new Map()
  const assessment = assessCollect(rows ?? [], prior, task?.steps ?? [], task?.fence)
  if (!assessment.accept) {
    for (const item of assessment.pending ?? []) {
      findings.push(finding({
        code: item.includes('行数尚未计数') || item.includes('还没有采样') ? 'evidence_window_missing' : 'extract_missing',
        severity: 'block',
        subject: item,
        detail: assessment.error || item,
        next: item.includes('采样') ? ['collect_sample_table'] : item.includes('计数') ? ['collect_count_rows'] : ['collect_extract_commit'],
      }))
    }
    if ((assessment.pending ?? []).length === 0 && assessment.error) {
      findings.push(finding({
        code: 'collect_unsettled',
        severity: 'block',
        subject: task?.runId ?? 'collect',
        detail: assessment.error,
        next: ['collect_scan_catalog', 'collect_read_structure'],
      }))
    }
  }
  const scoped = (rows ?? [])
    .filter((material) => material?.evidence?.kind === 'db.table' || material?.sourceType === 'db')
    .filter((material) => coversCollectFence(material, task?.fence))
  for (const material of scoped) {
    if (needsDeepExtract(material) && (isVerdictComplete(material?.extractBundle?.completeness) || isEvidenceAbstain(material?.extractBundle?.completeness))) {
      findings.push(finding({
        code: 'extract_stale',
        severity: 'block',
        subject: material.id,
        detail: `测量、值域或列统计之后抽取结论已过期：${material.id}`,
        evidence: [material.id],
        next: ['collect_evidence', 'collect_extract_commit'],
      }))
    }
    const text = extractText(material)
    for (const column of material?.evidence?.columns ?? []) {
      if (text && sampleOnlyDomain(column, material.evidence) && mentionsColumn(text, column) && FULL_CLAIM.test(text) && !(SAMPLE_MARK.test(text) && !FULL_CLAIM.test(text))) {
        findings.push(finding({
          code: 'domain_overclaim',
          severity: 'block',
          subject: `${material.id}:${column.name}`,
          detail: `抽取把采样窗口写成全表事实：${material.id} ${column.name}`,
          evidence: [material.id],
          next: ['collect_read_domain', 'collect_extract_commit'],
        }))
      }
      const observed = observedValues(column)
      for (const value of dictionaryLabels(column.comment).keys()) {
        if (observed.has(value)) continue
        if (!text.includes(value)) continue
        findings.push(finding({
          code: 'value_not_observed',
          severity: 'block',
          subject: `${material.id}:${column.name}`,
          detail: `抽取写出的值不在这一列的采样或全表值域里：${column.name}=${value}`,
          evidence: [material.id],
          next: ['collect_read_domain', 'collect_extract_commit'],
        }))
      }
      const sampleEmpty = Number(column.nonNullCount) === 0 && Number(material.evidence?.sampleRows) > 0
      const counted = material.evidence?.rowCountKnown !== false && Number(material.evidence?.rowCount) > 0
      if (sampleEmpty && counted && !fullTableEmpty(column) && text && mentionsColumn(text, column) && EMPTY_CLAIM.test(text) && !(SAMPLE_MARK.test(text) && !EMPTY_CLAIM.test(text))) {
        findings.push(finding({
          code: 'empty_sample_overclaim',
          severity: 'review',
          subject: `${material.id}:${column.name}`,
          detail: `样本为空但全表仍有行，抽取写成没有值：${material.id} ${column.name}`,
          evidence: [material.id],
          next: ['collect_profile_column', 'collect_read_domain', 'collect_extract_commit'],
        }))
      }
      if (needsDomainRead(column, material, text)) {
        findings.push(finding({
          code: 'domain_window_incomplete',
          severity: 'review',
          subject: `${material.id}:${column.name}`,
          detail: `这一列还没有全表值域，采样也没有覆盖全表：${material.id} ${column.name}`,
          evidence: [material.id],
          next: ['collect_read_domain', 'collect_extract_commit'],
        }))
      }
      if (sampleEmpty && counted && !fullTablePresenceKnown(column) && needsEmptyConfirm(material, text, column)) {
        findings.push(finding({
          code: 'empty_sample_unconfirmed',
          severity: 'review',
          subject: `${material.id}:${column.name}`,
          detail: `样本为空但全表仍有行，还要确认这一列是否真有值：${material.id} ${column.name}`,
          evidence: [material.id],
          next: ['collect_profile_column', 'collect_read_domain', 'collect_extract_commit'],
        }))
      }
    }
    for (const rel of material?.evidence?.relations ?? []) {
      if (!(Number(rel?.sampleSize) > 0)) continue
      if (!text || !pairMentioned(text, rel)) continue
      if ((rel.caliber === 'sample' || rel.capped === true) && FULL_CLAIM.test(text) && !(SAMPLE_MARK.test(text) && !FULL_CLAIM.test(text))) {
        findings.push(finding({
          code: 'caliber_overclaim',
          severity: 'block',
          subject: material.id,
          detail: `抽取把采样口径的测量写成全表结论：${material.id}`,
          evidence: [material.id],
          next: ['collect_measure_link', 'collect_extract_commit'],
        }))
      }
    }
  }
  for (const item of declaredFkReviews(scoped, task?.fence)) findings.push(item)
  for (const item of extractMentionReviews(scoped, task?.fence)) findings.push(item)
  const closed = new Set(gapMaterialIds(task?.steps))
  for (const material of rows ?? []) {
    if (isEvidenceAbstain(material?.extractBundle?.completeness)) closed.add(material.id)
  }
  return inspectPayload(closeReviewFindings(findings, closed))
}

function needsDomainRead(column, material, text) {
  if (!sampleOnlyDomain(column, material.evidence)) return false
  if (column?.role === 'masked' || column?.role === 'large' || column?.domain?.kind === 'redacted') return false
  const labels = dictionaryLabels(column.comment)
  const wroteDomain = Boolean(text) && mentionsColumn(text, column) && (FULL_CLAIM.test(text) || DOMAIN_CLAIM.test(text))
  return labels.size > 0 || wroteDomain
}

function needsEmptyConfirm(material, text, column) {
  if (text && mentionsColumn(text, column)) return true
  return isVerdictComplete(material?.extractBundle?.completeness)
}

function fullTablePresenceKnown(column) {
  if (column?.profile?.caliber === 'distinct' && Number.isFinite(Number(column.profile.nonNull))) return true
  if (column?.domain?.caliber === 'distinct') return true
  return column?.domain?.kind === 'count' && Number.isFinite(Number(column.domain.nonNull))
}

function fullTableEmpty(column) {
  if (!fullTablePresenceKnown(column)) return false
  if (column?.profile?.caliber === 'distinct') return Number(column.profile.nonNull) === 0
  return Number(column.domain?.nonNull ?? column.nonNullCount) === 0 && column.domain?.kind === 'count'
}

function declaredFkReviews(materials, fence) {
  const findings = []
  const seen = new Set()
  for (const material of materials ?? []) {
    for (const fk of material?.evidence?.declaredForeignKeys ?? []) {
      const fromTable = String(fk?.fromTable ?? '')
      const toTable = String(fk?.toTable ?? '')
      if (!fromTable || !toTable) continue
      if (!inCollectScope(fromTable, fence, materials) || !inCollectScope(toTable, fence, materials)) continue
      const fromCols = fk.fromColumns ?? []
      const toCols = fk.toColumns ?? []
      const measured = fromCols.every((column, index) => pairMeasured(materials, fromTable, column, toTable, toCols[index]))
      if (measured) continue
      const key = `${tailOf(fromTable)}->${tailOf(toTable)}`
      if (seen.has(key)) continue
      seen.add(key)
      findings.push(finding({
        code: 'declared_fk_unmeasured',
        severity: 'review',
        subject: material.id,
        detail: `声明外键两端都在本次范围内，原料上还没有这一对测量：${material.id}`,
        evidence: materials.filter((row) => tableMatches(row, fromTable) || tableMatches(row, toTable)).map((row) => row.id),
        next: ['collect_measure_link', 'collect_extract_commit'],
      }))
    }
  }
  return findings
}

function extractMentionReviews(materials, fence) {
  const findings = []
  for (const material of materials ?? []) {
    const text = extractText(material)
    if (!text) continue
    for (const other of materials ?? []) {
      if (other.id === material.id) continue
      if (!mentionsPeer(text, other)) continue
      if (hasMeasureBetween(materials, material, other)) continue
      if (!inCollectScope(other?.evidence?.table, fence, materials)) continue
      findings.push(finding({
        code: 'extract_mention_unmeasured',
        severity: 'review',
        subject: `${material.id},${other.id}`,
        detail: `抽取点名了另一张范围内的表或列，原料上还没有对应测量：${material.id} 与 ${other.id}`,
        evidence: [material.id, other.id],
        next: ['collect_measure_link', 'collect_extract_commit'],
      }))
    }
  }
  const seen = new Set()
  return findings.filter((item) => {
    const key = item.subject.split(',').sort().join(',')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function mentionsPeer(text, material) {
  const table = String(material?.evidence?.table ?? '')
  const tail = tableTail(table)
  if (table && text.includes(table)) return true
  if (tail && tail.length >= 4 && text.includes(tail)) return true
  for (const column of material?.evidence?.columns ?? []) {
    const name = String(column?.name ?? '')
    if (name.length < 4) continue
    if (text.includes(`${tail}.${name}`) || text.includes(`${table}.${name}`)) return true
  }
  return false
}

function coversCollectFence(material, fence) {
  if (!Array.isArray(fence) || fence.length === 0) return true
  return fence.some((entry) => materialCoversFence(material, entry, fence))
}

function inCollectScope(table, fence, materials) {
  if (Array.isArray(fence) && fence.length > 0) return tableAllowed(fence, table)
  return (materials ?? []).some((row) => tableMatches(row, table))
}

function pairMeasured(materials, fromTable, fromColumn, toTable, toColumn) {
  for (const material of materials ?? []) {
    for (const rel of material?.evidence?.relations ?? []) {
      if (!(Number(rel?.sampleSize) > 0)) continue
      const same = (tailOf(rel.fromTable) === tailOf(fromTable) && rel.fromColumn === fromColumn && tailOf(rel.toTable) === tailOf(toTable) && rel.toColumn === toColumn)
        || (tailOf(rel.fromTable) === tailOf(toTable) && rel.fromColumn === toColumn && tailOf(rel.toTable) === tailOf(fromTable) && rel.toColumn === fromColumn)
      if (same) return true
    }
  }
  return false
}

function hasMeasureBetween(materials, left, right) {
  for (const material of materials ?? []) {
    for (const rel of material?.evidence?.relations ?? []) {
      if (!(Number(rel?.sampleSize) > 0)) continue
      const fromLeft = tableMatches(left, rel.fromTable) && tableMatches(right, rel.toTable)
      const fromRight = tableMatches(right, rel.fromTable) && tableMatches(left, rel.toTable)
      if (fromLeft || fromRight) return true
    }
  }
  return false
}

function extractText(material) {
  const parts = [String(material?.extractBundle?.completeness?.gaps?.map?.((gap) => gap.detail).join('\n') ?? '')]
  for (const node of material?.extractBundle?.nodes ?? []) {
    parts.push(node?.title, node?.definition, node?.rationale)
    for (const anchor of node?.evidenceAnchors ?? []) parts.push(anchor?.quote)
  }
  for (const link of material?.extractBundle?.links ?? []) {
    parts.push(link?.title, link?.rationale, link?.predicate)
    for (const anchor of link?.evidenceAnchors ?? []) parts.push(anchor?.quote)
  }
  return parts.filter(Boolean).join('\n')
}

function mentionsColumn(text, column) {
  return text.includes(String(column?.name ?? ''))
}

function pairMentioned(text, rel) {
  return text.includes(String(rel?.fromColumn ?? '')) && text.includes(String(rel?.toColumn ?? ''))
}

function sampleOnlyDomain(column, evidence) {
  if (column?.domain?.caliber === 'distinct') return false
  const rowCount = Number(evidence?.rowCount)
  const sampleRows = Number(evidence?.sampleRows ?? column?.sampleRows)
  if (evidence?.rowCountKnown !== false && Number.isFinite(rowCount) && Number.isFinite(sampleRows) && sampleRows >= rowCount && evidence?.sampleTruncated !== true) {
    return false
  }
  return column?.domain?.kind === 'values' || column?.domain?.caliber === 'sample' || column?.distinctApprox === true
}

function observedValues(column) {
  const seen = new Set()
  for (const item of column?.domain?.values ?? []) {
    if (item?.value != null) seen.add(String(item.value))
  }
  return seen
}

function tableMatches(material, name) {
  const table = String(material?.evidence?.table ?? '')
  const ref = String(material?.sourceRef ?? '')
  const tail = tailOf(name)
  return table === name || table.endsWith(`.${tail}`) || ref.endsWith(`/${name}`) || ref.endsWith(`/${tail}`)
}

function tailOf(name) {
  const text = String(name ?? '')
  return text.includes('.') ? text.slice(text.lastIndexOf('.') + 1) : text
}
