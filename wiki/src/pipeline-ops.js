/**
 * 采集/编译 lead 共用的契约门禁写操作（工具与单测直调）。
 * 编排（何时调用、多轮）由 lead agent / subagent 负责，不在此自建 complete 环。
 */
import {
  extractHashOf, mergeExtractDelta, validateCompletenessVerdict,
  validateCompileJudgement, validateExtractBundle, validateExtractLink, validateExtractNode,
} from '@local/contracts'
import { buildEvidenceBrief } from './extract-rounds.js'
import { applyCompileJudgement, putCoverageGap } from './corroborate-rounds.js'
import { extractArtifactHash, extractArtifactsOf, extractFp, pageFp, pagePolicyOf, stage } from './invariants.js'
import { compilerFor } from './compilers.js'
import { applyDecisions } from './apply.js'
import { projectMaterial } from './project.js'
import { recordedPageSpans } from './trace.js'
import './db-compiler.js'
import './deposit-compiler.js'
import './code-compiler.js'
import './doc-compiler.js'

/**
 * @param {object} material
 * @param {{nodes?: object[], links?: object[], triage?: object, completeness?: object, roundIndex?: number}} delta
 */
export function commitExtractDelta(material, delta) {
  const existing = material.extractBundle
  // 只保护模型已完成的封印。脚手架封印是占位（L0 后即封印，lead 的第一步行就是提交），
  // 继续提交必须放行，否则面板采集永远无法深挖。
  if (existing?.sealed && !isScaffoldOnlySeal(existing)) {
    throw new Error('extractBundle is sealed; unseal it explicitly before committing more rounds')
  }
  const seen = (existing?.rounds ?? []).map((round) => round.index).filter((index) => typeof index === 'number')
  if (delta.roundIndex != null) {
    const index = Number(delta.roundIndex)
    if (!Number.isInteger(index) || index <= Math.max(-1, ...seen)) {
      throw new Error(`roundIndex must be an integer greater than ${Math.max(-1, ...seen)}`)
    }
  }

  const brief = buildEvidenceBrief(material)
  const extractHash = extractHashOf({
    structureHash: material.structureHash,
    profileHash: material.profileHash,
    brief,
  })
  let bundle = {
    schemaVersion: 1,
    nodes: [...(material.extractBundle?.nodes ?? [])],
    links: [...(material.extractBundle?.links ?? [])],
    triage: material.extractBundle?.triage ?? delta.triage,
    rounds: [...(material.extractBundle?.rounds ?? [])],
    sealed: false,
    extractHash,
    completeness: material.extractBundle?.completeness,
  }
  if (delta.triage) bundle.triage = delta.triage
  const before = { nodes: [...bundle.nodes], links: [...bundle.links] }

  // 整批校验：一条不合规就整批拒绝，回传具体错误，不静默丢弃。
  const nodes = []
  const rejected = []
  const rawNodes = Array.isArray(delta.nodes) ? delta.nodes : []
  for (let i = 0; i < rawNodes.length; i++) {
    const node = normalizeExtractNode(rawNodes[i])
    if (!node) {
      rejected.push({ kind: 'node', index: i, errors: ['node needs id and title'] })
      continue
    }
    const checked = validateExtractNode(node)
    if (!checked.ok) rejected.push({ kind: 'node', index: i, id: node.id, errors: checked.errors })
    else nodes.push({ ...node, origin: 'model' })
  }
  const links = []
  const rawLinks = Array.isArray(delta.links) ? delta.links : []
  for (let i = 0; i < rawLinks.length; i++) {
    const link = rawLinks[i]
    const checked = validateExtractLink(link)
    if (!checked.ok) rejected.push({ kind: 'link', index: i, id: link?.id, errors: checked.errors })
    else links.push({ ...link, origin: 'model' })
  }
  if (rejected.length > 0) {
    const total = rejected.reduce((sum, item) => sum + item.errors.length, 0)
    const error = new Error(`extract delta rejected: ${total} problem(s) across ${rejected.length} item(s)`)
    error.rejected = rejected
    throw error
  }

  bundle = mergeExtractDelta(bundle, { nodes, links })
  bundle.extractHash = extractHash
  const addedNodes = bundle.nodes.length - before.nodes.length
  const addedLinks = bundle.links.length - before.links.length
  if (delta.roundIndex != null) {
    bundle.rounds = [
      ...bundle.rounds,
      {
        index: Number(delta.roundIndex),
        addedNodes,
        addedLinks,
        verdict: delta.completeness ?? null,
      },
    ]
  }
  if (delta.completeness) {
    const checked = validateCompletenessVerdict(delta.completeness)
    if (!checked.ok) throw new Error(`completeness invalid: ${checked.errors.join('; ')}`)
    bundle.completeness = delta.completeness
  }
  const again = validateExtractBundle(bundle)
  if (!again.ok) throw new Error(`extractBundle invalid: ${again.errors.join('; ')}`)
  return { bundle, addedNodes, addedLinks }
}

