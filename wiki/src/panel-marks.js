/**
 * 角标与处理状态的唯一推导入口。
 *
 * 面板上有四处展示角标：
 *   1. 左侧菜单「知识库」  —— 任一库采集/编译中转圈；都停了显示未看条数
 *   2. 数据源 tab         —— 本库采集中转圈；采集完成显示结果状态点
 *   3. 原料 tab           —— 采集完成显示数字；本库编译中转圈；编译完成显示状态点
 *   4. Wiki tab           —— 编译完成后显示新增页数
 *
 * 三类角标，生命周期各不相同：
 *   - **处理中**（spinner）：任务在跑时出现，结束自动消失。**点击不消失**。
 *   - **状态点**（tone）  ：任务结束后出现，表示结果好坏。**点击后消失**。
 *   - **数字**（count）   ：任务结束后出现，表示新增/影响的数量。**点击后消失**。
 *
 * 本模块只做纯推导，不持有可变状态：
 * 输入「任务在跑什么」+「宿主持久化了什么」，输出四处角标该显示什么。
 * 之前角标错乱，正是因为状态散落在 navMark / tabMarks / job / collects 四处各自维护。
 */

/** 角标展示位置。 */
export const MARK_SLOTS = Object.freeze(['sources', 'materials', 'wiki'])

/** 宿主把一次任务的结果记成这些状态。 */
const FINISHED_STATES = ['done', 'partial', 'failed', 'cancelled']

/**
 * 一条完成提示是否已被用户看过。
 * seenAt 追平 createdAt 即已读；刷新后依然成立（记录在 storage domain）。
 * @param {{createdAt?: string|null, seenAt?: string|null}|undefined} record
 * @returns {boolean}
 */
export function isMarkSeen(record) {
  if (!record) return true
  if (!record.createdAt) return false
  return record.seenAt === record.createdAt
}

/**
 * 结果状态 → 状态点色调。
 * @param {string} state
 * @returns {'ok'|'warn'|'error'}
 */
export function toneOfState(state) {
  if (state === 'failed' || state === 'cancelled') return 'error'
  if (state === 'partial') return 'warn'
  return 'ok'
}

/**
 * 从一次任务的快照算出它对各处的「待看」贡献。
 * 这是任务结果 → 角标的唯一翻译点。
 *
 * @param {object} task 任务快照（kind/status/phase/result）
 * @param {{pageCount?: number, proposalCount?: number}} [delta] 编译前后的页数/提议数差
 * @returns {{
 *   outcome: 'ok'|'warn'|'error'|'cancelled',
 *   sources: {count: number, tone: string}|null,
 *   materials: {count: number, tone: string}|null,
 *   wiki: {count: number, tone: string}|null,
 * }}
 */
export function outcomeOf(task, delta = {}) {
  // 入口传进来的其实是一个**结算结果**（settled），不是任务快照：
  // 它的 captured/reused/failed/degraded/status 都在**顶层**，没有 result 嵌套。
  // 所以先把它归一化成统一形状再判断 —— 之前读 task.result.* 导致
  // 「captured 明明有值却算出 0」，materials 数字角标永远不出现。
  const rec = normalizeResult(task)

  if (rec.cancelled) {
    // 取消也是一种完成：对应 tab 留一枚状态点，不留数字。点一下消失。
    const dot = { count: 0, tone: 'error' }
    return rec.kind === 'compile'
      ? { outcome: 'cancelled', sources: null, materials: dot, wiki: null }
      : { outcome: 'cancelled', sources: dot, materials: null, wiki: null }
  }
  const tone = rec.failed ? 'error' : rec.partial ? 'warn' : 'ok'
  const outcome = tone === 'error' ? 'error' : tone === 'warn' ? 'warn' : 'ok'

  if (rec.kind === 'collect') {
    const affected = rec.captured + rec.reused
    return {
      outcome,
      sources: { count: 0, tone },
      materials: affected > 0 ? { count: affected, tone } : null,
      wiki: null,
    }
  }
  const pageDelta = Math.max(0, Number(delta.pageCount) || 0)
  return {
    outcome,
    sources: null,
    materials: { count: 0, tone },
    wiki: pageDelta > 0 ? { count: pageDelta, tone } : null,
  }
}

