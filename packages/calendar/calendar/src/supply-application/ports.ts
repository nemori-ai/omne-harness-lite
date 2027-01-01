import type {
  CalendarCallContext,
  CalendarId,
  CalendarProbeInput,
  CalendarProbeObservation,
  CalendarRefreshInput,
  CalendarSeedPack,
  CalendarSourceStanding,
  CalendarTransportEvidence,
  Instant,
} from '@omne-harness/calendar-contract'
import type {
  CalendarCandidate,
  CalendarDispositionCommand,
  CalendarReactionAcknowledgement,
  CalendarOperationQuery,
  CalendarPendingReaction,
  CalendarPersistence,
  CalendarPersistenceFailure,
  CalendarReadResult,
  CalendarRepository,
} from '../persistence.ts'
import type { SupplyIndependenceRegistration } from '../supply/types.ts'

export type CalendarSupplyAuthorityResult =
  | Readonly<{ kind: 'allowed'; authorityGuardRefs: readonly string[] }>
  | Readonly<{ kind: 'denied' | 'unavailable'; reason: string }>
export interface CalendarSupplyAuthority {
  check(
    input: Readonly<{
      context: CalendarCallContext
      action: 'probe' | 'refresh' | 'importSeed' | 'queryPublication' | 'health' | 'reaction'
      calendarId: CalendarId | null
    }>,
  ): Promise<CalendarSupplyAuthorityResult>
}
export type CalendarSourceMaterial = Readonly<{
  transportEvidence?: readonly CalendarTransportEvidence[]
  sourceId: string
  content: Uint8Array
  mediaType: string
  acquiredAt: Instant
  knowledgeAsOf: Instant
  lineageRef: string
  authorityRef: string
}>
export type CalendarSourceAcquisition =
  | Readonly<{ kind: 'acquired'; material: CalendarSourceMaterial }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
export interface CalendarSourceAdapter {
  readonly sourceId: string
  probe(
    input: Readonly<{ previous: CalendarProbeObservation | null; observedAt: Instant }>,
    options?: Readonly<{ signal?: AbortSignal }>,
  ): Promise<CalendarProbeObservation>
  acquire(
    input: Readonly<{ acquiredAt: Instant }>,
    options?: Readonly<{ signal?: AbortSignal }>,
  ): Promise<CalendarSourceAcquisition>
}
export type CalendarStoredMaterial = Readonly<{
  reference: string
  rawHash: string
  material: CalendarSourceMaterial
}>
export interface CalendarSourceMaterialStore {
  preserve(material: CalendarSourceMaterial): Promise<CalendarReadResult<CalendarStoredMaterial>>
  read(
    input: Readonly<{ reference: string }>,
  ): Promise<CalendarReadResult<CalendarStoredMaterial | null>>
  /** Verify packHash against the stored raw bytes before parsing the seed manifest. */
  readSeed(
    input: Readonly<{ packRef: string; packHash: string }>,
  ): Promise<CalendarReadResult<CalendarSeedPack>>
}
export type CalendarJournalScope = Readonly<{ systemScopeRef: string; calendarId: CalendarId }>
export type CalendarPreparedRun = Readonly<{
  command: CalendarDispositionCommand
  preparedAt: Instant
}>
export type CalendarSettledCommand = Omit<CalendarDispositionCommand, 'candidate' | 'disposition'> &
  Readonly<{
    candidate: Omit<CalendarCandidate, 'snapshot'> & Readonly<{ snapshot: string | null }>
    disposition:
      | Readonly<{ kind: 'publish'; snapshot: string }>
      | Readonly<{ kind: 'noChange' | 'withheld' | 'rejected' }>
  }>
export type CalendarSettledRun = Readonly<{ command: CalendarSettledCommand; preparedAt: Instant }>
export type CalendarJournalRun =
  | Readonly<{ state: 'pending'; run: CalendarPreparedRun }>
  | Readonly<{ state: 'completed'; run: CalendarSettledRun }>
export type CalendarJournalResult<T> =
  | Readonly<{ kind: 'ok'; value: T }>
  | Readonly<{ kind: 'conflict' | 'unavailable' | 'unknown'; reason: string }>
