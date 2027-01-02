import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readCut, profileMongo } from '../src/knowledge/cut-reader.js'

// Synthetic populations preserve the test9 aggregate denominators, never customer values.
export function* movements() {
  for (let id = 0; id < 13753; id++) {
    const size = id === 0 ? 962 : id <= 5020 ? 4 + Number(id <= 2439) : 1
    for (let i = 0; i < size; i++) yield { id, seq: i, delta: 1, total: i + Number(id < 3 && i > 0) }
  }
}
test('test9 accounting baseline preserves fanout, incomparable and exceptional rows', async () => {
  const rows = [...movements()]
  assert.equal(rows.length, 32213)
  const result = await readCut(
    { metadata: () => ({}), scan: () => rows },
    { op: 'balance', fields: ['id', 'seq', 'delta', 'total'], scale: 0 },
    new AbortController().signal,
  )
  assert.deepEqual(result, { kind: 'balance', rows: 32213, checked: 18460, unknown: 13753, violations: 3 })
})
test('test9 wide collection baseline retains rare paths after sampling', async () => {
  const p = await profileMongo(
    async (r) =>
      r.op === 'metadata'
        ? { columns: [] }
        : (function* () {
            for (let i = 0; i < 7635; i++)
              yield {
                id: i,
                parts: [{ t: i }],
                ...(i === 7000
                  ? Object.fromEntries(Array.from({ length: 779 }, (_, i) => ['extra' + i, null]))
                  : {}),
              }
          })(),
    'synthetic',
    { sample: 20 },
  )
  assert.equal(p.fields.length, 782)
  assert.equal(p.fields.find((f) => f.path === 'extra778').missing, 7634)
})
