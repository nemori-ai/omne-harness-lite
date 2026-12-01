import type { EntryObjectModule } from '../types.ts'
import { drbPrincipalOf } from './principals.ts'

export const DRB_PRINCIPAL_KEY = 'drbPrincipal'
/** The system principal DRB's consumers port works as, handed to the row that adapts sessions to DRB only. */
export const drbPrincipal: EntryObjectModule = {
  name: DRB_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(DRB_PRINCIPAL_KEY, drbPrincipalOf(env))
  },
}
