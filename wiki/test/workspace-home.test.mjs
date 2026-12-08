import { test } from 'node:test'
import assert from 'node:assert/strict'
import { access } from 'node:fs/promises'
import { sep } from 'node:path'

test('workspaceHome prepares a directory outside the current project', async () => {
  const { ensureWikiWorkspaceDir, wikiWorkspaceDir } = await import('../src/workspace-home.js')
  const { dispatchWiki } = await import('../src/panel.js')
  const path = await ensureWikiWorkspaceDir()
  assert.equal(path, wikiWorkspaceDir())
  assert.ok(path.endsWith(`${sep}.dsh${sep}wiki-workspace`))
  await access(path)
  const listed = await dispatchWiki({}, { op: 'workspaceHome' })
  assert.equal(listed.path, path)
})
