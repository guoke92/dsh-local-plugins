// Cleanup only for expired files from earlier installations.
import { readFile, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
const ttl = 3600000
const live = new Set()
export async function sweepCuts(root, now = Date.now(), revoke) {
  const names = await readdir(root).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  for (const name of names) {
    if (!/^[0-9a-f-]{36}$/.test(name)) continue
    const dir = join(root, name)
    if (live.has(dir)) continue
    const expired = await stat(dir).then(
      (s) => s.mtimeMs + ttl <= now,
      () => false,
    )
    const revoked =
      revoke &&
      (await readFile(join(dir, 'lease'), 'utf8').then(
        (x) => JSON.parse(revoke.master.open(x)).grant === revoke.grant,
        () => false,
      ))
    if ((expired || revoked) && !live.has(dir)) {
      live.add(dir)
      try {
        await rm(dir, { recursive: true, force: true })
      } finally {
        live.delete(dir)
      }
    }
  }
}

