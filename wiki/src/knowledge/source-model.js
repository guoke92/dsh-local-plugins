import { reviewedTopics } from './understanding.js'
import { measurementDetails, usageRule } from './edition.js'
import { physicalAsset, ontologyGraph, explainsAsset, definesObject, claimSection } from './ontology-graph.js'
import { addressesFocus, objectWorkspace, objectBrief } from './object-workspace.js'
import { check } from '@local/contracts'
import { digest } from './database.js'
import { coverage } from './coverage.js'
import { redact } from './evidence.js'

export const sourceGuide = `先从结构和数据中识别候选业务对象与事件，区分不同记录粒度，探索其身份、属性、相互作用和业务过程。单表可能承载多个对象，多个资产也可能描述同一对象。先给出可验证的对象边界，针对对象缺失的知识发起任务，收到证据及复核反馈后继续补充、修正或提出拆分合并。业务主题可以贯穿多个对象。
ontology 是已审对象摘要，workspace 可分页查阅全部对象，registry 查具体修订。对象探索任务带 focus。新假设用 focus:{ref:"锚点画像ID",objectKey:"本次候选标识",name:"暂定名称",role:"entity/event/process/state/rule/metric/dimension/enum/mapping 中选一",grain:"一条记录的含义",keys:["待验证的身份路径，可省略"]}。已有对象用 focus:{ref:"锚点画像ID",claim:"已审对象修订ID"}，在后续任务丰富属性、规则与关系，勿重复建对象。纯结构侦查和尚不确定归属的探索可以不带 focus。候选身份与假设不具有事实效力。
你持续建立和修正整个单源的业务理解。读取结构、约束、注释、字段画像和已有回执，发现实体身份、事件、状态、时序、计算和条件依赖。调查关联放大、遗漏、冲突和例外。提出竞争解释和可证伪假设，优先区分会改变数据使用方式的解释。可按业务关联合并任务，证据已够时用空 plans 综合。不要给普通统计逐条派工。工作区的假设和已审推断保留其性质，不得升级为定义。
沿业务职责和过程组织模块，围绕已登记的对象与映射安排章节及后续探索。复用 ontology 中已审的 modules 和章节路径。检查章节之间缺失的关系、身份和规则，归属缺少依据时留待核实。
先明确每项资产由什么对象承载，给出具备 concept、粒度和映射的独立对象定义。属性测量或引用其他表不能单独完成对象建档。后续补充应沿用已确认身份。表、集合、字段、数组及元素是已有物理本体，画像 ref 与实际路径可定位。不要为它们逐一生成描述性业务主张。识别承载同一业务含义的不同记录和不同粒度，为业务对象提供最小准确映射。结合 catalog 中 unmappedPriority 与 businessObjects 补足未能定位的身份、属性、规则和例外。共同映射不证明对象相同，也不证明可以关联。
先看 catalog，按需 read 完整画像。obligations 是未完成的检查，按 offset 翻页。优先检查未解释资产、重点字段、异常和重要测量。workspace 有完整假设、未决事项与独立审查意见。已审对象用 registry、claims 获取。技术回执可以归类。对无法继续验证的项目，提交 dispositions:[{ids:["待办ID"],kind:"material|technical|refuted",reason:"具体证据边界",reopen:"重查条件",evidence:["证据ID"]}]。仅普通测量可标为 technical，反驳需要实际反例。独立确认后才生效。工具、预算、权限或复核失败不得标为资料不足。没有可执行事项时 tasks 为空，交给独立审查。`

const semantic = (c) =>
  !c.expired &&
  claimSection(c.statement, c.interpreted) !== 'technical' &&
  (!c.statement.fact || c.interpreted || c.statement.predicate === 'identifies')
const severe = (d) =>
  d.violations > 0 ||
  d.unknown > 0 ||
  d.joinRows > d.matchedLeft ||
  d.joinRows > d.matchedRight ||
  d.i < d.a ||
  d.i < d.b
