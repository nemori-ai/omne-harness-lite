import type { EntryObjectModule } from '../types.ts'
import { modelToolsPrincipalOf } from './principals.ts'

export const MODEL_TOOLS_PRINCIPAL_KEY = 'modelToolsPrincipal'
/** The system principal Models works as, handed to the row that sends its late results only. */
export const modelToolsPrincipal: EntryObjectModule = {
  name: MODEL_TOOLS_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(MODEL_TOOLS_PRINCIPAL_KEY, modelToolsPrincipalOf(env))
  },
}
