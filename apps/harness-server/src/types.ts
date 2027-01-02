import type { Context } from '@deepseek-ai/cordis'
import type { CloseReport } from '@omne-harness/telemetry-contract'
import type { CordisLogBridgeCounts } from '@omne-harness/telemetry-node/cordis'
import type { TimeSource } from '@omne-harness/time-source'

export type RowId = string & { readonly __brand: 'RowId' }
export type ServiceName = string
export type LayerSource = 'distribution' | 'operator'

export type Implementation = 'real' | 'contract-double' | 's0-double'
export type DeclaredImplementation = Exclude<Implementation, 's0-double'>

/** The part of the assembly a process runs: the front door, the storage service, or the work. */
export type Role = 'daemon' | 'storage' | 'worker'

export type PluginRow = Readonly<{
  id: RowId
  plugin: string
  config: unknown
  source: LayerSource
  /** Absent: the worker, which is where a row runs unless it says otherwise. */
  roles?: readonly Role[]
}>

/** A row the operator inserted from a version directory: an external row. */
export type DirectoryRow = Readonly<{
  id: RowId
  directory: string
  config: unknown
  source: 'operator'
  /** Absent: the worker, which is where a row runs unless it says otherwise. */
  roles?: readonly Role[]
}>

export type TreeRow = PluginRow | DirectoryRow

export const isDirectoryRow = (row: TreeRow): row is DirectoryRow => 'directory' in row

export const pluginRows = (rows: readonly TreeRow[]): PluginRow[] =>
  rows.filter((row): row is PluginRow => !isDirectoryRow(row))

export type OperatorOp =
  | Readonly<{ kind: 'replace'; id: RowId; config: unknown }>
  | Readonly<{ kind: 'disable'; id: RowId }>
  | Readonly<{
      kind: 'insert'
      after: RowId
      row: Omit<PluginRow, 'source'> | Omit<DirectoryRow, 'source'>
    }>

export type LifecyclePhase = 'entry' | 'business' | 'composition' | 'storage'

/** What a row still asks for while it stops, though it starts and runs without it: services by key, and points of
 *  Dynamis by name. Whoever gives them stops after the row. Nothing but the stop reads this. */
export type RowAsks = Readonly<{ services: readonly ServiceName[]; points: readonly string[] }>

export type RowManifest = Readonly<{
  provides: readonly ServiceName[]
  injects: readonly ServiceName[]
  phase: LifecyclePhase | null
  sameProviderGroup: string | null
  asks?: RowAsks
}>

export type Visibility = ReadonlyMap<RowId, readonly ServiceName[]>

export type FiberStateName = 'LOADING' | 'ACTIVE' | 'PENDING' | 'FAILED' | 'DISPOSED'

export type RowState = Readonly<{
  id: RowId
  state: FiberStateName
  missing: readonly ServiceName[]
  blockedBy: readonly RowId[]
  error: Readonly<{ tag: string; message: string }> | null
}>

export type StopResult =
  | Readonly<{ kind: 'settled' }>
  | Readonly<{ kind: 'incomplete'; detail: string }>
  | Readonly<{ kind: 'failed'; detail: string }>

export type DrainWaiting = Readonly<{ calledOff: AbortSignal; waitsFor(calls: number): void }>

export type LifecycleHandle = Readonly<{
  phase: LifecyclePhase
  row: RowId
  start?: () => Promise<void>
  drain?: (deadlineMonotonicMs: number, waiting: DrainWaiting) => Promise<StopResult>
  stop: (deadlineMonotonicMs: number) => Promise<StopResult>
  assemblyReportSettled?: () => void
}>

export interface AssemblyLifecycle {
  register(handle: LifecycleHandle): void
}

export type HandleOutcome =
  | Readonly<{ row: RowId; phase: LifecyclePhase; result: StopResult }>
  | Readonly<{ row: RowId; phase: LifecyclePhase; result: Readonly<{ kind: 'not-registered' }> }>
  | Readonly<{
      row: RowId
      phase: LifecyclePhase
      result: Readonly<{ kind: 'disposed-before-stop'; detail: string }>
    }>

export type HostFilesReport =
  | Readonly<{ kind: 'settled'; count: 0 }>
  | Readonly<{ kind: 'host-files-unsettled'; count: number }>
  | Readonly<{
      kind: 'unavailable'
      diagnostic: 'maintenance-failed' | 'retirement-failed' | 'deadline'
    }>

export type TelemetryShutdownReport =
  | Readonly<{ kind: 'closed' } & CloseReport & CordisLogBridgeCounts>
  | Readonly<{ kind: 'not-registered' } & CordisLogBridgeCounts>
  | Readonly<{ kind: 'unavailable'; diagnostic: 'close-failed' | 'deadline' }>

export type DrainOutcome = Readonly<{ row: RowId; result: StopResult }>

export type ShutdownReport = Readonly<{
  overall: 'settled' | 'incomplete'
  outcomes: readonly HandleOutcome[]
  drains?: readonly DrainOutcome[]
  hostFiles?: HostFilesReport
  telemetry?: TelemetryShutdownReport
}>

export type EntryTime = Readonly<{ source: TimeSource; protocol: string }>

export type EntryEnv = Readonly<{
  stateRoot: string
  readTrusted(name: ServiceName): Context
  once<T>(key: symbol, create: () => T): T
  time?: EntryTime
}>

export type EntryObjectModule = Readonly<{
  name: ServiceName
  implementation: DeclaredImplementation
  registersFor?: readonly RowId[]
  install(scope: Context, env: EntryEnv): void | Promise<void>
}>
