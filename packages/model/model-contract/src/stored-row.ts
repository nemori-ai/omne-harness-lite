import type { ModelFailure } from './result.ts'

const STORED_ROW = 'stored-row'

/** A stored row that is there and does not read as what was written: a fact, not a store that cannot answer now. */
export function unreadableRow(reason: string): ModelFailure {
  return { kind: 'invalid', field: STORED_ROW, reason }
}

export function isUnreadable(failure: ModelFailure): boolean {
  return failure.kind === 'invalid' && failure.field === STORED_ROW
}
