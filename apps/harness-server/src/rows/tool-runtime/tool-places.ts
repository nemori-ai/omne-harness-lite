import { succeed } from '@omne-harness/operation-result'
import type { ToolPlaces } from '../../entry/tool-layers.ts'

const ON_THE_HOST = Object.freeze({ sandbox: false, permission: 'computed' } as const)

/** Where the starts of each tool may land here. */
export const toolPlacesOf = (): ToolPlaces => async () => succeed(ON_THE_HOST)
