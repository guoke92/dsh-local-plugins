import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  MARK_SLOTS, isMarkSeen, toneOfState, outcomeOf, markFor, navMarkOf, deriveMarks, recordsFor,
} from '../src/panel-marks.js'

const record = (slot, count, tone, extra = {}) => ({
  key: `kb:${slot}`, knowledgeBaseId: 'kb', slot, count, tone,
  createdAt: 't1', seenAt: null, ...extra,
})
const base = { id: 'kb' }

// ── 三类角标的基本语义 ──────────────────────────────

test('a mark is unseen until seenAt catches up with createdAt', () => {
  assert.equal(isMarkSeen(record('sources', 0, 'ok')), false)
  assert.equal(isMarkSeen(record('sources', 0, 'ok', { seenAt: 't1' })), true)
  // 下一轮任务换了 createdAt，旧的 seenAt 不再相等 —— 提示重新出现。
  assert.equal(isMarkSeen(record('sources', 0, 'ok', { seenAt: 't0' })), false)
  assert.equal(isMarkSeen(undefined), true)
})

test('states map to tones: failure red, partial amber, success green', () => {
  assert.equal(toneOfState('failed'), 'error')
  assert.equal(toneOfState('cancelled'), 'error')
  assert.equal(toneOfState('partial'), 'warn')
  assert.equal(toneOfState('done'), 'ok')
})

// ── 处理中：优先于一切 ──────────────────────────────

test('collecting lights the sources tab; compiling lights the materials tab', () => {
  const collecting = deriveMarks({ task: { kind: 'collect', status: 'running', knowledgeBaseId: 'kb' }, marks: [], base })
  assert.deepEqual(collecting, {
    nav: { kind: 'spinner' },
    sources: { kind: 'spinner' },
    materials: null,
    wiki: null,
  })
  const compiling = deriveMarks({ task: { kind: 'compile', status: 'running', knowledgeBaseId: 'kb' }, marks: [], base })
  const unnamed = deriveMarks({ task: { kind: 'collect', status: 'running' }, marks: [], base })
  assert.equal(unnamed.nav.kind, 'spinner')
  assert.equal(unnamed.sources, null)
  assert.deepEqual(compiling, {
    nav: { kind: 'spinner' },
    sources: null,
    materials: { kind: 'spinner' },
    wiki: null,
  })
})

test('a running task only replaces the slot it owns', () => {
  const marks = [record('sources', 0, 'ok'), record('materials', 3, 'ok'), record('wiki', 2, 'ok')]
  const derived = deriveMarks({ task: { kind: 'collect', status: 'running', knowledgeBaseId: 'kb' }, marks, base })
  assert.equal(derived.sources.kind, 'spinner')
  assert.equal(derived.nav.kind, 'spinner')
  // 采集不负责原料和 wiki，上一轮没看的结果留着。
  assert.equal(derived.materials.count, 3)
  assert.equal(derived.wiki.count, 2)
})

test('another knowledge base running does not change this base', () => {
  const marks = [record('sources', 0, 'ok'), record('materials', 3, 'ok')]
  const derived = deriveMarks({
    tasks: [{ id: 'other-task', kind: 'collect', status: 'running', knowledgeBaseId: 'other' }],
    marks,
    base,
  })
  assert.equal(derived.nav.kind, 'spinner')
  assert.equal(derived.sources.kind, 'tone')
  assert.equal(derived.materials.count, 3)
  assert.equal(derived.wiki, null)
})

// ── 完成后：数字与状态点 ────────────────────────────

test('a finished collect yields a sources tone and a materials count', () => {
  const rows = recordsFor(
    { id: 't1', kind: 'collect', status: 'done', phase: 'done', result: { captured: 3, reused: 1 } },
    { knowledgeBaseId: 'kb' },
  )
  assert.deepEqual(rows.map((r) => `${r.slot}:${r.count}:${r.tone}`), ['sources:0:ok', 'materials:4:ok'])
  // 状态点类角标 count 为 0，数字类大于 0。
  assert.equal(rows.find((r) => r.slot === 'sources').count, 0)
  assert.equal(rows.find((r) => r.slot === 'materials').count, 4)
})

test('a finished compile yields a materials tone and a wiki page count', () => {
  const rows = recordsFor(
    { id: 't2', kind: 'compile', status: 'done', phase: 'done', result: {} },
    { knowledgeBaseId: 'kb', pageCount: 5 },
  )
  assert.deepEqual(rows.map((r) => `${r.slot}:${r.count}`), ['materials:0', 'wiki:5'])
})

test('failures and partials colour the whole result', () => {
  const failed = recordsFor(
    { id: 't', kind: 'compile', status: 'done', phase: 'done', result: { failed: 2 } },
    { knowledgeBaseId: 'kb', pageCount: 1 },
  )
  assert.ok(failed.every((r) => r.tone === 'error'))
  const partial = recordsFor(
    { id: 't', kind: 'collect', status: 'done', phase: 'done_partial', result: { captured: 1 } },
    { knowledgeBaseId: 'kb' },
  )
  assert.ok(partial.every((r) => r.tone === 'warn'))
})

