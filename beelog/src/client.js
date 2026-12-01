/**
 * Beelog 检索 HTTP。调用方传入 fetch，测试不访问网络。
 */

/**
 * @param {string} message
 * @param {string} token
 */
export function redactSecret(message, token) {
  let text = String(message)
  if (token) text = text.split(token).join('[token]')
  return text.replace(/token=[^;\s]+/g, 'token=[token]')
}

/**
 * @param {object} options
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string|URL} options.url
 * @param {string} options.token
 * @param {string} options.label
 * @param {'GET'|'POST'} [options.method]
 * @param {object} [options.body]
 * @param {AbortSignal} [options.signal]
 */
export async function requestJson(options) {
  if (!options.token) throw new Error('beelog token is not configured')
  const fetchImpl = options.fetchImpl ?? fetch
  const label = options.label
  let response
  try {
    response = await fetchImpl(options.url, {
      method: options.method || 'GET',
      redirect: 'error',
      signal: options.signal,
      headers: {
        accept: 'application/json',
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        cookie: `locale=zh-CN; token=${options.token}`,
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    })
  } catch (err) {
    throw new Error(`${label} failed: ${redactSecret(err?.message ?? err, options.token)}`)
  }
  const text = await response.text()
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (!response.ok) {
    const detail = parsed?.message || text.slice(0, 200)
    throw new Error(`${label} failed (${response.status}): ${redactSecret(detail, options.token)}`)
  }
  if (parsed && typeof parsed.code === 'number' && parsed.code !== 0 && parsed.code !== 200) {
    throw new Error(`${label} failed: ${redactSecret(String(parsed.message ?? parsed.code), options.token)}`)
  }
  return parsed?.data ?? parsed
}

/**
 * @param {object} options
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} options.baseURL
 * @param {string} options.tenantId
 * @param {string} options.project
 * @param {string} options.token
 * @param {object} options.body
 * @param {AbortSignal} [options.signal]
 */
export async function postSearch(options) {
  const url = new URL(`${options.baseURL}/beelog/api/v1/tenants/${encodeURIComponent(options.tenantId)}/applications/search`)
  url.searchParams.set('project', options.project)
  return requestJson({
    fetchImpl: options.fetchImpl,
    url,
    token: options.token,
    label: 'beelog search',
    method: 'POST',
    body: options.body,
    signal: options.signal,
  })
}
