/**
 * 范围里的表名怎么对上一次读取或一条原料。
 * 全名始终可以。最后一段只在输入本身不含点号、且范围里只出现一次时才能单独使用。
 */

/**
 * @param {string} name
 * @returns {string}
 */
export function tableTail(name) {
  const text = String(name ?? '').trim()
  if (!text) return ''
  const parts = text.split('.')
  return parts[parts.length - 1] || text
}

/**
 * 原料 sourceRef 或步骤目标里的表名。
 * @param {string} ref
 * @returns {string}
 */
export function tableNameOf(ref) {
  const text = String(ref ?? '').trim()
  if (!text) return ''
  return text.includes('/') ? text.slice(text.lastIndexOf('/') + 1) : text
}

/**
 * 这个名字在范围里对应哪一项。对不上时返回 null。
 * 带点号的名字必须和范围项全名相同。短名只在尾名唯一时命中。
 * @param {string[]|null|undefined} fence
 * @param {string} name
 * @returns {string|null}
 */
export function fenceEntryFor(fence, name) {
  const text = tableNameOf(name)
  if (!text) return null
  if (!Array.isArray(fence) || fence.length === 0) return text
  if (fence.includes(text)) return text
  if (text.includes('.')) return null
  const hits = fence.filter((entry) => entry === text || tableTail(entry) === text)
  if (hits.length === 1) return hits[0]
  return null
}

/**
 * @param {string[]|null|undefined} fence
 * @param {string} name
 * @returns {boolean}
 */
export function tableAllowed(fence, name) {
  if (!Array.isArray(fence) || fence.length === 0) return true
  return fenceEntryFor(fence, name) != null
}

/**
 * 两个名字是否指向同一张表。有范围时按范围项对齐；没有范围时，短名只在等于对方尾名时对齐。
 * @param {string} left
 * @param {string} right
 * @param {string[]|null|undefined} [fence]
 * @returns {boolean}
 */
export function sameCollectTarget(left, right, fence) {
  const a = String(left ?? '').trim()
  const b = String(right ?? '').trim()
  if (!a || !b) return false
  if (a === b) return true
  const leftName = tableNameOf(a)
  const rightName = tableNameOf(b)
  if (leftName === rightName) return true
  if (Array.isArray(fence) && fence.length > 0) {
    const leftEntry = fenceEntryFor(fence, leftName)
    const rightEntry = fenceEntryFor(fence, rightName)
    return Boolean(leftEntry && rightEntry && leftEntry === rightEntry)
  }
  if (!leftName.includes('.') && tableTail(rightName) === leftName) return true
  if (!rightName.includes('.') && tableTail(leftName) === rightName) return true
  return false
}

/**
 * 原料是否覆盖范围里的这一项。
 * @param {object} row
 * @param {string} fenceEntry
 * @param {string[]} fence
 * @returns {boolean}
 */
export function materialCoversFence(row, fenceEntry, fence) {
  const ref = String(row?.sourceRef ?? '')
  return fenceEntryFor(fence, tableNameOf(ref)) === fenceEntry || fenceEntryFor(fence, ref) === fenceEntry
}

/**
 * 步骤是否在说明范围里的这一项读失败或已经不在目录里。
 * @param {object} step
 * @param {string} fenceEntry
 * @param {string[]} fence
 * @returns {boolean}
 */
export function passCoversFence(step, fenceEntry, fence) {
  if (step?.tool !== 'collect_pass_table' || step.status !== 'ok') return false
  const ref = String(step.target?.ref ?? step.wrote?.ref ?? '')
  return fenceEntryFor(fence, tableNameOf(ref)) === fenceEntry || fenceEntryFor(fence, ref) === fenceEntry
}

/**
 * 原料是否就是这次点名的表。
 * @param {object} row
 * @param {string} table
 * @param {string[]|null|undefined} [fence]
 * @returns {boolean}
 */
export function materialMatchesTable(row, table, fence) {
  return sameCollectTarget(row?.sourceRef, table, fence)
}
