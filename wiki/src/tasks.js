/**
 * 采集和编译在宿主进程里后台跑，进度与生命周期由 `ctx.jobs` 承载：
 * job 的 `progress` 行是给人和面板看的一行状态，`append` 的 `log` 块是可回看的进度流，
 * 结算走 `JobHooks.done`。面板订阅 `job.list`/`job.follow` 的推送，不再轮询。
 *
 * 任务快照仍由这里派生（`id/kind/status/phase/done/total/current/message/result`），
 * 因为 wiki 的采集卡片、trace 和结算逻辑都按这个形状读；job 只是它的传输与生命周期宿主。
 *
 * 结算映射：job `completed` → 任务 `done`（`done_partial` 记在 phase 上）；
 * `failed` → `failed`；`killed` → `cancelled`。
 */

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
    ...(Number.isInteger(state.datasourceId) ? { datasourceId: state.datasourceId } : {}),
    ...(typeof state.knowledgeBaseId === 'string' && state.knowledgeBaseId ? { knowledgeBaseId: state.knowledgeBaseId } : {}),
    ...(typeof state.sessionId === 'string' && state.sessionId ? { sessionId: state.sessionId } : {}),
    ...(Array.isArray(state.materialIds) ? { materialIds: state.materialIds } : {}),
  }
}

/**
 * 把采集/编译接到 `ctx.jobs` 上。没有 job 注册表时（精简组合）退化为直接运行，
 * 终态留在内存快照里——面板仍然拿得到结果，只是没有推送与输出环。
 * @param {object} ctx Cordis 上下文
 * @returns {{
 *   current: () => object|null,
 *   start: (kind: string, run: (task: object) => Promise<object>, extra?: object) => object,
 *   cancel: () => object|null,
 *   dispose: () => void,
 * }}
 */
export function createTaskRunner(ctx) {
  // 每次现取，不在 apply 时快照：jobs 可能比 wiki 晚提供，
  // 快照一次就等于永远看不到它（任务会静默退化成无注册表模式）。
  const jobsOf = () => ctx.get('jobs')
  /** 目前只允许一个活动任务。 */
  let active = null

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
    current: () => (active ? snapshotOf(active.id, active.kind, jobOf(active), active.state) : null),
    /**
     * 启动一个任务。
     * @param {string} kind collect | compile
     * @param {(task: object) => Promise<object>} run
     * @param {object} [extra] datasourceId / knowledgeBaseId
     * @returns {object} 初始快照
     */
    start(kind, run, extra = {}) {
      if (active && snapshotOf(active.id, active.kind, jobOf(active), active.state).status === 'running') {
        throw new Error('a task is already running')
      }
      const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      const state = { status: 'running', phase: 'start', done: 0, total: 0, current: 0, message: '', error: null, result: null }
      if (Number.isInteger(extra.datasourceId)) state.datasourceId = extra.datasourceId
      if (typeof extra.knowledgeBaseId === 'string' && extra.knowledgeBaseId) state.knowledgeBaseId = extra.knowledgeBaseId

      const controller = new AbortController()
      // job 的进度行在 updateProgress 里刷新；写入 state 的同一处顺手推送，
      // 这样 entry-v2 保持 `task.phase = ...` 的原写法，不必认识 job。
      const touch = () => {
        const line = state.message ? `${state.phase} · ${state.message}` : state.phase
        handle.publishProgress?.(line)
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
      for (const key of ['phase', 'done', 'total', 'current', 'message', 'error', 'result']) {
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
      /** 跑完 run，把终态写回 state，并交给 job 的 done。 */
      const finish = async () => {
        try {
          const result = await run(handle)
          if (controller.signal.aborted) {
            state.status = 'killed'
            state.phase = 'cancelled'
            return { status: 'killed', detail: 'cancelled' }
          }
          const partial = Boolean(result?.degraded) || result?.status === 'done_partial'
          state.status = 'completed'
          state.phase = partial ? 'done_partial' : 'done'
          state.result = result ?? null
          state.message = partial ? String(result?.reason ?? '') : ''
          return { status: 'completed', ...(result === undefined ? {} : { result: JSON.stringify(result) }) }
        } catch (err) {
          if (controller.signal.aborted || err?.code === 'cancelled') {
            state.status = 'killed'
            state.phase = 'cancelled'
            state.error = null
            return { status: 'killed', detail: 'cancelled' }
          }
          const message = String(err?.message ?? err)
          state.status = 'failed'
          state.phase = 'failed'
          state.error = message
          state.message = message
          return { status: 'failed', detail: message }
        }
      }

      const jobs = jobsOf()
      if (!jobs) {
        // 无注册表：直接跑，终态由 finish() 写进 state；用 state.status 记住这次结算。
        // active 在启动成功之后才登记，否则互斥判断会把一个从没跑过的任务当成在跑。
        state.status = 'running'
        active = handle
        void finish().then((outcome) => { state.status = outcome.status })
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
        label: `wiki ${kind}`,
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
          handle.publishProgress(`start · ${kind}`)
          job.append(`wiki ${kind} started\n`, { channel: 'log' })
          return {
            cancel(reason) {
              controller.abort(reason ? new Error(reason) : cancelled())
            },
            done: finish(),
          }
        },
        })
        // 启动成功才登记：失败时 active 保持为空，下一次 start 不会被误判成"已有任务在跑"。
        active = handle
        return snapshotOf(id, kind, jobOf(handle), state)
      } catch (err) {
        // job 注册表拒绝（上限/不可用/非法 kind）：这次任务根本没开始。
        active = null
        throw err
      }
    },
    cancel() {
      if (!active) return null
      // 已经结算的任务不该被 cancel 改写成"已取消"：
      // 那会把一次成功采集显示成取消、同时 result 还在，语义自相矛盾。
      if (active.state.status && active.state.status !== 'running') return this.current()
      active.state.status = 'killed'
      active.state.phase = 'cancelled'
      active.controller.abort(cancelled())
      const liveJobs = jobsOf()
        if (active.jobId && liveJobs) {
        try {
          liveJobs.kill(active.jobId, undefined, 'cancelled by the user')
        } catch {
          /* 已结算的 job 无法 kill，abort 已经生效 */
        }
      } else {
        active.state.phase = 'cancelled'
      }
      return this.current()
    },
    dispose() {
      // 插件卸载时中止仍在跑的任务，否则它会继续往存储里写。
      if (active?.state.status === 'running') {
        try {
          active.controller.abort(cancelled())
        } catch { /* 已中止 */ }
        const liveJobs = jobsOf()
        if (active.jobId && liveJobs) {
          try {
            liveJobs.kill(active.jobId, undefined, 'wiki plugin disposed')
          } catch { /* 已结算 */ }
        }
      }
      active = null
    },
  }
}

function cancelled() {
  const error = new Error('cancelled')
  error.code = 'cancelled'
  return error
}
