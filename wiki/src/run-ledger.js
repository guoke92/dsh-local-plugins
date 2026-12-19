/**
 * 一次加工的步骤和收工账。
 * 步骤记下已经落地的那一次调用。采集收工只看原料上的当前抽取结论。
 * 编译收工只看这次打开过的原料和因此要交代的页面。
 * 步骤 id 是 UUID v7，各次加工之间不会撞号。
 */
import { uuidv7 } from './uuidv7.js'
import { needsDeepExtract } from './invariants.js'
import { materialInputOf, sameMaterialInput } from './process.js'

/**
 * 新的一步。不按本条记录的序号编号，并行调用也不会共用一个 id。
 */
export function nextStepId() {
  return uuidv7()
}

/**
 * 把一步记到正在跑的记录上，并留在任务内存里，收工时整份写回。
 * @param {{appendStep?: Function}} service
 * @param {object|null|undefined} task
 * @param {object} step
 */
export async function recordStep(service, task, step) {
  if (!task) return null
  const draft = {
    id: step.id || nextStepId(),
    pack: step.pack,
    tool: step.tool,
    status: step.status === 'refused' || step.status === 'error' ? step.status : 'ok',
    ...(step.target ? { target: step.target } : {}),
    ...(step.basis ? { basis: step.basis } : {}),
    ...(step.wrote ? { wrote: step.wrote } : {}),
    ...(step.error ? { error: String(step.error).slice(0, 300) } : {}),
  }
  const stored = task.runId && typeof service?.appendStep === 'function'
    ? await service.appendStep(task.runId, draft)
    : null
  const row = stored ?? {
    ...draft,
    seq: (task.steps?.length ?? 0) + 1,
    at: new Date().toISOString(),
  }
  task.steps = [...(task.steps ?? []), row]
  return row
}

/**
 * 打开这些原料的步骤，记下它们最近的调用，供下一步引用。
 * @param {object|null|undefined} task
 * @param {string[]} materialIds
 */
export function basisFor(task, materialIds) {
  const ids = new Set((materialIds ?? []).filter((id) => typeof id === 'string' && id))
  const stepIds = []
  for (const step of task?.steps ?? []) {
    if (stepRefs(step).some((id) => ids.has(id))) stepIds.push(step.id)
  }
  return { stepIds: stepIds.slice(-8) }
}

/**
 * 采集收工。只看这次输入有变化的原料现在的抽取结论，不翻步骤里早先的未完成。
 * 某个目标的最后一步仍是错误：已经写入原料则 partial，一条都没写入则不能接受。
 * @param {object[]} rows 这次数据源上的原料
 * @param {Map<string, object>|null|undefined} prior 开始时按 sourceRef 记下的输入
 * @param {object[]} steps
 * @returns {{accept: boolean, status: 'done'|'partial'|'failed', error: string|null, pending: string[]}}
 */
export function assessCollect(rows, prior, steps) {
  const pending = []
  let changed = 0
  for (const row of rows ?? []) {
    const before = prior?.get?.(row.sourceRef) ?? null
    if (before && sameMaterialInput(before, materialInputOf(row))) continue
    changed += 1
    if (needsDeepExtract(row)) pending.push(row.sourceRef || row.id)
  }
  const unrecovered = unrecoveredErrors(steps)
  if (pending.length > 0) {
    return {
      accept: false,
      status: 'failed',
      error: `这些原料还没有抽取结论：${pending.slice(0, 8).join('，')}`,
      pending,
    }
  }
  if (unrecovered.length > 0 && changed === 0) {
    return { accept: false, status: 'failed', error: unrecovered[0], pending: [] }
  }
  if (unrecovered.length > 0) {
    return { accept: true, status: 'partial', error: unrecovered[0], pending: [] }
  }
  return { accept: true, status: 'done', error: null, pending: [] }
}

/**
 * 同一目标只看最后一步。后来的成功调用盖过早先的错误。收工工具自己的步骤不参与。
 * @param {object[]} steps
 * @returns {string[]}
 */
function unrecoveredErrors(steps) {
  const latest = new Map()
  for (const step of steps ?? []) {
    if (!step || step.status === 'refused') continue
    if (step.tool === 'collect_finish' || step.tool === 'wiki_pipeline_finish') continue
    const ref = step.target?.ref || `${step.tool || 'step'}:${step.id || step.seq || latest.size}`
    latest.set(ref, step)
  }
  const errors = []
  for (const step of latest.values()) {
    if (step.status !== 'error') continue
    const message = String(step.error ?? '').trim()
    if (message && !errors.includes(message)) errors.push(message)
  }
  return errors
}

/**
 * 编译收工判据。不成立时记录保持进行中。
 * @param {'compile'} kind
 * @param {object[]} steps
 * @param {{pages?: {slug: string, sources?: string[]}[]}} [scope]
 */
