import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * client.js 是浏览器 bundle，不能直接 import。
 * 这里把 factory 顶层的三个模块工厂取出来求值，单独测它们的行为
 * —— 这正是拆分的收益：能力可以脱离整个面板被验证。
 */
const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

function extract(name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start > 0, `${name} not found`)
  // 找到函数体结束（顶格 `    }`）
  const end = source.indexOf('\n    }\n', start)
  assert.ok(end > start, `${name} body not closed`)
  return source.slice(start, end + '\n    }'.length)
}

/** 最小 React 替身：把元素压成可断言的纯数据。 */
const h = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children: children.flat().filter((c) => c != null),
})
const render = (node) => {
  if (node == null || typeof node !== 'object') return node
  if (!node.type) return node
  return {
    type: node.type,
    className: node.props.className,
    // style 是进度条唯一的数据载体，必须保留下来才能断言宽度。
    style: node.props.style,
    // 无障碍标签（例如取消按钮的「停止」）只在 props 里。
    ariaLabel: node.props['aria-label'],
    text: node.children.filter((c) => typeof c === 'string').join(''),
    children: node.children.map(render),
  }
}

const dict = {
  collectPhaseCatalog: '列库表', collectPhaseCount: '统计行数', collectPhaseProfile: '剖析',
  taskCollect: '正在采集', taskCompile: '正在编译',
  collectTable: '剖析 {table}', collectProgressDetail: '{current}/{total} {phase} {detail}',
  connectFailed: '连接失败', connectOk: '已连通', connectUnknown: '未检测',
  stop: '停止', close: '关闭', defaultMark: '默认', noDesc: '暂无描述',
  sources: '数据源', materials: '原料', wiki: 'Wiki', more: '更多',
}
const t = (key) => dict[key] ?? key

const CloseIcon = () => ({ type: 'svg', props: {}, children: [] })
const FolderIcon = () => ({ type: 'svg', props: {}, children: [] })
const StarIcon = () => ({ type: 'svg', props: {}, children: [] })

const createCollectView = new Function(
  'h', 'CloseIcon', 'FolderIcon', 'StarIcon',
  `${extract('createCollectView')}; return createCollectView`,
)(h, CloseIcon, FolderIcon, StarIcon)

test('collect view: progress text carries counts, phase and detail', () => {
  const view = createCollectView(t)
  assert.equal(
    view.progressText({ phase: 'profile', done: 1, total: 2, message: 'gpt_beelink' }),
    '1/2 剖析 剖析 gpt_beelink',
  )
})

test('collect view: a phase without totals degrades to name plus detail', () => {
  const view = createCollectView(t)
  assert.equal(view.progressText({ phase: 'catalog', message: '读取结构 · 库 a' }), '列库表 库 a')
  assert.equal(view.progressText(null), '')
})

test('collect view: bar width is a clamped percentage and 0% without totals', () => {
  const view = createCollectView(t)
  assert.equal(view.barWidth({ done: 1, total: 4 }), '25%')
  assert.equal(view.barWidth({ done: 9, total: 4 }), '100%')
  assert.equal(view.barWidth({}), '0%')
})

test('collect view: type letter and connection tones', () => {
  const view = createCollectView(t)
  assert.equal(view.typeLetter('mysql'), 'M')
  assert.equal(view.typeLetter('postgresql'), 'P')
  assert.equal(view.typeLetter('mongodb'), 'Mg')
  assert.equal(view.connectLabel({ status: 'ok' }), '已连通')
  assert.equal(view.connectTone({ status: 'failed' }), 'error')
  assert.equal(view.connectTone({ status: 'unknown' }), undefined)
})

const createCards = new Function(
  'h', 'CloseIcon', 'FolderIcon', 'StarIcon',
  `${extract('createCards')}; return createCards`,
)(h, CloseIcon, FolderIcon, StarIcon)

const makeCards = (collectView) => createCards({
  t,
  collectView,
  statusChip: (label, tone) => h('span', { className: 'lwiki-ds-status', 'data-tone': tone }, h('span', null, label)),
  onCancelTask: () => {},
})

