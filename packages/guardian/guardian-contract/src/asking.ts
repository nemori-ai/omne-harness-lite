import type { Doing, Facts, Where } from './case.ts'
import type { Outcome } from './review.ts'

/** Whose work it is: a tenant, and the session the action was raised in. */
export type At = Readonly<{ tenant: string; session: string }>

export type Raised = Readonly<{
  at: At
  /** This raising of it and no other. */
  raising: string
  doing: Doing
  where: Where
  title: string
  /** Said by who made the tool of what it does; it only ever raises the risk. */
  declared?: Facts['declared']
}>

/** `id`: the record of it; null where none was kept. */
export type Told = Readonly<{ id: string | null; outcome: Outcome; said: string }>
export type Answer =
  | Readonly<{ kind: 'reviewing'; settled: Promise<void> }>
  | Readonly<{ kind: 'settled'; told: Told }>

export interface ActionReviews {
  /** Asked again about the same raising it answers the same, or that it is still looking. */
  review(raised: Raised): Promise<Answer>
}
