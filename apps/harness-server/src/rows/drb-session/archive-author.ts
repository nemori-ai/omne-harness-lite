import type { Actor, Calling, ProgramCalls } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  archiveStandingFor,
  type ScheduleDelivery,
  type ScheduleId,
  type ScheduleOwner,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import { NO_AUTHOR, type ArchiveAuthor, type ArchiveTarget } from './archive.ts'
import { drbTenantOf } from './targets.ts'

export type ArchiveAuthorPorts = Readonly<{
  /** The principal a call of a person in this tenant is made as; undefined while it cannot be issued. */
  personCalls(tenant: TenantId): unknown
  /** Calls made in the tenant's environment, judging no asker. */
  calls: Pick<ProgramCalls, 'call'>
  /** The schedule as its owner reads it now; undefined while it cannot be read. */
  scheduleOf(owner: ScheduleOwner, schedule: ScheduleId): Promise<ScheduleView | undefined>
}>

type Refusal = Exclude<ArchiveAuthor, { kind: 'ready' }>
type Decider = Readonly<{ kind: 'person'; ref: string }> | Refusal
const blocked = (reason: string): Refusal => ({ kind: 'blocked', reason })
const waiting = (reason: string): Refusal => ({ kind: 'unavailable', reason })

/** The person an archive is decided by. A person who made the schedule decides it; for a schedule an agent made no Agent action makes an archive, so its owner decides once, on the schedule, for that target. The confirmation is read from the schedule each time and kept nowhere here. */
async function deciderOf(ports: ArchiveAuthorPorts, delivery: ScheduleDelivery): Promise<Decider> {
  const { author, owner, scheduleId, target } = delivery
  if (author === null) return blocked(NO_AUTHOR)
  if (author.kind === 'system')
    return blocked('a schedule the system made has no person or agent to archive as')
  if (author.kind === 'human') return { kind: 'person', ref: author.actorRef }
  if (scheduleId === null) return blocked('a Job of no schedule has no owner to confirm it')
  const view = await ports.scheduleOf(owner, scheduleId).catch(() => undefined)
  if (view === undefined) return waiting('the schedule of this Job cannot be read now')
  const standing = archiveStandingFor(view, target)
  return standing.kind === 'confirmed'
    ? { kind: 'person', ref: standing.by }
    : waiting(
        'an agent made this schedule, and its owner has not confirmed this archive on the schedule',
      )
}

/** As whom an archive is done: the person who decides it, through that person's own call in the tenant's environment. */
export function archiveAuthorOf(
  ports: ArchiveAuthorPorts,
): (delivery: ScheduleDelivery, target: ArchiveTarget) => Promise<ArchiveAuthor> {
  return async (delivery, target) => {
    const { owner } = delivery
    if (owner.kind !== 'tenant')
      return blocked('a schedule of the system has no tenant to archive in')
    const tenant = tenantCodec.parse(owner.tenantId)
    const drbTenant = tenant.ok ? drbTenantOf(tenant.value) : null
    if (!tenant.ok || drbTenant === null)
      return blocked('the owner of the schedule names no tenant')
    const decider = await deciderOf(ports, delivery)
    if (decider.kind !== 'person') return decider
    const principal = ports.personCalls(tenant.value)
    if (principal === undefined)
      return { kind: 'unavailable', reason: 'the call of a person cannot be made now' }
    const asker = { tenant: drbTenant, principal }
    const by: Actor = { kind: 'person', principal: decider.ref }
    const calling: Calling = (callTarget, args, accepted) =>
      ports.calls.call(asker, callTarget, args, {
        drb: target.drb,
        ...(accepted === undefined ? {} : { accepted }),
      })
    return { kind: 'ready', asker, by, calling }
  }
}
