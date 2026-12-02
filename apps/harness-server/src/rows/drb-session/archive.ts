import { createHash } from 'node:crypto'
import {
  drbIdSchema,
  type Actor,
  type Asker,
  type Calling,
  type Done,
  type DrbId,
  type DrbServices,
  type Json,
  type Outcome,
} from '@omne-harness/drb-contract'
import type {
  ScheduleAuthor,
  ScheduleDelivery,
  ScheduleDeliveryCarrier,
  ScheduleJobDetail,
  ScheduleNoticeAnswer,
  ScheduleNoticeStanding,
  ScheduleOwner,
} from '@omne-harness/schedule-contract'

export const DRB_ARCHIVE = 'drb'
/** How many fresh keys one result may take when DRB answers that the call of a key was not made. */
const KEYS = 8

export type ArchiveTarget = Readonly<{ drb: DrbId; operation: string; name: string }>
export type ArchiveAnswer =
  | Readonly<{ kind: 'archived'; ref: string; recalled: boolean }>
  | Readonly<{ kind: 'blocked' | 'failed' | 'unavailable' | 'unknown'; reason: string }>
type Refusal = Extract<ArchiveAnswer, { reason: string }>

/** The target `<drb>:<member path>.<operation>:<file name>`; a text saying what is wrong otherwise. */
export function archiveTargetOf(targetRef: string): ArchiveTarget | string {
  const first = targetRef.indexOf(':')
  const last = targetRef.lastIndexOf(':')
  const drb = drbIdSchema.safeParse(targetRef.slice(0, first))
  const operation = targetRef.slice(first + 1, last)
  const name = targetRef.slice(last + 1)
  if (first < 0 || first === last || !drb.success || operation === '' || name === '')
    return `an archive into a DRB is written <drb>:<member>.<operation>:<file name>, not ${targetRef}`
  return { drb: drb.data, operation, name }
}

/** The name of one period's file: the time it was due (to the second, UTC), else the result's own identity, before the extension. */
export function periodNameOf(name: string, result: ScheduleDelivery['result']): string {
  const { scheduledAt, ref } = result
  const stamp =
    scheduledAt === null
      ? ref
      : `${scheduledAt.slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z`
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? `${name}-${stamp}` : `${name.slice(0, dot)}-${stamp}${name.slice(dot)}`
}

export function archiveKeyOf(identity: string, targetRef: string, n: number): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([identity, targetRef]))
    .digest('hex')
  return `archive-${digest.slice(0, 32)}-${String(n)}`
}

/** The formal result of a concluded Job, from facts that no longer change: the session it ran in and what its goal delivered there. */
export function formalTextOf(detail: ScheduleJobDetail): string | null {
  const where = detail.executionWhere
  if (where?.kind !== 'session' || where.account === null) return null
  const { outcome, deliverables } = where.account
  return [
    `作业 ${detail.job.jobId}`,
    `会话：${where.sessionRef}`,
    `目标：${outcome ?? '未知'}`,
    '交付物：',
    ...deliverables.map(each => `- ${each}`),
    '',
  ].join('\n')
}

export type ArchiveAuthor =
  | Readonly<{ kind: 'ready'; asker: Asker; by: Actor; calling: Calling }>
  | Refusal
export type ArchiveContent = Readonly<{ kind: 'read'; text: string }> | Refusal

export type DrbArchivePorts = Readonly<{
  operate(): DrbServices['operate'] | undefined
  authorOf(
    owner: ScheduleOwner,
    author: ScheduleAuthor,
    target: ArchiveTarget,
  ): Promise<ArchiveAuthor>
  contentOf(delivery: ScheduleDelivery): Promise<ArchiveContent>
}>

const isRecord = (value: Json): value is Readonly<Record<string, Json>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const fieldOf = (value: Json | undefined, key: string): Json | undefined =>
  value !== undefined && isRecord(value) ? value[key] : undefined

