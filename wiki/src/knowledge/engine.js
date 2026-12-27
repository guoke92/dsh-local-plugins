import { exploreRounds } from './rounds.js'
import { agenda, verifyAgenda, objectCandidates, preflight } from './scheduler.js'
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
import { GLOBAL, index, uniq, pages, discover } from './publication.js'

const fileTypes = ['doc', 'code']
const guard = (kind, id, row) => [kind, id, row?.rev ?? null]
const ttl = 24 * 3600 * 1000
const cap = (n, max) => (Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : max)
const qualified = (db, name) => (name.includes('.') ? name : db + '.' + name)

export function createKnowledge({ db, datasource, reason, freshness = ttl }) {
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
      compare: input.compare === true,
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
  async function authorized() {
    const bindings = await db.list('binding')
    const ok = await Promise.all(bindings.map(valid))
    return bindings.filter((_, i) => ok[i])
  }
  async function snapshot() {
    const bindings = await authorized()
    const grants = new Set(bindings.map((b) => b.rev))
    const locals = (await Promise.all(bindings.map((b) => release(b.id)))).filter(Boolean)
    const localProof = new Set(locals.flatMap((r) => r.evidence))
    const localClaims = new Set(locals.flatMap((r) => r.members))
    const global = await release(GLOBAL)
    return { bindings, grants, locals, global, localProof, localClaims }
  }
  async function stable(s) {
    const v = await snapshot()
    check(
      s.bindings.every((b) => v.grants.has(b.rev)) &&
        s.global?.id === v.global?.id &&
        s.locals.every((r) => v.locals.some((x) => x.id === r.id)),
      '授权或发布版本已更新，请重新读取',
    )
  }
  const { view, explain } = createReader({ db, snapshot, stable })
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
  function reader(b, assets, job) {
    return async (req) => {
      check(!job.signal.aborted, 'cancelled')
      check(assets.includes(req.table) && (await valid(b)), 'read denied')
      check(job.reads < job.budget.reads, 'read budget exceeded')
      job.reads++
      const result = await source().knowledgeRead(b.datasourceId, { ...req, allowed: assets })
      check(!job.signal.aborted && (await valid(b)), 'read expired')
      return result
    }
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
    const changes = (await db.list('change')).filter((x) => !consumed.has(x.id))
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
  async function query({ owner, version, claim, fields, count = false, limit }, safety, session) {
    const checkPlan = async () => {
      const s = await snapshot()
      const r = owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === owner)
      check(r?.id === version && r.members.includes(claim), 'stale query')
      const c = await db.get('claim', claim)
      check(usable(c, s, r) && c.uses.includes('query'), 'query was not approved')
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
  async function start(owner, { session, signal, resume, budget = {}, force = false } = {}) {
    const old = resume ? await db.get('run', resume) : null
    if (resume)
      check(
        old?.owner === owner && ['paused', 'failed', 'partial', 'running', 'cancelled'].includes(old.status),
        'cannot resume',
      )
    const lease = await db.get('lease', 'writer')
    check(!lease || lease.until < Date.now(), 'knowledge base busy')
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
    Object.assign(run, {
      status: 'running',
      phase: 'inventory',
      session,
      rev,
      attempt: run.attempt + 1,
      started: now(),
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
    const lock = () => record('lease', owner, { rev, until: Date.now() + 90000, run: run.id }, 'writer')
    const locked = ['lease', 'writer', rev]
    try {
      await db.commit(
        [lock(), run, log(owner, 'start', { run: run.id, rev })],
        [guard('lease', 'writer', lease)],
      )
    } catch (e) {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      throw e
    }
    controllers.set(run.id, controller)
    const timer = setInterval(() => db.commit([lock()], [locked]).catch(cancel), 30000)
    const job = {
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
      const { budget, signal, started, ...counts } = job
      return { ...counts, ms: Date.now() - started, processPeakRssKiB: process.resourceUsage().maxRSS }
    }
    const save = async (rows = [], guards = [], completion) => {
      check(!job.signal.aborted, 'cancelled')
      run.cost = usage()
      // A rejected publication must leave the paused run's checkpoints intact.
      await db.commit([...rows, completion ? { ...run, ...completion } : run], [locked, ...guards])
      if (completion) Object.assign(run, completion)
    }
    try {
      await build({ run, job, save, force })
      return run
    } catch (e) {
      run.cost = usage()
      run.error =
        job.actions >= job.budget.actions && !controller.signal.aborted
          ? '探索调用预算已耗尽，已保存上个完成批次。可增加预算后恢复'
          : failure(e)
      if (timedOut) run.error = '任务达到时间上限，可从检查点恢复'
      run.status = controller.signal.aborted && !timedOut ? 'cancelled' : 'paused'
      await db.commit([run, log(owner, run.status, { run: run.id, reason: run.error })], [locked])
      throw e
    } finally {
      clearInterval(timer)
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      controllers.delete(run.id)
      await db.commit([{ ...lock(), until: 0 }], [locked]).catch(() => {})
    }
  }

  async function build({ run, job, save, force }) {
    const { owner } = run
    const global = owner === GLOBAL
    const s = await snapshot()
    const sources = global ? s.bindings : s.bindings.filter((b) => b.id === owner)
    if (!global) check(sources.length, 'source unavailable')
    else {
      const gate = preflight(s)
      check(gate.ready, gate.reason)
    }
    const prev = global ? s.global : s.locals.find((r) => r.owner === owner)
    const frozen = global ? s.locals : prev ? [prev] : []
    const input = Object.fromEntries(frozen.map((r) => [r.owner, r.id]))
    const pendingChanges = global
      ? (await db.list('change')).filter((c) => !s.global?.consumed.includes(c.id)).reverse()
      : []

    const frozenChanges = force ? null : (run.continuation?.changes ?? run.changeIds)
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
    const guards = [
      ...sources.map((b) => ['binding', b.id, b.rev]),
      ...sources.map((b) => ['head', b.id, input[b.id] ?? null]),
    ]
    if (global) guards.push(['head', GLOBAL, prev?.id ?? null])
    const manifest = digest([
      KNOWLEDGE_VERSION,
      PROMPT_VERSION,
      input,
      sources.map((b) => b.rev),
      prev?.id,
      changes.map((c) => c.id),
    ])
    if (run.manifest !== manifest || force) {
      run.observations = {}
      run.failures = []
      run.checkpoint = {}
      run.receipts = []
      run.steps = {}
      run.queue = undefined
    }
    const carry = run.continuation
    const resumeReview =
      !force &&
      carry?.queue &&
      carry.protocol === PROMPT_VERSION &&
      carry.release === prev?.id &&
      (!global || digest(carry.inputs) === digest(input)) &&
      digest(carry.grants) === digest(sources.map((b) => b.rev)) &&
      carry.until > Date.now()
    if (resumeReview) {
      run.checkpoint = carry.checkpoint
      run.receipts = carry.receipts
      run.observations = carry.observations ?? {}
    }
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
        await db.many('evidence', uniq([...frozen.flatMap((r) => r.evidence), ...supplements.map((x) => x.id)]))
      ).map(stamp),
    )
    const observe = async (e, started, created) => {
      const event = record('observation', e.owner, {
        run: run.id,
        result: e.id,
        grants: e.grants,
        started,
        expires: Date.now() + freshness,
        measured: !!e.plan,
        method: e.data.method ?? e.data.kind,
        deps: [e.id],
      })
      run.observations ??= {}
      observations[e.id] = run.observations[e.id] = {
        id: event.id,
        at: event.at,
        expires: event.expires,
        measured: event.measured,
      }
      await save(created ? [e, event] : [event])
      evidence.set(e.id, stamp(e))
      return stamp(e)
    }
    const prior = [...oldProof.values()]
    const touch = new Set()
    const newProof = async (b, asset, data, extra = {}, started = now()) => {
      const hash = digest(JSON.parse(JSON.stringify([b.rev, asset, data, extra])))
      const cached = prior.find((x) => x.hash === hash)
      if (cached && !force) return observe(cached, started, false)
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
      return observe(e, started, true)
    }
    if (global) {
      for (const b of (await db.list('binding')).filter((b) => b.active && !s.grants.has(b.rev))) {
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
      const scope = await catalog(b)
      run.scope = scope
      const read = reader(b, scope.assets, job)
      run.phase = 'capture'
      await save()
      for (const asset of scope.assets) {
        const row = { asset, state: 'pending' }
        run.coverage.push(row)
        try {
          check(!scope.denied?.includes(asset), 'out of scope or missing')
          const key = digest([b.rev, asset])
          let e = run.checkpoint[key] ? stamp(await db.get('evidence', run.checkpoint[key])) : null
          if (!e || e.expires <= Date.now()) {
            check(await valid(b), 'grant changed')
            const started = now()
            const data = fileTypes.includes(b.type) ? await inspectFile(b, asset) : await profile(read, asset)
            e = await newProof(b, asset, data, {}, started)
          } else {
            evidence.set(e.id, e)
            if (!oldProof.has(e.id)) touch.add(e.id)
          }
          run.checkpoint[key] = e.id
          row.state = touch.has(e.id) ? 'observed' : 'reused'
          row.ref = e.id
          if (e.data.kind === 'profile') row.fields = e.data.fields.length
          if (e.data.exact?.some((f) => f.missing) || e.data.omitted?.length)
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
      }
      if (scope.skipped.length) run.gaps.push({ reason: '未支持的文件格式', count: scope.skipped.length })
      if (!scope.assets.length) run.gaps.push({ reason: 'no readable assets' })
      if (scope.assets.length && !evidence.size)
        throw Error('本次未读到任何目标，保留上次发布版。' + run.coverage[0].reason)
    }
    // Measurements can only be reused when every input revision is still visible.
    for (const e of [...prior, ...(await db.many('evidence', prev?.cross ?? [])).map(stamp)]) {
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
    const localMembers = global ? frozen.flatMap((r) => r.members) : []
    const priorClaims = (await db.many('claim', uniq([...(prev?.members ?? []), ...localMembers])))
      .map((c) => stamped(c, { observations }))
      .filter(
        (c) =>
          c &&
          refsValid(c, s.grants) &&
          c.expires > Date.now() &&
          c.deps.every((id) => evidence.has(id)) &&
          (c.owner === owner || localMembers.includes(c.id)) &&
          (!global || c.owner !== GLOBAL || stillSupported(c, s, prev)),
      )
    for (const e of (await db.many('evidence', run.receipts ?? [])).map(stamp)) {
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
      reader,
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
    const baseProfiles = [...evidence.values()].filter((p) => p.data.kind === 'profile')
    if (global && evidence.size) {
      const live = sources.filter((b) => [...evidence.values()].some((e) => !e.plan && e.owner === b.id))
      const gate = preflight({ bindings: live, locals: frozen })
      check(gate.ready, '有效来源不足，请更新已过期的单源。' + gate.reason)
    }
    const prototypes = objectCandidates(baseProfiles)
    const items = agenda(global, baseProfiles, sources)
    await verifyAgenda({ items, job, run, executeRequest, save, evidence })
    // Receipts are evidence attached to assets, never independent exploration targets.
    for (const id of touch) for (const dep of evidence.get(id)?.deps ?? []) touch.add(dep)
    const discovery = discover(
      [...evidence.values()].filter((e) => !e.plan),
      touch,
      prev?.cursor ?? 0,
    )
    run.phase = 'discover'
    const track = record('discovery', owner, {
      run: run.id,
      items: discovery,
      prototypes,
      input,
      changes: changes.map((c) => c.id),
    })
    await save([track])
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
    const affected = new Set(discovery.filter((i) => i.changed).flatMap((i) => i.near))
    const unresolved = new Set((prev?.gaps ?? []).flatMap((g) => [g.ref, ...(g.refs ?? [])]))
    for (const id of unresolved) for (const ref of oldProof.get(id)?.deps ?? []) unresolved.add(ref)
    const crossChanged = new Set(
      items.filter((t) => t.cross && t.state !== 'reused').flatMap((t) => [t.plan.left.ref, t.plan.right?.ref]),
    )
    const work = discovery.filter(
      (i) => crossChanged.has(i.id) || i.changed || affected.has(i.id) || unresolved.has(i.id),
    )
    // Even with no delta, revisit previously isolated assets on a rotating schedule.
    for (const i of discovery.slice(0, 8)) if (!work.includes(i)) work.push(i)
    if (force) work.splice(0, work.length, ...discovery)
    const { approved, queue } = await exploreRounds({
      run,
      job,
      save,
      discovery,
      work,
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
      carry: resumeReview ? carry : null,
    })
    const crossProof = [...evidence.values()].filter((e) => e.owner === GLOBAL)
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
      throw Error(
        '跨源核验全部受阻，保留上次全局版本。' + (items.find((t) => t.reason)?.reason ?? '请检查核验任务'),
      )
    }
    if (global && !items.length && discovery.length) {
      run.crossNote = '未发现可直接比较的键，保留定义核验与来源范围'
      if (
        baseProfiles.length &&
        new Set(baseProfiles.map((p) => p.owner)).size > 1 &&
        !approved.some((c) => c.statement.predicate === 'sameConcept')
      )
        run.gaps.push({ reason: run.crossNote })
    }
    if (run.incomplete && !approved.length && !withdraw.size) throw Error('预算耗尽，尚无可发布的新结论')
    // Keep failure reasons structured and never let unsupported model gap citations
    // manufacture provenance. Deduplicate only checks with the same input scope.
    const receiptIds = new Set([...failed.values()].map((f) => f.id))
    run.gaps = [
      ...new Map(
        run.gaps.map((g) => {
          if (g.receipt && !receiptIds.has(g.receipt)) g = { ref: g.ref, reason: '所引失败回执无法核对' }
          return [g.receipt ?? digest(g), g]
        }),
      ).values(),
    ]
    const byStatement = new Map()
    for (const c of priorClaims)
      if (!withdraw.has(c.id) && !approved.some((a) => a.statement.replaces === c.id))
        byStatement.set(digest(c.statement), c)
    const novel = []
    for (const c of approved)
      if (!byStatement.has(digest(c.statement))) {
        byStatement.set(digest(c.statement), c)
        novel.push(c)
      }
    // Only closed subsets survive withdrawal. No circular semantic references.
    let members = [...byStatement.values()]
    while (true) {
      const present = new Set(members.map((c) => c.id))
      const invalid = members.filter((c) =>
        [...(c.statement.dependsOn ?? []), ...(c.statement.aligns ?? [])].some((id) => !present.has(id)),
      )
      if (!invalid.length) break
      run.gaps.push(...invalid.map((c) => ({ refs: c.deps, reason: '依赖主张已撤销或替代' })))
      members = members.filter((c) => !invalid.includes(c))
    }
    const retained = novel.filter((c) => members.includes(c))
    const rows = [...retained, ...retained.flatMap(revisions)]
    const endpoints = resolveEndpoints(members)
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
      task.inferences = claims.filter((c) => c.statement.nature === 'inferred').map((c) => c.id)
      if (evidence.has(task.receipt) && !task.interpretations.length) {
        task.semanticStatus = '仅技术测量，尚无已核实的业务关系'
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
    const exploration = record('exploration', owner, {
      run: run.id,
      input,
      discovery: track.id,
      receipts: run.receipts ?? [],
      failures: run.failures ?? [],
      supplements: extra,
      grants: sources.map((b) => b.rev),
      deps: [...evidence.keys()],
    })
    await save([exploration])
    run.phase = 'compose'
    let writerCalls = 0
    const writer = (fn) =>
      fn && !run.incomplete
        ? async (packet) => {
            if (job.writing >= job.budget.writing) return
            check(
              !job.signal.aborted && (await Promise.all(sources.map(valid))).every(Boolean),
              'grant changed before writing',
            )
            writerCalls++
            job.writing++
            job.inputBytes += Buffer.byteLength(JSON.stringify(packet))
            try {
              const output = await fn({ packet, global, session: run.session, signal: job.signal })
              job.outputBytes += Buffer.byteLength(JSON.stringify(output ?? null))
              await save([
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
    const { book, rows: pagesToSave } = await compileBook(
      owner,
      members,
      writer(reason.compose),
      writer(reason.verify),
      prev ? await db.many('page_rev', (await db.get('book', prev.book)).pages) : [],
    )
    rows.push(...pagesToSave)
    const latest = [...evidence.values()]
    const ids = latest.map((e) => e.id)
    check(
      members.every(
        (c) => c.deps.every((id) => evidence.has(id)) && stamped(c, { observations }).expires > Date.now(),
      ),
      'expired proof',
    )
    check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed before publish')
    const { profiles, verified, conditional, fieldStatus } = coverage(latest, members)
    const summary = {
      concepts: new Set(
        members
          .filter((c) => c.objectModel.role !== 'asset' && c.statement.nature !== 'inferred')
          .map((c) => c.entity),
      ).size,
      pages: book.pages.length,
      writerCalls,
      rounds: queue.rounds.length,
      verifiedChecks: items.filter((x) => ['verified', 'reused'].includes(x.state)).length,
      blockedChecks: items.filter((x) => !['verified', 'reused'].includes(x.state)).length,
      crossCandidates: items.filter((x) => x.cross).length,
      crossMeasurements: crossProof.length,
      resolvedRelations: Object.keys(endpoints).length,
      unresolvedRelations: members.filter((c) => c.statement.object && c.statement.right && !endpoints[c.id])
        .length,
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
      pendingFields: fieldStatus.flatMap((p) => p.fields).filter((f) => f.priority && !f.verified).length,
      explainedFields: fieldStatus.reduce((n, p) => n + p.fields.filter((f) => f.explained).length, 0),
      verifiedFields: verified.size,
      conditionalFields: [...conditional].filter((k) => !verified.has(k)).length,
      discovered: discovery.length,
      isolated: discovery.filter((i) => !i.near.length).length,
      truncated: discovery.filter((i) => i.truncated).length,
      reused: latest.filter((e) => !run.observations[e.id]).length,
      observed: Object.keys(run.observations).length,
      supplemental: extra.length,
      explained: profiles.filter((e) =>
        members.some((c) => c.deps.includes(e.id) && c.statement.nature !== 'inferred'),
      ).length,
      assets: run.coverage.length,
      read: run.coverage.filter((x) => ['indexed', 'observed', 'reused'].includes(x.state)).length,
      fields: latest.reduce((n, e) => n + (e.data.fields?.length ?? 0), 0),
      profiles: latest.filter((e) => e.data.kind === 'profile').length,
      facts: members.filter((c) => c.statement.nature !== 'inferred').length,
      inferences: members.filter((c) => c.statement.nature === 'inferred').length,
      gaps: run.gaps.length,
      restrictedQueries: members.filter((c) => c.queryDenied).length,
      proposed: candidates.length,
      reviewed: reviews.length,
      accepted: approved.length,
      deferred: candidates.length - approved.length,
      newClaims: retained.length,
      changed: discovery.filter((x) => x.changed).length,
      receipts: run.receipts?.length ?? 0,
    }
    if (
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
      for (const item of prev.past ?? []) if (!present.has(item.id) && !withdraw.has(item.id)) past.push(item)
    }
    const fieldRecord = record('fieldStatus', owner, { run: run.id, items: fieldStatus })
    rows.push(fieldRecord)
    if (
      prev &&
      !retained.length &&
      !withdraw.size &&
      !run.incomplete &&
      members.length === prev.members.length &&
      members.every((c) => prev.members.includes(c.id)) &&
      !touch.size &&
      !extra.some((x) => !prev.supplements?.some((y) => y.id === x.id)) &&
      !changes.length &&
      !Object.keys(run.observations).length &&
      !run.failures.length &&
      !run.gaps.length &&
      !prev.gaps.length
    ) {
      await save([log(owner, 'unchanged', { run: run.id, release: prev.id })], guards, {
        status: 'done',
        phase: 'finished',
        finished: now(),
        summary,
        unchanged: prev.id,
      })
      return
    }
    const r = publish(owner, {
      parent: prev?.id ?? null,
      input,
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
        exploration.id,
        ...inventory.map((o) => o.id),
        ...ids,
        ...ids.map((id) => observations[id]?.id).filter(Boolean),
        ...members.map((c) => c.id),
      ]),
      contentHash: digest([
        book.hash,
        ids,
        members.map((c) => c.id),
        input,
        ids.map((id) => observations[id]?.id),
      ]),
      consumed: global
        ? uniq([...(prev?.consumed ?? []), ...(run.incomplete ? [] : changes.map((c) => c.id))])
        : [],
      checkCursor: run.checkCursor,
      checks: run.checks,
      work: items,
      rounds: queue.rounds,
      attempts: queue.attempts ?? [],
      cursor: (prev?.cursor ?? 0) + 8,
    })
    if (!global) rows.push(record('change', owner, { reason: 'local release', version: r.id }))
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
        release: r.id,
        grants: sources.map((b) => b.rev),
        checkpoint: run.checkpoint,
        receipts: run.receipts,
        until: Math.min(...latest.map((e) => e.expires)),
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
    await save(rows, guards, completion)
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
    const lease = await db.get('lease', 'writer')
    check(!lease || lease.until < Date.now(), 'knowledge base busy')
    const s = await snapshot()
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
    const copy = record('release', owner, { ...revision(r), parent: h.rev, rollback: id })
    await db.commit(
      [
        copy,
        record('head', owner, { rev: copy.id }, owner),
        log(owner, 'rollback', { id }),
        record('change', owner, { reason: 'rollback' }),
      ],
      [
        ['head', owner, h.rev],
        guard('lease', 'writer', lease),
        ...s.bindings.map((b) => ['binding', b.id, b.rev]),
        ...(owner === GLOBAL ? s.locals.map((l) => ['head', l.owner, l.id]) : []),
      ],
    )
    return copy.id
  }
  async function status({ limit = 100 } = {}) {
    const s = await snapshot()
    const lease = await db.get('lease', 'writer')
    const activeRunId = lease?.until > Date.now() ? lease.run : null
    const runs = await db.runStatus(activeRunId, cap(limit, 1000))
    const history = await db.list('release', null, cap(limit, 1000))
    const bindings = await db.list('binding')
    return {
      bindings: bindings.filter((b) => b.active).map((b) => ({ ...b, available: s.grants.has(b.rev) })),
      activeRunId,
      pending: await pending(s),
      preflight: preflight({
        ...s,
        locals: s.locals.filter((r) => r.evidence.some((id) => r.observations[id]?.expires > Date.now())),
      }),
      runs: runs.map(
        ({
          id,
          owner,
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
          release,
          retryOf,
          incomplete,
          unchanged,
          budget,
          protocol,
          resumeUntil,
          work,
        }) => ({
          id,
          progressInfo,
          checks,
          reviewProgress,
          timings,
          release,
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
  async function inspect(id) {
    const r = await db.get('release', id)
    const s = await snapshot()
    check(r, 'release unavailable')
    const available = (await db.many('evidence', r.evidence)).filter((e) => refsValid(e, s.grants))
    const complete =
      available.length === r.evidence.length && (r.owner === GLOBAL || s.bindings.some((b) => b.id === r.owner))
    const fields = complete ? (await db.get('fieldStatus', r.fields))?.items : []
    await stable(s)
    return {
      fields,
      complete,
      failures: complete
        ? (await db.many('receipt', r.failures ?? [])).filter((f) => refsValid(f, s.grants))
        : [],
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
    bind,
    revoke,
    start,
    release,
    status,
    view,
    explain,
    diff,
    inspect,
    evidence,
    rollback,
    feedback,
    query,
    cancel: (id) => controllers.get(id)?.abort(),
    shutdown: () => controllers.forEach((c) => c.abort()),
  }
}
