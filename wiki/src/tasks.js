/**
 * 采集和编译在宿主进程里后台跑。
 * 进行中的进度只写到 job 的 `progress` 行（页面直接读这一行）。
 * 采集结论和角标由 `onSettle` 在 `done` 兑现之前写完；槽只在这一次写入之后删掉。
 * 结算映射：job `completed` → `done`（`done_partial` 记在 phase 上）；
 * `failed` → `failed`；`killed` → `cancelled`。
 */
import { progressLine } from './progress-line.js'

/**
 * 把 job 投影成 wiki 任务快照。
 * @param {string} id
 * @param {string} kind
 * @param {{status: string, progress?: string, detail?: string}|null} job
 * @param {object} state 任务的 wiki 侧字段
 * @returns {object}
 */
function snapshotOf(id, kind, job, state) {
  // `stopping` 是 kill 之后、producer 收尾之前的窗口；任务在用户看来已经是取消。
  const status = state.phase === 'cancelled' ? 'cancelled'
    : job === null ? 'running'
      : job.status === 'completed' ? 'done'
        : job.status === 'killed' || job.status === 'stopping' ? 'cancelled'
          : job.status === 'failed' ? 'failed'
            : 'running'
  return {
    id,
    kind,
    status,
    phase: state.phase,
    done: state.done,
    total: state.total,
    current: state.current,
    message: state.message,
    error: state.error,
    result: state.result,
    ...(state.target ? {target: state.target, children:state.children.slice(), waiting:state.waiting} : {}),
    ...(Number.isInteger(state.datasourceId) ? { datasourceId: state.datasourceId } : {}),
    ...(typeof state.knowledgeBaseId === 'string' && state.knowledgeBaseId ? { knowledgeBaseId: state.knowledgeBaseId } : {}),
    ...(typeof state.sessionId === 'string' && state.sessionId ? { sessionId: state.sessionId } : {}),
    ...(typeof state.parentSessionId === 'string' && state.parentSessionId ? { parentSessionId: state.parentSessionId } : {}),
    ...(typeof state.label === 'string' && state.label ? { label: state.label } : {}),
    ...(Array.isArray(state.materialIds) ? { materialIds: state.materialIds } : {}),
  }
}

/**
 * 新版按来源绑定和全局分槽，旧调用沿用原互斥规则。没有库 id 的调用共用一个槽。
 * @param {string} kind
 * @param {object} extra
 * @returns {string}
 */
function slotOf(kind, extra) {
  const base = typeof extra.knowledgeBaseId === 'string' && extra.knowledgeBaseId ? extra.knowledgeBaseId : ''
  if (!base) return ''
  if (extra.target) return base + '\0target\0' + extra.target
  if (kind === 'collect' && Number.isInteger(extra.datasourceId)) return `${base}\0ds\0${extra.datasourceId}`
  if (kind === 'compile') return `${base}\0compile`
  return `${base}\0${kind}`
}

/**
 * 把采集/编译接到 `ctx.jobs` 上。没有 job 注册表时退化为直接运行。
 * `current` / `list` 只返回还在跑的任务；结束后槽被删掉，结论在 `onSettle` 里。
 * @param {object} ctx Cordis 上下文
 * @param {{onSettle?: (snapshot: object) => Promise<void>|void}} [hooks]
 * @returns {{
 *   current: (knowledgeBaseId?: string) => object|null,
 *   list: () => object[],
 *   start: (kind: string, run: (task: object) => Promise<object>, extra?: object) => object,
 *   cancel: (knowledgeBaseId?: string) => object|null,
 *   dispose: () => void,
 * }}
 */
