import type {
  Acquired,
  AcquireInput,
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
  ReachAnswer,
  ReachQuestion,
  RejectReason,
  Rejected,
  ResourceLedger,
  Retirement,
  UnknownAcquisition,
} from '@omne-harness/execution-environment-contract'
import { fingerprint } from './compare.ts'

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

/** What an acquisition works with until it is over. */
export type Work<P> = {
  readonly ledger: ResourceLedger
  readonly guard: FacilityGuard<P>
  readonly retention: ProviderAcquireInput['retention']
  receipt: ProviderReceipt | null
  lease: EnvironmentLease | null
  invalidate: (invalidation: LeaseInvalidation) => void
  reach: (question: ReachQuestion) => Promise<ReachAnswer>
}

// A repeat names the ports the acquisition was asked with. Held weakly: the record outlives them.
type AskedWith = Readonly<{
  ledger: WeakRef<object>
  guard: WeakRef<object>
  retentionLedger: WeakRef<object> | undefined
  processLedger: WeakRef<object> | undefined
}>

export type AcquisitionRecord<P> = {
  readonly original: OriginalAcquisition
  readonly fingerprint: string
  readonly askedWith: AskedWith
  readonly entry: ProviderEntry | null
  /** Null once the acquisition is over: its slot still answers from the state. */
  work: Work<P> | null
  state: AcquisitionState
  version: number
  inFlight: boolean
  adopting: Promise<Acquired | AllocationFailed | Pending | UnknownAcquisition> | undefined
}

export function isOver(state: AcquisitionState): boolean {
  return (
    state.kind === 'released' ||
    state.kind === 'settled' ||
    state.kind === 'rejected' ||
    (state.kind === 'allocationFailed' && state.cleanup.kind === 'settled')
  )
}

type Ports<P> = Pick<AcquireInput<P>, 'ledger' | 'guard'> &
  Readonly<{ retention: AcquireInput<P>['retention'] }>

const weakly = (port: object | undefined) => (port === undefined ? undefined : new WeakRef(port))

/** The record of an acquisition that begins, kept before the next await: a concurrent repeat sees `acquiring`. */
export function recordOf<P>(
  original: OriginalAcquisition,
  { ledger, guard, retention }: Ports<P>,
  entry: ProviderEntry | null,
  released: (scope: OriginalAcquisition['scope']) => AbortSignal,
): AcquisitionRecord<P> & { work: Work<P> } {
  const { retentionScope } = original
  return {
    original,
    fingerprint: fingerprint(original),
    askedWith: {
      ledger: new WeakRef(ledger),
      guard: new WeakRef(guard),
      retentionLedger: weakly(retention?.ledger),
      processLedger: weakly(retention?.processes),
    },
    entry,
    work: {
      ledger,
      guard,
      retention:
        retentionScope === undefined || retention === undefined
          ? undefined
          : Object.freeze({
              scope: retentionScope,
              ledger: retention.ledger,
              ...(retention.processes === undefined ? {} : { processes: retention.processes }),
              released: released(retentionScope),
            }),
      receipt: null,
      lease: null,
      invalidate: () => undefined,
      reach: () => Promise.resolve({ kind: 'unavailable' }),
    },
    state: { kind: 'acquiring' },
    version: 0,
    inFlight: true,
    adopting: undefined,
  }
}

export function asksTheSame<P>(
  { fingerprint: known, askedWith }: AcquisitionRecord<P>,
  original: OriginalAcquisition,
  { ledger, guard, retention }: Ports<P>,
): boolean {
  return (
    known === fingerprint(original) &&
    askedWith.ledger.deref() === ledger &&
    askedWith.guard.deref() === guard &&
    askedWith.retentionLedger?.deref() === retention?.ledger &&
    askedWith.processLedger?.deref() === retention?.processes
  )
}

export const providerInputOf = <P>(
  original: OriginalAcquisition,
  work: Work<P>,
): ProviderAcquireInput => ({
  acquisition: original.acquisition,
  origin: original.origin,
  scope: original.scope,
  placement: original.placement,
  tenant: original.tenant,
  ledger: work.ledger,
  ...(work.retention === undefined ? {} : { retention: work.retention }),
  ...(original.opened === undefined ? {} : { opened: original.opened }),
  ...(work.guard.reach === undefined ? {} : { reach: question => work.reach(question) }),
})

export function rejected(reason: RejectReason): Rejected {
  return Object.freeze({ kind: 'rejected', reason })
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
      return record.work?.lease == null
        ? pendingProvisional()
        : Object.freeze({ kind: 'acquired', lease: record.work.lease, adoption: state.adoption })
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
