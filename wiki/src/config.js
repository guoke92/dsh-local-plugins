/**
 * 插件的可配置项：发布与草稿阈值。
 *
 * 协议常量与安全不变量（`DB_FACT_CONFIDENCE`、抽取字段表、迁移表）留在契约里，不在这里暴露。
 */

/** 默认阈值。cordis.yml 可以不写，行为与历史一致。 */
export const DEFAULT_CONFIG = Object.freeze({
  autoPublishThreshold: 0.85,
  draftThreshold: 0.5,
})

/**
 * 校验并规范化配置。误配置在加载时失败，不静默取默认值。
 * @param {{autoPublishThreshold?: number, draftThreshold?: number}} [input]
 * @returns {{autoPublishThreshold: number, draftThreshold: number}}
 */
export function resolveConfig(input = {}) {
  const merged = { ...DEFAULT_CONFIG, ...(input ?? {}) }
  const auto = merged.autoPublishThreshold
  const draft = merged.draftThreshold
  if (typeof auto !== 'number' || !(auto > 0 && auto <= 1)) {
    throw new Error('wiki config: autoPublishThreshold must be a number in (0, 1]')
  }
  if (typeof draft !== 'number' || !(draft >= 0 && draft <= 1)) {
    throw new Error('wiki config: draftThreshold must be a number in [0, 1]')
  }
  if (draft > auto) {
    throw new Error('wiki config: draftThreshold must not exceed autoPublishThreshold')
  }
  return { autoPublishThreshold: auto, draftThreshold: draft }
}
