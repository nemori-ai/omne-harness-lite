import type { TextOfFile, TextOfFileAnswer } from '@omne-harness/execution-environment-contract'
import { extensionOf, storedTypeOf } from '@omne-harness/file-kind'
import {
  OFFICE_MEDIA_TYPES,
  type EngineAccess,
  type InPlace,
  type InPlaceAnswer,
} from '@omne-harness/media-contract'

/** The largest file read for a search; its engine may take less. */
const SEARCHED_MAX_BYTES = 50 * 1024 * 1024

const typeOf = (name: string): string | undefined => {
  const mediaType = storedTypeOf(extensionOf(name))
  return mediaType !== undefined && OFFICE_MEDIA_TYPES.includes(mediaType) ? mediaType : undefined
}

const SAID: Readonly<Record<Exclude<InPlaceAnswer['kind'], 'text'>, TextOfFileAnswer>> = {
  inconvertible: { kind: 'unreadable' },
  'unknown-type': { kind: 'unknown' },
  failed: { kind: 'notNow' },
}

/** Answers a search with the converter that is in force for its asker. Nothing read this way is kept. */
export function textOfFile(media: Readonly<{ inPlace: InPlace }>): TextOfFile<unknown> {
  return {
    takes: name => (typeOf(name) === undefined ? undefined : SEARCHED_MAX_BYTES),
    async read({ access, name, bytes, signal }) {
      const mediaType = typeOf(name)
      if (mediaType === undefined) return { kind: 'unknown' }
      const asker: EngineAccess = { tenant: access.tenant, principal: access.principal }
      const answer = await media.inPlace.textOf({ access: asker, mediaType, bytes, signal })
      return answer.kind === 'text' ? answer : SAID[answer.kind]
    },
  }
}
