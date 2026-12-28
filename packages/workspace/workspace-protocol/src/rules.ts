import { ruleCodec, type Rule } from '@omne-harness/public-contract'

export type Fields = Readonly<Record<string, { readonly rule: Rule; readonly optional?: true }>>

export const text = { kind: 'text' } as const
export const tenant = { kind: 'tenant' } as const
export const string = { kind: 'string' } as const
export const count = { kind: 'count' } as const
export const boolean = { kind: 'boolean' } as const

export const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
export const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
export const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const
export const oneOf = <const R extends readonly Rule[]>(...rules: R) =>
  ({ kind: 'one-of', rules }) as const
export const nullable = <const R extends Rule>(rule: R) => oneOf(rule, { kind: 'null' } as const)
export const kind = <const K extends readonly string[]>(...values: K) => ({
  rule: literal(...values),
})

export const ofTenant = { tenant: { rule: tenant } } as const
export const none = ruleCodec(object({}))
export const refused = ruleCodec(object({ reason: { rule: text } }))

export const read = {
  identity: 'login',
  effect: 'read',
  limit: 'small',
  countsAsAccess: true,
} as const
export const commit = {
  identity: 'login',
  effect: 'commit',
  limit: 'small',
  countsAsAccess: true,
} as const
