import type { EntryObjectModule } from '../types.ts'
import { mcpNotificationPrincipalOf } from './principals.ts'

export const MCP_NOTIFICATION_PRINCIPAL_KEY = 'mcpNotificationPrincipal'
/** The system principal the notification adapter of MCP works as, handed to the row that makes endpoints sources of notifications only. */
export const mcpNotificationPrincipal: EntryObjectModule = {
  name: MCP_NOTIFICATION_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(MCP_NOTIFICATION_PRINCIPAL_KEY, mcpNotificationPrincipalOf(env))
  },
}
