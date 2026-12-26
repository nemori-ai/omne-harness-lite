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
/** The part a session had in the work. `closed`: it handed the work on, and what came after that is not read. */
type Part = At & Readonly<{ closed: boolean }>

/** What a goal asks of Session. Its reminders go out as the system principal of goals; a history is read as the session itself. */
export type SessionCalls = Readonly<{
  lines: Pick<WorkPort, 'standing' | 'send'>
  /** The latest entry of the session's history, or null when it has none yet. Read as the session itself. */
  head(input: At): Promise<PortRead<string | null>>
  drives(input: At & Readonly<{ work: WorkSnapshot }>): Promise<PortRead<boolean>>
  /** The input that opened the latest round: its words, its place in the history, and the entry the round began with. Null when the history shows none. */
  opened(
    input: Part,
  ): Promise<PortRead<Readonly<{ since: string; text: string; run: string }> | null>>
  firstRun(input: At): Promise<PortRead<string | null>>
  asked(input: Part): Promise<PortRead<Readonly<{ at: string; text: string }> | null>>
  where(input: At & Readonly<{ work: WorkSnapshot }>): Promise<PortRead<string | null>>
  /** One page of the tool results of the session after an entry, oldest first, with the entry it handed the work on by; `after` null reads from its beginning; `next` null: the end. */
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
export type HistoryResults = Readonly<{ entries: readonly unknown[]; next: string | null }>
