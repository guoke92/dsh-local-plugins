import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

/**
 * 用**真 Cordis** 加载插件，而不是手写 stub。
 *
 * 回归背景：memory 曾在 `apply` 里直接写 `ctx.profileContext`，而它不在 inject 里。
 * 真 Cordis 的 Proxy 对未 inject 的属性访问是**抛错**，`?.` 挡不住；
 * 但手写 stub 里 `ctx.profileContext` 是普通对象属性，读不到就是 undefined，
 * 所以测试全绿、真环境加载即崩。只有真 Cordis 能抓到这类问题。
 *
 * 解析不到 Cordis 时明确报出，不静默跳过。
 */
const candidates = [
  process.env.DSH_PROFILE_DIR && `${process.env.DSH_PROFILE_DIR}/package.json`,
  fileURLToPath(new URL('../../../deepseek-harness/vendor/cordis/lib/index.js', import.meta.url)),
]
let Context
for (const candidate of candidates) {
  if (!candidate) continue
  try {
    if (candidate.endsWith('index.js')) {
      ;({ Context } = await import(candidate))
    } else {
      const require = createRequire(candidate)
      ;({ Context } = await import(require.resolve('@deepseek-ai/cordis')))
    }
    break
  } catch { /* 换下一个候选 */ }
}
if (!Context) console.warn('[cordis-smoke] cordis not resolvable; real-load assertions are SKIPPED')

const skip = Context ? false : 'cordis not resolvable'

/** 一个最小可用的宿主，够 apply 跑起来。 */
function host({ profileContext } = {}) {
  const root = new Context()
  const opened = []
  root.provide('tools', {
    register: () => () => {},
    restrict: () => () => {},
  })
  root.provide('systemPrompt', {
    getSectionOrder: () => 0,
    section: () => () => {},
  })
  root.provide('storageDomain', {
    open: async (spec) => {
      opened.push(spec.name)
      const tables = new Map()
      const table = (n) => {
        if (!tables.has(n)) {
          const rows = new Map()
          tables.set(n, {
            get: (k) => rows.get(String(k)),
            put: async (k, v) => { rows.set(String(k), v) },
            delete: async (k) => { rows.delete(String(k)) },
            entries: () => [...rows.entries()],
            keys: () => [...rows.keys()],
            deleteMany: async (ks) => { for (const k of ks) rows.delete(String(k)) },
          })
        }
        return tables.get(n)
      }
      return { table, close: async () => {} }
    },
  })
  if (profileContext) root.provide('profileContext', profileContext)
  return { root, opened }
}

test('memory loads under a real Cordis context without profileContext', { skip }, async () => {
  const { root } = host()
  const { name, inject, apply } = await import('../src/plugin.js')
  // 不 provide profileContext —— 正是旧代码会抛 "without inject" 的场景。
  const fiber = root.plugin({ name, inject, apply })
  await fiber
  assert.notEqual(fiber.state, 0, 'the plugin fiber must actually start')
})

test('memory still loads when profileContext is provided', { skip }, async () => {
  const { root } = host({ profileContext: { name: 'desktop' } })
  const { name, inject, apply } = await import('../src/plugin.js')
  const fiber = root.plugin({ name, inject, apply })
  await fiber
  assert.notEqual(fiber.state, 0, 'the plugin fiber must actually start')
})
