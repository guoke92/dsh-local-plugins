import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * client.js 是浏览器 bundle（window.__ModuleLoader__ 包装），不能直接 import。
 * 这里把纯函数区段取出来求值，只测不依赖 React/DOM 的任务状态逻辑。
 */
const src = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
const start = src.indexOf('    function wikiJobOf(')
const end = src.indexOf('    function sessionIdOf(')
const { wikiJobOf, forPanel, mergeJob } = new Function(
  `${src.slice(start, end)}; return { wikiJobOf, forPanel, mergeJob }`,
)()

const jobs = (rows) => ({ state: { getSnapshot: () => ({ rows }) } })
const collect = { id: 'wiki-collect-1', kind: 'wiki-collect', status: 'running', progress: 'l0 · collect', startedAt: 10 }
const compile = { id: 'wiki-compile-2', kind: 'wiki-compile', status: 'completed', progress: '', startedAt: 20 }
const bashJob = { id: 'bash-9', kind: 'bash', status: 'running', progress: '', startedAt: 30 }

test('the job matcher recognizes wiki jobs by their registry kind', () => {
  // 回归：曾经按 kind.startsWith('wiki') 匹配，而 job kind 实际是 collect/compile，永远不命中。
  assert.equal(wikiJobOf(jobs({ s: [bashJob, collect] }), 's')?.id, 'wiki-collect-1')
  assert.equal(wikiJobOf(jobs({ s: [bashJob, compile] }), 's')?.id, 'wiki-compile-2')
  assert.equal(wikiJobOf(jobs({ s: [bashJob] }), 's'), undefined)
})

test('a live job wins over a newer settled one so the panel shows the running task', () => {
  assert.equal(wikiJobOf(jobs({ s: [compile, collect] }), 's')?.id, 'wiki-collect-1')
})

test('the matcher never picks up another session\'s job', () => {
  /**
   * 回归：rows 是「会话 id → 该会话的 job 行」的字典。
   * 曾经遍历 Object.values(rows) 把所有会话的行混在一起，
   * 于是在对话里看到知识库采集、甚至看到别的对话的任务。
   * 只读当前会话那一格。
   */
  const other = { id: 'wiki-collect-9', kind: 'wiki-collect', status: 'running', progress: '', startedAt: 99 }
  const snapshot = jobs({ mine: [], other: [other] })
  assert.equal(wikiJobOf(snapshot, 'mine'), undefined, 'another session\'s job must stay invisible')
  assert.equal(wikiJobOf(snapshot, 'other')?.id, 'wiki-collect-9')
  // 没有会话 id 时不做跨格聚合。
  assert.equal(wikiJobOf(snapshot), undefined)
})

test('job rows map to the panel task shape', () => {
  assert.equal(forPanel(compile).kind, 'compile')
  assert.equal(forPanel(collect).kind, 'collect')
  assert.equal(forPanel(compile).status, 'done')
  assert.equal(forPanel({ ...collect, status: 'killed' }).status, 'cancelled')
  assert.equal(forPanel({ ...collect, status: 'failed' }).status, 'failed')
})

test('re-entering the page rebuilds the full task from host snapshot plus job row', () => {
  // 回归：切走再回来时 job 是组件内 state 已丢失，靠宿主快照补回 done/total/phase/kind。
  const snapshot = { id: 'j', kind: 'compile', status: 'running', phase: 'project', done: 2, total: 5, current: 1, message: 'proj', error: null, result: null }
  const merged = mergeJob(null, collect, snapshot)
  assert.equal(merged.done, 2)
  assert.equal(merged.total, 5)
  assert.equal(merged.phase, 'project')
  assert.equal(merged.message, 'l0 · collect')
})

test('a terminal job status overrides a stale running host snapshot', () => {
  const snapshot = { id: 'j', kind: 'compile', status: 'running', phase: 'project', done: 2, total: 5, current: 1, message: 'proj', error: null, result: null }
  assert.equal(mergeJob(null, { ...collect, status: 'failed' }, snapshot).status, 'failed')
  assert.equal(mergeJob(null, { ...collect, status: 'killed' }, snapshot).status, 'cancelled')
})

