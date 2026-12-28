import type {
  ContentBlock,
  ContentReference,
  ReferenceContentBlock,
  TextContentBlock,
} from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import type { Outcome } from '@omne-harness/operation-result'
import type { ToolCallLabel } from './call-label.ts'
import type { ToolSchemaIdentity } from './definitions.ts'
import type { ToolFileTouches } from './file-touches.ts'
import type {
  Adoption,
  ConsumerRef,
  DurableEvidence,
  ToolBodyId,
  ToolCallId,
  ToolDeliveryId,
  ToolInstanceId,
  ToolOperationId,
  ToolResultVersion,
  ToolRevision,
  ToolWaitId,
} from './identity.ts'
import type { ForegroundReturn } from './operations.ts'
import type { ControlRecord, PhysicalExecution, QueuePosition, ToolTiming } from './records.ts'

export type Attachment = ContentReference
export type ToolMessageContentBlock = TextContentBlock | ReferenceContentBlock
export type ToolDirectoryVisit = Readonly<{
  workspace: string
  instance: string
  generation: string
  directories: readonly string[]
}>
export type ToolRenderedResult<B extends ContentBlock> = Readonly<{
  content: readonly B[]
  directoryVisits?: readonly ToolDirectoryVisit[]
  /** The one visit of a result kept before a call could enter several workspaces. */
  directoryVisit?: ToolDirectoryVisit
  fileTouches?: ToolFileTouches
  ephemeralGroup?: string
  /** One line for a person. No text of the model holds it, and nothing is decided by it. */
  brief?: string
  /** The tool wants this result shown as a view where one is made. No text of the model holds it, and nothing is decided by it. */
  resultView?: 'auto'
  data: ToolResultData
  original:
    | Readonly<{ kind: 'none' }>
    | Readonly<{
        kind: 'offloaded'
        source: Attachment
        summary: readonly B[]
      }>
  attachments: readonly Attachment[]
}>
export const directoryVisitsOf = ({
  directoryVisits,
  directoryVisit,
}: Pick<ToolRenderedResult<ContentBlock>, 'directoryVisits' | 'directoryVisit'>) =>
  directoryVisits ?? (directoryVisit === undefined ? [] : [directoryVisit])
export type ToolBodyRepresentation =
  | Readonly<{ kind: 'text'; codec: Adoption }>
  | Readonly<{ kind: 'json-document'; codec: Adoption; schema: ToolSchemaIdentity }>
  | Readonly<{ kind: 'json-lines'; codec: Adoption; recordSchema: ToolSchemaIdentity }>
export type ToolBodyRetention = Readonly<{
  adoption: Adoption
  activatedAt: import('./body-store.ts').ToolInstant
  expiresAt: import('./body-store.ts').ToolInstant
}>
export type ToolOffloadedBody = Readonly<{
  source: Attachment
  bodyId: ToolBodyId
  representation: ToolBodyRepresentation
  bodyBytes: string
  previewKind: 'author-summary' | 'mechanical'
  retention: ToolBodyRetention
}>
export type ToolResult<B extends ContentBlock> = Omit<ToolRenderedResult<B>, 'original'> &
  Readonly<{
    original:
      | Readonly<{ kind: 'none' }>
      | (Readonly<{ kind: 'offloaded'; summary: readonly B[] }> & ToolOffloadedBody)
  }>
export type ToolResultData =
  | Readonly<{ kind: 'none'; failure?: import('./program.ts').ProgramCallFailure }>
  | Readonly<{
      kind: 'json'
      contract: Adoption
      schema: ToolSchemaIdentity
      value: JsonValue
    }>
export type Effect =
  | Readonly<{ kind: 'not-started' }>
  | Readonly<{ kind: 'not-occurred'; evidence: DurableEvidence }>
  | Readonly<{ kind: 'occurred'; evidence: DurableEvidence }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>
export type InterruptionCause =
  | Readonly<{ kind: 'control'; operation: ToolOperationId; withdrawn: boolean }>
  | Readonly<{ kind: 'foreground-limit' }>
  | Readonly<{ kind: 'resume-rejected'; exclusion: DurableEvidence }>
export type ToolTerminal =
  | Readonly<{ kind: 'completed' }>
  | Readonly<{
      kind: 'failed'
      cause: 'arguments' | 'environment' | 'executor' | 'runtime-lost' | 'result'
      diagnostic: string
    }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
  | Readonly<{ kind: 'interrupted'; cause: InterruptionCause }>
  | Readonly<{ kind: 'no-response'; wait: ToolWaitId; reason: string }>