test('source card: badge shows the type letter, the second line omits the type name', () => {
  const cards = makeCards(createCollectView(t))
  const card = render(cards.sourceCard({ id: 1, type: 'mongodb', name: 'learn-QA', connection: { status: 'ok' } }, { onOpen() {} }))
  const flat = JSON.stringify(card)
  assert.match(flat, /"Mg"/)
  assert.doesNotMatch(flat, /MongoDB/, 'the type name must not repeat on the second line')
  assert.match(flat, /"已连通"/)
})

test('source card: a running task shows the progress bar and a cancel control', () => {
  const cards = makeCards(createCollectView(t))
  const card = render(cards.sourceCard(
    { id: 1, type: 'mysql', name: 'db', connection: { status: 'ok' } },
    { onOpen() {}, progress: { status: 'running', phase: 'profile', done: 1, total: 2, message: 't1' } },
  ))
  const flat = JSON.stringify(card)
  assert.match(flat, /lwiki-ds-progress/)
  assert.match(flat, /"width":"50%"/)
  assert.match(flat, /"ariaLabel":"停止"/)
})

test('base card: an idle base shows statistics across the status row and the footnote', () => {
  const cards = makeCards(createCollectView(t))
  const card = render(cards.baseCard({ id: 'kb', name: 'learn-1', datasourceIds: [1, 2], materialCount: 28, pageCount: 117 }, { task: null, onOpen() {}, }))
  const flat = JSON.stringify(card)
  // 三行布局：第二行是数据源/原料统计，第三行注脚是描述。
  assert.match(flat, /数据源 2/)
  assert.match(flat, /原料 28/)
  assert.match(flat, /lwiki-kb-foot/)
})

test('base card: a running task replaces the pills with progress', () => {
  const cards = makeCards(createCollectView(t))
  const card = render(cards.baseCard(
    { id: 'kb', name: 'learn-1', datasourceIds: [1], materialCount: 0, pageCount: 0 },
    { task: { kind: 'collect', phase: 'profile', done: 1, total: 2, message: 't1' }, onOpen() {} },
  ))
  const flat = JSON.stringify(card)
  assert.match(flat, /lwiki-kb-task/)
  assert.match(flat, /正在采集/)
  assert.doesNotMatch(flat, /lwiki-kb-foot/, 'progress must replace the footnote, not stack with it')
})

const createOverlays = new Function('h', 'CloseIcon', `${extract('createOverlays')}; return createOverlays`)(h, CloseIcon)

test('overlay: the mask only closes when the caller allows it', () => {
  let closed = 0
  const blocked = createOverlays({ canClose: () => false, t })
  render(blocked.overlay('id', 'title', null, null, () => { closed++ }))
  assert.equal(closed, 0)

  const allowed = createOverlays({ canClose: () => true, t })
  const node = allowed.overlay('id', 'title', null, null, () => { closed++ })
  node.props.onClick()
  assert.equal(closed, 1)
})

