import type { HostDeviceSource } from './execution-host/device-source.ts'
import { computerDeviceSource } from './computer/device.ts'
import { browserDeviceSource } from './browser/device.ts'
import { systemBrowser } from './browser/browser.ts'

/** What this distribution brings to the host beside its own facilities; `front` is the server's front door. */
export const hostDeviceSources = (front: number): readonly HostDeviceSource[] => [
  browserDeviceSource(systemBrowser(front)),
  computerDeviceSource,
]
