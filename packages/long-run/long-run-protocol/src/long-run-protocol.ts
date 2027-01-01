import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<
  Record<string, { readonly rule: Rule; readonly optional?: true; readonly since?: number }>
>

const text = { kind: 'text' } as const
const words = { kind: 'string' } as const
const nothing = { kind: 'null' } as const
const flag = { kind: 'boolean' } as const
const count = { kind: 'count' } as const
const number = { kind: 'positive-integer' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const nullable = <const R extends Rule>(rule: R) =>
  ({ kind: 'one-of', rules: [rule, nothing] }) as const
const list = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const

const empty = ruleCodec(object({}))

/** One thing the person wants. `was`: what it said before. `with`: whose hands it is in; `nobody`: it is met. `waits`: the question, the moment or the event it waits for. `met`: what was seen, and how anybody can look again; null, nobody can. */
const ask = object({
  id: { rule: text },
  says: { rule: words },
  was: { rule: nullable(words) },
  next: { rule: nullable(words) },
  with: { rule: literal('agent', 'person', 'time', 'event', 'nobody') },
  waits: { rule: nullable(words) },
  /** Why it is open again. `answered`, `closed`: the person answered in the conversation, or their question went away without an answer; there `why` is for a log, not for a person. */
  back: {
    rule: nullable(
      object({
        by: { rule: literal('person', 'answered', 'closed', 'others', 'self', 'time') },
        why: { rule: words },
      }),
    ),
  },
  met: { rule: nullable(object({ saw: { rule: words }, again: { rule: nullable(words) } })) },
})
const kept = object({ id: { rule: text }, says: { rule: words }, was: { rule: nullable(words) } })
/** A word of the person or a change others made that has no outcome yet. `says` null: it cannot be read now. */
const item = object({
  id: { rule: text },
  kind: { rule: literal('word', 'change') },
  says: { rule: nullable(words) },
})
/** The lines the agent is told, to the letter; `more`: how many had no room. */
const told = object({
  asks: { rule: list(words) },
  open: { rule: list(words) },
  more: { rule: count },
})
const line = object({
  openedBy: { rule: literal('person', 'agent') },
  openedAt: { rule: text },
  asks: { rule: list(ask) },
  items: { rule: list(item) },
  words: { rule: count },
  told: { rule: told },
  rules: { rule: list(kept), optional: true, since: 2 },
})
/** One word of the person. `opening`: it stands for everything said before the agent opened the book. `became`: the asks it went into and what was said of it besides; null, it has no outcome yet. */
const said = object({
  id: { rule: text },
  says: { rule: nullable(words) },
  opening: { rule: flag },
  became: {
    rule: nullable(object({ asks: { rule: list(text) }, note: { rule: nullable(words) } })),
  },
})

const where = {
  tenant: { rule: { kind: 'tenant' } },
  session: { rule: { kind: 'session' } },
} as const

export const longRunProtocol = defineProtocol({
  name: 'long-run',
  major: 1,
  operations: {
    'read-line': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(where)),
      outcomes: {
        succeeded: ruleCodec(object({ line: { rule: nullable(line) } })),
      },
    },
    'list-said': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ ...where, before: { rule: nullable(number) } })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            said: { rule: list(said) },
            before: { rule: nullable(number) },
          }),
        ),
        'not-found': empty,
      },
    },
    /** Opens the book, and asks for the limit on handoffs to be taken off. Doing it again changes nothing. */
    'open-line': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...where, operation: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(
          object({ handoffs: { rule: literal('lifted', 'locked', 'refused', 'unknown') } }),
        ),
        conflict: ruleCodec(
          object({ reason: { rule: literal('archived', 'not-a-conversation') } }),
        ),
      },
    },
  },
  observations: {
    'observe-line': {
      identity: 'login',
      open: ruleCodec(object(where)),
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
    },
  },
})

export type LongRunLineView = RuleValue<typeof line>
export type LongRunAskView = RuleValue<typeof ask>
export type LongRunItemView = RuleValue<typeof item>
export type LongRunSaidView = RuleValue<typeof said>
