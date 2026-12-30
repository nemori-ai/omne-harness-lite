import { z } from 'zod'
import { ExaminationSchema, NO_EXAMINATION } from './awaited.ts'
import { GoalBodySchema } from './body.ts'
import { ReadingsSchema } from './gap.ts'
import { GoalKeySchema } from './key.ts'
import { ProgressSchema } from './progress.ts'
import { SetGoalStateSchema, type GoalState } from './state.ts'

export const ProvenanceSchema = z.strictObject({
  revision: z.int().positive(),
  via: z.enum(['card', 'direct']),
  words: z.string().nullable(),
  wordsAt: z.string().min(1).optional(),
  draftedBy: z.enum(['agent', 'person', 'creator']),
  confirmedBy: z.string().min(1),
  /** The card that was answered, or the operation of the direct caller: a repeat of it is recalled, not written twice. */
  operation: z.string().min(1),
  at: z.string().min(1),
})
export type Provenance = z.infer<typeof ProvenanceSchema>

/** What broke the work off, and the execution it broke off in: the reminder goes out once that one is over, and not at all when something else came after it. */
export const BrokeOffSchema = z.strictObject({
  why: z.enum(['round-failed', 'judge-silent']),
  execution: z.string().min(1),
})
export type BrokeOff = z.infer<typeof BrokeOffSchema>

export const WakeSchema = z.strictObject({
  kind: z.enum(['start', 'resume', 'continue', 'again']),
  request: z.string().min(1),
  priorContext: z.string().min(1).optional(),
  notBefore: z.string().min(1).optional(),
  after: BrokeOffSchema.optional(),
})
/** A reminder owed to the work: written with the change that owes it, cleared when it was handed over. */
export type Wake = z.infer<typeof WakeSchema>

export const ClosureSchema = z.strictObject({
  at: z.string().min(1),
  waits: z.literal(true).optional(),
})
export type Closure = z.infer<typeof ClosureSchema>

export const ObservedSchema = z.strictObject({
  call: z.string().min(1),
  answer: z.enum(['pass', 'continue', 'tell']),
})
export type Observed = z.infer<typeof ObservedSchema>

export const CardBaseSchema = z.strictObject({
  generation: z.int().nonnegative(),
  revision: z.int().nonnegative(),
  live: z.boolean(),
})
export type CardBase = z.infer<typeof CardBaseSchema>

/** A proposal whose card was put up: the call that waits, by its name and the reference it is stopped with, and what it was made on. */
export const ProposedCardSchema = z.strictObject({
  card: z.string().min(1),
  reference: z.string().min(1),
  base: CardBaseSchema,
})
export type ProposedCard = z.infer<typeof ProposedCardSchema>

export const GoalRecordSchema = z.strictObject({
  session: GoalKeySchema,
  version: z.int().positive(),
  state: SetGoalStateSchema,
  body: GoalBodySchema,
  history: z.array(ProvenanceSchema).min(1),
  readings: ReadingsSchema,
  progress: ProgressSchema,
  /** Where the history of the session stood when this goal was set: what the agent cites must come after it. */
  since: z.string().min(1),
  wake: WakeSchema.nullable(),
  observed: ObservedSchema.nullable(),
  examination: ExaminationSchema.default(NO_EXAMINATION),
  closure: ClosureSchema.nullable().default(null),
  proposals: z.array(ProposedCardSchema).default([]),
})
/** Everything kept about one goal of a session: the facts live here and nowhere in the session. */
export type GoalRecord = z.infer<typeof GoalRecordSchema>

export function baseOf(state: GoalState): CardBase {
  if (state.status === 'none') return { generation: state.generation, revision: 0, live: false }
  return {
    generation: state.generation,
    revision: state.revision,
    live: state.status !== 'settled',
  }
}

const sameBase = (left: CardBase, right: CardBase): boolean =>
  left.generation === right.generation &&
  left.revision === right.revision &&
  left.live === right.live

/** The proposals that can no longer be confirmed: what they were made on does not stand any more. */
export const outdatedProposals = ({
  proposals,
  state,
}: Pick<GoalRecord, 'proposals' | 'state'>): readonly ProposedCard[] =>
  proposals.filter(({ base }) => !sameBase(base, baseOf(state)))

export type AnsweredCard = Readonly<{
  card: string
  by: string
  byMember: boolean
  confirmed: boolean
  digest: string
  base: CardBase
}>
export type CardRefusal =
  | 'not-a-member'
  | 'not-confirmed'
  | 'already-used'
  | 'stale-base'
  | 'content-differs'

export function judgeCard(
  card: AnsweredCard,
  now: Readonly<{ digest: string; base: CardBase; used: boolean }>,
): CardRefusal | null {
  if (!card.byMember) return 'not-a-member'
  if (!card.confirmed) return 'not-confirmed'
  if (now.used) return 'already-used'
  if (!sameBase(card.base, now.base)) return 'stale-base'
  return card.digest === now.digest ? null : 'content-differs'
}

export const DROP_OPTION = 'drop'
const CONFIRM = /^confirm\/(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.([01])\/(sha256:[0-9a-f]{64})$/u

export function confirmOptionId(base: CardBase, digest: string): string {
  const live = base.live ? '1' : '0'
  return `confirm/${String(base.generation)}.${String(base.revision)}.${live}/${digest}`
}

export function readConfirmOption(id: string): Readonly<{ base: CardBase; digest: string }> | null {
  const found = CONFIRM.exec(id)
  if (found === null) return null
  const [, generation, revision, live, digest] = found
  const base = { generation: Number(generation), revision: Number(revision), live: live === '1' }
  return { base, digest: String(digest) }
}
