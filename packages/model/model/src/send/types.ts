import type { WarmFirstGate } from './warm-first.ts'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  CredentialLayer,
  MaterializationReceipt,
  ModelFailure,
  ModelFault,
  ModelLiveHandshake,
  ProviderName,
  Supplier,
} from '@omne-harness/model-contract'
import type {
  CostLookupAnswer,
  CredentialPort,
  JobAnswer,
  JobCancelAnswer,
  JobDropAnswer,
  JobHandle,
  LiveSession,
  MaterializedLiveTransport,
  ModelClock,
  MaterializedTransport,
  ModelCommands,
  ModelTransport,
  SendDemand,
  TransportFact,
} from '@omne-harness/model-contract/provider'

export type CredentialSelection = Readonly<{
  provider: ProviderName
  layer: CredentialLayer
}>
export type SendStart =
  | Readonly<{ kind: 'started'; facts: AsyncIterable<TransportFact> }>
  | Readonly<{ kind: 'started-live'; session: LiveSession }>
  | Readonly<{ kind: 'refused'; failure: ModelFailure; fault?: ModelFault }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>

export interface SendCoordinator<P> {
  check(input: SendDemand<P>, stage: 'access' | 'prepare'): Outcome<void, ModelFailure>
  withinCurrent(
    input: SendDemand<P>,
    receipt: MaterializationReceipt,
    window: string,
    start: (selection: CredentialSelection) => SendStart,
  ): SendStart
}
export interface SendResource {
  readonly transport: ModelTransport
  startWithCredential(
    materialized: MaterializedTransport,
    secrets: ReadonlyMap<string, string>,
    signal: AbortSignal,
  ): AsyncIterable<TransportFact>
  /** Opens the live session of a live binding, with the secrets only in the connection. */
  openWithCredential(
    materialized: MaterializedLiveTransport,
    secrets: ReadonlyMap<string, string>,
    signal: AbortSignal,
  ): LiveSession
  release(): Promise<void>
}
export interface SendResources<P> {
  acquire(input: SendDemand<P>): Promise<Outcome<SendResource, ModelFailure>>
  /** Asks the route of a supplier what one earlier request cost; the secrets go into a header only. */
  lookupCost?(
    input: Readonly<{
      supplier: Supplier
      request: string
      job: JobHandle | null
      secrets: ReadonlyMap<string, string>
    }>,
    signal: AbortSignal,
  ): Promise<CostLookupAnswer>
  /** One look at a job of a supplier; the secrets go into the request header only. */
  follow?(
    input: Readonly<{
      supplier: Supplier
      job: JobHandle
      secrets: ReadonlyMap<string, string>
      demand: SendDemand<P>
    }>,
    signal: AbortSignal,
  ): Promise<JobAnswer>
  /** Asks a supplier to stop one of its jobs. */
  cancelJob?(
    input: Readonly<{ supplier: Supplier; job: JobHandle; secrets: ReadonlyMap<string, string> }>,
    signal: AbortSignal,
  ): Promise<JobCancelAnswer>
  /** Tells a supplier it need not keep one of its finished jobs. */
  dropJob?(
    input: Readonly<{ supplier: Supplier; job: JobHandle; secrets: ReadonlyMap<string, string> }>,
    signal: AbortSignal,
  ): Promise<JobDropAnswer>
}
export type ModelSendBoundaryOptions<P> = Readonly<{
  commands: ModelCommands<P>
  coordinator: SendCoordinator<P>
  credentials: CredentialPort<P>
  resources: SendResources<P>
  /** The side holding the devices of direct calls, read at each use, and how long a call may wait for it. */
  handshake?: () => ModelLiveHandshake | undefined
  handshakeWait?: Readonly<{ ms: number; now: () => string }>
  /** Awaited after the materialization is confirmed and before the request starts; a rejection means the request must not start. */
  beforeStart?: (input: Readonly<{ tenant: SendDemand<P>['tenant'] }>) => Promise<void>
  warmFirst?: WarmFirstGate
  clock?: Pick<ModelClock, 'now'>
}>
