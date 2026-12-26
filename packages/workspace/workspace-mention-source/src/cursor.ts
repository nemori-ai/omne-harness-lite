import type { ThingsFound } from '@omne-harness/session-contract'
import { z } from 'zod'

const at = z.string().nullable()
/** Where a page ended. `best`: after this one in the order of all. `walk`: in this root, whose names are not held, after this path. `isPartial`: names were still being read, so some may stand before. */
const place = z.strictObject({
  best: z.array(z.union([z.string(), z.number()])).nullable(),
  walk: z.strictObject({ root: z.string(), path: at }).nullable(),
  isPartial: z.boolean(),
})
export type Place = z.infer<typeof place>
export const START: Place = Object.freeze({ best: null, walk: null, isPartial: false })

const shelfPlace = z.strictObject({ root: z.string(), name: at })
export type ShelfPlace = z.infer<typeof shelfPlace>

function readAs<T>(rule: z.ZodType<T>, text: string | null): T | null {
  if (text === null) return null
  try {
    return rule.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

/** A place that cannot be read is the start: things given before come again. */
export const placeOf = (after: string | null): Place => readAs(place, after) ?? START
export const shelfPlaceOf = (after: string | null): ShelfPlace | null => readAs(shelfPlace, after)

export const more = (after: Place | ShelfPlace, stopped: 'page' | 'time'): ThingsFound['end'] => ({
  kind: 'more',
  after: JSON.stringify(after),
  stopped,
})
