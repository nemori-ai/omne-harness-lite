import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<
  Record<string, { readonly rule: Rule; readonly optional?: true; readonly since?: number }>
>

const text = { kind: 'text' } as const
const boolean = { kind: 'boolean' } as const
const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const
const oneOf = <const R extends readonly Rule[]>(...rules: R) => ({ kind: 'one-of', rules }) as const
const tenant = { rule: { kind: 'tenant' } } as const
const session = { rule: { kind: 'session' } } as const
const string = { kind: 'string' } as const
const positive = { kind: 'positive-integer' } as const
const bytes = { kind: 'bytes' } as const
const count = { kind: 'count' } as const

const named = { key: { rule: text }, name: { rule: text } } as const
const keepOut = object({
  apps: { rule: array(object({ ...named, running: { rule: boolean } })) },
  given: {
    rule: array(
      object({
        key: { rule: text },
        kind: { rule: literal('app', 'web-addresses') },
        name: { rule: text, optional: true },
      }),
    ),
  },
  denied: { rule: array(object({ ...named, site: { rule: text, optional: true } })) },
  /** Only looked at until the person lets them in. */
  lookOnly: { rule: array(object(named)), optional: true, since: 2 },
})

const waysOff = object({
  ways: {
    rule: array(object({ way: { rule: text }, app: { rule: object(named), optional: true } })),
  },
})

const hold = oneOf(
  object({ holder: { rule: literal('agent') }, locked: { rule: boolean } }),
  object({
    holder: { rule: literal('person') },
    locked: { rule: boolean },
    operating: { rule: boolean },
    asked: { rule: boolean },
  }),
)
const windowView = object({
  window: { rule: text },
  app: { rule: object({ run: { rule: text }, name: { rule: string }, locked: { rule: boolean } }) },
  title: { rule: string },
  session,
  /** What the session that has it goes by, where another one sent it out. */
  agent: { rule: text, optional: true, since: 4 },
  busy: { rule: boolean },
  hold: { rule: hold },
})
const windows = object({
  locked: { rule: boolean },
  windows: { rule: array(windowView) },
  /** So many could not be told apart: whose they are was not known. */
  unplaced: { rule: count },
})
const past = object({
  left: { rule: count },
  top: { rule: count },
  right: { rule: count },
  bottom: { rule: count },
})
/** A place in the picture, and how far a wheel turned, in ten thousandths: of its sides, and of its width; `past`: how far it goes past the window. */
const place = object({ x: { rule: count }, y: { rule: count } })
const sight = oneOf(
  object({ kind: { rule: literal('held') }, hold: { rule: hold } }),
  object({ kind: { rule: literal('dark') } }),
  object({
    kind: { rule: literal('agent') },
    step: { rule: text },
    at: { rule: place },
    end: { rule: literal('going', 'done', 'sent', 'unknown') },
  }),
  object({ kind: { rule: literal('face') }, title: { rule: string }, onScreen: { rule: boolean } }),
  object({
    kind: { rule: literal('picture') },
    number: { rule: positive },
    codec: { rule: string, optional: true },
    width: { rule: positive },
    height: { rule: positive },
    past: { rule: past, optional: true },
    bytes: { rule: bytes },
  }),
)
const at = {
  at: { rule: place },
  past: { rule: past, optional: true },
  held: { rule: array(literal('Shift', 'Control', 'Alt', 'Meta')), optional: true },
} as const
const turned = { rule: count, optional: true } as const
const input = oneOf(
  object({ act: { rule: literal('move') }, ...at }),
  object({
    act: { rule: literal('down', 'up') },
    button: { rule: literal('left', 'right') },
    clicks: { rule: positive },
    ...at,
  }),
  object({
    act: { rule: literal('wheel') },
    up: turned,
    down: turned,
    left: turned,
    right: turned,
    ...at,
  }),
  object({ act: { rule: literal('key') }, key: { rule: text } }),
  object({ act: { rule: literal('text', 'paste') }, text: { rule: string } }),
)
const none = ruleCodec(object({}))
const refused = <const V extends readonly string[]>(...reasons: V) =>
  ruleCodec(object({ reason: { rule: literal(...reasons) } }))
