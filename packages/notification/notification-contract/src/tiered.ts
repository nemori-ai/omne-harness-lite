import { z } from 'zod'
import { boundsHold, type Batch, type StrategyKind } from './attention.ts'
import { beatSlot } from './delivery.ts'
import type { Instant } from './values.ts'

export const TIERED_KIND = 'notification.tiered'
export const BEAT_BATCH = 'beat'
/** With no beat the kind never reminds a weak one; the host's deadline does, once a day at the latest. */
export const NO_BEAT_BOUND_MS = 24 * 60 * 60_000

export const tieredParamsSchema = z
  .strictObject({
    strong: z.literal('now'),
    beat: z
      .strictObject({ everyMinutes: z.number().int().min(1).max(10_080) })
      .readonly()
      .nullable(),
  })
  .readonly()
export type TieredParams = z.infer<typeof tieredParamsSchema>

export function tieredDefaults(beatMinutes: number | null): TieredParams {
  return { strong: 'now', beat: beatMinutes === null ? null : { everyMinutes: beatMinutes } }
}

const parsed = (params: unknown): TieredParams | null => {
  const read = tieredParamsSchema.safeParse(params)
  return read.success ? read.data : null
}

function batchesOf(params: TieredParams): readonly Batch[] {
  const boundMs = params.beat === null ? NO_BEAT_BOUND_MS : params.beat.everyMinutes * 60_000
  return [{ name: BEAT_BATCH, boundMs }]
}

const after = (instant: Instant, ms: number): Instant =>
  new Date(Date.parse(instant) + ms).toISOString() as Instant

/** Strong at once, weak at the beat: what was in the inbox when the current slot started. */
export const tieredKind: StrategyKind = {
  title: 'Strong at once, weak at the beat',
  batches: params => {
    const read = parsed(params)
    return read === null ? null : batchesOf(read)
  },
  batchOf: () => BEAT_BATCH,
  validate(params, ceiling) {
    const read = tieredParamsSchema.safeParse(params)
    if (!read.success)
      return {
        kind: 'refused',
        reason: read.error.issues
          .map(({ path, message }) =>
            path.length === 0 ? message : `${path.join('.')}: ${message}`,
          )
          .join('; '),
      }
    return boundsHold(batchesOf(read.data), ceiling)
      ? { kind: 'usable' }
      : { kind: 'refused', reason: 'the beat is shorter than the window of the wake ceiling' }
  },
  plan(view) {
    const params = parsed(view.params) ?? tieredDefaults(null)
    const strong = view.pending.filter(each => each.level === 'strong').map(each => each.id)
    if (params.beat === null) return { remind: strong, askAgainAt: null }
    const minutes = params.beat.everyMinutes
    const slot = beatSlot(view.now, minutes)
    const weak = view.pending
      .filter(each => each.level === 'weak' && each.acceptedAt <= slot.start)
      .map(each => each.id)
    return { remind: [...strong, ...weak], askAgainAt: after(slot.start, minutes * 60_000) }
  },
}
