import { SESSION_CONTINUITY_HANDOFF_COMPONENT } from '../rows/authorization/grants.ts'
import type { EntryObjectModule } from '../types.ts'
import { issueEntrySystemPrincipal } from './agent-host-principal.ts'

export const CONTINUITY_HANDOFF_PRINCIPAL_KEY = 'continuityHandoffPrincipal'
/** The system principal the session provider creates handoff successors and forwards inputs as. */
export const continuityHandoffPrincipal: EntryObjectModule = {
  name: CONTINUITY_HANDOFF_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(
      CONTINUITY_HANDOFF_PRINCIPAL_KEY,
      issueEntrySystemPrincipal(env, SESSION_CONTINUITY_HANDOFF_COMPONENT),
    )
  },
}
