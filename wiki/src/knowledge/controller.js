import { registerIssues, closeIssues } from './understanding.js'
import { check } from '@local/contracts'
import { digest } from './database.js'
import { redact } from './evidence.js'
import { validatePlan } from './protocol.js'

const list = (xs, n) => Array.isArray(xs) && xs.length <= n
function note(v, n = 400) {
  check(typeof v === 'string' && v.trim() && v.length <= n && redact(v) === v, '需要简短、脱敏的说明')
  return v.trim()
}
const instructions =
  '按授权资料持续修订业务解释，查找未覆盖的对象、过程、规则、反例与例外。决定最有区分力的下一轮核验，给出可能推翻假设的结果。字段名只是线索，不要为连通而连通。已查材料不足时说明替代解释和再查条件。不要复述统计。index 分页列出资产，read 按 ref 读证据，claims 查已审知识。工单只提议，不在此会话执行。'
export function captureContract(assets) {
  return {
    label: '规划单源采集',
    instructions:
      '此阶段尚无证据，直接用 knowledge_submit 提交采集计划，无需调用 knowledge_explore。自主决定读取资产的顺序与画像策略。返回 {"capture":[{"asset":"目录中的完整名称","sample":100,"window":"ends"}]}。每个目录项一次。sample 为 1 至 200，window 为 prefix 或 ends。动态来源必须清点全部结构，所有字段需有基础画像。',
    parse(value) {
      check(
        list(value?.capture, assets.length) &&
          new Set(value.capture.map((x) => x.asset)).size === assets.length,
        '采集范围未覆盖',
      )
      return {
        capture: value.capture.map(({ asset, sample, window }) => {
          check(
            assets.includes(asset) &&
              Number.isInteger(sample) &&
              sample >= 1 &&
              sample <= 200 &&
              ['ends', 'prefix'].includes(window),
            '无效采集范围或采样策略',
          )
          return { asset, sample, window }
        }),
      }
    },
  }
}

const planningGuide = `
主控只规划，不直接测量。只用 index、read、registry、workspace、obligations、claims、receipts、failures 读取资料。不要调用 request 或 draft。用 knowledge_submit 提交任务，由宿主执行。优先提交一小组最有区分力的测量，后续多轮按反馈补齐。不要为每个字段重复测量。
sourceNames 中 domain=false 时禁止提交 domain 或猜测原值，跨源比较仅限全局编译中本次选定的来源。不能测的事项单独说明权限或工具限制。字段路径使用画像中的 path，不附加库表名。每个端点 ref 必须在当前任务 refs 内。
presence 和获准的 domain 都是单列检查，每项只有 left，如 {"op":"presence","left":{"ref":"画像ID","keys":["字段"]}}。多列请分别提出。
单端计数、分组或金额合计用 summarize，只填 left。amount 必须是 {"field":"金额列","scale":2}，无金额时省略。仅 measure 使用左右两端，如 {"op":"measure","left":{"ref":"甲","keys":["外键"]},"right":{"ref":"乙","keys":["主键"]}}，复合键依次对应。比较两个表不能用 equation 或 balance。
MySQL 同行加法 equation 用 left.keys=[总数,加数一,加数二]，相邻流水 balance 用 left.keys=[分组,顺序,变动,余额]，两者都不能带 right。只有需要时才提交这些计划。
`

