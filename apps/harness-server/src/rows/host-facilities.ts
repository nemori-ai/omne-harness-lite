import { browserFacilityPlugin } from '@omne-harness/browser-host-local/cordis'

/** The facilities the devices of `host-devices.ts` answer for, declared to the execution environment. */
export const deviceFacilities = [browserFacilityPlugin] as const