/**
 * @param {object} material
 * @param {object} completeness
 */
export function sealExtractBundle(material, completeness) {
  const checked = validateCompletenessVerdict(completeness)
  if (!checked.ok) throw new Error(`completeness invalid: ${checked.errors.join('; ')}`)
  const brief = buildEvidenceBrief(material)
  const extractHash = extractHashOf({
    structureHash: material.structureHash,
    profileHash: material.profileHash,
    brief,
  })
  const bundle = {
    schemaVersion: 1,
    nodes: [...(material.extractBundle?.nodes ?? [])],
    links: [...(material.extractBundle?.links ?? [])],
    triage: material.extractBundle?.triage,
    rounds: [...(material.extractBundle?.rounds ?? [])],
    sealed: true,
    extractHash,
    completeness,
  }
  const again = validateExtractBundle(bundle)
  if (!again.ok) throw new Error(`extractBundle invalid: ${again.errors.join('; ')}`)
  return bundle
}

/**
 * @param {object} material
 */
export function sealNoModelExtract(material) {
  return sealExtractBundle(material, {
    complete: false,
    score: 0,
    gaps: [{ kind: 'other', detail: 'model unavailable; deep extract skipped', severity: 'warning' }],
    abstainReasons: ['no_model'],
  })
}

/**
 * 记下这一代投影与页面的指纹，供下次判断是否需要重算。
 * @param {object} svc
 * @param {object} material 投影前的原料（带当前 extractBundle）
 * @param {{pages: object[], policy: 'required'|'none'}} input
 */
async function recordArtifacts(svc, material, { pages, policy, hitIds }) {
  if (typeof svc.materials.mergeArtifacts !== 'function') return
  const fresh = svc.materials.get(material.id) ?? material
  const hash = extractArtifactHash(material.extractBundle)
  const pageHash = pageFp(material)
  const slugs = pages.map((result) => result.slug)
  // 抽取的指纹只由抽取写入方盖章（service 的 stampExtractArtifacts）或升级时的一次性 legacy 盖章产生。
  // 这里不做兜底：没有 extract 组的包尚未被证明对得上输入，替它补一个指纹就是把闸门关掉。
  await svc.materials.mergeArtifacts(material.id, (current) => ({
    ...current,
    projection: { pageFp: pageHash, extractHash: hash, hitIds, at: svc.env.now() },
    pages: { pageFp: pageHash, policy, slugs, at: svc.env.now() },
  }))
}

/**
 * 规则页 + 技术投影，不跑模型印证。
 * @param {{
 *   materials: {list: Function, get: Function, transition: Function},
 *   projectTables: object,
 *   page: Function,
 *   proposals: Function,
 *   env: object,
 *   recordPageTrace?: Function,
 * }} svc
 * @param {{knowledgeBaseId: string, materialId?: string, signal?: AbortSignal}} opts
 */
