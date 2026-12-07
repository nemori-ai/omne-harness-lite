import type { DrbId } from '@omne-harness/drb-contract'
import type { AdoptedSelection, DrbTxn } from '../txn.ts'

export type AdoptCommand = Readonly<{ key: string; adoption: AdoptedSelection }>
export type AdoptResult =
  | Readonly<{ kind: 'recorded' | 'recalled'; adoption: AdoptedSelection }>
  | Readonly<{ kind: 'taken'; drb: DrbId }>

/** Records what a DRB gave under a key once: the same key answers what it recorded, and another DRB asking it is refused. */
export function adoptSelection(txn: DrbTxn, { key, adoption }: AdoptCommand): AdoptResult {
  const before = txn.adoption(key)
  if (before === null) {
    txn.putAdoption(key, adoption)
    return { kind: 'recorded', adoption }
  }
  return before.drb === adoption.drb
    ? { kind: 'recalled', adoption: before }
    : { kind: 'taken', drb: before.drb }
}
