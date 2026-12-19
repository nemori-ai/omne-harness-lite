import type { SessionId } from './identity.ts'
import type { Relation } from './values.ts'

/** Whether a session with this relation came from `origin` by continuity handoffs, however many. */
export function continuesFrom(relation: Relation | undefined, origin: SessionId): boolean {
  if (relation?.kind !== 'handoff') return false
  return relation.origin === origin || (relation.chain?.includes(origin) ?? false)
}

/** One answer of the continuity read; no chain and no evidence, so it tells nothing else about a session. */
export type SessionContinuity = Readonly<{ kind: 'continues' | 'not' | 'unavailable' }>

/**
 * Asks whether `session` of the tenant continues `origin`. A session that is not there, is not the
 * tenant's or came another way answers `not`; a record that cannot be read now answers `unavailable`.
 */
export type SessionContinuitySource = Readonly<{
  read(
    input: Readonly<{ tenant: string; origin: string; session: string }>,
  ): Promise<SessionContinuity>
}>
