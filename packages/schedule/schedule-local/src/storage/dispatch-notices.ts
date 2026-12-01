import { z } from 'zod'
import { advanceNotice, type DispatchNotice, type NoticeFacts } from '@omne-harness/schedule'
import {
  ScheduleInstantSchema,
  ScheduleNoticeEventSchema,
  ScheduleNoticeStateSchema,
  type ScheduleJobNotice,
  type ScheduleNoticeEvent,
  type ScheduleOwner,
} from '@omne-harness/schedule-contract'
import type { ParticipantPort, ReadPort } from '@omne-harness/sql-contract/worker'
import { canonical, equal } from './encoding.ts'
import { jobRecordSchema, readJob, saveJob, type JobRecord } from './dispatch-jobs.ts'
import { readRecord } from './records.ts'

const stored = z.strictObject({
  at: ScheduleInstantSchema,
  reason: z.string().nullable(),
  ref: z.string().min(1).nullable(),
  refusal: z.string().min(1).nullable(),
})

function parseRow(row: readonly unknown[]) {
  const notice = stored.parse(JSON.parse(z.string().parse(row[3])))
  return {
    jobId: z.string().parse(row[0]),
    event: ScheduleNoticeEventSchema.parse(row[1]),
    state: ScheduleNoticeStateSchema.parse(row[2]),
    ...notice,
  }
}

const columns = 'job_id, event, state, notice'
const key = (row: Readonly<{ at: string; jobId: string; event: string }>) =>
  `${row.at}\u0000${row.jobId}\u0000${row.event}`
const byTime = <T extends Readonly<{ at: string; event: string }>>(left: T, right: T) =>
  key({ jobId: '', ...left }) < key({ jobId: '', ...right }) ? -1 : 1

/** Every event of one Job, earliest first. */
export function jobNotices(
  port: ReadPort,
  owner: ScheduleOwner,
  jobId: string,
): ScheduleJobNotice[] {
  return port
    .execute(`SELECT ${columns} FROM sc_job_notices WHERE owner = ? AND job_id = ? LIMIT 10`, [
      canonical(owner),
      jobId,
    ])
    .rows.map(parseRow)
    .map(({ event, state, at, ref, refusal }) => ({ event, state, at, ref, refusal }))
    .toSorted(byTime)
}

/** The events of this owner not yet handed over, earliest first, each with what is told and how far it got. */
export function pendingNotices(
  port: ReadPort,
  owner: ScheduleOwner,
  limit: number,
): DispatchNotice[] {
  const rows = port
    .execute(
      "SELECT job_id, event, state, notice FROM sc_job_notices WHERE owner = ? AND state IN ('pending', 'unknown') LIMIT 200",
      [canonical(owner)],
    )
    .rows.map(parseRow)
    .toSorted((left, right) => (key(left) < key(right) ? -1 : 1))
    .slice(0, limit)
  return rows.flatMap(notice => {
    const job = readJob(port, owner, notice.jobId)
    if (job === null) return []
    const schedule =
      job.scheduleId === null ? null : readRecord(port, owner, job.scheduleId as never)
    return [
      {
        notice: {
          owner,
          jobId: job.summary.jobId,
          scheduleId: job.scheduleId as never,
          label: schedule?.view.definition.label ?? null,
          event: notice.event,
          at: notice.at as never,
          reason: notice.reason,
          content:
            notice.event === 'due' && job.purpose.kind === 'reminder' ? job.purpose.content : null,
        },
        facts: { state: notice.state, ref: notice.ref, refusal: notice.refusal },
      },
    ]
  })
}

function readNotice(port: ReadPort, owner: ScheduleOwner, jobId: string, event: string) {
  const row = port.execute(
    `SELECT ${columns} FROM sc_job_notices WHERE owner = ? AND job_id = ? AND event = ? LIMIT 1`,
    [canonical(owner), jobId, event],
  ).rows[0]
  return row === undefined ? null : parseRow(row)
}

const moves = (from: NoticeFacts, next: NoticeFacts) => {
  if (next.state === from.state) return false
  const signal =
    next.state === 'handed'
      ? ({ kind: 'taken', ref: next.ref ?? '' } as const)
      : next.state === 'refused'
        ? ({ kind: 'refused', reason: next.refusal ?? '' } as const)
        : ({ kind: next.state === 'unknown' ? 'unknown' : 'absent' } as const)
  const step = advanceNotice(from, signal)
  return step.kind === 'move' && equal(step.next, next)
}

/** A reminder's Job ends with its notice: taken is available, refused is failed, unknown stays open. */
function settled(job: JobRecord, jobId: string, next: NoticeFacts, at: string): JobRecord | null {
  const { body } = job.summary
  if (body.kind !== 'notification' || next.state === 'pending') return null
  const ends = next.state !== 'unknown'
  return jobRecordSchema.parse({
    ...job,
    reason: next.state === 'refused' ? next.refusal : job.reason,
    summary: {
      ...job.summary,
      revision: job.summary.revision + 1,
      body: {
        ...body,
        notificationId: next.state === 'handed' ? next.ref : body.notificationId,
        primaryOutcome:
          next.state === 'handed'
            ? 'durableAvailable'
            : next.state === 'refused'
              ? 'failed'
              : 'unknown',
        durableAvailableReceiptRef: next.state === 'handed' ? `${jobId}:due` : null,
      },
    },
    run: { ...job.run, endedAt: ends ? (job.run.endedAt ?? at) : job.run.endedAt },
  })
}

/** Moves one notice under the lock when the stored facts are still `from`; a reminder's Job settles in the same commit. */
export function commitNotice(
  port: ParticipantPort,
  input: Readonly<{
    owner: ScheduleOwner
    jobId: string
    event: ScheduleNoticeEvent
    from: NoticeFacts
    next: NoticeFacts
    at: string
  }>,
): boolean {
  const row = readNotice(port, input.owner, input.jobId, input.event)
  if (row === null) return false
  const facts: NoticeFacts = { state: row.state, ref: row.ref, refusal: row.refusal }
  if (!equal(facts, input.from) || !moves(facts, input.next)) return false
  port.execute(
    'UPDATE sc_job_notices SET state = ?, notice = ? WHERE owner = ? AND job_id = ? AND event = ?',
    [
      input.next.state,
      canonical({
        at: row.at,
        reason: row.reason,
        ref: input.next.ref,
        refusal: input.next.refusal,
      }),
      canonical(input.owner),
      input.jobId,
      input.event,
    ],
  )
  if (input.event !== 'due') return true
  const job = readJob(port, input.owner, input.jobId)
  const next = job === null ? null : settled(job, input.jobId, input.next, input.at)
  if (next !== null)
    saveJob(port, input.owner, next, { kind: 'notice', state: input.next.state, at: input.at })
  return true
}