const important = (e) =>
  ['measure', 'balance', 'equation', 'arrayCheck', 'analyze', 'arrayKey'].includes(e.plan.op) ||
  e.plan.left.keys.length > 1
const text = (s) => typeof s === 'string' && s.trim() && s.length <= 400 && redact(s) === s

export function sourceScope(run, sources) {
  return run.owner !== 'global' && sources.length === 1 && ['mysql', 'mongodb'].includes(sources[0].type)
}

export function assessSource(run, evidence, known) {
  const state = run.understanding ?? {}
  const latest = [...evidence.values()].filter((e) => !e.status && !(e.expires <= Date.now()))
  const active = new Set(latest.map((e) => e.id))
  const claims = known.filter((c) => semantic(c) && c.deps.every((id) => active.has(id)))
  const { fieldStatus } = coverage(
    latest,
    known.filter((c) => !c.expired && c.deps.every((id) => active.has(id))),
    state.priority,
  )
  const items = []
  function item(dimension, kind, ref, complete, extra = {}) {
    const id = digest([run.owner, kind, ref, extra.path, extra.receipt, extra.key])
    items.push({ id, dimension, kind, refs: [ref], state: complete ? 'explained' : 'pending', ...extra })
  }
  for (const row of run.coverage ?? []) {
    if (row.state === 'failed' || (row.ref && !active.has(row.ref)))
      item('structure', 'capture', row.ref ?? row.asset, false, {
        reason: row.reason ?? '本次画像已过期或缺失',
      })
  }
  for (const p of fieldStatus) {
    const data = evidence.get(p.ref).data
    const missing = p.fields.filter((f) => !f.basicComplete)
    item(
      'structure',
      'profile',
      p.ref,
      !missing.length &&
        data.basicComplete === true &&
        !(data.structure && !data.structure.complete) &&
        !data.details?.missing?.some((x) => /Unauthorized|DENIED/.test(x.reason)),
      {
        asset: p.asset,
        fields: p.fields.length,
        incomplete: missing.length,
        limitations: data.details?.missing ?? [],
        variants: data.structure?.structural?.length ?? 0,
      },
    )
    const anchors = claims.filter((c) => explainsAsset(c, p.ref))
    item('semantic', 'asset', p.ref, anchors.length > 0, { asset: p.asset, claims: anchors.map((c) => c.id) })
    for (const f of p.fields)
      if (f.priority)
        item('semantic', 'priority', p.ref, f.hypothesisVerified, {
          path: f.path,
          receipts: f.receipts.map((r) => r.id),
          reason: state.priority?.find((i) => i.ref === p.ref && i.path === f.path)?.reason,
        })
  }
  for (const e of latest.filter((e) => e.plan)) {
    const d = e.data,
      p = e.plan
    const links = claims.filter(
      (c) =>
        c.statement.refs.includes(e.id) &&
        (c.statement.measure === e.id ||
          c.statement.fact?.ref === e.id ||
          c.statement.calculation?.ref === e.id ||
          ((['rule', 'event', 'process', 'state', 'mapping', 'metric'].includes(c.statement.type) ||
            c.statement.predicate !== 'describes') &&
            c.objectModel.mappings.some((m) =>
              [p.left, p.right].some(
                (end) => end?.ref === m.ref && end.keys.some((k) => m.paths.includes(k)),
              ),
            ))),
    )
    const needed = important(e) || severe(d)
    item('analysis', 'measurement', p.left.ref, !!links.length && !d.truncated, {
      refs: [p.left.ref, ...(p.right ? [p.right.ref] : [])],
      receipt: e.id,
      op: p.op,
      keys: p.left.keys,
      anomaly: severe(d),
      claims: links.map((c) => c.id),
      ...(needed || links.length ? {} : { state: 'technical' }),
    })
  }
  const failedTasks = new Set()
  for (const task of Object.values(state.tasks ?? {})) {
    const measured = task.receipts.filter((r) => r.status === 'measured').map((r) => r.id)
    if (!task.focus && !measured.length && !task.alternatives?.length && !task.receipts.length) continue
    const referenced = claims
      .filter((c) => addressesFocus(c, task))
      .filter((c) =>
        measured.length
          ? measured.some((id) => c.statement.refs.includes(id))
          : !task.receipts.length && task.refs.some((id) => c.statement.refs.includes(id)),
      )
    if (task.receipts.length && !measured.length) {
      failedTasks.add(task.key)
      const closed = state.closed?.find((x) => x.id === task.key)
      const replacement = claims.find(
        (c) =>
          c.id === closed?.claim &&
          task.refs.every((ref) => c.deps.includes(ref)) &&
          c.statement.refs.some((id) => evidence.get(id)?.plan && evidence.get(id).data.checked !== 0),
      )
      if (replacement && addressesFocus(replacement, task)) referenced.push(replacement)
    }
    item('understanding', 'hypothesis', task.refs[0], referenced.length > 0, {
      key: task.key,
      ...(task.receipts.length && !measured.length
        ? { restriction: 'tool', reason: '本项测量未成功，需补证' }
        : {}),
      goal: task.goal,
      focus: task.focus,
      refs: task.refs,
      receipts: measured,
      claims: referenced.map((c) => c.id),
    })
  }
  for (const u of state.unknown ?? []) {
    if (failedTasks.has(u.id)) continue
    const x = { key: u.id, reason: u.reason, restriction: u.kind, reopen: u.reopen }
    item('understanding', 'unknown', u.ref, false, x)
    if (u.kind === 'material' && u.reason && u.reopen && active.has(u.ref)) {
      state.dispositions ??= {}
      state.dispositions[items.at(-1).id] ??= {
        kind: 'material',
        reason: u.reason,
        reopen: u.reopen,
        evidence: [u.ref],
      }
    }
  }
  for (const conflict of claims.filter((c) => c.statement.predicate === 'conflictsWith'))
    item('understanding', 'conflict', conflict.objectModel.anchor, false, {
      key: conflict.id,
      restriction: 'conflict',
      reason: conflict.statement.text,
    })
  for (const issue of state.auditIssues ?? [])
    item('understanding', 'omission', issue.ref, false, {
      key: issue.id,
      reason: issue.reason,
      kind: 'omission',
      auditKind: issue.kind,
    })
  for (const x of items) {
    const decision = state.dispositions?.[x.id]
    if (decision && x.state === 'pending' && decision.evidence.every((id) => active.has(id))) {
      x.disposition = decision
      if (decision.reviewed) x.state = decision.kind
    }
  }
  const dimensions = {}
  for (const d of ['structure', 'semantic', 'analysis', 'understanding']) {
    const xs = items.filter((x) => x.dimension === d)
    dimensions[d] = {
      total: xs.length,
      pending: xs.filter((x) => x.state === 'pending').length,
      material: xs.filter((x) => x.state === 'material').length,
      explained: xs.filter((x) => x.state === 'explained').length,
      technical: xs.filter((x) => x.state === 'technical').length,
      refuted: xs.filter((x) => x.state === 'refuted').length,
    }
  }
  return {
    dimensions,
    items,
    fieldStatus,
    ontology: objectWorkspace(claims, evidence),
    pending: items.filter((x) => x.state === 'pending'),
  }
}

