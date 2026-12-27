import { z } from 'zod'
import type { ScheduleResultCarrier } from './executor.ts'
import type { ScheduleJobId } from './history.ts'
import type { ScheduleAuthor } from './views.ts'
import {
  ScheduleNoticeStateSchema,
  type ScheduleNoticeAnswer,
  type ScheduleNoticeStanding,
} from './notices.ts'
import {
  ScheduleInstantSchema,
  ScheduleRefSchema as ref,
  type ScheduleId,
  type ScheduleInstant,
  type ScheduleOwner,
} from './values.ts'

/** What a concluded Job of agent work delivers besides its execution, each its own fact: the publication, the return to its master, the archive. */
export const ScheduleDeliveryItemSchema = z.enum(['publication', 'return', 'archive'])
export type ScheduleDeliveryItem = z.infer<typeof ScheduleDeliveryItemSchema>

/** The result one delivery carries: its own identity, and the series and the time of the period it is one of. */
export const ScheduleDeliveryResultSchema = z.strictObject({
  ref,
  seriesId: ref.nullable(),
  scheduledAt: ScheduleInstantSchema.nullable(),
})
export type ScheduleDeliveryResult = z.infer<typeof ScheduleDeliveryResultSchema>

/** One delivery of a Job and how far it got, under its own operation key; how the work itself ended is not read from here. */
export const ScheduleJobDeliverySchema = z.strictObject({
  item: ScheduleDeliveryItemSchema,
  state: ScheduleNoticeStateSchema,
  at: ScheduleInstantSchema,
  operationKey: ref,
  target: ref.nullable(),
  result: ScheduleDeliveryResultSchema,
  ref: ref.nullable(),
  refusal: ref.nullable(),
})
export type ScheduleJobDelivery = z.infer<typeof ScheduleJobDeliverySchema>

/** Where the content of one period is read: the Job, whose detail names the session it ran in and what its goal delivered there. */
export type ScheduleDeliveryContent = Readonly<{
  kind: 'job'
  jobId: ScheduleJobId
  executionRef: string | null
}>

/** One delivery as its carrier is handed it. `target`: the master session of a return, the target of an archive, none for a publication. `author`: who made the schedule, null for a Job of none. `asked`: what the work was to be done for, in the words it was arranged with; null for a program. */
export type ScheduleDelivery = Readonly<{
  owner: ScheduleOwner
  author: ScheduleAuthor | null
  jobId: ScheduleJobId
  scheduleId: ScheduleId | null
  label: string | null
  asked: string | null
  item: ScheduleDeliveryItem
  carrier: ScheduleResultCarrier
  target: string | null
  operationKey: string
  outcome: 'succeeded' | 'failed' | 'cancelled'
  reason: string | null
  executionRef: string | null
  result: ScheduleDeliveryResult
  content: ScheduleDeliveryContent
  at: ScheduleInstant
}>

/** A carrier of deliveries: handing the same operation key again answers the same, and an unknown answer is asked about first. */
export interface ScheduleDeliveryCarrier {
  hand(delivery: ScheduleDelivery): Promise<ScheduleNoticeAnswer>
  query(delivery: ScheduleDelivery): Promise<ScheduleNoticeStanding>
}

export type ScheduleDeliveryPlan = Readonly<{
  item: ScheduleDeliveryItem
  carrier: ScheduleResultCarrier
  target: string | null
}>
