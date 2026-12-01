import { TIERED_BEAT_BATCH, type TieredParamsBody } from '@omne-harness/notification-protocol'

export type Params = TieredParamsBody
export type Batch = Params['batches'][number]
export type Quiet = Params['quiet'][number]
export type Unit = 'minutes' | 'seconds'

const MS: Readonly<Record<Unit, number>> = { minutes: 60_000, seconds: 1000 }
const WHOLE = /^\d+$/u
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u

/** Weekday labels by number: 0 is Sunday, as the official kind reads a wall clock. */
export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

/** A batch as a person reads its name: the batch of the beat is called by its word. */
export const batchLabel = (name: string): string => (name === TIERED_BEAT_BATCH ? '节拍' : name)

export const durationText = (ms: number, unit: Unit): string => String(ms / MS[unit])

/** A whole number at least `least`, or null when the text is not one. */
export function countOf(text: string, least: number): number | null {
  const trimmed = text.trim()
  if (!WHOLE.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isSafeInteger(value) && value >= least ? value : null
}

/** A duration typed in a unit, in milliseconds; null when the text is not a whole number at least `least`. */
export function durationOf(text: string, unit: Unit, least: number): number | null {
  const value = countOf(text, least)
  return value === null ? null : value * MS[unit]
}

export const timeOf = (text: string): string | null => (TIME.test(text.trim()) ? text.trim() : null)

export function timesOf(text: string): readonly string[] | null {
  const given = text.split(/[,，\s]+/u).filter(part => part !== '')
  const times = given.map(timeOf)
  return times.length > 0 && times.every(time => time !== null) ? (times as string[]) : null
}

export function unusedBatchName(params: Params): string {
  const used = new Set(params.batches.map(batch => batch.name))
  let at = params.batches.length + 1
  while (used.has(`批 ${at}`)) at += 1
  return `批 ${at}`
}

export const withBatchAdded = (params: Params): Params => ({
  ...params,
  batches: [
    ...params.batches,
    { name: unusedBatchName(params), schedule: { kind: 'every', minutes: 60 }, boundMs: 0 },
  ],
})

/** Whether the strong notifications or an assignment still name the batch. */
export const batchInUse = (params: Params, name: string): boolean =>
  (params.strong.kind === 'batch' && params.strong.batch === name) ||
  params.assign.some(assigned => assigned.batch === name)

export const withBatchRemoved = (params: Params, name: string): Params => ({
  ...params,
  batches: params.batches.filter(batch => batch.name !== name),
})

export const withBatch = (params: Params, at: number, batch: Batch): Params => ({
  ...params,
  batches: params.batches.map((was, index) => (index === at ? batch : was)),
})

export const NEW_QUIET: Quiet = {
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  from: '22:00',
  to: '08:00',
  breakthrough: { named: true, types: [] },
}

export const withQuiet = (params: Params, at: number, quiet: Quiet | null): Params => ({
  ...params,
  quiet:
    at === params.quiet.length && quiet !== null
      ? [...params.quiet, quiet]
      : params.quiet.flatMap((was, index) =>
          index !== at ? [was] : quiet === null ? [] : [quiet],
        ),
})

/** The weekdays with one switched on or off, in order; null when none would be left. */
export function weekdaysWith(
  days: readonly number[],
  day: number,
  on: boolean,
): readonly number[] | null {
  const next = WEEKDAYS.map((_, at) => at).filter(at => (at === day ? on : days.includes(at)))
  return next.length > 0 ? next : null
}
