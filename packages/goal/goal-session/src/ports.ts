import type { PortRead } from '@omne-harness/goal'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  RoutedInput,
  SessionFailure,
  SessionPlace,
  SessionId,
  SessionOperationId,
  WorkPort,
  WorkSnapshot,
} from '@omne-harness/session-contract'

export type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type Called<T> = Readonly<{ ok: T }> | Readonly<{ failure: SessionFailure }> | 'unknown'
type At = Readonly<{ tenant: TenantId; session: SessionId }>

/** What a goal asks of Session. Its reminders go out as the system principal of goals; a history is read as the session itself. */
export type SessionCalls = Readonly<{
  work: Pick<WorkPort, 'standing' | 'send'>
  /** The latest entry of the session's history, or null when it has none yet. Read as the session itself. */
  head(input: At): Promise<PortRead<string | null>>
  drives(input: At & Readonly<{ work: WorkSnapshot }>): Promise<PortRead<boolean>>
  /** The input that opened this round: its words and its place in the history. A round that goes on with one that handed off is about the input of that one. Null when the history shows none. */
  opened(
    input: At & Readonly<{ run: string }>,
  ): Promise<PortRead<Readonly<{ since: string; text: string }> | null>>
  begins(input: At): Promise<PortRead<boolean>>
  failure(input: At & Readonly<{ run: string }>): Promise<PortRead<string | null>>
  asked(input: At): Promise<PortRead<Readonly<{ at: string; text: string }> | null>>
  where(input: At & Readonly<{ work: WorkSnapshot }>): Promise<PortRead<string | null>>
  /** One page of the tool results of the session after an entry, oldest first, with the entries its segments began with; `after` null reads from its beginning. */
  resultsAfter(
    input: At & Readonly<{ after: string | null; cursor: string | null }>,
  ): Promise<PortRead<HistoryResults>>
  callsAfter(
    input: At & Readonly<{ after: string | null; cursor: string | null }>,
  ): Promise<PortRead<HistoryResults>>
}>
export type PlaceCheck =
  | Readonly<{ kind: 'usable'; place: SessionPlace }>
  | Readonly<{ kind: 'unusable'; detail: string }>
export type ExaminerCalls = Readonly<{
  /** The place, verified now, with the marks for reading only its session carries at this moment. */
  checkPlace(
    input: At & Readonly<{ place: SessionPlace; work: WorkSnapshot }>,
  ): Promise<PortRead<PlaceCheck>>
  create(
    input: At & Readonly<{ operation: SessionOperationId; place: SessionPlace }>,
  ): Promise<Called<unknown>>
  cancelRun(input: At & Readonly<{ operation: SessionOperationId; run: string }>): Promise<void>
  archive(input: At & Readonly<{ operation: SessionOperationId }>): Promise<void>
  reminderWith(input: At & Readonly<{ line: string }>): Promise<PortRead<string | null>>
}>
/** `next` null: the end. `segment`: the one the first entry of the page was written in. */
export type HistoryResults = Readonly<{
  entries: readonly unknown[]
  next: string | null
  segment: number
}>
