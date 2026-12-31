import type { Kept } from '@omne-harness/guardian'
import { BASES, RISKS } from '@omne-harness/guardian-contract'
import { z } from 'zod'

const text = z.string().min(1)
const count = z.int().nonnegative()
const outcome = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('judged'),
    risk: z.enum(RISKS),
    basis: z.enum(BASES),
    conclusion: z.enum(['pass', 'hold', 'to-person']),
  }),
  z.strictObject({
    kind: z.literal('unasked'),
    why: z.enum(['script-not-read', 'raised-again', 'held-often']),
  }),
  z.strictObject({
    kind: z.literal('not-reviewed'),
    why: z.enum([
      'time-ran-out',
      'answer-not-readable',
      'words-not-readable',
      'reviews-not-readable',
      'no-route',
      'paused',
      'reviewer-gone',
    ]),
  }),
])
export const reviewSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('reviewing'), attempt: count, until: count }),
  z.strictObject({ state: z.literal('concluded'), outcome }),
])

/** A stored review is read by this and nothing else: a row that does not fit fails the read. */
export const keptSchema = z.strictObject({
  id: text,
  line: text,
  last: z.string(),
  content: text,
  act: text,
  model: text,
  criteria: text,
  atMs: count,
  review: reviewSchema,
}) satisfies z.ZodType<Kept>
