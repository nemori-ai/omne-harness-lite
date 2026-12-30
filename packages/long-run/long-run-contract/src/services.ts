import type { Quotes } from './render.ts'
import type { AskedBlock, OpenBlock } from './render.ts'
import type { AskId, Book, Let } from './values.ts'
import type { Hand, Recording, Refusal, Replied } from './write.ts'

/** Who acts, as the entrance verified it. The authority reads the subject; nothing here does. */
export type LongRunCaller = Readonly<{ tenant: string; subject: unknown }>

export type LongRunRefusal =
  | Refusal
  | Readonly<{ kind: 'denied' | 'not-open' | 'archived' }>
  /** Evidence that can be looked at again names the call that looked. */
  | Readonly<{ kind: 'no-call'; ask: AskId }>
  /** Only the conversation a person has has a book: not one another agent hands work to. */
  | Readonly<{ kind: 'not-a-conversation' }>
  /** Nobody is there to ask. */
  | Readonly<{ kind: 'nobody-attends' }>

export type LongRunOutcome<T> =
  | Readonly<{ kind: 'done'; value: T; recalled: boolean }>
  | Readonly<{ kind: 'refused'; reason: LongRunRefusal }>
  | Readonly<{ kind: 'basis-unavailable' | 'unknown' }>
export type LongRunRead<T> =
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'unavailable' }>

/** Whether the handoffs of the line are without a limit now, and if not why. */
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
}

export type Told = Readonly<{ asked: AskedBlock; open: OpenBlock }>
export type Ends = Readonly<{ kind: 'pass' }> | Readonly<{ kind: 'send-on'; text: string }>

/** What the work of a line is told by the system, and the check before it ends. */
export interface LongRunTelling {
  /** Null: this line has no book. Nothing is read for one that has none. */
  told(tenant: string, session: string): Promise<LongRunRead<Told | null>>
  ending(
    caller: LongRunCaller,
    input: Readonly<{ session: string; check: string }>,
  ): Promise<LongRunOutcome<Ends>>
  /** The lines of a tenant that have a book. */
  lines(tenant: string): Promise<LongRunRead<ReadonlySet<string>>>
}
export interface LongRunReconciling {
  /** Hands over what the books of a tenant still owe: calls to stop, a notice, a time that came. Answers when to look again: null, not until one is written. */
  reconcile(tenant: string): Promise<string | null>
}