export function planningContract(refs, profiles, obligations = [], approved = new Set(), sources = []) {
  return {
    label: '业务理解与探索调度',
    instructions:
      instructions +
      planningGuide +
      ' 可用 knowledge_explore 的 workspace 动作按 offset 翻阅全部未决项、争议和重点字段，obligations 翻阅继承待办。 返回 {"summary":"当前工作假设及变化","priority":[{"ref":"资产ID","path":"需独立核验的字段","reason":"重要性"}],"tasks":[{"refs":["资产ID"],"goal":"需要解释的业务环节","falsifier":"反例","plans":[]}],"unknown":[{"ref":"资产ID","reason":"原因","reopen":"重查条件","kind":"material"}]}。在形成主张前也要登记重点字段，不能因验证失败而遗漏。每轮只报新增重点，最多 128 项。可用 prerequisites 指定已审前提 ID 数组，priority 指定 0 至 9 的优先级（高者优先），alternatives 提供竞争解释数组。前提尚未产出时留到下一轮提出。每项任务最多 12 个资产、8 个测量，允许无测量的语义探索。plans 中每项为 {op,left,right?}，op 可为 presence、domain、summarize、measure、array、arrayKey、equation、balance、arrayCheck。每次测量独立观测，不同测量和跨源时间可能略有偏差。arrayCheck 逐份文档核对父字段与单层数组的子字段，left={ref,keys:[父字段,完整子路径],expand:数组路径,reducer:sum 或 minTime 或 maxTime 或 allEqual}。端点用 {ref,keys,filter?,expand?,amount?}，数组使用 expand 父路径与 keys 完整子路径。unknown 的 kind 为 material、tool、permission 或 conflict。通过 action=obligations 分页处理每个遗留任务。资料所限时 unknown 同时指定 obligation 为对应任务 id。审阅返修先判断缺少证据还是仅需改写。无新增信息时 tasks 为空。',
    // Keep invalid proposals out of both the execution queue and the
    // persisted draft. Corrections can address only the rejected slots.
    inspect(value, saved) {
      let draft
      if (saved && (value?.fixes || value?.acceptValid === true)) {
        const pending = new Set(saved.errors.map((x) => x.path))
        draft = structuredClone(saved.result)
        check(list(value.fixes ?? [], pending.size), '修正数量超限')
        for (const { path, plan } of value.fixes ?? []) {
          check(pending.delete(path), '只能修正已列出的错误位置，不能重复')
          const [, i, j] = path.match(/^tasks\[(\d+)\]\.plans\[(\d+)\]$/)
          draft.tasks[i].plans[j] = plan
        }
      } else {
        check(
          list(value?.tasks, 32) && value.tasks.every((t) => list(t?.plans, 8)),
          '每轮最多 32 个任务，每个任务需要 plans 数组且最多 8 项',
        )
        // Validate the envelope, asset boundaries and dependencies strictly.
        draft = this.parse({ ...value, tasks: value.tasks.map((t) => ({ ...t, plans: [] })) })
        draft.tasks.forEach((t, i) => {
          t.plans = value.tasks[i].plans.slice()
        })
      }
      const errors = []
      for (const [i, t] of draft.tasks.entries())
        for (const [j, p] of t.plans.entries()) {
          const path = 'tasks[' + i + '].plans[' + j + ']'
          try {
            if (p == null && saved) {
              const old = saved.errors.find((e) => e.path === path)
              if (old) {
                errors.push(old)
                continue
              }
            }
            validatePlan(p)
            check(
              [p.left, p.right].filter(Boolean).every((end) => t.refs.includes(end.ref)),
              '端点 ref 必须在本项 refs 内',
            )
            if (p.op === 'domain' && sources.length)
              check(
                sources.some((b) => b.id === profiles.get(p.left.ref)?.owner && b.domain === true),
                '该来源未授权 domain，禁止探测原值',
              )
          } catch (e) {
            t.plans[j] = null
            errors.push({ path, task: i, reason: e.message })
          }
        }
      const valid = this.parse({
        ...draft,
        tasks: draft.tasks.map((t) => ({ ...t, plans: t.plans.filter(Boolean) })),
      })
      return { draft, errors, valid }
    },
    parse(value) {
      check(list(value?.tasks, 32) && list(value.unknown, 64), 'invalid plan')
      const summary = note(value.summary, 1200)
      return {
        summary,
        priority: (() => {
          const items = value.priority ?? []
          check(list(items, 128), 'invalid priorities')
          return items.map(({ ref, path, reason }) => {
            check(
              refs.has(ref) && profiles?.get(ref)?.data.fields?.some((f) => f.path === path),
              'unknown priority field',
            )
            return { ref, path, reason: note(reason) }
          })
        })(),
        tasks: value.tasks.map((t) => {
          check(
            list(t.refs, 12) && t.refs.length && t.refs.every((r) => refs.has(r)) && list(t.plans, 8),
            'invalid scope',
          )
          const plans = t.plans.map((p) => {
            validatePlan(p)
            check(
              [p.left, p.right].filter(Boolean).every((e) => t.refs.includes(e.ref)),
              'plan outside mission',
            )
            return p
          })
          const { prerequisites = [], priority = 0, alternatives = [] } = t
          check(
            list(prerequisites, 24) && prerequisites.every((id) => approved.has(id)),
            '任务前提尚未独立复核',
          )
          check(
            Number.isInteger(priority) && priority >= 0 && priority <= 9 && list(alternatives, 6),
            '无效任务优先级或竞争解释',
          )
          return {
            prerequisites: [...new Set(prerequisites)],
            priority,
            alternatives: alternatives.map((x) => note(x)),
            refs: [...new Set(t.refs)],
            goal: note(t.goal),
            falsifier: note(t.falsifier),
            plans,
          }
        }),
        unknown: value.unknown.map(({ ref, reason, reopen, kind, obligation }) => {
          check(
            refs.has(ref) && ['material', 'tool', 'permission', 'conflict'].includes(kind),
            'invalid unknown',
          )
          check(
            !obligation || obligations.some((o) => o.id === obligation && o.refs.includes(ref)),
            '未知任务',
          )
          return { ref, reason: note(reason), reopen: note(reopen), kind, obligation }
        }),
      }
    },
  }
}

