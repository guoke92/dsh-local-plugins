// Reserve both sides of a comparison together. Independent connections can
// bypass a blocked request, but later work cannot starve an older contender.
export function createCapacity({ models = 4, connections = 2, scans = 2 } = {}) {
  const queue = [],
    used = new Map()
  const limit = (key) => (['review', 'model'].includes(key) ? models : key === 'scan' ? scans : connections)
  if (![models, connections, scans].every((x) => Number.isSafeInteger(x) && x > 0))
    throw Error('invalid knowledge capacity')
  const lastTurn = new Map()
  let turn = 0
  function drain() {
    const blocked = new Set()
    const pending = [...queue]
    // Rotate queued model sessions by knowledge base. Keep compound scan
    // requests in arrival order so they retain both connection reservations.
    const priorityReview = !used.get('review') && pending.some((x) => x.keys.includes('review'))
    let oldest = Infinity,
      chosen = -1
    for (const [index, item] of pending.entries()) {
      if (!item.keys.includes(priorityReview ? 'review' : 'model')) continue
      const turn = lastTurn.get(item.library) ?? 0
      if (turn < oldest) {
        oldest = turn
        chosen = index
      }
    }
    if (chosen > 0) pending.unshift(...pending.splice(chosen, 1))
    for (const item of pending) {
      if (item.keys.some((key) => blocked.has(key) || (used.get(key) ?? 0) >= limit(key))) {
        item.keys.forEach((key) => blocked.add(key))
        continue
      }
      item.remove()
      for (const key of item.keys) used.set(key, (used.get(key) ?? 0) + 1)
      if (item.keys.includes('model')) lastTurn.set(item.library, ++turn)
      item.resolve()
    }
  }
  return async function schedule(job, keys, work, library) {
    const { signal } = job
    signal.throwIfAborted()
    const unique = [...new Set(keys)]
    const start = Date.now()
    await new Promise((resolve, reject) => {
      const remove = () => {
        job.onWait?.(null)
        signal.removeEventListener('abort', abort)
        queue.splice(queue.indexOf(item), 1)
      }
      const abort = () => {
        remove()
        reject(signal.reason)
        drain()
      }
      const item = { keys: unique, resolve, remove, library }
      queue.push(item)
      signal.addEventListener('abort', abort, { once: true })
      drain()
      if (queue.includes(item))
        job.onWait?.(
          unique.includes('model')
            ? '等待模型额度'
            : unique.includes('scan')
              ? '等待扫描资源'
              : '等待数据源连接',
        )
    })
    job.waitMs += Date.now() - start
    const acquired = Date.now()
    try {
      signal.throwIfAborted()
      return await work()
    } finally {
      const metric = unique.includes('model') ? 'modelMs' : 'sourceMs'
      job[metric] = (job[metric] ?? 0) + Date.now() - acquired
      for (const key of unique) {
        const n = used.get(key) - 1
        if (n) used.set(key, n)
        else used.delete(key)
      }
      drain()
    }
  }
}
