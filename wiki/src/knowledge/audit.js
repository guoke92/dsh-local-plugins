import { record } from './database.js'
import { redact } from './evidence.js'
export const log = (owner, action, data = {}) => record('audit', owner, { action, ...data })
export const failure = (e) => redact(e?.message ?? 'operation failed').slice(0, 320)
export const refsValid = (item, grants) => item?.grants.every((id) => grants.has(id))
