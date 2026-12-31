import type { Landing } from './landing.ts'
import type { Told } from './render.ts'
import type { LongRunCaller, LongRunOutcome, Shown } from './services.ts'
import type { ItemId } from './values.ts'

/** A book as a person looks at it: what the agent is told now, and the book that was made from. */
export type Page = Shown & Readonly<{ told: Told }>
/** One word of the person. `says` null: it cannot be read now. `opening`: it stands for all that was said before the book was opened. `became` null: it has no outcome yet. */
export type Said = Readonly<{
  id: ItemId
  says: string | null
  opening: boolean
  became: Landing | null
}>
export type SaidPage = Readonly<{
  said: readonly Said[]
  before: number | null
}>

export interface LongRunPages {
  /** For a person who looks. Nothing is read for a line that has no book. */
  page(caller: LongRunCaller, session: string): Promise<LongRunOutcome<Page>>
  /** The latest words of the person first, and what became of each. `before` null: from the last one on. */
  said(
    caller: LongRunCaller,
    input: Readonly<{ session: string; before: number | null }>,
  ): Promise<LongRunOutcome<SaidPage>>
}
