import { endpointFields } from './evidence.js'
import { check } from '@local/contracts'
import { digest } from './database.js'

// Reserve the last KiB for the host's envelope and remainingActions.
const max = 23 * 1024
const bytes = (x) => Buffer.byteLength(JSON.stringify(x))
export function receiptPage(items, offset = 0, head = {}) {
  const out = { ...head, receipts: [], total: items.length, next: null }
  check(bytes(out) < max - 512, '候选过大，请拆分复核')
  for (const e of items.slice(offset, offset + 20)) {
    const { id, asset, at, owner, plan, data, observation } = e
    const receipt = { id, asset, at, owner, plan, data, observation }
    if (bytes(out) + bytes(receipt) > max) {
      if (out.receipts.length) break
      out.receipts.push({ id, partial: true, action: 'read' })
    } else out.receipts.push(receipt)
  }
  const end = offset + out.receipts.length
  out.next = end < items.length ? end : null
  return out
}
// Pack wide dynamic profiles as complete rows with a legend. The original
// profile, including absent-vs-null distinctions, stays in the evidence store.
const profilePages = new WeakMap()
function wideProfile(e) {
  if (profilePages.has(e)) return profilePages.get(e)
  const { fields, ...meta } = e.data
  const columns = [...new Set(fields.flatMap((f) => Object.keys(f)))]
  const pages = []
  const checksum = digest(e.data)
  const make = () => ({
    id: e.id,
    asset: e.asset,
    kind: 'profile',
    observation: e.observation,
    checksum,
    format: '按 columns 顺序读取各字段。每行末尾缺少的列沿用 defaults，null 表示该项未提供或为空。',
    columns,
    defaults,
    rows: [],
  })
  const defaults = Object.fromEntries(
    columns
      .map((k) => [k, fields[0][k] ?? null])
      .filter(([k, v]) => (v === null || typeof v !== 'object') && fields.every((f) => (f[k] ?? null) === v)),
  )
  columns.sort((a, b) => Number(Object.hasOwn(defaults, a)) - Number(Object.hasOwn(defaults, b)))
  const variable = columns.filter((k) => !Object.hasOwn(defaults, k))
  const first = { ...make(), meta }
  if (bytes(first) > max - 1800) return
  let page = first,
    size = bytes(first)
  for (const field of fields) {
    const row = variable.map((k) => field[k] ?? null),
      length = bytes(row) + 1
    if (size + length > max - 512) {
      pages.push(page)
      page = make()
      size = bytes(page)
    }
    if (size + length > max - 512) return
    page.rows.push(row)
    size += length
  }
  pages.push(page)
  profilePages.set(e, pages)
  return pages
}
export function readPage(e, offset = 0) {
  if (!offset && !profilePages.has(e) && bytes(e) <= max) return e
  if (e.data.kind === 'profile' && e.data.fields?.length > 50) {
    const pages = wideProfile(e)
    if (pages) {
      check(offset < pages.length, 'invalid profile offset')
      return {
        ...pages[offset],
        offset,
        total: pages.length,
        partial: true,
        next: offset + 1 < pages.length ? offset + 1 : null,
      }
    }
  }
  const encoded = JSON.stringify(e.data)
  // String fragments are valid JSON after concatenation, including escaped characters.
  const chunks = []
  let start = 0
  while (start < encoded.length) {
    let stop = Math.min(start + 10000, encoded.length)
    while (bytes(encoded.slice(start, stop)) > max - 1024) stop = start + Math.floor((stop - start) / 2)
    if (/[\uD800-\uDBFF]/.test(encoded[stop - 1])) stop--
    chunks.push(encoded.slice(start, stop))
    start = stop
  }
  check(offset < chunks.length, 'invalid fragment offset')
  return {
    id: e.id,
    asset: e.asset,
    kind: e.data.kind,
    offset,
    total: chunks.length,
    checksum: digest(e.data),
    fragment: chunks[offset],
    partial: true,
    next: offset + 1 < chunks.length ? offset + 1 : null,
  }
}
export function limitList(rows, offset = 0, size = 12) {
  const page = []
  for (const item of rows.slice(offset, offset + size)) {
    if (bytes(page) + bytes(item) > max) {
      if (!page.length) page.push({ id: item.id, partial: true })
      break
    }
    page.push(item)
  }
  return page
}
export function draftPage(packet, evidence, failed, offset) {
  const refs = [...new Set(packet.claims.flatMap((c) => c.refs))]
  const items = refs.map((id) => evidence.get(id)).filter((e) => e?.plan)
  if (offset) return receiptPage(items, offset)
  const head = {
    claims: packet.claims,
    profiles: [],
    remainingRefs: refs.filter((id) => !evidence.get(id)?.plan),
    instruction: 'remainingRefs 和 partial 项用 read 补读，next 非空继续用 draft 与顶层 offset。',
    gaps: [],
    failures: [],
  }
  for (const key of ['profiles', 'gaps', 'failures']) {
    const options =
      key === 'profiles'
        ? refs.map((id) => evidence.get(id)).filter((e) => e?.data.kind === 'profile')
        : key === 'gaps'
          ? (packet.gaps ?? [])
          : [...failed.values()].filter((f) => f.deps.some((id) => refs.includes(id))).slice(0, 12)
    for (const item of options) {
      if (bytes(head) + bytes(item) > max - 4096) continue
      head[key].push(item)
      if (key === 'profiles') head.remainingRefs = head.remainingRefs.filter((id) => id !== item.id)
    }
  }
  return receiptPage(items, 0, head)
}

// Read the complete definitions of cited fields in a review. Keep a separate
// full-profile path for inventory, identity, absence and structural claims.
export function reviewEvidence(evidence, claims) {
  const scoped = new Map(evidence)
  for (const id of new Set(claims.flatMap((c) => c.refs))) {
    const profile = evidence.get(id)
    if (profile?.data?.kind !== 'profile' || profile.data.fields.length <= 50) continue
    const subset = claims.filter((c) => c.refs.includes(id))
    if (
      !subset.every(
        (c) =>
          c.fact &&
          c.predicate === 'describes' &&
          !c.definition &&
          !c.query &&
          !c.process &&
          !c.object &&
          !c.definitionQuote &&
          !c.anchors?.length &&
          evidence.get(c.fact.ref)?.plan,
      )
    )
      continue
    const paths = new Set(profile.data.primaryKey ?? [])
    for (const c of subset) {
      for (const m of c.concept?.mappings ?? []) if (m.ref === id) for (const k of m.paths) paths.add(k)
      for (const f of c.important ?? []) if (f.ref === id) paths.add(f.path)
      for (const k of [c.field, c.fact.field, ...(c.concept?.keys ?? [])]) if (k) paths.add(k)
      for (const ref of c.refs) {
        const p = evidence.get(ref)?.plan
        for (const end of [p?.left, p?.right])
          if (end?.ref === id) for (const k of endpointFields(end)) paths.add(k)
      }
    }
    const { fields, structure, ...data } = profile.data
    const selected = fields.filter(
      (f) => paths.has(f.path) || [...paths].some((k) => k.startsWith(f.path + '.')),
    )
    if (!selected.length || selected.length === fields.length) continue
    scoped.set(id, {
      ...profile,
      data: {
        ...data,
        fields: selected,
        structure: structure && {
          ...structure,
          structural: structure.structural?.filter((f) => paths.has(f.path)),
        },
        selection: {
          total: fields.length,
          selected: selected.length,
          instruction: '仅列本批关联路径，不能据此断言其他字段不存在。需要完整画像时 read 传 role=full。',
        },
      },
    })
  }
  return scoped
}