test('a live task drives the spinner from job state, not from a click', () => {
  // 回归：tabMarks 曾是组件 state，切走再回来就丢了；
  // 现在处理中角标由 deriveMarks 从 job 推导，进入页面就能重建。
  const text = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = text.indexOf('function deriveMarks(')
  assert.ok(start > 0, 'deriveMarks not found in the bundle')
  const end = text.indexOf('\n    }\n', start)
  // 一次取出整段辅助函数 + deriveMarks，避免各自提取时漏掉定义顺序。
  const region = text.slice(text.indexOf('    function isMarkSeen('), end + 6)
  const deriveMarks = new Function(`${region}; return deriveMarks`)()

  const base = { id: 'kb' }
  const collecting = deriveMarks({ task: { kind: 'collect', status: 'running', knowledgeBaseId: 'kb' }, marks: [], base })
  assert.equal(collecting.nav.kind, 'spinner')
  assert.equal(collecting.sources.kind, 'spinner')
  assert.equal(collecting.materials, null, 'collect must not light up the materials tab')

  const compiling = deriveMarks({ task: { kind: 'compile', status: 'running', knowledgeBaseId: 'kb' }, marks: [], base })
  assert.equal(compiling.materials.kind, 'spinner')
  assert.equal(compiling.sources, null)
  const unnamed = deriveMarks({ task: { kind: 'collect', status: 'running' }, marks: [], base })
  assert.equal(unnamed.nav.kind, 'spinner')
  assert.equal(unnamed.sources, null)

  // 任务结束后不再有转圈，改由持久化记录决定。
  const idle = deriveMarks({ task: null, marks: [], base: null })
  assert.equal(idle.nav, null)
})

test('the knowledge base card keeps its footnote while a task is running', () => {
  const src3 = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const card = src3.slice(src3.indexOf('baseCard(base, opts) {'), src3.indexOf('function leadEntriesOf('))
  assert.match(card, /className: 'lwiki-kb-foot'/)
  assert.doesNotMatch(card, /lwiki-kb-task/)
  assert.doesNotMatch(card, /lwiki-bar/)
  assert.match(src3, /item\.knowledgeBaseId === base\.id/)
})

test('the data source card no longer repeats the type name on its second line', () => {
  // 回归：类型名 + 两个状态点会挤满一行，MongoDB 这种长名字被迫换行，卡片高度跳动。
  const src4 = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const card = src4.slice(src4.indexOf('sourceCard(row, opts) {'), src4.indexOf('baseCard(base, opts) {'))
  assert.doesNotMatch(card, /lwiki-ds-type/)
  // 左上角徽标仍然表示类型。
  assert.match(card, /className: 'lwiki-badge' \}, typeLetter\(row\.type\)/)
})

