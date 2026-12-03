/**
 * wiki 面板的纯格式化工具：把原料/页面/占比/时间这些数据变成界面上的字符串。
 * 不依赖 ctx、React 或任何面板状态，因此可以被任意视图复用与单测。
 */

/**
 * 从原料的 sourceRef 取出可读名字。
 * @param {string} sourceRef 形如 `db:ds1/ca_fee_order.amount` 或 `database_profile:xxx`
 * @returns {string}
 */
export function materialName(sourceRef) {
  const raw = String(sourceRef ?? '')
  const slash = raw.lastIndexOf('/')
  const name = slash >= 0 ? raw.slice(slash + 1) : raw.replace(/^database_profile:/, '')
  return name || raw
}

/**
 * 取表名的最后一段（`db.schema.table` → `table`）。
 * @param {string} name
 * @returns {string}
 */
export function tableShort(name) {
  const parts = String(name ?? '').split('.').filter(Boolean)
  return parts.length ? parts[parts.length - 1] : String(name ?? '')
}

/**
 * 两个表名是否指向同一张表：完全相同，或其中一个带库/模式前缀。
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
export function sameTableName(left, right) {
  return left === right || String(left).endsWith(`.${right}`) || String(right).endsWith(`.${left}`)
}

/**
 * 这条关联是否属于该表。overlap 类型的归属按字典序取一侧，与生成端保持一致。
 * @param {string} table
 * @param {{kind: string, fromTable: string, toTable: string, fromColumn: string, toColumn: string}} rel
 * @returns {boolean}
 */
export function ownsRelation(table, rel) {
  if (rel.kind === 'overlap') {
    const left = `${rel.fromTable}.${rel.fromColumn}`
    const right = `${rel.toTable}.${rel.toColumn}`
    return sameTableName(left <= right ? rel.fromTable : rel.toTable, table)
  }
  return sameTableName(rel.fromTable, table)
}

/**
 * 占比文案。有效位随数量级切换，避免小占比显示成 0%。
 * @param {number} share 0..1 的比例
 * @param {number} [count] 计数；share 为 0 但 count>0 时显示 `<0.1%`
 * @returns {string}
 */
export function shareText(share, count) {
  const n = Number(share)
  if (!Number.isFinite(n)) return '—'
  if (n <= 0) return Number(count) > 0 ? '<0.1%' : '0%'
  const pct = n * 100
  if (pct >= 0.1) return `${pct.toFixed(1)}%`
  if (pct >= 0.01) return `${pct.toFixed(2)}%`
  if (pct >= 0.001) return `${pct.toFixed(3)}%`
  return '<0.001%'
}

/**
 * 把 Markdown 表格里显示成 0% 但实际有命中的占比抬起来，避免读者误以为没有数据。
 * @param {string} markdown
 * @returns {string}
 */
export function liftZeroShares(markdown) {
  return String(markdown).split('\n').map((line) => {
    if (!line.includes('%') || !line.includes('|')) return line
    const lifted = line.replace(/0(?:\.0+)?%（(\d+)\/(\d+)）/g, (all, inter, distinct) => {
      const hit = Number(inter)
      const total = Number(distinct)
      if (!(total > 0 && hit > 0)) return all
      return `${shareText(hit / total)}（${hit}/${total}）`
    })
    return lifted.replace(/\|(\s*)(\d+)(\s*)\|(\s*)0(?:\.0+)?%(\s*)\|/g, (all, spaceA, count, spaceB, spaceC, spaceD) => (
      Number(count) > 0 ? `|${spaceA}${count}${spaceB}|${spaceC}<0.1%${spaceD}|` : all
    ))
  }).join('\n')
}

/**
 * ISO 时间 → `YYYY/MM/DD HH:mm`；无法解析时返回空串。
 * @param {string} iso
 * @returns {string}
 */
export function formatWhen(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 去掉正文开头与标题重复的一级标题。
 * @param {string} raw
 * @param {string} title
 * @returns {string}
 */
export function withoutTitle(raw, title) {
  const text = String(raw ?? '')
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[0]?.startsWith('# ') && lines[0].slice(2).trim() === String(title ?? '').trim()) {
    return lines.slice(1).join('\n').replace(/^\n+/, '')
  }
  return text
}

/**
 * 表格单元格转义：竖线与换行会破坏 Markdown 表格。
 * @param {unknown} value
 * @returns {string}
 */
export function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

/**
 * 一列的取值分布 → Markdown 表格。
 * @param {{domain?: {values?: Array<{value: unknown, count: number, share: number}>}}} column
 * @returns {string}
 */
export function valueTable(column) {
  const lines = ['', '| 取值 | 次数 | 占比 |', '| --- | --- | --- |']
  for (const item of column.domain?.values ?? []) {
    lines.push(`| ${cell(item.value)} | ${item.count} | ${shareText(item.share, item.count)} |`)
  }
  return lines.join('\n')
}