/**
 * 把「任务快照」和「结算结果」两种形状归一。
 *
 * 两者字段位置不同：任务快照把结果放 `result` 里，而 `settleLeadOutcome` /
 * `buildDegradedResult` 的产物把它摊在顶层。角标推导只接受这一个入口，
 * 免得调用方各自记得该传哪种形状。
 *
 * @param {object} task 任务快照或结算结果
 * @returns {{kind: string, cancelled: boolean, partial: boolean, failed: boolean, captured: number, reused: number}}
 */
function normalizeResult(task) {
  if (!task) return { kind: 'collect', cancelled: true, partial: false, failed: false, captured: 0, reused: 0 }
  const nested = task.result ?? {}
  const pick = (key) => task[key] ?? nested[key]
  const status = String(pick('status') ?? '')
  const phase = String(pick('phase') ?? '')
  const cancelled = status === 'cancelled' || phase === 'cancelled'
  // 降级：partial 色调。degraded 标记、done_partial 阶段、或 status 本身就是 done_partial。
  const partial = pick('degraded') === true || phase === 'done_partial' || status === 'done_partial'
  // 失败：显式非 done、或本轮有判定失败的条目。
  const failed = (status !== '' && status !== 'done' && status !== 'done_partial') || Number(pick('failed') ?? 0) > 0
  return {
    kind: String(pick('kind') ?? 'collect') === 'compile' ? 'compile' : 'collect',
    cancelled,
    partial,
    failed,
    captured: Number(pick('captured') ?? 0),
    reused: Number(pick('reused') ?? 0),
  }
}

/**
 * 从持久化的 marks 记录里读出某处的角标。
 * @param {Array<object>} marks markRecord 列表
 * @param {string} knowledgeBaseId
 * @param {string} slot
 * @returns {{kind: 'count'|'tone', count: number, tone: string}|null}
 */
export function markFor(marks, knowledgeBaseId, slot) {
  const record = (marks ?? []).find((item) => (
    item.knowledgeBaseId === knowledgeBaseId && item.slot === slot && !isMarkSeen(item)
  ))
  if (!record) return null
  // 有数量就显示数字，否则显示状态点。
  if (record.count > 0) return { kind: 'count', count: record.count, tone: record.tone }
  return { kind: 'tone', tone: record.tone }
}

/**
 * 侧栏角标：所有知识库未看结果的总数。
 * 这是唯一需要跨知识库汇总的位置 —— 用户在外面时也要知道有东西可看。
 *
 * @param {Array<object>} marks 所有未读的 markRecord
 * @returns {{kind: 'count', count: number, tone: string}|null}
 */
export function navMarkOf(marks) {
  const unread = (marks ?? []).filter((item) => !isMarkSeen(item))
  if (unread.length === 0) return null
  // 侧栏按「有几条待看」计数；只要有问题就整体标红。
  const tone = unread.some((item) => item.tone === 'error') ? 'error'
    : unread.some((item) => item.tone === 'warn') ? 'warn'
      : 'ok'
  return { kind: 'count', count: unread.length, tone }
}

/**
 * 推导某一时刻四处角标的全部内容。
 *
 * 严格规则：
 *   1. 侧栏：任一知识库还在跑就转圈；都停了才显示未看条数。转圈点击不消失。
 *   2. 打开的知识库只看自己的任务。采集只把数据源 tab 换成转圈，编译只把原料 tab 换成转圈。
 *      同一个库的其它 tab、以及别的库的角标，都留着。
 *   3. 已看过的不再产生角标，刷新后也一样。数字和状态点靠点击 tab 清掉。
 *
 * @param {object} input
 * @param {{kind?: string, status?: string, knowledgeBaseId?: string}|null} input.task 当前任务
 * @param {Array<object>} [input.tasks] 全部知识库的任务；侧栏用它判断「有没有库还在跑」
 * @param {Array<object>} input.marks 未读的 markRecord 列表（全部知识库）
 * @param {{id: string}|null} input.base 当前打开的知识库；null 表示在列表页
 * @returns {{nav: object|null, sources: object|null, materials: object|null, wiki: object|null}}
 */
