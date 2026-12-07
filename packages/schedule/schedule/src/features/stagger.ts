import { createHash } from 'node:crypto'
import { Temporal } from '@js-temporal/polyfill'
import type {
  ScheduleCandidate,
  ScheduleInstant,
  ScheduleSubscription,
} from '@omne-harness/schedule-contract'

/** The offset of one subscription in [0, window): SHA-256 of the feature, the schedule and the policy version, its first 8 bytes modulo the window. */
export function staggerOffsetMs(
  input: Readonly<{ feature: string; scheduleId: string; policyVersion: string; windowMs: number }>,
): number {
  if (input.windowMs <= 0) return 0
  const digest = createHash('sha256')
    .update(JSON.stringify([input.feature, input.scheduleId, input.policyVersion]), 'utf8')
    .digest()
  return Number(digest.readBigUInt64BE(0) % BigInt(input.windowMs))
}

/** When a candidate is due: its scheduled time plus the offset. The slot stays the scheduled time. */
export function candidateDueAt(candidate: ScheduleCandidate, offsetMs: number): ScheduleInstant {
  if (offsetMs === 0) return candidate.scheduledAt
  return Temporal.Instant.from(candidate.scheduledAt)
    .add({ milliseconds: offsetMs })
    .toString({ fractionalSecondDigits: 3 }) as ScheduleInstant
}

/** A candidate of a schedule a subscription made, with its due time; with no offset its due time stays null. */
export function withDueAt(
  candidate: ScheduleCandidate,
  subscription: ScheduleSubscription | null,
): ScheduleCandidate {
  const offset = subscription?.staggerOffsetMs ?? 0
  return offset === 0 ? candidate : { ...candidate, dueAt: candidateDueAt(candidate, offset) }
}

/** When a slot is due: its due time when staggered, else its scheduled time. Its slot key stays the scheduled time. */
export function dueOf(candidate: ScheduleCandidate): ScheduleInstant {
  return candidate.dueAt ?? candidate.scheduledAt
}

/** The original times missed while nobody watched until `through`: those due before it. One schedule has one offset,
 * so that is the original times before `through` less the offset of its slot. */
export function missedBefore(through: ScheduleInstant, slot: ScheduleCandidate): ScheduleInstant {
  const lead = Date.parse(dueOf(slot)) - Date.parse(slot.scheduledAt)
  return lead === 0
    ? through
    : (new Date(Date.parse(through) - lead).toISOString() as ScheduleInstant)
}
