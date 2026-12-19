/**
 * 采集/编译的提示词和工具集：基础流程，再拼上本批来源的侧重，再加载这些来源的工具。
 * 预设上的 allow 是全部来源的并集，单次 lead 再收成这一批真正用到的子集。
 */
import { DATASOURCE_TYPES, SOURCE_TYPES } from '@local/contracts'
import { packToolNames } from './tool-packs.js'

export const COLLECT_BASE_TOOLS = Object.freeze([
  'collect_report', 'collect_finish',
  'collect_materials', 'collect_evidence', 'collect_read', 'collect_correct',
  'collect_extract_commit',
])

/** 同指：只看本批抽取和少量已有页，提交小批量判决。不写页面。 */
export const COMPILE_IDENTITY_TOOLS = Object.freeze([
  'wiki_pipeline_report', 'wiki_pipeline_finish',
  'wiki_extracts', 'wiki_get_material', 'wiki_search', 'wiki_resolve', 'wiki_read_page',
  'wiki_corroborate_apply', 'wiki_pass_identity', 'wiki_record_gap',
])

/** 写页：一次一页。不重新做同指判决。 */
export const COMPILE_WRITE_TOOLS = Object.freeze([
  'wiki_pipeline_report', 'wiki_pipeline_finish',
  'wiki_get_material', 'wiki_search', 'wiki_resolve', 'wiki_read_page',
  'wiki_apply_decision', 'wiki_keep_page', 'wiki_record_gap',
])

/** 检查：只读缺口和邻接，记下断链。不写页面。邻接工具由来源追加。 */
export const COMPILE_CHECK_TOOLS = Object.freeze([
  'wiki_pipeline_report', 'wiki_pipeline_finish',
  'wiki_coverage', 'wiki_search', 'wiki_read_page', 'wiki_record_gap', 'wiki_pass_check',
])

/** 预设上限：三段都会用到的并集。采集组织和全库大纲不在编译 lead 里。 */
export const COMPILE_BASE_TOOLS = Object.freeze([
  ...new Set([
    ...COMPILE_IDENTITY_TOOLS,
    ...COMPILE_WRITE_TOOLS,
    ...COMPILE_CHECK_TOOLS,
  ]),
])

const GRAPH = Object.freeze(['wiki_graph_expand'])

/**
 * 每种来源的采集侧重、编译侧重，以及基础流程之外要追加的工具。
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
    check: [
      '沿已写页面的链接看邻接时用 wiki_graph_expand。断链和缺页记成缺口，不要改页面。',
    ],
    collectTools: [],
    compileTools: GRAPH,
  },
  code: {
    collect: [
      '源码：枚举、接口、映射和状态以符号与原文为准。正文没有写出的迁移不要收成流程。',
    ],
    compile: [
      '源码说明程序实际怎么做。和文档冲突时两边都留。',
    ],
    check: [
      '沿映射和调用写成的页面链接看邻接时用 wiki_graph_expand。断链记成缺口，不要改页面。',
    ],
    collectTools: [],
    compileTools: GRAPH,
  },
  doc: {
    collect: [
      '文档：术语、规则、场景和口径以段落为准。文档里的应当、建议是意图，没有写到的表或接口不要补上。',
    ],
    compile: [
      '文档在含义和口径上权重大，单独出现不能证明表或接口已经实现。',
    ],
    collectTools: [],
    compileTools: [],
  },
  sql: {
    collect: [
      '问数：只记录这次问法用到的表、字段和条件。',
    ],
    compile: [
      '问数是用法例子，不单独定义口径。',
    ],
    collectTools: [],
    compileTools: [],
  },
  conversation: {
    collect: [
      '对话：只收原文说出的结论。猜测标成推断，证据不够就弃权。',
    ],
    compile: [
      '对话只说明有人这样说过。和表、源码或文档冲突时保留那些原文。',
    ],
    collectTools: [],
    compileTools: [],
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
 * 基础工具加上本批来源追加的工具。顺序稳定，重复的只留一次。
 * @param {'collect'|'compile'} kind
 * @param {string[]} sourceTypes
 * @returns {string[]}
 */
export function leadToolsFor(kind, sourceTypes, phase) {
  const compilePhase = kind === 'compile' ? {
    identity: COMPILE_IDENTITY_TOOLS,
    write: COMPILE_WRITE_TOOLS,
    check: COMPILE_CHECK_TOOLS,
  }[phase] : null
  const base = kind !== 'compile' ? COLLECT_BASE_TOOLS : (compilePhase ?? COMPILE_BASE_TOOLS)
  const field = kind === 'compile' ? 'compileTools' : 'collectTools'
  const tools = [...base]
  // 邻接工具只在检查轮和预设上限里出现。同指和写页不展开全库。
  if (kind !== 'compile' || phase === 'check' || !compilePhase) {
    for (const sourceType of normalizeSourceTypes(sourceTypes)) {
      for (const name of PROFILES[sourceType][field]) {
        if (!tools.includes(name)) tools.push(name)
      }
    }
  }
  return tools
}

/**
 * 预设允许的上限：全部来源的并集。单次任务再收窄。
 * @param {'collect'|'compile'} kind
 * @returns {string[]}
 */
export function leadToolCeiling(kind) {
  return [...new Set([...leadToolsFor(kind, SOURCE_TYPES), ...packToolNames(kind)])]
}

/**
 * @param {'collect'|'compile'} kind
 * @param {string[]} sourceTypes
 * @param {string[]} [engines]
 * @returns {string[]}
 */
export function sourceFocusLines(kind, sourceTypes, engines = [], phase) {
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
    if (kind === 'compile' && phase === 'check') lines.push(...(PROFILES[sourceType].check ?? []))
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

/**
 * @param {'collect'|'compile'} kind
 * @param {string[]} sourceTypes
 * @returns {string}
 */
export function loadedToolsLine(kind, sourceTypes, phase) {
  return `本批加载的工具：${leadToolsFor(kind, sourceTypes, phase).join('、')}。只使用这些工具。`
}
