/**
 * 工具包是工具名、加载条件和约束的唯一目录。
 * 提示词和预设上限都读这里。单次加工只激活来源对应的包。
 */

const PROCESS_COLLECT = ['collect_report', 'collect_finish']
const PROCESS_COMPILE = ['wiki_pipeline_report', 'wiki_pipeline_finish']

const COLLECT_COMMON = [
  'collect_materials', 'collect_evidence', 'collect_read', 'collect_correct', 'collect_extract_commit',
]

const DB_TOOLS = [
  'collect_scan_catalog', 'collect_read_structure', 'collect_count_rows', 'collect_sample_table', 'collect_measure_link',
]

const CODE_TOOLS = ['collect_list_files', 'collect_read_file', 'collect_commit_code']
const DOC_TOOLS = ['collect_list_files', 'collect_read_file', 'collect_commit_doc']

const WIKI_READ = [
  'wiki_extracts', 'wiki_get_material', 'wiki_search', 'wiki_resolve', 'wiki_read_page',
]

const WIKI_WRITE = [
  'wiki_corroborate_apply', 'wiki_pass_identity', 'wiki_record_gap',
  'wiki_apply_decision', 'wiki_keep_page', 'wiki_pass_check',
]

/** @type {Record<string, {tools: string[], lines: string[]}>} */
export const PACKS = {
  process: {
    tools: [...PROCESS_COLLECT, ...PROCESS_COMPILE],
    lines: [
      '进度用 report，收工用 finish。宿主不采用你传入的 status。',
      '只处理你打开过的对象。没打开的保持原样，也不算失败。',
    ],
  },
  'collect-common': {
    tools: COLLECT_COMMON,
    lines: [
      '原料入库之后才能读、纠正和提交抽取。',
      'quote 必须是正文里的连续原文。',
      '证据不够就在 completeness 里弃权。停在 no_model 不能收工。',
    ],
  },
  mysql: {
    tools: DB_TOOLS,
    lines: [
      '先扫目录，再决定读哪些表。不要把目录里的表都采样。',
      '一次只读一张表的结构、行数或采样，一次只测一对你点名的列。',
      '只读结构时行数尚未计数。采样默认最多 200 行，到了上限只代表这段采样。测出的关联保持待核对。',
      '围栏以外的表不能读。',
    ],
  },
  postgresql: {
    tools: DB_TOOLS,
    lines: [
      '目录来自 pg_catalog。先扫当前库，再决定读哪些表。',
      '一次只读一张表的结构、行数或采样，一次只测一对你点名的列。',
      '只读结构时行数尚未计数。采样默认最多 200 行，到了上限只代表这段采样。测出的关联保持待核对。',
      '其他库只在你点名之后才展开。围栏以外的表不能读。',
    ],
  },
  mongodb: {
    tools: DB_TOOLS,
    lines: [
      '先扫集合。没有 SQL，也没有声明的外键。',
      '字段只以采样里出现过的为准。采样里没有，不能写成“不存在”。',
      '一次只读一个集合的结构、计数或采样，一次只测一对你点名的字段。',
      '只读结构时行数尚未计数。采样默认最多 200 行，到了上限只代表这段采样。测出的关联保持待核对。',
    ],
  },
  code: {
    tools: CODE_TOOLS,
    lines: [
      '先看目录，再读文件。正文里没有的迁移、表和接口不要补写。',
      '提交的代码原料必须能在读过的文件里对上。',
    ],
  },
  doc: {
    tools: DOC_TOOLS,
    lines: [
      '先看文档列表，再读一节。',
      '应当、建议是意图，不是表或接口已经存在的证据。',
    ],
  },
  'wiki-read': {
    tools: WIKI_READ,
    lines: [
      '读页面和原料只为核对。采样表留在原料上，不写进会被召回的正文。',
    ],
  },
  'wiki-write': {
    tools: WIKI_WRITE,
    lines: [
      '同一个业务对象才合并。列名相近、同一模块或只是相关，各自保留。拿不准就分开。',
      '没有新的同指就 wiki_pass_identity，这不是缺口。证据不够才 wiki_record_gap。',
      '一次 wiki_apply_decision 只写一页。不改的页面用 wiki_keep_page 写明原因。',
      '写过或沿用过之后要检查。没有断链就 wiki_pass_check，不要为了收工编一个缺口。',
      '检查不把已经写成的页标成失败。',
    ],
  },
}

const ENGINE_PACK = {
  mysql: 'mysql',
  postgresql: 'postgresql',
  mongodb: 'mongodb',
}

/**
 * 预设上限：这个流程可能用到的全部工具。单次再收窄。
 * @param {'collect'|'compile'} kind
 * @returns {string[]}
 */
