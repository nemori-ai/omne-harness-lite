import type { Context } from '@deepseek-ai/cordis'
import type { SessionAt } from '@omne-harness/guardian-plugin/cordis'
import type { CameFrom } from '@omne-harness/guardian-session'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import type {
  ScheduleCallContext,
  ScheduleId,
  ScheduleJobDetail,
  ScheduleJobs,
  ScheduleQueries,
  ScheduleRevisionView,
} from '@omne-harness/schedule-contract'
import { scheduleJobsKey, scheduleQueriesKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { standingOf, type SessionWorkPrincipals } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'

const WHO = 'guardian/purpose'
const REVISIONS = 500
/** What a schedule is for may have been written by any of these. */
const WRITES: ReadonlySet<ScheduleRevisionView['action']> = new Set([
  'create',
  'update',
  'reviseDraft',
  'replace',
])

/** A read as the owner of the tenant reads their own schedules. */
function asOwner({ tenant, session }: SessionAt): ScheduleCallContext | null {
  const tenantId = tenantCodec.encode(tenant)
  const account = accountCodec.encode(tenant.account)
  if (!tenantId.ok || !account.ok) return null
  return {
    principalRef: WHO,
    owner: { kind: 'tenant', tenantId: tenantId.value, ownerId: account.value },
    actor: { kind: 'human', actorRef: account.value },
    authContextRef: WHO,
    requestId: `${WHO}/${session}`,
    originatingSessionRef: null,
  }
}

type Job = Extract<CameFrom, { kind: 'job' }>

/** Who wrote what a schedule is for. Only where a person wrote it every time it was written are the words theirs. Null: it cannot be told now. */
export async function writtenBy(
  queries: Pick<ScheduleQueries, 'get' | 'revisions'>,
  caller: ScheduleCallContext,
  scheduleId: ScheduleId,
): Promise<Pick<Job, 'by'> | null> {
  const [view, page] = await Promise.all([
    queries.get(caller, { scheduleId }),
    queries.revisions(caller, { scheduleId, cursor: null, limit: REVISIONS }),
  ])
  if (view.kind !== 'ok' || page.kind !== 'ok' || page.value.nextCursor !== null) return null
  const { author, createdAt } = view.value
  const writers = page.value.items.filter(({ action }) => WRITES.has(action))
  if (author.kind === 'human' && writers.every(({ actor }) => actor.kind === 'human'))
    return { by: 'person' }
  return {
    by:
      author.kind === 'agent'
        ? { session: author.originatingSessionRef, atMs: Date.parse(createdAt) }
        : null,
  }
}

const isRunning = ({ run }: ScheduleJobDetail) => run.startedAt !== null && run.endedAt === null

/** The job a session works for now. Undefined: for none. Null: it cannot be told now. */
export async function jobOf(
  jobs: Pick<ScheduleJobs, 'ofExecution'>,
  queries: Pick<ScheduleQueries, 'get' | 'revisions'>,
  caller: ScheduleCallContext,
  session: string,
): Promise<Job | undefined | null> {
  const found = await jobs.ofExecution(caller, { executionRef: session, limit: 1 })
  if (found.kind !== 'ok') return null
  const [job] = found.value
  if (job === undefined || !isRunning(job) || job.purpose.kind !== 'execution') return undefined
  const { work } = job.purpose
  if (work.kind !== 'agent') return undefined
  const { purpose } = work.instruction
  if (job.scheduleId === null)
    return { kind: 'job', purpose, by: job.run.origin === 'human' ? 'person' : null }
  const written = await writtenBy(queries, caller, job.scheduleId)
  return written === null ? null : { kind: 'job', purpose, ...written }
}

/** Where a session came from: a job before anything else, then whoever sent it out or handed it over. */
export async function cameFrom(
  ctx: Context,
  principals: SessionWorkPrincipals<unknown> | undefined,
  at: SessionAt,
): Promise<CameFrom | null> {
  const issued = await principals?.forSession({ actor: 'coordinator', ...at })
  if (issued === undefined || 'failure' in issued) return null
  const work = await sessionWorkReaderOf(ctx)({ principal: issued.ok, ...at })
  if (work === undefined || 'failure' in work) return null
  const jobs = ctx.get(scheduleJobsKey, false)
  const queries = ctx.get(scheduleQueriesKey, false)
  const caller = asOwner(at)
  if (caller === null) return null
  if (jobs !== undefined && queries !== undefined) {
    const job = await jobOf(jobs, queries, caller, at.session)
    if (job !== undefined) return job
  } else if (work.ok.creation.purpose === 'schedule') return null
  const { relation } = standingOf(work.ok)
  switch (relation.kind) {
    case 'main':
      return { kind: 'main' }
    case 'child':
      return { kind: 'child', session: relation.parent }
    case 'handoff':
      return { kind: 'handoff', session: relation.origin }
  }
}