export function finishVerdict(kind, steps, scope = {}) {
  const list = Array.isArray(steps) ? steps : []
  if (kind !== 'compile') throw new Error('collect settlement is assessCollect')
  const opened = new Set()
  const gaps = new Set()
  const pages = new Map()
  let lastMutation = -1
  let checkedAfter = false
  for (const step of list) {
    const ids = idsOf(step)
    if (step.tool === 'wiki_corroborate_apply' || step.tool === 'wiki_pass_identity') {
      for (const id of ids) opened.add(id)
    }
    if (step.tool === 'wiki_record_gap' && step.status !== 'refused' && step.status !== 'error') {
      if (ids.length === 0) continue
      for (const id of ids) {
        opened.add(id)
        gaps.add(id)
      }
      if (step.seq > lastMutation && lastMutation >= 0) checkedAfter = true
    }
    if (step.tool === 'wiki_apply_decision' && (step.wrote?.action === 'published' || step.wrote?.action === 'draft')) {
      pages.set(step.wrote.ref, 'written')
      lastMutation = step.seq
      for (const id of step.wrote?.evidenceRefs ?? []) if (typeof id === 'string' && id) opened.add(id)
    }
    if (step.tool === 'wiki_keep_page' && step.target?.ref) {
      pages.set(step.target.ref, 'kept')
      lastMutation = Math.max(lastMutation, step.seq)
    }
    if (step.tool === 'wiki_pass_check' && step.seq > lastMutation && lastMutation >= 0) checkedAfter = true
  }
  const citing = (scope.pages ?? []).filter((page) => (page.sources ?? []).some((id) => opened.has(id)))
  const missing = citing.filter((page) => !pages.has(page.slug))
  if (missing.length) {
    return { ok: false, reason: `这些页面还要写成或沿用：${missing.map((page) => page.slug).join('，')}` }
  }
  if (lastMutation >= 0 && !checkedAfter) {
    return { ok: false, reason: '写过或沿用过页面之后要检查。没有断链就 wiki_pass_check，有断链就 wiki_record_gap' }
  }
  const partial = gaps.size > 0 || list.some((step) => step.status === 'error')
  return {
    ok: true,
    status: partial ? 'partial' : 'done',
    opened: [...opened],
    gaps: [...gaps],
  }
}

/**
 * 从产物走到写出它的步骤，再沿 basis 回到数据源。
 * @param {string} ref
 * @param {object[]} runs
 * @param {{also?: string[]}} [opts]
 */
export function chainFor(ref, runs, opts = {}) {
  const also = new Set([ref, ...(opts.also ?? [])].filter((id) => typeof id === 'string' && id))
  const byId = new Map()
  for (const run of runs ?? []) {
    for (const step of run?.steps ?? []) byId.set(step.id, { ...step, runId: run.id })
  }
  const pinned = typeof opts.stepId === 'string' ? byId.get(opts.stepId) : null
  const cutoff = pinned?.at
  const steps = []
  const seen = new Set()
  const queue = []
  for (const step of byId.values()) {
    if (cutoff && step.id !== pinned.id && String(step.at) > String(cutoff)) continue
    if (!stepRefs(step).some((id) => also.has(id))) continue
    if (seen.has(step.id)) continue
    seen.add(step.id)
    steps.push(step)
    queue.push(step)
  }
  while (queue.length) {
    const step = queue.pop()
    for (const id of step.basis?.stepIds ?? []) {
      const prev = byId.get(id)
      if (!prev || seen.has(prev.id)) continue
      seen.add(prev.id)
      steps.push(prev)
      queue.push(prev)
    }
  }
  steps.sort((left, right) => String(left.at).localeCompare(String(right.at)) || left.seq - right.seq)
  return steps
}

/**
 * 页面写成之后，原料又有了新的一代。这一页的正文没有因此改变。
 * @param {object|null|undefined} page
 * @param {object[]} materials
 */
export function unabsorbedGenerations(page, materials) {
  const built = page?.builtFrom?.materials ?? []
  const out = []
  for (const item of built) {
    const current = (materials ?? []).find((row) => row.id === item.id)
    if (!current || !item.hash) continue
    const hash = current.artifacts?.extract?.hash ?? null
    if (hash !== item.hash) out.push({ id: item.id, builtHash: item.hash, currentHash: hash })
  }
  return out
}

function idsOf(step) {
  return [...(step.wrote?.materialIds ?? []), ...(step.target?.materialIds ?? [])]
    .filter((id) => typeof id === 'string' && id)
}

function stepRefs(step) {
  return [
    step?.target?.ref,
    step?.wrote?.ref,
    ...(step?.target?.materialIds ?? []),
    ...(step?.wrote?.materialIds ?? []),
    ...(step?.wrote?.evidenceRefs ?? []),
  ].filter((id) => typeof id === 'string' && id)
}
