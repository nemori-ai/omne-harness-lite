import type { Context } from '@deepseek-ai/cordis'
import type {
  ScheduleCallContext,
  ScheduleDelivery,
  ScheduleId,
  ScheduleOwner,
  ScheduleView,
} from '@omne-harness/schedule-contract'
import { scheduleJobsKey, scheduleQueriesKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { formalTextOf, type ArchiveContent } from './archive.ts'

const WHO = 'drb/archive'
const unavailable = (reason: string): ArchiveContent => ({ kind: 'unavailable', reason })

/** A read as the owner of the tenant reads its own schedules and Jobs. */
const asOwner = (
  owner: Extract<ScheduleOwner, { kind: 'tenant' }>,
  of: string,
): ScheduleCallContext => ({
  principalRef: WHO,
  owner,
  actor: { kind: 'human', actorRef: owner.ownerId },
  authContextRef: WHO,
  requestId: `${WHO}/${of}`,
  originatingSessionRef: null,
})

/** The schedule a delivery is of, as its owner reads it now; undefined while it cannot be read. */
export async function scheduleViewOf(
  ctx: Context,
  owner: ScheduleOwner,
  scheduleId: ScheduleId,
): Promise<ScheduleView | undefined> {
  const queries = ctx.get(scheduleQueriesKey, false)
  if (queries === undefined || owner.kind !== 'tenant') return undefined
  const read = await queries.get(asOwner(owner, scheduleId), { scheduleId })
  return read.kind === 'ok' ? read.value : undefined
}

/** The formal result of the Job a delivery names, read through its Job detail as its owner reads it; never the raw report. */
export async function jobContentOf(
  ctx: Context,
  delivery: ScheduleDelivery,
): Promise<ArchiveContent> {
  const jobs = ctx.get(scheduleJobsKey, false)
  if (jobs === undefined) return unavailable('the Jobs of schedule cannot be read now')
  const { jobId } = delivery.content
  const { owner } = delivery
  if (owner.kind !== 'tenant') return unavailable('a Job of the system is not archived')
  const read = await jobs.get(asOwner(owner, jobId), { jobId }).catch(() => undefined)
  if (read === undefined) return unavailable('the Job detail did not answer')
  if (read.kind !== 'ok') return unavailable(`the Job detail answered ${read.error.code}`)
  const text = formalTextOf(read.value)
  return text === null
    ? unavailable('the Job detail names no session account to archive')
    : { kind: 'read', text }
}
