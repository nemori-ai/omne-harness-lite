import type { EntryObjectModule } from '../types.ts'
import { browserPrincipalOf } from './principals.ts'

export const BROWSER_PRINCIPAL_KEY = 'browserPrincipal'
/** The system principal the browser tells sessions as what a person did to their tabs, handed to its access row only. */
export const browserPrincipal: EntryObjectModule = {
  name: BROWSER_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(BROWSER_PRINCIPAL_KEY, browserPrincipalOf(env))
  },
}
