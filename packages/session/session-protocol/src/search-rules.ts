import { ruleCodec } from '@omne-harness/public-contract'
import {
  anyText,
  boolean,
  instant,
  literal,
  nullable,
  object,
  session,
  tenant,
  text,
} from './rules.ts'

const SEARCHABLE_KINDS = [
  'message.user',
  'message.assistant',
  'message.tool',
  'message.system_reminder',
  'message.tool_internal',
  'message.compaction',
] as const
const SEARCH_PARTS = ['words', 'thinking', 'call'] as const
const searchHistory = object({
  tenant: { rule: tenant },
  sessions: { rule: nullable({ kind: 'array', item: session, max: 64 }), optional: true },
  segment: { rule: { kind: 'positive-integer' }, optional: true, since: 32 },
  archived: { rule: literal('unarchived', 'archived', 'all'), optional: true },
  from: { rule: nullable(instant), optional: true },
  to: { rule: nullable(instant), optional: true },
  kinds: { rule: { kind: 'array', item: literal(...SEARCHABLE_KINDS), max: 6 }, optional: true },
  modelReadable: { rule: literal('only', 'any'), optional: true },
  // What was said, thought or written into tool calls; all of them when left out.
  parts: {
    rule: { kind: 'array', item: literal(...SEARCH_PARTS), max: 3 },
    optional: true,
    since: 34,
  },
  workspace: { rule: nullable(text), optional: true, since: 34 },
  content: {
    rule: {
      kind: 'one-of',
      rules: [
        object({
          kind: { rule: literal('literals') },
          all: { rule: { kind: 'array', item: anyText, nonempty: true, max: 8 } },
          caseSensitive: { rule: boolean },
        }),
        object({
          kind: { rule: literal('regex') },
          pattern: { rule: anyText },
          caseSensitive: { rule: boolean },
        }),
      ],
    },
  },
  // The literals are the asker's own words: the messages closest to them, on one page.
  closest: { rule: boolean, optional: true, since: 35 },
  elsewhere: { rule: { kind: 'array', item: anyText, max: 64 }, optional: true, since: 37 },
  // What is looked for as it may have been said, for a search that goes by meaning too.
  said: { rule: { kind: 'array', item: anyText, max: 32 }, optional: true, since: 38 },
  cursor: { rule: nullable(text) },
  limit: { rule: { kind: 'positive-integer' }, optional: true },
})
const searchHit = object({
  session: { rule: session },
  segment: { rule: { kind: 'positive-integer' }, optional: true, since: 32 },
  position: { rule: text },
  kind: { rule: literal(...SEARCHABLE_KINDS) },
  part: { rule: literal(...SEARCH_PARTS), optional: true, since: 34 },
  at: { rule: nullable(instant) },
  snippet: {
    rule: object({
      before: { rule: anyText },
      match: { rule: anyText },
      after: { rule: anyText },
      rest: {
        rule: {
          kind: 'array',
          item: object({ match: { rule: anyText }, after: { rule: anyText } }),
        },
        optional: true,
        since: 35,
      },
    }),
  },
  title: { rule: nullable(anyText), optional: true, since: 35 },
  archived: { rule: boolean, optional: true, since: 35 },
})
const searchPage = object({
  hits: { rule: { kind: 'array', item: searchHit } },
  next: { rule: nullable(text) },
  complete: { rule: boolean },
  // Of a search for the closest: the words no message holds.
  nowhere: { rule: { kind: 'array', item: anyText }, optional: true, since: 35 },
  // Of the same, where it is to go by meaning too: that does not do all of it yet, or cannot.
  meaning: { rule: literal('preparing', 'failed'), optional: true, since: 38 },
  // Sessions left out of a search in one workspace: which ones they have attached is not known.
  unplaced: { rule: { kind: 'count' }, optional: true, since: 34 },
  incomplete: {
    rule: nullable(
      object({
        reason: { rule: literal('budget', 'tail-budget', 'rebuilding') },
        behind: { rule: { kind: 'count' } },
        progress: {
          rule: nullable(
            object({ indexed: { rule: { kind: 'count' } }, total: { rule: { kind: 'count' } } }),
          ),
        },
      }),
    ),
  },
})
const rewordSearch = object({ tenant: { rule: tenant }, text: { rule: text } })
// None: this deployment asks no model for them, or it had nothing to add.
const searchWords = object({
  words: { rule: { kind: 'array', item: anyText } },
  // The message looked for as it may have stood in each of those languages.
  said: { rule: { kind: 'array', item: anyText }, optional: true, since: 38 },
})
const searchInvalid = object({
  field: { rule: literal('query', 'cursor', 'limit') },
  reason: { rule: text },
})

const searchRead = {
  identity: 'login',
  effect: 'read',
  limit: 'small',
  countsAsAccess: true,
} as const

export const searchReads = {
  'search-history': {
    ...searchRead,
    body: ruleCodec(searchHistory),
    outcomes: {
      succeeded: ruleCodec(searchPage),
      invalid: ruleCodec(searchInvalid),
      limited: ruleCodec(object({})),
    },
  },
  // Other words for what is looked for, in the languages the sessions are titled in: a model is asked.
  'reword-search': {
    ...searchRead,
    body: ruleCodec(rewordSearch),
    outcomes: { succeeded: ruleCodec(searchWords) },
    since: 37,
  },
} as const
