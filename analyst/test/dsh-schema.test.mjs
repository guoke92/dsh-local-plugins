import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
// 插件不直接依赖 DSH 包：它们在 profile 里解析。这里沿用同一条解析路径，
// 由 DSH_PROFILE_DIR 指定；没有环境变量时跳过这组 schema 断言。
// 解析顺序：显式环境变量 → 仓库里的 DSH checkout（开发机常见）→ 放弃并**明确报出**。
// 静默 skip 会让这组断言在最需要它的干净 CI 上不执行，等于没有保护。
const profileDir = process.env.DSH_PROFILE_DIR
const repoRoot = new URL('../../../deepseek-harness/', import.meta.url)
let assertSupportedJsonSchema
const candidates = [
  profileDir && `${profileDir}/package.json`,
  profileDir && `${profileDir}/node_modules`,
  fileURLToPath(new URL('../node_modules/@deepseek-ai/dsh-tools/package.json', import.meta.url)),
  `${fileURLToPath(repoRoot)}packages/core/tools/package.json`,
]
for (const candidate of candidates) {
  if (!candidate) continue
  try {
    const require = createRequire(candidate.endsWith('package.json') ? candidate : `${candidate}/package.json`)
    ;({ assertSupportedJsonSchema } = await import(require.resolve('@deepseek-ai/dsh-tools')))
    break
  } catch { /* 换下一个候选 */ }
}
if (!assertSupportedJsonSchema) {
  // 不静默：告诉使用者这组断言没有跑，以及怎么让它跑起来。
  console.warn('[dsh-schema] @deepseek-ai/dsh-tools not resolvable; real-schema assertions are SKIPPED')
}
import { TOOL_SPECS, listToolsForModel, toDshSchema, validateToolArgs } from '../src/tools.js'

test('every model-exposed tool parameter schema is accepted by DSH', { skip: !assertSupportedJsonSchema && 'set DSH_PROFILE_DIR to a DSH profile to check real schemas' }, () => {
  for (const t of listToolsForModel()) {
    assert.doesNotThrow(() => assertSupportedJsonSchema(t.parameters), `tool ${t.name} rejected`)
  }
})

test('deposit_confirmed (not exposed) is also a valid DSH schema', { skip: !assertSupportedJsonSchema && 'set DSH_PROFILE_DIR to a DSH profile to check real schemas' }, () => {
  assert.doesNotThrow(() => assertSupportedJsonSchema(toDshSchema(TOOL_SPECS.deposit_confirmed.parameters)))
})

test('toDshSchema drops unsupported keywords and moves their meaning into description', () => {
  const out = toDshSchema({ type: 'integer', minimum: 1, maximum: 50, description: '每页条数' })
  assert.equal(out.type, 'integer')
  assert.equal(out.minimum, undefined)
  assert.equal(out.maximum, undefined)
  assert.match(out.description, /每页条数/)
  assert.match(out.description, /不小于 1/)
  assert.match(out.description, /不大于 50/)
})

test('toDshSchema keeps enum, required and additionalProperties', () => {
  const out = toDshSchema({
    type: 'object',
    properties: { mode: { type: 'string', enum: ['a', 'b'] } },
    required: ['mode'],
    additionalProperties: false,
  })
  assert.deepEqual(out.properties.mode.enum, ['a', 'b'])
  assert.deepEqual(out.required, ['mode'])
  assert.equal(out.additionalProperties, false)
})

test('local validation still enforces the full schema after the DSH projection', () => {
  // 投影后的 schema 放宽了关键字，但本地校验仍拒绝越界参数
  assert.equal(validateToolArgs('wiki_search', { query: 'x', limit: 0 }).ok, false)
  assert.equal(validateToolArgs('execute_readonly', { dsId: 0, sql: 'select 1' }).ok, false)
  assert.equal(validateToolArgs('wiki_get_page', { id: '../x' }).ok, false)
})