export type CalendarRunCompletion =
  | Readonly<{
      kind: 'recorded'
      operationRef: string
      completedAt: Instant
      disposition: 'published' | 'noChange' | 'withheld' | 'rejected'
    }>
  | Readonly<{
      kind: 'refused'
      completedAt: Instant
      reason: Exclude<CalendarPersistenceFailure['reason'], 'providerUnavailable'>
    }>
export type CalendarJournalHealth = Readonly<{
  sources: readonly CalendarSourceStanding[]
  consecutiveFailures: number
  /** When the first of the consecutive failed runs was completed; null with none. */
  failingSince: Instant | null
  /** The last of the consecutive failed runs, when it was a refresh: the sources whose material came, and its reasons. */
  lastFailed?: Readonly<{ came: readonly string[]; reasons: readonly string[] }> | undefined
  lastSuccess: Instant | null
  pendingRuns: readonly CalendarPreparedRun[]
}>
/** What the journal holds that is still to do: a prepared run not completed, and the earliest time a source is due. */
export type CalendarJournalOutstanding = Readonly<{ pendingRuns: boolean; nextDue: Instant | null }>
export interface CalendarSupplyJournal {
  readAcknowledgement(
    input: Readonly<{ id: string; acknowledgementKey: string }>,
  ): Promise<CalendarJournalResult<CalendarReactionAcknowledgement | null>>
  prepareAcknowledgement(
    input: CalendarReactionAcknowledgement,
  ): Promise<CalendarJournalResult<CalendarReactionAcknowledgement>>
  findRun(
    input: Readonly<{ systemScopeRef: string; operationRef: string }>,
  ): Promise<CalendarJournalResult<CalendarJournalRun | null>>
  readRun(query: CalendarOperationQuery): Promise<CalendarJournalResult<CalendarJournalRun | null>>
  prepareRun(run: CalendarPreparedRun): Promise<CalendarJournalResult<CalendarPreparedRun>>
  completeRun(
    input: CalendarOperationQuery & CalendarRunCompletion,
  ): Promise<CalendarJournalResult<null>>
  readProbe(
    input: CalendarJournalScope & Readonly<{ operationKey: string; fingerprint: string }>,
  ): Promise<CalendarJournalResult<CalendarSourceStanding | null>>
  /** Atomically records observation, due date and source counters; replay never increments counters. */
  recordProbe(
    input: CalendarJournalScope &
      Readonly<{
        operationKey: string
        fingerprint: string
        policyVersion: string
        observation: CalendarProbeObservation
        nextDue: Instant
      }>,
  ): Promise<CalendarJournalResult<CalendarSourceStanding>>
  health(scope: CalendarJournalScope): Promise<CalendarJournalResult<CalendarJournalHealth>>
  due(
    input: Readonly<{ systemScopeRef: string; at: Instant; limit: number }>,
  ): Promise<CalendarJournalResult<readonly CalendarProbeInput[]>>
  pending(
    input: Readonly<{ systemScopeRef: string; limit: number }>,
  ): Promise<CalendarJournalResult<readonly CalendarPreparedRun[]>>
  outstanding(
    input: Readonly<{ systemScopeRef: string }>,
  ): Promise<CalendarJournalResult<CalendarJournalOutstanding>>
}
export interface CalendarReactionSink {
  /** The same reaction id must return the original durable handoffRef on retries. */
  handoff(
    input: CalendarPendingReaction,
  ): Promise<
    | Readonly<{ kind: 'accepted'; handoffRef: string }>
    | Readonly<{ kind: 'unavailable'; reason: string }>
  >
}
export interface CalendarSupplyDependencies {
  readonly repository: CalendarRepository
  readonly persistence: CalendarPersistence
  readonly authority: CalendarSupplyAuthority
  readonly materials: CalendarSourceMaterialStore
  readonly journal: CalendarSupplyJournal
  readonly sourceAdapters: readonly CalendarSourceAdapter[]
  readonly independenceRegistry: readonly SupplyIndependenceRegistration[]
  readonly reactionSink?: CalendarReactionSink
  readonly clock?: Readonly<{ now(): Instant }>
  readonly ids?: Readonly<{ versionId(): string }>
}
export type CalendarRefreshRequest = Readonly<{
  context: CalendarCallContext
  input: CalendarRefreshInput
}>
