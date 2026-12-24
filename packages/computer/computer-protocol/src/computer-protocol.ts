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

/** What a person sees of the applications an agent keeps out of. The list itself is a setting of the tenant, and is
 *  changed where every setting is: this tells what that setting cannot, and nothing of what an application shows. */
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
  },
  observations: {},
})

export type ComputerProtocol = typeof computerProtocol
export type KeepOutAnswer = RuleValue<typeof keepOut>

/** How the setting of the list is told from others whose value is a list, and how many changes it holds. */
export const KEEP_OUT_SETTING = { title: 'computer.list-changes', limit: 256 } as const
