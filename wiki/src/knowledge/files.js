import { lstat, realpath, readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { check } from '@local/contracts'
import { digest } from './database.js'
import { redact } from './evidence.js'

const selected = {
  doc: /\.(md|mdx|txt|rst|adoc|csv)$/i,
  code: /\.(?:[mc]?[tj]sx?|sql|java|kt|py|go|rs|scala|cs|php|rb|c|cpp|h|vue|swift|proto)$/i,
}
export async function fileRoot(dir) {
  check(typeof dir === 'string' && isAbsolute(dir) && dir !== '/', 'select an absolute directory')
  const root = await realpath(dir)
  check(root !== '/' && (await lstat(root)).isDirectory(), 'select a directory')
  return root
}
export async function listFiles(binding) {
  const files = [],
    skipped = []
  async function walk(dir) {
    for (const d of await readdir(dir, { withFileTypes: true })) {
      const file = join(dir, d.name)
      if (
        d.name.startsWith('.') ||
        d.isSymbolicLink() ||
        ['node_modules', 'vendor', 'dist', 'target', 'build'].includes(d.name)
      )
        continue
      if (d.isDirectory()) await walk(file)
      else if (d.isFile() && selected[binding.type].test(d.name)) files.push(relative(binding.root, file))
      else skipped.push(relative(binding.root, file))
    }
  }
  await walk(binding.root)
  return { assets: files.sort(), skipped }
}
export async function inspectFile(binding, path) {
  const file = join(binding.root, path)
  check(file.startsWith(binding.root + sep) && (await realpath(file)) === file, 'outside binding')
  const stat = await lstat(file)
  check(stat.isFile() && stat.size <= 2_000_000, 'unsupported or oversized file')
  const raw = await readFile(file, 'utf8')
  check(!raw.includes('\0'), 'binary file')
  const lines = redact(raw).split(/\r?\n/)
  check(
    lines.every((line) => line.length <= 12000),
    'oversized line, split file before import',
  )
  return {
    kind: 'file',
    contentHash: digest(raw),
    lines: lines.length,
    fragments: lines.flatMap((_, i) => {
      if (i % 40 !== 0) return []
      return [{ start: i + 1, end: Math.min(i + 40, lines.length), text: lines.slice(i, i + 40).join('\n') }]
    }),
  }
}
