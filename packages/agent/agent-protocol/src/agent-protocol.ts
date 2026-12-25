import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<Record<string, { readonly rule: Rule; readonly optional?: true }>>

const text = { kind: 'text' } as const
const tenant = { kind: 'tenant' } as const
const json = { kind: 'json' } as const
const session = { kind: 'session' } as const
const revision = { kind: 'revision' } as const
const count = { kind: 'count' } as const
const ordinal = { kind: 'positive-integer' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly (string | boolean)[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const
const oneOf = <const R extends readonly Rule[]>(...rules: R) => ({ kind: 'one-of', rules }) as const

const adoption = object({
  owner: { rule: text },
  name: { rule: text },
  revision: { rule: text },
  digest: { rule: text },
})
const runtime = object({
  execution: { rule: adoption },
  entryContract: { rule: adoption },
  modes: { rule: json },
  extensions: { rule: array(json) },
  initialModelSelection: { rule: json, optional: true },
})
const definitionRead = object({
  source: { rule: literal('official', 'held') },
  adoption: { rule: adoption },
  definition: { rule: json },
  runtime: { rule: runtime },
  digest: { rule: text },
})
const definitionListing = object({
  name: { rule: text },
  type: { rule: literal('master', 'non-master') },
  summary: { rule: text },
})
// A definition the tenant holds in force and cannot make a session of, with why; without a type when it cannot be read.
const unusableDefinition = object({
  name: { rule: text },
  reason: { rule: text },
  type: { rule: literal('master', 'non-master'), optional: true, since: 5 },
})
const empty = ruleCodec(object({}))

const pin = oneOf(
  object({ kind: { rule: literal('named') }, name: { rule: text }, version: { rule: text } }),
  object({ kind: { rule: literal('graph') }, digest: { rule: text } }),
)
const walked = object({
  node: { rule: text },
  exit: { rule: text },
  route: { rule: count },
  times: { rule: count },
  max: { rule: ordinal, optional: true },
})
const share = literal('unopened', 'open', 'withdrawing', 'returned', 'raised', 'withdrawn')
const exitCount = object({
  node: { rule: text },
  exit: { rule: text },
  to: { rule: text },
  times: { rule: count },
})
const region = object({
  path: { rule: array(count) },
  node: { rule: text },
  call: { rule: ordinal, optional: true },
  walked: { rule: array(walked) },
  shares: { rule: array(share), optional: true },
})
const standing = object({
  regions: { rule: { ...array(region), nonempty: true } },
  detached: {
    rule: array(
      object({
        node: { rule: text },
        call: { rule: ordinal },
        reference: { rule: text },
        session: { rule: session, optional: true },
      }),
    ),
  },
  exits: { rule: array(exitCount) },
})
const finalStanding = object({
  exits: { rule: array(exitCount) },
  shares: {
    rule: array(
      object({
        node: { rule: text },
        returned: { rule: count },
        raised: { rule: count },
        withdrawn: { rule: count },
      }),
    ),
  },
  stopped: { rule: array(object({ node: { rule: text }, times: { rule: count } })) },
})
const pinned = object({
  pin: { rule: pin },
  attendance: { rule: literal('attended', 'unattended') },
  graph: { rule: json },
})
const sessionLoop = oneOf(
  object({
    kind: { rule: literal('driven') },
    execution: { rule: text },
    loop: { rule: pinned },
    revision: { rule: revision },
    standing: { rule: standing },
  }),
  object({
    kind: { rule: literal('undriven') },
    execution: { rule: text },
    loop: { rule: pinned },
  }),
  object({
    kind: { rule: literal('idle') },
    next: { rule: object({ pin: { rule: pin }, graph: { rule: json } }) },
    last: {
      rule: object({
        execution: { rule: text },
        standing: { rule: finalStanding },
      }),
      optional: true,
    },
  }),
)
const loopFrame = oneOf(
  object({
    kind: { rule: literal('standing') },
    execution: { rule: text },
    revision: { rule: revision },
    standing: { rule: standing },
  }),
  object({ kind: { rule: literal('changed') } }),
)
const ofSession = ruleCodec(object({ tenant: { rule: tenant }, session: { rule: session } }))

/** The Agent definition a tenant sees under a name (AG-63) and the list of those it sees (AG-70); the loop of a session: its graph and where its execution stands (AG-56). */
export const agentProtocol = defineProtocol({
  name: 'agent',
  major: 1,
  operations: {
    'read-agent-definition': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ tenant: { rule: tenant }, name: { rule: text } })),
      outcomes: { succeeded: ruleCodec(definitionRead), 'not-found': empty },
    },
    'read-session-loop': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ofSession,
      outcomes: { succeeded: ruleCodec(sessionLoop), 'not-found': empty },
      since: 2,
    },
    'list-agent-definitions': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ tenant: { rule: tenant } })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            definitions: { rule: array(definitionListing) },
            unusable: { rule: array(unusableDefinition), optional: true, since: 4 },
          }),
        ),
      },
      since: 3,
    },
  },
  observations: {
    'observe-session-loop': {
      identity: 'login',
      open: ofSession,
      frame: ruleCodec(loopFrame),
      ends: [],
      since: 2,
    },
  },
})

export type AgentProtocol = typeof agentProtocol
export type AgentDefinitionBody = RuleValue<typeof definitionRead>
export type AgentDefinitionListingBody = RuleValue<typeof definitionListing>
export type SessionLoopBody = RuleValue<typeof sessionLoop>
export type SessionLoopFrame = RuleValue<typeof loopFrame>
