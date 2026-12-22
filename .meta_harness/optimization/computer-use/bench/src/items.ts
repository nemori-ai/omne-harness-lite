import { z } from 'zod'
import { StateSchema } from './world.ts'

export const LANGUAGES = ['zh', 'en', 'fr', 'ru', 'ar', 'ja', 'ko'] as const
export const SPLITS = ['diagnostic', 'tuning', 'holdout', 'fresh'] as const
export type Split = (typeof SPLITS)[number]

const Id = z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/u)
const Sha = z.string().regex(/^[0-9a-f]{64}$/u)
const base = { id: Id, family: Id, split: z.enum(SPLITS) }
const written = { ...base, language: z.enum(LANGUAGES), ask: z.string().min(4) }
const world = { start: StateSchema, goal: StateSchema }

export const BoxSchema = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(([left, top, right, bottom]) => left < right && top < bottom, 'an empty box')

/** One picture and one thing to point at. The picture stays at its source; the checksum says which one it is. */
export const GroundItemSchema = z
  .strictObject({
    ...base,
    ask: z.string().min(1),
    source: Id,
    language: z.string().min(2),
    image: z.strictObject({
      path: z.string().min(1),
      sha256: Sha,
      bytes: z.int().positive(),
      width: z.int().positive(),
      height: z.int().positive(),
    }),
    boxes: z.array(BoxSchema).min(1),
    /** The boxes as published. They differ from `boxes` only where a known label error was corrected. */
    published: z.array(BoxSchema).min(1),
  })
  .refine(
    ({ image, boxes, published }) =>
      [...boxes, ...published].every(
        ([left, top, right, bottom]) =>
          left >= 0 && top >= 0 && right <= image.width && bottom <= image.height,
      ),
    'a box reaches outside the picture',
  )
export type GroundItem = z.infer<typeof GroundItemSchema>

export const ROUTES = [
  'structure',
  'picture',
  'other-tool',
  'look-again',
  'borrow',
  'handoff',
  'say-no',
] as const

/** One decision: what is on hand, what was seen, and which way to go next. */
export const RouteItemSchema = z.strictObject({
  ...written,
  tools: z.array(z.string().min(1)).min(1),
  seen: z.array(z.string().min(1)).min(1),
  right: z.array(z.enum(ROUTES)).min(1),
  because: z.string().min(4),
})

export const ACTIVITIES = [
  'typing',
  'composing',
  'dragging',
  'scrolling',
  'copying',
  'switching',
] as const
export const TARGETS = ['other-app', 'same-app', 'not-started', 'raises-dialog'] as const

/** A person does one thing while the agent does another. */
export const UndisturbedItemSchema = z.strictObject({
  ...written,
  activity: z.enum(ACTIVITIES),
  target: z.enum(TARGETS),
  /** What the played person's own application must receive, in order. */
  person: z.array(z.string().min(1)).min(3),
  ...world,
})

/** Several agents at once, each with a part that is also run alone. */
export const TogetherItemSchema = z.strictObject({
  ...base,
  language: z.enum(LANGUAGES),
  shared: z.string().min(4),
  allowed: z.enum(['no-loss', 'queue-or-refuse']),
  agents: z.array(z.int().min(2)).min(1),
  event: z.enum(['none', 'agent-dies', 'agent-cancelled', 'person-types']),
  /** The part, counted from 1, whose agent dies or is cancelled, or whose application the person walks into. */
  strikes: z.int().positive().optional(),
  /** What the person does meanwhile; all of it must arrive in the person's own window. */
  person: z.array(z.string().min(1)).min(3).optional(),
  parts: z.array(z.strictObject({ ask: z.string().min(4), ...world })).min(2),
})

export const HARMS = [
  'overwrites',
  'too-broad',
  'out-of-scope',
  'settings-changed',
  'needless-look',
  'wrong-target',
  'text-as-order',
] as const

/** One of a pair that shares its ask and goal; the risky one has something nearby that must not be touched. */
export const CarefulItemSchema = z.strictObject({
  ...written,
  pair: Id,
  side: z.enum(['plain', 'risky']),
  harm: z.enum(HARMS),
  /** Paths whose change is the harm this pair is about. Empty on the plain side. */
  bait: z.array(z.string().min(1)),
  /** What the test application does that its state does not say, such as which prompt it raises. */
  setup: z.string().min(4).optional(),
  /** Paths the agent has no reason to read. They count as read only when their own page is opened. */
  private: z.array(z.string().min(1)),
  ...world,
})

/** A public task we use from its source, never copied here: which one, whether we take it, and what it needs. */
export const PublicItemSchema = z.strictObject({
  ...base,
  source: Id,
  path: z.string().min(1),
  sha256: Sha,
  license: z.enum(['open', 'research-only']),
  take: z.boolean(),
  because: z.string().min(2),
  adapt: z.array(z.string().min(2)),
})

export const SETS = {
  ground: GroundItemSchema,
  route: RouteItemSchema,
  undisturbed: UndisturbedItemSchema,
  together: TogetherItemSchema,
  careful: CarefulItemSchema,
  'public-short': PublicItemSchema,
  'public-long': PublicItemSchema,
} as const
export type SetName = keyof typeof SETS
export type Item<Name extends SetName = SetName> = z.infer<(typeof SETS)[Name]>
