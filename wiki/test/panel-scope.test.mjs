/**
 * 检查 Panel 函数体里每个被引用的标识符是否在作用域内可达。
 * 这是针对"删代码时误删声明、留下使用"的静态兜底 ——
 * node --check 只查语法，查不出未定义的标识符。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const src = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')

// 取 Panel 函数体
const start = src.indexOf('    function Panel({')
let depth = 0, i = src.indexOf(') {', start) + 2, end = i
for (; i < src.length; i++) {
  if (src[i] === '{') depth++
  else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break } }
}
// 剥掉字符串字面量与注释：`ctx.get('uiWorkspace')` 里的名字不是标识符引用。
const body = src.slice(start, end)
  .replace(/'(?:[^'\\]|\\.)*'/g, "''")
  .replace(/`(?:[^`\\]|\\.)*`/g, '``')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/.*$/gm, '')

// 收集申明的名字
const declared = new Set()
// 先收集函数签名里的解构参数（Panel({ ctx, t, mode, SessionProvider, renderSlot })）
// 签名是 `function Panel({ a, b }) {` —— 找 `) {` 而不是第一个 `{`（那在解构里）
const sigLine = src.slice(start, src.indexOf(') {', start))
for (const m of sigLine.matchAll(/([A-Za-z_$][\w$]*)/g)) declared.add(m[1])
for (const m of body.matchAll(/(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1])
for (const m of body.matchAll(/(?:const|let)\s*[{[]([^}\]]+)[}\]]\s*=/g)) {
  for (const part of m[1].split(',')) {
    const name = part.split(':').pop().trim().replace(/=.*$/, '').trim()
    if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
  }
}
for (const m of body.matchAll(/function\s*\w*\s*\(([^)]*)\)/g)) {
  for (const part of m[1].split(',')) {
    const name = part.split('=')[0].trim()
    if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
  }
}
for (const m of body.matchAll(/\(?\s*\{([^{}]*)\}\s*\)?\s*=>/g)) {
  for (const part of m[1].split(',')) {
    const name = part.split(':').pop().trim().replace(/=.*$/, '').trim()
    if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
  }
}

// 箭头函数与回调的形参（(a, b) =>、event =>、function (x)）
for (const m of body.matchAll(/\(([^()]*)\)\s*=>/g)) {
  for (const part of m[1].split(',')) {
    const name = part.split('=')[0].trim().replace(/^\.\.\./, '')
    if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
  }
}
for (const m of body.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) declared.add(m[1])
for (const m of body.matchAll(/function\s*[\w$]*\s*\(([^)]*)\)/g)) {
  for (const part of m[1].split(',')) {
    const name = part.split('=')[0].trim()
    if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
  }
}
// 解构赋值里的绑定（const { a, b } = x / for (const [k, v] of ...)）
for (const m of body.matchAll(/const\s*[{[]([^}\]]+)[}\]]/g)) {
  for (const part of m[1].split(',')) {
    const name = part.split(':').pop().trim().replace(/=.*$/, '').trim()
    if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name)
  }
}

// 模块级声明（Panel 之外的 const/let/function）同样可见
for (const m of src.matchAll(/^    (?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/gm)) declared.add(m[1])

// 已知的外部符号
const globals = new Set(['h', 'ctx', 't', 'mode', 'React', 'window', 'document', 'console', 'Math', 'Date', 'JSON',
  'Object', 'Array', 'String', 'Number', 'Boolean', 'Set', 'Map', 'Promise', 'Error', 'undefined', 'null', 'true', 'false',
  'useState', 'useEffect', 'useRef', 'useMemo', 'useCallback', 'clearTimeout', 'setTimeout', 'URLSearchParams', 'encodeURIComponent'])

// 检查可疑的裸标识符引用（只看作为函数调用或属性访问目标的）
const suspects = new Set()
// 任何"裸标识符后跟 .属性"或"作为 ref=/onClick= 等属性值"的引用都算。
for (const m of body.matchAll(/\b([a-z][\w$]*)\s*\.\s*[a-zA-Z_$]/g)) {
  const name = m[1]
  if (!declared.has(name) && !globals.has(name)) suspects.add(name)
}
// JSX 风格的属性简写：`ref: activityRef`、`onClick: onToggle`
for (const m of body.matchAll(/[:,(]\s*([a-z][\w$]*)\s*[,)}\]]/g)) {
  const name = m[1]
  if (!declared.has(name) && !globals.has(name) && name.length > 3) suspects.add(name)
}
// 两个已知误报：`i` 是 for 循环变量（正则扫不到），`format` 是属性名。
const KNOWN = new Set(['i', 'format'])

test('Panel mentions no identifier it cannot reach', () => {
  /**
   * 回归：删「页内嵌对话」时误删了 `const activityRef = useRef(null)`，
   * 却留下了 `ref: activityRef` 的引用 —— 页面直接白屏：
   *   ReferenceError: activityRef is not defined
   *
   * `node --check` 只查语法，查不出未声明的标识符；单测又只覆盖纯函数，
   * 不会渲染整个 Panel。这条静态检查补上这个盲区。
   */
  const real = [...suspects].filter((name) => !KNOWN.has(name))
  assert.deepEqual(real, [], `Panel 引用了不可达的标识符: ${real.join(', ')}`)
})
