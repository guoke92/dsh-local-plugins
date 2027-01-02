import { Worker } from 'node:worker_threads'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'

export const PROMPT_VERSION = 16
export const uid = () => randomUUID()
export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const now = () => new Date().toISOString()
export const record = (kind, owner, data, id = uid()) => ({ kind, owner, id, at: now(), ...data })

/** The worker is the only writer. Guards are evaluated under BEGIN IMMEDIATE. */
export async function openStore(directory, kb) {
  if (!/^[a-zA-Z0-9_-]+$/.test(kb)) throw Error('invalid knowledge base')
  const root = join(directory, kb)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const worker = new Worker(new URL('./sqlite.js', import.meta.url), {
    workerData: join(root, 'knowledge.sqlite'),
    execArgv: [],
  })
  let closed = false
  const pending = new Map()
  worker.on('message', ({ seq, value, error }) => {
    const request = pending.get(seq)
    pending.delete(seq)
    if (error) request.reject(Error(error))
    else request.resolve(value)
  })
  function stop(error) {
    closed = true
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }
  worker.on('error', stop)
  worker.on('exit', () => stop(Error('knowledge store closed')))
  function call(op, args) {
    if (closed) return Promise.reject(Error('store closed'))
    return new Promise((resolve, reject) => {
      const seq = uid()
      pending.set(seq, { resolve, reject })
      worker.postMessage({ seq, op, args })
    })
  }
  const db = {
    get: (kind, id) => call('get', [kind, id]),
    list: (kind, owner, limit) => call('list', [kind, owner, limit]),
    many: (kind, ids) => call('many', [kind, ids]),
    snapshot: (changes = false) => call('snapshot', [changes]),
    releaseStatus: (limit) => call('releaseStatus', [limit]),
    runStatus: (active, limit) => call('runStatus', [active, limit]),
    events: (run, cursor, owner) => call('events', [run, cursor, owner]),
    audit: (owner, run) => call('audit', [owner, run]),
    commit: (rows, guards = []) => call('commit', [rows, guards]),
    backup: () => call('backup', [uid()]),
    close: async () => {
      if (!closed) {
        await call('close', [])
        await worker.terminate()
      }
    },
  }
  try {
    if ((await call('ready', [])) !== 'ok') throw Error('knowledge store integrity check failed')
  } catch (e) {
    await worker.terminate()
    throw e
  }
  return db
}
