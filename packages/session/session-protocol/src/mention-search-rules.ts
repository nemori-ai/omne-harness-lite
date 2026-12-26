import { ruleCodec } from '@omne-harness/public-contract'
import { anyText, boolean, count, literal, nullable, object, target, text } from './rules.ts'

const named = { source: { rule: text }, identity: { rule: text } } as const
const list = <const R>(item: R, max: number) => ({ kind: 'array', item, max }) as const
const instance = { workspace: { rule: text }, instance: { rule: text } } as const

/** `opening`: what is looked over once in it is not looked over at every letter. `from`: only these sources, each on from the place it gave. `recent`: the latest first. */
const searchMentions = object({
  ...target,
  opening: { rule: text },
  words: { rule: anyText },
  within: { rule: object(named), optional: true },
  from: {
    rule: list(object({ source: { rule: text }, after: { rule: nullable(text) } }), 32),
    optional: true,
  },
  recent: {
    rule: list(object({ ...named, why: { rule: literal('open', 'changed', 'pointed') } }), 32),
  },
  used: { rule: list(object(instance), 5) },
})

/** All a mention of it takes. `shown` is how it stands in the words. `opens`: there is more to find `within` it. `atMs` tells things of one name apart. */
const thing = object({
  ...named,
  version: { rule: nullable(text) },
  shown: { rule: text },
  name: { rule: text },
  kind: { rule: text },
  icon: { rule: text },
  directory: { rule: anyText },
  workspace: { rule: nullable(text) },
  match: { rule: nullable(literal('name-start', 'name', 'path')) },
  why: { rule: nullable(literal('open', 'changed', 'pointed')) },
  opens: { rule: boolean },
  ignored: { rule: boolean },
  link: { rule: boolean },
  atMs: { rule: count, optional: true },
})
const unattached = object({
  thing: { rule: thing },
  attach: { rule: object(instance) },
  holds: { rule: nullable(text) },
})
/** `more` is never all there is. On from a `time` stop, things given before may come again. */
const end = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('all') } }),
    object({
      kind: { rule: literal('more') },
      after: { rule: text },
      stopped: { rule: literal('page', 'time') },
    }),
  ],
} as const
const answered = {
  kind: 'one-of',
  rules: [
    object({
      kind: { rule: literal('found') },
      things: { rule: { kind: 'array', item: thing } },
      unattached: { rule: { kind: 'array', item: unattached } },
      missing: {
        rule: { kind: 'array', item: object({ name: { rule: text }, reason: { rule: text } }) },
      },
      end: { rule: end },
    }),
    object({
      kind: { rule: literal('unavailable') },
      why: { rule: literal('late', 'failed', 'conflict') },
    }),
  ],
} as const
const mentionsFound = object({
  sources: {
    rule: {
      kind: 'array',
      item: object({
        source: { rule: text },
        title: { rule: text },
        icon: { rule: text },
        answer: { rule: answered },
      }),
    },
  },
})

const locateMention = object({
  ...target,
  at: {
    rule: { kind: 'one-of', rules: [object({ path: { rule: text } }), object(named)] },
  },
})
/** Null: it is in no workspace of the session, it is not there, or it may not be seen; which of them is not told. */
const mentionLocated = object({ thing: { rule: nullable(thing) } })

const read = {
  identity: 'login',
  effect: 'read',
  limit: 'small',
  countsAsAccess: true,
  since: 30,
} as const
export const mentionReads = {
  'search-mentions': {
    ...read,
    body: ruleCodec(searchMentions),
    outcomes: { succeeded: ruleCodec(mentionsFound), invalid: ruleCodec(object({})) },
  },
  'locate-mention': {
    ...read,
    body: ruleCodec(locateMention),
    outcomes: { succeeded: ruleCodec(mentionLocated), invalid: ruleCodec(object({})) },
  },
} as const
