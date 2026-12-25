import type { Context } from '@deepseek-ai/cordis'
import { canonicalDigest } from '@omne-harness/canonical-json'
import { declare, deployment, list, type Contract, type Entry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { DRIVEN_WORK_NEED } from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { listingOf } from './official-listing.ts'
import { tenantScope } from './tenant-scope.ts'

export const COMMAND_CONDITIONS_POINT = 'harness.command-conditions'

const need = z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9.-]*$/u)
const partSchema = z.union([
  z.strictObject({
    fact: z.literal('attendance'),
    is: z.enum(['attended', 'unattended']),
  }),
  z.strictObject({ fact: z.enum(['humanInteraction', 'child', 'deepest']), is: z.boolean() }),
  z.strictObject({ listed: need }),
  z.strictObject({ notListed: need }),
])
/** One condition as data: it holds where every part of `when` does, and always when there is none. Whoever puts it hands over no code. */
export const conditionSchema = z.strictObject({
  when: z.array(partSchema.readonly()).max(8).readonly(),
  says: z.string().min(1).max(500),
})
export type ConditionPart = z.infer<typeof partSchema>
export type Condition = z.infer<typeof conditionSchema>

export type ConditionLookup =
  | Readonly<{ kind: 'found'; condition: Condition }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
export type Conditions = (tenant: TenantId, name: string) => ConditionLookup

const text = { kind: 'text' }
export const commandConditionsContract: Contract = Object.freeze({
  name: COMMAND_CONDITIONS_POINT,
  title: '命令能不能用的条件',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name a command writes under conditions; one of a plugin is <plugin>.<name>',
  gives: 'nothing: a condition is data, and the one who takes the calls judges it',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ when: 'array', says: 'string' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'when a command that names this condition can be used',
      fields: Object.freeze({
        when: Object.freeze({
          says: 'what must hold, all of it; an empty list always holds',
          shape: Object.freeze({
            kind: 'array',
            item: Object.freeze({
              kind: 'one-of',
              shapes: Object.freeze([
                Object.freeze({
                  kind: 'object',
                  says: 'a fact the session publishes has this value: attendance is "attended" or "unattended"; humanInteraction, child and deepest are true or false',
                  fields: Object.freeze({
                    fact: Object.freeze({
                      shape: Object.freeze({
                        kind: 'literal',
                        values: Object.freeze([
                          'attendance',
                          'humanInteraction',
                          'child',
                          'deepest',
                        ]),
                      }),
                    }),
                    is: Object.freeze({
                      shape: Object.freeze({
                        kind: 'one-of',
                        shapes: Object.freeze([
                          Object.freeze({ kind: 'boolean' }),
                          Object.freeze({
                            kind: 'literal',
                            values: Object.freeze(['attended', 'unattended']),
                          }),
                        ]),
                      }),
                    }),
                  }),
                }),
                Object.freeze({
                  kind: 'object',
                  says: 'the work of the session is on the list that answers this need of Runtime Context',
                  fields: Object.freeze({ listed: Object.freeze({ shape: text }) }),
                }),
                Object.freeze({
                  kind: 'object',
                  says: 'the work of the session is not on that list',
                  fields: Object.freeze({ notListed: Object.freeze({ shape: text }) }),
                }),
              ]),
            }),
          }),
        }),
        says: Object.freeze({
          shape: text,
          says: 'the sentence the agent is answered with where it does not hold; a list that shuts it may say its own',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, name it under conditions of one command of a tool of yours, and call that command in a session where it does not hold: the answer carries your sentence.',
  example:
    '{"point":"harness.command-conditions","key":"notes.person-here","data":{"when":[{"fact":"attendance","is":"attended"}],"says":"nobody is here to read the note"}}',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'one that is not in shape is not taken; a fact or a list that cannot be read leaves the command unavailable, and it does not run',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'The names a command of a tool may write under conditions, and when each holds in a session. Read at every call and every time a session is told which commands it cannot use.',
})

/** What a session itself can say. The rest is put by whoever has the fact. */
const OF_SESSION: Readonly<Record<string, Condition>> = {
  'person-present': {
    when: [{ fact: 'attendance', is: 'attended' }],
    says: 'no person attends this session',
  },
  'person-answers': {
    when: [{ fact: 'humanInteraction', is: true }, { notListed: DRIVEN_WORK_NEED }],
    says: 'no person can be asked for an answer in this session now',
  },
  dispatched: {
    when: [{ fact: 'child', is: true }],
    says: 'this session was not dispatched by another agent',
  },
  'room-below': {
    when: [{ fact: 'deepest', is: false }],
    says: 'this session is at the deepest layer: no session can be made below it',
  },
}

/** The conditions of the session alone, for what is read without a registry. */
export const conditionsOfSession: Conditions = (_tenant, name) => {
  const condition = OF_SESSION[name]
  return condition === undefined ? { kind: 'absent' } : { kind: 'found', condition }
}

/** A condition of the release: for the whole deployment, and no tenant puts another under its name. */
export const conditionEntry = (name: string, condition: Condition): Entry => ({
  point: COMMAND_CONDITIONS_POINT,
  key: name,
  id: '',
  scope: deployment,
  rank: 0,
  digest: canonicalDigest(condition),
  item: condition,
  lock: true,
})

/** Declares the point and puts the conditions of the session itself, as an effect of the calling row. */
export function putSessionConditions(ctx: Context): void {
  const tree = ctx.get(dynamisKey) as DynamisService
  tree.put([
    declare(commandConditionsContract),
    ...Object.entries(OF_SESSION).map(([name, condition]) => conditionEntry(name, condition)),
  ])
}

const ofTenant = (key: string): boolean => key.includes('.')

export function conditionsOf(ctx: Context): Conditions {
  return (tenant, name) => {
    const tree = ctx.get(dynamisKey) as DynamisService | undefined
    if (tree === undefined) return { kind: 'unavailable', diagnostic: 'not readable now' }
    const read = list<unknown>(tree.registry(), COMMAND_CONDITIONS_POINT, name, tenantScope(tenant))
    if (read.kind !== 'read') return { kind: 'unavailable', diagnostic: 'not readable now' }
    if (read.conflicts.length > 0)
      return { kind: 'unavailable', diagnostic: 'put twice with different contents' }
    const [found] = read.items
    if (found === undefined || (found.entry.scope.length > 0 && !ofTenant(name)))
      return listingOf(ctx).keysAt(COMMAND_CONDITIONS_POINT).includes(name)
        ? { kind: 'unavailable', diagnostic: 'not here now: what puts it is not up' }
        : { kind: 'absent' }
    const parsed = conditionSchema.safeParse(found.entry.item)
    return parsed.success
      ? { kind: 'found', condition: parsed.data }
      : { kind: 'unavailable', diagnostic: 'not in shape' }
  }
}
