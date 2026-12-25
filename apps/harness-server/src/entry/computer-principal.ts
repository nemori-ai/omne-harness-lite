import type { EntryObjectModule } from '../types.ts'
import { computerPrincipalOf } from './principals.ts'

export const COMPUTER_PRINCIPAL_KEY = 'computerPrincipal'
/** The system principal that tells sessions what a person stopped on the desktop, handed to its access row only. */
export const computerPrincipal: EntryObjectModule = {
  name: COMPUTER_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(COMPUTER_PRINCIPAL_KEY, computerPrincipalOf(env))
  },
}
