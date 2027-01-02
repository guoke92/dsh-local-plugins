import { createHash } from 'node:crypto'

// Both collection and projected reads must identify the same physical revision.
export function mysqlGeneration(name, row, meta) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        name,
        row.ENGINE,
        row.CREATE_TIME,
        meta.columns,
        meta.indexes,
        meta.primaryKey,
        meta.foreignKeys,
        meta.details,
        meta.primaryParts,
      ]),
    )
    .digest('hex')
}
