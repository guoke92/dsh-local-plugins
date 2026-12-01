/**
 * 口径映射：对象的 `CALIBERS` 与检索命中的三值口径是两套词表，
 * 中间这一层是唯一换算点，写入与检查都必须经过它。
 */

/**
 * 对象口径折叠为检索口径。
 *
 * `draft` 只表示对应页面仍是草稿，不进入对象口径；对象还没有口径时按 `proposed` 处理，
 * 由技术投影回填 `observed`。
 * @param {string|undefined|null} caliber
 * @returns {'accepted'|'proposed'}
 */
export function retrievalCaliber(caliber) {
  if (caliber === 'accepted' || caliber === 'observed' || caliber === 'inferred') return 'accepted'
  return 'proposed'
}
