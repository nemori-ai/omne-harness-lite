import type { AssetLayerSource } from './layers.ts'
import type { TenantLayerStore } from './management.ts'

const ABSENT = Object.freeze({ kind: 'absent' as const })
const NOT_FOUND = Object.freeze({ kind: 'not-found' as const })
const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })
const answer =
  <T>(value: T) =>
  (): Promise<T> =>
    Promise.resolve(value)

/** The store of a tenant that never kept an asset. It holds nothing, which is known; a write is for the store that is made for it. */
export function emptyLayerStore(layers: readonly AssetLayerSource[]): TenantLayerStore {
  return Object.freeze({
    list: answer({ kind: 'page', items: [], next: null, completeness: 'complete' } as const),
    held: answer(ABSENT),
    files: answer(ABSENT),
    version: answer(ABSENT),
    holding: answer(ABSENT),
    change: answer(UNAVAILABLE),
    recall: answer(NOT_FOUND),
    recallPublication: answer(NOT_FOUND),
    recallById: answer(NOT_FOUND),
    uploads: Object.freeze({
      begin: answer(UNAVAILABLE),
      resume: answer(ABSENT),
      append: answer(ABSENT),
      reader: answer(ABSENT),
      discard: answer(undefined),
    }),
    layers,
  })
}
