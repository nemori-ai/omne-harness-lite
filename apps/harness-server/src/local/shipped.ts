import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ServerSettings } from './settings.ts'

/** Where a release of the server carries the browser host program, from the root of the app. */
export const SHIPPED_BROWSER_APP = join('agent-browser', 'Omne Agent Browser.app')

/** Where it carries the helper that sees the desktop. */
export const SHIPPED_COMPUTER_HELPER = join('computer-helper', 'omne.app')

export type ShippedPrograms = Pick<ServerSettings, 'browserHost' | 'computerHelper'>

/** The programs a release carries at `appRoot`, used where the settings name none. */
export function shippedPrograms(appRoot: string): ShippedPrograms {
  const browserHost = join(appRoot, SHIPPED_BROWSER_APP, 'Contents', 'MacOS', 'Omne Agent Browser')
  const computerHelper = join(appRoot, SHIPPED_COMPUTER_HELPER)
  return {
    ...(existsSync(browserHost) ? { browserHost } : {}),
    ...(existsSync(computerHelper) ? { computerHelper } : {}),
  }
}
