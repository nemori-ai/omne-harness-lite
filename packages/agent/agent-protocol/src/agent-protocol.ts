import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<Record<string, { readonly rule: Rule; readonly optional?: true }>>

const text = { kind: 'text' } as const
const tenant = { kind: 'tenant' } as const
const json = { kind: 'json' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly (string | boolean)[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const

const adoption = object({
  owner: { rule: text },
  name: { rule: text },
  revision: { rule: text },
  digest: { rule: text },
})
const runtime = object({
  execution: { rule: adoption },
  entryContract: { rule: adoption },
  requiredIdentities: {
    rule: array(object({ capability: { rule: text }, name: { rule: text } })),
  },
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
const empty = ruleCodec(object({}))

/** The Agent definition a tenant sees under a name: of the deployment, or held by the tenant (AG-63). */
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
  },
  observations: {},
})

export type AgentProtocol = typeof agentProtocol
export type AgentDefinitionBody = RuleValue<typeof definitionRead>
