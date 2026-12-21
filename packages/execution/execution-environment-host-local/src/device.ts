import type { ScreenBackend } from '@omne-harness/screen'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  AcquisitionSettlement,
  EnvironmentFacilities,
  FacilityDescriptor,
  FacilityKey,
  ProviderFacts,
} from '@omne-harness/execution-environment-contract'
import { screenFacility } from '@omne-harness/execution-environment-contract'
import { createScreenFacility } from './host-screen.ts'

/** Whether this machine can offer a device, as the provider facts say it. */
export type HostPrerequisite = ProviderFacts['prerequisites']

/** A facility the host offers beside files, command and terminal: its key, how it is made for a tenant's scope,
 * what a scope holds released, and whether this machine can offer it. */
export type HostDevice = Readonly<{
  key: FacilityKey
  descriptor: FacilityDescriptor<FacilityKey>
  facility(tenant: TenantId, scope: string): EnvironmentFacilities[FacilityKey]
  release(tenant: TenantId, scope: string): Promise<AcquisitionSettlement | undefined>
  prerequisites(): Promise<HostPrerequisite>
}>

/** The screen backend of this machine as a device the host offers. */
export function screenDevice(backend: ScreenBackend): HostDevice {
  const screen = createScreenFacility(backend)
  return {
    key: screenFacility.key,
    descriptor: screenFacility as FacilityDescriptor<FacilityKey>,
    facility: () => screen as EnvironmentFacilities[FacilityKey],
    release: async () => undefined,
    prerequisites: () => backend.permission(),
  }
}

/** The one settlement of many devices' releases: settled when every device settled, otherwise the least known. */
export function settlementOf(
  settlements: readonly (AcquisitionSettlement | undefined)[],
): AcquisitionSettlement | undefined {
  const pending = settlements.filter(each => each !== undefined)
  for (const kind of ['unknown', 'unavailable', 'conflict', 'pending', 'unsupported'] as const) {
    const found = pending.find(each => each.kind === kind)
    if (found !== undefined) return found
  }
  return pending[0]
}
