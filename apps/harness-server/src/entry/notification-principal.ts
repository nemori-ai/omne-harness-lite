import type { EntryObjectModule } from '../types.ts'
import { notificationPrincipalOf } from './principals.ts'

export const NOTIFICATION_PRINCIPAL_KEY = 'notificationPrincipal'
/** The system principal notifications work as, handed to the row that puts deliveries into sessions only. */
export const notificationPrincipal: EntryObjectModule = {
  name: NOTIFICATION_PRINCIPAL_KEY,
  implementation: 'real',
  install(scope, env) {
    scope.provide(NOTIFICATION_PRINCIPAL_KEY, notificationPrincipalOf(env))
  },
}
