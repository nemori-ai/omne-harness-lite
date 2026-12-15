import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** Where a release of the server carries the browser host program, from the root of the app. */
export const SHIPPED_BROWSER_APP = join('agent-browser', 'Omne Agent Browser.app')

/** The host program a release carries at `appRoot`, when it carries one. */
export function shippedBrowserHost(appRoot: string): string | undefined {
  const executable = join(appRoot, SHIPPED_BROWSER_APP, 'Contents', 'MacOS', 'Omne Agent Browser')
  return existsSync(executable) ? executable : undefined
}
