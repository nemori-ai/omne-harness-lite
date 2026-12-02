import type { Actor, Calling, DrbId, ProgramCalls } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ScheduleArchiveRequest } from '@omne-harness/schedule-contract'
import type { SessionId } from '@omne-harness/session-contract'
import type { ArchiveAuthor } from './archive.ts'
import { drbTenantOf } from './targets.ts'

/** Whether the session an agent made the schedule in can still act. */
export type SessionLife =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'blocked' | 'unavailable'; reason: string }>

export type ArchiveAuthorPorts = Readonly<{
  /** The principal a call of a person in this tenant is made as; undefined while it cannot be issued. */
  personCalls(tenant: TenantId): unknown
  /** Calls made in the tenant's environment, judging no asker. */
  calls: Pick<ProgramCalls, 'call'>
  sessionLife(tenant: TenantId, session: SessionId): Promise<SessionLife>
}>

const blocked = (reason: string): ArchiveAuthor => ({ kind: 'blocked', reason })

/** As whom an archive is done: the person who made the schedule, or the agent while its session is not archived.
 * Either way the call is a top-level call in the tenant's environment, recorded in DRB as the author's. */
export function archiveAuthorOf(
  ports: ArchiveAuthorPorts,
): (request: ScheduleArchiveRequest, drb: DrbId) => Promise<ArchiveAuthor> {
  return async (request, drb) => {
    const { owner, author } = request
    if (owner.kind !== 'tenant')
      return blocked('a schedule of the system has no tenant to archive in')
    if (author.kind === 'system')
      return blocked('a schedule the system made has no person or agent to archive as')
    const tenant = tenantCodec.parse(owner.tenantId)
    const drbTenant = tenant.ok ? drbTenantOf(tenant.value) : null
    if (!tenant.ok || drbTenant === null)
      return blocked('the owner of the schedule names no tenant')
    if (author.kind === 'agent') {
      const life = await ports.sessionLife(tenant.value, author.originatingSessionRef as SessionId)
      if (life.kind !== 'open') return life
    }
    const principal = ports.personCalls(tenant.value)
    if (principal === undefined)
      return { kind: 'unavailable', reason: 'the call of a person cannot be made now' }
    const asker = { tenant: drbTenant, principal }
    const by: Actor =
      author.kind === 'human'
        ? { kind: 'person', principal: author.actorRef }
        : { kind: 'agent', principal: author.actorRef, consumer: author.originatingSessionRef }
    const calling: Calling = (target, args, accepted) =>
      ports.calls.call(asker, target, args, {
        drb,
        ...(accepted === undefined ? {} : { accepted }),
      })
    return { kind: 'ready', asker, by, calling }
  }
}
