import { placeOf, type Keeps } from '@omne-harness/drb-contract'
import type { DrbTxn } from '../txn.ts'

/** Keeps the places for reading only that leave, with where they were as far as it was ever told, and forgets those that may be written again. */
export function keep(txn: DrbTxn, keeps: readonly Keeps[]): null {
  for (const { consumers, put, drop } of keeps)
    for (const consumer of consumers) {
      const before = put.length === 0 ? [] : txn.kept(consumer)
      for (const each of put) {
        const place = placeOf(each.ref)
        const known = before.find(({ ref }) => placeOf(ref) === place)?.directory ?? null
        txn.putKept(consumer, { ...each, directory: each.directory ?? known })
      }
      for (const ref of drop) txn.dropKept(consumer, placeOf(ref))
    }
  return null
}
