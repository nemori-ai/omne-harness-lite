import { inputSourceName, type InputSourceDeclaration } from '@omne-harness/session-contract'

/** The source by which a delivery unit becomes an input of the session it is for. The name is in the log. */
export const NOTIFICATION_INPUT_SOURCE = inputSourceName('notification.delivery')

/** The declaration to register with Session: it accepts the system component of notifications and wakes the session. */
export function notificationInputSource(component: string): InputSourceDeclaration {
  return {
    name: NOTIFICATION_INPUT_SOURCE,
    label: 'Notification',
    accepts: { subject: 'system', component, screened: false },
    wake: 'always',
  }
}