function madeAnswer(done: Done): ArchiveAnswer {
  if (done.call === null) return { kind: 'unknown', reason: 'DRB names no call of this archive' }
  const archived = { kind: 'archived', ref: done.call, recalled: done.recalled } as const
  const failed = fieldOf(done.result, 'failed')
  if (failed !== undefined)
    return { kind: 'failed', reason: `the operation failed: ${String(failed)}` }
  if (!done.recalled) return archived
  if (fieldOf(done.result, 'state') !== 'settled')
    return { kind: 'unknown', reason: 'the call of this archive has not ended yet' }
  const ended = fieldOf(fieldOf(done.result, 'terminal'), 'kind')
  return ended === 'completed'
    ? archived
    : { kind: 'failed', reason: `the operation ended ${String(ended)}` }
}

/** DRB's answer to one try in the words of an archive; null when the key's call was not made and a fresh key may try. */
function answerOf(outcome: Outcome<Done> | undefined): ArchiveAnswer | null {
  if (outcome === undefined) return { kind: 'unknown', reason: 'DRB did not answer' }
  switch (outcome.kind) {
    case 'done':
      return madeAnswer(outcome.value)
    case 'refused': {
      const { code, reason } = outcome.refusal
      return code === 'not-made' ? null : { kind: 'blocked', reason: `${code}: ${reason}` }
    }
    case 'basis-unavailable':
      return { kind: 'unavailable', reason: outcome.reason }
    case 'unknown':
      return { kind: 'unknown', reason: 'DRB does not know what became of the operation' }
  }
}

export function archiveOf(
  ports: DrbArchivePorts,
): (delivery: ScheduleDelivery) => Promise<ArchiveAnswer> {
  return async delivery => {
    if (delivery.outcome !== 'succeeded')
      return { kind: 'blocked', reason: `the Job ${delivery.outcome}: it has no result to archive` }
    if (delivery.author === null)
      return { kind: 'blocked', reason: 'a Job of no schedule has no author to archive as' }
    const targetRef = delivery.target ?? ''
    const target = archiveTargetOf(targetRef)
    if (typeof target === 'string') return { kind: 'blocked', reason: target }
    const operate = ports.operate()
    if (operate === undefined) return { kind: 'unavailable', reason: 'DRB is not there' }
    const author = await ports.authorOf(delivery.owner, delivery.author, target)
    if (author.kind !== 'ready') return author
    const content = await ports.contentOf(delivery)
    if (content.kind !== 'read') return content
    const input = { path: periodNameOf(target.name, delivery.result), text: content.text }
    for (let n = 0; n < KEYS; n += 1) {
      const doing = {
        drb: target.drb,
        operation: target.operation,
        input,
        request: archiveKeyOf(delivery.result.ref, targetRef, n),
      }
      const answer = answerOf(
        await operate.do(author.asker, author.by, doing, author.calling).catch(() => undefined),
      )
      if (answer !== null) return answer
    }
    return { kind: 'unavailable', reason: `no call was made in ${String(KEYS)} tries` }
  }
}

function handed(answer: ArchiveAnswer): ScheduleNoticeAnswer {
  switch (answer.kind) {
    case 'archived':
      return { kind: 'taken', ref: answer.ref }
    case 'blocked':
    case 'failed':
      return { kind: 'refused', reason: answer.reason }
    default:
      return { kind: answer.kind }
  }
}

function standing(answer: ArchiveAnswer): ScheduleNoticeStanding {
  if (answer.kind === 'archived') return { kind: 'taken', ref: answer.ref }
  return answer.kind === 'blocked' || answer.kind === 'failed'
    ? { kind: 'absent' }
    : { kind: 'unknown' }
}

/** The archive carrier `archive:drb`. Asking after a delivery does it again under the same key: DRB recalls the call, never makes it twice. */
export function drbArchiveCarrier(ports: DrbArchivePorts): ScheduleDeliveryCarrier {
  const archive = archiveOf(ports)
  return {
    hand: async delivery => handed(await archive(delivery)),
    query: async delivery => standing(await archive(delivery)),
  }
}