// An outline is a selection of approved references. Its labels are only
// writing instructions and never enter the published graph or answer context.
export async function planOverview(members, ask, revisionRequests) {
  const options = members.filter(
    (c) => c.statement.nature !== 'inferred' && (!c.statement.fact || c.interpreted),
  )
  if (options.length < 2) return []
  const result = []
  const key = (c) => c.statement.concept?.area ?? c.objectModel.domain?.area ?? ''
  options.sort((a, b) => key(a).localeCompare(key(b)) || a.entity.localeCompare(b.entity))
  for (let n = 0; n < options.length; n += 64) {
    const batch = options.slice(n, n + 64)
    const ids = new Set(batch.map((c) => c.id))
    const contract = {
      label: '规划整库业务叙述',
      instructions:
        '围绕已经核准的业务对象、过程和例外安排连贯的阅读顺序。识别相互依赖的事实、跨源协作及不可推导的边界。保留独立来源的独立性。只选择可共同解释同一问题的依据，禁止补写事实。返回 {"chapters":[{"focus":"写作侧重点","refs":["主张ID"]}]}。每章 2 至 24 条已审主张。独立不适合串联的材料留在原页。',
      parse(value) {
        check(list(value?.chapters, 16), '缺少章节计划')
        return {
          chapters: value.chapters.map(({ focus, refs }) => {
            check(
              list(refs, 24) &&
                refs.length > 1 &&
                new Set(refs).size === refs.length &&
                refs.every((x) => ids.has(x)),
              '章节引用无效',
            )
            return { focus: note(focus, 160), refs }
          }),
        }
      },
    }
    const items = batch.map((c) => ({
      id: c.id,
      entity: c.entity,
      role: c.objectModel.role,
      area: key(c),
      grain: c.objectModel.domain.grain,
      title: c.objectModel.name,
      statement: c.statement.text.slice(0, 280),
      dependencies: c.statement.dependsOn,
      sources: [...new Set(c.objectModel.mappings.map((x) => x.source))],
    }))
    const response = contract.parse(await ask('outline', { contract, items, revisionRequests }))
    result.push(...response.chapters)
  }
  return result
}