test('a cancelled task leaves a status dot and no count', () => {
  const collect = recordsFor({ id: 't', kind: 'collect', status: 'cancelled' }, { knowledgeBaseId: 'kb' })
  assert.deepEqual(collect.map((row) => `${row.slot}:${row.count}:${row.tone}`), ['sources:0:error'])
  const compile = recordsFor({ id: 't', kind: 'compile', status: 'cancelled' }, { knowledgeBaseId: 'kb' })
  assert.deepEqual(compile.map((row) => `${row.slot}:${row.count}:${row.tone}`), ['materials:0:error'])
})

// ── 读取与汇总 ────────────────────────────────────

test('markFor prefers the count form and hides seen records', () => {
  const marks = [record('materials', 4, 'ok')]
  assert.deepEqual(markFor(marks, 'kb', 'materials'), { kind: 'count', count: 4, tone: 'ok' })
  assert.deepEqual(markFor(marks, 'kb', 'sources'), null)
  assert.equal(markFor([record('materials', 4, 'ok', { seenAt: 't1' })], 'kb', 'materials'), null)
})

test('the sidebar counts every unseen slot and turns red on any error', () => {
  assert.equal(navMarkOf([]), null)
  const ok = navMarkOf([record('sources', 0, 'ok')])
  assert.deepEqual(ok, { kind: 'count', count: 1, tone: 'ok' })
  const mixed = navMarkOf([record('sources', 0, 'ok'), record('wiki', 2, 'error')])
  assert.deepEqual(mixed, { kind: 'count', count: 2, tone: 'error' })
})

test('tabs only reflect the currently open knowledge base', () => {
  const marks = [
    record('materials', 4, 'ok'),
    { ...record('wiki', 9, 'ok'), knowledgeBaseId: 'other' },
  ]
  const derived = deriveMarks({ task: null, marks, base })
  assert.equal(derived.materials.count, 4)
  assert.equal(derived.wiki, null, 'another base must not light up this tab')
  // 侧栏跨知识库汇总。
  assert.equal(derived.nav.count, 2)
})

test('every slot constant is covered by a finished compile or collect', () => {
  const collect = recordsFor({ kind: 'collect', status: 'done', result: {} }, { knowledgeBaseId: 'kb' })
  const compile = recordsFor({ kind: 'compile', status: 'done', result: {} }, { knowledgeBaseId: 'kb', pageCount: 1 })
  const seenSlots = new Set([...collect, ...compile].map((r) => r.slot))
  assert.deepEqual([...seenSlots].sort(), [...MARK_SLOTS].sort())
})

test('the bundle copy of deriveMarks matches this module exactly', () => {
  // 回归：bundle 内不能 import 包内 ESM，所以有一份内联副本；
  // 两份漂移会导致面板角标与单测结论不一致。
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('    function isMarkSeen(')
  const end = source.indexOf('\n    }\n', source.indexOf('function deriveMarks('))
  assert.ok(start > 0 && end > start, 'the inlined marks helpers were not found')
  const bundle = new Function(
    `${source.slice(start, end + 6)}; return { isMarkSeen, markFor, navMarkOf, deriveMarks }`,
  )()

  const marks = [record('sources', 0, 'ok'), record('materials', 3, 'warn')]
  const cases = [
    { task: null, marks, base },
    { task: { kind: 'collect', status: 'running', knowledgeBaseId: 'kb' }, marks, base },
    { task: { kind: 'compile', status: 'running', knowledgeBaseId: 'kb' }, marks, base },
    { task: { kind: 'collect', status: 'running' }, marks, base },
    { task: null, marks: [], base: null },
  ]
  for (const input of cases) {
    assert.deepEqual(
      bundle.deriveMarks(input),
      deriveMarks(input),
      'deriveMarks drifted between module and bundle',
    )
  }
})

test('the sidebar renders by kind and shows a spinner while a task runs', () => {
  /**
   * 回归：侧栏曾用 mark.spinning 判断转圈，而 deriveMarks 返回的是 { kind: 'spinner' }，
   * 这行永远不命中 —— 采集/编译过程中侧栏完全没有"处理中"图标。
   * 同时侧栏快照必须带上 task，否则它根本不知道有任务在跑。
   */
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('function KnowledgeNavAccessory()')
  const body = source.slice(start, source.indexOf('\n    function BaseSeat', start))
  // 只检查代码行，注释里提到旧写法是正常的。
  const code = body.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
  assert.doesNotMatch(code, /\.spinning/, 'must branch on kind, not a spinning flag')
  assert.match(body, /mark\.kind === 'spinner'/)
  assert.match(body, /mark\.kind === 'count'/)
  // 快照要携带 task，否则转圈无从判断。
  assert.match(body, /snapshot\.task/)

  const collecting = deriveMarks({ task: { kind: 'collect', status: 'running' }, marks: [], base: null })
  assert.deepEqual(collecting.nav, { kind: 'spinner' })
})

