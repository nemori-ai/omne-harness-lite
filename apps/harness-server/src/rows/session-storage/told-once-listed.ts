import { tenantCodec } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionCommand, SessionFailure } from '@omne-harness/session-contract'

/** Whether the tenant lists this session as it stands now, once what is still to be written of it is. */
export type Listed = (tenant: string, session: string) => Promise<boolean>

/** What others decide by reading the tenant's list: that a session is there and open, and which resource it works with. */
export function changesWhoUses(command: SessionCommand): boolean {
  switch (command.kind) {
    case 'create':
      return true
    case 'control':
      return command.input.intent.kind === 'unarchive'
    case 'change':
      return command.input.declaration.kind === 'workspace'
    default:
      return false
  }
}

/** The caller of such a command is told once the tenant lists it, so what comes after the answer is decided on a list
 *  that holds it, in whichever process. One whose place in the list was lost is asked for again under its own identity,
 *  and its place is written then. */
export async function toldOnceListed<T>(
  command: SessionCommand,
  answer: Outcome<T, SessionFailure>,
  listed: Listed,
  unavailable: (diagnostic: string) => Outcome<never, SessionFailure>,
): Promise<Outcome<T, SessionFailure>> {
  if (!changesWhoUses(command) || 'failure' in answer) return answer
  const text = tenantCodec.encode(command.input.tenant)
  return !text.ok || (await listed(text.value, command.input.session))
    ? answer
    : unavailable(`the session took the ${command.kind}; the tenant list does not hold it yet`)
}
