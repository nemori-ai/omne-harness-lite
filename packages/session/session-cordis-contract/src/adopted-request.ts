import type { Access } from '@omne-harness/legal-identity'
import type { Adoption, DurableEvidence, SessionId } from '@omne-harness/session-contract'

export type SessionAdoptedRequest = Readonly<{
  order: string
  execution: string
  reference: string
  fixed: DurableEvidence
  coverage: DurableEvidence | null
  schema: Adoption
  record: unknown
}>

export type SessionAdoptedRequestRead =
  | Readonly<{ kind: 'value'; value: SessionAdoptedRequest | null }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** The form the request adopted for a model call took for one block of one of its messages: the medium, another
 * form of it, its words, or a note in its place. */
export type SessionRequestChoice = Readonly<{
  message: string
  block: string
  choice: 'original' | 'derived' | 'transcript' | 'slice-note' | 'media-note' | 'heard-note'
  mediaType: string | null
}>

export type SessionRequestChoicesRead =
  | Readonly<{ kind: 'value'; value: readonly SessionRequestChoice[] | null }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export interface SessionAdoptedRequests<P> {
  /** The request adopted for the model call `reference` names while the record holds it; else the latest. With
   * `inherited`, the request a forked session continues: adopted in the session it was forked from, still held. */
  readAdoptedRequest(
    input: Readonly<{
      access: Access<P>
      session: SessionId
      reference?: string
      inherited?: true
    }>,
  ): Promise<SessionAdoptedRequestRead>
  /** The representation choices of the request adopted for the model call; null when none was recorded. */
  readRequestChoices(
    input: Readonly<{ access: Access<P>; session: SessionId; reference: string }>,
  ): Promise<SessionRequestChoicesRead>
}

export type SessionContentRead<T> =
  | Readonly<{ kind: 'value'; value: T }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** Texts the records of a tenant share, each kept once under the digest of its content: `read` gives null when none is kept. */
export interface SessionRequestContents<P> {
  keep(
    input: Readonly<{ access: Access<P>; session: SessionId; text: string }>,
  ): Promise<SessionContentRead<string>>
  read(
    input: Readonly<{ access: Access<P>; session: SessionId; digest: string }>,
  ): Promise<SessionContentRead<string | null>>
}
