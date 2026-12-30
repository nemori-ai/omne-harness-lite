import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionAccess, SessionFailure } from '@omne-harness/session-contract'
import {
  commitCall,
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'
import { controlOperation } from './derivation.ts'
import type { OpenedWork, PrincipalFact, SessionDenial, SessionDenials } from './ports.ts'

export type SessionDenialPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  factOf(principal: Principal): PrincipalFact | undefined
  openedWork: () => OpenedWork | undefined
  denials: () => SessionDenials | undefined
}>

type Denials = Readonly<{ denials: readonly SessionDenial[] }>

async function denialsNow(
  ports: SessionDenialPorts,
  access: SessionAccess<Principal>,
): Promise<Denials | Readonly<{ failure: SessionFailure }> | Refusal> {
  const read = ports.openedWork()
  const denials = ports.denials()
  if (read === undefined || denials === undefined) return UNAVAILABLE
  const work = await readCall(() => read(access))
  if (work === 'basis-unavailable') return UNAVAILABLE
  return 'failure' in work ? work : { denials: denials.read(access.tenant, work.ok) }
}

export async function listSessionDenials(
  ports: SessionDenialPorts,
  login: LoginIdentity,
  body: Body<'list-session-denials'>,
): Promise<Answer<'list-session-denials'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const now = await denialsNow(ports, admitted.access)
  if ('outcome' in now) return now
  if ('failure' in now) return refused('list-session-denials', now.failure)
  return {
    outcome: 'succeeded',
    body: { denials: now.denials.map(({ liftedBy: _declaration, ...denial }) => denial) },
  }
}

/** A person takes back what they prohibited for this session: the commit checks the revision it was read at. */
export async function liftSessionDenial(
  ports: SessionDenialPorts,
  login: LoginIdentity,
  body: Body<'lift-session-denial'>,
): Promise<Answer<'lift-session-denial'>> {
  const admitted = await ports.admit(login, body.tenant, body.session)
  if ('outcome' in admitted) return admitted
  const { access, tenantText, faces } = admitted
  const caller = ports.factOf(access.principal)
  if (caller === undefined) return UNAVAILABLE
  const now = await denialsNow(ports, access)
  if ('outcome' in now) return now
  if ('failure' in now) return refused('lift-session-denial', now.failure)
  const { controlId, capabilityId, enforcementKey, target } = body
  const found = now.denials.find(
    denial =>
      denial.capabilityId === capabilityId &&
      denial.enforcementKey === enforcementKey &&
      denial.target === target,
  )
  if (found === undefined) return { outcome: 'not-found', body: {} }
  const result = await commitCall(() =>
    faces.management.change({
      ...access,
      operation: controlOperation(caller.login, tenantText, access.session, controlId),
      declaration: found.liftedBy,
    }),
  )
  if (result === 'unknown') return { outcome: 'unknown' }
  if ('failure' in result)
    return result.failure.kind === 'changed'
      ? { outcome: 'conflict', body: {} }
      : refused('lift-session-denial', result.failure)
  return { outcome: 'succeeded', body: { controlId } }
}
