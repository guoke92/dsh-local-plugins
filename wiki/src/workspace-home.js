/**
 * 知识库专属工作区目录。建在用户主目录下，不跟插件源码或当前项目走。
 */
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function wikiWorkspaceDir() {
  return join(homedir(), '.dsh', 'wiki-workspace')
}

export async function ensureWikiWorkspaceDir() {
  const path = wikiWorkspaceDir()
  await mkdir(path, { recursive: true })
  return path
}
