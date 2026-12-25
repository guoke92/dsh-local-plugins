import { check, KNOWLEDGE_VERSION } from '@local/contracts'
import { uid, record, now, digest } from './database.js'
import { fileRoot, inspectFile, listFiles } from './files.js'
import { compare, domain, fingerprint, measure, profile, presence, redact, endpointFields } from './evidence.js'
import { GLOBAL, adjudicate, index, uniq, pages, discover } from './publication.js'

const fileTypes = ['doc', 'code']
const guard = (kind, id, row) => [kind, id, row?.rev ?? null]
const ttl = 24 * 3600 * 1000
const cap = (n, max) => (Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : max)
const log = (owner, action, data = {}) => record('audit', owner, { action, ...data })
const failure = (e) => redact(e?.message ?? 'operation failed').slice(0, 320)
const refsValid = (item, grants) => item?.grants.every((id) => grants.has(id))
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
  function usable(c, s) {
    return (
      refsValid(c, s.grants) &&
      c.expires > Date.now() &&
      (c.owner === GLOBAL || s.localClaims.has(c.id)) &&
      c.deps.every((id) => s.localProof.has(id) || s.global?.cross.includes(id))
    )
  }
  async function view({ owner = GLOBAL, version, query = '', inferences = false } = {}) {
    const s = await snapshot()
    const latest = owner === GLOBAL ? s.global : s.locals.find((r) => r.owner === owner)
    const r = version ? await db.get('release', version) : latest
    if (!r) return { pages: [], relations: [], version: null }
    check(r.owner === owner, 'wrong release')
    const history = !!version
    const claims = (await db.many('claim', r.members)).filter((c) =>
      history ? refsValid(c, s.grants) : usable(c, s),
    )
    const relations = []
    if (!history && owner !== GLOBAL && s.global) {
      const current = new Set(r.evidence)
      const edges = (await db.many('claim', s.global.members)).filter(
        (c) => c?.owner === GLOBAL && usable(c, s) && c.deps.some((d) => current.has(d)),
      )
      relations.push(...pages(edges, query, inferences))
    }
    await stable(s)
    return {
      version: r.id,
      at: r.at,
      history: !!history,
      pages: pages(claims, query, inferences),
      relations,
      global: s.global?.id,
      limited: r.members.length - claims.length,
    }
  }
  async function explain(owner, version, id) {
    const r = await db.get('release', version)
    check(r?.owner === owner && r.members.includes(id), 'claim not in release')
    const s = await snapshot()
    const c = await db.get('claim', id)
    check(refsValid(c, s.grants), 'access denied')
    const evidence = await db.many('evidence', c.deps)
    await stable(s)
    return {
      claim: c,
      version,
      run: r.run,
      active:
        usable(c, s) &&
        (owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === owner))?.members.includes(id),
      evidence,
    }
  }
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
      check(++job.reads <= job.budget.reads, 'read budget exceeded')
      const result = await source().knowledgeRead(b.datasourceId, { ...req, allowed: assets })
      check(!job.signal.aborted && (await valid(b)), 'read expired')
      return result
    }
  }
  async function pending() {
    const s = await snapshot()
    const consumed = new Set(s.global?.consumed ?? [])
    const changes = (await db.list('change')).filter((x) => !consumed.has(x.id))
    const outdated = s.global ? (await db.many('claim', s.global.members)).filter((c) => !usable(c, s)).length : 0
    return { changes: changes.map(({ id, owner, reason }) => ({ id, owner, reason })), outdated }
  }
  async function query({ owner, version, claim, fields, count = false, limit }, safety, session) {
    const checkPlan = async () => {
      const s = await snapshot()
      const r = owner === GLOBAL ? s.global : s.locals.find((x) => x.owner === owner)
      check(r?.id === version && r.members.includes(claim), 'stale query')
      const c = await db.get('claim', claim)
      check(usable(c, s) && c.uses.includes('query'), 'query was not approved')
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
    const run = old?.release
      ? record('run', owner, { retryOf: old.id, version: KNOWLEDGE_VERSION, attempt: 0, checkpoint: {} })
      : (old ?? record('run', owner, { version: KNOWLEDGE_VERSION, attempt: 0, checkpoint: {} }))
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    if (signal?.aborted) cancel()
    const timeout = setTimeout(cancel, cap(budget.ms, 60 * 60 * 1000))
    const rev = uid()
    Object.assign(run, {
      status: 'running',
      phase: 'inventory',
      session,
      rev,
      attempt: run.attempt + 1,
      started: now(),
      error: null,
      budget: {
        rows: cap(budget.rows, 100000),
        reads: cap(budget.reads, 2000),
        actions: cap(budget.actions, 160),
      },
    })
    const lock = () => record('lease', owner, { rev, until: Date.now() + 90000, run: run.id }, 'writer')
    const locked = ['lease', 'writer', rev]
    try {
      await db.commit([lock(), run, log(owner, 'start', { run: run.id, rev })], [guard('lease', 'writer', lease)])
    } catch (e) {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      throw e
    }
    controllers.set(run.id, controller)
    const timer = setInterval(() => db.commit([lock()], [locked]).catch(cancel), 30000)
    const job = { signal: controller.signal, reads: 0, actions: 0, budget: run.budget }
    const save = async (rows = [], guards = []) => {
      check(!job.signal.aborted, 'cancelled')
      run.cost = { reads: job.reads, actions: job.actions }
      await db.commit([...rows, run], [locked, ...guards])
    }
    try {
      await build({ run, job, save, force })
      return run
    } catch (e) {
      run.error = failure(e)
      run.status = controller.signal.aborted ? 'cancelled' : 'paused'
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
    const prev = global ? s.global : s.locals.find((r) => r.owner === owner)
    const frozen = global ? s.locals : prev ? [prev] : []
    const input = Object.fromEntries(frozen.map((r) => [r.owner, r.id]))
    const pendingChanges = global
      ? (await db.list('change')).filter((c) => !s.global?.consumed.includes(c.id)).reverse()
      : []
    const changes = pendingChanges.filter((c) => !c.hint || !refsValid(c, s.grants))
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
      input,
      sources.map((b) => b.rev),
      prev?.id,
      changes.map((c) => c.id),
    ])
    if (run.manifest !== manifest || force) {
      run.checkpoint = {}
      run.receipts = []
      run.steps = {}
    }
    run.manifest = manifest
    run.input = { ...input }
    run.coverage = []
    run.gaps = []
    const evidence = new Map(),
      additions = new Map()
    const oldProof = index(await db.many('evidence', uniq(frozen.flatMap((r) => r.evidence))))
    const prior = [...oldProof.values()]
    const touch = new Set()
    const newProof = async (b, asset, data, extra = {}, started = now()) => {
      const hash = digest(JSON.parse(JSON.stringify([b.rev, asset, data, extra])))
      const cached = prior.find((x) => x.hash === hash && x.expires > Date.now())
      if (cached && !force) {
        evidence.set(cached.id, cached)
        return cached
      }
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
      await save([e])
      evidence.set(e.id, e)
      touch.add(e.id)
      return e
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
        else if (r.gaps.length) run.gaps.push({ source: b.id, reason: '单源仍有待核验项', count: r.gaps.length })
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
          let e = run.checkpoint[key] ? await db.get('evidence', run.checkpoint[key]) : null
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
          row.state = 'failed'
          row.reason = failure(e)
          run.gaps.push({ asset, reason: row.reason })
        }
        await save([log(owner, 'capture', { run: run.id, ...row })])
      }
      if (scope.skipped.length) run.gaps.push({ reason: '未支持的文件格式', count: scope.skipped.length })
      if (!scope.assets.length) run.gaps.push({ reason: 'no readable assets' })
      if (scope.assets.length && !evidence.size)
        throw Error('本次未读到任何目标，保留上次发布版。' + run.coverage[0].reason)
    }
    // Measurements can only be reused when every input revision is still visible.
    for (const e of [...prior, ...(await db.many('evidence', prev?.cross ?? []))]) {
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
    const priorClaims = (await db.many('claim', uniq([...(prev?.members ?? []), ...localMembers]))).filter(
      (c) =>
        c &&
        refsValid(c, s.grants) &&
        c.expires > Date.now() &&
        c.deps.every((id) => evidence.has(id)) &&
        (c.owner === owner || localMembers.includes(c.id)),
    )
    const bindings = index(sources)
    for (const e of await db.many('evidence', run.receipts ?? [])) {
      if (e?.expires > Date.now() && refsValid(e, s.grants) && e.deps.every((id) => evidence.has(id))) {
        evidence.set(e.id, e)
        if (global && e.owner !== GLOBAL && !oldProof.has(e.id)) additions.set(e.id, e)
      }
    }
    const getEndpoint = (spec) => {
      const e = evidence.get(spec.ref)
      check(e?.data.kind === 'profile', 'expected profile reference')
      const b = bindings.get(e.owner)
      const endpoint = { ...spec, table: e.asset }
      const names = e.data.fields.map((f) => f.path)
      check(
        endpointFields(endpoint).every((k) => names.includes(k)),
        'unknown field',
      )
      return { e, b, endpoint, read: reader(b, [e.asset], job) }
    }
    const request = async (plan) => {
      check(['presence', 'domain', 'measure', 'summarize'].includes(plan.op), 'unsupported work order')
      check(Array.isArray(plan.left?.keys) && plan.left.keys.length, 'keys required')
      check(plan.op === 'measure' ? Array.isArray(plan.right?.keys) : !plan.right, 'unexpected endpoint')
      if (['domain', 'presence'].includes(plan.op))
        check(
          Object.keys(plan.left).every((k) => ['ref', 'keys'].includes(k)),
          'statistics cover the complete field',
        )
      const a = getEndpoint(plan.left)
      const b = plan.op === 'measure' ? getEndpoint(plan.right) : null
      const deps = uniq([a.e.id, ...(b ? [b.e.id] : [])])
      const cross = b && a.b.id !== b.b.id
      if (cross) check(global && a.b.compare && b.b.compare, 'local comparison not authorized')
      const cached = [...evidence.values()].find(
        (e) => e.plan && digest(e.plan) === digest(plan) && e.expires > Date.now(),
      )
      if (cached) return cached
      const started = now()
      let data
      if (plan.op === 'summarize') {
        const { stats } = await measure(a.read, a.endpoint, job.budget.rows)
        data = { kind: 'summary', ...stats, started, ended: now() }
      } else if (b) {
        check(
          plan.left.keys.length === plan.right.keys.length && plan.left.convert === plan.right.convert,
          'incompatible keys',
        )
        const left = await measure(a.read, a.endpoint, job.budget.rows)
        const between = now()
        const right = await measure(b.read, b.endpoint, job.budget.rows)
        data = { ...compare(left, right), started, between, ended: now(), snapshot: 'independent' }
      } else {
        const field = plan.left.keys[0]
        check(plan.left.keys.length === 1, 'one field required')
        if (plan.op === 'domain') check(a.b.domain, 'domain not authorized')
        data =
          plan.op === 'presence'
            ? await presence(a.read, a.e.asset, field)
            : await domain(a.read, a.e.asset, field, job.budget.rows)
      }
      const origin = cross ? { id: GLOBAL, type: 'cross', rev: a.b.rev } : a.b
      const proof = await newProof(
        origin,
        a.e.asset,
        data,
        { plan, deps, grants: uniq([a.b.rev, ...(b ? [b.b.rev] : [])]) },
        started,
      )
      if (global && !cross && !oldProof.has(proof.id)) additions.set(proof.id, proof)
      return proof
    }
    const discovery = discover(
      [...evidence.values()].filter(
        (e) => !run.receipts?.includes(e.id) || oldProof.has(e.id) || prev?.cross.includes(e.id),
      ),
      touch,
      prev?.cursor ?? 0,
    )
    run.phase = 'discover'
    const track = record('discovery', owner, {
      run: run.id,
      items: discovery,
      input,
      changes: changes.map((c) => c.id),
    })
    await save([track])
    const candidates = [],
      reviews = [],
      withdraw = new Set(),
      repairs = []
    const ask = async (stage, packet) => {
      const explore = async (args) => {
        check(!job.signal.aborted && ++job.actions <= job.budget.actions, 'action budget exceeded')
        check((await db.get('lease', 'writer'))?.rev === run.rev, 'inactive lease')
        check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed')
        try {
          let result
          const offset = Number.isSafeInteger(args.offset) && args.offset > 0 ? args.offset : 0
          if (args.action === 'draft' && stage === 'review') result = { claims: packet.claims, gaps: packet.gaps }
          else if (args.action === 'index') result = discovery.slice(offset, offset + 40)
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
            result = await request(args.plan)
            run.receipts = uniq([...(run.receipts ?? []), result.id])
          }
          check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed')
          await save([log(owner, args.action, { run: run.id, stage, ref: result.id ?? args.ref, offset })])
          return result
        } catch (e) {
          await save([log(owner, 'refused', { run: run.id, stage, reason: failure(e) })])
          throw e
        }
      }
      check(
        !job.signal.aborted && (await Promise.all(sources.map(valid))).every(Boolean),
        'grant changed before model call',
      )
      const key = digest([stage, packet, priorClaims.map((c) => c.id)])
      const step = run.steps?.[key] && (await db.get('submission', run.steps[key]))
      if (step && step.refs.every((id) => evidence.has(id))) return step.output
      const output = await reason({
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
          sourceNames: sources.map(({ id, type, name }) => ({ id, type, name })),
          count: discovery.length,
          previous: priorClaims.length,
          signals: signals.map((x) => ({ hint: x.hint, version: x.version, owner: x.owner })),
          ...packet,
        },
      })
      check(output && typeof output === 'object', 'missing submission')
      check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed during model call')
      const stepRecord = record('submission', owner, {
        run: run.id,
        stage,
        output,
        refs: uniq((output.claims ?? []).flatMap((c) => c.refs ?? [])),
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
    if (!discovery.length) changes.splice(0, changes.length, ...changes.filter((c) => !c.hint))
    if (discovery.length) {
      const affected = new Set(discovery.filter((i) => i.changed).flatMap((i) => i.near))
      const unresolved = new Set((prev?.gaps ?? []).flatMap((g) => [g.ref, ...(g.refs ?? [])]))
      const work = discovery.filter((i) => i.changed || affected.has(i.id) || unresolved.has(i.id))
      // Even with no delta, revisit previously isolated assets on a rotating schedule.
      for (const i of discovery.slice(0, 8)) if (!work.includes(i)) work.push(i)
      if (force) work.splice(0, work.length, ...discovery)
      for (let i = 0; i < work.length; i += 16) {
        const batch = work.slice(i, i + 16)
        const context = batch.map((item) => {
          const d = evidence.get(item.id).data
          return {
            ...item,
            fields: d.fields?.slice(0, 24).map((f) => f.path),
            excerpt: d.fragments?.[0]?.text.slice(0, 300),
          }
        })
        const result = await ask('discover', {
          context,
          unresolved: prev?.gaps.filter((g) => batch.some((x) => x.id === g.ref)).slice(0, 15),
          known: priorClaims
            .filter((c) => c.deps.some((id) => batch.some((x) => x.id === id)))
            .slice(0, 30)
            .map((c) => ({ id: c.id, text: c.statement.text })),
        })
        check(Array.isArray(result.claims) && Array.isArray(result.gaps), 'need claims and gaps')
        for (const item of batch)
          if (!result.claims.some((c) => c.refs?.includes(item.id)) && !result.gaps.some((g) => g.ref === item.id))
            run.gaps.push({ ref: item.id, reason: '未提交处置' })
        run.gaps.push(...result.gaps)
        candidates.push(...result.claims)
      }
      run.phase = 'review'
      await save()
      async function reviewBatch(i, repair = false) {
        const chunk = candidates.slice(i, i + 12)
        const result = await ask('review', {
          claims: chunk,
          blind: discovery.slice(-8),
          gaps: run.gaps.slice(-12),
        })
        check(Array.isArray(result.reviews), 'missing independent review')
        for (const item of result.reviews) {
          if (!Number.isInteger(item.index) || !chunk[item.index]) continue
          if (!repair && item.verdict === 'repair')
            repairs.push({ index: item.index + i, reason: item.reason, claim: chunk[item.index] })
          reviews.push({ ...item, index: item.index + i, fingerprint: digest(chunk[item.index]) })
        }
        for (const g of result.gaps ?? []) run.gaps.push(g)
        for (const id of result.withdraw ?? [])
          if (priorClaims.some((c) => c.owner === owner && c.id === id)) withdraw.add(id)
      }
      for (let i = 0; i < Math.max(1, candidates.length); i += 12) await reviewBatch(i)
      if (repairs.length && job.actions + 10 < job.budget.actions && job.reads < job.budget.reads) {
        run.phase = 'recheck'
        for (let n = 0; n < repairs.length; n += 6) {
          const requests = repairs.slice(n, n + 6)
          const targets = new Set(requests.flatMap((r) => r.claim.refs))
          const corrected = await ask('repair', { context: discovery.filter((x) => targets.has(x.id)), requests })
          check(Array.isArray(corrected.claims) && Array.isArray(corrected.gaps), 'invalid repair')
          const offset = candidates.length
          candidates.push(...corrected.claims)
          run.gaps.push(...corrected.gaps)
          for (let i = offset; i < candidates.length; i += 12) await reviewBatch(i, true)
        }
      }
    }
    const { approved, gaps } = adjudicate(owner, candidates, reviews, [...evidence.values()], priorClaims)
    run.gaps.push(
      ...gaps.filter(
        (g) =>
          !repairs.some(
            (r) =>
              r.index === g.candidate &&
              approved.some(
                (a) =>
                  a.statement.subject === r.claim.subject &&
                  a.statement.predicate === r.claim.predicate &&
                  r.claim.refs.every((id) => a.deps.includes(id)),
              ),
          ),
      ),
    )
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
    const members = [...byStatement.values()]
    const rows = [...novel]
    const publish = (id, data) => {
      const release = record('release', id, { run: run.id, version: KNOWLEDGE_VERSION, ...data })
      rows.push(
        release,
        record('head', id, { rev: release.id }, id),
        log(id, 'publish', { run: run.id, release: release.id }),
      )
      return release
    }
    for (const r of frozen) {
      const ids = [...additions.values()].filter((e) => e.owner === r.owner).map((e) => e.id)
      if (ids.length) {
        const local = publish(r.owner, {
          ...revision(r),
          parent: r.id,
          deps: uniq([...r.deps, ...ids]),
          evidence: uniq([...r.evidence, ...ids]),
          contentHash: digest([r.contentHash, ids]),
        })
        input[r.owner] = local.id
      }
    }
    const latest = [...evidence.values()]
    const ids = latest.map((e) => e.id)
    check(
      members.every((c) => c.deps.every((id) => evidence.has(id)) && c.expires > Date.now()),
      'expired proof',
    )
    check((await Promise.all(sources.map(valid))).every(Boolean), 'grant changed before publish')
    const profiles = latest.filter((e) => e.data.kind === 'profile')
    const verified = new Set()
    for (const e of profiles)
      for (const f of e.data.exact ?? []) if (!f.missing) verified.add(e.id + '#' + f.field)
    for (const e of latest)
      if (e.plan)
        for (const end of [e.plan.left, e.plan.right].filter(Boolean)) {
          for (const field of ['measure', 'summarize'].includes(e.plan.op) ? endpointFields(end) : end.keys)
            verified.add(end.ref + '#' + field)
        }
    const fieldStatus = profiles.map((p) => ({
      ref: p.id,
      asset: p.asset,
      fields: p.data.fields.map((f) => ({
        path: f.path,
        observed: p.data.sampled > 0,
        verified: verified.has(p.id + '#' + f.path),
        explained: members.some(
          (c) =>
            c.statement.nature !== 'inferred' &&
            c.statement.important?.some((i) => i.ref === p.id && i.path === f.path),
        ),
        status:
          p.data.rows === 0
            ? 'empty asset'
            : p.data.exact?.some((x) => x.field === f.path && x.missing)
              ? 'unverified empty sample'
              : f.nonNull
                ? 'observed'
                : 'sample empty',
      })),
    }))
    const summary = {
      explainedFields: fieldStatus.reduce((n, p) => n + p.fields.filter((f) => f.explained).length, 0),
      verifiedFields: verified.size,
      discovered: discovery.length,
      isolated: discovery.filter((i) => !i.near.length).length,
      truncated: discovery.filter((i) => i.truncated).length,
      reused: latest.filter((e) => e.run !== run.id).length,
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
      newClaims: novel.length,
      changed: touch.size,
      receipts: run.receipts?.length ?? 0,
    }
    const fieldRecord = record('fieldStatus', owner, { run: run.id, items: fieldStatus })
    rows.push(fieldRecord)
    const r = publish(owner, {
      parent: prev?.id ?? null,
      input,
      fields: fieldRecord.id,
      coverage: run.coverage,
      discovery: track.id,
      summary,
      gaps: run.gaps,
      evidence: ids,
      cross: latest.filter((e) => e.owner === GLOBAL).map((e) => e.id),
      members: members.map((c) => c.id),
      deps: uniq([...ids, ...members.map((c) => c.id)]),
      contentHash: digest([ids, members.map((c) => c.id), input]),
      consumed: global ? uniq([...(prev?.consumed ?? []), ...changes.map((c) => c.id)]) : [],
      cursor: (prev?.cursor ?? 0) + 8,
    })
    if (!global) rows.push(record('change', owner, { reason: 'local release', version: r.id }))
    run.status = run.gaps.length || !members.length ? 'partial' : 'done'
    run.phase = 'finished'
    run.finished = now()
    run.release = r.id
    run.summary = summary
    run.checkpoint = {}
    run.steps = {}
    await save(rows, guards)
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
    const grants = (await snapshot()).grants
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
    return { from: a.id, to: b.id, added: delta(a, b), removed: delta(b, a) }
  }
  async function rollback(owner, id, expected) {
    const r = await db.get('release', id)
    const h = await head(owner)
    check(h && r?.owner === owner, 'unknown release')
    check(!expected || expected === h.rev, '当前版本已改变，请重新核对')
    const lease = await db.get('lease', 'writer')
    check(!lease || lease.until < Date.now(), 'knowledge base busy')
    const s = await snapshot()
    const proofs = await db.many('evidence', r.evidence)
    check(
      proofs.every((e) => refsValid(e, s.grants) && e.expires > Date.now()),
      'invalid rollback evidence',
    )
    if (owner === GLOBAL)
      check(
        r.evidence.every((id) => s.localProof.has(id) || r.cross.includes(id)),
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
  async function status() {
    const s = await snapshot()
    const runs = await db.list('run', null, 20)
    const history = await db.list('release', null, 100)
    const bindings = await db.list('binding')
    return {
      bindings: bindings.filter((b) => b.active).map((b) => ({ ...b, available: s.grants.has(b.rev) })),
      pending: await pending(),
      runs: runs.map(({ id, owner, status, phase, started, finished, cost, summary, error, coverage, rev }) => ({
        id,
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
      })),
      history: history
        .filter((x) => x.owner === GLOBAL || s.bindings.some((b) => b.id === x.owner))
        .map(({ id, at, owner, summary, parent }) => ({ id, at, owner, summary, parent })),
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
      coverage: complete ? r.coverage : [],
      gaps: complete ? r.gaps : [],
      summary: r.summary,
      evidence: available.map((e) => ({
        id: e.id,
        owner: e.owner,
        asset: e.asset,
        kind: e.data.kind,
        at: e.at,
        expires: e.expires,
      })),
      audit: complete ? (await db.list('audit', r.owner, 2000)).filter((a) => a.run === r.run) : [],
    }
  }
  async function evidence(id) {
    const e = await db.get('evidence', id)
    check(e && refsValid(e, (await snapshot()).grants), 'missing or revoked')
    return e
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
