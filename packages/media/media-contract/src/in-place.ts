import type { EngineAccess } from './engine.ts'
import type { PreprocessFailure } from './representation.ts'
import type { InconvertibleReason } from './values.ts'

export type InPlaceAnswer =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'inconvertible'; reason?: InconvertibleReason }>
  /** No converter is in force for this type, or its engine does not work in place. */
  | Readonly<{ kind: 'unknown-type' }>
  | Readonly<{ kind: 'failed'; reason: PreprocessFailure }>

export interface InPlace {
  /** The text in bytes that are no medium, by the converter in force for the tenant. Nothing is kept of it. */
  textOf(input: {
    access: EngineAccess
    mediaType: string
    bytes: Uint8Array
    signal: AbortSignal
  }): Promise<InPlaceAnswer>
}