export async function projectTechnical(svc, opts) {
  const knowledgeBaseId = opts.knowledgeBaseId
  const pageOf = (slug, baseId) => (typeof svc.page === 'function' ? svc.page(slug, baseId) : null)
  const targets = svc.materials.list().filter((item) => {
    if (knowledgeBaseId && item.knowledgeBaseId !== knowledgeBaseId) return false
    // 点名一条原料时按调用方的意思投影，不受选择器限制（工具与测试的按条入口）。
    if (opts.materialId) return item.id === opts.materialId
    // 抽取过期的原料要重新深挖，不是重新投影：投影不改抽取指纹，硬投只会每轮重复。
    // `failed` 仍要重试，由下面的分支把它先退回 captured。
    const phase = stage(item, pageOf, knowledgeBaseId || item.knowledgeBaseId)
    return phase === 'needs-project' || phase === 'needs-pages' || phase === 'failed'
  })
  const outcomes = []
  let decided = 0
  let failed = 0
  for (const item of targets) {
    if (opts.signal?.aborted) {
      const err = new Error('cancelled')
      err.code = 'cancelled'
      throw err
    }
    const material = svc.materials.get(item.id)
    const baseId = knowledgeBaseId || material.knowledgeBaseId
    const compiler = compilerFor(material.sourceType)
    if (!compiler?.supports(material)) {
      outcomes.push({ materialId: material.id, outcome: 'skipped', reason: 'no compiler' })
      continue
    }
    if (material.status === 'failed') await svc.materials.transition(material.id, 'captured')
    if (typeof svc.stampLegacy === 'function') await svc.stampLegacy(material.id)
    const current = svc.materials.get(material.id)
    const startedAt = svc.env.now()
    try {
      const compiled = compiler.compile(current, {
        knowledgeBaseId: baseId,
        hasPage: (slug) => Boolean(svc.page(slug, baseId)),
        hasOpenProposal: (slug) => svc.proposals(baseId).some((row) => (
          row.slug === slug && row.status === 'open' && row.kind === 'review'
        )),
      })
      const decisions = Array.isArray(compiled) ? compiled : compiled?.decisions
      const okWithoutDecisions = !Array.isArray(compiled) && compiled?.okWithoutDecisions === true
      let batch = null
      if (!decisions?.length && !okWithoutDecisions) {
        const reason = 'compiler returned no decisions'
        await svc.materials.transition(material.id, 'failed', { failureReason: reason })
        failed++
        outcomes.push({ materialId: material.id, outcome: 'failed', reason })
        continue
      }
      let projection = null
      if (baseId) projection = await projectMaterial(svc.projectTables, current, { knowledgeBaseId: baseId })
      if (decisions?.length) {
        const stamped = decisions.map((decision) => ({
          ...decision,
          body: decision.pageType === 'entity' && typeof decision.body === 'string'
            ? appendExtractSection(decision.body, current.extractBundle)
            : decision.body,
          evidenceRefs: decision.evidenceRefs?.length ? decision.evidenceRefs : [current.id],
        }))
        batch = await applyDecisions(stamped, {
          ...svc.env,
          knowledgeBaseId: baseId,
          decisionId: `dec_${current.id}`,
          source: 'pipeline',
          // 投影刚跑过：有知识库归属时，要求出页的原料必须能解析到对象。
          // 没有归属就没有 canonical 可解析（宿主直调场景），此时不强制。
          requireSubject: Boolean(baseId) && pagePolicyOf(current) === 'required',
          stampBuiltFrom: () => ({
            materials: [{ id: current.id, projectionFp: extractArtifactHash(current.extractBundle) }],
            decisionId: `dec_${current.id}`,
          }),
        })
        if (batch.rejected) {
          await svc.materials.transition(material.id, 'failed', { failureReason: batch.rejected.reason })
          failed++
          outcomes.push({ materialId: material.id, outcome: 'failed', reason: batch.rejected.reason })
          continue
        }
      }
      await svc.materials.transition(current.id, 'decided', { decisionId: `dec_${current.id}` })
      const pages = (batch?.applied ?? []).filter((result) => result.outcome === 'published' || result.outcome === 'draft')
      const finishedAt = svc.env.now()
      await recordArtifacts(svc, current, {
        pages,
        policy: okWithoutDecisions ? 'none' : 'required',
        hitIds: projection?.hitIds ?? [],
      })
      if (typeof svc.recordPageTrace === 'function') {
        const fresh = svc.materials.get(current.id)
        for (const result of pages) {
          const page = svc.page(result.slug, baseId)
          const decision = (decisions ?? []).find((item) => item.slug === result.slug)
          if (!page) continue
          await svc.recordPageTrace(result.slug, baseId, recordedPageSpans(page, fresh, {
            outcome: result.outcome,
            confidence: decision?.confidence,
            startedAt,
            finishedAt,
          }))
        }
      }
      decided++
      outcomes.push({ materialId: current.id, outcome: 'decided', pages: pages.map((result) => result.slug) })
    } catch (err) {
      const reason = String(err?.message ?? err)
      await svc.materials.transition(current.id, 'failed', { failureReason: reason })
      failed++
      outcomes.push({ materialId: current.id, outcome: 'failed', reason })
    }
  }
  return { decided, failed, outcomes }
}

