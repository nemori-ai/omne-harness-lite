import { z } from 'zod'
import {
  advanceNotice,
  resultNoticeOf,
  type DispatchDelivery,
  type NoticeFacts,
} from '@omne-harness/schedule'
import {
  ScheduleDeliveryItemSchema,
  ScheduleDeliveryResultSchema,
  ScheduleInstantSchema,
  ScheduleNoticeStateSchema,
  type ScheduleDeliveryItem,
  type ScheduleJobDelivery,
  type ScheduleOwner,
} from '@omne-harness/schedule-contract'
import type { ParticipantPort, ReadPort } from '@omne-harness/sql-contract/worker'
import { canonical, equal } from './encoding.ts'
import { readJob, recordNotice, type JobRecord } from './dispatch-jobs.ts'
import { readRecord } from './records.ts'

const stored = z.strictObject({
  at: ScheduleInstantSchema,
  carrier: z.strictObject({ kind: ScheduleDeliveryItemSchema, ref: z.string().min(1).nullable() }),
  target: z.string().min(1).nullable(),
  result: ScheduleDeliveryResultSchema,
  ref: z.string().min(1).nullable(),
  refusal: z.string().min(1).nullable(),
})

const ORDER: Readonly<Record<ScheduleDeliveryItem, number>> = {
  publication: 0,
  return: 1,
  archive: 2,
}

function parseRow(row: readonly unknown[]) {
  return {
    jobId: z.string().parse(row[0]),
    item: ScheduleDeliveryItemSchema.parse(row[1]),
    state: ScheduleNoticeStateSchema.parse(row[2]),
    ...stored.parse(JSON.parse(z.string().parse(row[3]))),
  }
}
type Row = ReturnType<typeof parseRow>

const columns = 'job_id, item, state, delivery'
const operationKey = (jobId: string, item: ScheduleDeliveryItem) => `${jobId}:${item}`
const byItem = (left: Row, right: Row) => ORDER[left.item] - ORDER[right.item]

/** Every delivery of one Job, in the order publication, return, archive. */
export function jobDeliveries(
  port: ReadPort,
  owner: ScheduleOwner,
  jobId: string,
): ScheduleJobDelivery[] {
  return port
    .execute(`SELECT ${columns} FROM sc_job_deliveries WHERE owner = ? AND job_id = ? LIMIT 3`, [
      canonical(owner),
      jobId,
    ])
    .rows.map(parseRow)
    .toSorted(byItem)
    .map(({ item, state, at, target, result, ref, refusal }) => ({
      item,
      state,
      at,
      operationKey: operationKey(jobId, item),
      target,
      result,
      ref,
      refusal,
    }))
}

function askedOf({ purpose }: JobRecord): string | null {
  const work = purpose.kind === 'execution' ? purpose.work : null
  return work?.kind === 'agent' ? work.instruction.purpose : null
}

/** The deliveries of this owner not yet taken or refused, earliest first, each with the facts of its Job a carrier needs. */
export function pendingDeliveries(
  port: ReadPort,
  owner: ScheduleOwner,
  limit: number,
): DispatchDelivery[] {
  const rows = port
    .execute(
      `SELECT ${columns} FROM sc_job_deliveries WHERE owner = ? AND state IN ('pending', 'unknown') LIMIT 200`,
      [canonical(owner)],
    )
    .rows.map(parseRow)
    .toSorted((left, right) =>
      left.at === right.at
        ? left.jobId === right.jobId
          ? byItem(left, right)
          : left.jobId < right.jobId
            ? -1
            : 1
        : left.at < right.at
          ? -1
          : 1,
    )
    .slice(0, limit)
  return rows.flatMap(row => {
    const job = readJob(port, owner, row.jobId)
    const { body } = job?.summary ?? {}
    if (job === null || body?.kind !== 'execution' || body.executionState !== 'concluded') return []
    const schedule =
      job.scheduleId === null ? null : readRecord(port, owner, job.scheduleId as never)
    return [
      {
        delivery: {
          owner,
          author: schedule?.view.author ?? null,
          jobId: job.summary.jobId,
          scheduleId: job.scheduleId as never,
          label: schedule?.view.definition.label ?? null,
          asked: askedOf(job),
          item: row.item,
          carrier: row.carrier,
          target: row.target,
          operationKey: operationKey(row.jobId, row.item),
          outcome: body.outcome,
          reason: job.reason,
          executionRef: body.executionRef,
          result: row.result as never,
          content: { kind: 'job', jobId: job.summary.jobId, executionRef: body.executionRef },
          at: row.at as never,
        },
        facts: { state: row.state, ref: row.ref, refusal: row.refusal },
      },
    ]
  })
}

const moves = (from: NoticeFacts, next: NoticeFacts) => {
  const signal =
    next.state === 'handed'
      ? ({ kind: 'taken', ref: next.ref ?? '' } as const)
      : next.state === 'refused'
        ? ({ kind: 'refused', reason: next.refusal ?? '' } as const)
        : ({ kind: next.state === 'unknown' ? 'unknown' : 'absent' } as const)
  const step = advanceNotice(from, signal)
  return step.kind === 'move' && equal(step.next, next)
}

/** Moves one delivery under the lock when its stored facts are still `from`; no other delivery of the Job, nor the Job, is touched.
 * A publication that took writes the event its attention asks for, pending, in the same commit. */
export function commitDelivery(
  port: ParticipantPort,
  input: Readonly<{
    owner: ScheduleOwner
    jobId: string
    item: ScheduleDeliveryItem
    from: NoticeFacts
    next: NoticeFacts
    at: string
  }>,
): boolean {
  const found = port.execute(
    `SELECT ${columns} FROM sc_job_deliveries WHERE owner = ? AND job_id = ? AND item = ? LIMIT 1`,
    [canonical(input.owner), input.jobId, input.item],
  ).rows[0]
  if (found === undefined) return false
  const row = parseRow(found)
  const facts: NoticeFacts = { state: row.state, ref: row.ref, refusal: row.refusal }
  if (!equal(facts, input.from) || !moves(facts, input.next)) return false
  const { jobId: _job, item: _item, state: _state, ...kept } = row
  port.execute(
    'UPDATE sc_job_deliveries SET state = ?, delivery = ? WHERE owner = ? AND job_id = ? AND item = ?',
    [
      input.next.state,
      canonical({ ...kept, ref: input.next.ref, refusal: input.next.refusal }),
      canonical(input.owner),
      input.jobId,
      input.item,
    ],
  )
  const job = readJob(port, input.owner, input.jobId)
  const work = job?.purpose.kind === 'execution' ? job.purpose.work : null
  const event = resultNoticeOf(work, input.item, input.next)
  if (event !== null)
    recordNotice(port, input.owner, { jobId: input.jobId, event, at: input.at, reason: null })
  return true
}
