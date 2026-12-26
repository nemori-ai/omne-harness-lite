// What the registry keeps of one acquisition, and what it answers from it.
import type {
  Acquired,
  AcquisitionState,
  AllocationFailed,
  EnvironmentAdoption,
  EnvironmentLease,
  EnvironmentProvider,
  FacilityGuard,
  LeaseInvalidation,
  OriginalAcquisition,
  Pending,
  ProviderAcquireInput,
  ProviderIdentity,
  RejectReason,
  Rejected,
  ResourceLedger,
  Retirement,
  UnknownAcquisition,
} from '@omne-harness/execution-environment-contract'

export type ProviderEntry = {
  readonly provider: EnvironmentProvider
  readonly identity: ProviderIdentity
  active: boolean
  retiring: Promise<Retirement> | undefined
}

export type ProviderReceipt = Readonly<{
  lease: EnvironmentLease
  evidence: EnvironmentAdoption['evidence']
}>

type Ports<P> = Readonly<{
  ledger: ResourceLedger
  guard: FacilityGuard<P>
  retention: ProviderAcquireInput['retention']
}>

export type AcquisitionRecord<P> = {
  readonly original: OriginalAcquisition
  readonly fingerprint: string
  /** What the caller handed in, to tell a repeat that brings others; it is not kept alive for that. */
  readonly given: ReturnType<typeof identitiesOf>
  /** Null once it is over: the record outlives the call, and what the call worked with does not. */
  ports: Ports<P> | null
  readonly entry: ProviderEntry | null
  state: AcquisitionState
  version: number
  inFlight: boolean
  receipt: ProviderReceipt | null
  adopting: Promise<Acquired | AllocationFailed | Pending | UnknownAcquisition> | undefined
  lease: EnvironmentLease | null
  invalidate: (invalidation: LeaseInvalidation) => void
}

export const identitiesOf = (
  ledger: object,
  guard: object,
  retention: object | undefined,
  processes: object | undefined,
) => [ledger, guard, retention, processes].map(port => port && new WeakRef(port))

const isOver = (state: AcquisitionState): boolean =>
  state.kind === 'rejected' ||
  state.kind === 'released' ||
  state.kind === 'settled' ||
  (state.kind === 'allocationFailed' && state.cleanup.kind === 'settled')

export function rejected(reason: RejectReason): Rejected {
  return Object.freeze({ kind: 'rejected', reason })
}

export function adoptionOf(state: AcquisitionState): EnvironmentAdoption | null {
  return 'adoption' in state ? state.adoption : null
}

export function unknownAcquisition(
  acquisition: OriginalAcquisition['acquisition'],
  phase: UnknownAcquisition['phase'],
): UnknownAcquisition {
  return Object.freeze({ kind: 'unknown', acquisition, phase })
}

export function pendingProvisional(): Pending {
  return Object.freeze({ kind: 'pending', state: Object.freeze({ kind: 'provisional' }) })
}

export function failed<P>(record: AcquisitionRecord<P>): AllocationFailed | undefined {
  const state = record.state
  return state.kind === 'allocationFailed'
    ? Object.freeze({
        kind: 'allocationFailed',
        acquisition: record.original.acquisition,
        reason: state.reason,
        cleanup: state.cleanup,
      })
    : undefined
}

export function replayAnswer<P>(
  record: AcquisitionRecord<P>,
): Acquired | Pending | Rejected | AllocationFailed | UnknownAcquisition {
  const state = record.state
  switch (state.kind) {
    case 'acquired':
      return record.lease === null
        ? pendingProvisional()
        : Object.freeze({ kind: 'acquired', lease: record.lease, adoption: state.adoption })
    case 'rejected':
      return rejected(state.reason)
    case 'allocationFailed':
      return failed(record) ?? rejected('unavailable')
    case 'allocationUnknown':
      return unknownAcquisition(record.original.acquisition, 'allocation')
    case 'acquiring':
    case 'provisional':
    case 'invalidated':
    case 'releasing':
    case 'pendingRelease':
    case 'released':
    case 'settled':
      return Object.freeze({ kind: 'pending', state })
    default: {
      const exhaustive: never = state
      return exhaustive
    }
  }
}

export function transition<P>(record: AcquisitionRecord<P>, state: AcquisitionState): void {
  record.state = state
  record.version++
  if (!isOver(state)) return
  record.ports = null
  record.lease = null
  record.invalidate = () => undefined
}
