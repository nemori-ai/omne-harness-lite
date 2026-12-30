import { succeed } from '@omne-harness/operation-result'
import type { ToolPlaces } from '../../src/entry/tool-layers.ts'

/** A machine without a sandbox, and every tool as the system works it out. */
export const noSandbox: ToolPlaces = async () => succeed({ sandbox: false, permission: 'computed' })
