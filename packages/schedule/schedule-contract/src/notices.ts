import { z } from 'zod'
import type { ScheduleJobId } from './history.ts'
import {
  ScheduleInstantSchema,
  ScheduleRefSchema as ref,
  type ScheduleId,
  type ScheduleInstant,
  type ScheduleOwner,
} from './values.ts'
import type { ScheduleReminderContentSchema } from './work.ts'

/** What can happen to a Job that is told once: the five events of its work, a reminder coming due, and its result published to an audience that asked to be told. */
export const ScheduleNoticeEventSchema = z.enum([
  'started',
  'succeeded',
  'failed',
  'cancelled',
  'blocked',
  'due',
  'result.notify',
  'result.inbox',
])
export type ScheduleNoticeEvent = z.infer<typeof ScheduleNoticeEventSchema>

export const ScheduleNoticeStateSchema = z.enum(['pending', 'unknown', 'handed', 'refused'])
export type ScheduleNoticeState = z.infer<typeof ScheduleNoticeStateSchema>

/** One event of a Job and whether it was handed over; how the work itself ended is not read from here. */
export const ScheduleJobNoticeSchema = z.strictObject({
  event: ScheduleNoticeEventSchema,
  state: ScheduleNoticeStateSchema,
  at: ScheduleInstantSchema,
  ref: ref.nullable(),
  refusal: ref.nullable(),
})
export type ScheduleJobNotice = z.infer<typeof ScheduleJobNoticeSchema>

export type ScheduleNotice = Readonly<{
  owner: ScheduleOwner
  jobId: ScheduleJobId
  scheduleId: ScheduleId | null
  label: string | null
  event: ScheduleNoticeEvent
  at: ScheduleInstant
  reason: string | null
  content: z.infer<typeof ScheduleReminderContentSchema> | null
  /** The session the work belongs to: the one it runs in, else the one it returns to, else the one its author wrote it in. */
  session: string | null
}>

export type ScheduleNoticeAnswer =
  | Readonly<{ kind: 'taken'; ref: string }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' | 'unknown' }>

export type ScheduleNoticeStanding =
  | Readonly<{ kind: 'taken'; ref: string }>
  | Readonly<{ kind: 'absent' | 'unknown' }>

/** Whoever tells people: handing the same notice again answers the same, and an unknown answer is asked about first. */
export interface ScheduleNoticeSink {
  hand(notice: ScheduleNotice): Promise<ScheduleNoticeAnswer>
  query(notice: ScheduleNotice): Promise<ScheduleNoticeStanding>
}
