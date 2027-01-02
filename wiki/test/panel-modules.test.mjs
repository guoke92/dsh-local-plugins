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

test('source card: a running task shows a stop control and keeps the footnote', () => {
  const cards = makeCards(createCollectView(t))
  const card = render(cards.sourceCard(
    { id: 1, type: 'mysql', name: 'db', connection: { status: 'ok' } },
    { onOpen() {}, detail: '1 库 · 2 表', progress: { status: 'running', phase: 'profile', done: 1, total: 2, message: 't1' } },
  ))
  const flat = JSON.stringify(card)
  assert.doesNotMatch(flat, /lwiki-bar/)
  assert.match(flat, /1 库 · 2 表/)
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

test('base card: custom labels can describe the current knowledge flow', () => {
  const cards = makeCards(createCollectView(t))
  const card = render(cards.baseCard(
    { id: 'kb', name: 'test1' },
    { task: null, onOpen() {}, sourceLabel: '来源 2', metaLabel: '尚未发布', foot: '点开选择来源' },
  ))
  const flat = JSON.stringify(card)
  assert.match(flat, /来源 2/)
  assert.match(flat, /尚未发布/)
  assert.match(flat, /点开选择来源/)
  assert.doesNotMatch(flat, /原料/)
})

test('base card: a running task keeps the footnote and offers stop', () => {
  const cards = makeCards(createCollectView(t))
  const card = render(cards.baseCard(
    { id: 'kb', name: 'learn-1', datasourceIds: [1], materialCount: 0, pageCount: 0, description: '说明' },
    { task: { kind: 'collect', phase: 'profile', done: 1, total: 2, message: 't1' }, onOpen() {} },
  ))
  const flat = JSON.stringify(card)
  assert.doesNotMatch(flat, /lwiki-bar/)
  assert.match(flat, /正在采集/)
  assert.match(flat, /lwiki-kb-foot/)
  assert.match(flat, /说明/)
  assert.match(flat, /"ariaLabel":"停止"/)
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

test('sessionIdOf resolves a subagent in the main view back to its root', () => {
  /**
   * 回归：用户点开一个子代理时，它会被主视图持有（retainedBy.mainView = 1），
   * 旧实现"主视图持有就优先用它"于是返回了子代理 id，造成两个症状：
   *   1. 命令报 "session ... is owned by subagent routing"
   *   2. 面板数据全部落空（知识库、marks、jobs 都挂在父会话上）
   *
   * 修法：无论是否被主视图持有，一律沿 parentId 回溯到根会话。
   */
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('    function sessionIdOf(context) {')
  let depth = 0
  let end = start
  for (let i = start; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') { depth--; if (depth === 0) { end = i + 1; break } }
  }
  const sessionIdOf = new Function(`${source.slice(start, end)}; return sessionIdOf`)()
  // 真实环境里 byId 的键等于 row.id。
  const ctx = (rows, current) => ({
    sessions: {
      list: { getSnapshot: () => ({ byId: Object.fromEntries(rows.map((r) => [r.id, r])) }) },
      current: { value: current },
    },
  })

  // ① 主视图持有子代理 —— 必须回溯到 root
  assert.equal(
    sessionIdOf(ctx([
      { id: 'root', updatedAt: 100, retainedBy: { mainView: 0 } },
      { id: 'wiki-collect-x', origin: 'subagent', parentId: 'root', updatedAt: 999, retainedBy: { mainView: 1 } },
    ], 'wiki-collect-x')),
    'root',
  )
  // ② 侧边会话也回溯
  assert.equal(
    sessionIdOf(ctx([
      { id: 'root', retainedBy: { mainView: 0 } },
      { id: 'side', origin: 'side', parentId: 'root', retainedBy: { mainView: 1 } },
    ], 'side')),
    'root',
  )
  // ③ 根会话直接返回
  assert.equal(sessionIdOf(ctx([{ id: 'root', retainedBy: { mainView: 1 } }], 'root')), 'root')
  // ④ 父会话缺失 -> null（不猜）
  assert.equal(sessionIdOf(ctx([{ id: 'orphan', origin: 'subagent', parentId: 'missing' }], 'orphan')), null)
  // ⑤ 血缘成环 -> null（不死循环）
  assert.equal(sessionIdOf(ctx([
    { id: 'a', origin: 'subagent', parentId: 'b' },
    { id: 'b', origin: 'subagent', parentId: 'a' },
  ], 'a')), null)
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

// ── 活动面板（按钮 + 浮层）────────────────────────

const createActivityPanel = new Function(
  'h', 'CloseIcon', `${extract('createActivityPanel')}; return createActivityPanel`,
)(h, () => ({ type: 'svg', props: {}, children: [] }))

const panel = (over) => createActivityPanel({
  t: (k) => ({
    leads: '子智能体', leadsDone: '{done}/{total} 已完成', leadRunning: '执行中', leadDone: '已完成',
    activity: '活动', activityEmpty: '当前没有正在执行的采集或编译',
    backgroundTask: '后台任务', taskCollect: '正在采集', taskCompile: '正在编译', stop: '取消任务',
    unitHour: '时', unitMinute: '分', unitSecond: '秒', leadsMore: '展开其余 {count} 个', leadsLess: '收起',
    leadOwner: '负责人', leadContinuable: '可继续',
  }[k] ?? k),
  leads: [], task: null, onOpenLead: () => {}, canOpen: true, onCancelTask: () => {},
  formatProgress: () => '', barWidth: () => '0%', unfoldLeads: false, onToggleUnfold: () => {}, ...over,
})

test('the activity button carries a live dot while work is running', () => {
  // 没有活动时按钮仍在（用户要知道这里能展开），但不亮。
  const idleBtn = panel({}).toggle({ open: false, onToggle: () => {} })
  assert.ok(idleBtn)
  assert.equal(JSON.stringify(idleBtn).includes('lwiki-activity-dot'), false)

  const running = panel({
    leads: [{ sessionId: 'wiki-collect-a', label: '采集', activity: 'running' }],
  }).toggle({ open: false, onToggle: () => {} })
  assert.match(JSON.stringify(running), /"data-tone":"active"/)
})

test('the popover groups subagents above the background task', () => {
  const p = panel({
    leads: [{ sessionId: 'wiki-collect-a', label: '采集 learn-1', activity: 'running' }],
    task: { status: 'running', kind: 'collect', phase: 'profile', done: 1, total: 2 },
  })
  const flat = JSON.stringify(p.popover())
  assert.match(flat, /子智能体/)
  assert.match(flat, /后台任务/)
  assert.ok(flat.indexOf('子智能体') < flat.indexOf('后台任务'))
  assert.match(flat, /采集 learn-1/)
  assert.match(flat, /正在采集/)
  assert.doesNotMatch(flat, /lwiki-bar/)
})

test('an empty popover explains there is nothing running', () => {
  const flat = JSON.stringify(panel({}).popover())
  assert.match(flat, /没有正在执行/)
})

test('clicking a lead row opens that subagent conversation', () => {
  let opened = null
  const p = panel({
    leads: [{ sessionId: 'wiki-collect-a', label: '采集', activity: 'running', parentSessionId: 'parent-1' }],
    onOpenLead: (entry) => { opened = entry },
  })
  const pop = p.popover()
  const group = pop.children.find((c) => c?.props?.className === 'lwiki-activity-group')
  const row = group.children.find((c) => c?.props?.className === 'lwiki-activity-row')
  // 行是容器：主体按钮切换主视图，行尾按钮在侧栏打开。两者不能嵌套 button。
  const main = row.children.find((c) => c?.props?.className === 'lwiki-activity-row-main')
  main.props.onClick()
  // 必须把整个 entry 交出去：打开历史需要 parentSessionId 组成 SubagentAddress。
  assert.equal(opened.sessionId, 'wiki-collect-a')
  assert.equal(opened.parentSessionId, 'parent-1')
})

test('a running task row offers a cancel control', () => {
  let cancelled = 0
  const p = panel({
    task: { status: 'running', kind: 'compile' },
    onCancelTask: () => { cancelled++ },
  })
  const pop = p.popover()
  const group = pop.children.find((c) => c?.props?.className === 'lwiki-activity-group')
  const taskRow = group.children.find((c) => c?.props?.className?.includes('lwiki-activity-row'))
  const cancelBtn = taskRow.children.find((c) => c?.props?.className?.includes('lwiki-icon-btn'))
  assert.ok(cancelBtn, 'the running task must expose a cancel button')
  cancelBtn.props.onClick()
  assert.equal(cancelled, 1)
})

test('a lead row opens the conversation inside the knowledge base', () => {
  /**
   * 行点击和右侧箭头都留在知识库页里。详情页复刻会话头，正文用宿主对话内容。
   * 不调用宿主 openSession，也不改宿主右侧栏。
   */
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('const retainLead = (entry) =>')
  const body = source.slice(start, start + 1800)
  assert.match(body, /facets: \{ conversation: true \}/, 'the retained session must fold its transcript')
  assert.match(body, /entry\?\.mode/, 'the mode must come from the catalog entry')
  assert.doesNotMatch(body, /mode: 'unknown'/, 'the mode must not be hard-coded')
  assert.match(body, /setLeadView\(next\)/, 'the row opens the in-page detail')
  assert.match(body, /setAsideView\(next\)/, 'the arrow opens the in-page side column')
  assert.doesNotMatch(source, /openSession/, 'the knowledge page must not call host navigation')
  assert.doesNotMatch(source, /sidebarRight/, 'the plugin must not touch the host sidebar')
  assert.doesNotMatch(source, /uiWorkspace/, 'the plugin must not take the workspace service')
  assert.doesNotMatch(source, /reuseChildren/, 'host slots stay owned by the host')
  assert.doesNotMatch(source, /pinSession/)
  assert.match(source, /lwiki-conv-head/)
  assert.match(source, /\[data-composer-seat\] \{ position: sticky; bottom: 0/, 'the composer stays on the scrollport floor')
  assert.match(source, /\[data-slot='conversation\.session'\] > \* \{ flex: 1 0 auto/, 'the transcript grows the scroll height instead of spilling under the composer')
  assert.match(source, /className: 'lwiki-side'/)
  assert.match(source, /wiki\.subagent\.conversation/)
})

test('collect and the subagent list use the knowledge base session', () => {
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  assert.match(source, /leadEntriesOf\(ctx, ownerSession\)/)
  assert.doesNotMatch(source, /leadEntriesOf\(ctx, baseId\)/)
  assert.match(source, /'remote\.session'/, 'renaming and priming the parent session need this inject')
  assert.match(source, /'remote\.directoryPicker'/, 'the hidden workspace directory is created through the host picker')
  assert.doesNotMatch(source, /openSession/, 'opening a knowledge base must stay on the knowledge page')
  assert.match(source, /function ensureParentSession\(/)
  assert.match(source, /op: 'bindParent'/)
  assert.match(source, /sessions\.create\(\{ workspaceId \}\)/)
  assert.match(source, /function sessionArchived\(/, 'an archived parent must not keep spawning subagents')
  assert.match(source, /archivedSessionIds/, 'archive state comes from the workspace list')
  assert.match(source, /wiki-workspace/, 'knowledge base sessions live in their own workspace directory')
  assert.match(source, /op":"workspaceHome"/, 'the host creates the knowledge workspace directory')
  assert.match(source, /function sessionPlacedIn\(/, 'a parent in the plugin workspace must be replaced')
  assert.match(source, /function defaultWorkspaceId\(/, 'the fallback workspace is the default workspace')
  assert.doesNotMatch(source, /function workspaceIdOf\(/, 'new knowledge sessions must not follow the current project')
  assert.match(source, /lwiki-hide-workspace/, 'the knowledge workspace group stays out of the sidebar')
  assert.match(source, /function watchKnowledgeRows\(/, 'the sidebar hides knowledge rows as soon as the list updates')
  assert.match(source, /function concealKnowledgeRows\(/)
  assert.match(source, /return h\(KnowledgeHome, \{/)
  assert.match(source, /wiki\.subagent\.conversation/)
  {
    const home = source.slice(source.indexOf('function KnowledgeHome('), source.indexOf('function databasesOf('))
    assert.match(home, /className: 'lwiki'/)
    assert.match(home, /createOverlays\(/)
    assert.match(home, /createCards\(/)
    assert.match(home, /baseCard\(/)
    assert.match(home, /sourceCard\(/)
    assert.match(home, /lwiki-grid/)
    assert.match(home, /lwiki-back/)
    assert.match(home, /wikiMentions\(/)
    assert.match(extract('wikiMentions'), /renderMarkdown\(/)
    assert.match(home, /inferences: showInferences/)
    assert.match(home, /同时查看推断/)
    assert.match(home, /createActivityPanel\(/)
    assert.match(home, /leadEntriesOf\(ctx, watchSession\)/)
    assert.match(home, /\['wiki',\s*'全局 Wiki'\],\s*\['sources',\s*'数据源'\]/)
    assert.match(home, /visibleLeads/)
    assert.match(home, /reason === 'binding' && status\?\.heads\?\.\[item\.owner\]/)
    assert.match(home, /单源知识已就绪/)
    assert.doesNotMatch(home, /overviewPending/)
    assert.match(home, /readingPending/)
    assert.match(home, /已中断 · 未发布/)
    assert.match(home, /证据回执 · /)
    assert.match(home, /jobBaseId/)
    assert.doesNotMatch(home, /setPane\('overview'\)/)
    assert.match(home, /任务已取消/)
    assert.match(home, /lwiki-source-add/)
    assert.match(home, /addCard\('新建知识库'/)
    assert.match(home, /addCard\('绑定数据源'/)
    assert.match(home, /lwiki-kn-create/)
    assert.match(home, /lwiki-kn-bind-title/)
    assert.match(home, /chooseSource\(/)
    assert.match(home, /chooseFile\(/)
    assert.doesNotMatch(home, /kn-home/)
    assert.doesNotMatch(home, /inferences: true/)
    assert.doesNotMatch(home, /lwiki-kn-select/)
    assert.doesNotMatch(home, /选择数据源/)
    assert.doesNotMatch(home, /h\('select'/)
    assert.doesNotMatch(home, /收起绑定/)
    assert.match(home, /已选 ' \+ b\.tables\.length \+ ' 个集合/)
    assert.match(home, /已选 ' \+ names\.size \+ ' 个库，' \+ b\.tables\.length \+ ' 张表/)
    assert.doesNotMatch(home, /b\.tables\.join/)
  }
  assert.doesNotMatch(source, /ctx\.effect\(\(\) => watchKnowledgeRows\(ctx\)/)
  {
    const body = source.slice(source.indexOf('async function createWikiWorkspace'), source.indexOf('async function wikiWorkspaceId'))
    assert.ok(body.indexOf('noteWikiWorkspace(workspaceId)') < body.indexOf('workspaces.rename'), 'the workspace is hidden before its title change can paint')
  }
  assert.doesNotMatch(source, /op: 'collect'[\s\S]{0,180}sessionIdOf/)
  // 失败重试要复用已经建好的会话；空白与否看宿主投影，不看会被钉死的列表 blank。
  assert.match(source, /pendingParents/)
  assert.match(source, /sessionListMetadata\?\.blank === false/)
  assert.match(source, /sessions\.retain\(sessionId/)
})

test('lead entries only read the current parent session', () => {
  // S8 同型：leadEntriesOf 曾遍历所有父会话的 projection，把别的会话的子代理混进来。
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('function leadEntriesOf(')
  const body = source.slice(start, source.indexOf('function legacyLeadEntries('))
  assert.doesNotMatch(body, /Object\.entries\(catalogs\)/, 'must not aggregate across parents')
  assert.match(body, /projectionsBySession\?\.\[parentId\]/, 'must read only the current parent')
  assert.match(body, /depth \+ 1/, 'a lead catalog must include the workers it spawned')
  // projection 读取失败时不能静默降级成前缀扫描。
  assert.match(body, /state === 'error'/, 'an error state must not fall through to the legacy scan')
})

test('refreshProjections cannot enter a retry storm', () => {
  /**
   * 回归：prepare() 曾无条件放在 sessions.list.subscribe 回调里。
   * refreshProjections 失败会把状态置成 'error' 并 markDirty()，
   * 后者触发 subscribe → 再调 prepare → 因 state !== 'ready' 立刻重发 RPC
   * → 再失败 → 无限重试风暴。
   *
   * 修复要求三点：幂等（每个 parentId 只拉一次）、
   * error 态不自动重试、ready 态不重复拉。
   */
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('const prepared = new Set()')
  assert.ok(start > 0, 'the idempotence guard is missing')
  const body = source.slice(start, source.indexOf('const unsubscribe', start))
  assert.match(body, /prepared\.has\(parentId\)/, 'must skip an already-prepared parent')
  assert.match(body, /state === 'ready' \|\| state === 'error'/, 'must not retry a ready or failed projection')
})

test('retaining a lead does not re-enter the session list subscriber', () => {
  /**
   * 回归：sessions.retain 会同步通知 list 订阅者，而 syncAgentWatch
   * 就挂在这次订阅上。通知里再 retain，栈会一直涨到 Maximum call stack size exceeded，
   * 侧栏转圈也收不到后续的任务更新。
   */
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const start = source.indexOf('function syncAgentWatch(')
  const body = source.slice(start, source.indexOf('function releaseAgentWatch(', start))
  assert.match(body, /queueMicrotask/, 'retain must wait until the session-list notification returns')
  assert.match(body, /agentWatchBusy/, 'retain must not run again while a retain notification is in flight')
  assert.match(body, /watched\.set\(entry\.sessionId, null\)/, 'the id is claimed before retain notifies')
  assert.match(body, /entry\.activity !== 'running'/, 'finished leads must not keep a session stream')
  assert.match(body, /AGENT_WATCH_BATCH/, 'retain and release must be batched so list.set cannot nest past React #185')
})

test('projection refresh stays on the parent and running leads', () => {
  /**
   * 回归：打开知识库时曾对当前会话下每一条历史 wiki-collect 子代理
   * refreshProjections。当前会话若挂着上百条已结束的采集，列表会连续
   * list.set，React 订阅者嵌套重绘后报 Maximum update depth exceeded。
   */
  const source = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  const home = source.slice(source.indexOf('function KnowledgeHome('), source.indexOf('function databasesOf('))
  assert.match(home, /if \(entry\.activity === 'running'\) ids\.push\(entry\.sessionId\)/)
  assert.doesNotMatch(home, /leadEntriesOf\(ctx, watchSession\)\.map\(\(entry\) => entry\.sessionId\)/)
  assert.match(source.slice(source.indexOf('function Panel(')), /if \(entry\.activity === 'running'\) ids\.push\(entry\.sessionId\)/)
  assert.doesNotMatch(source, /leadEntriesOf\(ctx, ownerSession\)\.map\(\(entry\) => entry\.sessionId\)/)
  assert.doesNotMatch(source, /leadEntriesOf\(ctx, watchSession\)\.map\(\(entry\) => entry\.sessionId\)/)
})

test('a lead row carries a hover card with owner, status, tokens and duration', () => {
  /**
   * 对标原生的 panelDetails：标题、负责人、状态（含 mode）、token、时长。
   * token 口径与原生 tokenTotal 一致：
   *   uncachedInput + output + cacheRead + cacheWrite
   * 卡片不在行内，避免被面板 overflow 裁掉；detail() 交给页面挂到外侧。
   */
  const lead = {
    sessionId: 'wiki-collect-a', label: '采集 learn-1', activity: 'running',
    elapsedMs: 3_566_000, tokens: 1_234_567, mode: 'continuable',
  }
  const p = panel({ leads: [lead] })
  const group = p.popover().children.find((c) => c?.props?.className === 'lwiki-activity-group')
  const row = group.children.find((c) => c?.props?.className === 'lwiki-activity-row')
  assert.equal(row.children.some((child) => child?.props?.className === 'lwiki-lead-card'), false)
  const card = p.detail(lead)
  assert.equal(card.props.className, 'lwiki-lead-card')
  const flat = JSON.stringify(card)
  assert.match(flat, /采集 learn-1/, 'the title')
  assert.match(flat, /负责人/, 'the owner line')
  assert.match(flat, /执行中/, 'the activity state')
  assert.match(flat, /可继续/, 'the mode for a continuable subagent')
  assert.match(flat, /1\.2M/, 'tokens in compact form')
  assert.match(flat, /59分26秒/, 'the exact duration')
  const anchored = p.detail(lead, { anchor: '--lwiki-lead' })
  assert.equal(anchored.props['data-anchor'], 'true')
  assert.equal(anchored.props.style, undefined)
  const placed = p.detail(lead, { left: 12, top: 40 })
  assert.deepEqual(placed.props.style, { left: 12, top: 40 })
  assert.equal(placed.props['data-anchor'], undefined)
})

test('a hovered lead row anchors outside the panel instead of under the row', () => {
  const placeLeadCard = new Function(`${extract('placeLeadCard')}; return placeLeadCard`)()
  // 面板贴在右侧：行末放不下一张 244px 的卡，就翻到行首（面板外侧），顶对齐。
  const outside = placeLeadCard(
    { left: 900, right: 1264, top: 120, bottom: 156 },
    { width: 1280, height: 800 },
    { width: 244, height: 140 },
  )
  assert.equal(outside.left, 648)
  assert.equal(outside.top, 120)
  // 行末还有空位时贴在行的 end 边，和 HoverCard compact 的首选位置一样。
  const endSide = placeLeadCard(
    { left: 100, right: 400, top: 80, bottom: 116 },
    { width: 1280, height: 800 },
    { width: 244, height: 140 },
  )
  assert.equal(endSide.left, 408)
  assert.equal(endSide.top, 80)
  const p = panel({
    leads: [{ sessionId: 'wiki-collect-a', label: '采集', activity: 'running', elapsedMs: 1000 }],
    hoverSessionId: 'wiki-collect-a',
  })
  const group = p.popover().children.find((c) => c?.props?.className === 'lwiki-activity-group')
  const row = group.children.find((c) => c?.props?.className === 'lwiki-activity-row')
  assert.equal(row.props.style.anchorName, '--lwiki-lead')
  assert.match(source, /createPortal\(/)
  assert.match(source, /position-area: inline-end span-block-end/)
  assert.doesNotMatch(source, /top: calc\(100% \+ 4px\)/)
})

test('a lead without token data omits that fact instead of rendering a blank', () => {
  const p = panel({
    leads: [{ sessionId: 'wiki-collect-b', label: 'x', activity: 'inactive', elapsedMs: 1000, tokens: undefined }],
  })
  const card = p.detail({ sessionId: 'wiki-collect-b', label: 'x', activity: 'inactive', elapsedMs: 1000, tokens: undefined })
  assert.doesNotMatch(JSON.stringify(card), /▲/, 'no token fact without usage')
})

test('the activity panel ignores jobs of other libraries with overlapping names', () => {
  const watch = new Function('return ' + extract('knowledgeWatchSession'))()
  const job = { kind: 'collect', status: 'running', label: '订单 · 单源构建' }
  const tasks = [
    { ...job, parentSessionId: 'unknown' },
    { ...job, parentSessionId: 'other', knowledgeBaseId: 'unrelated' },
  ]
  assert.equal(watch(tasks, 'orders'), '')
  tasks.push({ ...job, parentSessionId: 'expected', knowledgeBaseId: 'orders', label: '已改名' })
  assert.equal(watch(tasks, 'orders'), 'expected')
  tasks[2].status = 'completed'
  assert.equal(watch(tasks, 'orders'), '')
})

test('compile selects all usable inputs by default and can pin a subset without consent',async()=>{
  const bindings=['mysql','mongodb'].map((type,i)=>({
    type,id:'s'+i,rev:'r'+i,name:type,compare:false,available:true,mode:'all'
  }))
  const status={bindings,heads:{s0:'r0',s1:'r1'},runs:[],history:[],tasks:[],pending:{reasons:[]},
    preflight:{ready:true,code:'ready',participants:bindings}}
  const state={kb:'kb',status,catalogue:[{id:'kb',name:'test3'}],view:{pages:[],relations:[],version:null}}
  const calls=[]
  const env={
    h,React:{Fragment:"fragment"},createActivityPanel,createCards,createOverlays,createCollectView,CloseIcon,GearIcon:CloseIcon,PlusIcon:CloseIcon,ReaderIcon:CloseIcon,ColumnsIcon:CloseIcon,TraceIcon:CloseIcon,DocIcon:CloseIcon,
    useMemo:fn=>fn(),wikiOutline:new Function(extract("wikiOutline")+";return wikiOutline")(),
    useRef:current=>({current}),useEffect:()=>{},useLayoutEffect:()=>{},
    useState:(key,value)=>{
      if(!(key in state))state[key]=value
      return [state[key], next=>{state[key]=typeof next==='function'?next(state[key]):next}]
    },
    call:async (ctx,cmd)=>{
      const args=JSON.parse(cmd.slice(6))
      calls.push(args)
      if(args.op==='status')return {...status,bindings:bindings.map(b=>({...b,compare:true})),
        preflight:{ready:true,code:'ready',participants:bindings}}
      return {}
    }
  }
  const home=extract('KnowledgeHome').replace(/const \[(\w+), (\w+)\] = useState\(/g,"const [$1, $2] = useState('$1',")
  const helpers=['knowledgeWatchSession','WikiLanding','OntologyPage','wikiMentions','receiptSummary'].map(extract).join('\n')
  const component=new Function(...Object.keys(env),helpers+';return '+home)(...Object.values(env))
  function nodes(){
    const all=[]
    function visit(x){if(x?.children){all.push(x);x.children.forEach(visit)}}
    visit(component({ctx:{}}))
    return all
  }
  const find=label=>nodes().find(x=>x.type==='button' && x.children.includes(label))
  for(const pane of ['sources','wiki','coverage','versions']){
    state.pane=pane
    assert.ok(find('全局编译'),pane)
  }
  await find('全局编译').props.onClick()
  assert.equal(find('开始全局编译').props.disabled,false)
  assert.equal(find('允许所选来源比较'),undefined)
  const options=()=>nodes().filter(x=>x.type==='input' && x.props.type==='checkbox')
  assert.ok(options().every(o=>o.props.checked))
  for(const index of [0,1])options()[index].props.onChange({target:{checked:false}})
  assert.equal(find('开始全局编译').props.disabled,true)
  options()[1].props.onChange({target:{checked:true}})
  await find('开始全局编译').props.onClick()
  assert.deepEqual(calls.map(c=>c.op),['start'])
  assert.deepEqual(calls.at(-1).selection,[{id:'s1',version:'r1'}])
  assert.equal(calls.at(-1).owner,'global')
  const gear=nodes().find(n=>n.props['aria-label']==='知识库设置')
  gear.props.onClick()
  assert.ok(find('全局编译'))
  assert.ok(find('单源采集'))
  assert.equal(find('模型配置'),undefined)
  await find('取消').props.onClick()
  state.pane='wiki'
  state.view={
    version:'edition',snapshotId:'stamp',pages:[],relations:[],catalog:{
      assets:[{id:'a',ref:'p',asset:'shop.account',owner:'s0',sourceType:'mysql',
        fields:[{id:'field',path:'account_id',basis:'unknown',checks:[],claims:[]}]}],
      ontology:{nodes:[{id:'a',kind:'table',name:'shop.account',ref:'p'},
        {id:'field',kind:'field',name:'account_id',ref:'p',parent:'a',asset:'a'}],edges:[]},
      rules:[],issues:[{ref:'p',reason:'粒度待查'}],
    },
  }
  assert.equal(find('本体对象'),undefined)
  assert.equal(find('业务主题'),undefined)
  const facet=title=>nodes().find(n=>n.type==='button' && n.props.title===title)
  assert.ok(facet('全库索引'))
  assert.ok(facet('shop.account'))
  state.topic='@node/a'
  function reader(){
    const props=nodes().find(x=>x.type?.name==='OntologyPage').props
    const root=new Function('h','useState','return '+extract('OntologyPage'))(h,init=>typeof init==='number'?[init,()=>{}]:[state.filter??init,x=>{state.filter=x}])
    const all=[]
    const visit=x=>{if(x?.children){all.push(x);x.children.forEach(visit)}}
    visit(root(props))
    return all
  }
  assert.ok(reader().some(x=>x.children.includes('account_id')))
  const input=reader().find(x=>x.props?.placeholder==='查找下级字段与路径')
  input.props.onChange({target:{value:'unrelated'}})
  assert.ok(!reader().some(x=>x.children.includes('account_id')))
  state.topic='@index'
  await find('导出完整离线包').props.onClick()
  assert.deepEqual(calls.at(-1),{op:'export',kb:'kb',owner:'global',version:'edition',snapshotId:'stamp'})
})

test('execution tree preserves parallel branches and references without predicting future nodes', () => {
  const project = new Function('return '+extract('projectExecution'))()
  const log = [
    {event:'start',node:'control',stage:'control',attempt:1},
    {event:'end',node:'control',state:'done',attempt:1},
    {event:'start',node:'a',parent:'control',attempt:1},
    {event:'start',node:'b',parent:'control',attempt:1},
    {event:'end',node:'a',state:'done',repairs:1,attempt:1},
    {event:'start',node:'recheck',parent:'control',revisit:'a',depends:['a'],attempt:2},
  ]
  const early=project(log.slice(0,4),true)
  assert.equal(early.nodes.size,3)
  assert.equal(early.active.length,2)
  assert.ok(early.nodes.get('a').parallel)
  assert.ok(!early.nodes.has('recheck'))
  const full=project(log,true)
  assert.equal(full.roots.length,1)
  assert.equal(full.nodes.get('a').state,'repair')
  assert.equal(full.nodes.get('b').state,'interrupted')
  assert.equal(full.roots[0].children.length,3)
  assert.deepEqual(full.nodes.get('a').next,['recheck'])
  assert.equal(full.active[0].node,'recheck')
  assert.equal(project(log,false).nodes.get('recheck').state,'interrupted')
})


test('Wiki home is topic driven, keeps distinct IDs and ignores expired or speculative material', () => {
  const project=new Function(extract('wikiOutline')+';return wikiOutline')()
  const c=(id,entity,name,section='overview')=>({id,entity,section,text:name,model:{anchor:'same-table',role:'entity',name}})
  const first=c('a','doc','单据'),second=c('b','step','步骤','technical')
  const v={pages:[
    {id:'p',title:'履约',facts:[first,second],inferences:[c('z','guess','猜测')],past:[c('old','archived','历史')]},
    {id:'q',title:'变更',facts:[first,c('c','other','单据')],inferences:[],past:[]}],
    catalog:{assets:[],ontology:{nodes:[{id:'doc',kind:'entity',name:'单据',claims:['a']},
      {id:'other',kind:'entity',name:'单据',claims:['c']}],edges:[]}},overview:[{text:'已审',claims:['a']},{text:'技术',claims:['b']},{text:'失效',claims:['old']}]}
  const o=project(v)
  assert.deepEqual(o.topics.map(t=>t.page.title),['履约','变更'])
  assert.deepEqual([...o.objects.keys()],['doc','other'])
  assert.deepEqual([...o.objects.get('doc').pages],['p','q'])
  assert.equal(o.objects.get('doc').claims.size,1)
  assert.equal(o.names.get('单据').length,2)
  assert.deepEqual(o.published.map(x=>x.text),['已审'])
  assert.equal(project({pages:[],catalog:v.catalog}).topics.length,0)
  assert(!source.includes('function SourceReader('))
  assert(source.includes("['@overview','业务全景']"))
})

test('Wiki mentions are scoped to cited objects and leave ambiguous names and code alone',()=>{
  const objects=new Map([['a',{name:'总数'}],['b',{name:'总数'}],['c',{name:'stock_count'}]])
  const byAssertion=new Map([['one',new Set(['a','c'])],['two',new Set(['b'])]])
  const linked=new Function('renderMarkdown','return '+extract('wikiMentions'))((text,go)=>({text,go}))
  let to
  const output=linked('总数对应 stock_count',['one'],{objects,byAssertion},id=>{to=id})
  assert.equal(output.text,'[[总数]]对应 [[stock_count]]')
  output.go('总数')
  assert.equal(to,'@node/a')
  const code='总数对应 '+String.fromCharCode(96)+'stock_count'+String.fromCharCode(96)
  assert.equal(linked(code,['one','two'],{objects,byAssertion}).text,code)
})

test('ontology groups only identical directed tuples and keeps observations separate from declarations',()=>{
  const outline=new Function(extract('wikiOutline')+';return wikiOutline')()
  const a={id:'a',ref:'a1',fields:[{id:'i',path:'flag',declared:"enum('X','Y','Z')",checks:[
    {kind:'domain',ref:'old',at:'2025-01-01',values:[{value:['string','Y'],n:2}],rows:2},
    {kind:'domain',ref:'new',at:'2026-01-01',values:[{value:['string','X'],n:1}],rows:3}
  ]}]}
  const b={id:'b',ref:'b1',fields:[{id:'j',path:'flag',checks:[{kind:'domain',truncated:true,values:[]}]}]}
  const nodes=[a,b].flatMap(x=>[{id:x.id,ref:x.ref,name:x.id,kind:'table'},
    {id:x.fields[0].id,kind:'field',name:'flag',asset:x.id,parent:x.id,ref:x.ref}])
  const fk={source:'a',target:'b',fields:['i'],targetFields:['j'],kind:'foreignKey'}
  const edges=[fk,{...fk,kind:'comparison',rule:'r'},{...fk,kind:'comparison',rule:'s'},
    {source:'b',target:'a',fields:['j'],targetFields:['i'],kind:'comparison',rule:'t'}]
  const rules=['r','s','t'].map(id=>({id}))
  const o=outline({pages:[],catalog:{assets:[a,b],rules,ontology:{nodes,edges}}})
  assert.equal(o.connections.length,2)
  assert.deepEqual(o.connections[0].checks.map(r=>r.id),['r','s'])
  assert.equal(o.connections[1].declarations.length,0)
  assert.deepEqual(o.domains.map(x=>x.id),['i'])
  const field=o.domains[0]
  assert.deepEqual(field.valueDomain.distributions.map(d=>d.ref),['new','old'])
  const render=new Function('h','useState','return '+extract('DomainReader'))(h,x=>[x,()=>{}])
  const result=JSON.stringify(render({field}))
  assert.match(result,/33.33%/)
  assert.match(result,/本次未见/)
  assert.doesNotMatch(result,/100%/)
})

test('one business path takes the reader from a module to a chapter and its physical fields',()=>{
  const project=new Function(extract('wikiOutline')+';return wikiOutline')()
  const o=project({catalog:{
    assets:[{id:'t',ref:'p',fields:[{id:'f',path:'n'}]}],
    ontology:{nodes:[{id:'t',name:'orders',kind:'table'},{id:'f',name:'n',parent:'t',asset:'t',kind:'field'}],
      edges:[{kind:'mapping',claim:'c',target:'t',fields:['f']}]},
    hierarchy:{sections:[{id:'root',title:'销售'},{id:'child',parent:'root',title:'下单'}],
      entries:[{page:'chapter',parent:'child',nodes:['t']}]}
  },pages:[{id:'chapter',facts:[{id:'c',section:'overview',text:'下单明细'}],title:'订单',inferences:[]}],
    overview:[{claims:['c'],text:'本次订单'}]})
  const section=o.root.sections[0].sections[0]
  assert.equal(section.title,'下单')
  assert.equal(section.summaries.length,1)
  assert.equal(section.chapters[0].anchors[0].paths[0].id,'f')
  assert.equal(o.remaining.length,0)
  assert.equal(o.objects.get('t').chapters[0],section.chapters[0])
})
