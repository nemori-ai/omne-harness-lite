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
import type { EgressProxy } from '@omne-harness/egress-proxy'
import type { SandboxBackend } from './backend.ts'
import { confinedCommands } from './commands.ts'
import { createConfining, type SandboxMachine } from './confining.ts'
import { namesOf } from './inward.ts'
import { createSandboxes, holding, type KeepRecord, type Sandbox } from './sandboxes.ts'
import { confinedTerminals, type OpenTerminals } from './terminals.ts'

export const SANDBOX_PROVIDER = 'local-sandbox'
export const SANDBOX_CLAIMS: readonly IsolationClaim[] = Object.freeze([
  'process',
  'files-confined',
  'egress-decided',
])
const FACILITIES: readonly FacilityKey[] = Object.freeze(['command', 'terminal'])

export type SandboxProviderInput = Readonly<{
  /** Kept to itself: it starts, watches, stops and recovers everything, and is registered nowhere else. */
  host: EnvironmentProvider
  backend: SandboxBackend
  machine: SandboxMachine
  proxy: EgressProxy
  record: KeepRecord
  /** How many sandboxes there may be at once. */
  capacity: number
}>

export function createSandboxProvider(input: SandboxProviderInput): EnvironmentProvider {
  const { host } = input
  const sandboxes = createSandboxes(input)
  const confine = createConfining({ ...input, doors: input.proxy.ports })
  const open: OpenTerminals = new Map()
  const names = namesOf(SANDBOX_PROVIDER, host)
  const originals = new Map<AcquisitionRef, OriginalAcquisition>()
  const leases = new Map<
    AcquisitionRef,
    Pick<Extract<ProviderAcquisition, { kind: 'acquired' }>, 'lease' | 'evidence'>
  >()

  function leaseOf(
    sandbox: Sandbox,
    given: ProviderAcquireInput,
    inner: EnvironmentLease,
    letGo: () => Promise<void>,
  ): EnvironmentLease {
    const held = { sandbox, input: given }
    const taken = new Set([sandbox])
    const [command, terminal] = [inner.facility('command'), inner.facility('terminal')]
    const facilities: Partial<EnvironmentFacilities> = {
      ...(command && {
        command: confinedCommands(held, command, { confine, generation: host.generation }),
      }),
      ...(terminal && { terminal: confinedTerminals(held, terminal, { confine, open, taken }) }),
    }
    const over = async () => {
      await Promise.all([...taken].map(each => each.leftBy(given)))
      await letGo()
    }
    void inner.invalidated.then(over)
    return Object.freeze({
      placement: given.placement,
      instance: { id: SANDBOX_PROVIDER, generation: inner.instance.generation },
      continuity: inner.continuity,
      invalidated: inner.invalidated,
      facility: <F extends FacilityKey>(key: F) => facilities[key],
      async release() {
        const released = await inner.release()
        if (released.kind !== 'released') return names.outAnswer(released)
        await over()
        forget(given.acquisition)
        return released
      },
    })
  }

  async function acquire(given: ProviderAcquireInput): Promise<ProviderAcquisition> {
    if (given.placement.binding.kind !== 'stateless_sandbox')
      return { kind: 'rejected', reason: 'noMatchingEnvironment' }
    const known = leases.get(given.acquisition)
    if (known !== undefined) return { kind: 'acquired', ...known }
    const sandbox = await sandboxes.take(given)
    if (sandbox === undefined) return { kind: 'rejected', reason: 'globalCapacityExceeded' }
    const { letGo } = sandbox
    let answer: ProviderAcquisition
    try {
      answer = await host.acquire(names.inAcquire(given, ledger => holding(ledger, sandbox)))
    } catch (error) {
      await letGo()
      throw error
    }
    if (answer.kind !== 'acquired') {
      await letGo()
      return answer
    }
    const { tenant, acquisition, origin, scope, placement, retention, opened } = given
    originals.set(acquisition, {
      tenant,
      acquisition,
      origin,
      scope,
      ...(retention === undefined ? {} : { retentionScope: retention.scope }),
      placement,
      ...(opened === undefined ? {} : { opened }),
    })
    const { evidence } = answer
    const lease = leaseOf(sandbox, given, answer.lease, letGo)
    leases.set(acquisition, { lease, evidence })
    return { kind: 'acquired', lease, evidence }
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
    const known = leases.get(acquisition)
    return known === undefined ? { kind: 'unknown' } : { ...status, lease: known.lease }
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
