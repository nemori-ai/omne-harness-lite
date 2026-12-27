import type { EntryObjectModule } from '../types.ts'
import { workspacePrincipalOf } from './principals.ts'

export const WORKSPACE_PRINCIPAL_KEY = 'workspacePrincipal'
/** The system principal the workspace works as where it tells a session what became of its copies. */
export const workspacePrincipal: EntryObjectModule = {
  name: WORKSPACE_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(WORKSPACE_PRINCIPAL_KEY, workspacePrincipalOf(env))
  },
}
