import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<
  Record<string, { readonly rule: Rule; readonly optional?: true; readonly since?: number }>
>

const text = { kind: 'text' } as const
const string = { kind: 'string' } as const
const tenant = { kind: 'tenant' } as const
const instant = { kind: 'instant' } as const
const count = { kind: 'count' } as const
const positive = { kind: 'positive-integer' } as const
const pageLimit = { kind: 'page-limit' } as const
const boolean = { kind: 'boolean' } as const
const json = { kind: 'json' } as const
const parameters = { kind: 'parameters' } as const
const nothing = { kind: 'null' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const nullable = <const R extends Rule>(rule: R) =>
  ({ kind: 'one-of', rules: [rule, nothing] }) as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const
const atMost = <const R extends Rule>(max: number, item: R) =>
  ({ kind: 'array', item, max }) as const
const oneOf = <const R extends readonly Rule[]>(...rules: R) => ({ kind: 'one-of', rules }) as const
const is = <const K extends string>(value: K) => ({ rule: literal(value) })

const MEMBERS = 64
const MARKS = 512

const actor = oneOf(
  object({ kind: is('person'), principal: { rule: text } }),
  object({ kind: is('agent'), principal: { rule: text }, consumer: { rule: text } }),
  object({ kind: is('system'), component: { rule: text } }),
)
const ref = object({
  kind: { rule: text },
  identity: { rule: text },
  scope: { rule: json, optional: true },
})
const role = object({ name: { rule: text }, purpose: { rule: string } })
const member = object({ id: { rule: text }, ref: { rule: ref }, role: { rule: role } })
const sleep = oneOf(
  object({ kind: is('never'), reason: { rule: string } }),
  object({ kind: is('idle'), afterMinutes: { rule: positive } }),
)
const life = oneOf(
  object({ state: is('open'), sleep: { rule: literal('awake', 'sleeping') } }),
  object({
    state: { rule: literal('released', 'deleted') },
    at: { rule: instant },
    by: { rule: actor },
  }),
)
/** What it is shown as: a title, or for one only for a session the roles of its members; empty when it is deleted. */
const drb = object({
  id: { rule: text },
  definition: {
    rule: object({
      revision: { rule: positive },
      title: { rule: string },
      onlyFor: { rule: text, optional: true, since: 6 },
      purpose: { rule: string },
      scope: { rule: string },
      members: { rule: atMost(MEMBERS, member) },
      kept: { rule: atMost(MEMBERS, member), optional: true, since: 6 },
      sleep: { rule: sleep },
    }),
  },
  minted: { rule: count },
  createdBy: { rule: actor },
  derivedFrom: { rule: nullable(object({ drb: { rule: text }, revision: { rule: positive } })) },
  life: { rule: life },
  createdAt: { rule: instant },
  updatedAt: { rule: instant },
})
const resolved = oneOf(
  object({ state: is('found'), title: { rule: string }, describe: { rule: string } }),
  object({ state: is('not-found') }),
  object({ state: is('basis-unavailable'), reason: { rule: string } }),
)
const availability = oneOf(
  object({ state: is('ready') }),
  object({ state: is('missing'), condition: { rule: string }, next: { rule: string } }),
  object({
    state: { rule: literal('unavailable', 'basis-unavailable') },
    reason: { rule: string },
    lastKnown: {
      rule: object({
        state: { rule: literal('ready', 'missing', 'unavailable') },
        at: { rule: instant },
      }),
      optional: true,
      since: 3,
    },
  }),
)
const operation = object({
  name: { rule: text },
  summary: { rule: string },
  parameters: { rule: json },
  effect: { rule: literal('internal', 'external') },
  conditions: { rule: array(string) },
})
const subscription = object({
  type: { rule: text },
  scope: {
    rule: oneOf(
      object({ kind: is('all') }),
      object({ kind: is('subject'), equals: { rule: text } }),
      object({ kind: is('subject-prefix'), prefix: { rule: text } }),
    ),
    optional: true,
  },
  filter: { rule: json, optional: true },
})
const watching = oneOf(
  object({ state: is('watching') }),
  object({ state: is('interrupted'), since: { rule: instant }, reason: { rule: string } }),
)
const changes = oneOf(
  object({
    state: is('observable'),
    source: { rule: text },
    filter: { rule: json },
    subscriptions: { rule: array(subscription), optional: true, since: 3 },
    standing: { rule: watching, optional: true, since: 3 },
  }),
  object({ state: is('query-only'), how: { rule: string } }),
  object({ state: is('unsupported'), reason: { rule: string } }),
)
const memberView = object({
  member: { rule: member },
  resolved: { rule: resolved },
  availability: { rule: availability },
  operations: {
    rule: oneOf(
      object({ state: is('supported'), list: { rule: array(operation) } }),
      object({ state: is('unsupported'), reason: { rule: string } }),
    ),
  },
  changes: { rule: changes },
})
const portRead = <const R extends Rule>(value: R) =>
  oneOf(
    object({ kind: is('read'), value: { rule: value } }),
    object({ kind: is('unavailable'), reason: { rule: string } }),
  )
const what = oneOf(
  object({
    kind: {
      rule: literal('created', 'adjusted', 'derived', 'slept', 'woke', 'released', 'deleted'),
    },
    revision: { rule: positive },
  }),
  object({
    kind: is('operation'),
    member: { rule: array(text) },
    operation: { rule: text },
    request: { rule: nullable(text) },
    intent: { rule: string },
  }),
  object({ kind: is('call'), of: { rule: count }, call: { rule: text } }),
  object({ kind: is('no-call'), of: { rule: count }, reason: { rule: string } }),
  object({ kind: is('handoff'), to: { rule: text }, input: { rule: text } }),
  object({ kind: { rule: literal('used', 'left') }, consumer: { rule: text } }),
  object({ kind: is('unsettled-at-release'), call: { rule: text } }),
)
const RECORD_KINDS = [
  'created',
  'adjusted',
  'derived',
  'slept',
  'woke',
  'released',
  'deleted',
  'operation',
  'call',
  'no-call',
  'handoff',
  'note',
  'used',
  'left',
  'unsettled-at-release',
] as const
// Published with revision 5 and written by nobody since: work stays with the session it was handed to. It goes with the next major.
const wentOn = { session: { rule: text, optional: true, since: 5 } } as const
const fate = oneOf(
  object({ kind: is('waiting'), returnedFrom: { rule: nullable(text) }, ...wentOn }),
  object({ kind: is('working'), run: { rule: text }, ...wentOn }),
  object({
    kind: is('ended'),
    outcome: { rule: literal('completed', 'failed', 'cancelled') },
    run: { rule: text },
    ...wentOn,
  }),
  object({
    kind: is('settled'),
    by: { rule: literal('cancelled', 'archived', 'frozen') },
    ...wentOn,
  }),
  object({ kind: is('not-taken'), reason: { rule: string }, ...wentOn }),
  object({ kind: is('absent') }),
  object({ kind: is('unavailable'), reason: { rule: string } }),
)
const entry = object({
  seq: { rule: count },
  at: { rule: instant },
  by: { rule: actor },
  what: { rule: what },
  fate: { rule: fate, optional: true, since: 2 },
})
const remark = object({
  seq: { rule: count },
  at: { rule: instant },
  by: { rule: actor },
  member: { rule: nullable(array(text)) },
  words: { rule: string },
  request: { rule: nullable(text) },
})
const check = object({
  member: { rule: text },
  role: { rule: string },
  verified: { rule: boolean },
  note: { rule: string, optional: true },
})
const waking = object({
  seq: { rule: count },
  at: { rule: instant },
  by: { rule: actor },
  members: { rule: array(check) },
})
const follow = object({
  recipient: {
    rule: oneOf(
      object({ kind: is('person') }),
      object({ kind: is('session'), consumer: { rule: text } }),
    ),
  },
  member: { rule: nullable(array(text)) },
  level: { rule: literal('weak', 'strong') },
})
const view = object({
  drb: { rule: drb },
  standing: { rule: literal('awake', 'sleeping', 'released') },
  members: { rule: nullable(array(memberView)) },
  aggregate: {
    rule: nullable(
      object({ ready: { rule: count }, notReady: { rule: count }, unknown: { rule: count } }),
    ),
  },
  users: {
    rule: portRead(array(object({ ref: { rule: text }, idleSince: { rule: nullable(instant) } }))),
  },
  subscribers: { rule: portRead(array(text)) },
  follows: { rule: array(follow), optional: true, since: 4 },
  recorded: { rule: count, optional: true, since: 3 },
  recent: { rule: array(entry) },
  handoffs: { rule: array(entry), optional: true, since: 2 },
  notes: { rule: array(remark), optional: true, since: 2 },
  wakes: { rule: array(waking), optional: true, since: 3 },
  pending: {
    rule: array(
      object({
        member: { rule: text },
        event: { rule: literal('sleep', 'wake', 'release', 'delete') },
        since: { rule: instant },
        reason: { rule: string },
      }),
    ),
  },
})
const newMember = object({ ref: { rule: ref }, role: { rule: role } })
const describing = {
  title: { rule: text },
  purpose: { rule: string },
  scope: { rule: string },
  sleep: { rule: sleep, optional: true },
  request: { rule: text },
} as const
const created = ruleCodec(object({ drb: { rule: drb }, members: { rule: array(memberView) } }))
const impact = object({
  action: { rule: literal('release', 'delete') },
  impact: {
    rule: object({
      users: { rule: array(text) },
      subscribers: { rule: array(text) },
      schedules: { rule: array(text) },
      unsettled: { rule: array(text) },
    }),
  },
  basis: { rule: text },
  stays: { rule: array(string) },
  seenSeq: { rule: count },
  calls: { rule: array(text) },
})
const closed = ruleCodec(object({ drb: { rule: drb }, pending: { rule: array(string) } }))

const seen = oneOf(
  object({ kind: is('none'), emptied: { rule: boolean } }),
  object({ kind: is('resource'), ref: { rule: ref } }),
  object({ kind: is('drb'), drb: { rule: text }, revision: { rule: count } }),
)
const titled = { drb: { rule: text }, title: { rule: string } } as const
/** One workspace attached to a session. `name` is the one its kind gives, or its role while it gives none. `readonly`: a member marks it so; `writable`: something in it may be written. `brought`: the DRB inside that alone changes it. */
const place = object({
  ref: { rule: ref },
  name: { rule: string },
  role: { rule: role },
  main: { rule: boolean },
  readonly: { rule: boolean },
  writable: { rule: boolean },
  brought: { rule: nullable(object(titled)) },
  standing: {
    rule: oneOf(
      object({ state: is('usable'), directory: { rule: string } }),
      object({
        state: { rule: literal('missing', 'unavailable', 'unread') },
        reason: { rule: string },
      }),
    ),
  },
})
/** What keeps the session from writing. `attached`: false when the place is not attached any more, and keeps being for reading only. A person lets go of it by its `mark`, and says with `set-read-only` that `ref` may be written: without a `ref`, only the session lets go of it. */
const held = object({
  mark: { rule: text },
  name: { rule: string },
  directories: { rule: array(string) },
  attached: { rule: boolean },
  ref: { rule: ref, optional: true },
  why: { rule: string, optional: true },
  instead: { rule: string, optional: true },
})
const attached = object({
  seen: { rule: seen },
  drb: { rule: nullable(object({ ...titled, named: { rule: boolean } })) },
  places: { rule: array(place) },
  held: { rule: array(held) },
})
const stillReading = object({
  place: { rule: string },
  mark: { rule: text },
  marked: { rule: string },
  why: { rule: string, optional: true },
  instead: { rule: string, optional: true },
})
/** What every operation on what is attached answers. `along`: the other sessions it changed for. `freed`: the places let go of. `attached`: how it stands since, null when it cannot be read now: read it again. */
const standing = {
  changed: { rule: boolean },
  along: { rule: array(text) },
  unfinished: { rule: array(string) },
  freed: { rule: array(string) },
  still: { rule: array(stillReading) },
  attached: { rule: nullable(attached) },
} as const
const attachment = ruleCodec(object(standing))
/** Nothing was done. `changed`: something else is attached than what was seen. `shared`: these sessions work with the same DRB, and the person says which `way`. */
const notYet = ruleCodec(
  oneOf(
    object({ kind: is('changed'), attached: { rule: nullable(attached) } }),
    object({
      kind: is('shared'),
      sessions: { rule: array(text) },
      attached: { rule: nullable(attached) },
    }),
  ),
)

const refusalRule = object({
  code: { rule: text },
  reason: { rule: string },
  next: { rule: string },
  detail: { rule: parameters, optional: true },
})
const refusal = ruleCodec(refusalRule)
const refusedPlaces = ruleCodec(
  object({
    ...refusalRule.fields,
    places: {
      rule: atMost(
        MEMBERS,
        object({
          at: { rule: count },
          code: { rule: text },
          reason: { rule: string },
          next: { rule: string },
        }),
      ),
      optional: true,
    },
  }),
)
const none = ruleCodec(object({}))

const ofTenant = { tenant: { rule: tenant } } as const
const ofDrb = { ...ofTenant, drb: { rule: text } } as const

const read = { identity: 'login', effect: 'read', limit: 'small', countsAsAccess: true } as const
const commit = { ...read, effect: 'commit' } as const
const noted = ruleCodec(object({ seq: { rule: count } }))
const followed = ruleCodec(
  object({
    following: { rule: count, optional: true, since: 3 },
    waiting: { rule: array(string), optional: true, since: 3 },
  }),
)
const refusals = { invalid: refusal, 'not-found': refusal } as const

const ofAttached = { ...ofTenant, session: { rule: text } } as const
const changing = {
  ...ofAttached,
  controlId: { rule: text },
  seen: { rule: seen },
  way: { rule: literal('together', 'copy'), optional: true },
  frees: { rule: atMost(MARKS, text), optional: true },
} as const
const onPlace = { ...changing, what: { rule: ref } } as const
const attachingOutcomes = { succeeded: attachment, conflict: notYet, ...refusals } as const

/** The commands of the tool DRB on the same services. After `unknown` the same body again recalls what became of it. */
export const drbProtocol = defineProtocol({
  name: 'drbs',
  major: 2,
  operations: {
    list: {
      ...read,
      body: ruleCodec(
        object({
          ...ofTenant,
          state: { rule: literal('open', 'released') },
          text: { rule: string },
          limit: { rule: pageLimit },
          unnamed: { rule: boolean, optional: true, since: 6 },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            drbs: { rule: array(drb) },
            more: { rule: boolean, optional: true, since: 3 },
            unnamed: { rule: count, optional: true, since: 6 },
          }),
        ),
        invalid: refusal,
      },
    },
    show: {
      ...read,
      body: ruleCodec(object(ofDrb)),
      outcomes: { succeeded: ruleCodec(view), ...refusals },
    },
    history: {
      ...read,
      body: ruleCodec(
        object({
          ...ofDrb,
          after: { rule: count },
          limit: { rule: pageLimit },
          kinds: {
            rule: atMost(RECORD_KINDS.length, literal(...RECORD_KINDS)),
            optional: true,
            since: 2,
          },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            entries: { rule: array(entry) },
            notes: { rule: array(remark), optional: true, since: 2 },
            wakes: { rule: array(waking), optional: true, since: 3 },
            more: { rule: boolean, optional: true, since: 3 },
          }),
        ),
        ...refusals,
      },
    },
    create: {
      ...commit,
      limit: 'input',
      body: ruleCodec(
        object({ ...ofTenant, ...describing, members: { rule: atMost(MEMBERS, newMember) } }),
      ),
      outcomes: { succeeded: created, 'no-change': created, ...refusals },
    },
    derive: {
      ...commit,
      limit: 'input',
      body: ruleCodec(
        object({
          ...ofTenant,
          ...describing,
          from: { rule: text },
          keep: {
            rule: atMost(
              MEMBERS,
              object({
                member: { rule: text },
                ref: { rule: ref, optional: true },
                role: { rule: role, optional: true },
              }),
            ),
          },
          reference: { rule: boolean },
          add: { rule: atMost(MEMBERS, newMember) },
        }),
      ),
      outcomes: { succeeded: created, 'no-change': created, ...refusals },
    },
    adjust: {
      ...commit,
      limit: 'input',
      byPerson: true,
      body: ruleCodec(
        object({
          ...ofDrb,
          expected: { rule: positive },
          change: {
            rule: object({
              title: { rule: text, optional: true },
              purpose: { rule: string, optional: true },
              scope: { rule: string, optional: true },
              sleep: { rule: sleep, optional: true },
              remove: { rule: atMost(MEMBERS, text), optional: true },
              add: {
                rule: atMost(
                  MEMBERS,
                  object({
                    ref: { rule: ref },
                    role: { rule: role },
                    at: { rule: count, optional: true },
                  }),
                ),
                optional: true,
              },
              move: {
                rule: atMost(MEMBERS, object({ id: { rule: text }, to: { rule: count } })),
                optional: true,
              },
              roles: {
                rule: atMost(MEMBERS, object({ id: { rule: text }, role: { rule: role } })),
                optional: true,
              },
              readonly: {
                rule: atMost(MEMBERS, object({ id: { rule: text }, readonly: { rule: boolean } })),
                optional: true,
                since: 6,
              },
            }),
          },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ drb: { rule: drb }, added: { rule: array(text) } })),
        ...refusals,
      },
    },
    use: {
      ...commit,
      byPerson: true,
      body: ruleCodec(
        object({
          ...ofDrb,
          session: { rule: text },
          controlId: { rule: text },
          frees: { rule: atMost(MARKS, text), optional: true, since: 6 },
        }),
      ),
      outcomes: { succeeded: none, ...refusals },
    },
    leave: {
      ...commit,
      byPerson: true,
      body: ruleCodec(
        object({
          ...ofTenant,
          session: { rule: text },
          controlId: { rule: text },
          frees: { rule: atMost(MARKS, text), optional: true, since: 6 },
        }),
      ),
      outcomes: { succeeded: ruleCodec(object({ left: { rule: nullable(text) } })), ...refusals },
    },
    subscribe: {
      ...commit,
      body: ruleCodec(
        object({
          ...ofDrb,
          consumer: { rule: text },
          filter: { rule: nullable(json) },
          member: { rule: text, optional: true, since: 3 },
        }),
      ),
      outcomes: { succeeded: followed, ...refusals },
    },
    unsubscribe: {
      ...commit,
      body: ruleCodec(
        object({
          ...ofDrb,
          consumer: { rule: text },
          member: { rule: text, optional: true, since: 3 },
        }),
      ),
      outcomes: { succeeded: followed, ...refusals },
    },
    follow: {
      ...commit,
      since: 4,
      body: ruleCodec(object({ ...ofDrb, member: { rule: text, optional: true } })),
      outcomes: { succeeded: followed, ...refusals },
    },
    unfollow: {
      ...commit,
      since: 4,
      body: ruleCodec(object({ ...ofDrb, member: { rule: text, optional: true } })),
      outcomes: { succeeded: followed, ...refusals },
    },
    handoff: {
      ...commit,
      limit: 'input',
      body: ruleCodec(
        object({ ...ofDrb, to: { rule: text }, request: { rule: text }, words: { rule: string } }),
      ),
      outcomes: { succeeded: none, ...refusals },
    },
    note: {
      ...commit,
      limit: 'input',
      since: 2,
      body: ruleCodec(
        object({
          ...ofDrb,
          member: { rule: nullable(text) },
          words: { rule: string },
          request: { rule: nullable(text) },
        }),
      ),
      outcomes: { succeeded: noted, 'no-change': noted, ...refusals },
    },
    do: {
      ...commit,
      limit: 'input',
      byPerson: true,
      body: ruleCodec(
        object({
          ...ofDrb,
          operation: { rule: text },
          input: { rule: json },
          request: { rule: nullable(text) },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ call: { rule: nullable(text) }, result: { rule: json } })),
        'no-change': ruleCodec(object({ call: { rule: nullable(text) }, result: { rule: json } })),
        ...refusals,
      },
    },
    attached: {
      ...read,
      since: 6,
      body: ruleCodec(object(ofAttached)),
      outcomes: { succeeded: attachment, ...refusals },
    },
    attach: {
      ...commit,
      since: 6,
      byPerson: true,
      body: ruleCodec(object({ ...onPlace, readonly: { rule: boolean } })),
      outcomes: attachingOutcomes,
    },
    detach: {
      ...commit,
      since: 6,
      byPerson: true,
      body: ruleCodec(object(onPlace)),
      outcomes: attachingOutcomes,
    },
    'make-main': {
      ...commit,
      since: 6,
      byPerson: true,
      body: ruleCodec(object(onPlace)),
      outcomes: attachingOutcomes,
    },
    replace: {
      ...commit,
      since: 6,
      byPerson: true,
      body: ruleCodec(object({ ...onPlace, readonly: { rule: boolean } })),
      outcomes: attachingOutcomes,
    },
    'set-read-only': {
      ...commit,
      since: 6,
      byPerson: true,
      body: ruleCodec(object({ ...onPlace, readonly: { rule: boolean } })),
      outcomes: attachingOutcomes,
    },
    'for-new-session': {
      ...commit,
      since: 6,
      body: ruleCodec(
        object({
          ...ofTenant,
          createCallId: { rule: text },
          places: {
            rule: atMost(MEMBERS, object({ what: { rule: ref }, readonly: { rule: boolean } })),
          },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ drb: { rule: text } })),
        'no-change': ruleCodec(object({ drb: { rule: text } })),
        ...refusals,
        invalid: refusedPlaces,
      },
    },
    name: {
      ...commit,
      since: 6,
      body: ruleCodec(
        object({
          ...ofAttached,
          controlId: { rule: text },
          revision: { rule: positive },
          title: { rule: text },
        }),
      ),
      outcomes: attachingOutcomes,
    },
    impact: {
      ...read,
      body: ruleCodec(object({ ...ofDrb, action: { rule: literal('release', 'delete') } })),
      outcomes: { succeeded: ruleCodec(impact), ...refusals },
    },
    release: {
      ...commit,
      body: ruleCodec(object({ ...ofDrb, basis: { rule: text } })),
      outcomes: { succeeded: closed, ...refusals },
    },
    delete: {
      ...commit,
      body: ruleCodec(object({ ...ofDrb, basis: { rule: text } })),
      outcomes: { succeeded: closed, ...refusals },
    },
  },
  observations: {
    /** A frame says the DRBs of the tenant may have changed, never what they are now. The observer reads again. */
    changed: {
      identity: 'login',
      open: ruleCodec(object(ofTenant)),
      frame: ruleCodec(object({ kind: is('changed') })),
      ends: [],
    },
  },
})

export type DrbProtocol = typeof drbProtocol
export type DrbBody = RuleValue<typeof drb>
export type DrbViewBody = RuleValue<typeof view>
export type DrbMemberViewBody = RuleValue<typeof memberView>
export type DrbOperationBody = RuleValue<typeof operation>
export type DrbAvailabilityBody = RuleValue<typeof availability>
export type DrbActorBody = RuleValue<typeof actor>
export type DrbEntryBody = RuleValue<typeof entry>
export type DrbRemarkBody = RuleValue<typeof remark>
export type DrbWakingBody = RuleValue<typeof waking>
export type DrbFateBody = RuleValue<typeof fate>
export type DrbImpactBody = RuleValue<typeof impact>
export type DrbSeenBody = RuleValue<typeof seen>
export type DrbPlaceBody = RuleValue<typeof place>
export type DrbAttachedBody = RuleValue<typeof attached>
export type DrbRefusalBody = RuleValue<typeof refusalRule>
