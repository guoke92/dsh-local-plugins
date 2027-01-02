import { definesObject, explainsAsset } from './ontology-graph.js'
import { sourceModel, sourceScope } from './source-model.js'
import { execution } from './execution.js'
import { predecessors } from './understanding.js'
import { auditBook, closure, restrictions } from './quality.js'
import { profileMongo } from './cut-reader.js'
import { measureOnce } from './observation.js'
import { captureContract, planOverview, planKey } from './controller.js'
import { exactOk } from './precision.js'
import { compileEdition } from './edition.js'
import { validReceipt } from './protocol.js'
import { reviewedBoundary } from './relations.js'
import { sourceObligations, disposition } from './obligations.js'
import { gapIndex } from './candidates.js'
import { corrections } from './validity.js'
import { createCapacity } from './capacity.js'
import { exploreRounds } from './rounds.js'
import { preflight } from './scheduler.js'
import { agentSession } from './agent-session.js'
import { workOrders } from './work-orders.js'
import { coverage } from './coverage.js'
import { createReader, usable, stamped, stillSupported } from './reading.js'
import { log, failure, refsValid } from './audit.js'
import { revisions, compileBook, lineage, resolveEndpoints, buildInventory } from './ontology.js'
import { check, KNOWLEDGE_VERSION } from '@local/contracts'
import { uid, record, now, digest, PROMPT_VERSION } from './database.js'
import { fileRoot, inspectFile, listFiles } from './files.js'
import { fingerprint, profile, redact } from './evidence.js'
import { GLOBAL, index, uniq, pages } from './publication.js'

const fileTypes = ['doc', 'code']
const guard = (kind, id, row) => [kind, id, row?.rev ?? null]
const ttl = 24 * 3600 * 1000
const cap = (n, max) => (Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : max)
const qualified = (db, name) => (name.includes('.') ? name : db + '.' + name)

// Use one definition for the first useful release and the displayed milestone.
// A review may approve the interpretation of a measured observation separately.
export function usableCore(c, owner, members, evidence) {
  if (c.owner !== owner || c.statement.nature === 'inferred') return false
  if (owner === GLOBAL && reviewedBoundary(c, members, evidence)) return true
  return !!(
    (!c.statement.fact || (owner !== GLOBAL && c.interpreted)) &&
    c.objectModel.mappings.length &&
    (c.statement.grain || c.objectModel.domain.grain) &&
    (owner !== GLOBAL || c.statement.right || c.statement.predicate === 'sameConcept')
  )
}