export function createTaskRunner(ctx, { onSettle } = {}) {
  // 每次现取，不在 apply 时快照：jobs 可能比 wiki 晚提供，
  // 快照一次就等于永远看不到它（任务会静默退化成无注册表模式）。
  const jobsOf = () => ctx.get('jobs')
  /**
   * 采集按「库 + 数据源」分槽，编译按库占一个槽。
   * 没有 knowledgeBaseId 的调用共用 ''，两个库互不占用。
   * @type {Map<string, object>}
   */
  const slots = new Map()
  const keysOf = (base) => [...slots.keys()].filter((key) => key === base || key.startsWith(`${base}\0`))

  /** 读当前任务的 job 投影；结算后 job 可能已被移除。 */
  const jobOf = (handle) => {
    // 无注册表，或 job 已被注册表移除：用 state 上记下的终态，别把结算过的任务读回 running。
    const jobs = jobsOf()
    if (!jobs || !handle.jobId) return handle.state.status ? { status: handle.state.status } : null
    try {
      return jobs.get(handle.jobId)
    } catch {
      return handle.state.status ? { status: handle.state.status } : null
    }
  }

  return {
    /**
     * @param {string} [knowledgeBaseId] 必须是这个库的 id；省略则不看任何槽
     * @returns {object|null}
     */
    current(knowledgeBaseId) {
      if (typeof knowledgeBaseId !== 'string' || !knowledgeBaseId) return null
      for (const key of keysOf(knowledgeBaseId)) {
        const handle = slots.get(key)
        if (!handle) continue
        const snapshot = snapshotOf(handle.id, handle.kind, jobOf(handle), handle.state)
        if (snapshot.status === 'running') return snapshot
      }
      return null
    },
    /** 还在跑的任务。结束后的结论不留在这里。 */
    list() {
      return [...slots.values()]
        .map((handle) => snapshotOf(handle.id, handle.kind, jobOf(handle), handle.state))
        .filter((snapshot) => snapshot.status === 'running')
    },
    /**
     * 启动一个任务。
     * @param {string} kind collect | compile
     * @param {(task: object) => Promise<object>} run
     * @param {object} [extra] datasourceId / knowledgeBaseId
     * @returns {object} 初始快照
     */
    start(kind, run, extra = {}) {
      const slot = slotOf(kind, extra)
      const base = typeof extra.knowledgeBaseId === 'string' && extra.knowledgeBaseId ? extra.knowledgeBaseId : ''
      const keys = base ? keysOf(base) : []
      const blocked = slots.has(slot) || (!extra.target && (
        (kind === 'compile' && keys.length > 0)
        || (kind === 'collect' && keys.some((key) => key.endsWith('\0compile') || key.endsWith('\0collect')))
        || (kind === 'collect' && !Number.isInteger(extra.datasourceId) && keys.length > 0)
      ))
      if (blocked) throw new Error('a task is already running')
      const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      const state = { status: 'running', phase: 'start', done: 0, total: 0, current: 0, message: '', error: null, result: null }
      if (extra.target) Object.assign(state,{target:extra.target,children:[]})
      if (Number.isInteger(extra.datasourceId)) state.datasourceId = extra.datasourceId
      if (typeof extra.knowledgeBaseId === 'string' && extra.knowledgeBaseId) state.knowledgeBaseId = extra.knowledgeBaseId
      if (typeof extra.label === 'string' && extra.label.trim()) state.label = extra.label.trim()
      // 发起这次任务的会话。job 的可见性由它围栏（见 JobSpec.owner）：
      // 不传会变成"无主任务"，任何会话都能在后台任务列表里看到、也能 kill 掉它，
      // 而且发起会话销毁时不会被取消，任务会成为孤儿继续写库。
      const owner = typeof extra.sessionId === 'string' && extra.sessionId ? extra.sessionId : undefined
      // 注意区分两个 id：
      //   parentSessionId —— 发起采集的那个会话（job owner，也是子代理的父会话）
      //   sessionId       —— 采集时 spawn 的 lead 子代理会话（pipeline-lead 写入）
      // 之前两者共用一个字段，pipeline-lead 一写就把 owner 覆盖掉了。
      if (owner) state.parentSessionId = owner

      const controller = new AbortController()
      // job 的进度行在 updateProgress 里刷新；写入 state 的同一处顺手推送，
      // 这样 entry-v2 保持 `task.phase = ...` 的原写法，不必认识 job。
      const touch = () => {
        handle.publishProgress?.(progressLine(state))
      }
      const handle = {
        id,
        kind,
        jobId: null,
        controller,
        state,
        /** job 就绪后由 start() 的 run 装上；更早的写入直接丢弃。 */
        publishProgress: null,
        /**
         * 步骤之间的取消闸门。暂停能力随 ctx.jobs 一起移除：gate 现在只挡取消。
         * @returns {Promise<void>}
         */
        async gate() {
          if (controller.signal.aborted) throw cancelled()
        },
      }
      // sessionId 必须在列表里：pipeline-lead 用 `task.sessionId = ...` 写入，
      // 没有这个 accessor 就只是挂在 handle 上的普通属性，state 里永远是 undefined，
      // snapshotOf 也就永远不输出它 —— 面板拿不到 lead 会话，详情入口等于不存在。
      // parentSessionId 也必须在列表里：它记在 state 上（见上面的 owner），
      // 没有这个 accessor 就只是 state 的普通属性，handle.parentSessionId 读不到，
      // pipeline-lead 拿到的就是 undefined —— 子代理会话因而没有父链，
      // 表现为"历史加载失败 session/not-found"。
      for (const key of ['phase', 'done', 'total', 'current', 'message', 'error', 'result', 'sessionId', 'parentSessionId', 'datasourceId']) {
        Object.defineProperty(handle, key, {
          get: () => state[key],
          set: (value) => { state[key] = value; if (key !== 'phase' || value !== undefined) touch() },
          enumerable: true,
        })
      }
      Object.defineProperty(handle, 'materialIds', {
        get: () => state.materialIds,
        set: (value) => { state.materialIds = value },
        enumerable: true,
      })
      Object.defineProperty(handle, 'knowledgeBaseId', {
        get: () => state.knowledgeBaseId,
        enumerable: true,
      })
      /**
       * 跑完 run，先把结论交给 onSettle，再让 job 的 done 兑现。
       * 页面是在任务离开 running 之后才去读结论的，所以写入必须发生在那之前。
       */
      const finish = async () => {
        let outcome
        try {
          const result = await run(handle)
          if (controller.signal.aborted) {
            state.status = 'killed'
            state.phase = 'cancelled'
            state.result = null
            outcome = { status: 'killed', detail: 'cancelled' }
          } else if (result?.status === 'failed') {
            const message = String(result.reason ?? result.error ?? '')
            state.status = 'failed'
            state.phase = 'failed'
            state.error = message
            state.message = message
            state.result = result
            outcome = { status: 'failed', detail: message }
          } else {
            const partial = Boolean(result?.degraded) || result?.status === 'done_partial' || result?.status === 'partial'
            state.status = 'completed'
            state.phase = partial ? 'done_partial' : 'done'
            state.result = result ?? null
            state.message = partial ? String(result?.reason ?? '') : ''
            outcome = { status: 'completed', ...(result === undefined ? {} : { result: JSON.stringify(result) }) }
          }
        } catch (err) {
          if (controller.signal.aborted || err?.code === 'cancelled') {
            state.status = 'killed'
            state.phase = 'cancelled'
            state.error = null
            state.result = null
            outcome = { status: 'killed', detail: 'cancelled' }
          } else {
            const message = String(err?.message ?? err)
            state.status = 'failed'
            state.phase = 'failed'
            state.error = message
            state.message = message
            state.result = null
            outcome = { status: 'failed', detail: message }
          }
        }
        await report(handle, slot)
        return outcome
      }
      const report = async (current, key) => {
        // 同一个库已经开始了更新的一轮：这一轮的取消不能覆盖它的结论，也不能把它的槽删掉。
        if (slots.get(key) !== current) return
        try {
          await onSettle?.(terminalSnapshot(current))
        } catch {
          /* 结论写失败也不能把这个槽一直占着 */
        }
        if (slots.get(key) === current) slots.delete(key)
      }

      const jobs = jobsOf()
      if (!jobs) {
        // 无注册表：直接跑，终态由 finish() 写进 state；用 state.status 记住这次结算。
        // 槽在启动成功之后才登记，否则互斥判断会把一个从没跑过的任务当成在跑。
        state.status = 'running'
        slots.set(slot, handle)
        void finish()
        return snapshotOf(id, kind, { status: state.status }, state)
      }

      // jobs.start 会抛（上限、控制器不可用、非法 kind）。抛之前若已登记 active，
      // current() 会永远读到 running、start() 永远拒绝 —— 只能重启插件才能恢复。
      // 所以登记放在 start 成功之后，并对失败做回滚。
      try {
        jobs.start({
        // kind 同时是 job id 前缀，客户端靠它认出这是 wiki 的任务；
        // 与任务自身的 `kind`（collect/compile）分开，后者只用于面板文案。
        kind: kind === 'compile' ? 'wiki-compile' : 'wiki-collect',
        label: state.label || (kind === 'compile' ? '编译' : '采集'),
        // 有 owner 的 job 只对拥有它的会话可见；会话销毁时 registry 会取消并等待它。
        ...(owner ? { owner } : {}),
        run(job) {
          handle.jobId = job.id
          // 任务推进时把手上的阶段写到 job 的进度行，面板与 job 面板读同一份。
          handle.publishProgress = (line) => {
            try {
              job.updateProgress(line)
            } catch {
              /* 结算后写入是正常竞态 */
            }
          }
          handle.publishProgress(progressLine(state))
          job.append(`wiki ${kind} started\n`, { channel: 'log' })
          return {
            cancel(reason) {
              controller.abort(reason ? new Error(reason) : cancelled())
            },
            done: finish(),
          }
        },
        })
        // 启动成功才登记：失败时这个槽保持原样，下一次 start 不会被误判成"已有任务在跑"。
        slots.set(slot, handle)
        return snapshotOf(id, kind, jobOf(handle), state)
      } catch (err) {
        // job 注册表拒绝（上限/不可用/非法 kind）：这次任务根本没开始，槽里仍是上一次的终态。
        throw err
      }
    },
    /**
     * 取消这个库上的任务。传入数据源 id 时只停那一次采集。
     * @param {string} [knowledgeBaseId]
     * @param {number} [datasourceId]
     * @returns {object|null}
     */
    cancel(knowledgeBaseId, datasourceId) {
      if (typeof knowledgeBaseId !== 'string' || !knowledgeBaseId) return null
      let handle = null
      if (datasourceId && typeof datasourceId === 'object') {
        if (!datasourceId.target || !datasourceId.id) return null
        handle = slots.get(slotOf('', { knowledgeBaseId, target: datasourceId.target }))
        if (!handle || handle.id !== datasourceId.id) return null
      } else if (Number.isInteger(datasourceId)) {
        handle = slots.get(`${knowledgeBaseId}\0ds\0${datasourceId}`) ?? null
      } else {
        const running = keysOf(knowledgeBaseId)
          .map((key) => [key, slots.get(key)])
          .filter(([, item]) => item && snapshotOf(item.id, item.kind, jobOf(item), item.state).status === 'running')
        const compile = running.find(([key]) => key.endsWith('\0compile'))
        handle = (compile ?? running[0])?.[1] ?? null
      }
      if (!handle) return null
      const live = snapshotOf(handle.id, handle.kind, jobOf(handle), handle.state)
      // 已经结算的任务不该被 cancel 改写成"已取消"：
      // 那会把一次成功采集显示成取消、同时 result 还在，语义自相矛盾。
      if (live.status !== 'running') return live
      handle.state.status = 'killed'
      handle.state.phase = 'cancelled'
      handle.controller.abort(cancelled())
      const liveJobs = jobsOf()
      if (handle.jobId && liveJobs) {
        try {
          liveJobs.kill(handle.jobId, undefined, 'cancelled by the user')
        } catch {
          /* 已结算的 job 无法 kill，abort 已经生效 */
        }
      }
      return snapshotOf(handle.id, handle.kind, jobOf(handle), handle.state)
    },
    dispose() {
      // 先中止，让 finish 把「已取消」写进结论再删槽。
      // 这里不能先清空槽：finish 会以为自己已经被新的一轮替换，于是跳过写入。
      for (const handle of [...slots.values()]) {
        try {
          handle.controller.abort(cancelled())
        } catch { /* 已中止 */ }
        const liveJobs = jobsOf()
        if (handle.jobId && liveJobs) {
          try {
            liveJobs.kill(handle.jobId, undefined, 'wiki plugin disposed')
          } catch { /* 已结算 */ }
        }
      }
    },
  }
}