test('every helper a render path calls is declared before its first use', () => {
  // 回归：baseTaskOf 曾被定义在 `if (!baseId)` 的 return 之后，
  // 卡片渲染时触发 TDZ（Cannot access before initialization），整个 slot 崩掉。
  // 这里静态检查 Panel 组件内"顶层 const 箭头函数"的定义位置是否晚于直接调用点。
  const text = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const lines = text.split('\n')
  const panelStart = lines.findIndex((line) => /function Panel\s*\(/.test(line))
  assert.ok(panelStart > 0, 'Panel component not found')

  // 只跟踪 Panel 顶层（缩进 6 空格）的 const 函数定义。
  const defs = new Map()
  const body = lines.slice(panelStart)
  body.forEach((line, index) => {
    const m = /^ {6}const ([A-Za-z_$][\w$]*) = /.exec(line)
    if (m) defs.set(m[1], panelStart + index + 1)
  })

  const offenders = []
  for (const [name, defLine] of defs) {
    // 只匹配代码里以该名字开头的直接调用（排除定义行本身）。
    const callRe = new RegExp(`(?<![\\w$.'"\`])${name}\\s*\\(`)
    for (let i = panelStart; i < defLine - 1; i++) {
      const line = lines[i]
      // 跳过注释与字符串里的偶然出现。
      if (/^\s*(\*|\/\/|\/\*)/.test(line)) continue
      if (!callRe.test(line)) continue
      // 嵌套函数体内的调用是延迟求值（事件回调、useEffect 回调），执行时定义已完成，不算 TDZ。
      // 只有直接写在 JSX 求值路径上的调用才会在下一次渲染立刻触发。
      if (isInsideNestedFunction(lines, panelStart, i)) continue
      offenders.push(`${name} 定义@${defLine} 但先用于@${i + 1}`)
      break
    }
  }
  assert.deepEqual(offenders, [], `helpers used before declaration: ${offenders.join('; ')}`)
})

/**
 * 判断某一分行是否处于某个嵌套函数体内（缩进比 Panel 顶层更深、
 * 且向上能找到 `=> {` 或 `function (...) {` 开头的作用域）。
 * @param {string[]} lines 全部源码行
 * @param {number} panelStart Panel 组件起始行下标
 * @param {number} target 目标行下标
 * @returns {boolean}
 */
function isInsideNestedFunction(lines, panelStart, target) {
  const indent = lines[target].match(/^ */)[0].length
  if (indent <= 6) return false
  // 向上找最近的、缩进比目标更浅的 `=> {` / `) {` 花括号开启行。
  let depth = 0
  for (let i = target - 1; i >= panelStart; i--) {
    const line = lines[i]
    depth += (line.match(/\}/g) || []).length
    depth -= (line.match(/\{/g) || []).length
    if (depth < 0 && /=>\s*\{$|\)\s*\{$|function\s*\([^)]*\)\s*\{$/.test(line)) return true
    if (depth < 0) return false
  }
  return false
}

test('the emitted stylesheet text is real CSS, not a doubly escaped string', () => {
  // 回归：把 CSS 内联进 meta() 时多转义了一层，样式里出现字面 "\n"，
  // 整个面板失去全部样式（页面看起来"崩了"）。
  const pkgRoot = fileURLToPath(new URL('..', import.meta.url))
  for (const pkg of ['wiki', 'memory', 'datasource']) {
    const loaded = []
    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    globalThis.window = { __ModuleLoader__: { load: (record) => loaded.push(record) } }
    globalThis.document = { getElementById: () => null, createElement: () => ({}), head: { appendChild() {} } }
    try {
      const source = readFileSync(`${pkgRoot}../${pkg}/client.js`, 'utf8')
      new Function(source)()
    } finally {
      globalThis.window = prevWindow
      globalThis.document = prevDocument
    }
    assert.equal(loaded.length, 1, `${pkg}: bundle did not register`)
    const record = loaded[0]
    assert.ok(record.meta, `${pkg}: bundle has no meta()`)
    const sheets = record.meta().stylesheets
    const key = Object.keys(sheets)[0]
    const css = sheets[key].text({ asset: (reference) => reference })

    assert.equal((css.match(/\\n/g) ?? []).length, 0, `${pkg}: CSS contains a literal backslash-n`)
    // 单行 CSS 是合法的；关键是"有字面反斜杠 n 却没有真换行"这种双重转义。
    if (!css.includes('\n')) {
      assert.ok(css.includes('{') && css.includes('}'), `${pkg}: single-line CSS is not a rule block`)
    }
    const open = (css.match(/\{/g) ?? []).length
    const close = (css.match(/\}/g) ?? []).length
    assert.equal(open, close, `${pkg}: unbalanced braces (${open} vs ${close})`)
    assert.match(css, /--dsw-alias-/, `${pkg}: CSS lost its theme tokens`)
  }
})

const shellStart = src.indexOf('    function sessionShellKey(')
const shellEnd = src.indexOf('    function wikiConversationPhase(')
const { sessionShellKey, phaseFromShell } = new Function(
  `${src.slice(shellStart, shellEnd)} return { sessionShellKey, phaseFromShell }`,
)()

test('conversation phase reads a stable shell key, not the snapshot object', () => {
  const running = sessionShellKey({
    blank: false, awaitingFirstTurn: false, running: true, promptAttempted: true, openState: 'open',
  })
  assert.equal(running, '0011open')
  assert.equal(sessionShellKey(undefined), '')
  assert.deepEqual(phaseFromShell(running, '0', false), { phase: 'active', hero: false })
  assert.deepEqual(phaseFromShell('1000open', '0', true), { phase: 'hero', hero: true })
  assert.deepEqual(phaseFromShell('1000loading', '0', false), { phase: 'settling', hero: false })
  // 快照还没到时沿用原先的判断：blank 与 awaiting 都未设置，阶段是 active。
  assert.deepEqual(phaseFromShell('', '0', undefined), { phase: 'active', hero: false })
  assert.doesNotMatch(src, /useSession\(\s*\(?\s*value\s*\)?\s*=>\s*value/)
  assert.doesNotMatch(src, /useConversation\(\s*\(?\s*value\s*\)?\s*=>\s*value/)
  assert.match(src, /function LeadConversation\(props\)/)
  assert.doesNotMatch(src, /const LeadConversation/)
  const mapAt = src.indexOf('const summaryBlankSelectors = new Map()')
  const slotAt = src.indexOf("ctx.slots.inject('wiki.subagent.conversation'")
  assert.ok(mapAt > 0 && mapAt < slotAt)
})
