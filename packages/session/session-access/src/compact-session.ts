import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import { commitCall, refused, UNAVAILABLE, type Answer, type Body } from './answers.ts'
import { controlOperation } from './derivation.ts'
import type { RetryRunPorts } from './retry-run.ts'

/** A person asks the session to compact; the session judges where it stands and answers. */
export async function compactSession(
  ports: RetryRunPorts,
  login: LoginIdentity,
  body: Body<'compact-session'>,
): Promise<Answer<'compact-session'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const result = await commitCall(() =>
    faces.work.compactSession({
      ...access,
      operation: controlOperation(caller.login, tenantText, access.session, body.controlId),
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('ok' in result) {
    const starts = result.ok.kind === 'accepted' ? result.ok.starts : null
    return { outcome: 'succeeded', body: { kind: result.ok.kind, starts } }
  }
  const { failure } = result
  if (failure.kind === 'frozen')
    return { outcome: 'frozen', body: { capability: failure.verdict?.capability ?? null } }
  if (failure.kind === 'changed') return { outcome: 'conflict', body: { reason: 'changed' } }
  return refused('compact-session', failure)
}