export function dispositions(input, items, evidence) {
  check(Array.isArray(input) && input.length <= 64, 'invalid dispositions')
  const results = {}
  for (const d of input) {
    check(
      ['material', 'technical', 'refuted'].includes(d.kind) &&
        text(d.reason) &&
        text(d.reopen) &&
        Array.isArray(d.ids) &&
        d.ids.length > 0 &&
        d.ids.length <= 64 &&
        Array.isArray(d.evidence) &&
        d.evidence.length > 0 &&
        d.evidence.length <= 32 &&
        d.evidence.every((id) => evidence.has(id) && !evidence.get(id).status),
      '处置需要证据、原因和重新验证条件',
    )
    for (const id of d.ids) {
      const x = items.find((i) => i.id === id)
      check(
        x &&
          x.dimension !== 'structure' &&
          (!x.restriction || x.restriction === 'material') &&
          !Object.hasOwn(results, id),
        '不能用资料不足关闭技术问题',
      )
      check(
        x.refs.every((ref) => d.evidence.some((k) => k === ref || evidence.get(k).deps?.includes(ref))) &&
          (!x.receipt || d.evidence.includes(x.receipt)),
        '处置证据与任务无关',
      )
      if (d.kind === 'technical')
        check(
          x.kind === 'measurement' &&
            !x.anomaly &&
            !['analyze', 'balance', 'equation', 'arrayCheck'].includes(x.op),
          '只能归类普通测量',
        )
      if (d.kind === 'refuted')
        check(
          ['measurement', 'hypothesis'].includes(x.kind) &&
            d.evidence.some(
              (k) => [x.receipt, ...(x.receipts ?? [])].includes(k) && evidence.get(k).data.violations > 0,
            ),
          '反驳缺少反例',
        )
      results[id] = { kind: d.kind, evidence: d.evidence, reason: d.reason, reopen: d.reopen }
    }
  }
  return results
}

