import { z } from 'zod'
import {
  boundsHold,
  type AttentionStrategy,
  type Batch,
  type PendingNotification,
  type StrategyKind,
  type StrategyRecord,
  type WakeCeiling,
  type StrategyValidation,
  type StrategyView,
} from './attention.ts'
import { beatSlot } from './delivery.ts'
import { scopeSchema, type Instant, type Scope } from './values.ts'
import { dayAround, instantAt, instantOf, minuteOf } from './zoned.ts'

export const TIERED_KIND = 'notification.tiered'
export const BEAT_BATCH = 'beat'
export const NO_BEAT_BOUND_MS = 24 * 60 * 60_000

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)
const weekdays = z.array(z.number().int().min(0).max(6)).min(1).max(7).readonly()
const name = z.string().min(1).max(100)
const schedule = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('every'), minutes: z.number().int().min(1).max(10_080) }),
  z.strictObject({
    kind: z.literal('weekly'),
    weekdays,
    times: z.array(time).min(1).max(24).readonly(),
  }),
  z.strictObject({ kind: z.literal('none') }),
])

export const tieredParamsSchema = z
  .strictObject({
    strong: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('now') }),
      z.strictObject({ kind: z.literal('batch'), batch: name }),
    ]),
    batches: z
      .array(z.strictObject({ name, schedule, boundMs: z.number().int().min(1) }))
      .min(1)
      .max(16)
      .readonly(),
    assign: z
      .array(
        z.strictObject({
          source: name,
          type: name.nullable(),
          scope: scopeSchema.nullable(),
          batch: name,
        }),
      )
      .max(64)
      .readonly(),
    quiet: z
      .array(
        z.strictObject({
          weekdays,
          from: time,
          to: time,
          breakthrough: z.strictObject({
            named: z.boolean(),
            types: z
              .array(z.strictObject({ source: name, type: name }))
              .max(64)
              .readonly(),
          }),
        }),
      )
      .max(16)
      .readonly(),
    holdWhenBusy: z.boolean(),
    rate: z
      .strictObject({ windowMs: z.number().int().min(1), max: z.number().int().min(1) })
      .nullable(),
    remind: z.strictObject({ afterMs: z.number().int().min(0) }).nullable(),
    debounceMs: z.number().int().min(0),
  })
  .readonly()
export type TieredParams = z.infer<typeof tieredParamsSchema>
type Schedule = TieredParams['batches'][number]['schedule']
type Quiet = TieredParams['quiet'][number]

export function tieredDefaults(beatMinutes: number | null): TieredParams {
  const beat =
    beatMinutes === null
      ? { name: BEAT_BATCH, schedule: { kind: 'none' as const }, boundMs: NO_BEAT_BOUND_MS }
      : {
          name: BEAT_BATCH,
          schedule: { kind: 'every' as const, minutes: beatMinutes },
          boundMs: beatMinutes * 60_000,
        }
  return {
    strong: { kind: 'now' },
    batches: [beat],
    assign: [],
    quiet: [],
    holdWhenBusy: false,
    rate: null,
    remind: { afterMs: 0 },
    debounceMs: 0,
  }
}

const EPOCH = new Date(0).toISOString() as Instant

export function effectiveStrategy(
  record: StrategyRecord | null,
  beatMinutes: number | null,
  ceiling: WakeCeiling | null = null,
): AttentionStrategy {
  const { chosen, revision, since } = record ?? { chosen: null, revision: 0, since: EPOCH }
  if (chosen !== null) return { ...chosen, revision, since }
  const defaults = tieredDefaults(beatMinutes)
  const window = ceiling?.windowMs ?? 0
  const batches = defaults.batches.map(batch => ({
    ...batch,
    boundMs: Math.max(batch.boundMs, window),
  }))
  return { kind: TIERED_KIND, params: { ...defaults, batches }, revision, since }
}

const parsed = (params: unknown): TieredParams | null => {
  const read = tieredParamsSchema.safeParse(params)
  return read.success ? read.data : null
}

const batchesOf = (params: TieredParams): readonly Batch[] =>
  params.batches.map(({ name: batch, boundMs }) => ({ name: batch, boundMs }))

type Assignable = Pick<PendingNotification, 'level' | 'source' | 'type' | 'subscribed'>
const sameScope = (a: Scope, b: Scope | null) =>
  b !== null &&
  a.kind === b.kind &&
  (a.kind === 'all' ||
    (a.kind === 'subject' && b.kind === 'subject' && a.equals === b.equals) ||
    (a.kind === 'subject-prefix' && b.kind === 'subject-prefix' && a.prefix === b.prefix))
const assigned = (params: TieredParams, entry: Assignable) =>
  params.assign.find(
    rule =>
      rule.source === entry.source &&
      (rule.type === null || rule.type === entry.type) &&
      (rule.scope === null || sameScope(rule.scope, entry.subscribed)),
  )?.batch ?? null

function batchOf(params: TieredParams, entry: Assignable) {
  const named = assigned(params, entry)
  if (named !== null) return named
  if (entry.level === 'strong' && params.strong.kind === 'batch') return params.strong.batch
  return params.batches[0]!.name
}

