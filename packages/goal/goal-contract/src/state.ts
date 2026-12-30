import { z } from 'zod'
import { ExitIdSchema, MetricIdSchema } from './body.ts'

export const AttendanceSchema = z.enum(['attended', 'unattended'])
/** Whether a person is in the session: it decides who owns the goal and what the evidence may be. */
export type Attendance = z.infer<typeof AttendanceSchema>

const count = z.int().nonnegative()
export const GapSchema = z.strictObject({
  open: count,
  remaining: z.record(MetricIdSchema, z.number().nonnegative()),
})
export type Gap = z.infer<typeof GapSchema>

export const SPENT_UNITS = ['rounds', 'examinations'] as const
export type SpentUnit = (typeof SPENT_UNITS)[number]

/** What stopped the rounds of a goal for good. `kept-breaking`: they broke off too often in a row; the others are failures only a person can mend. */
export const BrokeSchema = z.enum([
  'kept-breaking',
  'unit-paused',
  'cannot-fit',
  'handoffs-spent',
  'model-refused',
  'extension-stop',
])
export type Broke = z.infer<typeof BrokeSchema>

export const PauseSchema = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('person') }),
  z.strictObject({
    by: z.literal('verdict'),
    row: z.union([
      z.literal(3),
      z.literal(5),
      z.literal(6),
      z.literal(7),
      z.literal(8),
      z.literal(9),
    ]),
    exit: ExitIdSchema.nullable(),
    spent: z.enum(SPENT_UNITS).optional(),
    idle: z.literal(true).optional(),
    broke: BrokeSchema.optional(),
  }),
])
/** Why a goal is paused: the person paused it, or a verdict handed it to the person. `row` is the cause as kept goals and clients know it: 3 the budget is used up (`spent` says of what), 5 an exit of the person, 6 a dead end, 7 a stall (`idle`: the last check read what the one before had read), 8 a judge that did not answer, 9 rounds that broke off for good (`broke` says how; a goal kept from before it was told has none). */
export type Pause = z.infer<typeof PauseSchema>

export const GoalOutcomeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('achieved') }),
  z.strictObject({
    kind: z.literal('exit'),
    exit: ExitIdSchema,
    counts: z.enum(['success', 'failure']),
  }),
  z.strictObject({
    kind: z.enum(['unattainable', 'stalled', 'judge-unavailable', 'cancelled']),
  }),
  z.strictObject({ kind: z.literal('aborted'), broke: BrokeSchema.optional() }),
])
export type GoalOutcome = z.infer<typeof GoalOutcomeSchema>

/** Where a goal stands for the round that carries it: the n-th goal of the session, its revision, the rounds used. */
const standing = {
  attendance: AttendanceSchema,
  generation: z.int().positive(),
  revision: z.int().positive(),
  rounds: count,
}
const progress = {
  stalled: count,
  gap: GapSchema.nullable(),
  seen: z.string().optional(),
  interrupted: count.optional(),
}

export const SetGoalStateSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('active'), ...standing, ...progress }),
  z.strictObject({ status: z.literal('paused'), ...standing, ...progress, pause: PauseSchema }),
  z.strictObject({ status: z.literal('settled'), ...standing, outcome: GoalOutcomeSchema }),
])
/** The state of a goal that was set: in progress, paused or settled. A kept goal is always one of these. */
export type SetGoalState = z.infer<typeof SetGoalStateSchema>
export const GoalStateSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('none'), generation: count }),
  ...SetGoalStateSchema.options,
])
export type GoalState = z.infer<typeof GoalStateSchema>
export type GoalStatus = GoalState['status']

/** A session before its first goal. */
export const NO_GOAL: GoalState = Object.freeze({ status: 'none', generation: 0 })

/** What an outcome counts as to whoever asked: only achieving, or an exit written as success, is success. */
export function countsAs(outcome: GoalOutcome): 'success' | 'failure' | 'neither' {
  if (outcome.kind === 'achieved') return 'success'
  if (outcome.kind === 'exit') return outcome.counts
  return outcome.kind === 'cancelled' ? 'neither' : 'failure'
}
