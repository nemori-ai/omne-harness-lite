import { randomUUID } from 'node:crypto'
import type {
  AcquisitionRef,
  CommandFacility,
  CommandOutcome,
  EnvironmentFacilities,
  EnvironmentLease,
  EnvironmentProvider,
  FacilityKey,
  FacilityRequest,
  FacilityResult,
  IsolationClaim,
  ManagedResource,
  OriginalAcquisition,
  ProcessHandle,
  ProviderAcquireInput,
  ProviderAcquisition,
  ProviderAcquisitionStatus,
} from '@omne-harness/execution-environment-contract'
import { startDirectoryRefusal } from '@omne-harness/execution-environment-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Confined, SandboxBackend } from './backend.ts'
import { sandboxVariables } from './environment.ts'
import { HOST, namesOf } from './inward.ts'
import { realPlace, realScope, repositoryAround, settingsIn } from './machine.ts'
import { neverStarted, notRun, nothingMet } from './receipt.ts'
import { confinementRulesOf, type HiddenPlace } from './rules.ts'
import { createSlots, type Slot } from './slots.ts'

export const SANDBOX_PROVIDER = 'local-sandbox'
export const SANDBOX_CLAIMS: readonly IsolationClaim[] = Object.freeze([
  'process',
  'files-confined',
  'egress-decided',
])
const FACILITIES: readonly FacilityKey[] = Object.freeze(['command'])

/** What of this machine a sandbox is made with. */
export type SandboxMachine = Readonly<{
  home: string
  /** Out of sight in every sandbox: the secrets of the person, the state of this system. */
  hidden: readonly HiddenPlace[]
  /** The system and the tools installed. */
  installed: readonly string[]
  /** Kept between the sandboxes of a tenant: what their package managers downloaded. Null: nothing is. */
  cacheOf(tenant: TenantId): Promise<string | null>
  /** Who listens on this machine now, told whole by a port known to be listened on. Undefined: it cannot be told. */
  listening(known: number | null): Promise<ReadonlySet<number> | undefined>
}>

export type SandboxProviderInput = Readonly<{
  /** Kept to itself: it starts, watches, stops and recovers everything, and is registered nowhere else. */
  host: EnvironmentProvider
  backend: SandboxBackend
  machine: SandboxMachine
  /** How many sandboxes there may be at once. */
  capacity: number
}>

type StartRequest = Parameters<CommandFacility<unknown>['start']>[0]
type Held = Readonly<{ slot: Slot; input: ProviderAcquireInput; letGo: () => void }>

/** The facility of the host provider, asked for the host by whoever asks this one for the sandbox. */
const onHost = <R extends FacilityRequest<unknown>>(request: R): R => ({
  ...request,
  binding: HOST,
})

