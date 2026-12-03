import type { Custody, PutFailure } from '@omne-harness/media-contract'
import type { ModelProductStore, ProductStoreFailure } from '@omne-harness/model-contract/provider'

const REFUSAL: Readonly<Record<PutFailure['kind'], ProductStoreFailure>> = {
  'too-large': { kind: 'refused', reason: 'too-large' },
  'over-budget': { kind: 'refused', reason: 'storage-budget' },
  'unsupported-type': { kind: 'refused', reason: 'media-type' },
  'type-mismatch': { kind: 'refused', reason: 'media-type' },
}

/** Stores for Model what a generation made: custody takes it and holds it for the call's consumer in one step. */
export function createModelProductStore<P>(
  custody: () => Pick<Custody, 'put'> | undefined,
): ModelProductStore<P> {
  return {
    async store({ tenant, holder, mediaType, bytes }) {
      const media = custody()
      if (media === undefined)
        return { failure: { kind: 'unavailable', diagnostic: 'media-absent' } }
      async function* whole() {
        yield bytes
      }
      const stored = await media.put({ tenant, mediaType, bytes: whole(), holder })
      if ('ok' in stored) return stored
      const { failure } = stored
      if (failure.kind === 'unavailable')
        return { failure: { kind: 'unavailable', diagnostic: failure.dependency } }
      if (failure.kind === 'outcome-unknown')
        return { failure: { kind: 'unavailable', diagnostic: 'outcome-unknown' } }
      return { failure: REFUSAL[failure.kind] }
    },
  }
}
