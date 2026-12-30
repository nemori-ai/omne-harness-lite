import type {
  AcquisitionRef,
  EnvironmentFacilities,
  EnvironmentLease,
  EnvironmentProvider,
  FacilityKey,
  IsolationClaim,
  OriginalAcquisition,
  ProviderAcquireInput,
  ProviderAcquisition,
  ProviderAcquisitionStatus,
} from '@omne-harness/execution-environment-contract'
import type { SandboxBackend } from './backend.ts'
import { createConfinedCommands, type Held, type SandboxMachine } from './commands.ts'
import { namesOf } from './inward.ts'
import { createSlots } from './slots.ts'

export const SANDBOX_PROVIDER = 'local-sandbox'
export const SANDBOX_CLAIMS: readonly IsolationClaim[] = Object.freeze([
  'process',
  'files-confined',
  'egress-decided',
])
const FACILITIES: readonly FacilityKey[] = Object.freeze(['command'])

export type SandboxProviderInput = Readonly<{
  /** Kept to itself: it starts, watches, stops and recovers everything, and is registered nowhere else. */
  host: EnvironmentProvider
  backend: SandboxBackend
  machine: SandboxMachine
  /** How many sandboxes there may be at once. */
  capacity: number
}>

export function createSandboxProvider(input: SandboxProviderInput): EnvironmentProvider {
  const { host, backend, machine, capacity } = input
  const slots = createSlots(capacity)
  const names = namesOf(SANDBOX_PROVIDER, host)
  const commandOf = createConfinedCommands({ generation: host.generation, backend, machine })
  const originals = new Map<AcquisitionRef, OriginalAcquisition>()
  const leases = new Map<AcquisitionRef, EnvironmentLease>()

  function leaseOf(held: Held, inner: EnvironmentLease): EnvironmentLease {
    const command = inner.facility('command')
    const facilities: Partial<EnvironmentFacilities> =
      command === undefined ? {} : { command: commandOf(held, command) }
    void inner.invalidated.then(held.letGo)
    return Object.freeze({
      placement: held.input.placement,
      instance: { id: SANDBOX_PROVIDER, generation: inner.instance.generation },
      continuity: inner.continuity,
      invalidated: inner.invalidated,
      facility: <F extends FacilityKey>(key: F) => facilities[key],
      async release() {
        const released = await inner.release()
        if (released.kind === 'released') {
          held.letGo()
          forget(held.input.acquisition)
          return released
        }
        return names.outAnswer(released)
      },
    })
  }

  async function acquire(given: ProviderAcquireInput): Promise<ProviderAcquisition> {
    if (given.placement.binding.kind !== 'stateless_sandbox')
      return { kind: 'rejected', reason: 'noMatchingEnvironment' }
    const known = leases.get(given.acquisition)
    const slot = known === undefined ? slots.take() : undefined
    if (known === undefined && slot === undefined)
      return { kind: 'rejected', reason: 'globalCapacityExceeded' }
    const letGo = slot?.hold() ?? (() => undefined)
    const { retention } = given
    const answer = await host
      .acquire({
        ...given,
        placement: names.inPlacement(given.placement),
        ledger: names.planning(given.ledger),
        ...(retention === undefined
          ? {}
          : {
              retention: {
                ...retention,
                ledger: names.planning(retention.ledger),
                ...(retention.processes && { processes: names.planning(retention.processes) }),
              },
            }),
      })
      .catch((error: unknown) => {
        letGo()
        throw error
      })
    if (answer.kind !== 'acquired' || known !== undefined || slot === undefined) {
      letGo()
      return answer.kind === 'acquired' && known !== undefined
        ? { ...answer, lease: known }
        : answer
    }
    await backend.clear(slot.index)
    const { tenant, acquisition, origin, scope, placement } = given
    originals.set(acquisition, {
      tenant,
      acquisition,
      origin,
      scope,
      ...(retention === undefined ? {} : { retentionScope: retention.scope }),
      placement,
    })
    const lease = leaseOf({ slot, input: given, letGo }, answer.lease)
    leases.set(acquisition, lease)
    return { ...answer, lease }
  }

  const forget = (acquisition: AcquisitionRef) => {
    originals.delete(acquisition)
    leases.delete(acquisition)
  }
  const outStatus = (
    status: ProviderAcquisitionStatus,
    acquisition: AcquisitionRef,
  ): ProviderAcquisitionStatus => {
    if (status.kind !== 'acquired') return names.outAnswer(status)
    const lease = leases.get(acquisition)
    return lease === undefined ? { kind: 'unknown' } : { ...status, lease }
  }

  return Object.freeze({
    name: SANDBOX_PROVIDER,
    generation: host.generation,
    version: host.version,
    quotaDomain: host.quotaDomain,
    bindingKinds: Object.freeze(['stateless_sandbox'] as const),
    continuity: host.continuity,
    facilities: FACILITIES,
    isolation: SANDBOX_CLAIMS,
    async describe() {
      const facts = await host.describe()
      return {
        ...facts,
        provider: SANDBOX_PROVIDER,
        facilities: FACILITIES,
        isolation: SANDBOX_CLAIMS,
      }
    },
    quota: tenant => host.quota(tenant),
    acquire,
    async inspectAcquisition(original) {
      const status = await host.inspectAcquisition(names.inOriginal(original))
      return outStatus(status, original.acquisition)
    },
    async listAcquisitions(scope) {
      const listed = await host.listAcquisitions(scope)
      if (listed.kind !== 'listed') return listed
      return {
        kind: 'listed',
        acquisitions: listed.acquisitions.flatMap(
          ({ acquisition }) => originals.get(acquisition) ?? [],
        ),
      }
    },
    async settleAcquisition(original) {
      const answer = await host.settleAcquisition(names.inOriginal(original))
      if (answer.kind === 'settled') forget(original.acquisition)
      return names.outAnswer(answer)
    },
    async listRecoveryResources(scope) {
      return names.outAnswer(
        (await host.listRecoveryResources?.(scope)) ?? { kind: 'unavailable' as const },
      )
    },
    recover: resource =>
      host.recover?.(names.inResource(resource)) ??
      Promise.resolve({ status: 'unsupported', evidence: null }),
    retainedProcesses: (scope, tenant) =>
      host.retainedProcesses?.(scope, tenant) ?? Promise.resolve('unavailable'),
    async retire() {
      return names.outAnswer(await host.retire())
    },
  } satisfies EnvironmentProvider)
}