export function packToolNames(kind) {
  if (kind === 'compile') {
    return unique([
      ...PROCESS_COMPILE,
      ...WIKI_READ,
      ...WIKI_WRITE,
      'wiki_graph_expand',
      'wiki_coverage',
    ])
  }
  return unique([
    ...PROCESS_COLLECT,
    ...COLLECT_COMMON,
    ...DB_TOOLS,
    ...CODE_TOOLS,
    ...DOC_TOOLS,
    'collect_load_pack',
  ])
}

/**
 * 这次加工实际加载的包。
 * @param {{kind: 'collect'|'compile', engine?: string, sourceTypes?: string[]}} input
 */
export function resolvePacks(input) {
  if (input?.kind === 'compile') {
    const ids = ['process', 'wiki-read', 'wiki-write']
    const tools = unique([
      ...PROCESS_COMPILE,
      ...WIKI_READ,
      ...WIKI_WRITE,
      ...((input.sourceTypes ?? []).some((type) => type === 'db' || type === 'code') ? ['wiki_graph_expand'] : []),
    ])
    return { ids, tools, lines: linesFor(ids, input.sourceTypes) }
  }
  const engine = ENGINE_PACK[input?.engine] ?? null
  const ids = ['process', 'collect-common', ...(engine ? [engine] : [])]
  const tools = unique([
    ...PROCESS_COLLECT,
    ...COLLECT_COMMON,
    'collect_load_pack',
    ...(engine ? DB_TOOLS : []),
  ])
  return { ids, tools, lines: linesFor(ids) }
}

/**
 * @param {'collect'|'compile'} kind
 * @param {{ids: string[], tools: string[], lines: string[]}} packs
 * @param {{title?: string, engine?: string, fence?: string[]|null, materials?: object[], pages?: object[]}} [context]
 */
export function agentPrompt(kind, packs, context = {}) {
  const lines = [
    kind === 'collect'
      ? '这次采集由你决定看多深。宿主没有先扫库，也没有替你把表都采样。'
      : '这次编译由你决定看哪些原料、写哪些页。宿主没有把同指、写页、检查拆成多次会话。',
    `已加载工具包：${packs.ids.join('、')}。`,
    `可用工具：${packs.tools.join('、')}。`,
    ...packs.lines,
  ]
  if (context.engine) lines.push(`库引擎：${context.engine}。`)
  if (Array.isArray(context.fence) && context.fence.length) {
    const shown = context.fence.slice(0, 40)
    lines.push(`这次范围里的表：${shown.join('、')}${context.fence.length > shown.length ? '…' : ''}。`)
  } else if (kind === 'collect') {
    lines.push('这次没有勾选表范围。目录可以列出连接上的表；读结构、计数、采样和测关联都必须点名。')
  }
  const materials = context.materials ?? []
  if (kind === 'compile' && materials.length) {
    lines.push(`待编译原料 ${materials.length} 条：${materials.slice(0, 12).map((item) => item.id).join('、')}。`)
  }
  const pages = context.pages ?? []
  if (kind === 'compile' && pages.length) {
    lines.push(`这些原料已经被页面引用：${pages.slice(0, 12).map((page) => page.slug).join('、')}。你打开原料之后，引用它的页面要写成或沿用。`)
  }
  lines.push(kind === 'collect'
    ? '做完调用 collect_finish。没有这次调用时，按原料上的当前抽取结论结算：都已收工就关闭，还有没收工的记失败。'
    : '做完调用 wiki_pipeline_finish。没有这次调用时，按这次打开的页面和检查结算。')
  return lines.join('\n')
}

/**
 * 采集中途可以再加载的包。不能加载别的库引擎，也不能加载编译写页。
 * @param {string} engine
 * @param {string} name
 */
export function loadablePack(engine, name) {
  if (name === 'code') return { id: 'code', tools: CODE_TOOLS }
  if (name === 'doc') return { id: 'doc', tools: DOC_TOOLS }
  if (name === engine && ENGINE_PACK[engine]) return { id: ENGINE_PACK[engine], tools: DB_TOOLS }
  return null
}

function linesFor(ids, sourceTypes = []) {
  const lines = []
  for (const id of ids) lines.push(...(PACKS[id]?.lines ?? []))
  if ((sourceTypes ?? []).includes('db')) lines.push('编译不加载扫库和采样。结构以已经采集的原料为准。')
  if ((sourceTypes ?? []).includes('doc')) lines.push('文档里的应当、建议不是表或接口存在的证据。')
  if ((sourceTypes ?? []).includes('code')) lines.push('源码里没有写出的迁移不要补。')
  return lines
}

function unique(names) {
  return [...new Set(names)]
}
