import { objectWorkspace, objectBrief } from './object-workspace.js'
import { collectionSignals } from './controller.js'
import { verifyTargets, validateInterpretation } from './assertions.js'
import { prepareCandidate } from './candidates.js'
import { reviewEvidence, draftPage, receiptPage, readPage, limitList } from './packets.js'
import { check, KNOWLEDGE_VERSION } from '@local/contracts'
import { record, digest, PROMPT_VERSION } from './database.js'
import { GLOBAL, uniq } from './publication.js'
import { failure, log } from './audit.js'

export function agentSession({
  db,
  run,
  job,
  save,
  sources,
  valid,
  reason,
  evidence,
  priorClaims,
  discovery,
  signals,
  candidates,
  failed,
  executeRequest,
}) {
  const { owner } = run
  const global = owner === GLOBAL
  const ask = async (stage, packet) => {
    const contract = packet.contract
    if (contract) {
      packet = { ...packet }
      delete packet.contract
    }
    const single = !global && ['mysql', 'mongodb'].includes(sources[0]?.type)
    const reviewView = single && stage === 'review' ? reviewEvidence(evidence, packet.claims) : evidence
    const reserve = reviewReserve(job, stage, single, candidates.length - (run.reviewProgress?.reviewed ?? 0))
    let batchActions = 0
    const reviewRefs =
      stage === 'review' ? new Set([packet.blind[0]?.id, ...packet.claims.flatMap((c) => c.refs)]) : new Set()
    const reviewPages = [...reviewRefs].reduce((n, id) => {
      const e = reviewView.get(id)
      return n + (e ? readPage(e, 0).total || 1 : 1)
    }, 0)
    const optionalPages = [...reviewRefs].reduce((n, id) => {
      const e = evidence.get(id)
      return n + (e && e !== reviewView.get(id) ? readPage(e, 0).total || 1 : 0)
    }, 0)
    const allowance =
      stage === 'repair'
        ? 6 + 4 * packet.requests.length
        : stage === 'review'
          ? Math.max(
              reviewPages + optionalPages + 6,
              Math.min(48, 8 + packet.claims.length * 3 + packet.blind.length),
            )
          : Infinity
    const explore = async (args) => {
      const toolStarted = Date.now()
      check(batchActions < allowance, '本批工具预算已用完，请立即提交已有结果和未核实原因')
      check(
        !job.signal.aborted && job.actions < job.budget.actions,
        '探索调用预算已耗尽，请提交已有结果，未核验项写入 gaps',
      )
      check(
        job.actions < job.budget.actions - reserve,
        '剩余调用已留给独立复核，立即 knowledge_submit，未完成项记入 gaps',
      )
      job.actions++
      batchActions++
      const lease = await db.get('lease', owner)
      check(lease?.rev === run.rev && lease.until > Date.now(), 'inactive lease')
      check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed')
      try {
        let result
        const offset = Number.isSafeInteger(args.offset) && args.offset > 0 ? args.offset : 0
        if (args.action === 'draft' && stage === 'review') {
          result = draftPage(packet, reviewView, failed, offset)
        } else if (args.action === 'failures') {
          const items = [...failed.values()].filter((x) => !args.ref || x.deps.includes(args.ref))
          result = { failures: limitList(items, offset, 20), total: items.length }
        } else if (args.action === 'receipts') {
          check(
            evidence.get(args.ref)?.data.kind === 'profile',
            'expected profile: receipts 只接受画像 ID，单份回执请使用 read',
          )
          result = receiptPage(
            [...evidence.values()].filter((e) => e.plan && e.deps.includes(args.ref)),
            offset,
          )
        } else if (args.action === 'index') result = limitList(discovery, offset, 40)
        else if (args.action === 'workspace') {
          check(stage === 'control', '工作区仅供当前主控查看')
          const current = run.understanding ?? {}
          result = limitList(
            [
              ...(single
                ? objectWorkspace(job.approved ?? priorClaims, evidence).map((o) => ({
                    object: objectBrief(o),
                  }))
                : []),
              ...(!global
                ? collectionSignals(
                    evidence,
                    job.approved ?? priorClaims,
                    current.covered ?? [],
                  ).unexplainedChecks.map((check) => ({ unexplainedCheck: check }))
                : []),
              ...Object.values(current.tasks ?? {}).map(
                ({ key, goal, falsifier, alternatives, refs, state, focus }) => ({
                  hypothesis: { key, goal, falsifier, alternatives, refs, state, focus },
                }),
              ),
              ...(current.auditIssues ?? []).map((omission) => ({ omission })),
              ...(current.unknown ?? []).map((issue) => ({ issue })),
              ...(current.priority ?? []).map((priority) => ({ priority })),
              ...[...(run.queue?.disputes ?? []), ...(run.gaps ?? [])].map(({ ref, reason, task }) => ({
                dispute: { ref, reason, task },
              })),
            ],
            offset,
            24,
          )
        } else if (args.action === 'obligations')
          result = limitList(
            (!global && ['control', 'audit', 'discover'].includes(stage)
              ? run.understanding?.pending
              : undefined) ??
              job.obligations ??
              [],
            offset,
            16,
          )
        else if (args.action === 'registry')
          result = limitList(
            (job.registry ?? []).filter(
              (x) => (!args.ref || x.ref === args.ref) && (!args.role || x.role === args.role),
            ),
            offset,
            24,
          )
        else if (args.action === 'claims')
          result = limitList(
            (job.approved ?? priorClaims).map(({ id, owner, entity, statement: s, objectModel: m }) => ({
              id,
              owner,
              entity: job.registry?.some((r) => r.claim === id) ? entity : undefined,
              statement: {
                subject: s.subject,
                text: s.text,
                scope: s.scope,
                predicate: s.predicate,
                nature: s.nature,
                refs: s.refs,
              },
              anchor: m?.anchor,
            })),
            offset,
          )
        else if (args.action === 'read') {
          const e = (args.role === 'full' ? evidence : reviewView).get(args.ref)
          if (e) result = readPage(e, offset)
          else {
            const receipt = [...failed.values()].find((f) => f.id === args.ref)
            check(receipt, 'unknown evidence，请用 index 或本批给出的完整 id 作为顶层 ref，不带前缀')
            result = {
              ...receipt,
              negativeReceipt: true,
              instruction: '这是失败记录，仅说明受阻原因，不可作为事实依据。',
            }
          }
        } else {
          check(!contract && stage !== 'review' && args.action === 'request', 'not permitted')
          result = await executeRequest(args, stage)
          if (Buffer.byteLength(JSON.stringify(result)) > 23000)
            result = { id: result.id, partial: true, action: 'read' }
        }
        check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed')
        job.inputBytes += Buffer.byteLength(JSON.stringify(result))
        await save([
          log(owner, args.action, {
            run: run.id,
            stage,
            ref: result.id ?? args.ref,
            refs: result.receipts?.map((e) => e.id),
            offset,
          }),
        ])
        return result
      } catch (e) {
        await save([
          log(owner, 'refused', {
            run: run.id,
            stage,
            op: args.plan?.op,
            ref: args.plan?.left?.ref,
            right: args.plan?.right?.ref,
            reason: failure(e),
          }),
        ])
        throw e
      } finally {
        job.toolMs += Date.now() - toolStarted
      }
    }
    check(
      !job.signal.aborted && (await Promise.all(sources.map(valid))).every(Boolean),
      'grant changed before model call',
    )
    const key = digest([KNOWLEDGE_VERSION, PROMPT_VERSION, stage, packet, priorClaims.map((c) => c.id)])
    const step = run.steps?.[key] && (await db.get('submission', run.steps[key]))
    if (
      step &&
      step.refs.every((id) => evidence.has(id)) &&
      (packet.claims ?? []).every((c) => c.refs.every((id) => evidence.has(id)))
    ) {
      job.reusedSubmissions = (job.reusedSubmissions ?? 0) + 1
      job.trace?.reuse()
      return step.output
    }
    check(
      job.actions < job.budget.actions - reserve,
      '本阶段调用预算已耗尽，已保存上个完成批次。可增加预算后恢复',
    )
    check(job.calls < job.budget.calls, '模型调用预算耗尽，已保存待办')
    if (['control', 'discover', 'repair'].includes(stage)) {
      const remaining = job.budget.calls - job.calls
      check(remaining >= (stage === 'control' ? 3 : 2), '保留复核预算，已保存待办')
    }
    let started
    let output
    try {
      const savedBatch =
        run.pendingBatch?.key === key && run.pendingBatch.read.every((id) => evidence.has(id))
          ? run.pendingBatch
          : null
      const input = {
        stage,
        contract,
        validateStage: async () => {
          const lease = await db.get('lease', owner)
          check(
            !job.signal.aborted &&
              lease?.rev === run.rev &&
              lease.until > Date.now() &&
              (await Promise.all(sources.map(valid))).every(Boolean),
            'inactive lease or grant',
          )
        },
        pendingBatch: savedBatch,
        preflight: single
          ? (raw) => {
              const c = prepareCandidate(raw, evidence, sources, job.registry ?? [])
              const proofs = c.refs.map((id) => evidence.get(id))
              for (const id of c.dependsOn ?? []) {
                const prior = job.approved?.find((x) => x.id === id)
                check(
                  prior &&
                    prior.statement.nature !== 'inferred' &&
                    prior.deps.every((ref) => c.refs.includes(ref)),
                  '缺少已审前提或其有效证据，请检查 dependsOn 与 refs · ' + id,
                )
              }
              verifyTargets(c, proofs)
              validateInterpretation(c, proofs)
            }
          : undefined,
        isPrimary: (id) => ['profile', 'file'].includes(evidence.get(id)?.data.kind),
        recordRejection: async (reason) =>
          save([log(owner, 'submission-rejected', { run: run.id, stage, reason: failure(Error(reason)) })]),
        saveBatch: async (batch) => {
          run.pendingBatch = { key, ...batch }
          job.itemRetries = (job.itemRetries ?? 0) + 1
          await save([
            log(owner, 'validation-retry', {
              run: run.id,
              stage,
              rejected: batch.errors.length,
              issues: batch.errors,
            }),
          ])
        },
        global,
        signal: job.signal,
        onChild: job.onChild,
        session: run.session,
        explore: job.trace ? job.trace.bind(explore) : explore,
        packet: {
          run: run.id,
          stage,
          observationMode: 'per-operation',
          version: KNOWLEDGE_VERSION,
          owner,
          remaining: {
            actions: Math.min(allowance, job.budget.actions - job.actions - reserve),
            reservedForReview: reserve,
            reads: job.budget.reads - job.reads,
            localRows: job.budget.rows,
            scanBytesPerMeasurement: single ? job.budget.scanBytes : undefined,
            scanRows: Math.max(0, job.budget.scanRows - job.scanned),
            calls: job.budget.calls - job.calls - 1,
          },
          sourceNames: sources.map(({ id, type, name, domain, allowQuery }) => ({
            id,
            type,
            name,
            domain,
            allowQuery,
          })),
          count: discovery.length,
          previous: priorClaims.length,
          signals:
            stage === 'review' || stage === 'audit'
              ? []
              : signals.map((x) => ({ hint: x.hint, version: x.version, owner: x.owner })),
          ...packet,
          ...(stage === 'review' && run.reviewRecovery
            ? {
                reminder:
                  '严格使用顶层 ref，读取后只传 action 为 draft。请勿将 read、draft 参数打包到 plan。',
              }
            : {}),
        },
      }
      output = await job.schedule(
        ['model', ...(['review', 'audit'].includes(stage) ? ['review'] : [])],
        async () => {
          check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed while queued')
          job.inputBytes += Buffer.byteLength(JSON.stringify(input.packet))
          check(job.calls < job.budget.calls, '模型调用预算耗尽，已保存待办')
          job.calls++
          started = Date.now()
          return reason(input)
        },
      )
      job.outputBytes += Buffer.byteLength(JSON.stringify(output ?? null))
    } catch (e) {
      const localLimit = /本批连续工具错误|本批工具预算/.test(e.message)
      if (!job.signal.aborted && localLimit && stage === 'review') {
        // Don't fabricate a verdict or move the review cursor on tool failure.
        await save([
          log(owner, 'review-held', { run: run.id, count: packet.claims.length, reason: failure(e) }),
        ])
        throw Error('本批复核触发工具预算保护，已保留未审候选。' + e.message)
      }
      if (!job.signal.aborted && localLimit && stage === 'repair') {
        const reason = /连续/.test(e.message) ? e.message : '本批工具额度已用完，待重新核验'
        output = {
          results: packet.requests.map(({ index, ref }) => ({
            index,
            claims: [],
            gaps: [{ ref, reason }],
          })),
        }
      } else if (!job.signal.aborted && job.actions >= job.budget.actions - reserve)
        throw Error('本阶段调用预算已耗尽，已保存上个完成批次。可增加预算后恢复')
      else throw e
    } finally {
      if (started) {
        run.timings ??= {}
        const timing = (run.timings[stage] ??= { calls: 0, ms: 0, actions: 0 })
        timing.ms += Date.now() - started
        timing.calls++
        timing.actions += batchActions
        if (!output) timing.interrupted = (timing.interrupted ?? 0) + 1
      }
    }
    if (stage !== 'review' && run.pendingBatch?.key === key) delete run.pendingBatch
    check(output && typeof output === 'object', 'missing submission')
    check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed during model call')
    const stepRecord = record('submission', owner, {
      run: run.id,
      stage,
      output,
      refs: uniq(
        (output.claims ?? output.results?.flatMap((row) => row.claims) ?? []).flatMap((c) => c.refs ?? []),
      ),
      grants: sources.map((b) => b.rev),
    })
    run.steps ??= {}
    run.steps[key] = stepRecord.id
    await save([
      stepRecord,
      log(owner, 'submission', {
        run: run.id,
        stage,
        model: output.model,
        promptVersion: output.promptVersion,
        input: digest(packet),
        result: digest(output),
        rejectedPlans: output.planErrors?.length,
      }),
    ])
    return output
  }

  return job.trace ? (stage, packet) => job.trace.agent(stage, packet, () => ask(stage, packet)) : ask
}

export function reviewReserve(job, stage, single, pending = 0) {
  if (stage === 'review' || job.budget.actions < 30) return 0
  const actions = job.budget.actions
  if (single) {
    if (stage === 'audit') return 0
    const reserve = Math.max(6, Math.ceil(Math.max(0, pending) / 8) * 4 + 4)
    return Math.min(Math.floor(actions * 0.6), reserve)
  }
  return Math.min(
    Math.floor(actions * 0.6),
    Math.max(
      Math.ceil(actions * (['discover', 'control'].includes(stage) ? 0.3 : 0.015)),
      Math.ceil(pending / 12) * 4,
    ),
  )
}