export function createSandboxProvider(input: SandboxProviderInput): EnvironmentProvider {
  const { host, backend, machine, capacity } = input
  const slots = createSlots(capacity)
  const names = namesOf(SANDBOX_PROVIDER, host)
  const originals = new Map<AcquisitionRef, OriginalAcquisition>()
  const leases = new Map<AcquisitionRef, EnvironmentLease>()

  /** What the sandbox of this start may do, or the place that keeps it from being made. */
  async function confinementFor({ slot, input: acquired }: Held, cwd: string) {
    const temporary = backend.temporaryOf(slot.index)
    const [real, start, settings, cache, listening] = await Promise.all([
      realScope(acquired.placement.filesScope ?? {}),
      realPlace(cwd),
      settingsIn(machine.home),
      machine.cacheOf(acquired.tenant),
      machine.listening(null),
    ])
    const roots = [real.scope.write ?? []].flat()
    const repositories = await Promise.all([start, ...roots].map(repositoryAround))
    const rules = confinementRulesOf({
      scope: real.scope,
      hidden: [...machine.hidden, ...backend.hidden],
      readable: [...machine.installed, ...settings],
      own: [temporary, ...backend.own, ...(cache === null ? [] : [cache])],
      repositories: repositories.flatMap(({ shared }) => shared),
      kept: repositories.flatMap(({ kept }) => kept),
    })
    if ('refused' in rules) return rules
    const missing = [...real.gone, ...rules.withheld].map(root => `${root} cannot be written here`)
    if (listening === undefined)
      missing.push('the ports in use could not be read, so none here is reached')
    return {
      confinement: {
        slot: slot.index,
        areas: rules.areas,
        door: null,
        closed: listening === undefined ? ('all' as const) : [...listening],
      },
      places: { temporary, cache },
      missing,
    }
  }

  const settled = async (
    confined: Confined,
    outcome: CommandOutcome,
    missing: readonly string[],
  ): Promise<CommandOutcome> => {
    const held = await confined.held()
    if (held.kind === 'not-held') return notRun(held.why, outcome.output)
    return { ...outcome, confinement: { ...nothingMet, missing } }
  }

  async function start(
    held: Held,
    command: CommandFacility<unknown>,
    request: StartRequest,
  ): Promise<FacilityResult<ProcessHandle>> {
    const { requestId } = request
    const refusal = await startDirectoryRefusal(request.cwd)
    if (refusal !== undefined) return { kind: 'rejected', requestId, reason: refusal }
    const never = (why: string): FacilityResult<ProcessHandle> => ({
      kind: 'done',
      requestId,
      value: neverStarted(randomUUID(), host.generation, why),
    })
    const made = await confinementFor(held, request.cwd)
    if ('refused' in made)
      return never(
        `${made.refused} is out of sight in the sandbox, so nothing runs with it as a root`,
      )
    let confined: Confined
    try {
      const { executable, args } = request
      confined = await backend.confine(made.confinement, { executable, args })
    } catch (error) {
      return never(
        `the sandbox could not be made: ${error instanceof Error ? error.message : 'it threw'}`,
      )
    }
    const started = await command.start(
      onHost({
        ...request,
        executable: confined.executable,
        args: confined.args,
        env: sandboxVariables(request.env, made.places, made.confinement.door),
      }),
    )
    if (started.kind !== 'done') {
      void confined.held()
      return started
    }
    const { value } = started
    const result = value.result.then(outcome => settled(confined, outcome, made.missing))
    return { ...started, value: { ...value, result } }
  }

  function commandOf(held: Held, command: CommandFacility<unknown>): CommandFacility<unknown> {
    const { retention } = command
    return {
      ...command,
      start: request => start(held, command, request),
      ...(retention === undefined
        ? {}
        : {
            retention: {
              list: request => retention.list(onHost(request)),
              ...(retention.stop && { stop: request => retention.stop!(onHost(request)) }),
              ...(retention.output && { output: request => retention.output!(onHost(request)) }),
            },
          }),
    }
  }

  function leaseOf(held: Held, inner: EnvironmentLease): EnvironmentLease {
    const command = inner.facility('command')
    const facilities: Partial<EnvironmentFacilities> = {
      ...(command === undefined ? {} : { command: commandOf(held, command) }),
    }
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
        return { ...released, resources: released.resources.map(names.outResource) }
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
    if (status.kind === 'pending')
      return { ...status, resources: status.resources.map(names.outResource) }
    if (status.kind !== 'acquired') return status
    const lease = leases.get(acquisition)
    return lease === undefined ? { kind: 'unknown' } : { ...status, lease }
  }
  const outResources = <A extends Readonly<{ kind: string }>>(answer: A): A =>
    'resources' in answer
      ? { ...answer, resources: (answer.resources as ManagedResource[]).map(names.outResource) }
      : answer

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
      return outResources(answer)
    },
    async listRecoveryResources(scope) {
      return outResources(
        (await host.listRecoveryResources?.(scope)) ?? { kind: 'unavailable' as const },
      )
    },
    recover: resource =>
      host.recover?.(names.inResource(resource)) ??
      Promise.resolve({ status: 'unsupported', evidence: null }),
    retainedProcesses: (scope, tenant) =>
      host.retainedProcesses?.(scope, tenant) ?? Promise.resolve('unavailable'),
    async retire() {
      return outResources(await host.retire())
    },
  } satisfies EnvironmentProvider)
}
