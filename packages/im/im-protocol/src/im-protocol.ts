import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<
  Record<string, { readonly rule: Rule; readonly optional?: true; readonly since?: number }>
>

const text = { kind: 'text' } as const
const words = { kind: 'string' } as const
const nothing = { kind: 'null' } as const
const flag = { kind: 'boolean' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const nullable = <const R extends Rule>(rule: R) =>
  ({ kind: 'one-of', rules: [rule, nothing] }) as const
const list = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const

const empty = ruleCodec(object({}))

/** What is wrong with an account, for the person to mend. `what`: the key or the permission it is about. */
const fault = object({
  kind: {
    rule: literal('key-missing', 'key-refused', 'permission-missing', 'unreachable', 'taken-away'),
  },
  what: { rule: nullable(text) },
})
/** One IM account of the tenant. `state` null: nobody has looked at it yet. `boundAs`: what the person binds their own account there under; left out where nobody there can be taken for them. */
const account = object({
  account: { rule: text },
  platform: { rule: text },
  state: { rule: nullable(literal('linking', 'linked', 'away', 'fault', 'collides')) },
  faults: { rule: list(fault) },
  name: { rule: nullable(words) },
  since: { rule: nullable(text) },
  boundAs: { rule: text, optional: true, since: 2 },
})
const platform = object({
  platform: { rule: text },
  title: { rule: words },
  keys: {
    rule: list(object({ item: { rule: text }, title: { rule: words }, hint: { rule: words } })),
  },
  steps: { rule: list(object({ says: { rule: words }, link: { rule: nullable(text) } })) },
})
/** One thing talked about with colleagues. `answers`: a conversation of the person, or the assistant by itself. `waiting`: somebody said something that nobody has read. */
const exchange = object({
  id: { rule: text },
  with: { rule: words },
  place: { rule: literal('group', 'private') },
  state: { rule: literal('talking', 'taken', 'stopped', 'over') },
  why: { rule: nullable(literal('no-brief', 'removed', 'too-many', 'archived', 'asked')) },
  answers: { rule: literal('conversation', 'assistant') },
  session: { rule: nullable(text) },
  waiting: { rule: flag },
  lastAt: { rule: text },
})
const message = object({
  id: { rule: text },
  from: { rule: words },
  ours: { rule: flag },
  text: { rule: words },
  at: { rule: text },
})

const where = { tenant: { rule: { kind: 'tenant' } } } as const
const moved = {
  succeeded: ruleCodec(object({ exchange: { rule: exchange } })),
  conflict: ruleCodec(object({ reason: { rule: literal('no-brief', 'cause-stands') } })),
  'not-found': empty,
} as const
const moves = {
  identity: 'login',
  effect: 'commit',
  limit: 'small',
  body: ruleCodec(object({ ...where, exchange: { rule: text } })),
  outcomes: moved,
} as const

export const imProtocol = defineProtocol({
  name: 'im',
  major: 1,
  operations: {
    'read-accounts': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(where)),
      outcomes: {
        succeeded: ruleCodec(
          object({ accounts: { rule: list(account) }, platforms: { rule: list(platform) } }),
        ),
      },
    },
    /** Makes the account of a platform for the person to fill in. One that is there is given back. */
    'connect-platform': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...where, platform: { rule: text }, operation: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(object({ account: { rule: text } })),
        'not-found': empty,
      },
    },
    'list-exchanges': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ ...where, before: { rule: nullable(text) } })),
      outcomes: {
        succeeded: ruleCodec(
          object({ exchanges: { rule: list(exchange) }, before: { rule: nullable(text) } }),
        ),
      },
    },
    /** What was said, asked of the platform now: none of it is kept here. */
    'read-exchange': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(
        object({ ...where, exchange: { rule: text }, before: { rule: nullable(text) } }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({ messages: { rule: list(message) }, before: { rule: nullable(text) } }),
        ),
        'not-found': empty,
      },
    },
    'take-over': moves,
    'hand-back': moves,
  },
  observations: {
    'observe-im': {
      identity: 'login',
      open: ruleCodec(object(where)),
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
    },
  },
})

export type ImAccountView = RuleValue<typeof account>
export type ImPlatformView = RuleValue<typeof platform>
export type ImExchangeView = RuleValue<typeof exchange>
export type ImMessageView = RuleValue<typeof message>