export function deriveMarks({ task, tasks, marks = [], base = null }) {
  const running = []
  const push = (item) => {
    if (!item || item.status !== 'running') return
    if (running.some((have) => have === item || (have.id && have.id === item.id))) return
    running.push(item)
  }
  for (const item of tasks ?? []) push(item)
  push(task)
  // 没打开具体库时，只有恰好一条、并且标明了库的任务才落到 tab 上。
  // 打开了库，就只认这个库自己的任务。没有库 id 的任务不显示在任何一个库上。
  const mine = !base
    ? (running.length === 1 && running[0].knowledgeBaseId ? running[0] : null)
    : (running.find((item) => item.knowledgeBaseId === base.id) ?? null)
  return {
    nav: running.length > 0 ? { kind: 'spinner' } : navMarkOf(marks),
    sources: mine?.kind === 'collect' ? { kind: 'spinner' } : (base ? markFor(marks, base.id, 'sources') : null),
    materials: mine?.kind === 'compile' ? { kind: 'spinner' } : (base ? markFor(marks, base.id, 'materials') : null),
    wiki: base ? markFor(marks, base.id, 'wiki') : null,
  }
}

/**
 * 一个完成任务应该写成哪些持久化记录。
 * 调用方拿到后一次性写入，避免每处各判一遍。
 *
 * @param {object} task 任务快照
 * @param {{knowledgeBaseId: string, pageCount?: number, proposalCount?: number}} ctx
 * @returns {Array<{key: string, knowledgeBaseId: string, slot: string, count: number, tone: string, createdAt: string, seenAt: null}>}
 */
/**
 * 一个知识库的角标由各数据源最新一条已结束的采集、以及最新一条已结束的编译一起决定。
 * 后结束的成功不会盖掉另一路的失败。
 * @param {string} knowledgeBaseId
 * @param {number[]} datasourceIds
 * @param {object[]} runs 不含进行中
 * @param {string} createdAt
 */
export function marksForRuns(knowledgeBaseId, datasourceIds, runs, createdAt) {
  const terminal = (runs ?? []).filter((run) => run && run.status !== 'running')
  const latestCollect = new Map()
  for (const id of datasourceIds ?? []) {
    const rows = terminal.filter((run) => run.kind === 'collect' && run.datasourceId === id)
    rows.sort((left, right) => String(right.finishedAt).localeCompare(String(left.finishedAt)))
    if (rows[0]) latestCollect.set(id, rows[0])
  }
  const compiles = terminal.filter((run) => run.kind === 'compile')
    .sort((left, right) => String(right.finishedAt).localeCompare(String(left.finishedAt)))
  const compile = compiles[0] ?? null
  const rank = { failed: 3, cancelled: 3, partial: 2, done: 1 }
  let worst = 0
  for (const run of latestCollect.values()) worst = Math.max(worst, rank[run.status] ?? 3)
  const sourcesTone = worst >= 3 ? 'error' : worst === 2 ? 'warn' : worst === 1 ? 'ok' : null
  let materialCount = 0
  for (const run of latestCollect.values()) {
    materialCount += (run.changes ?? []).filter((change) => (
      change?.kind === 'material' && (change.action === 'captured' || change.action === 'refreshed')
    )).length
  }
  const rows = []
  const stamp = createdAt || new Date().toISOString()
  const push = (slot, count, tone) => {
    rows.push({
      key: `${knowledgeBaseId}:${slot}`,
      knowledgeBaseId,
      slot,
      count,
      tone,
      taskId: null,
      createdAt: stamp,
      seenAt: null,
    })
  }
  if (sourcesTone) push('sources', 0, sourcesTone)
  if (sourcesTone && (materialCount > 0 || sourcesTone !== 'ok')) push('materials', materialCount, sourcesTone)
  if (compile) {
    const pageCount = (compile.changes ?? []).filter((change) => (
      change?.kind === 'page' && (change.action === 'published' || change.action === 'draft')
    )).length
    const tone = compile.status === 'failed' || compile.status === 'cancelled' ? 'error' : compile.status === 'partial' ? 'warn' : 'ok'
    if (pageCount > 0 || tone !== 'ok') push('wiki', pageCount, tone)
  }
  return rows
}

export function recordsFor(task, ctx) {
  const outcome = outcomeOf(task, ctx)
  const createdAt = new Date().toISOString()
  const rows = []
  for (const slot of MARK_SLOTS) {
    const entry = outcome[slot]
    if (!entry) continue
    rows.push({
      key: `${ctx.knowledgeBaseId}:${slot}`,
      knowledgeBaseId: ctx.knowledgeBaseId,
      slot,
      count: entry.count,
      tone: entry.tone,
      taskId: task?.id ?? null,
      createdAt,
      seenAt: null,
    })
  }
  return rows
}
