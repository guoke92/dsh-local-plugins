/**
 * 项目、环境和微服务列表只保留下一步日志检索要用的字段。
 */

const PROJECT_LIMIT = 80
const RECENT_LIMIT = 8

/**
 * @param {object} project
 */
function compactProject(project) {
  return {
    projectName: project.project_name,
    projectChName: project.project_ch_name || '',
    projectId: project.project_id,
  }
}

/**
 * @param {object} data
 * @param {string} [query]
 */
export function presentProjects(data, query = '') {
  const needle = String(query ?? '').trim().toLowerCase()
  const org = data?.organization ?? {}
  /** @type {ReturnType<typeof compactProject>[]} */
  const projects = []
  const seen = new Set()
  /**
   * @param {object} project
   */
  function add(project) {
    const id = project?.project_id
    if (!id || !project?.project_name || seen.has(id)) return
    seen.add(id)
    projects.push(compactProject(project))
  }
  /**
   * @param {object[]|undefined} nodes
   */
  function walk(nodes) {
    for (const node of nodes ?? []) {
      for (const project of node.projects ?? []) add(project)
      walk(node.sub_workspaces)
    }
  }
  walk(org.workspaces)
  const matched = needle
    ? projects.filter((item) => `${item.projectName}\n${item.projectChName}\n${item.projectId}`.toLowerCase().includes(needle))
    : projects
  const limited = matched.slice(0, PROJECT_LIMIT)
  const accessed = Array.isArray(data?.last_access_project) ? data.last_access_project : []
  const recent = needle
    ? []
    : accessed.map((project) => compactProject(project)).filter((item) => item.projectId && item.projectName).slice(0, RECENT_LIMIT)
  return {
    ...(recent.length ? { recent } : {}),
    total: matched.length,
    projects: limited,
    ...(matched.length > limited.length ? { truncated: true } : {}),
  }
}

/**
 * @param {object[]|undefined} data
 */
export function presentEnvironments(data) {
  const rows = Array.isArray(data) ? data : []
  return {
    environments: rows.flatMap((row) => (
      row?.name && row?.cluster_name
        ? [{
          env: row.name,
          ...(row.display_name ? { displayName: row.display_name } : {}),
          cluster: row.cluster_name,
          ...(row.production === true ? { production: true } : {}),
        }]
        : []
    )),
  }
}

/**
 * @param {object} data
 */
export function presentServices(data) {
  const items = Array.isArray(data?.items) ? data.items : []
  const services = items.flatMap((item) => (item?.name ? [item.name] : []))
  return { services }
}
