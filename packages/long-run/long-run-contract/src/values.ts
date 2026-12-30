import { z } from 'zod'

export const askIdSchema = z.templateLiteral(['R', z.int().positive()])
export const itemIdSchema = z.union([
  z.templateLiteral(['W', z.int().positive()]),
  z.templateLiteral(['C', z.int().positive()]),
])
export type AskId = z.infer<typeof askIdSchema>
/** A word of the person (W) or a change others made (C), by its number in the book. */
export type ItemId = z.infer<typeof itemIdSchema>

export const askIdOf = (no: number): AskId => `R${no}`
export const itemIdOf = ({ kind, no }: Pick<Item, 'kind' | 'no'>): ItemId =>
  kind === 'word' ? `W${no}` : `C${no}`

const evidenceSchema = z.strictObject({
  saw: z.string(),
  again: z.string().nullable(),
  calls: z.array(z.string()),
  paths: z.array(z.string()),
})
/** What was seen that shows an ask is met. `again` null: nobody can look at it again. */
export type Evidence = Readonly<z.infer<typeof evidenceSchema>>

const letSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('looser'), says: z.string() }),
  z.strictObject({ kind: z.literal('drop') }),
])
/** What only the person lets happen to an ask. */
export type Let = Readonly<z.infer<typeof letSchema>>

const waitSchema = z.discriminatedUnion('for', [
  z.strictObject({
    for: z.literal('person'),
    call: z.string(),
    question: z.string(),
    ifNoAnswer: z.string(),
    lets: letSchema.nullable(),
  }),
  z.strictObject({ for: z.literal('time'), until: z.string() }),
  z.strictObject({ for: z.literal('event'), event: z.string() }),
])
export type Wait = Readonly<z.infer<typeof waitSchema>>

/** Why an ask that was met, or given away, is with the agent again. `self`: what the agent did itself; `time`: the time it waited for came. */
const backSchema = z.strictObject({
  by: z.enum(['person', 'others', 'self', 'time']),
  why: z.string(),
})
export type Back = Readonly<z.infer<typeof backSchema>>

const standingSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), back: backSchema.nullable() }),
  z.strictObject({ kind: z.literal('waits'), wait: waitSchema, met: evidenceSchema.nullable() }),
  z.strictObject({ kind: z.literal('met'), evidence: evidenceSchema }),
  z.strictObject({ kind: z.literal('dropped') }),
])
export type Standing = Readonly<z.infer<typeof standingSchema>>

export const askSchema = z.strictObject({
  no: z.int().positive(),
  says: z.string(),
  was: z.string().nullable(),
  revision: z.int().positive(),
  since: z.string(),
  next: z.string().nullable(),
  standing: standingSchema,
})
/** One thing the person wants now. `since`: the place in the history its present wording began at; evidence is taken from after it. */
export type Ask = Readonly<z.infer<typeof askSchema>>

export const itemSchema = z.strictObject({
  kind: z.enum(['word', 'change']),
  no: z.int().positive(),
  at: z.string(),
  paths: z.array(z.string()),
  became: z.string().nullable(),
})
/** One thing that needs an outcome. It is kept as a place in the history: the words themselves are not copied. */
export type Item = Readonly<z.infer<typeof itemSchema>>

export const headSchema = z.strictObject({
  line: z.string(),
  version: z.int().nonnegative(),
  openedBy: z.enum(['person', 'agent']),
  openedAt: z.string(),
  through: z.string(),
  words: z.int().nonnegative(),
  changes: z.int().nonnegative(),
  asks: z.int().nonnegative(),
  ending: z
    .strictObject({
      check: z.string(),
      answer: z.enum(['send-on', 'stuck']),
      sight: z.string(),
      left: z.int().positive(),
      sent: z.int().nonnegative(),
    })
    .nullable(),
  /** Calls whose question the person answered in words: each is to be stopped, which takes its card away. */
  stops: z.array(z.string()),
  stuck: z.boolean(),
})
/** `through`: everything of the history up to this place is in the book. `ending`: the last check that found something left: what it saw, how much was left, and how often in a row it sent the agent on without less being left. `stuck`: the person is still to be told that the work stopped with something left. */
export type Head = Readonly<z.infer<typeof headSchema>>

export const bookSchema = z.strictObject({
  head: headSchema,
  asks: z.array(askSchema),
  items: z.array(itemSchema),
})
/** The book of one line of work. `items`: those without an outcome, and those given one just now. */
export type Book = Readonly<{ head: Head; asks: readonly Ask[]; items: readonly Item[] }>

/** What the history of the line shows after a place, in its order. */
export type Seen = Readonly<{ at: string }> &
  (
    | Readonly<{ kind: 'word' }>
    | Readonly<{ kind: 'change'; paths: readonly string[] }>
    | Readonly<{ kind: 'wrote'; paths: readonly string[] }>
  )

export const bookOf = (
  given: Readonly<{ line: string; by: Head['openedBy']; at: string; through: string }>,
): Book => ({
  head: {
    line: given.line,
    version: 0,
    openedBy: given.by,
    openedAt: given.at,
    through: given.through,
    words: 0,
    changes: 0,
    asks: 0,
    ending: null,
    stops: [],
    stuck: false,
  },
  asks: [],
  items: [],
})