export async function auditSource(run, assessment, known, ask, save) {
  const state = run.understanding
  const model = known.filter(semantic).map((c) => ({
    id: c.id,
    subject: c.statement.subject,
    nature: c.statement.nature,
    role: c.statement.type,
    topics: reviewedTopics(c) ?? [{ title: c.statement.topic }],
    area: c.objectModel.domain?.area,
    text: c.statement.text.slice(0, 220),
    grain: c.statement.grain,
    refs: c.statement.refs,
  }))
  const ontology = (assessment.ontology ?? []).map(objectBrief)
  const inputs = assessment.items
  const auditId = digest([inputs, model, ontology])
  if (state.sourceAudit?.id !== auditId)
    state.sourceAudit = { id: auditId, cursor: 0, issues: [], complete: false }
  const audit = state.sourceAudit
  while (audit.cursor < inputs.length) {
    const items = inputs.slice(audit.cursor, audit.cursor + 24)
    while (items.length > 1 && Buffer.byteLength(JSON.stringify(items)) > 15000) items.pop()
    const contract = {
      label: '单源采集独立完整性审查',
      instructions:
        '从对象职责、粒度、身份、对象间关系与业务过程出发检查遗漏。检查模块路径是否割裂同一流程、是否遗漏跨章节的共同对象与条件。检查是否把同一张表的多个角色混为一体，是否有同一对象散落在多个主题，核对概念性结论是否仅复述测量。通过 registry 查阅对象修订。独立检查整个来源的结构、语义、分析及认知遗漏。用 index、read、receipts、claims、failures、obligations 按需核对证据、反例、未采用结果。注意未被主控选中的结构和业务角色。逐项判断处置理由和重查条件。checked 中无 issues 即确认该项处置。无法确认的项目必须指出具体遗漏和下一步。不得把统计关联视为业务定义。返回 {checked:[本批全部id],issues:[{id,kind:"omission"|"blocked",reason:"待查项及反证方法"}]}。',
      parse(x) {
        check(
          Array.isArray(x?.checked) &&
            x.checked.length === items.length &&
            items.every((t) => x.checked.includes(t.id)) &&
            Array.isArray(x.issues) &&
            x.issues.length <= 48 &&
            x.issues.every(
              (i) =>
                items.some((t) => t.id === i.id) &&
                ['omission', 'blocked', 'unsafe'].includes(i.kind) &&
                text(i.reason),
            ),
          '遗漏审查缺少处置',
        )
        return { checked: x.checked, issues: x.issues.map(({ id, kind, reason }) => ({ id, kind, reason })) }
      },
    }
    const reply = contract.parse(
      await ask('audit', {
        contract,
        sourceAssessment: true,
        items,
        dimensions: assessment.dimensions,
        ontology: ontology.filter((o) => items.some((x) => x.refs?.includes(o.ref))).slice(0, 20),
        subjects: model
          .filter((c) =>
            items.some((x) => x.claims?.includes(c.id) || x.refs.some((id) => c.refs.includes(id))),
          )
          .slice(0, 24),
        subjectCount: model.length,
        total: inputs.length,
        offset: audit.cursor,
      }),
    )
    audit.issues.push(...reply.issues)
    audit.cursor += items.length
    await save()
  }
  state.auditIssues = audit.issues.map((issue) => {
    const target = inputs.find((x) => x.id === issue.id)
    return { ...issue, id: target.key ?? target.id, ref: target.refs[0] }
  })
  state.auditInput = digest([known.map((c) => c.id), inputs.filter((i) => i.receipt).map((i) => i.receipt)])
  for (const x of inputs)
    if (x.disposition) {
      if (audit.issues.some((i) => i.id === x.id)) delete state.dispositions[x.id]
      else x.disposition.reviewed = true
    }
  audit.complete = true
  return !audit.issues.length
}