/**
 * 任务自己的终态。此时 job 还是 running（done 还没兑现），不能拿 job 状态来判断。
 * @param {object} handle
 * @returns {object}
 */
function terminalSnapshot(handle) {
  const state = handle.state
  const status = state.phase === 'cancelled' || state.status === 'killed' ? 'cancelled'
    : state.status === 'failed' || state.phase === 'failed' ? 'failed'
      : 'done'
  return {
    id: handle.id,
    kind: handle.kind,
    status,
    phase: state.phase,
    done: state.done,
    total: state.total,
    current: state.current,
    message: state.message,
    error: state.error,
    result: state.result,
    ...(Number.isInteger(state.datasourceId) ? { datasourceId: state.datasourceId } : {}),
    ...(typeof state.knowledgeBaseId === 'string' && state.knowledgeBaseId ? { knowledgeBaseId: state.knowledgeBaseId } : {}),
    ...(typeof state.sessionId === 'string' && state.sessionId ? { sessionId: state.sessionId } : {}),
    ...(typeof state.parentSessionId === 'string' && state.parentSessionId ? { parentSessionId: state.parentSessionId } : {}),
    ...(typeof state.label === 'string' && state.label ? { label: state.label } : {}),
    ...(Array.isArray(state.materialIds) ? { materialIds: state.materialIds } : {}),
  }
}

function cancelled() {
  const error = new Error('cancelled')
  error.code = 'cancelled'
  return error
}
