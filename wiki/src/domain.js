/**
 * wiki 的 storage domain：原料与页面、提议、版本、日志。同一来源只保留一条原料。
 * 从数据源加工出的原料由本插件保存。细节校验由 @local/contracts 完成。
 */
import { z } from 'zod'

const domainTable = (schema) => ({ valueSchema: schema })

export const WIKI_DOMAIN_VERSION = 1

export const pageRecord = z.object({
  schemaVersion: z.literal(1),
  slug: z.string().min(1),
  pageType: z.enum(['entity', 'concept', 'relation', 'summary', 'index', 'synthesis', 'comparison']),
  title: z.string(),
  status: z.enum(['draft_only', 'published', 'published_with_draft', 'archived']),
  version: z.number().int().nonnegative(),
  published: z.record(z.string(), z.unknown()).nullable(),
  draft: z.record(z.string(), z.unknown()).nullable(),
  links: z.array(z.string()),
  backlinks: z.array(z.string()),
  knowledgeBaseId: z.string().min(1).optional(),
  /** 本页对应的 canonical 对象 id。写入时解析，不靠 slug 拼接。 */
  subjectId: z.string().min(1).optional(),
  /** 本页已发布正文由哪一次编译、哪一步、哪些原料的哪一代抽取写成。沿用的页面保持上一次的记录。 */
  builtFrom: z.object({
    runId: z.string().min(1),
    stepId: z.string().min(1).optional(),
    materials: z.array(z.object({
      id: z.string().min(1),
      fp: z.string().min(1),
      hash: z.string().min(1),
    })),
  }).optional(),
  /** 草稿自己的代际。已发布正文仍用 builtFrom。 */
  draftBuiltFrom: z.object({
    runId: z.string().min(1),
    stepId: z.string().min(1).optional(),
    materials: z.array(z.object({
      id: z.string().min(1),
      fp: z.string().min(1),
      hash: z.string().min(1),
    })),
  }).optional(),
}).passthrough()

export const proposalRecord = z.object({
  id: z.string().min(1),
  // pack_gap 仅兼容历史行；新代码不再写入
  kind: z.enum(['delete', 'review', 'label', 'grounding', 'assoc', 'term_bind', 'policy', 'conflict', 'pack_gap']),
  status: z.enum(['open', 'accepted', 'rejected']),
  decisionId: z.string().min(1).optional(),
  createdAt: z.string().min(1).optional(),
  slug: z.string().min(1).optional(),
  knowledgeBaseId: z.string().min(1).optional(),
}).passthrough()

export const revisionRecord = z.object({
  slug: z.string().min(1),
  version: z.number().int().positive(),
  source: z.enum(['pipeline', 'agent', 'user', 'revert']),
  snapshot: z.record(z.string(), z.unknown()),
  createdAt: z.string().min(1),
}).passthrough()

export const materialRecord = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(/^raw_[0-9A-Za-z]{6,}$/),
  sourceType: z.enum(['db', 'code', 'sql', 'doc', 'conversation']),
  sourceRef: z.string().min(1).max(300),
  datasourceId: z.number().int().positive().nullable(),
  content: z.string(),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  evidence: z.record(z.string(), z.unknown()),
  status: z.enum(['captured', 'decided', 'failed']),
  decisionId: z.string().min(1).nullable(),
  failureReason: z.string().optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1).optional(),
  knowledgeBaseId: z.string().min(1).optional(),
  emphasis: z.string().min(1).optional(),
  assertions: z.array(z.record(z.string(), z.unknown())).optional(),
  structureHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  profileHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** 派生件的代际记录：抽取、投影、页面各自一组指纹。 */
  artifacts: z.object({
    extract: z.object({
      fp: z.string().min(1),
      hash: z.string().min(1),
      verdict: z.enum(['complete', 'incomplete', 'abstain']),
      sealedAt: z.string().min(1).nullable().optional(),
      legacy: z.boolean().optional(),
    }).passthrough().optional(),
    projection: z.object({
      pageFp: z.string().min(1),
      extractHash: z.string().min(1),
      objects: z.number().int().nonnegative().optional(),
      hits: z.number().int().nonnegative().optional(),
      hitIds: z.array(z.string().min(1)).optional(),
      at: z.string().min(1).optional(),
    }).passthrough().optional(),
    pages: z.object({
      pageFp: z.string().min(1),
      policy: z.enum(['required', 'none']),
      slugs: z.array(z.string().min(1)).optional(),
      at: z.string().min(1).optional(),
    }).passthrough().optional(),
    /** 这一代抽取已被哪一次编译关闭。只由那次编译的提交写入。 */
    closed: z.object({
      runId: z.string().min(1),
      fp: z.string().min(1),
      hash: z.string().nullable(),
      outcome: z.literal('closed'),
      at: z.string().min(1),
    }).optional(),
  }).passthrough().optional(),
}).passthrough()

