import type { BrowserFacility } from '@omne-harness/browser-contract'
import type {
  BoundFacility,
  DeviceAuthorEnvironment,
} from '@omne-harness/tool-definitions/authoring'

/** The environment a Browser author reads: the placement's browser facility, bound by its descriptor. */
export type BrowserAuthorEnvironment = DeviceAuthorEnvironment
export type Browser = BoundFacility<BrowserFacility<unknown>>
