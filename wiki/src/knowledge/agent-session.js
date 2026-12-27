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
  const receiptPage = (items, offset = 0) => {
    const receipts = []
    let bytes = 0
    for (const e of items.slice(offset, offset + 20)) {
      const { id, asset, at, owner, plan, data, observation } = e
      const receipt = { id, asset, at, owner, plan, data, observation }
      bytes += Buffer.byteLength(JSON.stringify(receipt))
      if (bytes > 18000 && receipts.length) break
      receipts.push(receipt)
    }
    return {
      receipts,
      total: items.length,
      next: offset + receipts.length < items.length ? offset + receipts.length : null,
    }
  }
  const ask = async (stage, packet) => {
    const reserve =
      stage !== 'review' && job.budget.actions >= 30
        ? Math.min(
            Math.floor(job.budget.actions * 0.6),
            Math.max(
              Math.ceil(job.budget.actions * (stage === 'discover' ? 0.3 : 0.05)),
              Math.ceil((candidates.length - (run.reviewProgress?.reviewed ?? 0)) / 12) * 4,
            ),
          )
        : 0
    const startActions = job.actions
    const allowance =
      stage === 'repair'
        ? 6 + 4 * packet.requests.length
        : stage === 'survey'
          ? 10 + packet.context.length * 3
          : Infinity
    const explore = async (args) => {
      check(job.actions - startActions < allowance, '本批工具预算已用完，请立即提交已有结果和未核实原因')
      check(
        !job.signal.aborted && job.actions < job.budget.actions,
        '探索调用预算已耗尽，请提交已有结果，未核验项写入 gaps',
      )
      check(
        job.actions < job.budget.actions - reserve,
        '剩余调用已留给独立复核，立即 knowledge_submit，未完成项记入 gaps',
      )
      job.actions++
      check((await db.get('lease', 'writer'))?.rev === run.rev, 'inactive lease')
      check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed')
      try {
        let result
        const offset = Number.isSafeInteger(args.offset) && args.offset > 0 ? args.offset : 0
        if (args.action === 'draft' && stage === 'review') {
          const refs = uniq(packet.claims.flatMap((c) => c.refs))
          const items = refs.map((id) => evidence.get(id)).filter((e) => e?.plan)
          result = {
            ...(offset
              ? {}
              : {
                  claims: packet.claims,
                  gaps: packet.gaps,
                  failures: [...failed.values()]
                    .filter((f) => f.deps.some((id) => refs.includes(id)))
                    .slice(0, 12),
                }),
            ...receiptPage(items, offset),
          }
        } else if (args.action === 'failures') {
          const items = [...failed.values()].filter((x) => !args.ref || x.deps.includes(args.ref))
          result = { failures: items.slice(offset, offset + 20), total: items.length }
        } else if (args.action === 'receipts') {
          check(evidence.get(args.ref)?.data.kind === 'profile', 'expected profile')
          result = receiptPage(
            [...evidence.values()].filter((e) => e.plan && e.deps.includes(args.ref)),
            offset,
          )
        } else if (args.action === 'index') result = discovery.slice(offset, offset + 40)
        else if (args.action === 'claims') result = priorClaims.slice(offset, offset + 12)
        else if (args.action === 'read') {
          const e = evidence.get(args.ref)
          check(e, 'unknown evidence')
          // Bound each read. The caller can page through every fragment/field.
          const { fields, fragments, values, ...rest } = e.data
          result = {
            ...e,
            data: {
              ...rest,
              fields: fields?.slice(offset, offset + 40),
              fragments: fragments?.slice(offset, offset + 3),
              values: values?.slice(offset, offset + 100),
              length: (fields ?? fragments ?? values)?.length,
            },
          }
        } else {
          check(stage !== 'review' && args.action === 'request', 'not permitted')
          result = await executeRequest(args, stage)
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
    )
      return step.output
    check(
      job.actions < job.budget.actions - reserve,
      '本阶段调用预算已耗尽，已保存上个完成批次。可增加预算后恢复',
    )
    check(job.calls < job.budget.calls, '模型调用预算耗尽，已保存待办')
    job.calls++
    const started = Date.now()
    let output
    try {
      const input = {
        stage,
        global,
        signal: job.signal,
        session: run.session,
        explore,
        packet: {
          run: run.id,
          stage,
          version: KNOWLEDGE_VERSION,
          owner,
          remaining: {
            actions: Math.min(allowance, job.budget.actions - job.actions - reserve),
            reservedForReview: reserve,
            reads: job.budget.reads - job.reads,
            localRows: job.budget.rows,
            scanRows: Math.max(0, job.budget.scanRows - job.scanned),
            calls: job.budget.calls - job.calls,
          },
          sourceNames: sources.map(({ id, type, name, domain, compare, allowQuery }) => ({
            id,
            type,
            name,
            domain,
            compare,
            allowQuery,
          })),
          count: discovery.length,
          previous: priorClaims.length,
          signals: signals.map((x) => ({ hint: x.hint, version: x.version, owner: x.owner })),
          ...packet,
        },
      }
      job.inputBytes += Buffer.byteLength(JSON.stringify(input.packet))
      output = await reason(input)
      job.outputBytes += Buffer.byteLength(JSON.stringify(output ?? null))
    } catch (e) {
      if (!job.signal.aborted && job.actions - startActions >= allowance && /本批工具预算/.test(e.message)) {
        const reason = '本批工具额度已用完，待重新核验'
        output =
          stage === 'repair'
            ? {
                results: packet.requests.map(({ index, ref }) => ({
                  index,
                  claims: [],
                  gaps: [{ ref, reason }],
                })),
              }
            : { claims: [], gaps: packet.context.map(({ id }) => ({ ref: id, reason })) }
      } else if (!job.signal.aborted && job.actions >= job.budget.actions - reserve)
        throw Error('本阶段调用预算已耗尽，已保存上个完成批次。可增加预算后恢复')
      else throw e
    }
    run.timings ??= {}
    const timing = (run.timings[stage] ??= { calls: 0, ms: 0, actions: 0 })
    timing.ms += Date.now() - started
    timing.calls++
    timing.actions += job.actions - startActions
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
      }),
    ])
    return output
  }

  return ask
}
