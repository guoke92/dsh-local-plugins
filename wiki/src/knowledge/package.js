import { ontologyGraph, wikiHierarchy } from './ontology-graph.js'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { check } from '@local/contracts'
import { redact } from './evidence.js'

const compress = promisify(gzip)
const safeText = (value) =>
  redact(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/([\\[\]*_~|])/g, '\\$1')
const serialization = (value) => JSON.stringify(value, (_, x) => (typeof x === 'string' ? redact(x) : x), 2)
const checksum = (text) => createHash('sha256').update(text).digest('hex')
const heading = {
  overview: '对象与过程',
  rule: '业务规则',
  relation: '对象关系',
  metric: '指标口径',
  exception: '例外与限制',
  technical: '测量依据',
}
const pagePath = (id) => 'wiki/' + checksum(id) + '.md'

function article(page, catalog) {
  const lines = ['# ' + safeText(page.title)]
  const prose = (p) => [safeText(p.text)]
  if (page.lead) lines.push(...prose(page.lead))
  for (const p of page.paragraphs ?? []) lines.push('## ' + heading[p.section], ...prose(p))
  const items = [...page.facts, ...page.inferences]
  const refs = new Set(items.flatMap((x) => x.refs))
  const linked = catalog.assets.filter((a) => refs.has(a.ref))
  if (linked.length)
    lines.push(
      '## 物理定义',
      ...linked.map((a) => '[' + safeText(a.asset) + '](../catalog/' + a.id + '.json)'),
    )
  const ids = new Set(items.map((x) => x.id))
  const rules = catalog.rules.filter(
    (r) => r.claims?.some((id) => ids.has(id)) || r.examples?.some((x) => ids.has(x.claim)),
  )
  if (rules.length)
    lines.push(
      '## 使用限制',
      ...rules.map((rule) =>
        safeText(
          rule.ends.map((e) => e.asset + ' · ' + e.keys.join(', ')).join(' ↔ ') +
            ' / ' +
            [rule.scope, rule.conditionLabel].filter(Boolean).join(' · ') +
            ' / ' +
            rule.limits.join(' '),
        ),
      ),
    )
  for (const rule of rules)
    for (const x of rule.examples ?? []) {
      if (!ids.has(x.claim)) continue
      lines.push(
        '## 查询示例',
        safeText(x.purpose),
        safeText([x.scope, x.exceptions].filter(Boolean).join(' · ')),
        '    ' + x.sql,
      )
    }
  for (const kind of [...Object.keys(heading), 'inference', 'past']) {
    if (kind === 'technical') continue
    const rows =
      kind === 'inference'
        ? page.inferences
        : kind === 'past'
          ? page.past
          : page.facts.filter((x) => x.section === kind)
    if (!rows.length) continue
    lines.push(
      '## ' + (heading[kind] ?? (kind === 'past' ? '过期观测 · 仅限历史参考' : '复核推断 · 需说明适用条件')),
    )
    for (const x of rows) {
      lines.push(
        safeText(x.text),
        safeText(
          [
            x.scope,
            x.grain,
            x.unit,
            x.time,
            x.exceptions,
            x.guidance?.condition,
            x.guidance?.limits,
            x.alternative,
            x.falsifier,
            x.observedAt,
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      )
    }
  }
  lines.push(
    '[返回目录](../README.md) · [结构化知识](../knowledge/pages.json) · [来源摘要](../provenance/index.json)',
  )
  return lines.filter(Boolean).join('\n\n') + '\n'
}

export function packageFiles(kb, owner, view) {
  check(view.version && view.catalog && !view.history, '只允许导出当前授权发布版')
  const { catalog, pages } = view
  const known = new Set(catalog.sources.map((e) => e.ref))
  const visible = new Set(pages.flatMap((p) => [...p.facts, ...p.inferences].map((c) => c.id)))
  for (const page of pages) {
    for (const x of [...page.facts, ...page.inferences, ...page.past]) {
      check(
        x.refs.every((id) => known.has(id)),
        '来源摘要缺失，无法导出',
      )
      if (!x.expired && !page.past.includes(x))
        check(
          (x.prerequisites ?? []).every((id) => visible.has(id)),
          '语义前提缺失',
        )
      check(
        (x.model?.mappings ?? []).every((m) => known.has(m.ref)),
        '映射来源缺失',
      )
    }
    check(
      (page.edges ?? []).every((x) => visible.has(x.claim)),
      '关系依赖已变化',
    )
  }
  for (const p of view.overview ?? [])
    check(
      p.claims.every((id) => visible.has(id)),
      '全景依赖已变化',
    )
  for (const rule of catalog.rules) {
    check(known.has(rule.ref) && rule.ends.every((e) => known.has(e.ref)), '规则依据缺失')
    for (const example of rule.examples ?? [])
      check(visible.has(example.claim) && example.refs.every((id) => known.has(id)), '示例依赖已变化')
  }
  const files = new Map()
  const directory = [
    '# 知识库 Wiki',
    '发布版本 ' + view.version + ' · ' + view.at,
    '仅反映导出时的授权和知识。离线副本无法同步撤权或后续修订。请按 manifest.json 的版本和时间获取更新。过期项只供追溯，查询前请核对规则和适用条件。',
    '[用途限制](knowledge/rules.json) · [覆盖与缺口](quality/checks.json) · [来源摘要](provenance/index.json)',
    '## 目录',
  ]
  if (view.overview?.length)
    directory.splice(3, 0, '## 业务全景', ...view.overview.map((p) => safeText(p.text)))
  files.set('knowledge/overview.json', serialization(view.overview ?? []))
  const claims = visible
  for (const page of pages) {
    for (const para of [page.lead, ...(page.paragraphs ?? [])].filter(Boolean))
      check(
        para.claims.every((id) => claims.has(id)),
        '正文依赖已变化',
      )
    const path = pagePath(page.id)
    files.set(path, article(page, catalog))
  }
  const graph = ontologyGraph(
    catalog.assets,
    pages.flatMap((page) => page.facts),
    catalog.rules,
  )
  const hierarchy = wikiHierarchy(pages, graph)
  files.set('knowledge/ontology.json', serialization(graph))
  files.set('knowledge/hierarchy.json', serialization(hierarchy))
  const titles = new Map(pages.map((p) => [p.id, p.title]))
  const assets = new Map(catalog.assets.map((a) => [a.id, a]))
  const nodeNames = new Map(graph.nodes.map((n) => [n.id, n.name]))
  const assetLink = (a) =>
    '[' + safeText(a.asset) + '](catalog/' + a.id + '.json)' + (a.expired ? ' · 已过期' : '')
  function section(parent, depth) {
    for (const entry of hierarchy.entries.filter((e) => e.parent === parent)) {
      const names = entry.nodes.map((id) =>
        assets.has(id) ? assetLink(assets.get(id)) : safeText(nodeNames.get(id)),
      )
      directory.push(
        '[' +
          safeText(titles.get(entry.page)) +
          '](' +
          pagePath(entry.page) +
          ')' +
          (names.length ? ' · ' + names.join(' · ') : ''),
      )
    }
    for (const child of hierarchy.sections.filter((s) => s.parent === parent)) {
      directory.push('#'.repeat(depth) + ' ' + safeText(child.title))
      section(child.id, depth + 1)
    }
  }
  section(null, 3)
  if (hierarchy.unmapped.length)
    directory.push(
      '## 归属待确认',
      ...hierarchy.unmapped.map((id) =>
        assets.has(id) ? assetLink(assets.get(id)) : safeText(nodeNames.get(id)),
      ),
    )
  directory.push('[目录索引](knowledge/hierarchy.json) · [对象与关联](knowledge/ontology.json)')
  for (const a of catalog.assets) {
    const path = 'catalog/' + a.id + '.json'
    files.set(path, serialization(a))
  }
  const clean = (x) => {
    const { search, query, ...item } = x
    return item
  }
  files.set('README.md', directory.join('\n\n') + '\n')
  files.set(
    'knowledge/pages.json',
    serialization(
      pages.map((p) => ({
        ...p,
        facts: p.facts.map(clean),
        inferences: p.inferences.map(clean),
        past: p.past.map(clean),
      })),
    ),
  )
  const unique = new Map(pages.flatMap((p) => [...p.facts, ...p.inferences]).map((x) => [x.id, x]))
  const explanations = pages.map((page) => ({
    topic: page.id,
    revision: page.revision,
    explanation: page.explanation,
    title: page.title,
    items: [...page.facts, ...page.inferences]
      .filter((x) => !x.fact || x.interpreted)
      .map((x) => ({
        claim: x.id,
        entity: x.entity,
        decision: x.decision,
        scope: x.scope,
        prerequisites: x.prerequisites,
        requires: x.requires,
        purposes: x.purposes,
      })),
  }))
  files.set('knowledge/explanations.json', serialization(explanations))
  files.set(
    'knowledge/processes.json',
    serialization([...unique.values()].filter((x) => x.process).map(clean)),
  )
  files.set('knowledge/rules.json', serialization(catalog.rules))
  files.set(
    'index/catalog.json',
    serialization({
      relations: catalog.rules
        .filter((r) => r.ends?.length === 2)
        .flatMap((r) =>
          r.ends.map((side, i) => ({
            asset: side.ref,
            keys: side.keys,
            target: r.ends[1 - i].ref,
            direction: i ? 'reverse-discovery-only' : 'forward',
            rule: r.id,
            claims: r.claims,
          })),
        ),
      terms: pages.flatMap((p) =>
        [...p.facts, ...p.inferences].map((x) => ({
          entity: x.entity,
          claim: x.id,
          topic: p.id,
          names: [x.subject, x.model?.name, ...(x.model?.aliases ?? [])].filter(Boolean),
        })),
      ),
      fields: catalog.assets.flatMap((a) =>
        a.fields.map((f) => ({
          id: f.id,
          path: a.asset + '.' + f.path,
          asset: a.id,
          owner: a.owner,
          claims: f.claims,
        })),
      ),
      pages: pages.map((p) => ({
        id: p.id,
        title: p.title,
        path: pagePath(p.id),
        claims: [...p.facts, ...p.inferences].map((x) => x.id),
      })),
      assets: catalog.assets.map((a) => ({
        ref: a.ref,
        asset: a.asset,
        source: a.owner,
        path: 'catalog/' + a.id + '.json',
      })),
    }),
  )
  files.set(
    'quality/checks.json',
    serialization({
      coverage: catalog.coverage,
      issues: catalog.issues,
      obligations: catalog.obligations,
      limited: view.limited,
      expired: view.expired,
      affected: (view.affected ?? []).map(({ id, state, reason }) => ({ id, state, reason })),
    }),
  )
  files.set('provenance/index.json', serialization(catalog.sources))
  files.set(
    'manifest.json',
    serialization({
      inferences: view.inferences === true,
      quality: view.quality,
      validUntil:
        Number.isFinite(view.nextExpiry) && view.nextExpiry < 8640000000000000
          ? new Date(view.nextExpiry).toISOString()
          : null,
      format: 1,
      indexVersion: 2,
      stage: view.stage,
      sequence: view.sequence,
      unfinished: view.unfinished,
      kb,
      owner,
      coverage: catalog.coverage,
      limited: view.limited,
      expired: view.expired,
      sources: [...new Set(catalog.sources.map((x) => x.owner))],
      protocol: 6,
      release: view.version,
      inputs: catalog.inputs,
      published: view.at,
      exported: new Date().toISOString(),
      snapshot: view.snapshotId,
      notice: '仅限本次可见范围。无法同步后续撤权和失效，请检查时效和风险。',
      files: Object.fromEntries([...files].map(([name, data]) => [name, checksum(data)])),
    }),
  )
  return files
}

// Flat ASCII paths generated above. Only regular files, no user-controlled paths or links.
export async function packWiki(files) {
  const parts = []
  for (const [path, text] of files) {
    check(
      /^[a-zA-Z0-9_./-]+$/.test(path) && !path.startsWith('/') && !path.includes('..') && path.length < 100,
      '无效归档路径',
    )
    const payload = Buffer.from(text),
      header = Buffer.alloc(512)
    const octal = (n, size) => n.toString(8).padStart(size - 1, '0') + '\0'
    header.write(path)
    header.write(
      octal(0o600, 8) +
        octal(0, 8) +
        octal(0, 8) +
        octal(payload.length, 12) +
        octal(Math.floor(Date.now() / 1000), 12),
      100,
    )
    header.fill(32, 148, 156)
    header[156] = 48
    header.write('ustar\x0000', 257)
    header.write(
      octal(
        header.reduce((a, b) => a + b, 0),
        7,
      ) + ' ',
      148,
    )
    parts.push(header, payload, Buffer.alloc((512 - (payload.length % 512)) % 512))
  }
  parts.push(Buffer.alloc(1024))
  return (await compress(Buffer.concat(parts))).toString('base64')
}
