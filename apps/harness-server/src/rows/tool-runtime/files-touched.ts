import type { Context } from '@deepseek-ai/cordis'
import { createFilesTouched } from '@omne-harness/session-adapters'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import type { LocalInvocationSourceInput } from '@omne-harness/tool-host-local'
import { sessionWorkOf } from './session-work.ts'

/** What a call that a program or `Tools` made did with files goes to the session whose work it is. */
export function filesTouchedBySession(
  root: Context,
): NonNullable<LocalInvocationSourceInput<unknown>['filesTouched']> {
  const coordinator = root.intercept(sessionKey, { caller: 'coordinator' })
  return createFilesTouched<unknown>({
    sessionOf: (principal, tenant) =>
      sessionWorkOf(principal, tenant)?.session as SessionId | undefined,
    receive() {
      const session = coordinator.get(sessionKey, false)
      return session === undefined ? undefined : given => session.reconciliation.receive(given)
    },
    warn: line => root.logger('tool-runtime').warn(line),
  })
}
