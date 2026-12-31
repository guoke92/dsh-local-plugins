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
export function readPage(e, offset = 0) {
  if (bytes(e) <= max && !offset) return e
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
