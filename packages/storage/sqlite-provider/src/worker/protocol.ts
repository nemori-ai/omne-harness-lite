import type {
  CommitRequestV2,
  JsonValue,
  ReceiptV2,
  SqlIdentity,
  SqlMaterialCatalog,
  StorageScope,
} from '@omne-harness/sql-contract'
import type { HandlerSpec } from './reader-protocol.ts'
import type { StatementDelta } from './statements.ts'

export type WorkerEnv = Readonly<{
  file: string
  domain: string
  catalog: SqlMaterialCatalog
  lockWaitMs: number
  walAutocheckpointPages: number
  journalSizeLimitBytes: number
  maxResponseBytes: number
  maxOperationResponseBytes: number
  maxDiagnosticBytes: number
  checkpointIntervalMs: number
  checkpointWalBytes: number
  walReadPauseBytes: number
  walWriteStopBytes: number
  /** One Int32 shared with the control side, 1 once closing. Read before each request starts, so it
   *  does not depend on when a message reaches the Worker. */
  closingFlag: SharedArrayBuffer
  groupMaxOperations: number
  groupCollectMs: number
  groupMaxInputBytes: number
  groupMaxResponseReservationBytes: number
  groupMaxExecutionSliceMs: number
  /** How long the write set of a tenant domain may stay uncommitted; 0 commits every group at once. */
  writeSetLingerMs: number
  generation: number
  statementReadings: boolean
  exclusive: boolean
}>

export type WithdrawnReply = Readonly<{ kind: 'withdrawn' }>

export type FileIdentity = Readonly<{ dev: number; ino: number }>

export type WalState = 'normal' | 'read-paused' | 'write-stopped'

export type RegistrationSpec = Readonly<{
  scope: StorageScope
  combinationVersion: string
  manifestDigest: string
  participants: readonly string[]
}>

export type WorkerRequest =
  | Readonly<{ kind: 'open'; create: RegistrationSpec | null }>
  | Readonly<{
      kind: 'register_batch'
      registrations: readonly RegistrationSpec[]
      readersPaused: boolean
    }>
  | Readonly<{ kind: 'commit'; request: CommitRequestV2; inputDigest: string }>
  | Readonly<{ kind: 'query'; identity: SqlIdentity }>
  | Readonly<{ kind: 'settle' }>
  | Readonly<{ kind: 'read'; handler: HandlerSpec; input: JsonValue }>
  | Readonly<{ kind: 'close' }>

export type OpenReply =
  | Readonly<{
      kind: 'ready'
      scope: StorageScope
      singletons: readonly string[]
      created: boolean
      identity?: FileIdentity
    }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'quarantined'; diagnostic: string }>
  | Readonly<{ kind: 'transient'; diagnostic: string }>
  | Readonly<{ kind: 'create_failed'; diagnostic: string; identity?: FileIdentity }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>

export type RegisterReply =
  | Readonly<{ kind: 'registered' }>
  | Readonly<{ kind: 'migration_pending' }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>
  | WithdrawnReply

export type RegisterBatchReply = Readonly<{ kind: 'batch'; replies: readonly RegisterReply[] }>

export type CommitWorkerRejection =
  | 'combination_unregistered'
  | 'domain_unavailable'
  | 'manifest_mismatch'
  | 'material_unavailable'
  | 'participant_not_in_combination'
  | 'participant_dependency_missing'

export type CommitReply =
  | Readonly<{
      kind: 'receipt'
      receipt: ReceiptV2
      recalled: boolean
      staged?: true
      wrote?: readonly string[]
    }>
  | Readonly<{ kind: 'conflict'; existing: ReceiptV2 }>
  | Readonly<{ kind: 'rejected'; reason: CommitWorkerRejection }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>
  | Readonly<{ kind: 'quarantine'; diagnostic: string }>
  | WithdrawnReply

export type QueryReply =
  | Readonly<{ kind: 'receipt'; receipt: ReceiptV2 }>
  | Readonly<{ kind: 'none' }>
  | WithdrawnReply

export type SettleReply =
  | Readonly<{ kind: 'settled' }>
  | Readonly<{ kind: 'lost'; diagnostic: string }>

/** One commit of a write set: how many operations it carried and which participants ran in them. */
export type SettledSet = Readonly<{ operations: number; participants: readonly string[] }>

/** What the writer says about its write set with every message: whether one is open, the sets committed since
 *  the message before, and the loss of a set whose operations were answered. */
export type WriteSetNote = Readonly<{
  open: boolean
  settled: readonly SettledSet[]
  lost?: string
}>

export type InternalErrorReply = Readonly<{ kind: 'internal_error'; diagnostic: string }>

export type WorkerEnvelope = Readonly<{
  id: number
  generation: number
  reply: unknown
  statements?: readonly StatementDelta[]
  writeSet?: WriteSetNote
}>

export type WorkerEvent =
  | Readonly<{ event: 'wal'; generation: number; state: WalState }>
  | Readonly<{ event: 'write-set'; generation: number; writeSet: WriteSetNote }>
  | Readonly<{ event: 'read-began'; generation: number; id: number }>
  | Readonly<{ event: 'ended'; generation: number }>

export type WriterMessage = WorkerEnvelope | WorkerEvent

/** What a thread of writers is started with: the one thing all its writers share. */
export type WriterThreadData = Readonly<{ catalog: SqlMaterialCatalog }>

/** A writer comes to live on a thread, then is sent its requests; `generation` names it to both sides. */
export type ToWriterThread =
  | Readonly<{ attach: Omit<WorkerEnv, 'catalog'> }>
  | Readonly<{ generation: number; id: number; request: WorkerRequest }>