// A typed, independent projection of approved claims. Plans and raw profiles stay in immutable evidence.
export function sourceModel(run, evidence, members, endpoints = {}) {
  const current = assessSource(run, evidence, members)
  // Apply the same observation boundary to the graph, structured assertions
  // and measurement links. Unavailable inputs must not leave a live rule.
  const observed = new Map([...evidence].filter(([, e]) => !e.status && !(e.expires <= Date.now())))
  const live = members.filter((c) => !c.expired && c.deps.every((id) => observed.has(id)))
  const profiles = new Map(
    [...observed.values()].filter((e) => e.data.kind === 'profile').map((e) => [e.id, physicalAsset(e)]),
  )
  const comparisons = []
  for (const e of observed.values()) {
    if (!e.plan || !(e.deps ?? []).every((id) => observed.has(id))) continue
    if (e.data.kind === 'measure') {
      const comparison = usageRule(e, observed)
      if (comparison) comparisons.push(comparison)
    }
    if (e.data.kind === 'domain') {
      const detail = measurementDetails(e)
      const field = detail && profiles.get(e.plan.left.ref)?.fields.find((f) => f.path === detail.field)
      if (field) (field.checks ??= []).push({ kind: 'domain', ref: e.id, values: detail.values })
    }
  }
  const entities = live.filter(semantic).map((c) => {
    const s = c.statement,
      m = c.objectModel
    const records = s.refs.map((id) => observed.get(id)).filter((e) => e?.plan)
    const relation = records.find(
      (e) => e.data.kind === 'measure' && (e.id === s.measure || e.id === s.fact?.ref) && e.plan.right,
    )
    const primaryReceipt = s.fact?.ref ?? s.calculation?.ref ?? s.measure
    const rules = records
      .filter((e) => (primaryReceipt ? e.id === primaryReceipt : s.type === 'rule'))
      .filter(
        (e) =>
          ['balance', 'equation', 'arrayCheck'].includes(e.plan.op) ||
          (e.plan.op === 'analyze' && e.plan.steps.at(-1).op === 'verify'),
      )
    return {
      id: c.id,
      subject: c.entity,
      name: s.subject,
      kind: s.type,
      predicate: s.predicate,
      nature: s.nature,
      meaning: s.text,
      topics: reviewedTopics(c) ?? [{ title: s.topic }],
      identity: m.domain,
      attributes: m.mappings,
      grain: s.grain ?? m.domain?.grain,
      scope: s.scope,
      time: s.time,
      exceptions: s.exceptions,
      prerequisites: s.dependsOn,
      process: s.process,
      decisionRef: c.revisions?.decision,
      evidenceRefs: s.refs,
      alternatives: s.alternative,
      falsifier: s.falsifier,
      unit: s.unit,
      formula: s.formula,
      scopeConditions: s.concept?.condition,
      sourceClaim: s.sourceClaim,
      targetClaim: s.targetClaim,
      usage: { purposes: c.purposes, guidance: c.guidance, conditions: s.concept?.condition },
      relationship: relation && {
        source: s.left ?? relation.plan.left.ref,
        target: s.right ?? relation.plan.right.ref,
        targetEntity: endpoints[c.id]?.entity,
        mapping: relation.plan.left.keys.map((field, i) => [field, relation.plan.right.keys[i]]),
        cardinality: [relation.data.left, relation.data.right].map((x) =>
          x?.max === 1 ? 'one' : x?.max > 1 ? 'many' : 'unknown',
        ),
        observed: relation.id,
        endpoints: [relation.plan.left, relation.plan.right],
        effect: {
          matchedLeft: relation.data.matchedLeft,
          matchedRight: relation.data.matchedRight,
          intersection: relation.data.i,
          joinRows: relation.data.joinRows,
        },
      },
      rules: rules.map((e) => ({
        receipt: e.id,
        expression: e.plan.steps ?? { op: e.plan.op, ...e.plan.left },
        validation: {
          population: e.data.rows,
          eligible: e.data.checked,
          matched: e.data.checked - e.data.violations,
          violations: e.data.violations,
          unknown: e.data.unknown,
          filtered: e.data.filtered ?? 0,
        },
      })),
    }
  })
  // A claim is an assertion about a subject. Preserve each assertion's own
  // scope and decision instead of unioning permissions across the subject.
  const models = new Map(current.ontology.map((o) => [o.entity, o]))
  const objects = new Map()
  for (const item of entities) {
    if (!models.has(item.subject)) continue
    const object = objects.get(item.subject) ?? {
      id: item.subject,
      claims: [],
      relationships: [],
      rules: [],
      processes: [],
    }
    object.claims.push(item.id)
    if (item.relationship) object.relationships.push(item.id)
    if (item.rules.length) object.rules.push(item.id)
    if (item.process) object.processes.push(item.id)
    objects.set(item.subject, object)
  }
  const state = run.understanding ?? {}
  return {
    version: 2,
    ontology: ontologyGraph(
      [...profiles.values()],
      live.map((c) => ({
        id: c.id,
        definesObject: definesObject(c),
        entity: c.entity,
        model: c.objectModel,
        owner: c.owner,
        nature: c.statement.nature,
        section: claimSection(c.statement, c.interpreted),
        predicate: c.statement.predicate,
        target: endpoints[c.id]?.entity,
      })),
      comparisons,
    ),
    comparisons,
    objects: [...objects.values()].map((o) => ({ ...o, model: models.get(o.id) })),
    assets: [...observed.values()].filter((e) => !e.plan).map((e) => ({ ref: e.id, asset: e.asset })),
    entities,
    dimensions: current.dimensions,
    items: current.items,
    fieldStatus: current.fieldStatus,
    audit: state.sourceAudit,
    complete: !!(
      current.fieldStatus.length > 0 &&
      state.done &&
      state.sourceAudit?.complete &&
      !state.sourceAudit.issues.length &&
      !state.stalled &&
      !current.pending.length &&
      !run.incomplete
    ),
    hypotheses: Object.values(state.tasks ?? {}).map(
      ({ key, goal, refs, focus, falsifier, alternatives, receipts, state: taskState }) => ({
        focus,
        key,
        goal,
        refs,
        falsifier,
        alternatives,
        receipts,
        state: current.items.find((i) => i.kind === 'hypothesis' && i.key === key)?.state ?? taskState,
      }),
    ),
    unknown: state.unknown,
    history: state.rounds?.map(({ issued, tasks, inputs, summary }) => ({
      issued,
      tasks,
      inputs,
      workingHypothesis: summary,
    })),
    repeatedMeasurements: run.repeatedMeasurements ?? 0,
  }
}