test('drawer: quiet mode hides the title visually but keeps it for assistive tech', () => {
  const { drawer } = createOverlays({ canClose: () => true, t })
  const loud = render(drawer('id', 'Page', null, null, () => {}))
  const quiet = render(drawer('id', 'Page', null, null, () => {}, true))
  assert.match(JSON.stringify(loud), /lwiki-drawer"/)
  assert.match(JSON.stringify(quiet), /lwiki-drawer-quiet/)
})

test('the source card uses block rows, not a grid that can squeeze the header into 32px', () => {
  // 回归：.lwiki-ds 曾是 grid(32px, 1fr)；新加的 card-head 被塞进 32px 首列，
  // 标题溢出压到第二行，卡片文字全部重叠。
  const css = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const i = css.indexOf('text: () => `')
  const j = css.indexOf('\n`,', i)
  const styles = css.slice(i + 12, j)
  const dsRule = styles.split('\n').find((line) => line.startsWith('.lwiki-ds {'))
  assert.ok(dsRule, '.lwiki-ds rule not found')
  assert.match(dsRule, /display: flex/)
  assert.doesNotMatch(dsRule, /display: grid/)
  // 每一行都固定高度，内容变化不应改变卡片总高。
  // 行高与间距固定，内容变化不改卡片总高。
  assert.match(dsRule, /height: 126px/)
})

test('the source card no longer repeats the connection state as text', () => {
  // 连接状态由徽标右下角的圆点表达；第二行只放采集状态。
  const cards = makeCards(createCollectView(t))
  const node = cards.sourceCard(
    { id: 1, type: 'mysql', name: 'db', connection: { status: 'ok' } },
    { onOpen() {}, collectLabel: '采集成功', collectTone: 'ok' },
  )
  // 直接读 factory 产出的原始节点树：第二行是 lwiki-ds-line。
  const button = node.children[0]
  const line = button.children.find((child) => child?.props?.className === 'lwiki-ds-line')
  assert.ok(line, 'status line not found')
  const lineText = JSON.stringify(line)
  assert.doesNotMatch(lineText, /已连通/, 'the connection label must not repeat as text')
  assert.match(lineText, /采集成功/)
  // 连接状态仍由徽标右下角的点表达。
  const head = button.children.find((child) => child?.props?.className === 'lwiki-card-head')
  const wrap = head.children[0]
  assert.equal(wrap.props.className, 'lwiki-badge-wrap')
  assert.equal(wrap.children[1].props.className, 'lwiki-badge-dot')
  assert.equal(wrap.children[1].props['data-tone'], 'ok')
})

test('sessionIdOf never hands a subagent session to commands.execute', () => {
  /**
   * 回归：打开知识库时红字报错
   *   session "..." is owned by subagent routing
   * 原因是 sessionIdOf 按 updatedAt 取"最近会话"，而子代理会话恰好最新。
   * DSH 对子代理会话的 commands.execute 是明确拒绝的。
   *
   * 正确判据：主视图持有的会话（retainedBy.mainView），或从当前会话回溯到根会话。
   */
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('    function sessionIdOf(context) {')
  assert.ok(start > 0, 'sessionIdOf not found')
  let depth = 0
  let end = start
  for (let i = start; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') { depth--; if (depth === 0) { end = i + 1; break } }
  }
  const sessionIdOf = new Function(`${source.slice(start, end)}; return sessionIdOf`)()

  const ctx = (byId, current) => ({
    sessions: { list: { getSnapshot: () => ({ byId }) }, current: { value: current } },
  })

  // 子代理会话更新更晚，但主视图持有的是 root —— 必须选 root。
  const withChild = {
    root: { id: 'root', updatedAt: 100, retainedBy: { mainView: 1 } },
    child: { id: 'child', origin: 'subagent', parentId: 'root', updatedAt: 999, retainedBy: { mainView: 0 } },
  }
  assert.equal(sessionIdOf(ctx(withChild, 'child')), 'root', 'a subagent session must never be selected')

  // 没有 mainView 标记时按血缘回溯。
  const noMark = {
    root: { id: 'root', updatedAt: 1, retainedBy: { mainView: 0 } },
    child: { id: 'child', origin: 'subagent', parentId: 'root', retainedBy: { mainView: 0 } },
  }
  assert.equal(sessionIdOf(ctx(noMark, 'child')), 'root')

  // 环要终止，不能死循环。
  const cyclic = {
    a: { id: 'a', origin: 'subagent', parentId: 'b', retainedBy: { mainView: 0 } },
    b: { id: 'b', origin: 'subagent', parentId: 'a', retainedBy: { mainView: 0 } },
  }
  assert.equal(sessionIdOf(ctx(cyclic, 'a')), null)

  // 普通会话照常返回。
  assert.equal(sessionIdOf(ctx({ main: { id: 'main', retainedBy: { mainView: 1 } } }, 'main')), 'main')
})
