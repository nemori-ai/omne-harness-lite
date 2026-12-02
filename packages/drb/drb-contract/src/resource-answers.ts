import { z } from 'zod'
import type { Availability, ChangesAnswer, Settled } from './resource.ts'
import { instantSchema, type Instant } from './values.ts'

/** What a member was the last time its kind could tell, and when: given with an answer that cannot tell now. */
export type LastKnown = Readonly<{ state: 'ready' | 'missing' | 'unavailable'; at: Instant }>

const sourceName = z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u)
const typeName = z.string().regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/u)
const condition = z.union([
  z.strictObject({ equals: z.string().min(1) }),
  z.strictObject({ in: z.array(z.string().min(1)).min(1) }),
])
/** One subscription to the source of a member, written the same way by every kind: an event type of the source, the objects it is about and conditions on its attributes. */
export const subscriptionEntrySchema = z.strictObject({
  type: typeName,
  scope: z
    .discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('all') }),
      z.strictObject({ kind: z.literal('subject'), equals: z.string().min(1) }),
      z.strictObject({ kind: z.literal('subject-prefix'), prefix: z.string().min(1) }),
    ])
    .optional(),
  filter: z.record(z.string().min(1), condition).optional(),
})
export type SubscriptionEntry = Readonly<z.infer<typeof subscriptionEntrySchema>>
export type Watching =
  | Readonly<{ state: 'watching' }>
  | Readonly<{ state: 'interrupted'; since: Instant; reason: string }>
const watchingSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('watching') }),
  z.strictObject({ state: z.literal('interrupted'), since: instantSchema, reason: z.string() }),
])

/** What an answer of revision 3 carries, read as written: null when it carries none, or one that is not written right. A kind that answers by revision 2 carries none. */
export function subscriptionsOf(answer: ChangesAnswer): readonly SubscriptionEntry[] | null {
  if (answer.state !== 'observable') return null
  const read = z.array(subscriptionEntrySchema).min(1).safeParse(answer.subscriptions)
  return read.success && sourceName.safeParse(answer.source).success ? read.data : null
}

export function watchingOf(answer: ChangesAnswer): Watching | null {
  if (answer.state !== 'observable') return null
  const read = watchingSchema.safeParse(answer.standing)
  return read.success ? (read.data as Watching) : null
}

const lastKnownSchema = z.strictObject({
  state: z.enum(['ready', 'missing', 'unavailable']),
  at: instantSchema,
})
export function lastKnownOf(answer: Availability): LastKnown | null {
  if (answer.state !== 'basis-unavailable') return null
  const read = lastKnownSchema.safeParse(answer.lastKnown)
  return read.success ? (read.data as LastKnown) : null
}

/** The answer of a member whose changes are the events of one source about one object: one subscription for each event type the source has. Without the event types it is the answer of revision 2. */
export function watchedBySubject(
  source: string,
  types: readonly string[] | undefined,
  subject: string,
): ChangesAnswer {
  const scope = { kind: 'subject', equals: subject } as const
  const legacy = { state: 'observable', source, filter: { scope } } as const
  if (types === undefined || types.length === 0) return legacy
  return {
    ...legacy,
    subscriptions: types.map(type => ({ type, scope })),
    standing: { state: 'watching' },
  }
}

/** What waking settles to: the member was checked again when its kind could tell how it is now. */
export function settledOnWake(now: Availability): Settled {
  return now.state === 'basis-unavailable'
    ? { state: 'done', verified: false, note: now.reason }
    : { state: 'done', verified: true }
}