/**
 * @param {object} tables
 * @param {string} knowledgeBaseId
 * @param {object[]} judgements
 */
export async function applyJudgements(tables, knowledgeBaseId, judgements) {
  const applied = []
  const rejected = []
  for (const judgement of judgements ?? []) {
    const checked = validateCompileJudgement(judgement)
    if (!checked.ok) {
      rejected.push({ judgement, errors: checked.errors })
      continue
    }
    await applyCompileJudgement(tables, knowledgeBaseId, judgement)
    applied.push(judgement.action)
  }
  return { applied: applied.length, actions: applied, rejected }
}

const EXTRACT_SECTION_LIMIT = 40

/**
 * 把抽取节点附到表页正文。无节点时原样返回。
 * @param {string} body
 * @param {object} [bundle]
 */
export function appendExtractSection(body, bundle) {
  const nodes = Array.isArray(bundle?.nodes) ? bundle.nodes : []
  const base = stripExtractSection(body)
  if (!nodes.length) return base
  const abstain = bundle?.completeness?.abstainReasons
  const scaffold = Array.isArray(abstain) && abstain.includes('no_model')
  const score = bundle?.completeness?.score
  const lines = [
    '## 抽取',
    '',
    `来源：${scaffold ? '规则脚手架' : '模型深挖'}。${bundle?.completeness?.complete ? '已完成' : '未完成'}${typeof score === 'number' ? `，完整度 ${score}` : ''}。`,
  ]
  for (const node of nodes.slice(0, EXTRACT_SECTION_LIMIT)) {
    const confidence = typeof node.confidence === 'number' ? `，${node.confidence}` : ''
    lines.push(`- ${node.title ?? node.id}（${node.kind ?? 'concept'}${confidence}）`)
  }
  if (nodes.length > EXTRACT_SECTION_LIMIT) {
    lines.push(`- 其余 ${nodes.length - EXTRACT_SECTION_LIMIT} 个节点未列入。`)
  }
  return `${String(base).replace(/\s+$/, '')}\n\n${lines.join('\n')}\n`
}

/**
 * 去掉正文里已有的抽取段。写入前先剥掉，重复调用不会叠加。
 * @param {string} body
 * @returns {string}
 */
function stripExtractSection(body) {
  const text = String(body ?? '')
  const start = text.search(/^## 抽取\s*$/m)
  if (start < 0) return text
  return text.slice(0, start).replace(/\s+$/, '')
}

/**
 * @param {object} tables
 * @param {string} knowledgeBaseId
 * @param {string} detail
 */
export async function noteNoModelCoverage(tables, knowledgeBaseId, detail) {
  await putCoverageGap(tables, knowledgeBaseId, [{
    severity: 'no_model',
    ref: `compile:${knowledgeBaseId}`,
    detail,
  }], `__compile__:${knowledgeBaseId}`)
}

/**
 * 这个封印是否只来自规则脚手架。
 * @param {object} bundle
 * @returns {boolean}
 */
function isScaffoldOnlySeal(bundle) {
  const nodes = Array.isArray(bundle?.nodes) ? bundle.nodes : []
  if (nodes.some((node) => node.origin === 'model')) return false
  // 脚手架封印的判据是 `no_model`：lead 用真实 completeness 重新封印后它就不在了。
  const abstain = bundle?.completeness?.abstainReasons
  return Array.isArray(abstain) && abstain.includes('no_model')
}

/**
 * 只补齐可选字段的类型，不替调用方编造 kind/support/confidence/锚点。
 * 缺必需字段的节点会在 `validateExtractNode` 处被整批拒绝。
 * @param {object} node
 * @returns {object|null}
 */
function normalizeExtractNode(node) {
  if (!node?.id || !node?.title) return null
  return {
    id: String(node.id),
    kind: node.kind,
    title: String(node.title),
    support: node.support,
    confidence: node.confidence,
    evidenceAnchors: Array.isArray(node.evidenceAnchors) && node.evidenceAnchors.length
      ? node.evidenceAnchors
      : node.anchors,
    aliases: Array.isArray(node.aliases) ? node.aliases : [],
    rationale: node.rationale,
  }
}
