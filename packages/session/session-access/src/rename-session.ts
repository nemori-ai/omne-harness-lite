import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { TITLE_CHARACTERS, foldTitle } from '@omne-harness/session-contract'
import { commitCall, refused, UNAVAILABLE, type Answer, type Body } from './answers.ts'
import type { BackgroundCallPorts } from './background-calls.ts'
import { controlOperation, loginEntryOrigin } from './derivation.ts'

/** The name as it is kept: folded; text that folds to nothing takes the name away, as null does. */
function nameOf(title: string | null): string | null | 'too-long' {
  const folded = title === null ? null : foldTitle(title)
  if (folded !== null && Array.from(folded).length > TITLE_CHARACTERS) return 'too-long'
  return folded
}

/** A person names the session, or takes the name away. The name is a declaration in the log of the
 * session; the row of the tenant's list follows it. The same control identity commits once. */
export async function renameSession(
  ports: BackgroundCallPorts,
  login: LoginIdentity,
  body: Body<'rename-session'>,
): Promise<Answer<'rename-session'>> {
  const title = nameOf(body.title)
  if (title === 'too-long') return { outcome: 'invalid', body: {} }
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const result = await commitCall(() =>
    faces.management.change({
      ...access,
      operation: controlOperation(caller.login, tenantText, access.session, body.controlId),
      declaration: {
        kind: 'title',
        value: title,
        authorization: loginEntryOrigin(caller.account, caller.login),
      },
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result) return refused('rename-session', result.failure)
  return { outcome: 'succeeded', body: { controlId: body.controlId, title } }
}
