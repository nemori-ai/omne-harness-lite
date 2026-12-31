import type { Quotes, Told } from './render.ts'
import type { AskId, Book, ItemId, Let } from './values.ts'
import type { Hand, Landing, Recording, Refusal, Replied } from './write.ts'

export type LongRunCaller = Readonly<{ tenant: string; subject: unknown }>

export type LongRunRefusal =
  | Refusal
  | Readonly<{ kind: 'denied' | 'not-open' | 'archived' }>
  | Readonly<{ kind: 'no-call'; ask: AskId }>
  | Readonly<{ kind: 'not-a-conversation' }>
  | Readonly<{ kind: 'nobody-attends' }>

export type LongRunOutcome<T> =
  | Readonly<{ kind: 'done'; value: T; recalled: boolean }>
  | Readonly<{ kind: 'refused'; reason: LongRunRefusal }>
  | Readonly<{ kind: 'basis-unavailable' | 'unknown' }>
export type LongRunRead<T> =
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'unavailable' }>

export type Lifted = 'lifted' | 'locked' | 'refused' | 'unknown'
/** What one operation did. The book is as it stands after it; the rest is what a repeat of the same operation is told again. */
export type Done = Readonly<{
  book: Book
  touched: readonly AskId[]
  lets: readonly Readonly<{ ask: AskId; lets: Let }>[]
  lifted: Lifted | null
}>
export type At = Readonly<{ session: string; operation: string }>
export type Shown = Readonly<{ book: Book; quotes: Quotes; now: string }>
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
  /** The number to ask for what was said before these; null: nothing was. */
  before: number | null
}>
export type Offered = Readonly<{
  ask: AskId
  saw: string
  again: string | null
  calls: readonly string[]
}>
export interface LongRuns {
  /** Opens the book of a line. An open one is recalled: it is never opened twice, and nothing closes it. */
  open(
    caller: LongRunCaller,
    input: At & Readonly<{ call: string | null; asks: readonly Readonly<{ says: string }>[] }>,
  ): Promise<LongRunOutcome<Done>>
  record(
    caller: LongRunCaller,
    input: At & Readonly<{ recording: Recording }>,
  ): Promise<LongRunOutcome<Done>>
  meet(
    caller: LongRunCaller,
    input: At & Readonly<{ proofs: readonly Offered[] }>,
  ): Promise<LongRunOutcome<Done>>
  wait(
    caller: LongRunCaller,
    input: At & Readonly<{ hands: readonly Hand[] }>,
  ): Promise<LongRunOutcome<Done>>
  /** The answer to the question of one call: it counts once, whoever brings it again. */
  answered(
    caller: LongRunCaller,
    input: Readonly<{ session: string; call: string; replies: readonly Replied[] }>,
  ): Promise<LongRunOutcome<Done>>
  view(caller: LongRunCaller, session: string): Promise<LongRunOutcome<Shown>>
  /** For a person who looks. Nothing is read for a line that has no book. */
  page(caller: LongRunCaller, session: string): Promise<LongRunOutcome<Page>>
  /** The latest words of the person first, and what became of each. `before` null: from the last one on. */
  said(
    caller: LongRunCaller,
    input: Readonly<{ session: string; before: number | null }>,
  ): Promise<LongRunOutcome<SaidPage>>
}

export type Ends = Readonly<{ kind: 'pass' }> | Readonly<{ kind: 'send-on'; text: string }>

/** What the work of a line is told by the system, and the check before it ends. */
export interface LongRunTelling {
  /** Null: this line has no book. Nothing is read for one that has none. */
  told(tenant: string, session: string): Promise<LongRunRead<Told | null>>
  ending(
    caller: LongRunCaller,
    input: Readonly<{ session: string; check: string }>,
  ): Promise<LongRunOutcome<Ends>>
  lines(tenant: string): Promise<LongRunRead<ReadonlySet<string>>>
}
export interface LongRunReconciling {
  /** Hands over what the books of a tenant still owe: calls to stop, a notice, a time that came. Answers when to look again: null, not until one is written. */
  reconcile(tenant: string): Promise<string | null>
}