const WEEK = 8
const ASK_AGAIN_MS = 60_000
function scheduleAround(
  schedule: Schedule,
  now: number,
  zone: string | null,
): readonly [number | null, number | null] {
  if (schedule.kind === 'none') return [null, null]
  if (schedule.kind === 'every') {
    const start = Date.parse(beatSlot(instantOf(now), schedule.minutes).start)
    return [start, start + schedule.minutes * 60_000]
  }
  if (zone === null) return [null, null]
  const times: number[] = []
  for (let offset = -WEEK; offset <= WEEK; offset += 1) {
    const day = dayAround(now, zone, offset)
    if (!schedule.weekdays.includes(day.weekday)) continue
    for (const at of schedule.times) times.push(instantAt(day, minuteOf(at), zone))
  }
  const last = times.filter(at => at <= now).sort((a, b) => b - a)[0] ?? null
  const next = times.filter(at => at > now).sort((a, b) => a - b)[0] ?? null
  return [last, next]
}

function stretches(
  quiet: Quiet,
  now: number,
  zone: string,
): readonly (readonly [number, number])[] {
  const from = minuteOf(quiet.from)
  const to = minuteOf(quiet.to)
  const found: (readonly [number, number])[] = []
  for (let offset = -WEEK; offset <= 1; offset += 1) {
    const day = dayAround(now, zone, offset)
    if (!quiet.weekdays.includes(day.weekday)) continue
    const end = from < to ? day : dayAround(instantAt(day, 12 * 60, zone), zone, 1)
    found.push([instantAt(day, from, zone), instantAt(end, to, zone)])
  }
  return found
}

type Facts = Readonly<{
  params: TieredParams
  now: number
  zone: string | null
  lastQuietEnd: number | null
}>

function factsOf(params: TieredParams, view: StrategyView): Facts {
  const now = Date.parse(view.now)
  const { zone } = view
  const ends =
    zone === null
      ? []
      : params.quiet.flatMap(quiet => stretches(quiet, now, zone).map(([, end]) => end))
  const lastQuietEnd = ends.filter(end => end <= now).sort((a, b) => b - a)[0] ?? null
  return { params, now, zone, lastQuietEnd }
}

const breaks = (quiet: Quiet, entry: PendingNotification) =>
  (entry.named && quiet.breakthrough.named) ||
  quiet.breakthrough.types.some(each => each.source === entry.source && each.type === entry.type)
const around = (facts: Facts, quiet: Quiet) =>
  facts.zone === null
    ? undefined
    : stretches(quiet, facts.now, facts.zone).find(
        ([start, end]) => start <= facts.now && facts.now < end,
      )

/** Row 1: the end of the quiet stretch it is held by now, or null when none holds it. */
function quietHold(facts: Facts, entry: PendingNotification): number | null {
  for (const quiet of facts.params.quiet) {
    const inside = breaks(quiet, entry) ? undefined : around(facts, quiet)
    if (inside !== undefined) return inside[1]
  }
  return null
}

/** In a quiet stretch a breakthrough goes the way strong ones are sent, whatever its level. */
function sentAsStrong(facts: Facts, entry: PendingNotification): boolean {
  if (entry.level === 'strong') return true
  return facts.params.quiet.some(
    quiet => breaks(quiet, entry) && around(facts, quiet) !== undefined,
  )
}

/** Row 4: it was in the inbox at a reminder instant of its batch not after now, and not taken since. */
function dueAtBatch(facts: Facts, entry: PendingNotification): boolean {
  const { params, now } = facts
  const asStrong = sentAsStrong(facts, entry) && params.strong.kind === 'batch'
  const name = asStrong ? batchOf(params, { ...entry, level: 'strong' }) : batchOf(params, entry)
  const batch = params.batches.find(each => each.name === name)
  if (batch === undefined) return false
  const [last] = scheduleAround(batch.schedule, now, facts.zone)
  const at = Math.max(last ?? -Infinity, facts.lastQuietEnd ?? -Infinity)
  if (at === -Infinity || Date.parse(entry.acceptedAt) > at) return false
  if (entry.remindedAt === null) return true
  const reminded = Date.parse(entry.remindedAt)
  if (params.remind === null || reminded >= at) return false
  return now >= reminded + params.remind.afterMs
}

const dueNow = (facts: Facts, entry: PendingNotification) =>
  entry.remindedAt === null &&
  facts.params.strong.kind === 'now' &&
  assigned(facts.params, entry) === null &&
  sentAsStrong(facts, entry)

const busy = ({ situation }: StrategyView) =>
  situation.kind === 'agent' ? situation.running === true : situation.focus

