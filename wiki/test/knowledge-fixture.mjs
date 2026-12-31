import { randomUUID } from 'node:crypto'
export async function openKnowledgeObservation(id) {
  const meta = structuredClone(await this.knowledgeRead(id, { op: 'metadata' }))
  const rows = structuredClone(await this.knowledgeRead(id, { op: 'rows', limit: Number.MAX_SAFE_INTEGER }))
  const cut = {
    receipt: { id: randomUUID(), at: new Date().toISOString() },
    metadata: () => meta,
    async *scan() {
      yield* rows
    },
    async close() {},
  }
  return cut
}
export function planStage({ stage, packet }) {
  if (stage === 'inventory')
    return { capture: packet.assets.map((asset) => ({ asset, sample: 200, window: 'prefix' })) }
  if (stage === 'control') {
    const refs = packet.unseen.slice(0, 12).map((x) => x.id)
    return {
      summary: '检查授权资产',
      unknown: [],
      tasks: refs.length
        ? [{ refs, goal: '确定粒度和适用范围', falsifier: '检查重复和例外', plans: [] }]
        : [],
    }
  }
  if (stage === 'audit') return { checked: packet.items.map((x) => x.id), issues: [] }
  if (stage === 'outline') return { chapters: [] }
}
