/**
 * UUID v7（RFC 9562）。
 * 前 48 位是毫秒时间，同一毫秒内用 12 位计数保持单调，其余随机位保证全局唯一。
 */
import { randomBytes } from 'node:crypto'

let lastMs = 0
let counter = 0

export function uuidv7() {
  let ms = Date.now()
  if (ms > lastMs) {
    lastMs = ms
    counter = randomBytes(2).readUInt16BE(0) & 0x0fff
  } else {
    ms = lastMs
    counter += 1
    if (counter > 0x0fff) {
      lastMs += 1
      ms = lastMs
      counter = randomBytes(2).readUInt16BE(0) & 0x0fff
    }
  }
  const bytes = randomBytes(16)
  const high = Math.floor(ms / 2 ** 32)
  const low = ms - high * 2 ** 32
  bytes[0] = (high >>> 8) & 0xff
  bytes[1] = high & 0xff
  bytes[2] = (low >>> 24) & 0xff
  bytes[3] = (low >>> 16) & 0xff
  bytes[4] = (low >>> 8) & 0xff
  bytes[5] = low & 0xff
  bytes[6] = 0x70 | ((counter >>> 8) & 0x0f)
  bytes[7] = counter & 0xff
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Buffer.from(bytes).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
