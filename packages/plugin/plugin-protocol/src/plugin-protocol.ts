import {
  defineProtocol,
  REJECTION_RULE,
  ruleCodec,
  type Rule,
  type RuleValue,
} from '@omne-harness/public-contract'

type Fields = Readonly<
  Record<string, { readonly rule: Rule; readonly optional?: true; readonly since?: number }>
>

const text = { kind: 'text' } as const
const anyText = { kind: 'string' } as const
const count = { kind: 'count' } as const
const bytes = { kind: 'bytes' } as const
const json = { kind: 'json' } as const
const nothing = { kind: 'null' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const oneOf = <const R extends readonly Rule[]>(...rules: R) => ({ kind: 'one-of', rules }) as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const

const ofTenant = { tenant: { rule: { kind: 'tenant' } } } as const
const ofSide = { ...ofTenant, side: { rule: literal('client', 'server') } } as const

const file = object({ path: { rule: text }, digest: { rule: text }, bytes: { rule: count } })
/** One plugin a side is to load; `manifest` is the text of its `plugin.json` as the source holds it. */
const wanted = object({
  name: { rule: text },
  version: { rule: text },
  manifest: { rule: text },
  files: { rule: array(file) },
})
const refusal = object({
  at: { rule: text },
  target: { rule: text },
  rejection: { rule: REJECTION_RULE },
})
const spot = object({
  point: { rule: text },
  key: { rule: text },
  id: { rule: text, optional: true },
})
const place = object({
  point: { rule: text },
  key: { rule: anyText },
  id: { rule: text, optional: true },
})
/** It was loaded, and then it went wrong: refused says a call never reached the host, this says it did and threw. */
const failure = object({
  point: { rule: text },
  key: { rule: anyText },
  id: { rule: text },
  moment: { rule: literal('load', 'call', 'return', 'draw', 'event', 'port') },
  when: { rule: text },
  says: { rule: text },
})
const handedEntry = object({
  name: { rule: text },
  kind: { rule: literal('part', 'function', 'value', 'type', 'object') },
  says: { rule: anyText },
})
const report = object({
  name: { rule: text },
  version: { rule: text },
  state: { rule: literal('loaded', 'failed', 'held') },
  reason: { rule: oneOf(text, nothing) },
  waiting: { rule: array(text), optional: true, since: 3 },
  refused: { rule: array(refusal), optional: true, since: 4 },
  elsewhere: { rule: array(spot), optional: true, since: 7 },
  notCarried: { rule: array(place), optional: true, since: 8 },
  failures: { rule: array(failure), optional: true, since: 9 },
})

/** The rules of a point as its owner declared them: what the key is, what an item gives and is given, and one to copy. */
const contract = object({
  arity: { rule: literal('one', 'list', 'keyed-one', 'keyed-list') },
  keyFrom: { rule: oneOf(text, nothing) },
  key: { rule: text },
  gives: { rule: text },
  item: {
    rule: object({
      kind: { rule: literal('data', 'pure', 'effect') },
      fields: {
        rule: array(
          object({
            name: { rule: text },
            kind: { rule: literal('string', 'number', 'boolean', 'function', 'object', 'array') },
          }),
        ),
      },
      shape: { rule: anyText, optional: true, since: 11 },
    }),
  },
  keyShape: { rule: anyText, optional: true, since: 11 },
  trial: { rule: anyText, optional: true, since: 11 },
  resolve: { rule: literal('conflict', 'most-specific') },
  binding: { rule: literal('build', 'run') },
  onError: { rule: text },
  version: { rule: count },
  revision: { rule: count },
  example: { rule: oneOf(text, nothing) },
  scopes: {
    rule: object({
      only: { rule: literal('deployment') },
      why: { rule: text },
      note: { rule: text },
    }),
    optional: true,
    since: 3,
  },
  title: { rule: text, optional: true, since: 4 },
})
const dataKey = object({ name: { rule: text }, now: { rule: oneOf(text, nothing) } })
const point = object({
  name: { rule: text },
  summary: { rule: text },
  contract: { rule: contract, optional: true, since: 2 },
  dataKeys: { rule: array(dataKey), optional: true, since: 2 },
  form: {
    rule: object({ gives: { rule: text }, example: { rule: text } }),
    optional: true,
    since: 3,
  },
})

const reportedPort = object({
  key: { rule: text },
  methods: {
    rule: array(
      object({
        name: { rule: text },
        takes: { rule: anyText },
        answers: { rule: anyText },
        says: { rule: anyText, optional: true },
      }),
    ),
  },
  example: { rule: anyText, optional: true },
})

/** What a client says of itself: how each plugin stands, and the points and the parts its tree has now. */
const reported = {
  plugins: { rule: array(report) },
  handed: { rule: array(text), optional: true, since: 3 },
  entries: { rule: array(handedEntry), optional: true, since: 10 },
  runtime: { rule: anyText, optional: true, since: 10 },
  ports: { rule: array(reportedPort), optional: true, since: 11 },
  form: { rule: text, optional: true, since: 7 },
  points: { rule: array(point) },
  parts: {
    rule: array(
      object({
        name: { rule: text },
        label: { rule: text },
        summary: { rule: text },
        depths: { rule: array(literal('tokens', 'style', 'render')) },
        within: { rule: oneOf(text, nothing) },
        closed: {
          rule: object({
            why: { rule: literal('no-tenant', 'speaks-as-system', 'locked') },
            note: { rule: text },
          }),
          optional: true,
          since: 6,
        },
      }),
    ),
  },
} as const
const ofClient = { client: { rule: text } } as const

const operatorRow = object({
  id: { rule: text },
  title: { rule: text },
  requires: { rule: array(text) },
  pin: { rule: text },
  files: { rule: count },
  bytes: { rule: count },
  state: { rule: literal('absent', 'added', 'other') },
  running: { rule: oneOf(literal('yes', 'no'), nothing) },
  detail: { rule: oneOf(text, nothing) },
})
const ofRow = { ...ofTenant, name: { rule: text }, row: { rule: text } }
const rowRefused = ruleCodec(object({ reason: { rule: text }, detail: { rule: text } }))

const stocked = object({
  name: { rule: text },
  summary: { rule: text },
  version: { rule: text },
  standing: { rule: literal('absent', 'held', 'disabled', 'other') },
  places: {
    rule: array(
      object({
        side: { rule: literal('client', 'server') },
        point: { rule: text },
        key: { rule: anyText },
        id: { rule: text, optional: true },
        title: { rule: text, optional: true },
        code: { rule: { kind: 'boolean' } },
      }),
    ),
  },
  needs: { rule: array(text) },
  hosts: { rule: array(text) },
})

const empty = ruleCodec(object({}))
const said = ruleCodec(object({ text: { rule: anyText } }))
const read = { identity: 'login', effect: 'read', limit: 'small', countsAsAccess: true } as const

/** plugin/v1. A client asks what its side is to load, reads the files, and says how each load went and what its tree has. */
export const pluginProtocol = defineProtocol({
  name: 'plugin',
  major: 1,
  operations: {
    'list-wanted': {
      ...read,
      body: ruleCodec(object(ofSide)),
      outcomes: { succeeded: ruleCodec(object({ plugins: { rule: array(wanted) } })) },
    },
    'read-file': {
      ...read,
      body: ruleCodec(
        object({
          ...ofTenant,
          name: { rule: text },
          version: { rule: text },
          path: { rule: text },
          offset: { rule: count },
          limit: { rule: count },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            part: { rule: bytes },
            next: { rule: oneOf(count, nothing) },
            bytes: { rule: count },
          }),
        ),
        'not-found': ruleCodec(object({ reason: { rule: literal('plugin', 'file') } })),
        limited: empty,
      },
    },
    /** Replaces what this client said before; sending it again is safe. */
    'report-loaded': {
      ...read,
      effect: 'commit',
      limit: 'input',
      body: ruleCodec(object({ ...ofTenant, ...ofClient, ...reported })),
      outcomes: { succeeded: empty },
    },
    'list-reports': {
      ...read,
      body: ruleCodec(object(ofTenant)),
      outcomes: {
        succeeded: ruleCodec(
          object({ clients: { rule: array(object({ ...ofClient, ...reported })) } }),
        ),
      },
    },
    'describe-data': {
      ...read,
      since: 5,
      body: ruleCodec(object({ ...ofTenant, name: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            entries: { rule: count },
            bytes: { rule: count },
            updated: { rule: oneOf(count, nothing) },
          }),
        ),
      },
    },
    'clear-data': {
      ...read,
      effect: 'commit',
      since: 5,
      body: ruleCodec(object({ ...ofTenant, name: { rule: text } })),
      outcomes: { succeeded: ruleCodec(object({ deleted: { rule: count } })) },
    },
    'describe-operator-rows': {
      ...read,
      since: 12,
      body: ruleCodec(object({ ...ofTenant, name: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            here: { rule: literal('consent', 'operator') },
            rows: { rule: array(operatorRow) },
          }),
        ),
        'not-found': empty,
      },
    },
    'add-operator-row': {
      ...read,
      effect: 'commit',
      since: 12,
      body: ruleCodec(object(ofRow)),
      outcomes: {
        succeeded: ruleCodec(object({ row: { rule: operatorRow } })),
        'not-found': empty,
        'not-committed': rowRefused,
        unsupported: empty,
      },
    },
    'remove-operator-row': {
      ...read,
      effect: 'commit',
      since: 12,
      body: ruleCodec(object(ofRow)),
      outcomes: {
        succeeded: ruleCodec(object({ row: { rule: operatorRow } })),
        'not-found': empty,
        'not-committed': rowRefused,
        unsupported: empty,
      },
    },
    'list-stock': {
      delegable: true,
      ...read,
      since: 13,
      body: ruleCodec(
        object({
          ...ofTenant,
          point: { rule: text, optional: true },
          key: { rule: anyText, optional: true },
        }),
      ),
      outcomes: { succeeded: ruleCodec(object({ plugins: { rule: array(stocked) } })) },
    },
    'install-stock': {
      delegable: true,
      ...read,
      effect: 'commit',
      since: 13,
      body: ruleCodec(
        object({
          ...ofTenant,
          operation: { rule: text },
          name: { rule: text },
          version: { rule: text },
          replace: { rule: { kind: 'boolean' }, optional: true },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            version: { rule: text },
            changed: { rule: { kind: 'boolean' } },
            now: { rule: literal('enabled', 'disabled', 'removed', 'replaced', 'unread') },
          }),
        ),
        'not-found': empty,
        conflict: ruleCodec(
          object({
            reason: { rule: literal('held-other', 'stock-other', 'operation', 'changed') },
            held: { rule: oneOf(text, nothing) },
            stocked: { rule: oneOf(text, nothing) },
          }),
        ),
        'not-committed': rowRefused,
      },
    },
    /** What an author asks of the extension trees: the words the tool of the agents answers to the same arguments. */
    'ask-points': {
      delegable: true,
      ...read,
      since: 14,
      body: ruleCodec(
        object({
          ...ofTenant,
          command: { rule: literal('help', 'tree', 'find', 'show', 'changes') },
          params: { rule: json },
        }),
      ),
      outcomes: { succeeded: said, invalid: said },
    },
  },
  observations: {
    'observe-wanted': {
      identity: 'login',
      open: ruleCodec(object({ ...ofSide, ...ofClient })),
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
    },
  },
})
export type PluginProtocol = typeof pluginProtocol

export type ReportedPoint = RuleValue<typeof point>
export type ReportedPointContract = NonNullable<ReportedPoint['contract']>
export type ReportedPort = RuleValue<typeof reportedPort>
export type PluginRefusal = RuleValue<typeof refusal>
export type PluginFailureLine = RuleValue<typeof failure>
export type HandedEntry = RuleValue<typeof handedEntry>
export type PluginSpot = RuleValue<typeof spot>
export type OperatorRowView = RuleValue<typeof operatorRow>
export type StockedPluginView = RuleValue<typeof stocked>
