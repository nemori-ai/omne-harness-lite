import type { ScreenBackend } from '@omne-harness/screen'
import type {
  AcquisitionSettlement,
  EnvironmentFacilities,
  FacilityDescriptor,
  FacilityKey,
  HostDevice,
} from '@omne-harness/execution-environment-contract'
import { screenFacility } from '@omne-harness/execution-environment-contract'
import { createScreenFacility } from './host-screen.ts'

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
