import type { Context } from '@deepseek-ai/cordis'
import type { ScheduleCallContext, ScheduleDelivery } from '@omne-harness/schedule-contract'
import { scheduleJobsKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { formalTextOf, type ArchiveContent } from './archive.ts'

const WHO = 'drb/archive'
const unavailable = (reason: string): ArchiveContent => ({ kind: 'unavailable', reason })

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
  const context: ScheduleCallContext = {
    principalRef: WHO,
    owner,
    actor: { kind: 'human', actorRef: owner.ownerId },
    authContextRef: WHO,
    requestId: `${WHO}/${jobId}`,
    originatingSessionRef: null,
  }
  const read = await jobs.get(context, { jobId }).catch(() => undefined)
  if (read === undefined) return unavailable('the Job detail did not answer')
  if (read.kind !== 'ok') return unavailable(`the Job detail answered ${read.error.code}`)
  const text = formalTextOf(read.value)
  return text === null
    ? unavailable('the Job detail names no session account to archive')
    : { kind: 'read', text }
}
