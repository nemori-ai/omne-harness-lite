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
  ScheduleArchiveAnswer,
  ScheduleArchiveCarrier,
  ScheduleArchiveRequest,
} from '@omne-harness/schedule-contract'

/** The archive carrier DRB puts at `schedule.carriers`: `archive:drb`. */
export const DRB_ARCHIVE = 'drb'
/** How many fresh keys one result may take when DRB answers that the call of a key was not made. */
const KEYS = 8

export type ArchiveTarget = Readonly<{ drb: DrbId; operation: string; name: string }>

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

/** The name of one period's file: the time it was due, to the second in UTC, goes before the extension. */
export function periodNameOf(name: string, dueAt: string): string {
  const stamp = `${dueAt.slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z`
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? `${name}-${stamp}` : `${name.slice(0, dot)}-${stamp}${name.slice(dot)}`
}

/** The request key of the n-th try of one result into one target: the same result asks the same keys in the same order. */
export function archiveKeyOf(identity: string, targetRef: string, n: number): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([identity, targetRef]))
    .digest('hex')
  return `archive-${digest.slice(0, 32)}-${String(n)}`
}

/** As whom the archive is done: who asks DRB, who is recorded, how the target is called. */
export type ArchiveAuthor =
  | Readonly<{ kind: 'ready'; asker: Asker; by: Actor; calling: Calling }>
  | Readonly<{ kind: 'blocked' | 'unavailable'; reason: string }>

export type DrbArchivePorts = Readonly<{
  operate(): DrbServices['operate'] | undefined
  authorOf(request: ScheduleArchiveRequest, drb: DrbId): Promise<ArchiveAuthor>
}>

const isRecord = (value: Json): value is Readonly<Record<string, Json>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const fieldOf = (value: Json | undefined, key: string): Json | undefined =>
  value !== undefined && isRecord(value) ? value[key] : undefined

/** What a call that was made came to: archived, failed, or not known yet. */
function madeAnswer(done: Done): ScheduleArchiveAnswer {
  const archived = { kind: 'archived', ref: done.call ?? '', recalled: done.recalled } as const
  const failed = fieldOf(done.result, 'failed')
  if (done.call === null) return { kind: 'unknown', reason: 'DRB names no call of this archive' }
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
function answerOf(outcome: Outcome<Done> | undefined): ScheduleArchiveAnswer | null {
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

/** Stores one period's result as a file through the operation of a DRB member, as the author of the schedule. */
export function drbArchiveCarrier(ports: DrbArchivePorts): ScheduleArchiveCarrier {
  return {
    async archive(request) {
      const target = archiveTargetOf(request.target.targetRef)
      if (typeof target === 'string') return { kind: 'blocked', reason: target }
      const operate = ports.operate()
      if (operate === undefined) return { kind: 'unavailable', reason: 'DRB is not there' }
      const author = await ports.authorOf(request, target.drb)
      if (author.kind !== 'ready') return author
      const { result } = request
      const input = { path: periodNameOf(target.name, result.dueAt), text: result.text }
      for (let n = 0; n < KEYS; n += 1) {
        const doing = {
          drb: target.drb,
          operation: target.operation,
          input,
          request: archiveKeyOf(result.identity, request.target.targetRef, n),
        }
        const answer = answerOf(
          await operate.do(author.asker, author.by, doing, author.calling).catch(() => undefined),
        )
        if (answer !== null) return answer
      }
      return { kind: 'unavailable', reason: `no call was made in ${String(KEYS)} tries` }
    },
  }
}
