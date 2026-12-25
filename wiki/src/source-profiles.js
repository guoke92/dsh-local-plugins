/**
 * 采集/编译的来源侧重。工具名单只读 tool-packs。
 */
import { DATASOURCE_TYPES, SOURCE_TYPES } from '@local/contracts'

/**
 * 每种来源的采集侧重、编译侧重。
 * 编译侧重写的是这份材料在质量、可信度和冲突取舍里的位置。
 */
const PROFILES = Object.freeze({
  db: {
    collect: [
      '数据库：记录本条原料里的表或集合、列、键、注释和声明的外键。注释里写明的取值含义随该列留下。',
    ],
    compile: [
      '数据库证明目录里的结构。口径以注释和声明为准。采样统计留在原料上。',
    ],
  },
  code: {
    collect: [
      '源码：枚举、接口、映射和状态以符号与原文为准。正文没有写出的迁移不要收成流程。',
    ],
    compile: [
      '源码说明程序实际怎么做。和文档冲突时两边都留。',
    ],
  },
  doc: {
    collect: [
      '文档：术语、规则、场景和口径以段落为准。文档里的应当、建议是意图，没有写到的表或接口不要补上。',
    ],
    compile: [
      '文档在含义和口径上权重大，单独出现不能证明表或接口已经实现。',
    ],
  },
  sql: {
    collect: [
      '问数：只记录这次问法用到的表、字段和条件。',
    ],
    compile: [
      '问数是用法例子，不单独定义口径。',
    ],
  },
  conversation: {
    collect: [
      '对话：只收原文说出的结论。猜测标成推断，证据不够就弃权。',
    ],
    compile: [
      '对话只说明有人这样说过。和表、源码或文档冲突时保留那些原文。',
    ],
  },
})

const ENGINE_NOTES = Object.freeze({
  postgresql: 'PostgreSQL：表、列、类型、主键、索引和声明的外键来自目录。',
  mysql: 'MySQL：表、列、类型、主键、索引和声明的外键来自目录。',
  mongodb: 'MongoDB：集合和字段从采样文档推断，没有声明的外键。采样里没出现的字段，不能当成集合里没有这个字段。同一字段在别的文档里类型可以更宽。',
})

/**
 * @param {unknown} sourceTypes
 * @returns {string[]}
 */
export function normalizeSourceTypes(sourceTypes) {
  const wanted = new Set(Array.isArray(sourceTypes) ? sourceTypes : [])
  return SOURCE_TYPES.filter((kind) => wanted.has(kind))
}

/**
 * @param {unknown} engines
 * @returns {string[]}
 */
export function normalizeEngines(engines) {
  const wanted = new Set(Array.isArray(engines) ? engines : [])
  return DATASOURCE_TYPES.filter((kind) => wanted.has(kind))
}

/**
 * @param {'collect'|'compile'} kind
 * @param {string[]} sourceTypes
 * @param {string[]} [engines]
 * @returns {string[]}
 */
export function sourceFocusLines(kind, sourceTypes, engines = []) {
  const field = kind === 'compile' ? 'compile' : 'collect'
  const lines = []
  const types = normalizeSourceTypes(sourceTypes)
  if (types.length === 0) {
    lines.push('本批原料没有标明来源种类。先读每条原料的 sourceType，再按该种类的约束处理。')
    return lines
  }
  lines.push('本批来源侧重：')
  for (const sourceType of types) {
    lines.push(...PROFILES[sourceType][field])
    if (sourceType === 'db') {
      const known = normalizeEngines(engines)
      if (known.length === 0) {
        lines.push('关系库以目录里的表、列和声明的外键为准。文档库以采样到的字段为准，没采到不等于没有。')
      } else {
        for (const engine of known) lines.push(ENGINE_NOTES[engine])
      }
    }
  }
  return lines
}