export const baseRecord = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(/^kb_[0-9a-z]+$/),
  name: z.string().min(1).max(80),
  description: z.string().max(300),
  datasourceIds: z.array(z.number().int().positive()),
  scopes: z.record(z.string(), z.object({ tables: z.array(z.string().min(1)) })).optional(),
  isDefault: z.boolean().optional(),
  focused: z.boolean().optional(),
  /** 这个知识库专属的父会话。采集/编译的 lead 都挂在它下面，不挂在用户正在看的对话上。 */
  parentSessionId: z.string().min(1).optional(),
  collects: z.record(z.string(), z.object({
    state: z.enum(['done', 'partial', 'failed', 'cancelled']),
    error: z.string().nullable(),
    finishedAt: z.string().nullable(),
  })).optional(),
  /** 跨原料的预编译组织。采集 lead 写入，编译 lead 读取。 */
  organization: z.object({
    claims: z.array(z.object({
      id: z.string().min(1),
      kind: z.enum(['module', 'term', 'process']),
      title: z.string().min(1).max(200),
      materialIds: z.array(z.string().min(1)).min(1),
      anchors: z.array(z.object({
        materialId: z.string().min(1),
        locator: z.string().min(1).max(300),
        quote: z.string().min(1).max(400),
        sourceType: z.string().optional(),
      }).passthrough()).min(1),
    }).passthrough()),
  }).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
}).passthrough()

export const canonicalRecord = z.object({
  id: z.string().min(1),
  kind: z.string().min(1),
  knowledgeBaseId: z.string().min(1),
}).passthrough()

export const retrievalRecord = z.object({
  id: z.string().min(1),
  facet: z.string().min(1),
  objectKind: z.string().min(1),
  objectId: z.string().min(1),
  knowledgeBaseId: z.string().min(1),
}).passthrough()

export const coverageRecord = z.object({
  knowledgeBaseId: z.string().min(1),
  generation: z.number().int().nonnegative(),
}).passthrough()

/**
 * 一次完整加工。记录本身独立于原料和页面。
 * 原料、页面通过 changes[].ref 关联到它，打开文件时按时间倒序看这些提交。
 */
