import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseProgressLine, progressLine } from '../src/progress-line.js'

const clientSrc = readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
const clientStart = clientSrc.indexOf('    function parseProgressLine(')
const clientEnd = clientSrc.indexOf('    function taskFromJobRow(')
const parseClient = new Function(`${clientSrc.slice(clientStart, clientEnd)}; return parseProgressLine`)()

test('the progress line carries the facts the panel draws, and the client parser matches', () => {
  const samples = [
    { phase: 'start' },
    { phase: 'l0', message: 'L0 collect', done: 1, total: 2 },
    { phase: 'extract', message: 'rule extract scaffold', datasourceId: 3, materialId: 'raw_a' },
    { phase: 'project', message: 'technical projection', done: 2, total: 5 },
  ]
  for (const sample of samples) {
    const line = progressLine(sample)
    const parsed = parseProgressLine(line)
    assert.equal(parsed.phase, sample.phase)
    assert.equal(parsed.message, sample.message ?? '')
    assert.equal(parsed.done, sample.total ? sample.done : 0)
    assert.equal(parsed.total, sample.total || 0)
    assert.equal(parsed.datasourceId, sample.datasourceId)
    assert.equal(parsed.materialId, sample.materialId)
    assert.deepEqual(parseClient(line), parsed)
  }
  assert.equal(progressLine({ phase: 'l0', done: 0, total: 0 }), 'l0')
  assert.equal(parseProgressLine('').phase, '')
})
