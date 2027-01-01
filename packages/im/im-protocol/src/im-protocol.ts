import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<
  Record<string, { readonly rule: Rule; readonly optional?: true; readonly since?: number }>
>

const text = { kind: 'text' } as const
const words = { kind: 'string' } as const
const nothing = { kind: 'null' } as const
const flag = { kind: 'boolean' } as const
const count = { kind: 'count' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const nullable = <const R extends Rule>(rule: R) =>
  ({ kind: 'one-of', rules: [rule, nothing] }) as const
const list = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const

const empty = ruleCodec(object({}))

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
/** `deaf`: in a group it hears only what names the assistant. */
const platform = object({
  platform: { rule: text },
  title: { rule: words },
  keys: {
    rule: list(object({ item: { rule: text }, title: { rule: words }, hint: { rule: words } })),
  },
  steps: { rule: list(object({ says: { rule: words }, link: { rule: nullable(text) } })) },
  deaf: { rule: flag, optional: true, since: 3 },
})
/** One thing talked about with colleagues. `answers`: a conversation of the person, or the assistant by itself. `waiting`: somebody said something that nobody has read. `unopened`: it was stopped because no conversation could be opened to answer there; `why` then says what comes closest. `late`: it was said while nobody was here, and waits for the person to pick it. */
const exchange = object({
  id: { rule: text },
  with: { rule: words },
  place: { rule: literal('group', 'private') },
  state: { rule: literal('talking', 'taken', 'stopped', 'over') },
  why: { rule: nullable(literal('no-brief', 'removed', 'too-many', 'archived', 'asked')) },
  answers: { rule: literal('conversation', 'assistant') },
  session: { rule: nullable(text) },
  unopened: { rule: flag, optional: true, since: 3 },
  late: { rule: flag, optional: true, since: 3 },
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

const field = object({
  field: { rule: text },
  says: { rule: words },
  type: { rule: literal('text', 'number', 'flag', 'other') },
  needed: { rule: flag },
})
/** One action of one service that whoever is answered may have looked up. `fixed`: what the person wrote into it, each value as JSON; `asks`: what is filled in for each question. `seen`: what the person read of the action, as the service wrote it. */
const looking = {
  name: { rule: words },
  tool: { rule: text },
  action: { rule: text },
  seen: { rule: text },
  fixed: { rule: list(object({ field: { rule: text }, value: { rule: words } })) },
  asks: { rule: list(text) },
} as const
/** `target`: what always looking is kept under, in the settings. */
const look = object({ ...looking, target: { rule: text } })
/** One service the person linked. `away`: what it can do cannot be told now. `gives`: what comes back of an action; null: the service does not say. */
const service = object({
  tool: { rule: text },
  name: { rule: words },
  reach: { rule: literal('ready', 'away') },
  actions: {
    rule: list(
      object({
        action: { rule: text },
        says: { rule: words },
        takes: { rule: list(field) },
        gives: {
          rule: nullable(list(object({ field: { rule: text }, says: { rule: words } }))),
        },
        seen: { rule: text },
      }),
    ),
  },
})

/** How whoever looks for the assistant in one group, or one colleague in private, is answered. `workspace`, `instance`: the one place the assistant may look things up for them; null: none. Whether it may answer by itself is a permission, and stands in the settings under `target`. */
const briefing = {
  account: { rule: text },
  kind: { rule: literal('group', 'private') },
  whom: { rule: text },
  name: { rule: words },
  says: { rule: words },
  workspace: { rule: nullable(text) },
  instance: { rule: nullable(text) },
} as const
const brief = object({
  id: { rule: text },
  ...briefing,
  target: { rule: text },
  version: { rule: text },
  looks: { rule: list(look), optional: true, since: 4 },
})
const found = object({
  kind: { rule: literal('group', 'private') },
  id: { rule: text },
  name: { rule: words },
  title: { rule: nullable(words) },
  outside: { rule: flag },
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
    /** `most`: how many characters one may have. `model`: where what is said and shown goes to be answered now; null: that cannot be told. */
    'read-briefs': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(where)),
      outcomes: {
        succeeded: ruleCodec(
          object({
            briefs: { rule: list(brief) },
            most: { rule: count },
            model: { rule: nullable(text) },
          }),
        ),
      },
      since: 3,
    },
    /** `version` null: there is none yet. `looks` left out: what was opened stays as it is. `look`: the one that cannot be opened so, and why; `reason` then says what comes closest. Who is answered in their name, and what is shown to them, only the person says. */
    'write-brief': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({
          ...where,
          ...briefing,
          version: { rule: nullable(text) },
          looks: { rule: list(object(looking)), optional: true, since: 4 },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ brief: { rule: brief } })),
        conflict: ruleCodec(
          object({
            reason: {
              rule: literal('changed', 'empty', 'too-long', 'no-account', 'no-workspace'),
            },
            look: {
              rule: object({
                name: { rule: words },
                why: { rule: literal('no-service', 'changed', 'not-whole', 'no-name', 'too-many') },
              }),
              optional: true,
              since: 4,
            },
          }),
        ),
      },
      byPerson: true,
      since: 3,
    },
    'remove-brief': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...where, id: { rule: text }, version: { rule: text } })),
      outcomes: {
        succeeded: empty,
        conflict: ruleCodec(object({ reason: { rule: literal('changed') } })),
      },
      byPerson: true,
      since: 3,
    },
    'find-whom': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ ...where, name: { rule: text } })),
      outcomes: { succeeded: ruleCodec(object({ found: { rule: list(found) } })) },
      since: 3,
    },
    /** What can be opened to be looked up for colleagues. */
    'read-services': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(where)),
      outcomes: { succeeded: ruleCodec(object({ services: { rule: list(service) } })) },
      since: 4,
    },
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
export type ImBriefView = RuleValue<typeof brief>
export type ImLookView = RuleValue<typeof look>
export type ImServiceView = RuleValue<typeof service>
export type ImFoundView = RuleValue<typeof found>
