/**
 * 工具包是工具名、加载条件和约束的唯一目录。
 * 提示词和预设上限都读这里。单次加工只激活来源对应的包。
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sourceFocusLines } from './source-profiles.js'

const PROCESS_COLLECT = ['collect_report', 'collect_finish', 'collect_inspect', 'collect_pass_check', 'collect_pass_table']
const PROCESS_COMPILE = ['wiki_pipeline_report', 'wiki_pipeline_finish']

const COLLECT_COMMON = [
  'collect_materials', 'collect_evidence', 'collect_read', 'collect_correct', 'collect_extract_commit',
]

const DB_TOOLS = [
  'collect_scan_catalog', 'collect_read_structure', 'collect_count_rows', 'collect_sample_table', 'collect_profile_column', 'collect_measure_link', 'collect_read_domain',
]

const CODE_TOOLS = ['collect_list_files', 'collect_read_file', 'collect_commit_code']
const DOC_TOOLS = ['collect_list_files', 'collect_read_file', 'collect_commit_doc']

const WIKI_READ = [
  'wiki_extracts', 'wiki_get_material', 'wiki_search', 'wiki_resolve', 'wiki_read_page', 'wiki_outline', 'wiki_coverage', 'wiki_inspect',
]

const WIKI_WRITE = [
  'wiki_corroborate_apply', 'wiki_pass_identity', 'wiki_record_gap',
  'wiki_collect_more',
  'wiki_apply_decision', 'wiki_keep_page', 'wiki_pass_check',
]

const SKILL_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')

/** @type {Record<string, {tools: string[], lines: string[]}>} */
export const PACKS = {
  process: {
    tools: [...PROCESS_COLLECT, ...PROCESS_COMPILE],
    lines: [
      '进度用 report，收工用 finish。宿主不采用你传入的 status。',
      '开工时冻结的范围或清单就是这次要交代的对象。没打开不能把范围变小。',
      '写过或改过之后先 inspect，按返回的问题补观察或改写，再 pass_check。finish 会重跑同一套检查。',
    ],
  },
  'collect-common': {
    tools: COLLECT_COMMON,
    lines: [
      '原料入库之后才能读、纠正和提交抽取。',
      'quote 必须是正文里的连续原文，并且不能只是表名、文件名或标题。',
      '有数据的表或集合要先计数，行数大于 0 时还要采样，才能标成 complete。空表可以只凭结构收工。',
      '证据不够就在 completeness 里弃权。停在 no_model 不能收工。',
      '一次最多 12 个节点，并且最多 12 条关系。收工替换只保留这次运行提交过的节点。测量之后要把仍成立的节点再交一遍。',
    ],
  },
  mysql: {
    tools: DB_TOOLS,
    lines: [
      '先扫目录。范围内还读得开的表要读结构、计数；行数大于 0 时再采样。编译可能用到的窗口要在采集里备齐。',
      '读失败或目录里已经没有这张表时，用 collect_pass_table 写下原因。表还在且读得开时不能跳过。',
      '一次只读一张表的结构、行数或采样，一次只统计一列你点名的列，一次只测一对你点名的列，一次只读一列你点名的全表值域。',
      '只读结构时行数尚未计数。有数据的表要采样。省略 limit 时采 200 行。采样窗口只代表这段采样，用来提出假设和核对样式。全表结论看 collect_profile_column 的非空、基数、空值率和区分度。要把取值写成完整业务值域时，先 collect_read_domain。不能列举的列只留下全表非空计数。测出的关联保持待核对。注释不能代替采样。',
      '声明外键、注释点名、样本取值能对上另一张表的键时，先测量再下结论。也可以先看两列的基数和区分度，再测量包含率和 Jaccard，然后用样本核对业务含义。拿不准就测量，或分开写。注释写成字典或抽取写成业务值域时，先读全表值域。',
      '围栏以外的表不能读。',
    ],
  },
  postgresql: {
    tools: DB_TOOLS,
    lines: [
      '目录来自 pg_catalog。先扫当前库。范围内还读得开的表要读结构、计数；行数大于 0 时再采样。编译可能用到的窗口要在采集里备齐。',
      '读失败或目录里已经没有这张表时，用 collect_pass_table 写下原因。表还在且读得开时不能跳过。',
      '一次只读一张表的结构、行数或采样，一次只统计一列你点名的列，一次只测一对你点名的列，一次只读一列你点名的全表值域。',
      '只读结构时行数尚未计数。有数据的表要采样。省略 limit 时采 200 行。采样窗口只代表这段采样，用来提出假设和核对样式。全表结论看 collect_profile_column 的非空、基数、空值率和区分度。要把取值写成完整业务值域时，先 collect_read_domain。不能列举的列只留下全表非空计数。测出的关联保持待核对。注释不能代替采样。',
      '声明外键、注释点名、样本取值能对上另一张表的键时，先测量再下结论。也可以先看两列的基数和区分度，再测量包含率和 Jaccard，然后用样本核对业务含义。拿不准就测量，或分开写。注释写成字典或抽取写成业务值域时，先读全表值域。',
      '其他库只在你点名之后才展开。围栏以外的表不能读。',
    ],
  },
  mongodb: {
    tools: DB_TOOLS,
    lines: [
      '先扫集合。范围内每个集合要读结构、计数；行数大于 0 时再采样。没有 SQL，也没有声明的外键。',
      '读失败或目录里已经没有这个集合时，用 collect_pass_table 写下原因。',
      '字段只以采样里出现过的为准。采样里没有，不能写成“不存在”。',
      '一次只读一个集合的结构、计数或采样，一次只统计一个你点名的字段，一次只测一对你点名的字段，一次只读一列你点名的全集合值域。',
      '只读结构时行数尚未计数。有数据的集合要采样。省略 limit 时采 200 行。采样窗口只代表这段采样，用来提出假设和核对样式。全集合结论看 collect_profile_column 的非空、基数、空值率和区分度。要把取值写成完整业务值域时，先 collect_read_domain。不能列举的列只留下全表非空计数。测出的关联保持待核对。注释不能代替采样。',
      '注释点名、样本取值能对上另一个集合的键时，先测量再下结论。也可以先看两个字段的基数和区分度，再测量包含率和 Jaccard，然后用样本核对业务含义。注释写成字典或抽取写成业务值域时，先读全集合值域。跨数据源的测量只发生在补充采集里。',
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
      'wiki_search 找页，wiki_resolve 找对象。wiki_inspect 只报告问题，不改页面，也不点名该测哪一对。',
    ],
  },
  'wiki-write': {
    tools: WIKI_WRITE,
    lines: [
      '同一个业务对象才合并。列名相近、同一模块或只是相关，各自保留。拿不准就分开。',
      'complete 的原料要先用 wiki_corroborate_apply 或 wiki_pass_identity 点名，再写成页。只写页不算同指判决。',
      'wiki_pass_identity 只在表本身以外的业务候选都已有对象时才能用。这不是缺口。证据不够才 wiki_record_gap。',
      '一次 wiki_apply_decision 只写一页。发布的页面要有对象。正文提到另一个已发布对象时用 [[slug]]。不改的页面用 wiki_keep_page 写明原因。原料代际变了就不能沿用。',
      '跨原料或跨数据源的关系，先用 wiki_collect_more 补采测量，再判断。测量保持待核对。页面结论必须能在原料正文或测量句里找到。测量未命中的列对不能写成已经成立的页面链接。你写下的跨对象链接要有测量或已接受的关联。链不链由你决定。看见另一数据源的表、对象或标识却不测时，inspect 会给出审查项；补采，或 wiki_record_gap 点名这些原料。',
      '先写业务对象页，页面绑定业务对象。字段口径写在对象页上。业务对象用 ground 落到表或列。表页写这张表承载的对象和关系。原料里已经列出的业务值域，证据够时写成概念页。注释里的取值和采样取值不一致时，页面只写采样或全表里出现过的值。要把采样窗口写成完整取值时，先 wiki_collect_more。采样口径的测量不能写成全表结论。',
      '开工清单里的原料都要交代。缺口不能代替 complete 原料的同指和写页。弃权原料只确认，不写事实页。点名的旧页要改写或撤下。以前合错了用 split_identity 拆开。',
      '判决要带 action、confidence、object.title 和 evidenceAnchors。锚点带 materialId、locator 和 quote。',
      '写过、沿用过、撤过、补采或同指之后要检查。先 wiki_inspect。宿主核对断链、页面对象、落地、业务对象的页面、范围内页面是否交代、已写出链接的测量依据、页面写出的值、值域和测量口径，以及业务候选是否着落。没有未关闭问题就 wiki_pass_check。缺口记下证据不足，只能关闭审查项，不能代替这次检查，也不能关闭候选着落和过期抽取。不要为了收工编一个缺口。补采之后必须重新检查。',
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
 * @param {{title?: string, engine?: string, fence?: string[]|null, materials?: object[], pages?: object[], sourceTypes?: string[], engines?: string[]}} [context]
 */
export function agentPrompt(kind, packs, context = {}) {
  const skill = skillBody(kind)
  const lines = [
    kind === 'collect'
      ? '这次采集由你决定看什么、测哪一对。范围内的表都要有着落。有数据的表要计数并采样。省略 limit 时采 200 行。宿主没有先扫库。'
      : '这次编译要交代开工清单里的原料和页面。宿主已经做了技术投影，没有把同指、写页、检查拆成多次会话。同指、写页和检查由你安排。证据不够就 wiki_collect_more。',
    `已加载工具包：${packs.ids.join('、')}。`,
    `可用工具：${packs.tools.join('、')}。`,
    ...packs.lines,
  ]
  if (context.engine) lines.push(`库引擎：${context.engine}。`)
  const sourceTypes = context.sourceTypes ?? (kind === 'collect' ? ['db'] : [])
  const engines = context.engines ?? (context.engine ? [context.engine] : [])
  lines.push(...sourceFocusLines(kind, sourceTypes, engines))
  if (Array.isArray(context.fence) && context.fence.length) {
    if (context.fence.length > 40) {
      lines.push(`这次范围里有 ${context.fence.length} 张表。先 collect_scan_catalog 取全表。目录扫描本身不算入库。`)
    } else {
      lines.push(`这次范围里的表：${context.fence.join('、')}。`)
    }
  } else if (kind === 'collect') {
    lines.push('这次没有勾选表范围。目录可以列出连接上的表；读结构、计数、采样和测关联都必须点名。')
  }
  const materials = context.materials ?? []
  if (kind === 'compile' && materials.length) {
    if (materials.length > 40) {
      lines.push(`待编译原料 ${materials.length} 条。用 wiki_extracts 取全表。`)
    } else {
      lines.push(`待编译原料 ${materials.length} 条：${materials.map((item) => item.id).join('、')}。`)
    }
  }
  const pages = context.pages ?? []
  if (kind === 'compile' && pages.length) {
    if (pages.length > 40) {
      lines.push(`这些原料已经引用 ${pages.length} 页。用 wiki_outline 取全表。这些页要写成、沿用或撤下。`)
    } else {
      lines.push(`这些原料已经被页面引用：${pages.map((page) => page.slug).join('、')}。这些页要写成、沿用或撤下。`)
    }
  }
  lines.push(kind === 'collect'
    ? '做完先 collect_inspect，没有问题就 collect_pass_check，再调用 collect_finish。没有这次调用时，按范围、原料结论和同一套检查结算。'
    : '做完先 wiki_inspect，没有问题就 wiki_pass_check，再调用 wiki_pipeline_finish。没有这次调用时，按开工清单、页面和同一套检查结算。')
  return [skill, lines.join('\n')].filter(Boolean).join('\n\n')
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

/**
 * @param {'collect'|'compile'} kind
 * @returns {string}
 */
export function skillBody(kind) {
  const name = kind === 'compile' ? 'wiki-compile' : 'wiki-collect'
  try {
    return readFileSync(join(SKILL_ROOT, name, 'SKILL.md'), 'utf8').trim()
  } catch {
    return ''
  }
}

function linesFor(ids, sourceTypes = []) {
  const lines = []
  for (const id of ids) lines.push(...(PACKS[id]?.lines ?? []))
  if ((sourceTypes ?? []).includes('db')) lines.push('编译不加载扫库、采样、测量和读值域。结构以已经采集的原料为准。证据不够就 wiki_collect_more。')
  if ((sourceTypes ?? []).includes('doc')) lines.push('文档里的应当、建议不是表或接口存在的证据。')
  if ((sourceTypes ?? []).includes('code')) lines.push('源码里没有写出的迁移不要补。')
  return lines
}

function unique(names) {
  return [...new Set(names)]
}
