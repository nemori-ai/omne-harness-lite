import { z } from 'zod'
import { CriterionIdSchema, type CriterionId } from './body.ts'
import type { CriterionReading } from './verdict.ts'

export const BatchKeySchema = z.strictObject({
  revision: z.int().positive(),
  written: z.string(),
})
/** The identity of a batch within its goal: the revision, and where the last write of a file stands in the session. */
export type BatchKey = z.infer<typeof BatchKeySchema>
export const sameKey = (a: BatchKey, b: BatchKey): boolean =>
  a.revision === b.revision && a.written === b.written

/** Whether what was read under this identity still tells of the work: nothing was written since. A revision takes away what it touches as it is written, so what is left was not touched. */
export const stillTells = (key: BatchKey, written: string): boolean => key.written === written

export const ExaminedValueSchema = z.enum(['holds', 'fails', 'cannot-tell'])
const HandedSchema = z.strictObject({
  value: ExaminedValueSchema,
  note: z.string().nullable(),
  refs: z.array(z.string().min(1)),
})
export const BatchSchema = z.strictObject({
  key: BatchKeySchema,
  criteria: z.array(CriterionIdSchema).min(1),
  delivery: z.enum(['owed', 'handed', 'unknown']),
  ran: z.partialRecord(CriterionIdSchema, HandedSchema).default({}),
  tries: z.int().positive().optional(),
  notBefore: z.string().min(1).optional(),
})
/** The criteria handed to the examining side together. `owed`: written down, not yet taken. `unknown`: whether it was taken is not known; it is handed again as the same batch. */
export type Batch = z.infer<typeof BatchSchema>

export const ExaminedSchema = HandedSchema.extend({ key: BatchKeySchema })
export type Examined = z.infer<typeof ExaminedSchema>
export type Handed = Readonly<{
  value: Examined['value']
  note: string | null
  refs: readonly string[]
}>

export const ExaminationSchema = z.strictObject({
  batch: BatchSchema.nullable(),
  used: z.int().nonnegative(),
  read: z.partialRecord(CriterionIdSchema, ExaminedSchema),
  attested: z.partialRecord(CriterionIdSchema, ExaminedSchema).default({}),
  examiner: z.string().min(1).nullable().default(null),
  arrived: z.boolean().default(false),
  submitted: z
    .strictObject({ key: BatchKeySchema, digest: z.string().min(1) })
    .nullable()
    .default(null),
})
/** What a goal keeps of its examinations: the batch that is out, how many were handed over, what each criterion was last read as, and `arrived`: a verdict is owed once no round is going (readings came in while one was, or the goal was revised). */
export type Examination = z.infer<typeof ExaminationSchema>
export const NO_EXAMINATION: Examination = Object.freeze({
  batch: null,
  used: 0,
  read: {},
  attested: {},
  examiner: null,
  arrived: false,
  submitted: null,
})

export const NOT_HANDED_IN = 'the examination ended without handing in its readings'
export const LEFT_OUT = 'the examiner handed in no reading of it'

export function batchRequest(generation: number, key: BatchKey, tries = 0): string {
  const name = tries === 0 ? 'examine' : `examine~${String(tries)}`
  return `${name}/${String(generation)}/${String(key.revision)}/${key.written}`
}

export function pendingOf(examination: Examination, written: string): readonly CriterionId[] {
  const { batch } = examination
  return batch !== null && stillTells(batch.key, written) ? batch.criteria : []
}

/** The reading of one criterion that waits for a run again or an examination, as the table of the specification has it. */
export function awaitedReading(
  id: CriterionId,
  examination: Examination,
  written: string,
): CriterionReading {
  if (pendingOf(examination, written).includes(id))
    return examination.batch?.delivery === 'unknown' ? 'cannot-tell' : 'gathering'
  const read = examination.read[id] ?? examination.attested[id]
  if (read === undefined) return 'no-evidence'
  return stillTells(read.key, written) ? read.value : 'stale'
}

export function handedBefore(examination: Examination, key: BatchKey): boolean {
  const { batch, read, submitted } = examination
  const keys = [batch?.key, submitted?.key, ...Object.values(read).map(entry => entry?.key)]
  return keys.some(used => used !== undefined && sameKey(used, key))
}

