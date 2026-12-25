import type { Outcome } from '@omne-harness/operation-result'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionFailure } from './faces.ts'
import type { SessionId } from './identity.ts'
import type { WorkSnapshot } from './values.ts'

/** One line of work: a session and every session that took its work over by continuity handoff. It is not a session id. */
export type SessionLineId = string & { readonly __sessionLine: unique symbol }

export const ownLine = (session: SessionId): SessionLineId => session as string as SessionLineId

export const lineOf = (
  snapshot: Readonly<{ session: SessionId; line?: SessionLineId }>,
): SessionLineId => snapshot.line ?? ownLine(snapshot.session)

/** `segments` ends with the head, the session that goes on with the work. `created`: it is there already. */
export type SessionLine = Readonly<{
  kind: 'line'
  line: SessionLineId
  segments: readonly SessionId[]
  created: boolean
}>
export type SessionLineRead =
  | SessionLine
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'unavailable' }>

export type SessionLineSource = Readonly<{
  read(input: Readonly<{ tenant: TenantId; session: SessionId }>): Promise<SessionLineRead>
}>

export const headOf = ({ segments }: SessionLine): SessionId => {
  const head = segments.at(-1)
  if (head === undefined) throw new TypeError('a line has at least one session')
  return head
}

export const isHead = (snapshot: Pick<WorkSnapshot, 'continuedBy'>): boolean =>
  snapshot.continuedBy === undefined

const NOT_THERE = new Set<SessionFailure['kind']>(['denied', 'not-found'])
const ahead = (session: SessionId): Readonly<{ failure: SessionFailure }> => ({
  failure: {
    kind: 'unavailable',
    owner: '@omne-harness/session-contract',
    diagnostic: `the session that goes on with this work is not created yet: ${session}`,
  },
})

/** Sends to the session addressed, and on to each that continues it until one takes the input or knows it already. */
// It begins at the address: a head that was looked up would take a second copy of an input whose answer was lost.
export async function sendAlongLine<T>(
  address: SessionId,
  send: (session: SessionId) => Promise<Outcome<T, SessionFailure>>,
): Promise<Outcome<T, SessionFailure>> {
  for (let session = address; ;) {
    const answer = await send(session)
    if ('ok' in answer) return answer
    const { failure } = answer
    if (failure.kind !== 'continued')
      return session !== address && NOT_THERE.has(failure.kind) ? ahead(session) : answer
    session = failure.successor
  }
}