// ── 清除路径的唯一性（迁移自旧的 pending-marks 测试）─────────────
const clientSource = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

test('the only thing that clears a mark is opening a tab', () => {
  /**
   * 产品规则：进入知识库**不**清除任何角标，必须逐个点开 tab。
   * 回归：曾有两条会顺手清掉提示的路径（进入知识库时自动标记、
   * 打开数据源卡片时标记），导致"刚进来角标就没了"。
   */
  const callers = clientSource.match(/op:\s*'markSeen'/g) ?? []
  assert.equal(callers.length, 1, 'exactly one clearing path must remain (the tab click)')

  const tabClick = clientSource.slice(clientSource.indexOf('const selectTab = (id) => {'))
  const body = tabClick.slice(0, tabClick.indexOf('\n      }'))
  assert.match(body, /markSeen/, 'clearing must happen on tab selection')
  assert.match(body, /kind !== 'spinner'/, 'a running task must not be cleared by a click')

  // 进入知识库的入口不得清除提示。
  const openStart = clientSource.indexOf('onOpen: () => {', clientSource.indexOf('cards.baseCard'))
  const openBody = clientSource.slice(openStart, openStart + 400)
  assert.doesNotMatch(openBody, /markSeen|seenBaseCollects|seenCollect/,
    'opening a knowledge base must leave its marks alone')
})

test('load() never persists marks (that caused a render loop before)', () => {
  const loadStart = clientSource.indexOf('const load = async (id = baseId) => {')
  const loadBody = clientSource.slice(loadStart, clientSource.indexOf('\n      }', loadStart))
  assert.doesNotMatch(loadBody, /markSeen|seenBaseCollects/, 'load must stay read-only for marks')
})

// ── 入口集成：结算结果的真实形状 ─────────────────────────────

test('recordsFor accepts a settled result, whose fields live at the top level', () => {
  /**
   * 回归：入口传的是 `settleLeadOutcome` / `buildDegradedResult` 的产物，
   * 它的 captured/reused/degraded/status 都在**顶层**，没有 `result` 嵌套。
   * 曾按 `task.result.captured` 读，于是 succeeded 的一轮采集算出 0 ——
   * materials 数字角标永远不出现，降级也显示成绿色。
   * 纯函数测试用的是"正确形状"，所以没抓到；这条按入口的真实形状断言。
   */
  const ok = recordsFor(
    { kind: 'collect', status: 'done', captured: 7, reused: 2, degraded: false },
    { knowledgeBaseId: 'kb' },
  )
  const bySlot = Object.fromEntries(ok.map((r) => [r.slot, r]))
  assert.equal(bySlot.materials.count, 9, 'captured + reused must reach the materials badge')
  assert.equal(bySlot.materials.tone, 'ok')
  assert.equal(bySlot.sources.tone, 'ok')

  // 降级：黄色，而不是被 status:'done' 掩盖成绿色。
  const degraded = recordsFor(
    { kind: 'collect', status: 'done_partial', captured: 3, degraded: true },
    { knowledgeBaseId: 'kb' },
  )
  assert.ok(degraded.every((r) => r.tone === 'warn'), 'a degraded run must not look successful')
  assert.equal(degraded.find((r) => r.slot === 'materials').count, 3)

  // 失败条目：红色。
  const failed = recordsFor(
    { kind: 'compile', status: 'done', failed: 2 },
    { knowledgeBaseId: 'kb', pageCount: 1 },
  )
  assert.ok(failed.every((r) => r.tone === 'error'))

  // 取消：对应 tab 留一枚状态点，不留数字。
  const cancelled = recordsFor({ kind: 'collect', status: 'cancelled' }, { knowledgeBaseId: 'kb' })
  assert.deepEqual(cancelled.map((row) => `${row.slot}:${row.count}:${row.tone}`), ['sources:0:error'])
})

test('both result shapes agree, so callers need not remember which to pass', () => {
  // 任务快照把结果放 result 里；结算结果摊在顶层。两种都要能算出同样的角标。
  const nested = recordsFor(
    { kind: 'collect', status: 'done', result: { captured: 5, reused: 1 } },
    { knowledgeBaseId: 'kb' },
  )
  const flat = recordsFor(
    { kind: 'collect', status: 'done', captured: 5, reused: 1 },
    { knowledgeBaseId: 'kb' },
  )
  assert.deepEqual(
    nested.map((r) => `${r.slot}:${r.count}:${r.tone}`),
    flat.map((r) => `${r.slot}:${r.count}:${r.tone}`),
  )
})
