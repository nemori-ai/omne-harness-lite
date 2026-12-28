import type { PortRead } from '@omne-harness/dispatch'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  ForkPoint,
  HistoryPage,
  InputFate,
  InputId,
  Modes,
  RoutedInput,
  RunId,
  SavedModelSelection,
  SessionCreation,
  SessionFailure,
  SessionId,
  SessionOperationId,
  WorkPort,
  WorkSnapshot,
  SessionPlace,
} from '@omne-harness/session-contract'

export type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
/** The answer of a call of Session. `unknown`: it is not known whether the call was committed. */
export type Called<T> = Readonly<{ ok: T }> | Readonly<{ failure: SessionFailure }> | 'unknown'
type At = Readonly<{ tenant: TenantId; session: SessionId }>
type Write = At & Readonly<{ operation: SessionOperationId }>

/** What a dispatch fixes of the session it creates. The assembly adds what the definition and the release fix. */
export type CreationOfDispatch = Readonly<{
  agent: string
  standing: Required<Pick<SessionCreation, 'relation' | 'attendance' | 'initial'>> &
    Pick<
      SessionCreation,
      'fork' | 'initialLoop' | 'closing' | 'once' | 'initialModelSelection' | 'title'
    >
  loopGraph?: JsonValue
  place: SessionPlace
  /** The whole modes of a child session. Null: the session takes the defaults of its tenant. */
  modes: Modes | null
}>

export type PlaceCheck =
  | Readonly<{ kind: 'usable'; place: SessionPlace }>
  | Readonly<{ kind: 'unusable'; detail: string }>

/** The calls of Session a dispatch makes. What it creates, sends and asks of an input it does as the system principal of dispatch;
 * the rest as the work principal of the session they read or control, which the assembly issues. */
export type SessionCalls = Readonly<{
  send: WorkPort['send']
  create(input: Write & Readonly<{ creation: CreationOfDispatch }>): Promise<Called<unknown>>
  fate(input: At & Readonly<{ input: InputId }>): Promise<Called<InputFate>>
  isThereAfterWritesSent(input: At): Promise<PortRead<boolean>>
  work(input: At): Promise<PortRead<WorkSnapshot | null>>
  modes(input: At): Promise<PortRead<Modes>>
  checkPlace(
    input: At & Readonly<{ place: SessionPlace; work: WorkSnapshot }>,
  ): Promise<PortRead<PlaceCheck>>
  modelSelection(input: At): Promise<PortRead<SavedModelSelection | null>>
  archive(input: Write): Promise<Called<unknown>>
  cancelRun(input: Write & Readonly<{ run: RunId }>): Promise<Called<unknown>>
  history(
    input: At & Readonly<{ kinds: readonly string[]; cursor: string | null; pageBytes: number }>,
  ): Promise<Called<HistoryPage>>
  /** The point before the asking message, or the end of the view when none asks, read as the session; null: none. */
  forkPoint(input: At & Readonly<{ asking: string | null }>): Promise<PortRead<ForkPoint | null>>
}>
