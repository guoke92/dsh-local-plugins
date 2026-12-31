// Only releases with current evidence can enter a new compile. Selection
// narrows the input, never the underlying binding's read permissions.
export function preflight({ bindings, locals }) {
  const participants = bindings.flatMap(({ id, name, type }) => {
    const version = locals.find((r) => r.owner === id && r.evidence.length)?.id
    return version ? [{ id, name, type, version }] : []
  })
  const ready = participants.length > 0
  return {
    participants,
    ready,
    code: ready ? 'ready' : 'sources',
    reason: ready ? '' : '全局编译需要至少一个可用的单源版本，请核对发布、时效和连接状态。',
  }
}
