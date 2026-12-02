import type { Actor, Calling, ProgramCalls } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ScheduleAuthor, ScheduleOwner } from '@omne-harness/schedule-contract'
import type { SessionId } from '@omne-harness/session-contract'
import type { ArchiveAuthor, ArchiveTarget } from './archive.ts'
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

/** The gate of an agent's archive cannot be judged: the current permission is read for the Agent action that makes a call (HS-52). */
const agentGate = (target: ArchiveTarget): ArchiveAuthor =>
  blocked(
    `an agent made this schedule: the gate of ${target.operation} is judged for the Agent action that makes the call, and no Agent action makes an archive; a person can make the schedule instead, or the Job can store it through DRB itself`,
  )

/** As whom an archive is done: the person who made the schedule, through the person's own call in the tenant's environment. */
export function archiveAuthorOf(
  ports: ArchiveAuthorPorts,
): (owner: ScheduleOwner, author: ScheduleAuthor, target: ArchiveTarget) => Promise<ArchiveAuthor> {
  return async (owner, author, target) => {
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
      return life.kind === 'open' ? agentGate(target) : life
    }
    const principal = ports.personCalls(tenant.value)
    if (principal === undefined)
      return { kind: 'unavailable', reason: 'the call of a person cannot be made now' }
    const asker = { tenant: drbTenant, principal }
    const by: Actor = { kind: 'person', principal: author.actorRef }
    const calling: Calling = (callTarget, args, accepted) =>
      ports.calls.call(asker, callTarget, args, {
        drb: target.drb,
        ...(accepted === undefined ? {} : { accepted }),
      })
    return { kind: 'ready', asker, by, calling }
  }
}