/** Hands a batch over under an identity. The same identity is handed once; a batch still out is waited for while it tells of the work, and replaced once it does not. */
export function handed(
  examination: Examination,
  key: BatchKey,
  criteria: readonly CriterionId[],
): Readonly<{ examination: Examination; replaced: Batch | null }> {
  const { batch } = examination
  const waited = batch !== null && stillTells(batch.key, key.written)
  if (waited || handedBefore(examination, key)) return { examination, replaced: null }
  const next: Batch = { key, criteria: [...criteria], delivery: 'owed', ran: {} }
  return {
    examination: { ...examination, batch: next, used: examination.used + 1 },
    replaced: batch,
  }
}

/** The readings of a batch come in, or its round ended without them (`null`, `untold` saying why): what the program ran is joined with what is handed in now. `unread`: criteria left without a reading. Readings of a batch that is not the one out are dropped. */
export function received(
  examination: Examination,
  key: BatchKey,
  answers: Readonly<Partial<Record<CriterionId, Handed>>> | null,
  {
    unread = [],
    untold = NOT_HANDED_IN,
  }: Readonly<{ unread?: readonly CriterionId[]; untold?: string }> = {},
): Readonly<{ examination: Examination; taken: boolean }> {
  const { batch } = examination
  if (batch === null || !sameKey(batch.key, key)) return { examination, taken: false }
  const missing: Handed = {
    value: 'cannot-tell',
    note: answers === null ? untold : LEFT_OUT,
    refs: [],
  }
  const given = { ...batch.ran, ...answers }
  const read = batch.criteria
    .filter(id => !unread.includes(id))
    .map(id => {
      const { value, note, refs } = given[id] ?? missing
      return [id, { key, value, note, refs: [...refs] }] as const
    })
  return {
    examination: {
      ...examination,
      batch: null,
      read: { ...examination.read, ...Object.fromEntries(read) },
    },
    taken: true,
  }
}

export function delivered(
  examination: Examination,
  key: BatchKey,
  delivery: 'handed' | 'unknown',
): Examination {
  const { batch } = examination
  if (batch === null || !sameKey(batch.key, key)) return examination
  return { ...examination, batch: { ...batch, delivery } }
}

export function handedAgain(examination: Examination, notBefore: string): Examination {
  const { batch, used } = examination
  if (batch === null) return examination
  const next = { ...batch, delivery: 'owed' as const, tries: (batch.tries ?? 0) + 1, notBefore }
  return { ...examination, batch: next, used: used + 1 }
}

export function submissionOf(
  examination: Examination,
  key: BatchKey,
  digest: string,
): 'new' | 'repeat' | 'differs' {
  const { submitted } = examination
  if (submitted === null || !sameKey(submitted.key, key)) return 'new'
  return submitted.digest === digest ? 'repeat' : 'differs'
}

export function owesExamination({ batch, arrived }: Examination): boolean {
  return arrived || batch !== null
}

export const owingVerdict = (examination: Examination, going: boolean): Examination =>
  going ? { ...examination, arrived: true } : examination

export function takenBack(before: Examination, now: Examination): Batch | null {
  const was = before.batch
  if (was === null || (now.batch !== null && sameKey(now.batch.key, was.key))) return null
  const keys = [now.submitted?.key, ...Object.values(now.read).map(entry => entry?.key)]
  return keys.some(key => key !== undefined && sameKey(key, was.key)) ? null : was
}

type Dropped = Readonly<{ examination: Examination; cancelled: Batch | null }>

export function cancelled(examination: Examination): Dropped {
  return { examination: { ...examination, batch: null }, cancelled: examination.batch }
}

export function keptExamination(examination: Examination, kept: ReadonlySet<CriterionId>): Dropped {
  const { batch } = examination
  const of = <V>(readings: Readonly<Partial<Record<CriterionId, V>>>) =>
    Object.fromEntries(Object.entries(readings).filter(([id]) => kept.has(id as CriterionId)))
  const [read, attested] = [of(examination.read), of(examination.attested)]
  const touched = batch !== null && batch.criteria.some(id => !kept.has(id))
  return {
    examination: { ...examination, batch: touched ? null : batch, read, attested },
    cancelled: touched ? batch : null,
  }
}
