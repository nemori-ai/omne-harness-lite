import type { Rule } from '@omne-harness/public-contract'

export type Fields = Readonly<Record<string, { readonly rule: Rule; readonly optional?: true }>>

export const text = { kind: 'text' } as const
export const anyText = { kind: 'string' } as const
export const tenant = { kind: 'tenant' } as const
export const session = { kind: 'session' } as const
export const boolean = { kind: 'boolean' } as const
export const json = { kind: 'json' } as const
export const nothing = { kind: 'null' } as const
export const instant = { kind: 'instant' } as const
export const count = { kind: 'count' } as const

export const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
export const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
export const nullable = <const R extends Rule>(rule: R) =>
  ({ kind: 'one-of', rules: [rule, nothing] }) as const

export const target = { tenant: { rule: tenant }, session: { rule: session } } as const