export function createKnowledge({
  db,
  datasource,
  reason,

  schedule = createCapacity(),
  freshness = ttl,
}) {
  const controllers = new Map()
  const source = () => (typeof datasource === 'function' ? datasource() : datasource)
  const head = (owner) => db.get('head', owner)
  const release = async (owner) => {
    const h = await head(owner)
    return h ? db.get('release', h.rev) : null
  }
  async function bind(input) {
    const { name, type } = input
    const id = uid()
    const data = {
      rev: uid(),
      active: true,
      type,
      name: String(name || '').trim(),
      domain: input.domain === true,
      allowQuery: type === 'mysql' && input.allowQuery === true,
    }
    check(data.name, 'name required')
    if (fileTypes.includes(type)) data.root = await fileRoot(input.root)
    else {
      const view = await source().get(input.datasourceId)
      check(
        view && !view.ownerBaseId && view.type === type && ['mysql', 'mongodb'].includes(type),
        'select a compatible source template',
      )
      data.datasourceId = view.id
      data.epoch = fingerprint(view)
      data.database = view.database
      check(input.mode === 'all' || input.mode === 'selected', 'explicit scope required')
      data.mode = input.mode
      if (data.mode === 'selected') {
        check(Array.isArray(input.tables) && input.tables.length, 'empty selection')
        data.tables = uniq(input.tables.map((t) => qualified(view.database, t)))
      }
    }
    const binding = record('binding', id, data, id)
    await db.commit([
      binding,
      record('grant', id, data, data.rev),
      log(id, 'bind', { rev: data.rev }),
      record('change', id, { reason: 'binding' }),
    ])
    return binding
  }
  async function revoke(id) {
    const b = await db.get('binding', id)
    check(b?.active, 'binding unavailable')
    await db.commit(
      [{ ...b, active: false, rev: uid() }, log(id, 'revoke'), record('change', id, { reason: 'revoked' })],
      [guard('binding', id, b)],
    )
    for (const controller of controllers.values()) if (controller.sources.has(id)) controller.abort()
    if (!fileTypes.includes(b.type)) await source()?.revokeKnowledgeCuts?.(b.rev)
  }
  async function valid(b) {
    if (!b?.active || (await db.get('binding', b.id))?.rev !== b.rev) return false
    try {
      if (fileTypes.includes(b.type)) return (await fileRoot(b.root)) === b.root
      const view = await source().get(b.datasourceId)
      return !!view && fingerprint(view) === b.epoch
    } catch {
      return false
    }
  }
  // Legacy releases are immutable. Quarantine unsafe measurements on the
  // current read path, without rewriting historical evidence or decisions.
  const rejectedByRelease = new Map()
  async function rejectedReceipts(r) {
    if (!r || r.receiptProtocol === 1) return []
    if (!rejectedByRelease.has(r.id)) {
      const es = index(await db.many('evidence', r.evidence))
      const ids = r.evidence.filter((id) => !es.has(id) || !validReceipt(es.get(id), es))
      if (rejectedByRelease.size >= 64) rejectedByRelease.delete(rejectedByRelease.keys().next().value)
      rejectedByRelease.set(r.id, ids)
    }
    return rejectedByRelease.get(r.id)
  }
  async function snapshot(changes = false, frozen = null, only = null, selection) {
    const cut = await db.snapshot(changes)
    const all = cut.bindings.filter((b) => !only || b.id === only)
    const ok = await Promise.all(all.map(valid))
    let bindings = all.filter((_, i) => ok[i])
    const heads = new Map(cut.heads.map((h) => [h.owner, h.rev]))
    if (frozen) {
      bindings = bindings.filter((b) => frozen.grants.includes(b.rev))
      check(bindings.length === frozen.grants.length, '恢复所需的授权已变化')
      check(frozen.parent === (heads.get(GLOBAL) ?? null), '全局版本已变化，请重新编译')
    }
    const ids = bindings.map((b) => (frozen ? frozen.input[b.id] : heads.get(b.id))).filter(Boolean)
    let locals = await db.many('release', ids)
    check(locals.every(Boolean), '单源版本不可用')
    if (selection !== undefined) {
      locals = locals.filter((r) => r.evidence.some((id) => r.observations[id]?.expires > Date.now()))
      if (selection !== 'all') {
        check(Array.isArray(selection) && selection.length, '至少选择一个单源版本')
        const wanted = new Map(selection.map((x) => [x?.id, x?.version]))
        locals = locals.filter((r) => wanted.get(r.owner) === r.id)
        check(locals.length === selection.length, '所选来源或版本已变化，请重新选择编译范围')
      }
      bindings = bindings.filter((b) => locals.some((r) => r.owner === b.id))
    }
    const grants = new Set(bindings.map((b) => b.rev))
    const localProof = new Set(locals.flatMap((r) => r.evidence))
    const localDenied = Object.assign({}, ...locals.map((r) => r.quality?.denied))
    const localClaims = new Set(
      locals.flatMap((r) => r.members).filter((id) => !localDenied[id]?.includes('*')),
    )
    const global = !only && heads.has(GLOBAL) ? await db.get('release', heads.get(GLOBAL)) : null
    const invalid = new Map(locals.flatMap((r) => Object.entries(r.invalidations ?? {})))
    const rejected = new Set((await Promise.all([...locals, global].map(rejectedReceipts))).flat())
    for (const id of rejected) localProof.delete(id)
    return {
      bindings,
      grants,
      locals,
      global,
      rejected,
      localProof,
      localClaims,
      localDenied,
      invalid,
      changes: cut.changes,
      all,
    }
  }
  async function pin(selection = 'all') {
    const s = await snapshot(true, null, null, selection)
    const gate = preflight(s)
    check(gate.ready, gate.reason)
    return s
  }
  async function stable(s, owner, r) {
    const v = await snapshot()
    if (r && owner !== GLOBAL) {
      check(
        s.locals.find((l) => l.owner === owner)?.id === v.locals.find((l) => l.owner === owner)?.id &&
          s.bindings.filter((b) => b.id === owner).every((b) => v.grants.has(b.rev)) &&
          (!s.global?.input?.[owner] ||
            (s.global.id === v.global?.id &&
              s.bindings.filter((b) => s.global.input[b.id]).every((b) => v.grants.has(b.rev)))),
        '授权或发布版本已更新，请重新读取',
      )
      return
    }
    check(
      s.bindings.every((b) => v.grants.has(b.rev)) &&
        s.global?.id === v.global?.id &&
        s.locals.every((r) => v.locals.some((x) => x.id === r.id)),
      '授权或发布版本已更新，请重新读取',
    )
  }
  const { view, explain, verifiedView } = createReader({ db, snapshot, stable })
  async function catalog(b) {
    if (fileTypes.includes(b.type)) return listFiles(b)
    const ds = source()
    const cfg = await ds.get(b.datasourceId)
    check(fingerprint(cfg) === b.epoch, 'source changed')
    const grant = cfg.scope ?? {}
    const allowed = (t) =>
      (!grant.tables || grant.tables.some((n) => qualified(cfg.database, n) === t)) &&
      (!grant.schemas || grant.schemas.includes(t.split('.')[0]))
    const entries = (await ds.scanCatalog(b.datasourceId)).groups.flatMap((g) => g.tables.map((t) => t.id))
    const assets =
      b.mode === 'selected' ? b.tables : entries.filter((t) => t.startsWith(cfg.database + '.') && allowed(t))
    return { assets, skipped: [], denied: assets.filter((t) => !entries.includes(t) || !allowed(t)) }
  }
  const changeText = {
    binding: '新绑定来源，需要构建',
    revoked: '来源已撤销',
    'local release': '单源发布了新版本',
    rollback: '版本已回滚',
    question: '用户提问待核实',
    feedback: '用户反馈待核实',
  }
  async function pending(snapshotOverride) {
    const s = snapshotOverride ?? (await snapshot())
    const consumed = new Set(s.global?.consumed ?? [])
    const changes = (snapshotOverride ? s.changes : await db.list('change')).filter(
      (x) => !consumed.has(x.id),
    )
    const outdated = s.global
      ? (await db.many('claim', s.global.members)).filter((c) => !usable(c, s, s.global)).length
      : 0
    const names = new Map((await db.list('binding')).map((b) => [b.id, b.name]))
    return {
      changes: changes.map(({ id, owner, reason }) => ({ id, owner, reason })),
      outdated,
      reasons: changes.map(({ id, owner, reason }) => ({
        id,
        owner,
        reason,
        text:
          (names.get(owner) ? names.get(owner) + ' · ' : owner === GLOBAL ? '全局 · ' : '') +
          (changeText[reason] || reason),
      })),
    }
  }
  async function query(args, safety, session) {
    const { owner, version, claim, fields, count = false, limit } = args
    check(
      Object.keys(args).every((k) =>
        ['owner', 'version', 'claim', 'fields', 'count', 'limit', 'kb'].includes(k),
      ) && typeof count === 'boolean',
      '当前执行器不支持该限定条件',
    )

    const checkPlan = async () => {
      const s = await snapshot()
      const r = owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === owner)
      check(r?.id === version && r.members.includes(claim), 'stale query')
      const c = await db.get('claim', claim)
      check(usable(c, s, r) && c.uses.includes('query'), 'query was not approved')
      check(
        c.statement.query?.scope === 'allRows' &&
          c.review?.allRows === true &&
          !s.localDenied?.[c.id]?.length,
        '缺少明确的整表执行授权',
      )
      const proof = await db.get('evidence', c.statement.query.ref)
      const b = s.bindings.find((x) => x.id === proof.owner)
      check(b?.allowQuery && b.type === 'mysql' && c.owner === b.id, 'only single-source MySQL supported')
      check(
        Array.isArray(fields) &&
          fields.length &&
          fields.every(
            (f) =>
              c.statement.query.fields.includes(f) &&
              /^\w+$/.test(f) &&
              !/password|secret|token|credential|email|phone|mobile/i.test(f),
          ),
        'unapproved field',
      )
      return { proof, b }
    }
    const { proof, b } = await checkPlan()
    const maxRows = cap(limit, Math.min(safety.maxRows, 200))
    const table = proof.asset.split('.')
    check(table.length === 2 && table.every((k) => /^\w+$/.test(k)), 'invalid table')
    const q = (s) => '`' + s + '`'
    const current = await source().knowledgeRead(b.datasourceId, {
      op: 'metadata',
      table: proof.asset,
      allowed: [proof.asset],
    })
    check(
      !proof.data.generation || proof.data.generation === current.generation,
      '来源资产代次已变化，请重新采集',
    )
    check(
      fields.every((f) =>
        current.columns.some(
          (x) => x.name === f && proof.data.fields.some((y) => y.path === f && y.declared === x.dataType),
        ),
      ),
      'schema has changed',
    )
    const sql =
      'SELECT ' +
      (count ? 'COUNT(*) AS n' : fields.map(q).join(', ')) +
      ' FROM ' +
      table.map(q).join('.') +
      ' LIMIT ' +
      (maxRows + 1)
    const result = await source().runReadonly(b.datasourceId, sql, {
      ...safety,
      maxRows,
      allowedTables: [proof.asset],
    })
    await checkPlan()
    const receipt = record('execution', owner, {
      session,
      claim,
      version,
      fields,
      count,
      truncated: result.truncated,
    })
    await db.commit(
      [receipt],
      [
        ['head', owner, version],
        ['binding', b.id, b.rev],
      ],
    )
    return { ...result, version, at: receipt.at, receipt: receipt.id, sql }
  }
  async function feedback(owner, version, messageId, text, origin = {}) {
    check(version && (await head(owner))?.rev === version && messageId, 'stale feedback')
    const id = digest([owner, version, messageId])
    if (await db.get('change', id)) return
    const r = await db.get('release', version)
    const s = await snapshot()
    const c = origin.claim ? await db.get('claim', origin.claim) : null
    if (origin.receipt) {
      const execution = await db.get('execution', origin.receipt)
      check(
        execution?.owner === owner &&
          execution.session === origin.session &&
          execution.version === version &&
          execution.claim === origin.claim &&
          r.members.includes(c?.id) &&
          usable(c, s),
        'stale execution feedback',
      )
    }
    const grants = c?.grants ?? s.bindings.map((b) => b.rev)
    await db.commit(
      [
        record(
          'change',
          owner,
          { version, reason: origin.kind ?? 'feedback', hint: redact(text).slice(0, 280), origin, grants },
          id,
        ),
      ],
      [['head', owner, version]],
    )
  }
  async function start(
    owner,
    { session, signal, resume, budget = {}, force = false, pin: pinned, onChild, onWait, freshnessMs } = {},
  ) {
    const old = resume ? await db.get('run', resume) : null
    if (resume)
      check(
        !old?.supplementOf &&
          !(old?.status === 'cancelled') &&
          old?.protocol === PROMPT_VERSION &&
          old?.owner === owner &&
          ['paused', 'failed', 'partial', 'running', 'cancelled'].includes(old.status),
        'cannot resume',
      )
    if (owner === GLOBAL && !pinned && !old) pinned = await pin()
    const lease = await db.get('lease', owner)
    check(!lease || lease.until < Date.now(), 'knowledge base busy')
    if (old?.release && old.remaining) {
      check(!force && old.remaining.until > Date.now(), '检查点证据已过期，请新建任务')
      old.latestStage = old.release
      old.queue = old.remaining.queue
      if (old.remaining.pin) old.pin = old.remaining.pin
      delete old.release
      delete old.remaining
    }
    const run =
      old?.release || old?.unchanged
        ? record('run', owner, {
            retryOf: old.id,
            continuation: old.remaining,
            version: KNOWLEDGE_VERSION,
            attempt: 0,
            checkpoint: {},
          })
        : (old ?? record('run', owner, { version: KNOWLEDGE_VERSION, attempt: 0, checkpoint: {} }))
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
    let timedOut = false
    const timeout = setTimeout(
      () => {
        timedOut = true
        cancel()
      },
      cap(budget.ms ?? 7200000, 8 * 60 * 60 * 1000),
    )
    const rev = uid()
    // Preserve measured execution time across pauses. After a crash, the
    // last durable checkpoint gives a lower bound, never bill idle time.
    run.attemptsLog = old?.attemptsLog ?? []
    if (run.attemptsLog.at(-1)?.status === 'running') run.attemptsLog.at(-1).status = 'interrupted'
    run.firstStarted = old?.firstStarted ?? old?.started ?? now()
    const attempt = { rev, started: now(), cost: { ms: 0 } }
    run.attemptsLog.push(attempt)
    Object.assign(run, {
      status: 'running',
      phase: 'inventory',
      session,
      rev,
      attempt: run.attemptsLog.length,
      started: attempt.started,
      finished: undefined,
      cost: undefined,
      error: null,
      reviewProgress: null,
      timings: {},
      protocol: PROMPT_VERSION,
      progressInfo: null,
      checks: null,
      crossNote: undefined,
      incomplete: false,
      budget: {
        rows: cap(budget.rows, 100000),
        scanRows: cap(budget.scanRows ?? 5000000, 20000000),
        scanBytes: cap(budget.scanBytes ?? 268435456, 1073741824),
        reads: cap(budget.reads, 2000),
        calls: cap(budget.calls ?? 300, 2000),
        writing: cap(budget.writing ?? 128, 1000),
        actions: cap(budget.actions ?? 600, 2000),
      },
    })
    const lock = () => record('lease', owner, { rev, until: Date.now() + 90000, run: run.id }, owner)
    const locked = ['lease', owner, rev, true]
    try {
      await db.commit(
        [lock(), run, log(owner, 'start', { run: run.id, rev })],
        [guard('lease', owner, lease)],
      )
    } catch (e) {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      throw e
    }
    controller.run = run.id
    controller.sources = new Set([owner])
    controllers.set(rev, controller)
    const timer = setInterval(() => db.commit([lock()], [locked]).catch(cancel), 30000)
    const job = {
      targets: controller.sources,
      freshness: freshnessMs ?? freshness,
      waitMs: 0,
      sourceMs: 0,
      modelMs: 0,
      toolMs: 0,
      writingMs: 0,
      onChild,
      onWait,
      schedule: (keys, work) => schedule(job, keys, work),
      signal: controller.signal,
      reads: 0,
      actions: 0,
      scanned: 0,
      bytes: 0,
      calls: 0,
      inputBytes: 0,
      outputBytes: 0,
      writing: 0,
      started: Date.now(),
      budget: run.budget,
    }
    const usage = () => {
      // Cost snapshots must never copy the registry, reviewed statements or work packets.
      const { started } = job
      const counts = Object.fromEntries(
        Object.entries(job).filter(([key, n]) => key !== 'started' && Number.isFinite(n)),
      )
      const at = Date.now()
      attempt.cost = { ...counts, ms: at - started, processPeakRssKiB: process.resourceUsage().maxRSS }
      attempt.timings = run.timings
      attempt.checkpointAt = new Date(at).toISOString()
      const activeMs = run.attemptsLog.reduce((total, row) => total + row.cost.ms, 0)
      const elapsedMs = Math.max(activeMs, at - Date.parse(run.firstStarted))
      run.elapsed = { activeMs, elapsedMs, pausedMs: elapsedMs - activeMs, attempts: run.attempt }
      return attempt.cost
    }
    const save = async (rows = [], guards = [], completion) => {
      check(!job.signal.aborted, 'cancelled')
      run.cost = usage()
      attempt.status = completion?.status ?? run.status
      // A rejected publication must leave the paused run's checkpoints intact.
      await db.commit([...rows, completion ? { ...run, ...completion } : run], [locked, ...guards])
      if (completion) Object.assign(run, completion)
    }
    try {
      job.trace = await execution(db, run, locked)
      await build({ run, job, save, force, pinned })
      return run
    } catch (e) {
      run.cost = usage()
      run.error =
        job.actions >= job.budget.actions && !controller.signal.aborted
          ? '探索调用预算已耗尽，已保存上个完成批次。可增加预算后恢复'
          : failure(e)
      if (timedOut) run.error = '任务达到时间上限，可从检查点恢复'
      run.status = controller.signal.aborted && !timedOut ? 'cancelled' : 'paused'
      attempt.status = run.status
      await db.commit([run, log(owner, run.status, { run: run.id, reason: run.error })], [locked])
      throw e
    } finally {
      run.endedAt = now()
      clearInterval(timer)
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      controllers.delete(rev)
      await db.commit([{ ...lock(), until: 0 }], [locked]).catch(() => {})
    }
  }

  async function build({ run, job, save, force, pinned }) {
    const { owner } = run
    const freshness = job.freshness
    const global = owner === GLOBAL
    const frozenRun = !force && (run.continuation?.pin ?? run.pin)
    const s = global
      ? frozenRun
        ? await snapshot(true, frozenRun)
        : (pinned ?? (await pin()))
      : await snapshot(false, null, owner)
    const sources = s.bindings
    run.sourceGrants = sources.map((b) => b.rev)
    for (const b of sources) job.targets.add(b.id)
    check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed')
    if (!global) check(sources.length, 'source unavailable')
    else {
      const gate = preflight(s)
      check(gate.ready, gate.reason)
    }
    const prev = global ? s.global : s.locals.find((r) => r.owner === owner)
    if (run.latestStage) check(run.latestStage === prev?.id, '阶段发布后版本已变化，请重新构建')
    const frozen = global ? s.locals : prev ? [prev] : []
    const input = Object.fromEntries(frozen.map((r) => [r.owner, r.id]))
    const pendingChanges = global
      ? s.changes
          .filter(
            (c) =>
              !s.global?.consumed.includes(c.id) &&
              (c.owner === GLOBAL || input[c.owner] || c.reason === 'revoked'),
          )
          .reverse()
      : []

    if (global)
      run.pin = {
        input,
        grants: sources.map((b) => b.rev),
        parent: prev?.id ?? null,
      }
    const frozenChanges = !force && global && frozenRun ? (run.continuation?.changes ?? run.changeIds) : null
    if (frozenChanges)
      pendingChanges.splice(
        0,
        pendingChanges.length,
        ...pendingChanges.filter((x) => frozenChanges.includes(x.id)),
      )
    const changes = pendingChanges.filter((c) => !c.hint || !refsValid(c, s.grants))
    run.changeIds = pendingChanges.map((x) => x.id)
    const signals = pendingChanges
      .filter((c) => c.hint && refsValid(c, s.grants) && (c.owner === GLOBAL || input[c.owner]))
      .slice(0, 12)
    if (frozen.length) changes.push(...signals)
    const guards = [...sources.map((b) => ['binding', b.id, b.rev]), ['head', owner, prev?.id ?? null]]

    job.measure = (sides, operation) =>
      measureOnce(
        job,
        sides,
        (id, options) => source().openKnowledgeObservation(id, options),
        valid,
        operation,
      )
    const manifest = digest([
      'remote-observation-v1',
      KNOWLEDGE_VERSION,
      PROMPT_VERSION,
      global ? input : owner,
      sources.map((b) => b.rev),
      run.latestStage ? run.baseVersion : prev?.id,
      changes.map((c) => c.id),
    ])
    if (run.manifest !== manifest || force) {
      run.observations = {}
      run.failures = []
      run.checkpoint = {}
      run.receipts = []
      run.steps = {}
      delete run.pendingBatch
      delete run.written
      run.queue = undefined
      delete run.understanding
      delete run.sourceAnalysis
    }
    if (run.understanding?.stalled && sourceScope(run, sources)) {
      run.understanding.resumeAttempt = run.attempt
      run.understanding.stalled = false
      run.understanding.done = false
    }
    if (!run.latestStage) run.baseVersion = prev?.id
    run.manifest = manifest
    run.input = { ...input }
    run.coverage = []
    run.gaps = []
    const evidence = new Map(),
      additions = new Map()
    const observations = Object.assign(
      {},
      prev?.observations,
      ...frozen.map((r) => r.observations),
      run.observations,
    )
    const stamp = (e) =>
      e && observations[e.id]
        ? { ...e, observation: observations[e.id], expires: observations[e.id].expires }
        : e
    const supplements = global
      ? (prev?.supplements ?? []).filter((x) => x.deps.every((id) => s.localProof.has(id)))
      : []
    const oldProof = index(
      (
        await db.many(
          'evidence',
          uniq([...frozen.flatMap((r) => r.evidence), ...supplements.map((x) => x.id)]),
        )
      )
        .filter(validReceipt)
        .map(stamp),
    )
    const observe = async (e, started, created, boundaries) => {
      const observed = boundaries.map((x) => x.at).sort()[0] ?? now()
      const event = record('observation', e.owner, {
        boundaries,
        observed,
        run: run.id,
        result: e.id,
        grants: e.grants,
        started,
        expires: Date.parse(observed) + freshness,
        measured: !!e.plan,
        method: e.data.method ?? e.data.kind,
        deps: [e.id],
      })
      run.observations ??= {}
      observations[e.id] = run.observations[e.id] = {
        id: event.id,
        at: observed,
        boundaries,
        expires: event.expires,
        measured: event.measured,
      }
      await save(created ? [e, event] : [event])
      evidence.set(e.id, stamp(e))
      return stamp(e)
    }
    const prior = [...oldProof.values()]
    const touch = new Set()
    const newProof = async (b, asset, data, extra = {}, started = now(), boundaries = []) => {
      const hash = digest(JSON.parse(JSON.stringify([b.rev, asset, data, extra])))
      const cached = prior.find((x) => x.hash === hash)
      if (cached && !force) return observe(cached, started, false, boundaries)
      const e = record('evidence', b.id, {
        asset,
        sourceType: b.type,
        run: run.id,
        started,
        hash,
        grants: [b.rev],
        data,
        expires: Date.now() + freshness,
        ...extra,
      })
      touch.add(e.id)
      return observe(e, started, true, boundaries)
    }
    if (global) {
      for (const b of s.all.filter((b) => b.active && !s.grants.has(b.rev) && !frozenRun)) {
        run.coverage.push({ source: b.id, state: 'unavailable' })
        run.gaps.push({ source: b.id, reason: '来源身份或权限待检查' })
      }
      for (const b of sources) {
        const r = frozen.find((x) => x.owner === b.id)
        const readable = r?.evidence.some((id) => oldProof.get(id)?.expires > Date.now())
        run.coverage.push({
          source: b.id,
          state: readable ? 'indexed' : r ? 'no fresh evidence' : 'no release',
          assets: r?.coverage.length ?? 0,
        })
        if (!r) run.gaps.push({ source: b.id, reason: '尚未构建单源' })
        else if (r.evidence.some((id) => oldProof.get(id)?.expires <= Date.now()))
          run.gaps.push({ source: b.id, reason: '证据过期，请重新构建该来源' })
        else if (r.gaps.length)
          run.gaps.push({ source: b.id, reason: '单源仍有待核验项', count: r.gaps.length })
      }
      const oldIds = new Set(prev?.evidence ?? [])
      for (const e of prior)
        if (!e.plan && refsValid(e, s.grants) && e.expires > Date.now()) {
          evidence.set(e.id, e)
          if (!oldIds.has(e.id)) touch.add(e.id)
        }
    } else {
      const b = sources[0]
      const scope = await job.schedule([b.datasourceId ? 'db:' + b.datasourceId : 'scan'], () => catalog(b))
      run.scope = scope
      run.phase = 'capture'
      await save()
      if (fileTypes.includes(b.type) && !run.fileRevision) {
        const files = {}
        for (const name of scope.assets) {
          job.signal.throwIfAborted()
          try {
            files[digest(name)] = (await inspectFile(b, name)).contentHash
          } catch {
            files[digest(name)] = null
          }
        }
        run.fileRevision = files
        await save()
      }
      if (!fileTypes.includes(b.type)) {
        // Inventory is exhaustive. The first semantic plan sees actual profiles.
        run.capturePlan = scope.assets.map((asset) => ({
          asset,
          sample: 200,
          window: 'ends',
          fullBasic: true,
        }))
      }
      if (!run.capturePlan) {
        const plan = []
        for (let i = 0; i < scope.assets.length; i += 64) {
          const assets = scope.assets.slice(i, i + 64)
          const contract = captureContract(assets)
          const decide = agentSession({
            db,
            run,
            job,
            save,
            sources,
            valid,
            reason,
            evidence,
            priorClaims: [],
            discovery: [],
            signals: [],
            candidates: [],
            failed: new Map(),
          })
          const metadata = assets.map((asset) => ({ asset, denied: scope.denied?.includes(asset) }))
          const response = await decide('inventory', { assets, metadata, contract })
          plan.push(...contract.parse(response).capture)
        }
        run.capturePlan = plan
        await save()
      }
      for (const asset of run.capturePlan?.map((x) => x.asset) ?? scope.assets) {
        const row = { asset, state: 'pending' }
        run.coverage.push(row)
        await job.trace.span(
          'capture',
          { assetKey: digest(asset), count: run.coverage.length },
          async () => {
            try {
              check(!scope.denied?.includes(asset), 'out of scope or missing')
              const key = digest([b.rev, asset])
              let e = run.checkpoint[key] ? stamp(await db.get('evidence', run.checkpoint[key])) : null
              if (!e || e.expires <= Date.now()) {
                check(await valid(b), 'grant changed')
                const started = now()
                const strategy = run.capturePlan?.find((x) => x.asset === asset)
                const side = { b, e: { asset } }
                const { data, boundaries } = fileTypes.includes(b.type)
                  ? { data: await inspectFile(b, asset) }
                  : await job.measure([side], () =>
                      b.type === 'mongodb'
                        ? profileMongo(side.read, asset, strategy)
                        : profile(side.read, asset, strategy),
                    )
                if (data.kind === 'file')
                  check(
                    run.fileRevision[digest(asset)] === data.contentHash,
                    '资料在采集期间发生变化，请重新采集',
                  )
                e = await newProof(b, asset, data, {}, started, boundaries)
              } else {
                evidence.set(e.id, e)
                if (!oldProof.has(e.id)) touch.add(e.id)
              }
              run.checkpoint[key] = e.id
              row.state = touch.has(e.id) ? 'observed' : 'reused'
              row.ref = e.id
              if (e.data.kind === 'profile') row.fields = e.data.fields.length
              if (
                e.data.basicComplete === false ||
                e.data.exact?.some((f) => !exactOk(f)) ||
                e.data.omitted?.length
              )
                run.gaps.push({ asset, reason: '字段覆盖不足' })
            } catch (e) {
              if (/read budget/.test(e.message)) {
                run.incomplete = true
                run.error = '读取预算不足，部分资产尚未采集'
              }
              row.state = 'failed'
              row.reason = failure(e)
              const refused = record('receipt', owner, {
                run: run.id,
                signature: digest(['capture', asset, b.rev]),
                op: 'capture',
                status: 'failed',
                precision: 'unknown',
                grants: [b.rev],
                asset,
                deps: [],
                endpoints: [],
                retryable: true,
                reason: row.reason,
              })
              run.failures.push(refused.id)
              run.gaps.push({ asset, reason: row.reason, receipt: refused.id })
              await save([refused])
            }
            await save([log(owner, 'capture', { run: run.id, ...row })])
          },
          () => ({ state: row.state, count: row.fields, receipt: row.ref }),
        )
      }
      if (scope.skipped.length) run.gaps.push({ reason: '未支持的文件格式', count: scope.skipped.length })
      if (!scope.assets.length) run.gaps.push({ reason: 'no readable assets' })
      if (scope.assets.length && !evidence.size)
        throw Error('本次未读到任何目标，保留上次发布版。' + run.coverage[0].reason)
    }
    // Measurements can only be reused when every input revision is still visible.
    for (const e of [...prior, ...(await db.many('evidence', prev?.cross ?? [])).map(stamp)]) {
      if (e?.plan && (!global || e.owner === GLOBAL)) {
        // Retain old observations with their original clock only while their
        // exact dependency revisions remain current. Never reuse as new work.
        if (
          !force &&
          validReceipt(e, evidence) &&
          !s.rejected.has(e.id) &&
          refsValid(e, s.grants) &&
          e.expires > Date.now() &&
          e.deps.every((id) => evidence.has(id)) &&
          (!global || digest(prev?.input) === digest(input))
        )
          evidence.set(e.id, e)
        continue
      }
      if (!validReceipt(e, evidence) || s.rejected.has(e?.id)) continue
      // A matching sample alone cannot renew an exact measurement over unsampled rows.
      if (
        e?.plan &&
        e.deps.some((id) => {
          const p = evidence.get(id)
          return (
            p?.data.sampled < p?.data.rows &&
            (!global || (e.owner === GLOBAL && prev?.input[p.owner] !== input[p.owner]))
          )
        })
      ) {
        for (const id of e.deps) if (evidence.has(id)) touch.add(id)
        continue
      }
      if (
        e?.plan &&
        (!force || (global && e.owner !== GLOBAL)) &&
        e.expires > Date.now() &&
        refsValid(e, s.grants) &&
        e.deps.every((id) => evidence.has(id))
      ) {
        evidence.set(e.id, e)
        if (global && !prev?.evidence.includes(e.id)) touch.add(e.id)
      }
    }
    // Preserve an authorized, unexpired previous observation when this
    // attempt did not reach the asset. It is not a fresh measurement.
    if (!global) {
      const skipped = new Set(
        run.coverage
          .filter((x) => x.state === 'failed' && !run.scope.denied?.includes(x.asset))
          .map((x) => x.asset),
      )
      for (const e of prior)
        if (!e.plan && skipped.has(e.asset) && e.expires > Date.now() && refsValid(e, s.grants))
          evidence.set(e.id, e)
    }
    const localMembers = global ? frozen.flatMap((r) => r.members) : []
    const priorClaims = (await db.many('claim', uniq([...(prev?.members ?? []), ...localMembers])))
      .map((c) => stamped(c, { observations }))
      .filter(
        (c) =>
          c &&
          refsValid(c, s.grants) &&
          !s.localDenied?.[c.id]?.includes('*') &&
          !prev?.quality?.denied?.[c.id]?.includes('*') &&
          c.expires > Date.now() &&
          c.deps.every((id) => evidence.has(id)) &&
          (c.owner === owner || localMembers.includes(c.id)) &&
          (!global || c.owner !== GLOBAL || stillSupported(c, s, prev)),
      )
    for (const e of (await db.many('evidence', run.receipts ?? []))
      .filter((e) => validReceipt(e, evidence))
      .map(stamp)) {
      if (e?.expires > Date.now() && refsValid(e, s.grants) && e.deps.every((id) => evidence.has(id))) {
        evidence.set(e.id, e)
        if (global && e.owner !== GLOBAL && !oldProof.has(e.id)) additions.set(e.id, e)
      }
    }
    const { failed, executeRequest } = await workOrders({
      db,
      run,
      job,
      save,
      sources,
      valid,
      evidence,
      grants: s.grants,
      prev,
      frozen,
      force,
      freshness,
      newProof,
      oldProof,
      additions,
    })

    if (global && evidence.size) {
      const live = sources.filter((b) => [...evidence.values()].some((e) => !e.plan && e.owner === b.id))
      const gate = preflight({ bindings: live, locals: frozen })
      check(gate.ready, '有效来源不足，请更新已过期的单源。' + gate.reason)
    }
    const items = []
    // Receipts are evidence attached to assets, never independent exploration targets.
    for (const id of touch) for (const dep of evidence.get(id)?.deps ?? []) touch.add(dep)
    const discovery = [...evidence.values()]
      .filter((e) => !e.plan)
      .map((e) => ({
        id: e.id,
        owner: e.owner,
        asset: e.asset,
        kind: e.data.kind,
        changed: touch.has(e.id),
        near: [],
      }))
    run.phase = 'discover'
    const track = record('discovery', owner, {
      run: run.id,
      items: discovery,

      input,
      changes: changes.map((c) => c.id),
    })
    // Persist inventory before the first model call. An interrupted activation
    // must not hide successfully observed fields or publish a semantic model.
    async function saveAnalysis(members, endpoints, superseded, extra, inventoryOnly = false) {
      const visible = new Map(
        [...evidence].filter(([id, e]) => !superseded.has(id) && (!inventoryOnly || !e.plan)),
      )
      const analysis = sourceScope(run, sources)
        ? sourceModel(inventoryOnly ? { ...run, understanding: {} } : run, visible, members, endpoints)
        : undefined
      if (analysis) analysis.phase = inventoryOnly ? 'inventory' : 'exploration'
      const deps = [...visible.keys()]
      const exploration = record('exploration', owner, {
        run: run.id,
        input,
        discovery: track.id,
        analysis,
        ...(analysis ? { observations: Object.fromEntries(deps.map((id) => [id, observations[id]])) } : {}),
        receipts: inventoryOnly ? [] : (run.receipts ?? []),
        failures: run.failures ?? [],
        supplements: extra,
        grants: sources.map((b) => b.rev),
        deps,
      })
      if (analysis) run.sourceAnalysis = exploration.id
      await save(inventoryOnly ? [track, exploration] : [exploration])
      return { analysis, exploration }
    }
    if (sourceScope(run, sources) && !run.sourceAnalysis) await saveAnalysis([], {}, new Set(), [], true)
    else await save([track])
    const candidates = [],
      reviews = [],
      withdraw = new Set()
    const ask = agentSession({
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
    })
    if (!discovery.length) changes.splice(0, changes.length, ...changes.filter((c) => !c.hint))
    const obligations = global ? sourceObligations(frozen, evidence) : []
    let parent = prev
    const publishSet = async (approved, queue, interim) => {
      const gaps = run.gaps,
        phase = run.phase
      for (let attempt = 0; ; attempt++) {
        run.gaps = gaps.slice()
        try {
          return await job.trace.publication(interim, () => publishPhase(approved, queue, interim, parent))
        } catch (e) {
          if (!global || attempt >= 2 || !e.message.includes('source support changed')) throw e
        } finally {
          if (interim) {
            run.gaps = gaps
            run.phase = phase
          }
        }
      }
    }
    for (;;) {
      const { approved, queue } = await exploreRounds({
        executeRequest,
        obligations,
        onStage: (accepted, q) => publishSet(accepted, q, true),
        run,
        job,
        save,
        discovery,
        priorClaims,
        prev,
        evidence,
        failed,
        ask,
        reason,
        candidates,
        reviews,
        withdraw,
        sources,
      })
      const retry = await publishSet(approved, queue, false)
      if (!retry) break
      // Restore candidates from the durable queue. Never feed author prose into a review.
      queue.candidates = candidates.slice()
      queue.reviews = reviews.slice()
      candidates.length = 0
      reviews.length = 0
      run.understanding.done = false
      run.understanding.stalled = false
      run.queue = queue
      await save()
    }
    async function publishPhase(approved, queue, interim, prev) {
      // A new full observation supersedes the same plan on that owner's
      // existing release. Never override a source from the global compiler.
      const currentPlans = new Set(
        [...evidence.values()]
          .filter((e) => e.owner === owner && e.run === run.id && e.plan && !e.status && !e.data.truncated)
          .map((e) => planKey(e.plan)),
      )
      const superseded = new Set(
        [...evidence.values()]
          .filter((e) => e.owner === owner && e.run !== run.id && e.plan && currentPlans.has(planKey(e.plan)))
          .map((e) => e.id),
      )
      const crossProof = [...evidence.values()].filter((e) => e.owner === GLOBAL && !superseded.has(e.id))
      for (const proof of crossProof) {
        if (!items.some((t) => t.receipt === proof.id))
          items.push({
            id: digest(proof.plan),
            cross: true,
            plan: proof.plan,
            receipt: proof.id,
            state: 'verified',
          })
      }
      if (
        global &&
        items.length &&
        items.every((t) => !evidence.has(t.receipt)) &&
        !approved.some((c) => c.statement.predicate === 'sameConcept') &&
        !priorClaims.some((c) => c.statement.predicate === 'sameConcept')
      ) {
        if (interim) return
        throw Error(
          '跨源核验全部受阻，保留上次全局版本。' + (items.find((t) => t.reason)?.reason ?? '请检查核验任务'),
        )
      }
      // Keep failure reasons structured and never let unsupported model gap citations
      // manufacture provenance. Deduplicate only checks with the same input scope.
      const receiptIds = new Set([...failed.values()].map((f) => f.id))
      run.gaps = run.gaps.map((g) =>
        g.receipt && !receiptIds.has(g.receipt) ? { ref: g.ref, reason: '所引失败回执无法核对' } : g,
      )
      const byStatement = new Map()
      const revisionKey = (c) => digest([c.statement, c.purposes, c.uses, c.guidance, c.deps])
      const staged = prev && run.latestStage === prev.id ? await db.many('claim', prev.members) : []
      const replaced = new Set(staged.flatMap((x) => predecessors(x.statement)))
      for (const c of [...priorClaims, ...staged])
        if (
          !replaced.has(c.id) &&
          !withdraw.has(c.id) &&
          !approved.some((a) => predecessors(a.statement).includes(c.id))
        )
          byStatement.set(revisionKey(c), c)
      const novel = []
      for (const c of approved)
        if (!byStatement.has(revisionKey(c))) {
          for (const [key, old] of byStatement)
            if (old.owner === c.owner && digest(old.statement) === digest(c.statement))
              byStatement.delete(key)
          byStatement.set(revisionKey(c), c)
          novel.push(c)
        }
      // Only closed subsets survive withdrawal. No circular semantic references.
      let members = [...byStatement.values()].filter((c) => !c.deps.some((id) => superseded.has(id)))
      const live = global ? await snapshot() : null
      const supports = [],
        excluded = []
      if (global) {
        const required = lineage(
          members,
          members.filter((c) => c.owner !== GLOBAL),
        )
        const extraIds = new Set([...supplements.map((x) => x.id), ...additions.keys()])
        const visible = (id) =>
          live.localProof.has(id) ||
          ((extraIds.has(id) || evidence.get(id)?.owner === GLOBAL) &&
            evidence.get(id)?.deps.every((parent) => live.localProof.has(parent)))
        members = members.filter((c) => {
          const good =
            (c.owner === GLOBAL || live.localClaims.has(c.id)) &&
            c.deps.every(visible) &&
            (required[c.id] ?? []).every((id) => live.localClaims.has(id))
          if (!good) excluded.push(c)
          if (!good)
            run.gaps.push({ claim: c.id, refs: c.deps, reason: '编译期间来源前提失效，待下次编译重新核对' })
          return good
        })
        for (const l of live.locals.filter((l) => input[l.owner])) {
          const ids = new Set(l.members),
            proofs = new Set(l.evidence)
          supports.push([
            'support',
            l.owner,
            {
              release: l.id,
              claims: members.filter((c) => ids.has(c.id)).map((c) => c.id),
              evidence: [...evidence.keys()].filter((id) => proofs.has(id)),
            },
          ])
        }
      }
      while (true) {
        const present = new Set(members.map((c) => c.id))
        const invalid = members.filter((c) =>
          [...(c.statement.dependsOn ?? []), ...(c.statement.aligns ?? [])].some((id) => !present.has(id)),
        )
        if (!invalid.length) break
        run.gaps.push(...invalid.map((c) => ({ refs: c.deps, reason: '依赖主张已撤销或替代' })))
        members = members.filter((c) => !invalid.includes(c))
      }
      const closed = closure(members, () => true)
      members = members.filter((c) => closed.has(c.id))
      const retained = novel.filter((c) => members.includes(c))
      // Check the set that actually survives source invalidation and dependency pruning.
      if (interim && !withdraw.size) {
        if (!retained.length) return
        const core = members.some((c) => usableCore(c, owner, members, evidence))
        if (!core) return
      }
      const storeClaims = [...retained, ...excluded.filter((c) => novel.includes(c))]
      const rows = [...storeClaims, ...storeClaims.flatMap(revisions)]
      const endpoints = resolveEndpoints(members, evidence)
      for (const task of items.filter((t) => t.cross)) {
        const { left, right } = task.plan
        const claims = members.filter(
          (c) => c.owner === GLOBAL && c.deps.includes(left.ref) && c.deps.includes(right.ref),
        )
        task.definitions = claims.filter((c) => c.statement.definition).map((c) => c.id)
        task.interpretations = claims
          .filter(
            (c) => c.statement.nature !== 'inferred' && c.statement.measure === task.receipt && task.receipt,
          )
          .map((c) => c.id)
        task.usageNotes = claims
          .filter((c) => c.interpreted && c.statement.fact?.ref === task.receipt)
          .map((c) => c.id)
        task.inferences = claims.filter((c) => c.statement.nature === 'inferred').map((c) => c.id)
        if (evidence.has(task.receipt) && !task.interpretations.length) {
          task.semanticStatus = task.usageNotes.length
            ? '已核验使用限制，尚未确认业务关系'
            : '仅技术测量，尚无已核实的业务关系'
        }
      }
      for (const c of members)
        if (c.statement.object && c.statement.right && !endpoints[c.id] && c.statement.nature !== 'inferred')
          run.gaps.push({ claim: c.id, refs: c.deps, reason: '关系目标尚未唯一定位，请核对身份域与映射' })
      const inventory = buildInventory(owner, members, endpoints)
      rows.push(...inventory)
      const publish = (id, data) => {
        const release = record('release', id, { run: run.id, version: KNOWLEDGE_VERSION, ...data })
        rows.push(
          release,
          record('head', id, { rev: release.id }, id),
          log(id, 'publish', { run: run.id, release: release.id }),
        )
        return release
      }
      // An evidence-only supplement never advances the local knowledge pointer.
      const extra = uniq([...supplements.map((x) => x.id), ...additions.keys()])
        .filter((id) => evidence.has(id))
        .map((id) => ({ id, deps: evidence.get(id).deps }))
      const lineageMap = global
        ? lineage(
            members,
            members.filter((c) => c.owner !== GLOBAL),
          )
        : {}
      const { analysis, exploration } = await saveAnalysis(members, endpoints, superseded, extra)
      // Keep partial profiles and failed hypotheses available without moving the release pointer.
      if (run.incomplete && !approved.length && !withdraw.size && !priorClaims.length)
        throw Error(run.error ?? '预算耗尽，尚无可发布的新结论')
      run.phase = 'compose'
      let writerCalls = 0
      const writer = (fn) =>
        fn
          ? async (packet) => {
              if (fn === reason.compose && run.repairs?.length) {
                const changes = run.repairs
                  .at(-1)
                  .issues.filter((g) => packet.items?.some((x) => g.claims.includes(x.id)))
                if (changes.length) packet = { ...packet, revisionRequests: changes }
              }
              const key = digest([PROMPT_VERSION, fn === reason.compose ? 'compose' : 'verify', packet])
              if (run.written?.[key]) {
                const prior = await db.get('writing', run.written[key])
                if (prior?.key === key) return prior.output
              }
              if (job.writing >= job.budget.writing) return
              check(
                !job.signal.aborted && (await Promise.all(sources.map(valid))).every(Boolean),
                'grant changed before writing',
              )
              try {
                const output = await job.schedule(['model'], async () => {
                  check(
                    (await Promise.all(sources.map(valid))).every(Boolean),
                    'grant changed before writing',
                  )
                  if (job.writing >= job.budget.writing) return
                  writerCalls++
                  job.writing++
                  job.inputBytes += Buffer.byteLength(JSON.stringify(packet))
                  const start = Date.now()
                  try {
                    return await job.trace.span(
                      fn === reason.compose ? 'compose' : 'proofread',
                      { count: packet.items?.length, key },
                      () =>
                        fn({
                          packet,
                          global,
                          session: run.session,
                          signal: job.signal,
                          onChild: job.onChild,
                        }),
                    )
                  } finally {
                    job.writingMs += Date.now() - start
                  }
                })
                job.outputBytes += Buffer.byteLength(JSON.stringify(output ?? null))
                if (!output) return
                const receipt = record('writing', owner, { key, output, run: run.id })
                run.written ??= {}
                run.written[key] = receipt.id
                await save([
                  receipt,
                  log(owner, fn === reason.compose ? 'compose' : 'proofread', {
                    run: run.id,
                    input: digest(packet),
                    result: digest(output),
                    model: output.model,
                  }),
                ])
                return output
              } catch (e) {
                if (job.signal.aborted) throw e
                await save([log(owner, 'structured-fallback', { run: run.id, reason: failure(e) })])
              }
            }
          : null
      const priorBook = prev && (await db.get('book', prev.book))
      const localBooks = global
        ? await db.many(
            'book',
            frozen.map((r) => r.book),
          )
        : []
      let outline = []
      if (!interim && !run.incomplete && reason.compose && reason.verify) {
        run.phase = 'outline'
        await save()
        try {
          run.outlineFailed = false
          outline = await planOverview(members, ask, run.repairs?.at(-1)?.issues)
        } catch (e) {
          job.signal.throwIfAborted()
          run.outlineFailed = true
          run.gaps.push({ reason: '整库编排未完成，保留已审对象与来源边界' })
        }
      }
      const { book, rows: pagesToSave } = await compileBook(
        owner,
        members,
        interim ? null : writer(reason.compose),
        interim ? null : writer(reason.verify),
        priorBook ? await db.many('page_rev', priorBook.pages) : [],
        priorBook,
        await db.many(
          'page_rev',
          localBooks.flatMap((b) => b.pages),
        ),
        () => job.writing + 4 <= job.budget.writing,
        outline,
        run.repairs?.at(-1)?.issues,
      )
      rows.push(...pagesToSave)
      const latest = [...evidence.values()].filter((e) => !superseded.has(e.id))
      const ids = latest.map((e) => e.id)
      check(
        members.every(
          (c) => c.deps.every((id) => evidence.has(id)) && stamped(c, { observations }).expires > Date.now(),
        ),
        'expired proof',
      )
      check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed before publish')
      const { profiles, verified, conditional, fieldStatus } = coverage(
        latest,
        members,
        run.understanding?.priority,
      )
      const edition = compileEdition(owner, latest, members, fieldStatus, endpoints)
      rows.push(edition)
      run.gaps = gapIndex(run.gaps, evidence)
      const ledger = disposition(obligations, members, evidence)
      const sequence = (run.stageNumber ?? 0) + 1
      const stage = interim
        ? sequence === 1
          ? 'core'
          : 'incremental'
        : run.incomplete
          ? 'paused'
          : 'completed'
      const summary = {
        stage,
        sequence,
        ...(analysis
          ? {
              sourceComplete: analysis.complete,
              dimensions: analysis.dimensions,
              repeatedMeasurements: analysis.repeatedMeasurements,
            }
          : {}),
        inherited: ledger.length,
        resolved: ledger.filter((x) => x.state === 'resolved').length,
        concepts: new Set(members.filter(definesObject).map((c) => c.entity)).size,
        pages: book.pages.length,
        usageChecks: edition.rules.length,
        understandingGaps: edition.issues.length,
        writerCalls,
        reviewedPages: book.reviewed,
        pagesToRewrite: book.pending,
        measurementsOnly: members.filter(
          (c) => c.statement.fact && c.statement.predicate === 'describes' && !c.interpreted,
        ).length,
        interpretedMeasurements: members.filter((c) => c.interpreted).length,
        reviewBatches: queue.reviewBatches?.length ?? 0,
        smallReviews: queue.reviewBatches?.filter((batch) => batch.size < 6).length ?? 0,
        rounds: queue.rounds.length,
        verifiedChecks: items.filter((x) => ['verified', 'reused'].includes(x.state)).length,
        blockedChecks: items.filter((x) => !['verified', 'reused'].includes(x.state)).length,
        crossCandidates: items.filter((x) => x.cross).length,
        crossMeasurements: crossProof.length,
        resolvedRelations: Object.keys(endpoints).length,
        unresolvedRelations: members.filter(
          (c) => c.statement.object && c.statement.right && !endpoints[c.id],
        ).length,
        crossClaims: members.filter(
          (c) =>
            c.owner === GLOBAL &&
            new Set(c.deps.map((id) => evidence.get(id)?.owner).filter((x) => x && x !== GLOBAL)).size >= 2,
        ).length,
        declaredFields: fieldStatus.flatMap((p) => p.fields).filter((f) => f.declared).length,
        inferredFields: fieldStatus.flatMap((p) => p.fields).filter((f) => f.inferred).length,
        crossNote: run.crossNote,
        failedMeasurements: failed.size,
        priorityFields: fieldStatus.flatMap((p) => p.fields).filter((f) => f.priority).length,
        verifiedPriority: fieldStatus
          .flatMap((p) => p.fields)
          .filter((f) => f.priority && f.hypothesisVerified).length,
        limitedPriority:
          analysis?.items.filter((i) => i.kind === 'priority' && i.state === 'material').length ?? 0,
        pendingFields: analysis
          ? analysis.items.filter((i) => i.kind === 'priority' && i.state === 'pending').length
          : fieldStatus.flatMap((p) => p.fields).filter((f) => f.priority && !f.hypothesisVerified).length,
        explainedFields: fieldStatus.reduce((n, p) => n + p.fields.filter((f) => f.explained).length, 0),
        verifiedFields: verified.size,
        conditionalFields: [...conditional].filter((k) => !verified.has(k)).length,
        discovered: discovery.length,
        isolated: discovery.filter((i) => !i.near.length).length,
        truncated: discovery.filter((i) => i.truncated).length,
        reused: latest.filter((e) => !run.observations[e.id]).length,
        observed: Object.keys(run.observations).length,
        supplemental: extra.length,
        explained: profiles.filter((e) => members.some((c) => explainsAsset(c, e.id))).length,
        assets: run.coverage.length,
        read: run.coverage.filter((x) => ['indexed', 'observed', 'reused'].includes(x.state)).length,
        fields: latest.reduce((n, e) => n + (e.data.fields?.length ?? 0), 0),
        profiles: latest.filter((e) => e.data.kind === 'profile').length,
        facts: members.filter((c) => c.statement.nature !== 'inferred').length,
        inferences: members.filter((c) => c.statement.nature === 'inferred').length,
        gaps: run.gaps.length,
        restrictedQueries: members.filter((c) => c.queryDenied).length,
        normalized: queue.normalized?.length ?? 0,
        duplicates: queue.duplicates ?? 0,
        proposed: candidates.length,
        reviewed: reviews.length,
        accepted: approved.length,
        deferred: candidates.length - approved.length,
        newClaims: retained.length + (run.stageClaims ?? 0),
        changed: discovery.filter((x) => x.changed).length,
        receipts: run.receipts?.length ?? 0,
      }
      if (
        !interim &&
        global &&
        prev &&
        !members.length &&
        !latest.length &&
        !withdraw.size &&
        prev.members.length &&
        (await db.many('claim', prev.members)).some((c) => stillSupported(c, s, prev))
      ) {
        // Expiration alone does not erase the last authorized, dated observations.
        await save([log(owner, 'needs-refresh', { run: run.id, release: prev.id })], guards, {
          status: 'partial',
          phase: 'finished',
          finished: now(),
          summary,
          unchanged: prev.id,
        })
        return
      }
      const past = []
      if (global && prev) {
        const present = new Set(members.flatMap((c) => [c.id, c.statement.replaces]))
        const oldPages = await db.many('page_rev', (await db.get('book', prev.book)).pages)
        const oldClaims = index(await db.many('claim', prev.members))
        for (const page of oldPages)
          for (const f of page.fragments) {
            const c = stamped(oldClaims.get(f.claim), prev)
            if (
              !c ||
              present.has(c.id) ||
              withdraw.has(c.id) ||
              c.expires > Date.now() ||
              c.statement.nature === 'inferred' ||
              !stillSupported(c, s, prev)
            )
              continue
            past.push({ version: prev.id, id: c.id, pageKey: c.entity, title: c.objectModel.name })
          }
        for (const item of prev.past ?? [])
          if (!present.has(item.id) && !withdraw.has(item.id)) past.push(item)
      }
      const fieldRecord = record('fieldStatus', owner, { run: run.id, items: fieldStatus })
      rows.push(fieldRecord)
      let quality
      {
        run.phase = interim ? 'publish' : 'audit'
        await save()
        const pageMap = index(pagesToSave)
        const stored = await db.many(
          'page_rev',
          book.pages.filter((id) => !pageMap.has(id)),
        )
        quality = await auditBook({
          analysis,
          ledger,
          members,
          book,
          contents: [...pagesToSave, ...stored].filter((x) => x?.kind === 'page_rev'),
          edition,
          run,
          ask,
          summary,
          endpoints,
          interim,
        })
        if (!interim && !run.incomplete && !quality.interrupted && quality.issues.length) {
          const issues = quality.issues.map((issue) => ({
            ...issue,
            claims: members.filter((c) => c.id === issue.id || c.deps.includes(issue.id)).map((c) => c.id),
          }))
          const fingerprint = digest([quality.input, issues.map((x) => [x.id, x.kind, x.purpose])])
          const repairs = (run.repairs ??= [])
          const canRepair =
            !issues.some((x) => x.kind === 'unsafe') &&
            repairs.length < 2 &&
            !repairs.some((x) => x.fingerprint === fingerprint) &&
            job.calls + 4 < job.budget.calls
          if (canRepair) {
            repairs.push({ fingerprint, issues, input: quality.input })
            await save([log(owner, 'edition-repair', { run: run.id, fingerprint, issues })])
            return true
          }
          for (const issue of issues)
            run.gaps.push({ claim: issue.claims[0], ref: issue.id, kind: issue.kind, reason: issue.reason })
        }
        const inherited = [
          ...Object.entries(live?.localDenied ?? s.localDenied ?? {}),
          ...Object.entries(prev?.quality?.denied ?? {}),
        ]
        const currentIds = new Set(members.map((c) => c.id))
        const issues = inherited.flatMap(([id, ps]) =>
          !currentIds.has(id) ? [] : ps.map((p) => ({ id, kind: 'unsafe', purpose: p })),
        )
        if (issues.length) {
          const inheritedDenials = restrictions(members, issues, endpoints)
          for (const [id, ps] of Object.entries(inheritedDenials))
            quality.denied[id] = uniq([...(quality.denied[id] ?? []), ...ps])
          if (quality.state === 'passed') quality.state = 'repair'
        }
        summary.quality = quality.state
        summary.unknown = quality.unknown
        summary.repairPasses = run.repairs?.length ?? 0
        summary.auditIssues = quality.issues.length
        summary.controllerRounds = run.understanding?.rounds.length
        summary.observations = Object.keys(run.observations ?? {}).length
        check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed during audit')
      }
      // The run and audit remain traceable. Never reuse if a new observation
      // changed a time boundary, a grant, or an unresolved obligation.
      const contentHash = digest([
        book.hash,
        ids,
        members.map((c) => c.id),
        input,
        ids.map((id) => observations[id]?.id),
      ])
      const inspectionKey = digest([
        quality.state,
        quality.blocked,
        quality.denied,
        quality.issues,
        quality.completeness,
        analysis?.dimensions,
        run.understanding?.unknown,
        run.understanding?.priority,
        run.gaps,
        ledger,
        endpoints,
        run.coverage,
        edition.rules,
      ])
      if (
        global &&
        !interim &&
        !run.incomplete &&
        !run.latestStage &&
        !changes.length &&
        !quality.interrupted &&
        !prev?.unfinished &&
        prev?.contentHash === contentHash &&
        prev.inspectionKey === inspectionKey &&
        members.every((c) => stamped(c, prev).expires > Date.now())
      ) {
        await save(
          [log(owner, 'reuse', { run: run.id, release: prev.id, audit: quality.input })],
          [...guards, ...supports],
          {
            unchanged: prev.id,
            status: run.gaps.length || !members.length ? 'partial' : 'done',
            phase: 'finished',
            summary,
            finished: now(),
            queue: undefined,
            checkpoint: {},
            steps: {},
            work: undefined,
          },
        )
        return
      }
      const r = publish(owner, {
        inspectionKey,
        quality,
        unknown: run.understanding?.unknown,
        excluded: excluded.map((c) => c.id),
        stage,
        sequence,
        unfinished: interim || run.incomplete,
        obligations: ledger,
        parent: prev?.id ?? null,
        input,
        edition: edition.id,
        receiptProtocol: 1,
        fields: fieldRecord.id,
        past,
        exploration: exploration.id,
        book: book.id,
        lineage: lineageMap,
        endpoints,
        objects: Object.fromEntries(inventory.map((o) => [o.entity, o.id])),
        failures: [...failed.values()].map((f) => f.id),
        supplements: extra,
        observations: Object.fromEntries(ids.map((id) => [id, observations[id]])),
        coverage: run.coverage,
        discovery: track.id,
        summary,
        gaps: run.gaps,
        evidence: ids,
        cross: latest.filter((e) => e.owner === GLOBAL).map((e) => e.id),
        members: members.map((c) => c.id),
        deps: uniq([
          book.id,
          edition.id,
          exploration.id,
          ...inventory.map((o) => o.id),
          ...ids,
          ...ids.map((id) => observations[id]?.id).filter(Boolean),
          ...members.map((c) => c.id),
        ]),
        contentHash,
        consumed: global
          ? uniq([...(prev?.consumed ?? []), ...(run.incomplete || interim ? [] : changes.map((c) => c.id))])
          : [],
        checkCursor: run.checkCursor,
        checks: run.checks,
        work: items,
        rounds: queue.rounds,
        attempts: queue.attempts ?? [],
        normalized: queue.normalized ?? [],
        reviewBatches: queue.reviewBatches ?? [],
      })
      if (!global) {
        const events = corrections(
          await db.many('claim', prev?.members ?? []),
          members,
          withdraw,
          evidence,
          r,
        )
        r.invalidations = { ...prev?.invalidations }
        for (const event of events) r.invalidations[event.before] = event
        for (const id of r.members) delete r.invalidations[id]
        rows.push(...events, record('change', owner, { reason: 'local release', version: r.id }))
      }
      const completion = {
        status: run.gaps.length || !members.length ? 'partial' : 'done',
        phase: 'finished',
        finished: now(),
        release: r.id,
        summary,
        continuation: undefined,
        queue: undefined,
        work: undefined,
      }
      if (run.incomplete) {
        completion.remaining = {
          queue,
          protocol: PROMPT_VERSION,
          changes: run.changeIds,
          observations: run.observations,
          inputs: input,
          pin: global ? { ...run.pin, parent: r.id } : undefined,
          release: r.id,
          grants: sources.map((b) => b.rev),
          checkpoint: run.checkpoint,
          receipts: run.receipts,
          until: Math.min(...latest.map((e) => e.expires), Date.now() + freshness),
          gaps: run.gaps.filter((g) => g.reason !== run.error && g.reason !== 'missing review'),
        }
      } else {
        completion.checkpoint = {}
        completion.steps = {}
      }
      check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed before commit')
      check(
        members.every((c) => stamped(c, r).expires > Date.now()),
        'expired during publication',
      )
      const firstUsableAt =
        run.firstUsableAt ??
        (members.some((c) => usableCore(c, owner, members, evidence)) ? now() : undefined)
      const stageInfo = { firstUsableAt, stageNumber: sequence, stageClaims: summary.newClaims }
      const state = interim
        ? {
            ...stageInfo,
            latestStage: r.id,
            summary,
            phase: 'explore',
            gaps: run.gaps,
            queue: { ...queue, published: queue.accepted, revoked: withdraw.size },
            ...(global ? { pin: { ...run.pin, parent: r.id } } : {}),
          }
        : { ...completion, ...stageInfo }
      rows.push(
        record(
          'publicationStage',
          owner,
          { release: r.id, sequence, run: run.id },
          digest([owner, run.id, sequence]),
        ),
      )
      await save(rows, [...guards, ...supports], state)
      if (interim) {
        queue.published = queue.accepted
        queue.revoked = withdraw.size
        run.queue = queue
        guards.at(-1)[2] = r.id
        parent = r
      }
    }
  }
  function revision(r) {
    const { owner, id, at, kind, run, ...data } = r
    return data
  }
  async function diff(owner, version, against) {
    const a = await db.get('release', version)
    const b = against ? await db.get('release', against) : await release(owner)
    check(a && b && a.owner === owner && b.owner === owner, 'versions must belong to the same scope')
    const claims = await db.many('claim', uniq([...a.members, ...b.members]))
    const snapshotBefore = await snapshot()
    const grants = snapshotBefore.grants
    const visible = claims.filter((c) => refsValid(c, grants))
    function delta(from, to) {
      const before = new Set(from.members),
        after = new Set(to.members)
      return pages(
        visible.filter((c) => after.has(c.id) && !before.has(c.id)),
        '',
        true,
      )
    }
    const reobserved = visible.filter(
      (c) =>
        a.members.includes(c.id) &&
        b.members.includes(c.id) &&
        c.deps.some((id) => a.observations[id]?.id !== b.observations[id]?.id),
    )
    await stable(snapshotBefore)
    return {
      from: a.id,
      to: b.id,
      added: delta(a, b),
      removed: delta(b, a),
      reobserved: reobserved.map((c) => ({
        id: c.id,
        subject: c.statement.subject,
        at: stamped(c, b).observedAt,
      })),
    }
  }
  async function rollback(owner, id, expected) {
    const r = await db.get('release', id)
    const h = await head(owner)
    check(h && r?.owner === owner, 'unknown release')
    check(!expected || expected === h.rev, '当前版本已改变，请重新核对')
    const lease = await db.get('lease', owner)
    check(!lease || lease.until < Date.now(), 'knowledge base busy')
    const s = await snapshot()
    check(!(await rejectedReceipts(r)).length, '旧版测量工单不符合当前校验，需重新构建后发布')
    const proofs = (await db.many('evidence', r.evidence)).map((e) => ({
      ...e,
      expires: r.observations?.[e.id]?.expires ?? e.expires,
    }))
    check(
      proofs.every((e) => refsValid(e, s.grants) && e.expires > Date.now()),
      'invalid rollback evidence',
    )
    if (owner === GLOBAL)
      check(
        r.evidence.every(
          (id) =>
            s.localProof.has(id) ||
            r.cross.includes(id) ||
            r.supplements?.some((x) => x.id === id && x.deps.every((d) => s.localProof.has(d))),
        ) &&
          Object.values(r.lineage ?? {})
            .flat()
            .every((id) => s.localClaims.has(id)),
        'local revisions changed',
      )
    check(!r.members.some((id) => s.invalid.has(id)), '回滚目标包含已失效结论，请重新核验')
    const current = await db.get('release', h.rev)
    check(
      !r.members.some((id) => current?.quality?.denied?.[id]?.length || s.localDenied?.[id]?.length),
      '回滚目标包含受限用途，需重新核验',
    )
    const copy = record('release', owner, {
      ...revision(r),
      quality: { ...r.quality, state: 'pending' },
      parent: h.rev,
      rollback: id,
    })
    if (owner !== GLOBAL)
      copy.invalidations = { ...r.invalidations, ...s.locals.find((l) => l.owner === owner)?.invalidations }
    await db.commit(
      [
        copy,
        record('head', owner, { rev: copy.id }, owner),
        log(owner, 'rollback', { id }),
        record('change', owner, { reason: 'rollback' }),
      ],
      [
        ['head', owner, h.rev],
        guard('lease', owner, lease),
        ...s.bindings.map((b) => ['binding', b.id, b.rev]),
        ...(owner === GLOBAL ? s.locals.map((l) => ['head', l.owner, l.id]) : []),
      ],
    )
    return copy.id
  }
  async function status({ limit = 100, includeRun } = {}) {
    const s = await snapshot(true)
    const activeRunIds = (await db.list('lease')).filter((l) => l.until > Date.now()).map((l) => l.run)
    const activeRunId = activeRunIds[0] ?? null
    const selected = typeof includeRun === 'string' && includeRun ? [includeRun] : []
    const runs = await db.runStatus([...activeRunIds, ...selected], cap(limit, 1000))
    const history = await db.releaseStatus(cap(limit, 1000))
    return {
      schemaVersion: KNOWLEDGE_VERSION,
      bindings: s.all.filter((b) => b.active).map((b) => ({ ...b, available: s.grants.has(b.rev) })),
      activeRunId,
      activeRunIds,
      compiledInputs: Object.fromEntries(
        Object.entries(s.global?.input ?? {}).filter(([id]) => s.bindings.some((b) => b.id === id)),
      ),
      compiledSources: Object.keys(s.global?.input ?? {}).filter((id) => s.bindings.some((b) => b.id === id)),
      pending: await pending(s),
      preflight: preflight({
        ...s,
        locals: s.locals.filter((r) => r.evidence.some((id) => r.observations[id]?.expires > Date.now())),
      }),
      runs: runs.map(
        ({
          id,
          owner,
          pin,
          endedAt,
          understanding,
          supplementOf,
          status,
          phase,
          started,
          finished,
          cost,
          summary,
          error,
          coverage,
          rev,
          progressInfo,
          checks,
          reviewProgress,
          timings,
          elapsed,
          attemptsLog,
          release,
          latestStage,
          stageNumber,
          firstUsableAt,
          retryOf,
          incomplete,
          unchanged,
          budget,
          protocol,
          resumeUntil,
          work,
        }) => ({
          id,
          inputs: pin?.input,
          endedAt,
          rejectedPlans: understanding?.rejectedPlans?.length ?? 0,

          supplementOf,
          progressInfo,
          checks,
          reviewProgress,
          timings,
          elapsed,
          attemptsLog,
          release,
          latestStage,
          stageNumber,
          firstUsableAt,
          retryOf,
          incomplete,
          unchanged,
          budget,
          owner,
          status,
          phase,
          started,
          finished,
          cost,
          summary,
          error,
          progress: coverage?.length,
          rev,
          resumable:
            !(status === 'cancelled') &&
            !supplementOf &&
            protocol === PROMPT_VERSION &&
            ((!release && !unchanged) ||
              (resumeUntil > Date.now() && [...s.locals, s.global].some((r) => r?.id === release))),
          work: Array.isArray(work)
            ? work.slice(0, 40).map((item) => ({
                id: item.id,
                state: item.state || (item.reason ? 'blocked' : 'pending'),
                reason: item.reason,
                op: item.plan?.op,
                asset: item.plan?.left?.ref,
              }))
            : undefined,
        }),
      ),
      history: history
        .filter((x) => x.owner === GLOBAL || s.bindings.some((b) => b.id === x.owner))
        .map(({ id, at, owner, summary, parent, run, rollback }) => ({
          id,
          at,
          owner,
          summary,
          parent,
          run,
          rollback,
        })),
      heads: Object.fromEntries([...s.locals, s.global].filter(Boolean).map((x) => [x.owner, x.id])),
    }
  }
  // Inspection of a completed analysis is independent of subsequent writing.
  // The run points only to its own immutable exploration record, never another grant.
  async function sourceAnalysis(owner, runId) {
    const task = await db.get('run', runId)
    check(owner !== GLOBAL && task?.owner === owner && task.sourceAnalysis, '单源分析尚未产生')
    const source = await db.get('binding', owner)
    const result = await db.get('exploration', task.sourceAnalysis)
    check(
      result?.owner === owner &&
        result.run === runId &&
        (await valid(source)) &&
        refsValid(result, new Set([source.rev])),
      '单源分析授权已变化',
    )
    const proofs = await db.many('evidence', result.deps)
    check(
      proofs.length === result.deps.length &&
        proofs.every((p) => p?.owner === owner && refsValid(p, new Set([source.rev]))),
      '分析依据已失效',
    )
    const failures = (await db.many('receipt', result.failures ?? []))
      .filter((f) => f?.owner === owner && f.run === runId && refsValid(f, new Set([source.rev])))
      .map(({ id, op, status, reason, deps, retryable }) => ({ id, op, status, reason, deps, retryable }))
    const observations = result.observations ?? {}
    const expired = proofs
      .filter((p) => (observations[p.id]?.expires ?? p.expires) <= Date.now())
      .map((p) => p.id)
    check(await valid(source), '单源分析授权已变化')
    return {
      run: runId,
      owner,
      analysis: result.analysis,
      expired,
      failures,
      elapsed: task.elapsed,
      attempts: task.attemptsLog?.map(({ cost, timings }) => ({ cost, timings })),
      profiles: proofs
        .filter((p) => !p.plan)
        .map((p) => ({ ref: p.id, asset: p.asset, profile: p.data, observation: observations[p.id] })),
      measurements: proofs
        .filter((p) => p.plan)
        .map((p) => ({ ref: p.id, plan: p.plan, data: p.data, observation: observations[p.id] })),
    }
  }
  async function inspect(id) {
    const r = await db.get('release', id)
    const s = await snapshot()
    check(r, 'release unavailable')
    const available = (await db.many('evidence', r.evidence)).filter((e) => refsValid(e, s.grants))
    const complete =
      available.length === r.evidence.length &&
      (r.owner === GLOBAL || s.bindings.some((b) => b.id === r.owner))
    const analysis =
      complete && r.exploration ? (await db.get('exploration', r.exploration))?.analysis : undefined
    const fields = complete ? (await db.get('fieldStatus', r.fields))?.items : []
    await stable(s)
    return {
      fields,
      complete,
      analysis,
      failures: complete
        ? (await db.many('receipt', r.failures ?? [])).filter((f) => refsValid(f, s.grants))
        : [],
      quality: complete ? r.quality : undefined,
      unknown: complete ? r.unknown : undefined,
      normalized: complete ? (r.normalized ?? []) : [],
      work: complete ? (r.work ?? []) : [],
      attempts: complete ? (r.attempts ?? []) : [],
      rounds: complete ? (r.rounds ?? []) : [],
      coverage: complete ? r.coverage : [],
      gaps: complete ? r.gaps : [],
      summary: complete ? r.summary : null,
      evidence: available.map((e) => ({
        id: e.id,
        owner: e.owner,
        asset: e.asset,
        kind: e.data.kind,
        at: r.observations[e.id]?.at ?? e.at,
        expires: r.observations[e.id]?.expires ?? e.expires,
      })),
      audit: complete ? await db.audit(r.owner, r.run) : [],
    }
  }
  async function evidence(id, owner = GLOBAL, version) {
    const r = await db.get('release', version)
    check(r?.owner === owner && r.evidence.includes(id), 'evidence not in release')
    const e = await db.get('evidence', id)
    check(e && refsValid(e, (await snapshot()).grants), 'missing or revoked')
    return { ...e, observation: r.observations[id] }
  }
  return {
    verifiedView,
    sourceAnalysis,
    bind,
    pin,
    revoke,
    start,
    release,
    status,
    view,
    explain,
    diff,
    inspect,
    async executionEvents(owner, id, cursor = 0) {
      check(typeof id === 'string' && Number.isSafeInteger(cursor) && cursor >= 0, '无效执行记录')
      const result = await db.events(id, cursor, owner)
      if (!result.events.some((e) => e.mission || e.assetKey)) return result
      const task = await db.get('run', id)
      if (task.sourceGrants?.length) {
        const bindings = (await db.list('binding')).filter((b) => task.sourceGrants.includes(b.rev))
        if (
          bindings.length === task.sourceGrants.length &&
          (await Promise.all(bindings.map(valid))).every(Boolean)
        ) {
          const names = new Map(
            (task.coverage ?? []).filter((x) => x.asset).map((x) => [digest(x.asset), x.asset]),
          )
          for (const event of result.events) {
            const goal = task.understanding?.tasks?.[event.mission]?.goal
            if (goal) event.goal = redact(goal).slice(0, 200)
            if (event.assetKey) event.asset = names.get(event.assetKey)
          }
        }
      }
      return result
    },
    evidence,
    rollback,
    feedback,
    query,
    cancel: (id) => [...controllers.values()].find((c) => c.run === id)?.abort(),
    shutdown: () => controllers.forEach((c) => c.abort()),
  }
}
