import { browserFacilityPlugin } from '@omne-harness/browser-host-local/cordis'
import { desktopFacilityPlugin } from '@omne-harness/computer-host-local/cordis'

/** The facilities the devices of `host-devices.ts` answer for, declared to the execution environment. */
export const deviceFacilities = [browserFacilityPlugin, desktopFacilityPlugin] as const
