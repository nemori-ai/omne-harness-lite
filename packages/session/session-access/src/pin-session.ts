import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { commitCall, refused, UNAVAILABLE, type Answer, type Body } from './answers.ts'
import type { BackgroundCallPorts } from './background-calls.ts'
import { controlOperation, loginEntryOrigin } from './derivation.ts'

/** A person keeps the session at the head of the list, or lets it go: a declaration in its log, as its name is. */
export async function pinSession(
  ports: BackgroundCallPorts,
  login: LoginIdentity,
  body: Body<'pin-session'>,
): Promise<Answer<'pin-session'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const { controlId, pinned } = body
  const result = await commitCall(() =>
    faces.management.change({
      ...access,
      operation: controlOperation(caller.login, tenantText, access.session, controlId),
      declaration: {
        kind: 'pinned',
        value: pinned,
        authorization: loginEntryOrigin(caller.account, caller.login),
      },
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result) return refused('pin-session', result.failure)
  return { outcome: 'succeeded', body: { controlId, pinned } }
}
