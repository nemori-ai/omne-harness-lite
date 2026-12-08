import type { EntryObjectModule } from '../types.ts'
import { livePrincipalOf } from './principals.ts'

export const LIVE_PRINCIPAL_KEY = 'livePrincipal'
/** The system principal Live gives the entries of a call's input sources as, handed to the row live only. */
export const livePrincipal: EntryObjectModule = {
  name: LIVE_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(LIVE_PRINCIPAL_KEY, livePrincipalOf(env))
  },
}