export function auditContract(ids) {
  return {
    label: '独立整版审阅',
    instructions:
      '你没有参与规划与写作。rejectedPlans 仅代表被拒绝的计划，核查相应结论是否有其他有效依据，缺证时报告受影响项。逐项检查覆盖、真实正文、字段粒度、方向、限制、证据、跨章节推导和未纳入的资产。授权材料无法区分的解释允许明确保留未知。遗漏补写、技术受阻和危险用法必须分别报告。只返回 {"checked":["逐项 ID"],"issues":[{"id":"受影响条目","kind":"unsafe 或 omission 或 blocked","reason":"具体原因","purpose":"lookup 或 aggregate 或 identity 或 attribution，可省略"}]}。',
    parse(value) {
      check(
        list(value?.checked, ids.size) &&
          value.checked.every((x) => ids.has(x)) &&
          new Set(value.checked).size === ids.size &&
          list(value.issues, 64),
        '审阅范围未覆盖',
      )
      return {
        checked: value.checked,
        issues: value.issues.map(({ id, kind, reason, purpose }) => {
          check(
            ids.has(id) &&
              ['unsafe', 'omission', 'blocked'].includes(kind) &&
              (!purpose || ['lookup', 'aggregate', 'identity', 'attribution'].includes(purpose)),
            'invalid issue',
          )
          return { id, kind, reason: note(reason), purpose }
        }),
      }
    },
  }
}

export function planKey(plan) {
  const sorted = (v) =>
    Array.isArray(v)
      ? v.map(sorted)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sorted(v[k])]),
          )
        : v
  return digest(sorted(plan))
}

