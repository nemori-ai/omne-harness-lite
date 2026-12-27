import type { EntryObjectModule } from '../types.ts'
import { toolOutcomesPrincipalOf } from './principals.ts'

export const TOOL_OUTCOMES_PRINCIPAL_KEY = 'toolOutcomesPrincipal'
/** The system principal the late outcomes of forwarded tool calls are sent as, handed to the row that sends them only. */
export const toolOutcomesPrincipal: EntryObjectModule = {
  name: TOOL_OUTCOMES_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(TOOL_OUTCOMES_PRINCIPAL_KEY, toolOutcomesPrincipalOf(env))
  },
}
