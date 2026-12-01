import type { Instant, Marks, SendIdentity } from './values.ts'

export type SnoozeDecision =
  | Readonly<{ kind: 'apply'; marks: Marks }>
  | Readonly<{ kind: 'recalled' }>
  | Readonly<{ kind: 'refused'; reason: 'invalid-request' | 'restore-first' }>
  | Readonly<{ kind: 'refused'; reason: 'superseded'; by: SendIdentity }>

/** Remind me later of one notification: a later instant, or null to take it back now. */
export function decideSnooze(marks: Marks, until: Instant | null, now: Instant): SnoozeDecision {
  if (until !== null && until <= now) return { kind: 'refused', reason: 'invalid-request' }
  if (marks.supersededBy !== null)
    return { kind: 'refused', reason: 'superseded', by: marks.supersededBy }
  if (marks.resolved !== null && until !== null) return { kind: 'refused', reason: 'restore-first' }
  if (until === marks.snoozedUntil) return { kind: 'recalled' }
  return { kind: 'apply', marks: { ...marks, snoozedUntil: until } }
}