// Planning memory is untrusted. Workers get only the current mission.
// Reviewers never inherit the planner's prompt, hypotheses or previous votes.
export async function direct({
  run,
  ask,
  evidence,
  discovery,
  known,
  save,
  executeRequest,
  obligations = [],
  sources = [],
}) {
  const refs = new Set(discovery.map((x) => x.id))
  const state = (run.understanding ??= { seen: [], rounds: [], queue: [], covered: [], unknown: [] })
  const catalog = discovery.map(({ id, asset, owner, changed }) => ({ id, asset, owner, changed }))
  const inputs = [...evidence.keys()]
  const eligible = new Set(known.filter((c) => c.statement.nature !== 'inferred').map((c) => c.id))
  const contract = planningContract(refs, evidence, obligations, eligible, sources)
  closeIssues(state, known)
  const prior = state.rounds.at(-1)
  const packet = {
    contract,
    catalog: catalog.slice(0, 48),
    unseen: catalog.filter((x) => !state.covered.includes(x.id)).slice(0, 48),
    workspace: prior?.summary,
    rejectedPlans: state.rejectedPlans?.slice(-12),
    revisionRequests: run.repairs?.at(-1)?.issues,
    obligations: obligations.slice(0, 32),
    obligationCount: obligations.length,
    disputes: [...(run.gaps ?? []), ...(run.queue?.disputes ?? [])]
      .slice(-12)
      .map(({ ref, reason, task }) => ({ ref, reason, task })),
    closed: state.closed.slice(-12).map((x) => x.id),
    priority: state.priority?.slice(-32).map(({ ref, path }) => ({ ref, path })),
    unknown: state.unknown.slice(0, 16),
    unknownCount: state.unknown.length,
    disputesCount: (run.queue?.disputes?.length ?? 0) + (run.gaps?.length ?? 0),
    recent: state.results?.slice(-20),
    known: known
      .filter((c) => c.statement.nature !== 'inferred')
      .slice(-32)
      .map((c) => ({
        id: c.id,
        entity: c.entity,
        anchor: c.objectModel.anchor,
        text: c.statement.text.slice(0, 240),
      })),
    revision: digest([run.manifest, inputs, state.rounds.length]),
  }
  const progress = planKey([
    inputs.slice().sort(),
    known.map((c) => c.id).sort(),
    state.covered.slice().sort(),
    state.closed.map((x) => x.id),
    run.repairs?.at(-1)?.fingerprint,
  ])
  if (
    !state.dispatch &&
    state.rounds.slice(-2).length === 2 &&
    state.rounds.slice(-2).every((r) => r.progress === progress)
  ) {
    state.stalled = true
    state.done = true
    run.gaps.push({ reason: '连续两轮未增加证据、已审解释或覆盖范围，需调整探索路径' })
    await save()
    return []
  }
  if (!state.dispatch) {
    const answer = await ask('control', packet)
    const result = contract.parse(answer)
    for (const issue of answer.planErrors ?? []) {
      const task = result.tasks[issue.task]
      if (!task) continue
      task.rejectedPlans ??= []
      task.rejectedPlans.push({ path: issue.path, reason: issue.reason })
      state.rejectedPlans ??= []
      state.rejectedPlans.push({
        refs: task.refs,
        path: issue.path,
        reason: issue.reason,
        round: state.rounds.length + 1,
      })
    }
    state.dispatch = { result, inputs, progress, receipts: [] }
    await save()
  }
  const dispatch = state.dispatch
  const result = dispatch.result
  state.priority = [
    ...new Map(
      [...(state.priority ?? []), ...result.priority].map((x) => [JSON.stringify([x.ref, x.path]), x]),
    ).values(),
  ]
  const queue = []
  const dedup = new Map(dispatch.receipts)
  const seen = new Set(state.seen)
  for (const t of [...result.tasks].sort((a, b) => b.priority - a.priority)) {
    check(
      t.prerequisites.every((id) => eligible.has(id)),
      '任务前提已失效，需重新规划',
    )
    const key = planKey([
      run.manifest,
      [...t.refs].sort(),
      [...t.prerequisites].sort(),
      t.alternatives,
      t.plans.map(planKey).sort(),
      t.plans.length ? null : t.goal,
      t.plans.length
        ? null
        : dispatch.inputs.filter((id) => evidence.get(id)?.deps?.some((d) => t.refs.includes(d))),
    ])
    if (seen.has(key)) continue
    const receipts = []
    for (const plan of t.plans) {
      const signature = planKey(plan)
      if (!dedup.has(signature)) {
        const r = await executeRequest({ plan }, 'control')
        const receipt = { id: r.id, op: plan.op, status: r.status ?? 'measured', reason: r.reason }
        dedup.set(signature, receipt)
        dispatch.receipts.push([signature, receipt])
        await save()
      }
      receipts.push(dedup.get(signature))
    }
    queue.push({
      key,
      prerequisites: t.prerequisites,
      priority: t.priority,
      alternatives: t.alternatives,
      refs: t.refs,
      goal: t.goal,
      rejectedPlans: t.rejectedPlans,
      falsifier: t.falsifier,
      receipts,
    })
    seen.add(key)
  }
  state.seen = [...seen]
  delete state.dispatch
  // A new task on the same asset does not resolve its other unknowns.
  registerIssues(state, result.unknown, run.owner)
  state.queue = queue
  state.results = queue.flatMap((t) => t.receipts)
  state.rounds.push({
    summary: result.summary,
    progress: dispatch.progress,
    inputs: digest(dispatch.inputs),
    issued: queue.length,
    tasks: queue.map((t) => t.key),
  })
  const missing = catalog.filter(
    (x) => !state.covered.includes(x.id) && !queue.some((t) => t.refs.includes(x.id)),
  )
  if (!queue.length) for (const x of missing) run.gaps.push({ ref: x.id, reason: '主控尚未安排分析' })
  state.stalled = !queue.length && (missing.length > 0 || result.tasks.length > 0)
  state.done = !queue.length
  await save()
  return queue
}