export type ToolFailure =
  | Readonly<{ kind: 'not-found'; target: 'result'; reason: 'released' | 'missing' }>
  | Readonly<{ kind: 'not-found'; target: 'body'; reason: 'expired' | 'missing' }>
  | Readonly<{ kind: 'denied'; action: string }>
  | Readonly<{ kind: 'invalid'; field: string; reason: string }>
  | Readonly<{ kind: 'conflict'; operation: ToolOperationId }>
  | Readonly<{ kind: 'unavailable'; dependency: string; diagnostic: string }>
  | Readonly<{ kind: 'commit-unknown'; operation: ToolOperationId }>
  | Readonly<{ kind: 'not-settled' }>
  | Readonly<{ kind: 'stale-instance'; instance: ToolInstanceId }>
  | Readonly<{ kind: 'stale-revision'; current: ToolRevision }>
  | Readonly<{ kind: 'invalid-cursor'; reason: string }>
  | Readonly<{ kind: 'unsupported'; adoption: Adoption; reason: string }>
export type Reply<T> = Promise<Outcome<T, ToolFailure>>
export type WaitState =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'ask'
      wait: ToolWaitId
      registration: DurableEvidence
      resume: DurableEvidence
      decision: DurableEvidence | null
    }>
  | Readonly<{
      kind: 'resource'
      wait: ToolWaitId
      contract: Adoption
      deadline: string | null
      resume: DurableEvidence
      registration: DurableEvidence
    }>
export type DeliveryState =
  | Readonly<{ kind: 'pending'; delivery: ToolDeliveryId; consumer: ConsumerRef }>
  | Readonly<{
      kind: 'released'
      delivery: ToolDeliveryId
      consumer: ConsumerRef
      evidence: DurableEvidence
    }>
export type ReleasedDelivery = Extract<DeliveryState, { kind: 'released' }>
export type ToolState = Readonly<{
  call: ToolCallId
  /** Fixed at admission and never changed. */
  label: ToolCallLabel
  revision: ToolRevision
  source: DurableEvidence
  foreground: ForegroundReturn | null
  effect: Effect
  execution: PhysicalExecution
  timing: ToolTiming
  queue: QueuePosition
  controls: readonly ControlRecord[]
  delivery: DeliveryState | null
  supplements: readonly Readonly<{
    result: ToolResultVersion
    actual: ToolTerminal
    delivery: DeliveryState
    source: DurableEvidence
  }>[]
}> &
  (
    | (Readonly<{
        phase: 'accepted' | 'preparing' | 'queued' | 'starting'
        wait: Readonly<{ kind: 'none' }>
      }> &
        ToolRelation)
    | (Readonly<{ phase: 'running'; instance: ToolInstanceId }> & ActiveRelation)
    | (Readonly<{ phase: 'suspended'; checkpoint: DurableEvidence }> & ActiveRelation)
    | (Readonly<{ phase: 'settled'; wait: Readonly<{ kind: 'none' }>; result: ToolResultVersion }> &
        (
          | Readonly<{ relation: 'foreground'; terminal: ToolTerminal }>
          | Readonly<{
              relation: 'background'
              terminal: Exclude<ToolTerminal, { kind: 'no-response' }>
            }>
        ))
  )
export type ToolRelation = Readonly<{ relation: 'foreground' | 'background' }>
/** A call in the background waits on nothing, or on an ask whose contract declares it may wait in the background. */
export type ActiveRelation =
  | Readonly<{ relation: 'foreground'; wait: WaitState }>
  | Readonly<{ relation: 'background'; wait: Extract<WaitState, { kind: 'none' | 'ask' }> }>
export type ResultPage<B extends ContentBlock> = Readonly<{
  result: ToolResultVersion
  terminal: ToolTerminal
  effect: Effect
  actualTerminal: ToolTerminal | null
  relation: 'original' | 'late'
  delivery: ToolDeliveryId
  source: DurableEvidence
  value: ToolResult<B>
  next: string | null
}>
export type OperationResolution =
  | Readonly<{ kind: 'committed'; revision: ToolRevision; receipt: DurableEvidence }>
  | Readonly<{ kind: 'rolled-back' | 'not-committed' }>
  | Readonly<{ kind: 'unknown' }>
export type ToolLookup =
  | Readonly<{ kind: 'found'; state: ToolState }>
  | Readonly<{ kind: 'not-accepted'; operation: ToolOperationId }>
export type ToolCallContact =
  | Readonly<{ kind: 'holding' }>
  | Readonly<{ kind: 'settled' }>
  | Readonly<{ kind: 'not-accepted' }>
  | Readonly<{ kind: 'unknown' }>
