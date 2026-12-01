/**
 * Beelog 检索体与给模型的命中摘要。
 * query 按 Elasticsearch query_string 传递，也就是 Kibana 的 Lucene 语法。
 */

const MAX_SIZE = 50
const DEFAULT_SIZE = 20
const DEFAULT_WINDOW_MS = 30 * 60 * 1000
const MAX_MESSAGE = 1200
const HIGHLIGHT = /@\/beecloud-highlighted-(?:start|end)-field@/g

/**
 * @param {string|undefined} query
 * @returns {string}
 */
export function buildQueryString(query) {
  const text = String(query ?? '').trim()
  if (!text) throw new Error('query is empty')
  return text
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 */
function clampInt(value, fallback, min, max) {
  const number = value == null || value === '' ? fallback : Number(value)
  if (!Number.isInteger(number)) throw new Error('size must be an integer')
  return Math.min(max, Math.max(min, number))
}

/**
 * @param {string|undefined} value
 * @param {number} fallbackMs
 */
function instant(value, fallbackMs) {
  if (value == null || value === '') return new Date(fallbackMs).toISOString()
  const parsed = Date.parse(String(value))
  if (Number.isNaN(parsed)) throw new Error(`invalid time ${value}`)
  return new Date(parsed).toISOString()
}

/**
 * @param {object} input
 * @param {{cluster: string, env: string, envInstance: string}} defaults
 * @param {number} [now]
 */
export function buildSearchBody(input, defaults, now = Date.now()) {
  const size = clampInt(input.size, DEFAULT_SIZE, 1, MAX_SIZE)
  const lte = instant(input.lte, now)
  const gte = instant(input.gte, Date.parse(lte) - DEFAULT_WINDOW_MS)
  if (Date.parse(gte) > Date.parse(lte)) throw new Error('gte is after lte')
  const order = input.order === 'asc'
  /** @type {Record<string, unknown>} */
  const body = {
    search_type: 'devops',
    cluster: input.cluster || defaults.cluster,
    env: input.env || defaults.env,
    env_instance: input.envInstance || defaults.envInstance,
    time_range: { format: 'strict_date_optional_time', gte, lte },
    size,
    order,
  }
  const text = String(input.query ?? '').trim()
  const service = String(input.service ?? '').trim()
  if (!text && !service && !input.excludeId) throw new Error('query or service is required')
  if (text) body.query_string = buildQueryString(text)
  if (service) body.must = [{ key: 'service', value: service, operator: 'is' }]
  if (Array.isArray(input.searchAfter)) body.search_after = input.searchAfter
  if (input.excludeId) body.must_not = [{ key: '_id', value: String(input.excludeId), operator: 'is not' }]
  return body
}

/**
 * @param {object} hit
 * @param {number} [maxMessage]
 */
export function presentHit(hit, maxMessage = MAX_MESSAGE) {
  const source = hit?._source ?? {}
  let message = String(source.message ?? '').replace(HIGHLIGHT, '')
  let truncated = false
  if (message.length > maxMessage) {
    message = message.slice(0, maxMessage)
    truncated = true
  }
  return {
    id: hit?._id,
    timestamp: source['@timestamp'],
    service: source.service,
    env: source.env,
    hostname: source.hostname,
    logPath: source.logPath,
    message,
    ...(truncated ? { truncated: true } : {}),
    sort: hit?.sort,
  }
}

/**
 * @param {object} data
 * @param {number} size
 */
export function presentSearch(data, size) {
  const raw = Array.isArray(data?.hits?.hits) ? data.hits.hits : []
  const hits = raw.slice(0, size).map((hit) => presentHit(hit))
  const total = data?.hits?.total?.value ?? hits.length
  const last = hits.at(-1)
  return {
    took: data?.took,
    total,
    relation: data?.hits?.total?.relation ?? 'eq',
    returned: hits.length,
    hits,
    ...(hits.length === size && total > hits.length && Array.isArray(last?.sort) ? { nextSearchAfter: last.sort } : {}),
  }
}