const read = { identity: 'login', effect: 'read', limit: 'small', countsAsAccess: true } as const
const commit = { ...read, effect: 'commit', since: 3 } as const
const ofWindow = ruleCodec(object({ tenant, window: { rule: text } }))
const ofApp = ruleCodec(object({ tenant, app: { rule: text } }))
const done = {
  succeeded: none,
  'not-found': none,
  conflict: refused('another-tenant'),
} as const

/** The list an agent keeps out of is changed as the setting it is: here is what that setting cannot tell of it. */
export const computerProtocol = defineProtocol({
  name: 'computer',
  major: 1,
  operations: {
    'read-keep-out': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      countsAsAccess: true,
      body: ruleCodec(object({ tenant: { rule: { kind: 'tenant' } } })),
      outcomes: {
        succeeded: ruleCodec(keepOut),
        conflict: ruleCodec(
          object({
            reason: {
              rule: literal(
                'locked',
                'another-user',
                'another-server',
                'another-tenant',
                'list-unread',
                'helper',
                'unsupported',
              ),
            },
          }),
        ),
      },
    },
    'list-ways-off': {
      ...read,
      since: 3,
      body: ruleCodec(object({ tenant })),
      outcomes: { succeeded: ruleCodec(waysOff) },
    },
    'reopen-way': {
      ...commit,
      body: ruleCodec(object({ tenant, way: { rule: text }, app: { rule: text, optional: true } })),
      outcomes: { succeeded: none, conflict: refused('another-tenant') },
    },
    'list-windows': {
      ...read,
      since: 3,
      body: ruleCodec(object({ tenant, session })),
      outcomes: { succeeded: ruleCodec(windows) },
    },
    'read-window': {
      ...read,
      since: 3,
      body: ofWindow,
      outcomes: { succeeded: ruleCodec(windowView), 'not-found': none },
    },
    'take-window': { ...commit, body: ofWindow, outcomes: done },
    'use-window': {
      ...commit,
      limit: 'input',
      carriesCredential: true,
      body: ruleCodec(
        object({
          tenant,
          window: { rule: text },
          by: { rule: text },
          number: { rule: positive },
          inputs: { rule: { kind: 'array', item: input, nonempty: true, max: 64 } },
        }),
      ),
      outcomes: { ...done, conflict: refused('another-tenant', 'not-operating', 'not-taken') },
    },
    /** Giving a window back is the answer to the card it was given with, while that card waits. */
    'return-window': {
      ...commit,
      body: ruleCodec(
        object({ tenant, window: { rule: text }, did: { rule: literal('done', 'cannot') } }),
      ),
      outcomes: { ...done, conflict: refused('another-tenant', 'card-waits') },
    },
    'lock-window': { ...commit, body: ofWindow, outcomes: done },
    'unlock-window': { ...commit, body: ofWindow, outcomes: done },
    'lock-app': { ...commit, body: ofApp, outcomes: done },
    'unlock-app': { ...commit, body: ofApp, outcomes: done },
  },
  observations: {
    'observe-desktop': {
      since: 3,
      identity: 'login',
      open: ruleCodec(object({ tenant })),
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
    },
    'observe-window': {
      since: 3,
      identity: 'login',
      open: ruleCodec(object({ tenant, window: { rule: text }, pixels: { rule: positive } })),
      frame: ruleCodec(sight),
      ends: ['closed'],
    },
  },
})

export type ComputerProtocol = typeof computerProtocol
export type KeepOutAnswer = RuleValue<typeof keepOut>
export type ComputerWayOff = RuleValue<typeof waysOff>['ways'][number]
export type ComputerWindowView = RuleValue<typeof windowView>
export type ComputerHoldView = RuleValue<typeof hold>
export type ComputerSight = RuleValue<typeof sight>
export type ComputerInput = RuleValue<typeof input>
export type ComputerWindows = RuleValue<typeof windows>

/** How the setting of the list is told from others whose value is a list, and how many changes it holds. */
export const KEEP_OUT_SETTING = { title: 'computer.list-changes', limit: 256 } as const
