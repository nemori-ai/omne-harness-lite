import type { ScreenBackend } from '@omne-harness/screen'
import type {
  AcquisitionSettlement,
  EnvironmentFacilities,
  FacilityDescriptor,
  FacilityKey,
  HostDevice,
  HostPrerequisite,
  ScreenFacility,
} from '@omne-harness/execution-environment-contract'
import { screenFacility } from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { createScreenFacility } from './host-screen.ts'

/** Screens that somebody else than the system pictures, each tenant its own way. */
export type TenantScreens = Readonly<{
  of(tenant: TenantId): ScreenBackend
  prerequisites(): Promise<HostPrerequisite>
}>

const deviceOver = (
  facility: (tenant: TenantId) => ScreenFacility<unknown>,
  prerequisites: () => Promise<HostPrerequisite>,
): HostDevice => ({
  key: screenFacility.key,
  descriptor: screenFacility as FacilityDescriptor<FacilityKey>,
  facility: tenant => facility(tenant) as EnvironmentFacilities[FacilityKey],
  release: async () => undefined,
  prerequisites,
})

/** The screen backend of this machine as a device the host offers. */
export function screenDevice(backend: ScreenBackend): HostDevice {
  const screen = createScreenFacility(backend)
  return deviceOver(
    () => screen,
    () => backend.permission(),
  )
}

export const tenantScreenDevice = (screens: TenantScreens): HostDevice =>
  deviceOver(tenant => createScreenFacility(screens.of(tenant), true), screens.prerequisites)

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
