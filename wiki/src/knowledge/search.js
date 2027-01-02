// Search hints are never used to prove that two objects are equivalent.
const aliases = new Map(
  Object.entries({
    conversation: '会话',
    dialog: '会话',
    session: '会话',
    user: '用户',
    account: '账户',
    id: '编号 标识',
    no: '编号',
    org: '组织 机构',
    role: '角色',
    balance: '余额',
    point: '积分',
    points: '积分',
    available: '可用',
    status: '状态',
    creator: '创建人',
    created: '创建',
    amount: '金额',
  }),
)
function normalize(text) {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .normalize('NFKC')
    .toLowerCase()
}
export function searchText(s, assets) {
  const source = [
    s.topic,
    s.subject,
    s.text,
    s.scope,
    s.exceptions,
    s.formula,
    s.grain,
    s.time,
    s.object,
    s.concept?.name,
    s.concept?.attribute,
    s.concept?.area,
    ...assets,
    ...(s.concept?.mappings ?? []).flatMap((x) => x.paths),
    ...(s.aliases ?? []),
  ]
    .filter(Boolean)
    .join(' ')
  const split = normalize(source)
  const hints =
    split
      .match(/[a-z]+/g)
      ?.map((k) => aliases.get(k) ?? '')
      .join('') ?? ''
  return [
    source.toLowerCase(),
    split,
    hints.replaceAll(' ', ''),
    split.replace(/create[d]?[_ ]by/g, '创建人').replace(/未匹配|悬空/g, '孤立'),
  ].join(' ')
}
function terms(text) {
  const out = new Set()
  for (const word of normalize(text).match(/[a-z0-9]+|[\u4e00-\u9fff]+/g) ?? []) {
    if (/^[a-z0-9]/.test(word) || word.length === 1) out.add(word)
    else for (let i = 1; i < word.length; i++) out.add(word.slice(i - 1, i + 1))
  }
  return [...out]
}
export function ranking(claims, query) {
  const words = terms(
    query.replace(/请问|请帮我|我想知道|如何|是否|哪个|什么|怎么|有哪些|有多少|有没有|的|吗|呢|是什么/g, ' '),
  )
  const ranked = new Map()
  if (!words.length) return ranked
  for (const c of claims) {
    const x = [
      c.search ?? searchText(c.statement, []),
      c.statement.scope,
      ...c.modulePath ?? [],
      c.lead?.text,
      ...(c.paragraphs ?? []).filter((p) => p.claims.includes(c.id)).map((p) => p.text),
      c.guidance?.limits,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    const title = c.pageTitle ?? c.statement.topic
    const known = new Set(terms(x + ' ' + title))
    const hits = words.filter((w) => known.has(w))
    const weight = (w) => (w.length === 1 ? 0.25 : 1)
    const sum = (xs) => xs.reduce((n, w) => n + weight(w), 0)
    const ratio = sum(hits) / sum(words)
    if (!hits.length || ratio < 0.45 || (words.length > 2 && hits.length < 2)) continue
    const direct = x.includes(query.toLowerCase()) ? 2 : 0
    ranked.set(
      c.id,
      ratio + direct + 0.2 * hits.filter((w) => title.includes(w)).length - (c.expired ? 1 : 0),
    )
  }
  return ranked
}
// Keep the conversational tool bounded. The panel and explicit page requests
// retain the complete reviewed fragments and provenance.
export function excerpts(result, args) {
  const first = Math.max(0, args.offset ?? 0)
  const selected = args.page ? result.pages.filter((p) => p.id === args.page) : result.pages
  const all = selected.flatMap((p) => [...p.facts, ...p.inferences].map((x) => [p, x]))
  const pages = new Map()
  let bytes = 0,
    count = 0
  for (const [p, x] of all.slice(first, first + 24)) {
    const item = args.page
      ? x
      : {
          id: x.id,
          owner: x.owner,
          section: x.section,
          nature: x.nature,
          text: x.text,
          scope: x.scope,
          guidance: x.guidance,
          usage: x.usage,
          exceptions: x.exceptions,
          grain: x.grain,
          unit: x.unit,
          formula: x.formula,
          time: x.time,
          observedAt: x.observedAt,
          expires: x.expires,
          refs: x.refs,
          query: x.query,
          alternative: x.alternative,
          falsifier: x.falsifier,
        }
    bytes += Buffer.byteLength(JSON.stringify(item))
    if (bytes > 18000 && count) break
    const page = pages.get(p.id) ?? {
      id: p.id,
      title: p.title,
      revision: p.revision,
      facts: [],
      inferences: [],
      edges: [],
      related: p.related,
      ...(args.page && first === 0 ? { lead: p.lead, paragraphs: p.paragraphs } : {}),
    }
    page[x.nature === 'inferred' ? 'inferences' : 'facts'].push(item)
    page.edges.push(...p.edges.filter((e) => e.claim === x.id))
    pages.set(p.id, page)
    count++
  }
  return {
    ...result,
    instruction: '检索片段可能缺少适用条件。编写查询前按主题查 query_context，核验相关 schema 和全部分页。',
    overview: first === 0 && !args.query && !args.page ? result.overview?.slice(0, 4) : undefined,
    overviewTotal: result.overview?.length,
    pages: [...pages.values()],
    relations: result.relations.slice(0, 4).map((p) => ({ id: p.id, title: p.title })),
    total: all.length,
    next: first + count < all.length ? first + count : null,
  }
}
