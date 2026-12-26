import { commandTextBytes } from '@omne-harness/sql-contract'

/** Rows in their order, split so that the payloads of one batch stay within the budget. */
export function contentBatches<R extends Readonly<{ payload: string }>>(
  rows: readonly R[],
  budget: number,
): readonly (readonly R[])[] {
  const out: R[][] = []
  let size = 0
  for (const row of rows) {
    const bytes = commandTextBytes(row.payload)
    const batch = out[out.length - 1]
    if (batch === undefined || size + bytes > budget) {
      out.push([row])
      size = bytes
    } else {
      batch.push(row)
      size += bytes
    }
  }
  return out
}
