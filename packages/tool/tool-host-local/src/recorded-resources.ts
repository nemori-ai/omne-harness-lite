import type {
  ExecutionEnvironment,
  ManagedResource,
  OriginalAcquisition,
  RecoveryAccess,
} from '@omne-harness/execution-environment-contract'
import { succeed } from '@omne-harness/operation-result'
import type { ToolLedgerStore } from '@omne-harness/tool'
import type { LostContact } from './call-liveness.ts'
import {
  createEnvironmentStateStore,
  environmentFailure,
  type EnvironmentAddress,
  type EnvironmentState,
} from './environment-state.ts'

export type Maintenance = Pick<
  ExecutionEnvironment<unknown>,
  'recoverResources' | 'inspectRecoveryAcquisition'
>

export type MaintenanceInput = Readonly<{
  settings: Readonly<{ store: ToolLedgerStore; recoveryAccess?: RecoveryAccess }>
  maintenance(): Maintenance | null
}>

const STOPPABLE: ReadonlySet<string> = new Set(['active', 'unconfirmed'])

function confirmedStops(state: EnvironmentState, keys: ReadonlySet<string>): EnvironmentState {
  const confirm = <T extends Readonly<{ resource: ManagedResource; stop: string }>>(item: T): T =>
    keys.has(item.resource.key) && STOPPABLE.has(item.stop) ? { ...item, stop: 'confirmed' } : item
  return {
    ...state,
    resources: state.resources.map(confirm),
    reservations: state.reservations.map(confirm),
  }
}

/** Stops what one acquisition of a process that is gone recorded, and records it stopped; false while any of it may run. */
export function createRecordedStop({ settings, maintenance }: MaintenanceInput) {
  return async (address: EnvironmentAddress): Promise<boolean> => {
    const state = createEnvironmentStateStore({ store: settings.store })
    const read = await state.read(address)
    if ('failure' in read) return false
    if (read.ok === null) return true
    const owned: ManagedResource[] = [...read.ok.resources, ...read.ok.reservations]
      .filter(fact => STOPPABLE.has(fact.stop))
      .map(fact => fact.resource)
    if (owned.length === 0) return true
    const environment = maintenance()
    if (environment === null || settings.recoveryAccess === undefined) return false
    const { scope } = read.ok.original
    const answer = await environment.recoverResources(scope, settings.recoveryAccess, owned)
    if (answer.kind !== 'recovered' || answer.stopped.length !== owned.length) return false
    const keys = new Set(owned.map(resource => resource.key))
    const written = await state
      .update(address, current =>
        current === null
          ? environmentFailure('original acquisition is missing')
          : succeed(confirmedStops(current, keys)),
      )
      .catch(() => null)
    return written !== null && !('failure' in written)
  }
}

type Settlement = Readonly<{ kind: 'settled' }> | Readonly<{ kind: 'pending'; diagnostic: string }>
export type OriginalCleanup = (
  address: EnvironmentAddress,
  original: OriginalAcquisition,
) => Promise<Settlement>

const pending = (diagnostic: string): Settlement => ({ kind: 'pending', diagnostic })

/**
 * Settles an acquisition this process holds no lease of. The provider says whether it still knows it; one only its own
 * process ever held is settled once that process is proven gone and every resource it recorded has stopped.
 */
export function createOriginalCleanup(
  input: MaintenanceInput & Readonly<{ settings: Readonly<{ lostContact?: LostContact }> }>,
): OriginalCleanup {
  const { settings, maintenance } = input
  const stopped = createRecordedStop(input)
  return async (address, original) => {
    const environment = maintenance()
    if (environment === null || settings.recoveryAccess === undefined)
      return pending('the execution environment is away')
    const known = await environment.inspectRecoveryAcquisition(settings.recoveryAccess, original)
    const status = known.kind === 'original' ? known.status : known.kind
    if (status === 'unrecorded') {
      if ((settings.lostContact?.(original.placement.provider.generation) ?? null) === null)
        return pending('the process that acquired it is not proven gone')
    } else if (status !== 'settled' && status !== 'notAllocated')
      return pending(`the original acquisition is ${status}`)
    return (await stopped(address))
      ? { kind: 'settled' }
      : pending('a resource it recorded is not confirmed stopped')
  }
}