export const runRecord = z.object({
  id: z.string().min(1),
  knowledgeBaseId: z.string().min(1),
  kind: z.enum(['collect', 'compile']),
  title: z.string().min(1),
  status: z.enum(['running', 'done', 'partial', 'failed', 'cancelled']),
  startedAt: z.string().min(1),
  finishedAt: z.string().min(1),
  error: z.string().min(1).optional(),
  datasourceId: z.number().int().positive().optional(),
  /** 这次加工自己的阶段时钟。流水线展示从这里生成。 */
  phases: z.array(z.object({
    name: z.string().min(1),
    startedAt: z.string().min(1),
    finishedAt: z.string().min(1),
    status: z.string().min(1),
  }).passthrough()).optional(),
  /** 这次负责的原料，以及编译开始时引用它们的已有页面。 */
  scope: z.object({
    materials: z.array(z.object({
      id: z.string().min(1),
      title: z.string().optional(),
      fp: z.string().optional(),
      hash: z.string().nullable().optional(),
    }).passthrough()),
    pages: z.array(z.object({
      slug: z.string().min(1),
      title: z.string().optional(),
      sources: z.array(z.string()).optional(),
    }).passthrough()),
    fence: z.array(z.string()).optional(),
  }).optional(),
  /** 这次加载的工具包。 */
  packs: z.array(z.string().min(1)).optional(),
  /**
   * 这次加工里的每一次工具调用。打开产物时按 basis.stepIds 往回走，不靠时间对账。
   * 不复制采样表或页面正文。
   */
  steps: z.array(z.object({
    id: z.string().min(1),
    seq: z.number().int().positive(),
    at: z.string().min(1),
    pack: z.string().min(1),
    tool: z.string().min(1),
    status: z.enum(['ok', 'refused', 'error']),
    target: z.object({
      kind: z.string().min(1),
      ref: z.string().min(1),
    }).passthrough().optional(),
    basis: z.object({
      stepIds: z.array(z.string()).optional(),
      locators: z.array(z.string()).optional(),
      quotes: z.array(z.string()).optional(),
    }).passthrough().optional(),
    wrote: z.object({
      kind: z.string().min(1),
      ref: z.string().min(1),
    }).passthrough().optional(),
    error: z.string().min(1).optional(),
  }).passthrough()).optional(),
  spans: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: z.string().min(1),
    status: z.string().min(1),
  }).passthrough()),
  changes: z.array(z.object({
    ref: z.string().min(1),
    kind: z.enum(['material', 'page']),
    action: z.string().min(1),
    title: z.string().optional(),
    note: z.string().optional(),
  }).passthrough()),
}).passthrough()

/**
 * 按「知识库 + tab」记录的完成提示，供侧栏与 tab 角标使用。
 *
 * 为什么单独一张表而不是塞进 bases.collects：
 * collects 是「数据源 × 一轮采集」，而原料/Wiki 的数字角标是「知识库 × 一次任务」，
 * 维度不同。混在一处会让两边都变形。这张表存"哪一次任务产生了多少待看内容"，
 * 用户点开对应 tab 后写 seenAt，刷新后依然保持已读。
 */
export const markRecord = z.object({
  /** `${knowledgeBaseId}:${slot}`，slot 是 sources|materials|wiki */
  key: z.string().min(1),
  knowledgeBaseId: z.string().min(1),
  slot: z.enum(['sources', 'materials', 'wiki']),
  /** 待看数量；状态点类角标为 0。 */
  count: z.number().int().nonnegative(),
  tone: z.enum(['ok', 'warn', 'error']),
  /**
   * 产生这条提示的任务 id，用于新一轮任务覆盖旧提示。
   *
   * 下面三个字段一律 optional：marks 是**纯派生**数据，丢一条重新采集就有，
   * 但 storage-domain 默认对任何一条 schema 失败的行拒绝整个 domain 的 open ——
   * 一行旧结构就会导致 wiki 整个插件加载失败（连页面、原料一起读不出来）。
   * 代价与收益完全不成比例，所以宁可读侧归一化也不要卡住启动。
   */
  taskId: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
  /** 用户已看过；等于 createdAt 即已读。 */
  seenAt: z.string().nullable().optional(),
}).passthrough()

export const wikiDomainSpec = {
  name: 'wiki',
  version: WIKI_DOMAIN_VERSION,
  // 这里**故意**不用 invalidRecords: 'backup-and-skip'：
  // materials/pages/revisions 是权威内容，坏记录应当让 open 失败并暴露问题，
  // 而不是被静默跳过、让用户以为内容丢了。
  // 只有纯派生的 marks 表放宽了字段（见 markRecord 的 optional），
  // 那是为了让旧结构不至于卡住整个库的启动。
  tables: {
    materials: domainTable(materialRecord),
    pages: domainTable(pageRecord),
    proposals: domainTable(proposalRecord),
    revisions: domainTable(revisionRecord),
    log: domainTable(z.string()),
    bases: domainTable(baseRecord),
    marks: domainTable(markRecord),
    canonical: domainTable(canonicalRecord),
    retrieval: domainTable(retrievalRecord),
    coverage: domainTable(coverageRecord),
    runs: domainTable(runRecord),
  },
}