/** Row 5: a time to ask again when the rate or the debounce holds the whole set, else null. */
function heldAsAWhole(facts: Facts, view: StrategyView, chosen: readonly PendingNotification[]) {
  const { rate, debounceMs } = facts.params
  if (rate !== null) {
    const inside = view.recentUnits
      .map(unit => Date.parse(unit))
      .filter(unit => unit > facts.now - rate.windowMs && unit <= facts.now)
      .sort((a, b) => a - b)
    if (inside.length >= rate.max) return inside[0]! + rate.windowMs
  }
  const latest = Math.max(...chosen.map(entry => Date.parse(entry.acceptedAt)))
  return facts.now < latest + debounceMs ? latest + debounceMs : null
}

/** Strong at once, the rest at a reminder instant of its batch; quiet stretches, busy turns, the rate and the debounce hold. */
function plan(view: StrategyView) {
  const params = parsed(view.params) ?? tieredDefaults(null)
  const facts = factsOf(params, view)
  const asks: number[] = []
  const chosen: PendingNotification[] = []
  const quietUnknown = facts.zone === null && params.quiet.length > 0
  if (quietUnknown) asks.push(facts.now + ASK_AGAIN_MS)
  for (const entry of quietUnknown ? [] : view.pending) {
    const quietEnd = quietHold(facts, entry)
    if (quietEnd !== null) asks.push(quietEnd)
    else if (params.holdWhenBusy && busy(view)) continue
    else if (dueNow(facts, entry) || dueAtBatch(facts, entry)) chosen.push(entry)
  }
  for (const batch of params.batches) {
    const [, next] = scheduleAround(batch.schedule, facts.now, facts.zone)
    if (next !== null) asks.push(next)
  }
  const whole = chosen.length === 0 ? null : heldAsAWhole(facts, view, chosen)
  if (whole !== null) asks.push(whole)
  const soonest = asks.sort((a, b) => a - b)[0]
  return {
    remind: whole === null ? chosen.map(entry => entry.id) : [],
    askAgainAt: soonest === undefined ? null : instantOf(soonest),
  }
}

function validate(
  params: unknown,
  ceiling: Parameters<StrategyKind['validate']>[1],
): StrategyValidation {
  const read = tieredParamsSchema.safeParse(params)
  if (!read.success)
    return {
      kind: 'refused',
      reason: read.error.issues
        .map(({ path, message }) => (path.length === 0 ? message : `${path.join('.')}: ${message}`))
        .join('; '),
    }
  const names = read.data.batches.map(batch => batch.name)
  if (new Set(names).size !== names.length)
    return { kind: 'refused', reason: 'two batches have one name' }
  const named = [
    ...(read.data.strong.kind === 'batch' ? [read.data.strong.batch] : []),
    ...read.data.assign.map(rule => rule.batch),
  ]
  const unknown = named.filter(each => !names.includes(each))
  if (unknown.length > 0) return { kind: 'refused', reason: `no batch named ${unknown.join(', ')}` }
  return boundsHold(batchesOf(read.data), ceiling)
    ? { kind: 'usable' }
    : {
        kind: 'refused',
        reason: 'a batch has a reminder bound shorter than the window of the wake ceiling',
      }
}

const DAY_MS = 86_400_000

function mostIn(minutes: readonly number[], windowMs: number): number {
  const sorted = [...new Set(minutes)].sort((a, b) => a - b)
  const days = Math.floor(windowMs / DAY_MS)
  const rest = windowMs - days * DAY_MS
  const around = [...sorted, ...sorted.map(minute => minute + 1440)]
  const from = (start: number) =>
    sorted.filter((_, more) => (around[start + more]! - sorted[start]!) * 60_000 < rest).length
  return days * sorted.length + Math.max(0, ...sorted.map((_, start) => from(start)))
}

function firesWithin(schedule: Schedule, windowMs: number): number {
  if (schedule.kind === 'none') return 0
  if (schedule.kind === 'every') return Math.ceil(windowMs / (schedule.minutes * 60_000))
  return mostIn(schedule.times.map(minuteOf), windowMs)
}

/** An upper bound: weekdays are not counted, and every batch is, used or not. */
function wakesWithin(given: unknown, windowMs: number): number {
  const params = parsed(given)
  if (params === null) return Infinity
  const byRate =
    params.rate === null ? Infinity : Math.ceil(windowMs / params.rate.windowMs) * params.rate.max
  if (params.strong.kind === 'now') return byRate
  const byBatches = params.batches.reduce(
    (sum, batch) => sum + firesWithin(batch.schedule, windowMs),
    0,
  )
  const byQuiet = params.quiet.reduce(
    (sum, quiet) => sum + mostIn([minuteOf(quiet.to)], windowMs),
    0,
  )
  return Math.min(byRate, byBatches + byQuiet)
}

export const tieredKind: StrategyKind = {
  title: 'Strong at once, the rest at the times of its batch',
  batches: params => {
    const read = parsed(params)
    return read === null ? null : batchesOf(read)
  },
  batchOf: (params, entry) => batchOf(parsed(params) ?? tieredDefaults(null), entry),
  validate,
  plan,
  wakesWithin,
  usesZone: params => {
    const read = parsed(params)
    return (
      read !== null &&
      (read.quiet.length > 0 || read.batches.some(batch => batch.schedule.kind === 'weekly'))
    )
  },
}
